/**
 * 课程总览：一次读取本教学计划下所有课程（全部学期）的状态与分数。
 *
 * 数据源就是课程列表页自己用的接口 CourseData（同源 POST，页面加载时 jQuery
 * 也在调它），所以读到的数字和列表卡片上印的一致，不需要逐门去翻课程页。
 * 只读：不发写请求，不改页面 DOM。
 *
 * 口径：面板只关心**平时分**（满分 100）。总分 = 平时×40% + 期末×60%，
 * 期末那部分要等考试出分，对「现在还能补什么」没有指导意义，所以不展示。
 *
 * 风控：平台的频率限制很硬（10 分钟 5 次就静默账号 15~60 分钟），
 * 所有请求都要先过 `spend()` 这本账；`load()` 和 `detail()` 都会记账。
 */
var QSC = (window.QSC = window.QSC || {});

QSC.list = {
    // ===== 一、常量与工具 =====

    /** 60 秒内重复点按钮直接用上次结果，不给平台添无谓的请求 */
    CACHE_MS: 60 * 1000,
    /** 学期锚点（当前学期是「2026年第2学期」这类）本地留存，换页也能正着标学期 */
    BAR_KEY: 'qsc-chalk-term-bar',
    BAR_TTL: 30 * 24 * 3600 * 1000,
    _cache: null,
    _at: 0,

    /** 接口里的分数是 "100" / "99分" / 99 三种混着来，统一成数字；空值给 null */
    num(value) {
        if (value == null) return null;
        if (typeof value === 'number') return isNaN(value) ? null : value;
        const m = String(value).match(/-?\d+(?:\.\d+)?/);
        return m ? parseFloat(m[0]) : null;
    },

    /** 保留一位小数（面板所有分数都按这个精度显示） */
    round1(value) {
        return value == null || isNaN(value) ? null : Math.round(value * 10) / 10;
    },

    /** 课程列表接口（列表页自己 loadData() 里 $.post 的那个地址） */
    endpoint() {
        return `https://${QSC.env.DEGREE_HOST}/${QSC.env.school()}/Student/Course/CourseData`;
    },

    /**
     * 列表页顶部那条「当前学期：2026年第2学期　开始时间…」
     * 拿来当学期序号的锚点：序号 → 真实学年学期名。
     * 课程详情页上没有这条，就用上次在列表页读到的（本地存一份，30 天内有效）。
     */
    readTermBar(doc) {
        const el = (doc || document).querySelector('.current-semester-bar');
        const text = el ? QSC.course.tidy(el.textContent) : '';
        const m = text.match(/当前学期[:：]\s*(\d{4})\s*年第\s*(\d)\s*学期/);
        if (m) {
            const bar = { name: `${m[1]}年第${m[2]}学期`, year: parseInt(m[1], 10), seq: parseInt(m[2], 10) };
            try {
                localStorage.setItem(QSC.list.BAR_KEY, JSON.stringify(Object.assign({ at: Date.now() }, bar)));
            } catch (e) {
                /* 隐私模式忽略 */
            }
            return bar;
        }
        try {
            const saved = JSON.parse(localStorage.getItem(QSC.list.BAR_KEY) || 'null');
            if (saved && saved.year && saved.seq && Date.now() - saved.at < QSC.list.BAR_TTL) {
                return { name: saved.name, year: saved.year, seq: saved.seq };
            }
        } catch (e) {
            /* 读不到就算了，退回第 N 学期 */
        }
        return null;
    },

    /**
     * 学期序号 → 「2026年第2学期」。
     * 平台只给序号（第 1/2/3…学期），有锚点就按「一年两学期」推算，没有就退回序号。
     */
    termLabel(term, ctx) {
        if (!term) return '';
        const bar = ctx && ctx.bar;
        const currentTerm = ctx && ctx.currentTerm;
        if (!bar || !currentTerm) return `第${term}学期`;
        const anchor = bar.year * 2 + (bar.seq - 1);
        const abs = anchor + (term - currentTerm);
        const year = Math.floor(abs / 2);
        const seq = (((abs % 2) + 2) % 2) + 1;
        return `${year}年第${seq}学期`;
    },

    /**
     * 接口里的一条课程 → 面板要用的形状。
     *
     * 只留面板真正会画的东西：课程身份 + 平时分 + 状态 + 学分 + 「还能补多少」。
     * 总分/期末/是否重修这些字段接口里有，但总览不展示，算出来也没人读，不留。
     */
    norm(c) {
        const n = QSC.list.num;
        const usual = n(c.usualScore);
        const other = n(c.otherScore);
        const wU = n(c.usualScoreWeight) || 0;
        const wO = n(c.otherScoreWeight) || 0;
        const noUsual = !!c.withoutUsualScore;
        const notStarted = (c.learnStatusName || '') === '未修';
        // 还能靠网上学习补回来的分：平时 + 其他两项的缺口，按权重折算到总分。
        // 不设平时分的课本来就没有这部分；未修的课还没开课，谈不上补，一律记 0。
        const recoverable =
            noUsual || notStarted ? 0 : QSC.list.round1((wU * (100 - (usual || 0)) + wO * (100 - (other || 0))) / 100);
        return {
            courseId: c.courseId == null ? null : String(c.courseId),
            name: c.courseName || '未命名课程',
            /** 教学计划课程 ID：补读单门平时分明细要用（CourseScore?teachplanCourseId=） */
            tpc: c.teachingPlanCourseId == null ? null : String(c.teachingPlanCourseId),
            teachPlanId: c.teachPlanId || null,
            periodId: c.periodId || null,
            term: c.term || 0,
            termLabel: '',
            status: c.learnStatusName || '',
            isCurrent: !!c.isCurrent,
            noUsual,
            credit: n(c.courseClassCredit),
            usual,
            recoverable,
        };
    },

    /**
     * 汇总 + 分组 + 顺位候选。
     *
     * @param {Array}  courses  CourseData 的 data 数组（原始条目）
     * @param {object} ctx      { bar, currentTerm }：学期锚点，用来把序号翻成「2026年第2学期」
     * @returns {object} {
     *   rows        逐门课（norm 之后的形状）
     *   groups      按学期倒序分组（最新在前），当前学期那条 current:true
     *   current     当前学期那一组（没有就 null）
     *   candidates  平时分没满 100 的课，已按「能补的优先」排好序
     *   summary     顶部那行统计
     * }
     */
    build(courses, ctx) {
        ctx = ctx || {};
        const rows = (courses || []).map(QSC.list.norm);
        const cur = rows.find((r) => r.isCurrent) || null;
        const currentTerm = ctx.currentTerm != null ? ctx.currentTerm : cur ? cur.term : null;
        const base = { bar: ctx.bar || null, currentTerm };
        rows.forEach((r) => {
            r.termLabel = QSC.list.termLabel(r.term, base);
        });

        // 学期 → 该学期的课；Object.keys 是字符串，排序前要转回数字
        const byTerm = {};
        rows.forEach((r) => {
            (byTerm[r.term] = byTerm[r.term] || []).push(r);
        });

        const groups = Object.keys(byTerm)
            .map(Number)
            .sort((a, b) => b - a)
            .map((term) => {
                const list = byTerm[term];
                // 均分只算已经出分的（已通过）；在修那几门期末还没考，算进去会把均分拉成 40
                const scored = list.filter((r) => r.status === '已通过' && !r.noUsual && r.usual != null);
                return {
                    term,
                    label: QSC.list.termLabel(term, base),
                    courses: list,
                    count: list.length,
                    current: term === currentTerm,
                    studying: list.filter((r) => r.status === '在修').length,
                    avg: scored.length ? QSC.list.round1(scored.reduce((a, r) => a + r.usual, 0) / scored.length) : null,
                };
            });

        // 统计口径：没开课的（未修）不进「均分」和「未满」，否则一学期没开课就把均分打到 0
        const withUsual = rows.filter((r) => !r.noUsual && r.usual != null && r.status !== '未修');
        const summary = {
            total: rows.length,
            /** 未开课的课数 */
            pending: rows.filter((r) => r.status === '未修').length,
            /** 平台不给平时分的课（入学教育 / 专业实习 / 毕业论文） */
            noUsual: rows.filter((r) => r.noUsual).length,
            /** 平时分已经拿满 100 的 */
            usualFull: withUsual.filter((r) => r.usual >= 100).length,
            /** 平时分还没满、且已经开课的 */
            underfull: withUsual.filter((r) => r.usual < 100 && r.status !== '未修').length,
            /** 平时分均分（只算有平时分的课） */
            avg: withUsual.length ? QSC.list.round1(withUsual.reduce((a, r) => a + r.usual, 0) / withUsual.length) : null,
            credit: QSC.list.round1(rows.reduce((a, r) => a + (r.credit || 0), 0)),
        };

        /**
         * 顺位候选（平时分 < 100 的课，含还没开课的）：
         * 能补的排前面 → 在修优先于未开课 → 学期由新到旧 → 平时分低的在前 → 名字。
         * 面板默认露 3 条，收起当前学期后露 6 条。
         */
        const RANK = { 在修: 3, 未修: 2, 已通过: 1 };
        const pool = rows.filter((r) => !r.noUsual && r.usual != null && r.usual < 100);
        pool.sort(
            (a, b) =>
                (b.recoverable || 0) - (a.recoverable || 0) ||
                (RANK[b.status] || 0) - (RANK[a.status] || 0) ||
                b.term - a.term ||
                a.usual - b.usual ||
                String(a.name).localeCompare(String(b.name))
        );

        return {
            ok: true,
            rows,
            groups,
            current: groups.find((g) => g.current) || null,
            candidates: pool,
            summary,
            currentTerm,
            bar: base.bar,
            fetchedAt: null,
        };
    },

    // ===== 四、请求预算（平台风控的账本） =====
    //
    // 实测：10 分钟内刷新/抓取超过 5 次，账号就被丢进 FrozenAccount 静默页
    // （第一次 15 分钟，第二次 60 分钟），期间学习时长全都不算。
    // 这本账和 AGENTS.md 的硬边界是同一条规矩，抓课程列表和抓单门明细共用它。

    BUDGET_KEY: 'qsc-chalk-req',
    BUDGET_MAX: 5,
    BUDGET_WINDOW: 10 * 60 * 1000,

    /** 最近这一窗口内的请求时间戳（localStorage 里就是个 number 数组） */
    reqLog() {
        try {
            const arr = JSON.parse(localStorage.getItem(QSC.list.BUDGET_KEY) || '[]');
            return Array.isArray(arr) ? arr.filter((t) => typeof t === 'number') : [];
        } catch (e) {
            return [];
        }
    },

    /** 最近 10 分钟还能发几个请求 */
    budgetLeft() {
        const now = Date.now();
        const recent = QSC.list.reqLog().filter((t) => now - t < QSC.list.BUDGET_WINDOW);
        return Math.max(0, QSC.list.BUDGET_MAX - recent.length);
    },

    /** 记账；预算用完返回 false，调用方就别发了 */
    spend() {
        const now = Date.now();
        const recent = QSC.list.reqLog().filter((t) => now - t < QSC.list.BUDGET_WINDOW);
        if (recent.length >= QSC.list.BUDGET_MAX) return false;
        recent.push(now);
        try {
            localStorage.setItem(QSC.list.BUDGET_KEY, JSON.stringify(recent));
        } catch (e) {
            /* 隐私模式：内存里也留不住，后面的请求会继续走，但至少不会更糟 */
        }
        return true;
    },

    // ===== 五、单门课的平时分明细（分段进度条用） =====
    //
    // 总览的分段条要知道「登录 15/15、课件 30/35、资料 25/25、作业 0/25」这种构成，
    // 这份数据只有 CourseScore 接口有，一门课一次请求。所以：
    //   · 只给「还有缺口」的课补（`recoverable > 0`），满分课不读；
    //   · 读完缓存 6 小时，刷新面板不重复请求。

    ITEMS_KEY: 'qsc-chalk-items',
    ITEMS_TTL: 6 * 3600 * 1000,

    /** 整张缓存表：courseId → { at, items } */
    itemsCache() {
        try {
            const o = JSON.parse(localStorage.getItem(QSC.list.ITEMS_KEY) || '{}');
            return o && typeof o === 'object' ? o : {};
        } catch (e) {
            return {};
        }
    },

    /** 读某门课缓存的明细；过期或没有返回 null */
    itemsOf(course) {
        if (!course || !course.courseId) return null;
        const hit = QSC.list.itemsCache()[course.courseId];
        if (!hit || !Array.isArray(hit.items) || !hit.items.length) return null;
        if (Date.now() - (hit.at || 0) > QSC.list.ITEMS_TTL) return null;
        return hit.items;
    },

    /** 写缓存，只留最近 30 门（localStorage 有配额，别为了缓存把别的键挤掉） */
    saveItems(course, items) {
        const all = QSC.list.itemsCache();
        all[course.courseId] = { at: Date.now(), items };
        try {
            const keys = Object.keys(all);
            if (keys.length > 30) {
                keys.sort((a, b) => (all[a].at || 0) - (all[b].at || 0))
                    .slice(0, keys.length - 30)
                    .forEach((k) => delete all[k]);
            }
            localStorage.setItem(QSC.list.ITEMS_KEY, JSON.stringify(all));
        } catch (e) {
            /* 存不下就算了，下次再读 */
        }
    },

    /**
     * 读一门课的平时分构成（登录/课件/资料/作业各自的满分与已得分）。
     * 受预算限制：没有缓存就先记账，账上没额度直接返回 `{ok:false, reason:'budget'}`，不抛异常。
     * 只有满分 > 0 的项才留——满分 0 表示这门课不考这一项，画进分段条只会是空段。
     */
    async detail(course) {
        const cached = QSC.list.itemsOf(course);
        if (cached) return { ok: true, items: cached, cached: true };
        if (!course || !course.tpc) return { ok: false, reason: 'no-tpc' };
        if (!QSC.list.spend()) return { ok: false, reason: 'budget' };
        const res = await QSC.score.load({
            ids: { courseId: course.courseId, teachplanCourseId: course.tpc },
            school: QSC.env.school(),
        });
        if (!res || !res.ok) return { ok: false, reason: (res && res.reason) || 'failed' };
        const items = (res.items || [])
            .filter((it) => it.full > 0)
            .map((it) => ({ name: it.name, score: it.score == null ? 0 : it.score, full: it.full }));
        if (!items.length) return { ok: false, reason: 'no-items' };
        QSC.list.saveItems(course, items);
        return { ok: true, items };
    },

    /**
     * 拉一次全量课程列表（唯一对外入口）。
     *
     * @param {object}  ctx     { bar }：学期锚点，见 readTermBar()
     * @param {boolean} force   true = 无视 60 秒缓存
     * @returns {object} build() 的结果；失败时 `{ok:false, reason, message}`，永远不抛
     *
     * 三道闸：60 秒缓存 → 10 分钟 5 次预算 → 真正 fetch。
     * 预算不够时**一个请求都不发**，直接把原因交给面板去提示。
     */
    async load(ctx, force) {
        const now = Date.now();
        if (!force && QSC.list._cache && now - QSC.list._at < QSC.list.CACHE_MS) return QSC.list._cache;

        // 抓课程列表也算一次请求：10 分钟内超过 5 次就直接不给发
        if (!QSC.list.spend()) {
            return {
                ok: false,
                reason: 'budget',
                message: '10 分钟内已经抓过 5 次了，先歇一会儿（平台有风控）',
                fetchedAt: new Date(),
            };
        }

        const url = QSC.list.endpoint();
        let payload = null;
        try {
            const res = await fetch(url, {
                method: 'POST',
                credentials: 'include',
                headers: {
                    accept: 'application/json, text/javascript, */*; q=0.01',
                    'x-requested-with': 'XMLHttpRequest',
                },
                cache: 'no-store',
            });
            if (!res.ok) {
                const err = new Error(`HTTP ${res.status}`);
                err.status = res.status;
                throw err;
            }
            payload = await res.json();
        } catch (e) {
            return {
                ok: false,
                reason: e.status === 401 || e.status === 403 ? 'unauthorized' : 'request-failed',
                message: e.message,
                url,
                fetchedAt: new Date(),
            };
        }

        if (!payload || payload.hr !== 0 || !Array.isArray(payload.data)) {
            return {
                ok: false,
                reason: 'bad-response',
                message: (payload && (payload.msg || payload.message)) || '接口没有返回课程列表',
                url,
                fetchedAt: new Date(),
            };
        }
        if (!payload.data.length) {
            return { ok: false, reason: 'empty', message: '本教学计划下没有课程', url, fetchedAt: new Date() };
        }

        const built = QSC.list.build(payload.data, ctx || {});
        built.fetchedAt = new Date();
        built.url = url;
        QSC.list._cache = built;
        QSC.list._at = now;
        return built;
    },
};
