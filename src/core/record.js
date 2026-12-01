/**
 * 学习记录看护（课件播放页）。
 *
 * 【位置】谁调、哪一页、进出什么：
 *   - 调用方：`QSC.driver`。播放页 boot 时 `QSC.record.install()` 装旁观钩子；
 *     播放心跳里每 60 秒问一次 `QSC.record.guard(st, D.vNodeId)`，页面被冻醒
 *     （心跳断档 > 90 秒）时用 `guard(..., '页面冻醒后补记账', true)` 强制补一次。
 *     HUD 用 `status()` 与 `log.firstAt` 显示「记账还活着 / 断了多久」。
 *   - 页面：播放页 CourseShow，平台的记账是页面内联函数 + StudyRecordService。
 *   - 输入：`guard(st, nodeId, why, force)` —— `st` 是执行器状态（`st.ids` 里带
 *     classId / courseId / teachPlanId），`nodeId` 是当前课件节点 id。
 *   - 输出：`guard()` 返回 `{ at, why, via, age }`（null = 不用补，或补不动）；
 *     `age()` 返回距上次记账请求的毫秒数（-1 = 一次都没见过）。
 *   - 失败退回：XHR/fetch 钩子装不上 → 只剩「定时补」（guard 靠年龄判断，不靠钩子）；
 *     平台入口（uploadStudyRecordBegin / StudyRecordService）也没有 → `via: 'none'`，
 *     什么都不发（不伪造请求，见 AGENTS.md）。
 *
 * 平台的记账链路（页面内联函数 + StudyRecordService，全部用自己的签名和 detectId）：
 *
 *   进页面       → uploadStudyRecordBegin(nodeId)   → /UploadStudyRecordBegin
 *   播放中       → StudyRecordService 内部定时器     → /UploadStudyRecordContinue（约每 2 分钟）
 *   离开页面     → beforeunload → cleanBeforeLeave   → /UploadStudyRecordEnd（这一段结算成一条记录）
 *
 * 这条链上有三个断点，断哪一个都是「学习记录一条没有，但视频看着还在播」：
 *
 *   1. 标签页被浏览器冻住（Edge 睡眠标签页 / Chrome tab freezing）。判据是「安静」的标签页：
 *      视频静音播放时既不响、也没有点击，后台十几分钟就被冻，页面里所有 JS（平台的 2 分钟
 *      心跳和我们的巡检）一起停。视频期间的解码/渲染会先停后跳，用户看到的就是
 *      「样式怪怪的、但进度条在往前跑」。→ 在 QSC.player.audible() 里放开音量解决（治根）。
 *   2. 视频缓冲卡死 / 自动播放被拒：Begin 发出去了，Continue 一个都没发 → 结算成 0 秒。
 *   3. 平台自己 3 分钟收不到心跳就把记录结掉，而 `play` 事件早就发过了，不会重新 Begin。
 *
 * 2、3 靠这一层兜：只读旁观 /UploadStudyRecord* 请求，算出「上次记账是多久之前」；
 * 超过 STALE_MS 就照平台自己的入口补一发 `uploadStudyRecordBegin(nodeId)`
 * （平台内部的 resume() 自己判断该 Begin 还是该 Continue，我们不手拼请求、不改字段）。
 */
var QSC = (window.QSC = window.QSC || {});

QSC.record = {
    // ===== 一、常量与状态 =====
    // 时间阈值、计数与上一次补发的痕迹。

    /** StudyRecordService.CONTENT_TYPE.DEGREE_COURSEWARE */
    CONTENT_TYPE: 11,
    /**
     * 多久没记账就当断了：175000ms = 2 分 55 秒。
     * 平台的 Continue 是 120 秒一次，平台自己 180 秒（3 分钟）就把记录结掉。
     * 取 175 = 120 + 55，卡在「正常间隔之后、平台判死之前」这段窗口里补，早了会重复请求，
     * 晚了记录已经被结掉（再补就是重新 Begin，前面的时间作废）。
     */
    STALE_MS: 175000,
    /** 两次补发之间至少隔这么久，免得补发自己把自己刷成洪水 */
    POKE_MIN_MS: 25000,

    /**
     * 记账请求的旁观日志。
     * @type {{begin:number, cont:number, end:number, other:number, lastAt:number, firstAt:number}|null}
     *      begin/cont/end/other = 各类请求的次数；lastAt = 最近一次记账的时间戳；
     *      firstAt = 第一次看到记账的时间戳（HUD 用它算「这次记录已经活了多久」）。
     *      `install()` 之前是 null。
     */
    log: null,
    /** 旁观钩子是否已装（XHR/fetch 全进程只包一次） */
    _installed: false,
    /** 上次补发的时间戳，配合 POKE_MIN_MS 限速 */
    _lastPokeAt: 0,
    /** 补成功了几次（平台入口真的被调到） */
    pokes: 0,
    /** 试过几次（含补不上的：页面上根本没有平台入口） */
    attempts: 0,
    /** 上一次补发生了什么：{ at, why, via, age } */
    lastPoke: null,

    // ===== 二、旁观钩子 =====
    // 只读地数 /UploadStudyRecord* 请求，只为算出「上次记账是什么时候」。

    /**
     * 装旁观钩子（幂等）。只读，不改请求。
     *
     * 平台用 jQuery 的 $.ajax（走 XHR），个别地方用 fetch，两路都包一层只为「记下时间点」。
     * 副作用：包 `XMLHttpRequest.prototype.open/send` 与 `window.fetch`（各带标记，防重复包）。
     * @returns {object|null} 旁观日志对象（同 `QSC.record.log`）
     */
    install() {
        const R = QSC.record;
        if (R._installed) return R.log;
        R._installed = true;

        const log = (R.log = { begin: 0, cont: 0, end: 0, other: 0, lastAt: 0, firstAt: 0 });
        const kindOf = (u) => (/Continue/i.test(u) ? 'cont' : /End/i.test(u) ? 'end' : /Begin/i.test(u) ? 'begin' : 'other');
        const note = (kind) => {
            const now = Date.now();
            log[kind] += 1;
            log.lastAt = now;
            if (!log.firstAt) log.firstAt = now;
        };

        try {
            const XO = XMLHttpRequest.prototype.open;
            const XS = XMLHttpRequest.prototype.send;
            XMLHttpRequest.prototype.open = function (m, u) {
                try {
                    this.__qscRecUrl = String(u || '');
                } catch (e) {
                    /* 忽略 */
                }
                return XO.apply(this, arguments);
            };
            XMLHttpRequest.prototype.send = function () {
                try {
                    const u = this.__qscRecUrl || '';
                    if (/UploadStudyRecord/i.test(u)) note(kindOf(u));
                } catch (e) {
                    /* 忽略 */
                }
                return XS.apply(this, arguments);
            };
        } catch (e) {
            /* 装不上只是少了观测：guard() 会退化成「定时补」，一样能用 */
        }

        try {
            const of = window.fetch;
            if (typeof of === 'function' && !of.__qscRecorded) {
                const wf = function (input) {
                    try {
                        const s = String((input && input.url) || input || '');
                        if (/UploadStudyRecord/i.test(s)) note(kindOf(s));
                    } catch (e) {
                        /* 忽略 */
                    }
                    return of.apply(this, arguments);
                };
                wf.__qscRecorded = true;
                window.fetch = wf;
            }
        } catch (e) {
            /* 忽略 */
        }

        return log;
    },

    // ===== 三、读数 =====
    // 把旁观日志算成年龄，再包成一句状态。

    /**
     * 距上次记账请求多少毫秒；一次都没见过返回 -1。
     * @returns {number} -1 = 没见过任何 /UploadStudyRecord* 请求（钩子没装或还没开始记）
     */
    age() {
        const log = QSC.record.log;
        if (!log || !log.lastAt) return -1;
        return Date.now() - log.lastAt;
    },

    /**
     * 给 HUD / 调试脚本看的状态。
     * @returns {{age:number, begin:number, cont:number, end:number, pokes:number,
     *            attempts:number, lastPoke:object|null}}
     * 纯读，无副作用。
     */
    status() {
        const R = QSC.record;
        const log = R.log;
        return {
            age: R.age(),
            begin: log ? log.begin : 0,
            cont: log ? log.cont : 0,
            end: log ? log.end : 0,
            pokes: R.pokes,
            attempts: R.attempts,
            lastPoke: R.lastPoke,
        };
    },

    // ===== 四、补记账 =====
    // 超过阈值就照平台自己的入口补一发，不手拼请求、不改字段。

    /**
     * 记一次账（平台入口，参数由平台自己填）。
     *
     * force=true：不管岁数，立刻补（页面刚被冻醒时用 —— 那时 age 可能是「刚好还没超」）。
     * 返回 null 表示「不用补」，否则 { via, age }。
     *
     * @param {object} st 执行器状态；`st.active === false` 时（已被用户停掉）一律不补
     * @param {number|string} nodeId 当前课件节点 id（平台入口靠它定位节点）
     * @param {string} [why] 补发原因，写进 `lastPoke` 供 HUD/日志追溯
     * @param {boolean} [force] 跳过「年龄」判断，但仍受 25 秒限速约束
     * @returns {{at:number, why:string, via:string, age:number}|null}
     *     via: 'uploadStudyRecordBegin' | 'resume' | 'none' | 'err:…'
     * 副作用：调平台函数（会真的发 UploadStudyRecordBegin 请求）、改 `_lastPokeAt` /
     *         `attempts` / `pokes` / `lastPoke`，成功时还会把 `log.lastAt` 推到现在。
     */
    guard(st, nodeId, why, force) {
        const R = QSC.record;
        if (!st || st.active === false) return null;
        const id = nodeId != null ? String(nodeId) : '';
        if (!id) return null;

        const now = Date.now();
        // 注意：这里不能用 `| 0` 把时间戳转 int —— 毫秒时间戳早过了 2^31，`| 0` 会溢出成
        // 另一个数，节流判断永远为真，一次冻结就能把「补记账」打成每秒两次的请求洪水。
        if (now - (R._lastPokeAt || 0) < R.POKE_MIN_MS) return null;
        const age = R.age();
        if (age >= 0 && age < R.STALE_MS && !force) return null;

        R._lastPokeAt = now;
        R.attempts += 1;

        let via = '';
        try {
            if (typeof window.uploadStudyRecordBegin === 'function') {
                // 平台的入口：内部 resume() 自己判断 Begin / Continue / 挂定时器
                window.uploadStudyRecordBegin(id);
                via = 'uploadStudyRecordBegin';
            } else if (window.StudyRecordService && typeof window.StudyRecordService.resume === 'function') {
                const ids = st.ids || {};
                // 平台内联脚本里 classId 传的其实就是 teachPlanId（它自己也是这么传的）
                window.StudyRecordService.resume(
                    ids.classId || ids.teachPlanId || '',
                    ids.courseId || '',
                    id,
                    R.CONTENT_TYPE,
                    ids.teachPlanId || '',
                    null,
                );
                via = 'resume';
            } else {
                via = 'none';
            }
        } catch (e) {
            via = 'err:' + (e && e.message ? e.message : e);
        }

        R.lastPoke = { at: now, why: why || '', via, age };
        // 补完就当「刚刚记过账」：避免紧接着的下一拍又补一次
        if (via === 'uploadStudyRecordBegin' || via === 'resume') {
            R.pokes += 1;
            if (R.log) R.log.lastAt = now;
        }
        return R.lastPoke;
    },
};
