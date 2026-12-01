/**
 * 课件列表：读取一次、展平、缓存。
 *
 * 【位置】谁调、哪一页、进出什么：
 *   - 调用方：`QSC.driver`。课件阶段开始前 `QSC.courseware.load()` 读一次，把结果存进
 *     `st.nodes`（顺带写 `st.nodesAt`）；之后全靠 `index()` / `plays()` / `playables()`
 *     在内存里查，不再回页面读。HUD 用 `count()` / 节点上的 `sec`、`prog` 估剩余时间。
 *   - 页面：课程详情页 `CourseStudy`（目录树在内联变量 `coursewareMedias` 里）。
 *     播放页 CourseShow 上**不**再读一次 —— 那里根本没有这个变量。
 *   - 输入：无（`load()` 自己找 `window.coursewareMedias`，找不到就走 DOM 兜底）。
 *   - 输出：`load()` → `{ ok, source: 'coursewareMedias'|'dom', nodes: [...] }`，
 *     节点形如 `{ id, name, type, chapter, sec, prog }`（`sec` 秒，`prog` 0~1 或 -1 未知）。
 *   - 失败退回：内联变量没有（页面改版 / 数据还没到时调用）→ `fromDom()` 从左侧目录的
 *     `onclick` 里抠；DOM 也抠不到 → `{ ok: false, reason: 'empty' }`，driver 把课件阶段判失败。
 *
 * 所以不需要额外请求，也不必去解析 GetCoursewareTree 的签名参数。
 */
var QSC = (window.QSC = window.QSC || {});

QSC.courseware = {
    // ===== 一、读目录树 =====
    // 目录数据就在内联变量里，拿到算拿到，拿不到走 DOM 兜底。

    /**
     * 树结构在多长时间内视为有效（超过就当缓存过期，重新读）。
     * 12 小时是「一天之内不会变」的粗判：目录树一天里基本只增不改，
     * 而重读要多抓一次 CourseData，撞上平台的风控阈值就不划算（见 AGENTS.md 的频率预算）。
     */
    TTL: 12 * 3600 * 1000,

    /**
     * 页面内联的目录树。
     * 平台怪癖：这份数据是服务端渲染进 <script> 的，DOM ready 之后才一定在；
     * 早调会拿到 undefined，所以这里拿到空数组也当「没有」，让 `load()` 走兜底。
     * @returns {Array|null} 原始树（章节 + 叶子混排），没有则 null
     */
    tree() {
        const raw = window.coursewareMedias;
        return Array.isArray(raw) && raw.length ? raw : null;
    },

    // ===== 二、时长换算 =====
    // 各家字段名不一，还要分辨「给的是毫秒还是秒」。

    /**
     * 节点时长（秒）。
     *
     * 目录树里如果带了时长（平台字段名见过 `duration` / `timeLength` / `time` / `length` 这些写法），
     * 就用它来估「课件阶段还要多久」—— 比「已看过的视频平均时长」可靠得多：
     * 我只看了 4 个视频时，这 4 个的平均时长未必代表剩下 35 个。
     * 拿不到就返回 0，由 HUD 退回样本平均。
     *
     * @param {object} node 目录树节点
     * @returns {number} 秒；0 = 这棵树没带时长
     */
    secOf(node) {
        if (!node) return 0;
        const cands = [node.duration, node.timeLength, node.time, node.length, node.videoTime, node.sec];
        for (let i = 0; i < cands.length; i++) {
            const s = QSC.courseware.secVal(cands[i]);
            if (s > 0) return s;
        }
        return 0;
    },

    /**
     * 把 1398 / 1398000 / '23:18' / '1:02:03' 统一成秒。
     * @param {number|string} v
     * @returns {number} 秒；认不出来返回 0
     */
    secVal(v) {
        if (typeof v === 'number' && isFinite(v) && v > 0) {
            // 毫秒还是秒？超过 2.8 小时的数按毫秒处理
            // （10000 秒 ≈ 2.78 小时：单个课件几乎不可能有 2.8 小时，
            //   而毫秒值一定远大于它，这个分界两边都不会撞）
            return v > 10000 ? Math.round(v / 1000) : Math.round(v);
        }
        if (typeof v === 'string') {
            const t = v.trim();
            const hms = t.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
            if (hms) {
                if (hms[3]) return +hms[1] * 3600 + +hms[2] * 60 + +hms[3];
                return +hms[1] * 60 + +hms[2];
            }
            const num = parseFloat(t);
            if (isFinite(num) && num > 0) return Math.round(num);
        }
        return 0;
    },

    // ===== 三、已看进度 =====
    // 三条来源按可信度排，认不出来就老实返回 -1。

    /**
     * 已看比例（0~1），拿不到返回 -1。
     *
     * 这是「跳过已经看过的课件」的判据，所以宁可返回 -1 也不能猜：
     * 猜错一次就会把没看的视频永远跳过。三条来源按可信度排：
     *
     *   1. 百分比字段（progress / percent / studyPercent …）—— 平台自己算好的
     *   2. 已看秒数 ÷ 节点总时长 —— 字段名见 studyTime / learnTime / playTime …
     *   3. 布尔完成标记（finished / isFinished / completed / studied）
     *
     * 三条都没有就交给运行期实测（进页面读播放器的续播位置），见 driver.probeRatio。
     *
     * @param {object} node
     * @returns {number} 0~1；-1 = 未知（调用方必须当「不知道」处理，不能当 0）
     */
    progOf(node) {
        if (!node) return -1;
        const C = QSC.courseware;

        const pctFields = [
            'progress',
            'percent',
            'studyPercent',
            'learnPercent',
            'progressPercent',
            'finishPercent',
            'progressRate',
            'studyRate',
            'finishRate',
        ];
        const timeFields = [
            'studyTime',
            'studySecond',
            'studyDuration',
            'learnTime',
            'learnSecond',
            'playTime',
            'playSecond',
            'watchedTime',
            'lastTime',
            'currentTime',
        ];

        const pctIn = (o) => {
            if (!o || typeof o !== 'object') return -1;
            for (let i = 0; i < pctFields.length; i++) {
                const p = C.pctVal(o[pctFields[i]]);
                if (p >= 0) return p;
            }
            return -1;
        };
        const sec = C.secOf(node);

        const direct = pctIn(node);
        if (direct >= 0) return direct;

        // 有些平台把学习记录挂在子对象上（studyRecord / record / stat …）
        const subs = ['studyRecord', 'record', 'studyInfo', 'stat', 'progressInfo', 'watch'];
        for (let i = 0; i < subs.length; i++) {
            const p = pctIn(node[subs[i]]);
            if (p >= 0) return p;
        }

        if (sec > 0) {
            let hit = -1;
            for (let i = 0; i < timeFields.length && hit <= 0; i++) {
                hit = C.secVal(node[timeFields[i]]);
                if (hit <= 0) {
                    // 再看一层子对象
                    for (let k = 0; k < subs.length && hit <= 0; k++) {
                        const sub = node[subs[k]];
                        if (sub && typeof sub === 'object') hit = C.secVal(sub[timeFields[i]]);
                    }
                }
            }
            // 夹到 0~1：平台偶尔把「已看秒数」写成超过总时长（重看累计），不夹会算出 >1
            if (hit > 0) return Math.max(0, Math.min(1, hit / sec));
        }

        const flags = [node.finished, node.isFinished, node.completed, node.isCompleted, node.studied];
        for (let i = 0; i < flags.length; i++) {
            if (flags[i] === true) return 1;
        }
        return -1;
    },

    /**
     * 把 0.98 / 98 / '98%' 统一成 0~1；认不出来返回 -1。
     * @param {number|string} v
     * @returns {number} 0~1；-1 = 认不出来（或 >100 这种明显不是百分比的值）
     */
    pctVal(v) {
        if (typeof v === 'number' && isFinite(v) && v >= 0) {
            if (v > 100) return -1;
            // 1.0001 而不是 1：平台有时给 1.0000000001 这种浮点残留，
            // 当成「1 = 100%」就对了；而 2 一定是「2%」
            return v > 1.0001 ? Math.min(1, v / 100) : v;
        }
        if (typeof v === 'string') {
            const t = v.trim();
            const pct = t.match(/^(\d+(?:\.\d+)?)\s*%$/);
            if (pct) return Math.min(1, parseFloat(pct[1]) / 100);
            const f = parseFloat(t);
            if (isFinite(f) && f >= 0 && f <= 100) return f > 1.0001 ? Math.min(1, f / 100) : f;
        }
        return -1;
    },

    // ===== 四、展平与 DOM 兜底 =====
    // 树变列表、列表变兜底，两套来源归一成同一种节点。

    /**
     * 展平成叶子节点，保留所属章节名（HUD 上显示「专题一 …」更有信息量）。
     * 顺序即原树的深度优先顺序 = 平台上「上一个 / 下一个」的顺序。
     *
     * @param {Array} tree `coursewareMedias` 原始树
     * @returns {Array<{id:string, name:string, type:string, chapter:string, sec:number, prog:number}>}
     * 纯读，无副作用。
     */
    flatten(tree) {
        const out = [];
        const walk = (nodes, chapter) => {
            (nodes || []).forEach((n) => {
                const chap = n.type === 'chapter' ? n.name || chapter : chapter;
                if (n.nodes && n.nodes.length) {
                    walk(n.nodes, chap);
                } else if (n.id) {
                    out.push({
                        id: String(n.id),
                        name: n.name || String(n.id),
                        type: n.type || '',
                        chapter: chap || '',
                        sec: QSC.courseware.secOf(n),
                        prog: QSC.courseware.progOf(n),
                    });
                }
            });
        };
        walk(tree, '');
        return out;
    },

    /**
     * 兜底：`coursewareMedias` 不在时，从左侧目录的 onclick 里抠。
     *
     * 平台怪癖：目录行的 onclick 是 `clickNode('kcjs_5_3')` 这种内联调用 ——
     * id 只存在于这串字符串里，DOM 上没有 data-id。
     * @returns {Array} 同 `flatten()` 的节点形状；`type`/`chapter` 一律空（认不出来）
     */
    fromDom() {
        const out = [];
        const seen = new Set();
        document.querySelectorAll('[onclick*="clickNode"]').forEach((el) => {
            const m = (el.getAttribute('onclick') || '').match(/clickNode\(\s*['"]([^'"]+)['"]\s*\)/);
            if (!m || seen.has(m[1])) return;
            seen.add(m[1]);
            const txt = (el.innerText || '').trim().replace(/\s+/g, ' ');
            // 目录行尾巴上一般挂着时长（'23:18' / '1:02:03'），顺手收下
            const tm = txt.match(/(\d{1,2}:\d{2}(?::\d{2})?)\s*$/);
            out.push({
                id: m[1],
                name: txt || m[1],
                type: '',
                chapter: '',
                sec: tm ? QSC.courseware.secVal(tm[1]) : 0,
                prog: QSC.courseware.rowProg(el, txt),
            });
        });
        return out;
    },

    /**
     * DOM 兜底：目录行上有没有「已看多少」。
     * 认三种写法：行内百分比文字、进度条的 width、行上的「已学完」类标记。
     *
     * @param {Element} el 目录行元素
     * @param {string} [txt] 已经算过的 innerText（省一次读取）
     * @returns {number} 0~1；-1 = 行上没有任何进度痕迹
     */
    rowProg(el, txt) {
        const C = QSC.courseware;
        const text = txt != null ? txt : (el.innerText || '').replace(/\s+/g, ' ');
        const m = text.match(/(\d{1,3})\s*%/);
        if (m) return Math.min(1, parseInt(m[1], 10) / 100);
        const bar = el.querySelector('[style*="width"], [class*="progress"] > *, [class*="progress-bar"]');
        if (bar) {
            const w = (bar.getAttribute('style') || '').match(/width\s*:\s*([\d.]+)%/);
            if (w) return Math.min(1, parseFloat(w[1]) / 100);
        }
        const mark = el.className + ' ' + text;
        if (/已完成|已学完|已看完|已播放|\bfinished\b|\bcompleted\b|\bis-done\b/i.test(mark)) return 1;
        return -1;
    },

    // ===== 五、一次读完 =====
    // 对外只暴露这一个入口，调用方不用知道走的是哪条路。

    /**
     * 读一次课件列表。优先内联树，其次 DOM 兜底。
     * @returns {{ok:boolean, source?:string, nodes:Array, reason?:string}}
     *     `source` = 'coursewareMedias'（完整）/ 'dom'（缺 type 与章节名）；
     *     `ok: false` 时 reason='empty'，driver 据此判课件阶段失败。
     * 副作用：只读 DOM / window，不发请求。
     */
    load() {
        const tree = QSC.courseware.tree();
        if (tree) {
            const nodes = QSC.courseware.flatten(tree);
            if (nodes.length) return { ok: true, source: 'coursewareMedias', nodes };
        }
        const dom = QSC.courseware.fromDom();
        if (dom.length) return { ok: true, source: 'dom', nodes: dom };
        return { ok: false, reason: 'empty', nodes: [] };
    },

    // ===== 六、缓存与索引 =====
    // 判新鲜、查下标、数个数。

    /**
     * 缓存是否新鲜。
     * @param {object} state 执行器状态（要 `nodes` 数组与 `nodesAt` 时间戳）
     * @returns {boolean} true = 可以继续用，不用重读
     */
    fresh(state) {
        if (!state || !Array.isArray(state.nodes) || !state.nodes.length) return false;
        return Date.now() - (state.nodesAt || 0) < QSC.courseware.TTL;
    },

    /**
     * nodeId → 下标，找不到返回 -1。
     * 两边都转 String 比较：目录树的 id 是字符串，而 URL 参数里拿回来的是数字/字符串不定。
     * @param {Array} nodes
     * @param {string|number} id
     * @returns {number}
     */
    index(nodes, id) {
        if (!Array.isArray(nodes) || id == null) return -1;
        for (let i = 0; i < nodes.length; i++) {
            if (String(nodes[i].id) === String(id)) return i;
        }
        return -1;
    },

    /**
     * 统计：视频 / 非视频各多少个（HUD 与日志用）。
     * @param {Array} nodes
     * @returns {{total:number, video:number, other:number}}
     */
    count(nodes) {
        const out = { total: 0, video: 0, other: 0 };
        (nodes || []).forEach((n) => {
            out.total += 1;
            if (n.type === 'video') out.video += 1;
            else out.other += 1;
        });
        return out;
    },

    // ===== 七、可播判定 =====
    // 用静态 type 先把「永远看不完」的文字章节剔掉。

    /**
     * 这一节有没有视频可播（目录树 type 的静态判断）。
     *
     * 目录树里 `type: 'html'` 的就是「课程简介 / 教学大纲」这类纯文字章节 ——
     * 它们没有播放器、没有进度、永远不可能「看完」，把它们放进循环就是原地打转
     * （实测：第一大章那两个文字章节把轮次刷到了 148 轮，一晚上什么都没学）。
     *
     * type 为空说明列表是从 DOM 兜底抠出来的，认不出类型 —— 那就当它可能可播，
     * 进去用播放器实测一次，再由 driver 的运行时判定来处理。
     *
     * @param {object} node
     * @returns {boolean}
     */
    plays(node) {
        if (!node) return false;
        const t = String(node.type || '').toLowerCase();
        if (!t) return true;
        return t === 'video';
    },

    /**
     * 可播节点（保持原顺序）。
     * @param {Array} nodes
     * @returns {Array} 只含 `plays()` 为真的节点
     */
    playables(nodes) {
        return (nodes || []).filter((n) => QSC.courseware.plays(n));
    },
};
