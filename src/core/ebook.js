/**
 * 网络资料学习：资料清单、真实阅读地址、记账开关。
 *
 * 【位置】谁调、哪一页、进出什么：
 *   - 调用方：`QSC.driver` 的资料阶段（`bootMaterials` → 资料循环）。
 *     依次用：`list()` 拿清单 → `pick()` 挑一本 → `targetMs()` 算本段该学多久 →
 *     `open()` 开窗 + 记账 → 计时中 `poke()`/`sinceLast()` 保活 → `closeWin()` + `end()` 结算。
 *     HUD 用 `netStats()` 显示这一段的 begin/cont/end 次数。
 *   - 页面：课程详情页的「资料」tab（`CourseStudy?tabType=materials`）。
 *     **驻留式**：记账期间不能跳页，一跳 beforeunload 就 beacon 一次 UploadStudyRecordEnd，
 *     这一段的分钟数当场结算（不足 5 分钟就归零）。
 *   - 输入：`list({ ids: st.ids })`、`open({ materialId, resId, url })`、`poke(st)`。
 *   - 输出：清单/地址的可判定结果 `{ ok, ... }`；记账开关 `{ ok, via }`；
 *     `netStats()` 的一段画像。循环本身不在这里（在 driver）。
 *   - 失败退回：清单接口失败 → driver 把资料阶段判失败（不猜数据）；
 *     打不开窗口（弹窗被拦）→ `mode: 'windowless'`，**照样记账**（计时不依赖窗口存在）；
 *     第三方阅读器地址拿不到 → 同样只记账。
 *
 * 平台机制（2026-11 实测）：
 *   openNewPage(url, '6', materialId, 12)
 *     ├ EbookDetail?id=<resId>            → extraSources[0].url（第三方阅读器）
 *     ├ window.open(url)
 *     └ uploadStudyRecordBegin(materialId, 12)   ← 记录从这一刻开始
 *           └ StudyRecordService.resume(classId, courseId, contentId, 12, periodId)
 *                 每 2 分钟自动 UploadStudyRecordContinue 保活
 *   关窗 → StudyRecordService.studyEnd(true)     ← 记录在这一刻结算
 *
 * 由此三条硬约束：
 *   1. 记账全在本站，第三方页面只是陪衬，不参与计时；
 *   2. 结束时机由我们自己决定（关窗 / 主动 studyEnd）；
 *   3. 记录期间不能跳页 —— beforeunload 会 beacon 一次 UploadStudyRecordEnd。
 */
var QSC = (window.QSC = window.QSC || {});

QSC.ebook = {
    // ===== 一、计分口径 =====
    // 平台的计分规则，本模块所有时间都由这里推出来。

    /**
     * 计分口径（2026-11-25 实测，见 09-ebook-implementation.md）：
     *   得分 = floor(连续学习分钟 / 5) × 2，不足 5 分钟归零，且**不结转**。
     *   20.35 分钟一段 → +8 分；两段各 3 分钟 → 总计 0 分。
     * 所以段的划分要贴着 5 分钟的整数倍，宁可多等几秒也不能差一点点。
     */
    POLICY: {
        TICK_MINUTES: 5, // 一个计分刻度的时长（平台按 5 分钟一格给分）
        POINTS_PER_TICK: 2, // 一个刻度值多少分
        TICKS_PER_SEG: 2, // 一段刻几个刻度（2 = 10 分钟一段 = 4 分）
        // 只向上抖 0.1~0.6 分钟：结算和本地时钟都有误差，少等就会掉一个刻度（整段白学）
        SEG_JITTER_MINUTES: 0.6,
        CLOSE_CONFIRM_MS: 1000, // 关窗后等这么久再看 closed/window 句柄：close() 是异步生效的
        MAX_NO_GAIN: 3, // 连续这么多段分数不涨才算失败
        MAX_EXTRA_SEGS: 3, // 超过「理论段数 + N」仍不满就停，防死循环
        KEEPALIVE_MS: 130000, // 超过这么久没看到记账请求，就自己补推一次（平台是 120s 一次）
    },

    /** StudyRecordService.CONTENT_TYPE.DEGREE_EBOOK */
    CONTENT_TYPE: 12,
    /** 资料详情接口（返回第三方阅读器地址） */
    DETAIL_PATH: '/Student/Course/EbookDetail',
    /** 资料清单接口 */
    LIST_PATH: '/Student/Course/CourseEbooks',

    /**
     * 本站根地址（带学校段）。
     * @returns {string} 例如 https://degree.qingshuxuetang.com/<school>
     */
    host() {
        return `https://${QSC.env.DEGREE_HOST}/${QSC.env.school()}`;
    },

    // ===== 二、时长与段数换算 =====
    // 还差几分 → 本段学多久 → 大概还要几段。

    /**
     * 本段目标时长（毫秒）。
     * 按「还差几分」决定刻几个 5 分钟：一般 2 个刻度（约 10 分钟 = 4 分），
     * 只剩最后一分时就只刻 1 个刻度，不白等。
     *
     * @param {number} gap 还差多少分
     * @returns {number} 毫秒（含 0.1~0.6 分钟的正向抖动）
     */
    targetMs(gap) {
        const P = QSC.ebook.POLICY;
        const perTick = P.POINTS_PER_TICK;
        const ticksLeft = Math.max(1, Math.ceil((Number(gap) || perTick * P.TICKS_PER_SEG) / perTick));
        const ticks = Math.min(P.TICKS_PER_SEG, ticksLeft);
        // 抖动范围的 0.1 是下限而非 0：连 0 抖动都省掉，多段之间的时长会一模一样，
        // 反而更像脚本；0.1~0.6 分钟（6~36 秒）既打散又不至于多等一整格
        const jitter = 0.1 + Math.random() * Math.max(0, P.SEG_JITTER_MINUTES - 0.1);
        return Math.round((ticks * P.TICK_MINUTES + jitter) * 60000);
    },

    /**
     * 打满还需要几段（按每段 TICKS_PER_SEG 个刻度算）。
     * @param {number} gap 还差多少分
     * @returns {number} 段数；0 = 已经满了
     */
    needSegments(gap) {
        const P = QSC.ebook.POLICY;
        const perSeg = P.POINTS_PER_TICK * P.TICKS_PER_SEG;
        return Math.max(0, Math.ceil((Number(gap) || 0) / perSeg));
    },

    // ===== 三、资料清单 =====
    // 两个同源接口：一份清单 + 一个第三方阅读地址。

    /**
     * GET CourseEbooks（同源，自带会话）。
     *
     * @param {object} course `{ ids: { courseId } }`（也接受扁平的 `{ courseId }`）
     * @returns {Promise<{ok:true, rows:Array, total:number, url:string}
     *                  |{ok:false, reason:string, message?:string, url?:string}>}
     *     reason: 'missing-courseId' | 'bad-response' | 'request-failed'
     * 副作用：发一次同源 GET（计入 AGENTS.md 的请求预算）。
     */
    async list(course) {
        const cid = (course && course.ids ? course.ids.courseId : null) || (course || {}).courseId;
        if (!cid) return { ok: false, reason: 'missing-courseId' };
        const ts = Date.now();
        // `_=` 和 `_t=` 两个时间戳都要带：平台前端自己也带，缺一个就可能命中中间层缓存
        const url =
            QSC.ebook.host() +
            QSC.ebook.LIST_PATH +
            `?order=asc&offset=0&limit=10&courseId=${encodeURIComponent(cid)}&_=${ts}&_t=${ts}`;
        try {
            const res = await fetch(url, {
                credentials: 'include',
                headers: {
                    accept: 'application/json, text/javascript, */*; q=0.01',
                    'x-requested-with': 'XMLHttpRequest',
                },
                cache: 'no-store',
            });
            const json = await res.json();
            if (!json || json.hr !== 0 || !json.data || !json.data.data) {
                return { ok: false, reason: 'bad-response', message: json && json.message, url };
            }
            return { ok: true, rows: json.data.data.rows || [], total: json.data.data.total, url };
        } catch (e) {
            return { ok: false, reason: 'request-failed', message: e.message, url };
        }
    },

    /**
     * 从返回行里挑第一本可用于阅读的。
     * 只取第一行：平台的 limit=10 按 order=asc 排，排在前面的才是「没学过」的。
     *
     * @param {Array} rows `list()` 的 rows
     * @returns {{materialId:*, resId:*, title:string, author:string, publisher:string,
     *            source:string, hasUrl:boolean}|null} null = 一行都没有
     */
    pick(rows) {
        for (const row of rows || []) {
            if (!row) continue;
            return {
                materialId: row.materialId,
                resId: row.resId,
                title: row.fileName || row.text || row.name || '未命名资料',
                author: row.author || '',
                publisher: row.publisher || '',
                source: (row.extraSources && row.extraSources[0] && row.extraSources[0].sourceName) || '',
                hasUrl: !!(row.extraSources && row.extraSources.some((s) => s && s.url)),
            };
        }
        return null;
    },

    /**
     * GET EbookDetail?id=<resId> → 第三方阅读器地址。
     * @param {*} resId 资料 id（不是 materialId）
     * @returns {Promise<{ok:true, url:string|null, source:string|null, raw:object}
     *                  |{ok:false, reason:string, message?:string, url?:string}>}
     *     `url: null` = 平台没给阅读器地址（不代表失败，记账照样能做）
     * 副作用：发一次同源 GET。
     */
    async detail(resId) {
        if (!resId) return { ok: false, reason: 'missing-resId' };
        const url = `${QSC.ebook.host()}${QSC.ebook.DETAIL_PATH}?id=${encodeURIComponent(resId)}`;
        try {
            const res = await fetch(url, {
                credentials: 'include',
                headers: { accept: 'application/json, text/javascript, */*; q=0.01', 'x-requested-with': 'XMLHttpRequest' },
                cache: 'no-store',
            });
            const json = await res.json();
            if (!json || json.hr !== 0 || !json.data) {
                return { ok: false, reason: 'bad-response', message: json && json.message, url };
            }
            const first = (json.data.extraSources || []).find((s) => s && s.url);
            return { ok: true, url: first ? first.url : null, source: first ? first.sourceName : null, raw: json.data };
        } catch (e) {
            return { ok: false, reason: 'request-failed', message: e.message, url };
        }
    },

    // ===== 四、把「网络资料」表格打开 =====
    // 原生开窗要求表格里真有这一行，所以先建表再开窗。

    /**
     * 「网络资料」表格里当前那一行。
     *
     * 平台怪癖：原生 `openNewPage()` 要求表格里真有这一行（它要读行上的 jQuery data），
     * 所以开窗之前必须先让表格渲染出来。
     * @returns {{materialId:string, title:string, el:Element|null}|null}
     *     materialId 取自 `data-uniqueid`；没有表格时 null
     */
    findTableRow() {
        const tr = document.querySelector('#courseEbooks tbody tr[data-uniqueid]');
        if (!tr) return null;
        const nameEl = tr.querySelector('.clickable-material-name');
        return {
            materialId: tr.getAttribute('data-uniqueid'),
            title: nameEl ? (nameEl.textContent || '').trim() : '',
            el: nameEl,
        };
    },

    /**
     * 点开「网络资料」子 tab，等表格渲染出至少一行。
     *
     * @param {number} [timeoutMs=8000] 上限。8000 是实测「慢网也够」的值：tab 切过去后
     *        约 300~800ms 出首行，8 秒已经是 10 倍余量
     * @returns {Promise<{ok:true, row:object}|{ok:false, reason:'table-not-ready'}>}
     * 副作用：可能点一下 tab、每 250ms 查一次 DOM（250 是「表格一次渲染的粒度」，
     *         再密只是空转，再疏会漏掉一次已经渲染完的窗口）。
     */
    async ensureTable(timeoutMs) {
        if (QSC.ebook.findTableRow()) return { ok: true, row: QSC.ebook.findTableRow() };

        const tab = Array.from(document.querySelectorAll('.ebook-item')).find((el) => /网络资料/.test(el.textContent || ''));
        if (tab) tab.click();

        const t0 = Date.now();
        while (Date.now() - t0 < (timeoutMs || 8000)) {
            await new Promise((r) => setTimeout(r, 250));
            const row = QSC.ebook.findTableRow();
            if (row) return { ok: true, row };
        }
        return { ok: false, reason: 'table-not-ready' };
    },

    // ===== 五、记账开关 =====
    // 开始 / 查询 / 结算，三个动作全走平台自己的函数。

    /**
     * 页面自带的记账起点（内部会带上 courseId / teachPlanId / periodId）。
     *
     * @param {*} materialId 资料的 materialId（不是 resId）
     * @returns {{ok:true, via:'uploadStudyRecordBegin'}|{ok:false, reason:'threw'|'no-native-fn', message?:string}}
     * 副作用：记下 `_args`（`poke()` 补推时要复用）、置 `_expectBegin`、调平台函数（真的发 Begin 请求）。
     */
    begin(materialId) {
        const E = QSC.ebook;
        E._args = { contentId: materialId, contentType: E.CONTENT_TYPE };
        // 这次 Begin 是我们自己要的；hooks 里据此区分「正常开段」与「平台自己重开记录」
        E._expectBegin = true;
        try {
            if (typeof window.uploadStudyRecordBegin === 'function') {
                window.uploadStudyRecordBegin(materialId, QSC.ebook.CONTENT_TYPE);
                return { ok: true, via: 'uploadStudyRecordBegin' };
            }
        } catch (e) {
            E._expectBegin = false;
            return { ok: false, reason: 'threw', message: e.message };
        }
        E._expectBegin = false;
        return { ok: false, reason: 'no-native-fn' };
    },

    /**
     * 是否有进行中的记录（平台内部 uploaded()）。
     * @returns {boolean|null} null = 页面上没有这个函数，状态未知（调用方不能当 false）
     */
    alive() {
        try {
            if (typeof window.uploaded === 'function') return !!window.uploaded();
        } catch (e) {
            /* 忽略 */
        }
        return null; // 未知
    },

    /**
     * 主动结算（平台自己在关窗时也是调这个）。
     * @returns {{ok:true}|{ok:false, reason:string, message?:string}}
     * 副作用：调平台函数，真的发 UploadStudyRecordEnd 结算这一段。
     */
    end() {
        try {
            if (window.StudyRecordService && typeof window.StudyRecordService.studyEnd === 'function') {
                window.StudyRecordService.studyEnd(true);
                return { ok: true };
            }
        } catch (e) {
            return { ok: false, message: e.message };
        }
        return { ok: false, reason: 'no-study-end' };
    },

    // ===== 六、后台守护：记账心跳 =====
    // 旁观请求 + 补推 resume，解决后台 timer 被节流导致记录断掉。
    //
    // 平台的保活是页面里的 setTimeout(120s) → UploadStudyRecordContinue。
    // 标签页/窗口在后台时 Chromium 会节流主线程 timer（隐藏超过 5 分钟降到每分钟一次），
    // 心跳一旦被拖过服务器那边的超时，记录就断了（restartStudy 会重新 Begin，时间清零）。
    // 所以：① 在 XHR 上装一个旁观计数器，看最近一次记账请求发生在什么时候；
    //       ② 由 QSC.vital 的 worker 心跳（不受后台节流）来补推一次 resume。
    // 只在「我们自己起的这段记录还在 reading」时补推，别的时间一概不动。

    /**
     * 旁观记账请求（只读，不改请求内容）。
     *
     * @returns {object} `_net` 日志：`{ t0, begin, cont, end, lastAt, restarts, at }`
     *     restarts = 平台自己重开记录的次数（每次重开时间从零算，是最该被看见的坏信号）
     * 副作用：全进程只包一次 `XMLHttpRequest.prototype.open/send`（带 `__qscTracked` 标记）。
     */
    track() {
        const E = QSC.ebook;
        if (E._net) return E._net;
        const log = (E._net = { t0: Date.now(), begin: 0, cont: 0, end: 0, lastAt: 0, restarts: 0, at: [] });
        try {
            const XO = XMLHttpRequest.prototype.open;
            const XS = XMLHttpRequest.prototype.send;
            if (!XMLHttpRequest.prototype.__qscTracked) {
                XMLHttpRequest.prototype.__qscTracked = true;
                XMLHttpRequest.prototype.open = function (m, u) {
                    try {
                        this.__qscUrl = String(u || '');
                    } catch (e) {
                        /* 忽略 */
                    }
                    return XO.apply(this, arguments);
                };
                XMLHttpRequest.prototype.send = function () {
                    const E2 = QSC.ebook;
                    const log2 = E2._net;
                    const u = this.__qscUrl || '';
                    if (log2 && /UploadStudyRecord/i.test(u)) {
                        const kind = /Continue/i.test(u) ? 'cont' : /End/i.test(u) ? 'end' : 'begin';
                        log2[kind] += 1;
                        log2.lastAt = Date.now();
                        if (kind === 'begin') {
                            // 不是我们要的那次 Begin → 平台自己把记录重开了（时间会从零算）
                            if (!E2._expectBegin) log2.restarts += 1;
                            E2._expectBegin = false;
                        }
                        // 只留最近 60 条：一段最长也就 20 分钟、每 2 分钟一条，60 足够覆盖
                        if (log2.at.length < 60) log2.at.push(kind + '@' + Math.round((Date.now() - log2.t0) / 1000));
                    }
                    return XS.apply(this, arguments);
                };
            }
        } catch (e) {
            /* 装不上就算了：只是少一路观测 */
        }
        return log;
    },

    /**
     * 最近一次记账请求距今多久（毫秒）；从未见到返回 Infinity。
     * @returns {number} Infinity 时 `poke()` 只能靠自己的 `_lastPokeAt` 兜底
     */
    sinceLast() {
        const net = QSC.ebook._net;
        if (!net || !net.lastAt) return Infinity;
        return Date.now() - net.lastAt;
    },

    /**
     * 补推心跳：页面自己的 120s timer 被后台节流时，由 worker 心跳把它顶上去。
     * resume 的两个分支都安全：
     *   记录还活着 → 内部只重排 timer（或直接 Continue），不动记录；
     *   记录已经断了 → 用我们 begin 时的参数重新 Begin，不会写成 undefined。
     *
     * @param {object} st 执行器状态（要 `st.ids` 里的 classId / courseId / teachPlanId / periodId）
     * @returns {boolean} true = 这次真的推了一次
     * 副作用：调平台 `StudyRecordService.resume`（可能发 Continue）、改 `_lastPokeAt` / `_pokes`。
     */
    poke(st) {
        const E = QSC.ebook;
        const S = window.StudyRecordService;
        if (!S || typeof S.resume !== 'function' || !E._args) return false;
        const now = Date.now();
        // 两个来源取小的那个：旁观到的记账请求时间 + 我们自己上次补推的时间。
        // （旁观没装上时 sinceLast() 是 Infinity，靠 _lastPokeAt 兜底，不会一拍一次地猛推）
        const last = Math.min(QSC.ebook.sinceLast(), now - (E._lastPokeAt || 0));
        if (last < E.POLICY.KEEPALIVE_MS) return false;
        const ids = (st && st.ids) || {};
        try {
            E._lastPokeAt = now;
            // 参数顺序就是平台内联脚本里的顺序，不要「整理」
            S.resume(
                ids.classId || ids.teachPlanId,
                ids.courseId,
                E._args.contentId,
                E._args.contentType,
                ids.periodId
            );
            E._pokes = (E._pokes | 0) + 1;
            return true;
        } catch (e) {
            return false;
        }
    },

    /**
     * 一段的观测摘要，写进 HUD / 状态，方便事后判断是不是被后台影响过。
     * @returns {{begin?:number, cont?:number, end?:number, restarts?:number, pokes:number,
     *            spanSec?:number, at?:string[]}|null} null = 没装旁观也没补推过，没东西可报
     */
    netStats() {
        const net = QSC.ebook._net;
        const pokes = QSC.ebook._pokes | 0;
        if (!net) return pokes ? { pokes: pokes } : null;
        return {
            begin: net.begin,
            cont: net.cont,
            end: net.end,
            restarts: net.restarts,
            pokes: pokes,
            spanSec: Math.round((Date.now() - net.t0) / 1000),
            at: net.at.slice(-12), // 只回最近 12 条：HUD 一行放不下更多，全量传也浪费
        };
    },

    // ===== 七、开窗与关窗 =====
    // 三条开窗路径与两个关闭判定。

    /**
     * 开一个资料窗口。三种结果：
     *   native     走页面原生 openNewPage（最像人；内部自带 EbookDetail + 记账）
     *   manual     自己取地址 + window.open + 记账
     *   windowless 弹窗被拦或没有地址，只记账不开窗（记账不依赖窗口存在）
     *
     * @param {{materialId:*, resId?:*, url?:string}} entry `pick()` 的返回值
     * @returns {Promise<{mode:'native'|'manual'|'windowless', win:Window|null, materialId:*,
     *                    url?:string|null, record?:object}>}
     * 副作用：可能点开新窗口、发一次 EbookDetail GET、发一次 UploadStudyRecordBegin。
     */
    async open(entry) {
        const materialId = entry.materialId;

        // 1) 原生路径：要求表格里有对应行
        try {
            const row = QSC.ebook.findTableRow();
            const canNative =
                row &&
                String(row.materialId) === String(materialId) &&
                typeof window.openNewPage === 'function' &&
                window.jQuery;
            if (canNative) {
                const win = window.openNewPage(null, '6', materialId, QSC.ebook.CONTENT_TYPE);
                // openNewPage 不返回窗口；它自己 push 进 openedNewPages。
                // 拿最后一个即为本次打开的窗口（平台也是这么用的）。
                const pages = window.openedNewPages;
                const opened = pages && pages.length ? pages[pages.length - 1] : null;
                if (opened) return { mode: 'native', win: opened, materialId };
                // 走到这里说明 window.open 被拦，openNewPage 内部也没记账
            }
        } catch (e) {
            /* 落到 manual */
        }

        // 2) 手动路径
        let url = entry.url || null;
        if (!url) {
            const d = await QSC.ebook.detail(entry.resId);
            if (d.ok && d.url) url = d.url;
        }
        let win = null;
        if (url) {
            try {
                win = window.open(url, '_blank');
            } catch (e) {
                win = null;
            }
        }
        const rec = QSC.ebook.begin(materialId);
        if (win) return { mode: 'manual', win, materialId, url, record: rec };
        return { mode: 'windowless', win: null, materialId, url, record: rec };
    },

    /**
     * 关掉资料窗口。跨域窗口只能 close()，读不到里面的任何东西 —— 所以只返回成功与否。
     * @param {object} handle `open()` 的返回值
     * @returns {boolean} true = 这次真的发出了关闭
     * 副作用：调 window.close()。
     */
    closeWin(handle) {
        try {
            if (handle && handle.win && !handle.win.closed && typeof handle.win.close === 'function') {
                handle.win.close();
                return true;
            }
        } catch (e) {
            /* 跨域 / 已关 */
        }
        return false;
    },

    /**
     * 窗口是不是已经关了。
     * @param {object} handle `open()` 的返回值
     * @returns {boolean} 没有窗口句柄（windowless / native 没拿到）也算「关了」
     * 读 `closed` 可能抛（跨域），抛了就当已关 —— 这样调用方不会卡在等一个永远读不到的窗口。
     */
    closed(handle) {
        if (!handle || !handle.win) return true;
        try {
            return !!handle.win.closed;
        } catch (e) {
            return true;
        }
    },
};
