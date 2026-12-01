/**
 * 执行器：自动课件学习的状态机。
 *
 * 每次整页跳转只推进一格，状态全部落在 localStorage：
 *
 *   课程页「开始学习」
 *        └─ 读一次课件列表 → 写入状态 → 打开「第一个该看的」课件
 *              └─ CourseShow 页（每个课件一来一回）
 *                    ├─ 重新读成绩（需求 6）
 *                    ├─ 课件满分？→ 停（需求 7）
 *                    ├─ 这一节已经看过 ≥95%？→ 跳过，不播（需求 8）
 *                    ├─ 没有视频 → 5 秒后下一个（需求 2）
 *                    └─ 有视频 → 2 倍速自动播放 + 锁暂停 → 播完 2 秒后下一个（需求 3）
 *                          └─ 切下一个之前查累计观看时长
 *                                ├─ ≥15 分钟且登录分没满 → 去课程页打卡，回来继续（需求 4）
 *                                └─ 否则直接下一个
 *                                      └─ 到末尾回第一个，轮次 +1（需求 5）
 *
 * 两轮制（需求 8）：
 *   第 1 轮 —— 只挑「还没看 / 没看完」的，2 倍速跑，看过 95% 以上的直接跳；
 *   第 2 轮 —— 第 1 轮把所有课件都推过 95% 之后才开始，从第 1 节起 1 倍速复看，不再跳。
 *   两轮的进度都记在 state.seen（nodeId → 0~1），跨页 / 跨刷新有效。
 */
var QSC = (window.QSC = window.QSC || {});

/**
 * QSC.driver —— 学习执行器：跨页状态机 + 逐格推进。
 *
 * 谁点火：src/main.js 的 QSC.app.start() 按页型分派到 bootStudy / bootShow /
 *   bootMaterials / bootQuiz；课程页的「开始学习」按钮走 start()，HUD 的停止按钮走 stop()。
 * 状态机：start() 落一份 state → 每个页面只推进一格 → 播放页 onShow() 读分 / 探进度 /
 *   播或跳过 → runVideo() 心跳计时 + 看门狗盯满分 → 播完 advance() 换节点，或
 *   goAfterStudy() / enterEbook() / enterQuiz() 换阶段 → 三段满分 finish() 收工；
 *   fail() 是「做不下去了，停下来等人工」的另一条出口。
 * 数据通路只有一条：内存 → state（localStorage）→ 整页跳转；页面一刷新内存就没了。
 * 协作：store（落盘）、hud（浮层）、vital（心跳/等待底座）、player（播放器接管）、
 *   record（记账看护）、ebook / quiz / courseware / score / planner / env（各业务面）、
 *   awake（Web Lock 抗冻结）。
 */
QSC.driver = {
    /**
     * ============ 运行时状态字典 ============
     * 分组原则：整页跳转（每次 location.assign 都是一次刷新）会清空下面所有内存字段，
     * 想活过一页的数据必须写进 QSC.store 的那份 state。
     *
     * 【常量 · 全生命周期只读】
     *   SKIP_RATIO 已看比例 ≥ 它就判「这节不用再播」：0.95，给片尾与计时误差留 5%。
     *   NOVID_TRIES type 说是 video 却等不到播放器，连续几次才判死：2 次，第一次当网络抖动。
     *
     * 【本页内 · 每次整页跳转归零】
     *   localMs    本页累计的观看毫秒（已按 progRate 折算成学习进度时长），跳走前必须 settle()。
     *   leaving    本页已在跳走途中：心跳与事件回调看到它就收手，防止一次跳跃触发两遍 advance。
     *   score      本页最近一次读到的成绩快照（收工刷新、作业选卷复用它，省一次请求）。
     *   progRate   本页播放倍速（1 / 2），心跳按它折算时长；HUD 也读它显示「2×」。
     *   vNodeId    本页正在播的 nodeId；空串 = 本页没在播。
     *   vRatio     本页观察到的已看比例（-1 = 还没测出来），跳走时写进 state.seen。
     *   live       本页持有的 state 对象引用（停止时要连内存那份一起改，见 stop()）。
     *   _beatCb    注册在 QSC.vital 上的心跳回调，detachBeat() 负责退订。
     *   _beatAt    上一拍心跳的时间，用来算两次心跳之间的 gap。
     *   segHandle  资料阶段本段的窗口句柄（只有 native / manual 模式有；null = 无窗模式）。
     *   segStart   本段开始时间（毫秒），本段时长与「实际用了多久」都按它算。
     *   vCounted   本页视频时长是否已记进 state.videoSecSum / state.durs（每页只记一次）。
     *   scoreFails 连续几次读不到成绩（≥4 次就 fail：读不到分等于判不了满分，空转更糟）。
     *   wdAt       看门狗上一次跑的时间（6 秒一次，只读本地状态判满分 / 换段）。
     *   seenAt     已看进度上一次落盘的时间（15 秒一次，长视频播到一半崩了也保住进度）。
     *   lastBeat   上一拍心跳的墙钟；断档 >90 秒 = 页面被浏览器冻过，回来要补记账。
     *   recAt      记账看护上一次跑的时间（60 秒一次，补平台没发出去的 Continue）。
     *   progCt     上一次采样到的播放位置，用来判「进度条动没动」。
     *   stuckSince 从什么时候开始不动（paused 45 秒 / 在播但不动 90 秒 → healPage）。
     *
     * 【跨页保留 · 活在 QSC.store 的 state 里（结构由 store.js 定义，本文件只读写）】
     *   v / active / phase      版本号、是否在跑、当前阶段（study / ebook / quiz / done）。
     *   ids                     课程四件套（courseId / teachPlanId / periodId / classId …）。
     *   nodes / nodesAt / nodeSource  课件列表与读取时间（TTL 走 courseware.fresh）。
     *   index / round / pass    当前第几个、第几轮、快进轮(1) / 复看轮(2)。
     *   seen / novid / durs     逐节点已看比例 / 无视频标记 / 实测秒数 —— 跳过判定的全部依据。
     *   skips / watchMs / thresholdMs / punches  跳过数、累计观看、打卡阈值、已打卡次数。
     *   punch                   打卡待办 { pending, returnIndex, at, before }。
     *   broken / reloads / heal 打不开的节点、自救次数、最近一次自救现场。
     *   ebook / quiz            资料阶段与作业阶段的子状态（结构见 store.emptyQuiz 与 docs/08、11）。
     *   studyScore / studyFull 等三段分数  进页面时读一次，之后由 readScore() 刷新。
     * ==================================
     */
    /** 已看比例到这个数就算「这一节不用再播了」 */
    SKIP_RATIO: 0.95,

    /** type 说是 video 但等不到播放器，连续几次才判「这节真没有视频」 */
    NOVID_TRIES: 2,

    /** 本次页面内累计的观看毫秒（跳出页面前结算进 state.watchMs） */
    localMs: 0,
    /** 本页已经在跳走途中：心跳 / 事件回调看到它就收手，防止一次跳跃触发两次 advance */
    leaving: false,
    /** 本页最近一次读到的成绩快照：收工后刷新、作业选卷复用它，省一次请求 */
    score: null,
    /** 本页的播放速度（1 / 2），心跳按它把真实时长折算成「学习进度时长」 */
    progRate: 1,
    /** 本页观察到的已看比例与该节点 id（离开页面时写进 state.seen） */
    vRatio: -1,
    /** 本页正在播的 nodeId；空串 = 本页没在播 */
    vNodeId: '',
    /** 本页持有的状态对象引用：停止时要把它一起改掉，
     *  否则 ended 事件回来后 store.write(st) 会把 active 又写回 true（复活任务） */
    live: null,
    /** 心跳计时的回调与会话（QSC.vital 每 500ms 一次，前后台同频） */
    _beatCb: null,
    /** 上一拍心跳的时间，用来算两次心跳之间的 gap（播放事件里会重置） */
    _beatAt: 0,
    /** 资料阶段：当前这一段的窗口句柄与开始时间（只在单个文档内有效） */
    segHandle: null,
    /** 本段开始的墙钟（毫秒）：段时长、以及本段「实际用了多久」都按它算 */
    segStart: 0,
    /** 当前这个课件页的时长有没有记过（每页记一次） */
    vCounted: false,
    /** 连续几次读不到成绩（读不到就没法判满分，空转比停下来更糟） */
    scoreFails: 0,
    /** 看门狗上一次跑的时间（本地状态判定，6 秒一次） */
    wdAt: 0,
    /** 已看进度上一次落盘的时间（长视频播到一半也要保住进度） */
    seenAt: 0,
    /** 上一次心跳的墙钟时间（识别「页面刚被冻醒」用） */
    lastBeat: 0,
    /** 记账看护上一次跑的时间 */
    recAt: 0,
    /** 卡死看护：上一次看到的播放位置 / 从什么时候开始不动 */
    progCt: null,
    /** 从什么时候开始不动了：paused 45 秒 / 在播但进度不动 90 秒 → healPage */
    stuckSince: 0,

    // ===== 一、工具与等待 =====
    // 流程位置：最底层。所有「等一会儿」都从这里出去（心跳底座 + HUD 反馈），本文件其他段都调它。

    /**
     * ms 级随机抖动：所有等待 / 重试间隔都过它，别让节奏精确到能被看成机器。
     * @param {number} a 下限（含）
     * @param {number} b 上限（不含）
     * @returns {number} [a, b) 之间的浮点数
     */
    rand(a, b) {
        return a + Math.random() * (b - a);
    },

    /**
     * 所有等待的底座。
     *
     * 不走 setTimeout：答题页切到别的标签页 / 最小化窗口后，Chromium 会把主线程定时器
     * 节流到 1 秒甚至 1 分钟一次，一串 `sleep(900)` 的循环就从「几十秒等完」变成
     * 「几分钟不动」，看起来就是任务卡死。QSC.vital 的心跳在 worker 里，不受这层节流。
     *
     * onBeat(elapsedMs) 每拍调一次，用来刷 HUD。
     * @param {number} ms 至少等多久（毫秒）
     * @param {function(number):void} [onBeat] 每拍回调，入参是已等毫秒数（用来刷 HUD）
     * @returns {Promise<void>} 心跳或兜底 setTimeout（ms+8000）谁先到就 resolve，不会 reject
     * 副作用：QSC.vital.on / off、setTimeout；不碰 DOM
     */
    _tick(ms, onBeat) {
        const D = QSC.driver;
        return new Promise((resolve) => {
            const t0 = Date.now();
            let done = false;
            let guard = null;
            const fin = () => {
                if (done) return;
                done = true;
                try {
                    QSC.vital.off(beat);
                } catch (e) {
                    /* 忽略 */
                }
                if (guard) clearTimeout(guard);
                resolve();
            };
            const beat = () => {
                // 用户点了停止：立刻收工，别等剩下的时间
                if (D.live && D.live.active === false) return fin();
                const el = Date.now() - t0;
                if (onBeat) {
                    try {
                        onBeat(el);
                    } catch (e) {
                        /* 渲染出错不影响等待本身 */
                    }
                }
                if (el >= ms) fin();
            };
            try {
                QSC.vital.start();
                QSC.vital.on(beat);
            } catch (e) {
                /* worker 起不来：只剩下面的兜底 setTimeout（前台照常，后台会被节流） */
            }
            // 兜底：心跳被平台回收、或页面被冻结时，起码还能醒过来
            guard = setTimeout(fin, ms + 8000);
            beat();
        });
    },

    /**
     * 静默等待（毫秒级抖动、轮询间隔），不碰 HUD
     * @param {number} ms 静默等待毫秒
     * @returns {Promise<void>} 同上，只是不画 HUD
     */
    sleep(ms) {
        return QSC.driver._tick(ms, null);
    },

    /**
     * 有反馈的等待：HUD 的动作行写 label，进度条按 ms 走，10 秒以上带倒计时。
     * 这是「让用户知道在等，而不是以为脚本挂了」的唯一入口。
     * @param {number} ms 总时长（毫秒）
     * @param {string} label HUD 动作行文案
     * @param {function(number,number):void} [onTick] 自定义每拍渲染（el, ms）；给了就不画默认进度条
     * @returns {Promise<void>} 用户点停止会提前 resolve（不 reject）
     * 副作用：改 HUD（Shadow DOM 内），不写 localStorage
     */
    wait(ms, label, onTick) {
        const D = QSC.driver;
        const st = D.live || QSC.store.read();
        return D._tick(ms, (el) => {
            if (onTick) return onTick(el, ms);
            QSC.hud.waitTick(st, el, ms, label);
        });
    },

    /**
     * 毫秒 → `m:ss`。负数 / null 一律当 0：HUD 与消息里的时长统一走这里。
     * @param {number} ms
     * @returns {string} 例如 `2:05`
     */
    fmtMs(ms) {
        const s = Math.max(0, Math.round((ms || 0) / 1000));
        const m = Math.floor(s / 60);
        const r = s % 60;
        return `${m}:${String(r).padStart(2, '0')}`;
    },

    /**
     * 15 分钟阈值 + 0~2 分钟抖动。
     * 抖动只向上，保证「满 15 分钟」这条硬线不会被提前触发。
     * @returns {number} 本次的打卡阈值（毫秒），15~17 分钟
     */
    thresholdMs() {
        const P = QSC.planner.POLICY;
        const base = P.LOGIN_BRIDGE_THRESHOLD_MIN;
        const jitter = P.LOGIN_BRIDGE_JITTER_MIN;
        return Math.round((base + Math.random() * jitter) * 60000);
    },

    /**
     * 本课程的站点根 `https://<DEGREE_HOST>/<school>`，下面所有页面 URL 都由它拼。
     * @returns {string}
     */
    host() {
        return `https://${QSC.env.DEGREE_HOST}/${QSC.env.school()}`;
    },

    // ===== 二、已看进度与候选节点 =====
    // 流程位置：决定「下一节看哪个、这一节要不要跳过」的全部判据都在这一段，只读状态、不发请求。

    /**
     * 本任务当前速度：第 1 轮 2 倍速扫，第 2 轮 1 倍速复看
     * @param {object} st 状态
     * @returns {number} 1 = 复看轮，2 = 快进轮
     */
    speedOf(st) {
        return (st && (st.pass | 0) === 2) ? 1 : 2;
    },

    /**
     * 把列表里读到的进度写进 state.seen（只在开始时做一次）
     * @param {object} st 状态；会就地建 st.seen 并写入列表读到的进度
     * @returns {number} 本次新写入（或抬高）的节点数
     * 副作用：改 st.seen（落盘由调用方做）
     */
    seedSeen(st) {
        if (!st) return 0;
        st.seen = st.seen && typeof st.seen === 'object' ? st.seen : {};
        let n = 0;
        (st.nodes || []).forEach((node) => {
            if (!node || node.id == null) return;
            const p = typeof node.prog === 'number' ? node.prog : -1;
            if (p < 0) return;
            const id = String(node.id);
            if (!(st.seen[id] >= p)) {
                st.seen[id] = p;
                n += 1;
            }
        });
        return n;
    },

    /**
     * 某个节点的已看比例：列表进度与本地实测取较大值，都没有则 -1
     * @param {object} st 状态
     * @param {object} node 课件节点（{ id, prog, … }）
     * @returns {number} 0~1；两边都没有则 -1（= 进度未知，按「没看过」处理）
     */
    ratioOf(st, node) {
        if (!node) return -1;
        const id = String(node.id);
        const saved = st && st.seen && typeof st.seen[id] === 'number' ? st.seen[id] : -1;
        const listed = typeof node.prog === 'number' ? node.prog : -1;
        if (saved < 0) return listed;
        if (listed < 0) return saved;
        return Math.max(saved, listed);
    },

    /**
     * 写一条本页实测的已看比例（只增不减）
     * @param {object} st 状态
     * @param {string|number} nodeId 节点 id
     * @param {number} ratio 0~1 的实测比例；<0 视为「没测到」，直接忽略
     * 副作用：改 st.seen（只增不减、封顶 1），落盘由调用方做
     */
    noteRatio(st, nodeId, ratio) {
        if (!st || nodeId == null || !(ratio >= 0)) return;
        st.seen = st.seen && typeof st.seen === 'object' ? st.seen : {};
        const id = String(nodeId);
        const cur = typeof st.seen[id] === 'number' ? st.seen[id] : -1;
        if (ratio > cur) st.seen[id] = Math.min(1, ratio);
    },

    /**
     * 下一个该看哪个（返回下标；-1 = 可播课件都看过 95% 以上，该开复看轮了）。
     *
     * 第 1 轮的两档排队，正是需求里「优先看还没看的」：
     *   一档 = 完全没看过（或进度未知，宁可当没看过，多播一遍也别漏）
     *   二档 = 看了一半（0~95%）
     * 两档内部都按目录顺序往后走，不来回横跳 —— 每跳一格都是一次整页加载。
     * 第 2 轮不再过滤：这一轮的目的就是把每节从头再放一遍。
     *
     * 两轮都不进「死的」节点：打不开的（broken）、以及没有视频的（novid，
     * 课程简介 / 教学大纲这类文字章节）。文字章节永远「没看过」，留在候选里
     * 就会和另一个文字章节互相顶位置，轮次一夜刷到一百多轮。
     * @param {object} st 状态
     * @param {number} [from] 从哪个下标往后扫；省略 = 从 st.index 往后（并排除自己）
     * @returns {number} 下一个要进的下标；-1 = 第 1 轮扫完（该开复看轮）或第 2 轮无可播
     */
    nextIndex(st, from) {
        const D = QSC.driver;
        const nodes = (st && st.nodes) || [];
        const n = nodes.length;
        if (!n) return 0;
        const cur = from == null ? Math.max(0, Math.min(n - 1, st.index | 0)) : from;
        if ((st.pass | 0) === 2) {
            for (let k = 1; k <= n; k++) {
                const j = (((cur + k) % n) + n) % n;
                if (!D.isDead(st, nodes[j])) return j;
            }
            return -1;
        }

        const fresh = [];
        const half = [];
        for (let k = 1; k <= n; k++) {
            const j = (((cur + k) % n) + n) % n;
            // 别把自己算成「下一个」：只剩自己在未看档时，那说明这一节刚开过，
            // 不是「下一个还是它」（单节点课程除外）
            if (from == null && n > 1 && j === (st.index | 0)) continue;
            if (D.isDead(st, nodes[j])) continue;
            const r = D.ratioOf(st, nodes[j]);
            if (r < 0.02) fresh.push(j);
            else if (r < D.SKIP_RATIO) half.push(j);
        }
        if (fresh.length) return fresh[0];
        if (half.length) return half[0];
        return -1;
    },

    /**
     * 这个节点还要不要进。
     *
     * 三种「死」法：打不开（broken，healPage 两次自救都失败）、没有视频
     * （novid，静态 type 判出来或运行时实测两次都没播放器）、以及目录树里
     * type 根本不是 video 的（老状态没有 novid 字段时靠这条兜住）。
     * @param {object} st 状态（读 st.broken / st.novid）
     * @param {object} node 课件节点
     * @returns {boolean} true = 这一节永远不进（打不开 / 没视频 / 目录 type 不是 video）
     */
    isDead(st, node) {
        if (!node) return true;
        const id = String(node.id || '');
        if (!id) return true;
        if (st && st.broken && st.broken[id]) return true;
        const nv = st && st.novid && st.novid[id];
        if (nv && nv.bad) return true;
        return !QSC.courseware.plays(node);
    },

    /**
     * 还能播的节点下标（保持目录顺序）
     * @param {object} st 状态
     * @returns {number[]} 可播节点的下标数组（升序）
     */
    aliveIndexes(st) {
        const D = QSC.driver;
        const out = [];
        ((st && st.nodes) || []).forEach((node, i) => {
            if (!D.isDead(st, node)) out.push(i);
        });
        return out;
    },

    /**
     * 可播 / 无视频 各几个（HUD 与面板用）
     * @param {object} st 状态
     * @returns {{total:number, playable:number, dead:number}} 总数 / 可播 / 死的
     */
    counts(st) {
        const D = QSC.driver;
        const nodes = (st && st.nodes) || [];
        const alive = D.aliveIndexes(st);
        return { total: nodes.length, playable: alive.length, dead: nodes.length - alive.length };
    },

    /**
     * 标记一节「没有视频」。
     *
     * 两个来源，可信度不同，所以要计较次数：
     *   type    —— 目录树自己写的 type='html'，静态事实，一次就够；
     *   runtime —— type 说是 video 但页面里 6 秒都没等到播放器，可能是网络抖动，
     *              给两次机会，两次都空才扫地出门（宁可多进一次，也别把真视频漏掉）。
     *
     * 标记过的不再参与循环，也不再进复看轮；状态落在 localStorage，跨页有效。
     * @param {object} st 状态（就地改 st.novid 并落盘）
     * @param {object} node 课件节点
     * @param {string} why `type`（目录静态判定，一次即死）| `runtime`（运行时没等到播放器，要 NOVID_TRIES 次）
     * @param {boolean} [quiet] true = 不弹 HUD（开局批量标记文字章节时用）
     * @returns {boolean} 这一节是否已被判死
     * 副作用：写 localStorage、改 HUD（warn 提示）
     */
    markNoVideo(st, node, why, quiet) {
        const D = QSC.driver;
        if (!st || !node) return false;
        const id = String(node.id || '');
        if (!id) return false;
        st.novid = st.novid && typeof st.novid === 'object' ? st.novid : {};
        const rec = st.novid[id] || { n: 0 };
        rec.n = (rec.n | 0) + 1;
        rec.why = why || '';
        rec.at = Date.now();
        if (why === 'type' || rec.n >= D.NOVID_TRIES) rec.bad = 1;
        st.novid[id] = rec;
        QSC.store.write(st);
        if (rec.bad && !quiet) {
            const idx = QSC.courseware.index(st.nodes, id);
            const name = node.name || id;
            QSC.hud.msg(`第 ${idx + 1} 个「${name}」没有视频 · 已标记，以后不再进`);
            QSC.hud.notice('warn', '无视频章节', `${name} · 已标记，循环时跳过`, { key: 'novid-' + id });
        }
        return !!rec.bad;
    },

    /**
     * 第 1 轮扫完（每节都 ≥95%）→ 从第一个能播的节点开始 1 倍速复看
     * @param {object} st 状态；会改 pass / speed / round / index 并落盘
     * @returns {object} 同一个 st（方便链式写）
     */
    startPass2(st) {
        const D = QSC.driver;
        const alive = D.aliveIndexes(st);
        st.pass = 2;
        st.speed = 1;
        st.round = 2;
        st.index = alive.length ? alive[0] : 0;
        QSC.store.write(st);
        const n = alive.length;
        const dead = (st.nodes || []).length - n;
        if (!n) {
            QSC.hud.msg('没有可播的视频课件 · 停在原处');
            return st;
        }
        QSC.hud.msg(`全部 ${n} 个可播课件都已看过 95% 以上 · 从第 ${st.index + 1} 个开始 1 倍速复看`);
        QSC.hud.notice(
            'go',
            '首轮扫完',
            `${n} 个可播课件都看过了${dead ? ` · 另有 ${dead} 个无视频/打不开` : ''} · 转 1 倍速复看`,
            { key: 'pass2' }
        );
        return st;
    },

    /**
     * 播放页实测已看比例：播放器自己的续播位置 ÷ 视频总长。
     *
     * 为什么要这一手：列表里的进度字段是什么名字，各家平台都不一样，读不到就永远
     * 判不出「这节看过了」。播放器会从平台记录的位置续播，那个位置是真实存在的，
     * 所以「进去看一眼就知道」这条路必须留着 —— 它是跳过逻辑在真站上的兜底。
     * @param {HTMLVideoElement} video 播放器里的 video
     * @returns {number} 0~1 的已看比例；-1 = 时长未知 / 还没加载，判不了
     */
    probeRatio(video) {
        if (!video) return -1;
        const dur = isFinite(video.duration) ? video.duration : 0;
        if (!(dur > 0)) return -1;
        if (video.ended) return 1;
        let pos = video.currentTime > 0 ? video.currentTime : 0;
        const cands = [];
        try {
            if (typeof window.getLastPlayerTime === 'function') cands.push(window.getLastPlayerTime());
        } catch (e) {
            /* 忽略 */
        }
        try {
            const cp = window.CoursewarePlayer;
            if (cp && typeof cp.getLastPlayerTime === 'function') cands.push(cp.getLastPlayerTime());
            if (cp && typeof cp.lastTime !== 'undefined') cands.push(cp.lastTime);
        } catch (e) {
            /* 忽略 */
        }
        cands.forEach((v) => {
            let s = Number(v);
            if (!isFinite(s) || s <= 0) return;
            // 毫秒 / 秒两种单位都见过，超过总长 1.5 倍就当毫秒
            if (s > dur * 1.5) s = s / 1000;
            // 还比总长多，那就不是「本节播放位置」（可能是整门课的累计时长），不能当判据
            if (s > dur * 1.02) return;
            if (s > pos) pos = s;
        });
        return Math.max(0, Math.min(1, pos / dur));
    },

    // ===== 三、页面地址与整页跳转 =====
    // 流程位置：把算出来的下标翻译成一个 URL 并跳过去；本文件所有换页都只走 leave()。

    /**
     * 播放页 URL。一个课件一个 URL，nodeId 是唯一的定位参数（「回到第几个」全靠它）。
     * @param {object} st 状态（用 st.ids 与 st.nodes[index].id）
     * @param {number} index 课件下标
     * @returns {string}
     */
    showUrl(st, index) {
        const ids = st.ids || {};
        const node = (st.nodes || [])[index] || {};
        const q = [
            `teachPlanId=${encodeURIComponent(ids.teachPlanId || '')}`,
            `periodId=${encodeURIComponent(ids.periodId || '')}`,
            `courseId=${encodeURIComponent(ids.courseId || '')}`,
            `nodeId=${encodeURIComponent(node.id || '')}`,
        ];
        return `${QSC.driver.host()}/Student/Course/CourseShow?${q.join('&')}`;
    },

    /**
     * 课程详情页的「成绩」tab（读分、交完卷回来核对都落在这里）。
     * @param {object} st 状态（用 st.ids）
     * @returns {string}
     */
    studyUrl(st) {
        const ids = st.ids || {};
        const q = [
            `classId=${encodeURIComponent(ids.classId || '')}`,
            `courseId=${encodeURIComponent(ids.courseId || '')}`,
            `teachPlanId=${encodeURIComponent(ids.teachPlanId || '')}`,
            `periodId=${encodeURIComponent(ids.periodId || '')}`,
            'tabType=score',
        ];
        return `${QSC.driver.host()}/Student/Course/CourseStudy?${q.join('&')}`;
    },

    /**
     * 打卡页：必须是「课程学习」这个 tab（tabType=home），不能是成绩 tab。
     *
     * 实测（courseId 3338，2026-11-29）：
     * - 反复访问 `tabType=score` 一次也不记分，`LoginDetail` 里一条 visitTime 都没有；
     * - 换成 `tabType=home`，每访问一次就多一条 visitTime，登录得分 +1（上限 15）。
     * 也就是说登录分是「课程学习页访问次数」，成绩 tab 只是查询页，不算访问。
     * @param {object} st 状态
     * @returns {string} 与 studyUrl 只差 tabType=home
     */
    punchUrl(st) {
        return QSC.driver.studyUrl(st).replace(/tabType=score$/, 'tabType=home');
    },

    /**
     * 整页跳转的唯一出口。所有换页都走它，好处只有两个：
     * 1) 打上 leaving 标记，让还在跑的心跳 / 事件回调立刻收手，不会一跳两遍；
     * 2) 留 260ms 让 HUD 把「为什么要跳」画出来 —— 整页刷新后这些提示就没了。
     * @param {string} url 目标地址（一律由 showUrl / studyUrl / punchUrl / materialsUrl 生成）
     * @param {string} [note] HUD 动作行文案
     * 副作用：260ms 后 location.assign（整页刷新，内存字段全丢，跨页信息必须先落 state）
     */
    leave(url, note) {
        QSC.driver.leaving = true;
        if (note) QSC.hud.msg(note);
        // 留一帧给 HUD 画出来，视觉上能看到「为什么要跳」
        setTimeout(() => window.location.assign(url), 260);
    },

    // ===== 四、启动与收尾 =====
    // 流程位置：一次任务的起点与终点（按钮点火 → 落 state → 跳第一个课件；满分 / 停止 → 收工）。

    /**
     * 由课程页「开始学习」按钮调用。
     * 需求 1：列表只在这里读一次，之后一律用缓存。
     * @returns {{ok:boolean, message?:string, state?:object}} 不 ok 时 message 是给面板看的原因
     * 副作用：写 localStorage、挂 HUD，然后整页跳走（或就地进作业阶段）
     */
    start() {
        const D = QSC.driver;
        const course = QSC.app.course;
        if (!course || !course.ok) return { ok: false, message: '不在课程详情页' };

        // ① 先算三段缺口：任一「可计分且没满」才值得启动，都不缺就直接回绝，别起一个没事干的任务
        const score = QSC.app.score;
        const mStudy = QSC.planner.metric(score, 'study');
        const mEbook = QSC.planner.metric(score, 'ebook');
        const mQuiz = QSC.planner.metric(score, 'quiz');
        const mLogin = QSC.planner.metric(score, 'login');

        const needStudy = mStudy.trackable && !mStudy.done;
        const needEbook = mEbook.trackable && !mEbook.done;
        const needQuiz = mQuiz.trackable && !mQuiz.done;
        if (!needStudy && !needEbook && !needQuiz) return { ok: false, message: '课件学习、网络资料与课程作业都已满分' };

        // 只有资料阶段要跑时不读课件列表：读了也用不上，还会把 index 归零
        // ② 只有课件阶段才读课件列表；读了不用会把 index 归零，所以按需读
        let found = { ok: false, nodes: [], source: 'skipped' };
        if (needStudy) {
            found = QSC.courseware.load();
            if (!found.ok) return { ok: false, message: '读不到课件列表' };
            // 整门课都是文字章节：没有可播的东西，别启动一个只会打转的任务
            const pl = QSC.courseware.playables(found.nodes);
            if (!pl.length) return { ok: false, message: '课件目录里没有可播的视频（都是课程简介 / 教学大纲这类文字章节）' };
        }

        // ③ 拼初始 state（字段含义见文件头「运行时状态字典」的跨页保留段）
        const st = {
            v: 5,
            active: true,
            phase: needStudy ? 'study' : needEbook ? 'ebook' : 'quiz',
            startedAt: Date.now(),
            school: course.school || QSC.env.school(),
            ids: {
                courseId: course.ids.courseId,
                teachplanCourseId: course.ids.teachplanCourseId || null,
                teachPlanId: course.ids.teachPlanId,
                periodId: course.ids.periodId,
                classId: course.ids.classId || '',
            },
            nodes: found.nodes,
            nodesAt: Date.now(),
            nodeSource: found.source,
            index: 0,
            round: 1,
            /** 1 = 快进轮（2 倍速 + 跳过已看） / 2 = 复看轮（1 倍速） */
            pass: 1,
            speed: 2,
            /** nodeId → 已看比例（0~1），跨页 / 跨刷新有效 */
            seen: {},
            /** nodeId → { n, why, at, bad }：没有视频的章节，标记后不再参与任何一轮 */
            novid: {},
            /** nodeId → 实测视频秒数（HUD 估「本课程还剩多久」用） */
            durs: {},
            /** 跳过过几个「已经看过的」 */
            skips: 0,
            watchMs: 0,
            thresholdMs: D.thresholdMs(),
            punches: 0,
            loginGap: mLogin.trackable ? mLogin.gap : 0,
            loginScore: mLogin.trackable ? mLogin.score : 0,
            loginFull: mLogin.trackable ? mLogin.full : 0,
            // 课件时长画像：HUD 用它估「课件阶段还要多久」（每个视频只在进入时计一次）
            videoSecSum: 0,
            videoCount: 0,
            studyScore: mStudy.score,
            studyFull: mStudy.full,
            ebookScore: mEbook.trackable ? mEbook.score : 0,
            ebookFull: mEbook.trackable ? mEbook.full : 0,
            ebook: {
                state: 'idle',
                materialId: null,
                resId: null,
                title: null,
                url: null,
                segs: 0,
                segStartedAt: 0,
                segTargetMs: 0,
                scoreAtSegStart: mEbook.trackable ? mEbook.score : 0,
                noGain: 0,
                popup: 'ok',
                mode: null,
                lastSegMs: 0,
                interrupted: 0,
                failReason: '',
            },
            quiz: Object.assign(QSC.store.emptyQuiz(), {
                score: mQuiz.trackable ? mQuiz.score : 0,
                full: mQuiz.trackable ? mQuiz.full : 0,
                gap: mQuiz.trackable ? mQuiz.gap : 0,
                trackable: mQuiz.trackable,
            }),
            punch: { pending: false, returnIndex: 0, at: 0 },
            note: '',
        };

        // 换课程时把旧任务清干净，避免两个课程的状态互相污染
        // ④ 换课程 → 清旧状态；同一门课重开 → 继承 seen / novid / 轮次，不然每点一次都要把整目录重探一遍
        const old = QSC.store.read();
        if (old && String(old.ids && old.ids.courseId) !== String(st.ids.courseId)) {
            QSC.store.clear();
        } else if (old) {
            // 同一门课重开：把「哪节看过」「哪些没有视频」和轮次带上，
            // 否则每点一次开始都要把 39 节重新探一遍，文字章节也要再撞一遍
            if (old.seen && typeof old.seen === 'object') st.seen = Object.assign({}, old.seen);
            if (old.novid && typeof old.novid === 'object') st.novid = Object.assign({}, old.novid);
            if (old.durs && typeof old.durs === 'object') st.durs = Object.assign({}, old.durs);
            st.pass = (old.pass | 0) || 1;
            st.skips = old.skips | 0;
            st.round = (old.round | 0) || 1;
            // 老状态里被文字章节刷上去的轮次，重开时收回第 1 轮
            if ((st.pass | 0) !== 2 && st.round > 1) st.round = 1;
            if ((old.videoSecSum | 0) > 0) st.videoSecSum = old.videoSecSum | 0;
            if ((old.videoCount | 0) > 0) st.videoCount = old.videoCount | 0;
        }
        if (needStudy) {
            D.seedSeen(st);
            st.speed = D.speedOf(st);
            // 文字章节（课程简介 / 教学大纲）开局就写进状态：此后每一轮、每次重开
            // 都不用再去撞它们 —— 这才是「无视频的课程要标记」的落地位置
            (st.nodes || []).forEach((node) => {
                if (!QSC.courseware.plays(node)) D.markNoVideo(st, node, 'type', true);
            });
        }

        D.scoreFails = 0;
        D.wdAt = 0;

        QSC.store.write(st);
        try {
            QSC.hud.mount();
            QSC.hud.sync(st, score);
            const gaps = [];
            if (needStudy) gaps.push(`课件 ${mStudy.gap}`);
            if (needEbook) gaps.push(`资料 ${mEbook.gap}`);
            if (needQuiz) gaps.push(`作业 ${mQuiz.gap}`);
            QSC.hud.notice('go', '开始自动学习', `要补：${gaps.join(' · ')}`, { key: 'start' });
        } catch (e) {
            /* HUD 挂不上也要继续跑 */
        }

        if (needStudy) {
            const total = st.nodes.length;
            let first = D.nextIndex(st, total - 1);
            if (first < 0) {
                // 一开始就发现可播的每节都看过了：直接进复看轮，从第一个能播的起 1 倍速
                D.startPass2(st);
                first = st.index | 0;
            }
            st.index = first;
            QSC.store.write(st);
            const alive = D.aliveIndexes(st);
            const ord = Math.max(0, alive.indexOf(first));
            const skipped = total - alive.length;
            const tail = skipped ? ` · 跳过 ${skipped} 个无视频章节` : '';
            D.leave(
                D.showUrl(st, first),
                (st.pass === 2
                    ? `共 ${alive.length} 个可播课件都已看过 · 从第 ${ord + 1} 个开始 1 倍速复看`
                    : `共 ${alive.length} 个可播课件 · 从第 ${ord + 1} 个开始 · ${st.speed} 倍速`) + tail
            );
        } else if (needEbook) {
            D.leave(D.materialsUrl(st), `课件已满分 · 去补网络资料（还差 ${mEbook.gap} 分）`);
        } else {
            // 只剩作业：不用跳页，当前就在课程页，就地等 10~15 秒再进答题页
            D.enterQuiz(st, 'start', `前两项已满分 · 去交课程作业（还差 ${mQuiz.gap} 分）`);
        }
        return { ok: true, state: st };
    },

    /**
     * 用户点「停止」：把内存、state、播放器、定时器、资料窗口一次收干净。
     * 顺序有讲究：先打 leaving 让心跳与事件回调闭嘴 → 再退订心跳 / 停播放器 / 停 vital 与 awake
     * → 然后才结算资料窗口（关窗 + end，否则平台的记录要挂到 3 分钟超时才结束）→ 最后写 state。
     * 副作用：改 st.active / note / stoppedAt（内存那份与落盘那份都要改）、停定时器、关窗
     */
    stop() {
        const D = QSC.driver;
        D.leaving = true;
        D.detachBeat();
        QSC.player.halt();
        QSC.vital.stop();
        QSC.awake.stop();

        // 资料阶段停：把窗口关掉、把记录结算掉，否则平台那边的记录会挂到超时才结束
        const h = D.segHandle;
        if (h) {
            try {
                QSC.ebook.closeWin(h);
                QSC.ebook.end();
            } catch (e) {
                /* 忽略 */
            }
            D.segHandle = null;
        }

        // 内存里那份状态也要一起改：播放中的视频结束后 advance() 还会用到它
        const live = D.live;
        if (live) {
            live.active = false;
            live.note = '手动停止';
            live.stoppedAt = Date.now();
            // 段落状态要收干净：留着 reading 会让下次进页面误判成「被刷新打断」
            if (live.ebook && /^(reading|closing|opening)$/.test(live.ebook.state || '')) {
                live.ebook.state = 'idle';
                live.ebook.closeReason = 'stopped';
            }
            QSC.store.write(live);
        } else {
            const st = QSC.store.read();
            if (st) {
                st.active = false;
                st.note = '手动停止';
                st.stoppedAt = Date.now();
                if (st.ebook && /^(reading|closing|opening)$/.test(st.ebook.state || '')) {
                    st.ebook.state = 'idle';
                    st.ebook.closeReason = 'stopped';
                }
                QSC.store.write(st);
            }
        }
        D.live = null;
        QSC.hud.done('已停止');
        QSC.hud.notice('warn', '已手动停止', '', { key: 'stop' });
    },

    /**
     * 收工：三段全满（或没有可做的事）时的唯一出口，幂等。
     * @param {object} st 状态
     * @param {string} reason 收工原因，写进 st.note 并显示在 HUD 顶部
     * 副作用：改 st、停定时器与播放器、写 localStorage；随后异步刷一次成绩（见 refreshAfterFinish）
     */
    finish(st, reason) {
        // 幂等：读分、心跳、翻页前都可能同一次判定命中，别重复播「全部完成」
        if (!st || (st.phase === 'done' && st.active === false)) return;
        st.active = false;
        st.phase = 'done';
        st.note = reason;
        st.finishedAt = Date.now();
        if (st.quiz) {
            st.quiz.current = null;
            st.quiz.waitUntil = 0;
        }
        QSC.store.write(st);
        QSC.driver.detachBeat();
        QSC.player.halt();
        QSC.vital.stop();
        QSC.awake.stop();
        QSC.hud.done(reason);
        QSC.hud.notice('done', '全部完成', reason, { key: 'finish' });
        // 收工后再读一次分，把牌子/面板上的数字刷成真实成绩：
        // 面板是开页那一瞬间渲染的，跑了几小时之后它还停在半路的分数（实测停在「资料 4/25、平时 79」）
        Promise.resolve()
            .then(() => QSC.driver.refreshAfterFinish(st))
            .catch((e) => console.warn('[chalk] 收工后刷新成绩失败', e));
    },

    /**
     * 收工后刷新一次成绩（牌子 + 面板），失败不影响收工
     * @param {object} st 已收工的状态（要 st.ids / st.school）
     * @returns {Promise<object|null>} 新成绩对象；读不到就 null（不影响收工）
     * 副作用：发一次成绩请求、改 QSC.driver.score 与 QSC.app.score、重画 HUD 与面板
     */
    async refreshAfterFinish(st) {
        if (!st || !st.ids) return null;
        const score = await QSC.score.load({ ids: st.ids, school: st.school, ok: true });
        if (!score || !score.ok) return null;
        QSC.driver.score = score;
        if (QSC.app) QSC.app.score = score;
        QSC.hud.sync(st, score);
        if (QSC.app && QSC.app.course && QSC.panel && QSC.panel.render) {
            let plan = null;
            try {
                plan = QSC.planner.build(QSC.app.course, score);
                QSC.app.plan = plan;
            } catch (e) { /* 计划生成失败也要把分数显示出来 */ }
            QSC.panel.render(QSC.app.course, score, plan);
        }
        return score;
    },

    // ===== 五、成绩与满分判定 =====
    // 流程位置：每进一格课件、每收一段资料、每次翻页前都要问一次「三段是不是都满了」。

    /**
     * 播放页 URL 上没有 teachplanCourseId，从页面内联脚本里兜一次
     * @param {object} st 状态；缺 teachplanCourseId 时就地补上并落盘
     * 副作用：读整页 innerHTML、可能写 localStorage
     */
    ensureTpc(st) {
        if (st.ids.teachplanCourseId) return;
        const html = String(document.documentElement.innerHTML || '');
        // 兼容 5 种写法：= 15513 / ="15513" / : 15513 / :"15513" / "key":555 之类
        // （旧的 `/teachplanCourseId[=:"']+\s*(\d+)/` 不认带空格的 `= 15513`、`: "15513"`）
        const m = html.match(/teachplanCourseId["']?\s*[:=]\s*["']?(\d+)/);
        if (m) {
            st.ids.teachplanCourseId = m[1];
            QSC.store.write(st);
        }
    },

    /**
     * 三段是否都已满分。
     *
     * 只看阶段分（课件 / 资料 / 作业）：登录分是用来补「差几分」的，不算一个阶段。
     * 数据取本地最近一次读到的成绩，不发请求 —— 所以心跳里也能调。
     * @param {object} st 状态（只看三段分数，不看 st.ebook / st.quiz 的细账）
     * @returns {boolean} true = 所有「有满分」的段都满了（一段都没有则 false）
     */
    allDone(st) {
        if (!st) return false;
        const seg = [
            [st.studyScore, st.studyFull],
            [st.ebookScore, st.ebookFull],
            [st.quiz ? st.quiz.score : null, st.quiz ? st.quiz.full : null],
        ];
        let any = false;
        for (let i = 0; i < seg.length; i++) {
            const full = seg[i][1];
            if (typeof full === 'number' && full > 0) {
                any = true;
                if ((Number(seg[i][0]) || 0) < full - 0.05) return false;
            }
        }
        return any;
    },

    /**
     * 三段全满就地收工。
     *
     * 为什么要有这个「看门狗」：满分判定原来只写在两个地方 —— 课件页读到分之后、
     * 以及作业阶段选卷之前。于是出现这种空洞：课件分是平台自己涨上去的（比如用户手动看完），
     * 而脚本正卡在某个不读分的分支里（等待、回环、被拦的窗口），就永远发现不了「已经满分」，
     * 表现就是「都满分了还在学」。
     * @param {object} st 状态
     * @param {string} [why] 收工原因前缀，后面会自动补三段分数明细
     * @returns {boolean} true = 已收工（调用方应立刻 return）
     * 副作用：命中时走 finish()（停定时器 / 写 localStorage / 改 HUD）
     */
    maybeFinish(st, why) {
        const D = QSC.driver;
        if (!st || st.active === false) return false;
        if (!D.allDone(st)) return false;
        const num = QSC.hud.num;
        const detail =
            `课件 ${num(st.studyScore)}/${num(st.studyFull)} · ` +
            `资料 ${num(st.ebookScore)}/${num(st.ebookFull)} · ` +
            `作业 ${num(st.quiz ? st.quiz.score : 0)}/${num(st.quiz ? st.quiz.full : 0)}`;
        D.finish(st, why ? `${why}（${detail}）` : `全部满分 · ${detail}`);
        return true;
    },

    /**
     * 需求 6：每次跳转到新的课件页都重新读一次分数
     * @param {object} st 状态；读到就把三段分数与缺口全部刷新并落盘
     * @returns {Promise<object>} QSC.score.load 的结果（{ ok, items, … }）；ok=false 时由调用方决定停不停
     * 副作用：发一次成绩请求、写 localStorage、可能因为判满而 finish()
     */
    async readScore(st) {
        QSC.driver.ensureTpc(st);
        const score = await QSC.score.load({ ids: st.ids, school: st.school, ok: true });
        QSC.driver.score = score;
        if (score.ok) {
            const s = QSC.planner.metric(score, 'study');
            const l = QSC.planner.metric(score, 'login');
            const e = QSC.planner.metric(score, 'ebook');
            const q = QSC.planner.metric(score, 'quiz');
            st.studyScore = s.score;
            st.studyFull = s.full;
            st.loginGap = l.trackable ? l.gap : 0;
            st.loginScore = l.trackable ? l.score : 0;
            st.loginFull = l.trackable ? l.full : 0;
            st.ebookScore = e.trackable ? e.score : 0;
            st.ebookFull = e.trackable ? e.full : 0;
            if (st.ebook) {
                st.ebook.score = st.ebookScore;
                st.ebook.gap = e.trackable ? e.gap : 0;
                st.ebook.trackable = e.trackable;
            }
            if (st.quiz) {
                st.quiz.score = q.trackable ? q.score : 0;
                st.quiz.full = q.trackable ? q.full : 0;
                st.quiz.gap = q.trackable ? q.gap : 0;
                st.quiz.trackable = q.trackable;
            }
            QSC.store.write(st);
            // 分数一到手就先问一句「是不是全满了」——之后不管走到哪条分支都别再多做一步
            QSC.driver.maybeFinish(st, '全部满分');
        }
        return score;
    },

    // ===== 六、页型分派与课件页主流程 =====
    // 流程位置：main.js 按页型调进来的入口 + 课件页的一整轮（定位 → 读分 → 播 / 跳 → 结算）。

    /**
     * 课程详情页：只可能是「打卡中」或「任务在别处跑着」
     * 副作用：挂 HUD、起 awake，然后按 state 决定「打卡 / 续作业 / 只显示任务在别处跑」
     * 现象：课程详情页既是打卡点，又是交完卷回来的落点 —— 一个页面承担两件事
     */
    async bootStudy() {
        const D = QSC.driver;
        const st = QSC.store.read();
        if (!st || !st.active) return;
        const q = QSC.env.query(location.search);
        if (String(q.courseId || '') !== String(st.ids.courseId)) return;

        QSC.hud.mount();
        QSC.driver.live = st;
        QSC.awake.start(); // 持 Web Lock：后台标签页不会被冻结（见 awake.js）
        if (st.punch && st.punch.pending) return D.doPunch(st);

        // 作业阶段：交完卷会被平台跳到作业 tab，这里接着决定「下一份 / 收工」
        if (st.phase === 'quiz') return D.resumeQuiz(st);

        QSC.hud.idle(st);
    },

    /**
     * 播放页：推进一格
     * 副作用：挂 HUD、起 awake、装记账旁观与 beforeunload/pagehide 结算，然后把活交给 onShow
     */
    async bootShow() {
        const D = QSC.driver;
        const st = QSC.store.read();
        if (!st || !st.active) return;
        const q = QSC.env.query(location.search);
        if (String(q.courseId || '') !== String(st.ids.courseId)) return;

        QSC.hud.mount();
        QSC.hud.sync(st, null);
        QSC.driver.live = st;
        QSC.awake.start(); // 持 Web Lock：后台标签页不会被冻结（见 awake.js）

        // 记账旁观：平台自己每 2 分钟 Continue 一次，断没断只能看请求
        QSC.record.install();

        // 关页面 / 刷新时把当前这段观看时长结算掉，别丢
        const settleNow = () => {
            try {
                D.settle(st);
            } catch (e) {
                /* 忽略 */
            }
        };
        window.addEventListener('beforeunload', settleNow);
        window.addEventListener('pagehide', settleNow);

        try {
            await D.onShow(st, q.nodeId);
        } catch (e) {
            QSC.hud.msg('异常：' + (e && e.message ? e.message : e));
        }
    },

    // --- 课件页主流程：定位 → 无视频判定 → 读分 → 跳过判定 → 播 or 换节点 ---

    /**
     * 播放页的一整轮：定位 → 无视频判定 → 阶段纠偏 → 读分 → 跳过判定 → 播 / 换节点。
     * 步序不能换：① 先定位（URL 的 nodeId 对不上就重定向，别在错的下标上做判断）；
     * ② 文字章节先走（没有播放器，读分和等播放器都是白等）；③ 再读分（满分与否决定这一格还要不要播，
     * 优先级高于跳过判定）；④ 跳过判定只用已知进度，真播放器还要再探一次（probeRatio）；
     * ⑤ 交给 runVideo 之后就靠心跳，本函数不再回看这一格。
     * @param {object} st 状态
     * @param {string} nodeId URL 上的 nodeId
     * @returns {Promise<void>} 退出时通常已经跳页 / 正在播放
     */
    async onShow(st, nodeId) {
        const D = QSC.driver;

        // 需求 5 的「回到第一个」靠取模，这里只负责对齐下标
        // 步 1：URL 上的 nodeId → 列表下标。对不上（用户手点、链接过期）就重定向到当前 index，
        //         绝不在一个错的下标上做后面的判断
        let idx = QSC.courseware.index(st.nodes, nodeId);
        if (idx < 0) {
            idx = Math.max(0, Math.min(st.index | 0, st.nodes.length - 1));
            QSC.hud.node(idx, st, '定位到列表第 ' + (idx + 1) + ' 个');
            return D.leave(D.showUrl(st, idx));
        }

        st.index = idx;
        QSC.store.write(st);

        // 文字章节（课程简介 / 教学大纲）没有播放器：不读分、不等播放器，标一下就走。
        // 以前它们被当成「永远没看过」的节点反复进，在同一个大章里和自己人来回跳。
        const here = st.nodes[idx] || {};
        if (!QSC.courseware.plays(here)) {
            D.markNoVideo(st, here, 'type');
            QSC.hud.node(idx, st, '无视频章节 · 跳过');
            await D.wait(D.rand(1200, 1800), `无视频章节「${here.name || here.id}」· 跳过`);
            return D.advance(st);
        }

        // 阶段已经翻过去了（课件满分后 phase = ebook / quiz）：这一页是上一个阶段的残页，
        // 直接把阶段入口走一遍，别再播一节「播了也不加分」的课件
        if (st.phase === 'ebook') return D.enterEbook(st, '课件已满分 · 去网络资料');
        if (st.phase === 'quiz') return D.enterQuiz(st, 'start', '课件已满分 · 去课程作业');

        QSC.hud.node(idx, st, '读取成绩…');

        // 步 2：每进一格都重新读分（需求 6）—— 满分判定、登录分缺口、资料缺口全靠这一次
        const score = await D.readScore(st);
        // 读分这一步可能已经判定「全部满分」并收工了
        if (st.active === false) return;
        QSC.hud.sync(st, score);

        // 读不到分就等于判不了满分：连读几次都读不到，停下来比空转更诚实
        if (!score || !score.ok) {
            D.scoreFails = (D.scoreFails | 0) + 1;
            QSC.hud.msg(`成绩读不到（连续 ${D.scoreFails} 次）· 先继续播`, true);
            if (D.scoreFails >= 4) return D.fail(st, `连续 ${D.scoreFails} 次读不到成绩 · 无法判断是否满分`);
        } else {
            D.scoreFails = 0;
        }

        // 需求 7：课件学习满分 → 看网络资料还有没有缺口
        //   有缺口：**立刻**切过去。分已经封顶 35，这一格再播一分钟都是白播
        //           （v0.13.0 及以前是「照常收尾、advance 时再切」，复看轮里
        //            一节 28 分钟 1 倍速播完 = 白等半小时，实测被用户抓到）
        //   都满了：收工
        if (score && score.ok) {
            const m = QSC.planner.metric(score, 'study');
            if (m.trackable && m.done) {
                const e = QSC.planner.metric(score, 'ebook');
                const q = QSC.planner.metric(score, 'quiz');
                return D.goAfterStudy(st, m, e, q);
            }
        }

        // 需求 8：这一节已经看过 ≥95% → 直接跳，不播（只有第 1 轮才跳）
        const node = st.nodes[idx] || {};
        // 步 3：第 1 轮先按「已知进度」判跳过；已知进度可能来自列表，也可能是上次实测落盘的
        const known = D.ratioOf(st, node);
        if ((st.pass | 0) !== 2 && known >= D.SKIP_RATIO) return D.skipNode(st, idx, known);

        // 需求 2 / 3：有视频就播，没有就跳下一个
        // 步 4：等播放器 —— 播放页只有一个 iframe，里面的 video 常常 2~4 秒后才出现；
        //         这 6 秒在后台标签页里最像「脚本挂了」，所以给一个会走字的等待提示
        const tWait = Date.now();
        const watching = () => QSC.hud.waitTick(st, Math.min(6000, Date.now() - tWait), 6000, '等播放器就绪…');
        QSC.vital.on(watching);
        const video = await QSC.player.wait(6000);
        QSC.vital.off(watching);
        if (!video) {
            // type 写着 video 却没等到播放器：第一次当网络抖动（隔一轮再来），
            // 第二次还空才判死。判死的节点不再参与任何一轮循环。
            const dead = D.markNoVideo(st, node, 'runtime');
            QSC.hud.msg(
                dead
                    ? `第 ${idx + 1} 个「${node.name || node.id}」确实没有视频 · 已标记跳过`
                    : '本页没等到播放器 · 下一轮再来一次'
            );
            await D.wait(D.rand(5000, 6500), '本页没有视频 · 跳下一个');
            return D.advance(st);
        }

        // 列表里读不到进度时的兜底：播放器会从平台记录的位置续播，
        // 进去看一眼就知道这节是不是已经看完了
        if ((st.pass | 0) !== 2) {
            let p = D.probeRatio(video);
            if (p < D.SKIP_RATIO && video.readyState < 2) {
                // 媒体还没加载完，续播位置的 seek 可能还没发生，等一下再看一眼
                await D.sleep(700);
                p = D.probeRatio(video);
            }
            if (p >= D.SKIP_RATIO) return D.skipNode(st, idx, p);
        }

        // 步 5：接管播放器，之后全部交给心跳；本函数不再回看这一格
        D.runVideo(st, video);
    },

    /**
     * 跳过一节「已经看过的」课件。
     * 不播、不碰播放器，只把进度记下来、计数加一，然后照常走 advance。
     * @param {object} st 状态
     * @param {number} idx 课件下标
     * @param {number} ratio 已知 / 实测的已看比例（0~1）
     * @returns {Promise<void>}
     * 副作用：写 localStorage、改 HUD，1 秒左右后整页跳下一个
     */
    async skipNode(st, idx, ratio) {
        const D = QSC.driver;
        const node = st.nodes[idx] || {};
        const p = Math.max(0, Math.min(100, Math.round((ratio || 0) * 100)));
        D.noteRatio(st, node.id, ratio);
        st.skips = (st.skips | 0) + 1;
        QSC.store.write(st);
        QSC.hud.msg(`这一节已看过 ${p}% · 跳过`);
        await D.wait(D.rand(900, 1500), `已看过 ${p}% · 跳过这一节`);
        D.advance(st);
    },

    /**
     * 重载本页（单独拎出来，测试里可以替换掉）
     * 副作用：整页重载（状态都在 localStorage，回来接着播）
     */
    reload() {
        window.location.reload();
    },

    /**
     * 本页坏掉时的自救：先重载一次（状态都在 localStorage，回来会接着播），
     * 第二次还不行就把这一节标记成「坏的」跳过，别让整门课卡死在一个节点上。
     *
     * 什么时候会走到这里：自动播放一直被浏览器拒（paused 到底）、缓冲死锁、
     * 播放器初始化失败（页面样式怪、没有控件、时长读不出来）。
     * @param {object} st 状态（会写 st.reloads / st.heal / st.broken）
     * @param {string} nodeId 出问题的节点
     * @param {string} why 给用户看的原因（「播放器一直没起来」/「进度不动了」）
     * 副作用：结算并落盘、unlock 播放器；第 1 次 setTimeout 重载，第 2 次标 broken 后跳下一个
     */
    healPage(st, nodeId, why) {
        const D = QSC.driver;
        const id = String(nodeId || (st.nodes[st.index | 0] || {}).id || '');
        st.reloads = st.reloads && typeof st.reloads === 'object' ? st.reloads : {};
        const n = (st.reloads[id] | 0) + 1;
        st.reloads[id] = n;
        st.heal = { at: Date.now(), why: why || '', id, n };
        QSC.store.write(st);

        D.leaving = true;
        D.detachBeat();
        try {
            D.settle(st);
        } catch (e) {
            /* 忽略 */
        }
        // 让平台自己的收尾（UploadStudyRecordEnd）正常跑，别把这一段的账卡在半截
        QSC.player.unlock();

        if (n <= 1) {
            QSC.hud.msg(`${why} · 重载本页重试`);
            QSC.hud.notice('warn', why, '重载本页再试一次', { key: 'heal-' + id + '-' + n });
            setTimeout(() => D.reload(), 900);
            return;
        }

        // 两次都不行：这一节在本轮里报废，跳过
        st.broken = st.broken && typeof st.broken === 'object' ? st.broken : {};
        st.broken[id] = Date.now();
        QSC.store.write(st);
        QSC.hud.msg(`${why} · 这一节先跳过（第 ${n} 次失败）`);
        QSC.hud.notice('warn', '这一节打不开', `${id} · 已跳过，收工时会在报告里列出`, { key: 'broken-' + id });
        D.leaving = false;
        D.advance(st);
    },

    /**
     * 接管播放器并装心跳，本页之后的一切都由心跳驱动。
     * 心跳（QSC.vital，worker + 主线程双源，500ms 一拍）每拍做四件事：
     * ① 冻醒抢修：断档 >90 秒说明标签页被冻过，先补记账再续播；
     * ② 记账看护：平台自己每 2 分钟 Continue 一次，60 秒没动静就按平台入口补一发；
     * ③ 计时：只有「真的在播」才累加，并按 progRate 折算成学习进度时长；
     * ④ 看门狗 / 卡死升级：本地判满分就地换段；paused 45 秒或进度 90 秒不动 → healPage。
     * @param {object} st 状态
     * @param {HTMLVideoElement} video 已确认可播的播放器
     * 副作用：接管播放器（锁暂停 / 设倍速 / 起播）、注册心跳与 play / ended / error 监听、写 localStorage
     */
    runVideo(st, video) {
        const D = QSC.driver;

        // 需求 8：第 1 轮 2 倍速，第 2 轮（复看）1 倍速
        const rate = D.speedOf(st);
        st.speed = rate;
        D.progRate = rate;
        D.vNodeId = ((st.nodes[st.index | 0] || {}).id) || '';
        D.vRatio = -1;
        D.seenAt = 0;
        D.lastBeat = Date.now();
        D.recAt = 0;
        D.progCt = null;
        D.stuckSince = 0;

        QSC.player.lock(video);
        // 步 1：接管播放器 —— 锁暂停（用户 / 平台都别停）+ 设倍速 + 起播
        QSC.player.setRate(video, rate);
        QSC.player.play(video);

        const dur = isFinite(video.duration) ? video.duration : 0;
        QSC.hud.msg(`播放中 0:00 / ${D.fmtMs(dur * 1000)}${rate > 1 ? ` · ${rate}×` : ''}`);
        // 这个课件的时长晚点再记：进页面这一瞬间 duration 经常还是 0，
        // 记账放在心跳里，等拿到真实时长补一次（HUD 靠它估课件阶段还要多久）
        D.vCounted = false;

        // 观看时长改由心跳累计，不再依赖 timeupdate。
        // 原因：后台标签页里 timeupdate 会变稀疏（可以到好几秒一次），原本「按事件间隔累加、
        // 单次超过 6 秒就丢弃」的写法会静默丢时间；心跳由 worker 驱动，前后台一个节奏。
        // 判据仍然只有「真的在播」——paused / ended 一律不计。
        D.localMs = 0;
        D._beatAt = Date.now();
        D.detachBeat();
        // 步 2：装心跳（worker + 主线程双源，前后台同频）。每拍依次做：冻醒抢修 → 记账看护 →
        //         计时 → 看门狗 → 卡死升级 → 刷 HUD。顺序不能换：先保证「记录接上了」，再谈计时
        D._beatCb = (now) => {
            if (st.active === false || D.leaving) return;
            const gap = now - D._beatAt;
            D._beatAt = now;

            // ---------- 页面被冻醒后的抢修 ----------
            // 心跳断档（>90 秒没有一拍）只可能是标签页被浏览器冻住 / 被深度节流：
            // 这期间视频可能还在解码（用户看到「进度条在走」），但平台的 Continue 一次也没发出去，
            // 于是学习记录凭空消失。回来第一件事就是把记录接上、把播放推起来。
            const beatGap = now - (D.lastBeat || 0);
            D.lastBeat = now;
            if (beatGap > 90000) {
                const r = QSC.record.guard(st, D.vNodeId, '页面冻醒后补记账', true);
                QSC.player.play(video);
                QSC.hud.notice(
                    'warn',
                    '页面被冻住过',
                    `断档 ${Math.round(beatGap / 1000)} 秒 · ${r ? '已补记账' : '记账仍在'} · 已续播`,
                    { key: 'frozen-' + Math.round(now / 60000) },
                );
            }

            // ---------- 记账看护 ----------
            // 平台自己每 2 分钟 Continue 一次。超时没动静（缓冲卡死、自动播放被拒、
            // 平台 3 分钟无心跳把记录结掉）就照平台入口补一发，别让视频白播。
            if (now - (D.recAt || 0) > 60000) {
                D.recAt = now;
                const r2 = QSC.record.guard(st, D.vNodeId);
                if (r2) {
                    const mins = r2.age >= 0 ? Math.round(r2.age / 60000) : 0;
                    QSC.hud.notice('gain', '记账断了 · 已补', mins > 0 ? `停了 ${mins} 分钟` : '重新开始记账', {
                        key: 'rec-' + D.recAt,
                    });
                }
            }

            // 2 倍速下 1 秒真实时间等于 2 秒「学习进度」：打卡门槛、用时统计都按进度算，
            // 否则 2 倍速跑完 15 分钟视频只记 7.5 分钟，打卡会被拖后一倍
            if (!video.paused && !video.ended && gap > 0 && gap < 6000) D.localMs += gap * rate;
            if (!D.vCounted && isFinite(video.duration) && video.duration > 0) {
                D.vCounted = true;
                st.videoSecSum = Math.round((st.videoSecSum || 0) + video.duration);
                st.videoCount = (st.videoCount | 0) + 1;
                // 逐节点时长：第一个节点播完就知道它多长了，HUD 估「还剩多久」时
                // 能用真实秒数去乘，而不是拿「已看样本平均」硬套
                st.durs = st.durs && typeof st.durs === 'object' ? st.durs : {};
                if (D.vNodeId) st.durs[String(D.vNodeId)] = Math.round(video.duration);
                QSC.store.write(st);
            }
            if (isFinite(video.duration) && video.duration > 0) {
                D.vRatio = Math.min(1, video.currentTime / video.duration);
                // 长视频（23 分钟）播到一半崩掉，进度不能丢：每 15 秒落一次盘
                if (now - (D.seenAt || 0) > 15000) {
                    D.seenAt = now;
                    D.noteRatio(st, D.vNodeId, D.vRatio);
                    QSC.store.write(st);
                }
            }
            // 看门狗：分数可能在播放期间自己涨满（用户在别处看完 / 平台延迟入账）。
            // 只读本地状态，不发请求，6 秒问一次。
            if (now - (D.wdAt || 0) > 6000) {
                D.wdAt = now;
                if (QSC.driver.maybeFinish(st, '全部满分')) return;
                // 课件分已经满了（上一次结算读到的）却还在这一节上播 → 立刻换段。
                // 复看轮里这里最容易白等：一节 28 分钟 1 倍速，分早封顶了还在播。
                if (
                    (st.phase || 'study') === 'study' &&
                    (st.studyFull | 0) > 0 &&
                    (st.studyScore || 0) >= (st.studyFull | 0)
                ) {
                    const it = QSC.hud.items(st);
                    return D.goAfterStudy(st, it.study, it.ebook, it.quiz);
                }
            }

            // ---------- 卡死升级 ----------
            // 播放器层只会「轻推」，修不好这两类死法：
            //   ① 自动播放一直被拒 → paused 到底，页面上就是一个永远不动的播放器；
            //   ② 缓冲死锁 → 在播但 currentTime 不动。
            // 两种以前都会挂到天荒地老（视频看着在、平台不给记录）。这里升级成
            // 「先重载本页一次，还不行就跳过这一节」，绝不让整门课卡在一个节点上。
            const ct = video.currentTime;
            const prev = D.progCt;
            // 第一次采样没有「上一次位置」可比，算「在走」：否则 progCt 永远是 null，
            // 每一拍都判成「没动」，90 秒后就会把好好的课件误判成卡死（v0.11.2 踩过）
            const moved = prev == null || Math.abs(ct - prev) > 0.05;
            D.progCt = ct;
            if (!video.paused && moved) {
                D.stuckSince = 0;
            } else if (!D.stuckSince) {
                D.stuckSince = now;
            }
            if (D.stuckSince && now - D.stuckSince > (video.paused ? 45000 : 90000)) {
                const why = video.paused ? '播放器一直没起来' : '进度不动了';
                D.stuckSince = 0;
                return D.healPage(st, D.vNodeId, why);
            }

            QSC.hud.tick(st, D.localMs, video);
        };
        QSC.vital.on(D._beatCb);

        video.addEventListener('play', () => {
            D._beatAt = Date.now();
        });

        // 步 3：正常出口 —— 播完先结算本格，再 2~3 秒后跳下一个
        video.addEventListener('ended', async () => {
            if (D.leaving || st.active === false) return;
            D.leaving = true;
            D.detachBeat();
            QSC.player.unlock();
            D.settle(st);
            QSC.hud.msg('播放完成 · 下一个');
            await D.wait(D.rand(2000, 3200), '播放完成 · 跳下一个');
            D.advance(st);
        });

        // 视频加载失败（资源失效）：不卡住，按「没有视频」处理
        // 步 4：资源失效 —— 按「没有视频」处理，别在原地等一个永远播不了的播放器
        video.addEventListener('error', async () => {
            if (D.leaving || st.active === false) return;
            D.leaving = true;
            D.detachBeat();
            QSC.player.unlock();
            D.settle(st);
            QSC.hud.msg('视频加载失败 · 下一个');
            await D.wait(D.rand(5000, 6500), '视频加载失败 · 跳下一个');
            D.advance(st);
        });
    },

    /** 退订心跳（换页 / 收工 / 用户停止时都要调，否则旧回调会继续给已离开的视频计时） */
    detachBeat() {
        const D = QSC.driver;
        if (D._beatCb) {
            QSC.vital.off(D._beatCb);
            D._beatCb = null;
        }
    },

    /**
     * 把当前页面这段时长结算进 state
     * @param {object} st 状态
     * @returns {object} 同一个 st
     * 副作用：写 localStorage（本页进度与观看时长）；幂等，调两次等于调一次
     */
    settle(st) {
        const D = QSC.driver;
        if (!st || st.active === false) return st;
        // 这一节看到哪了也一起落盘：下次进来（或者第 2 轮）用它判「要不要跳过」
        if (D.vRatio >= 0 && D.vNodeId) D.noteRatio(st, D.vNodeId, D.vRatio);
        if (D.localMs > 0) {
            st.watchMs = Math.round((st.watchMs || 0) + D.localMs);
            D.localMs = 0;
        }
        QSC.store.write(st);
        return st;
    },

    // --- 换节点与打卡：课件阶段的两个出口（下一个课件 / 先去打卡再回来） ---

    /**
     * 切下一个课件；切之前先看要不要打卡
     * @param {object} st 状态
     * 副作用：写 localStorage、可能弹 HUD 提示、最后整页跳走
     * 调用前必须已经 settle()：本格的观看时长只在 settle 里落盘
     */
    advance(st) {
        const D = QSC.driver;
        // 已经停了（HUD 上点了停止 / 满分收工）就别再往下走，也别把状态写回去
        if (!st || st.active === false) return;
        // 翻页前再确认一次：分数可能是在这一格播放期间涨满的
        if (D.maybeFinish(st, '全部满分')) return;

        // 阶段迁移优先于打卡与翻页：课件一旦满分，后面这一格没有任何继续跑的理由
        if (st.phase === 'ebook') return D.enterEbook(st, '课件学完 · 进入网络资料学习');
        if (st.phase === 'quiz') return D.enterQuiz(st, 'start', '课件学完 · 进入课程作业');

        let nextIndex = D.nextIndex(st);
        // 第 1 轮扫完（可播的都看过 95% 以上）→ 开复看轮：从第一个能播的节点起 1 倍速重放
        if (nextIndex < 0) {
            const live = D.aliveIndexes(st);
            if (!live.length) return D.fail(st, '本课程没有可播的视频课件（目录里都是文字章节或打不开的）');
            D.startPass2(st);
            nextIndex = st.index | 0;
        }

        // 需求 4：累计满 15 分钟且登录分没满 → 先打卡
        if ((st.watchMs || 0) >= (st.thresholdMs || 0) && (st.loginGap | 0) > 0) {
            return D.punch(st, nextIndex);
        }

        // 需求 5：到末尾回第一个，轮次 +1（复看轮本身就是从第一个起的，不再加）
        // 「回到第一个」= 下标往回走了，而不是「等于 0」—— 前面可能有文字章节占着 0 号位
        const prev = st.index | 0;
        if ((st.pass | 0) !== 2 && nextIndex < prev) st.round = (st.round | 0) + 1;
        st.index = nextIndex;
        QSC.store.write(st);

        const node = st.nodes[nextIndex] || {};
        const alive = D.aliveIndexes(st);
        const ord = Math.max(0, alive.indexOf(nextIndex));
        const label =
            (st.pass | 0) === 2
                ? `复看轮 · 第 ${ord + 1}/${alive.length} 个`
                : `第 ${st.round | 0 || 1} 轮 · 第 ${ord + 1}/${alive.length} 个`;
        D.leave(D.showUrl(st, nextIndex), `${label} → ${node.name || node.id || ''}`);
    },

    /**
     * 打卡：去课程页，回来继续下一个
     * @param {object} st 状态
     * @param {number} returnIndex 打卡回来要回到的课件下标
     * 副作用：watchMs 清零并重掷阈值、写 localStorage、整页跳到打卡页（tabType=home）
     */
    punch(st, returnIndex) {
        const D = QSC.driver;
        st.watchMs = 0;
        st.thresholdMs = D.thresholdMs();
        st.punch = { pending: true, returnIndex, at: Date.now(), before: st.loginScore | 0 };
        QSC.store.write(st);
        QSC.hud.msg(`已累计 ${Math.round(st.thresholdMs / 60000)} 分钟 · 去打卡`);
        D.leave(D.punchUrl(st));
    },

    /**
     * 在课程页完成打卡，然后回到课件
     * @param {object} st 状态（读 st.punch，写 punches / punch.doneAt）
     * 副作用：反复读分（最多 4 次，约 28 秒）、写 localStorage、最后跳回课件页
     * 现象：登录分是异步入账的 → 对策：轮询到分数真的涨起来，别拿一次读取判「没生效」
     */
    async doPunch(st) {
        const D = QSC.driver;
        const before = (st.punch && st.punch.before) | 0;
        QSC.hud.msg('打卡中 · 等待登录得分入账');

        // 登录得分是「访问课程学习页记一分」，但记录是异步写的：只等一次常常读到的还是旧值，
        // 于是「没入账」会被误判成「打卡没生效」。这里轮询到分数真的涨起来为止（最多 ~28 秒）。
        let score = null;
        for (let i = 0; i < 4; i++) {
            await D.wait(D.rand(6000, 8000), '打卡中 · 等登录分入账');
            score = await D.readScore(st);
            if (st.active === false) return; // 打卡路上发现已满分 → 收工
            if ((st.loginScore | 0) > before) break;
        }
        const got = (st.loginScore | 0) > before;
        st.punches = (st.punches | 0) + 1;
        const back = st.punch && st.punch.returnIndex ? st.punch.returnIndex | 0 : 0;
        st.punch.pending = false;
        st.punch.doneAt = Date.now();
        // 打卡已经消费掉这段累计时长；清零防止重复计入
        st.watchMs = 0;
        QSC.store.write(st);

        QSC.hud.sync(st, score);
        if (got) {
            QSC.hud.msg(`第 ${st.punches} 次打卡完成 · 登录分 ${st.loginScore}/${st.loginFull}`);
            QSC.hud.notice('gain', '打卡 +1', `登录分 ${st.loginScore}/${st.loginFull}`, { key: 'punch-' + st.punches });
        } else {
            // 页面打开了但平台没记这条访问：不重试（重试只会连开页面），记一笔警告继续跑
            QSC.hud.msg(`第 ${st.punches} 次打卡没入账 · 登录分还是 ${st.loginScore}/${st.loginFull}`);
            QSC.hud.notice('warn', '打卡没入账', '课程学习页打开了但没记登录分 · 先继续跑', { key: 'punch-miss-' + st.punches });
        }

        await D.wait(D.rand(1400, 2400), '打卡完成 · 回课件');
        D.leave(D.showUrl(st, back), '返回课件继续');
    },

    // ===== 七、网络资料阶段（驻留式，不跳页） =====
    // 流程位置：课件满分之后。整页只进一次，在页内一段一段地「开窗 → 记满 5 分钟 → 结算 → 读分」。

    /**
     * 网络资料页（表格 / 记账函数都在这个 tab 上）
     * @param {object} st 状态
     * @param {boolean} [cacheBust] true = 加一个时间戳（段间重载补登录分时用）
     * @returns {string}
     */
    materialsUrl(st, cacheBust) {
        const ids = st.ids || {};
        const q = [
            `classId=${encodeURIComponent(ids.classId || '')}`,
            `courseId=${encodeURIComponent(ids.courseId || '')}`,
            `teachPlanId=${encodeURIComponent(ids.teachPlanId || '')}`,
            `periodId=${encodeURIComponent(ids.periodId || '')}`,
            'tabType=materials',
        ];
        if (cacheBust) q.push('_=' + Date.now());
        return `${QSC.driver.host()}/Student/Course/CourseStudy?${q.join('&')}`;
    },

    /**
     * 课件分满了：**立刻**换段，不再把当前这一节播完。
     *
     * 为什么不等收尾：课件分上限 35，满了以后多播一分钟都不加分；而复看轮是 1 倍速，
     * 一节 28 分钟的视频等于白等半小时（v0.13.0 的真机就是这样：分早就 35/35，
     * 播放器还在「第 1 轮 · 复看 1 倍速」里一节一节往下播）。
     * 代价只有当前这一格那半截记录被结算掉 —— 那段时间本来也不会再加分。
     * @param {object} st 状态
     * @param {object} m 课件分 metric（{ score, full, gap, done }）
     * @param {object} e 资料分 metric
     * @param {object} q 作业分 metric
     * 副作用：停播放器与定时器、结算本格、写 localStorage，然后整页跳资料页 / 作业入口，或直接收工
     */
    goAfterStudy(st, m, e, q) {
        const D = QSC.driver;
        if (!st || st.active === false) return;
        const needEbook = !!(e && e.full > 0 && e.gap > 0);
        const needQuiz = !!(q && q.full > 0 && q.gap > 0);
        if (!needEbook && !needQuiz) return D.finish(st, `课件学习已满分 ${m.score}/${m.full}`);

        const tag = needEbook ? '网络资料' : '课程作业';
        QSC.hud.msg(`课件学习已满分 ${m.score}/${m.full} · 立刻转${tag}`);
        QSC.hud.notice('done', '课件学习满分', `${m.score}/${m.full} · 转${tag}`, { key: 'study-done' });

        // 走之前把这一格的账结干净：平台的 UploadStudyRecordEnd 要照常发出去，
        // 别把一段记录挂到 3 分钟超时才结束（那会算成没学习）
        D.leaving = true;
        D.detachBeat();
        try {
            QSC.player.halt();
        } catch (err) {
            /* 忽略 */
        }
        try {
            D.settle(st);
        } catch (err) {
            /* 忽略 */
        }
        QSC.player.unlock();
        QSC.vital.stop();
        QSC.awake.stop();

        if (needEbook) return D.enterEbook(st, `课件学习满分 ${m.score}/${m.full} · 去网络资料`);
        return D.enterQuiz(st, 'start', `课件学习满分 ${m.score}/${m.full} · 去课程作业`);
    },

    /**
     * 切到资料阶段：改 phase、清掉课件阶段的残留（打卡待办 / 累计时长），然后整页跳资料页。
     * 驻留式阶段从这里开始 —— 之后在本页里一段一段跑，直到资料满分。
     * @param {object} st 状态
     * @param {string} [note] HUD 文案
     * 副作用：写 localStorage、整页跳转
     */
    enterEbook(st, note) {
        const D = QSC.driver;
        if (!st || st.active === false) return;
        st.phase = 'ebook';
        st.ebook = st.ebook || { state: 'idle', segs: 0, noGain: 0, popup: 'ok' };
        st.ebook.state = 'idle';
        st.punch = { pending: false, returnIndex: 0, at: 0 };
        st.watchMs = 0;
        QSC.store.write(st);
        D.leave(D.materialsUrl(st), note || '进入网络资料学习');
    },

    /**
     * 资料页入口。驻留式：整页只进一次，之后在这一页里一段一段地跑。
     * （记录期间不能跳页 —— beforeunload 会 beacon 一次 UploadStudyRecordEnd）
     * 副作用：挂 HUD、起 awake / vital、装记账旁观、读分与资料清单，然后开第一段
     * 现象：窗口最小化 / 切标签页会让平台的可见性判断与 120s 心跳一起停摆 → 对策：心跳交给 vital 顶住，本页不重载
     */
    async bootMaterials() {
        const D = QSC.driver;
        const E = QSC.ebook;
        const st = QSC.store.read();
        if (!st || !st.active) return;
        const q = QSC.env.query(location.search);
        if (String(q.courseId || '') !== String(st.ids.courseId)) return;
        if (st.phase !== 'ebook') return; // 课件阶段路过资料页：不接管

        QSC.hud.mount();
        QSC.hud.sync(st, null);
        QSC.driver.live = st;
        QSC.awake.start(); // 持 Web Lock：后台标签页不会被冻结（见 awake.js）

        // 资料阶段全程伪装前台 + 记账请求旁观：
        // 窗口最小化 / 切标签页时，平台的可见性判断和 120s 心跳都不该被拖停。
        // 心跳本身由 QSC.vital（worker）顶住，这里只负责起与装。
        QSC.vital.start();
        E.track();

        const eb = (st.ebook = st.ebook || { state: 'idle', segs: 0, noGain: 0, popup: 'ok' });

        // 上次跑到一半被刷新 / 关页打断了：记录已经被结算，这一分白丢
        if (eb.state === 'reading' || eb.state === 'closing' || eb.state === 'opening') {
            eb.interrupted = (eb.interrupted | 0) + 1;
        }
        eb.state = 'idle';
        QSC.store.write(st);

        // 读分（失败重试；成绩锁死这种就别耗时间了）
        let score = null;
        for (let i = 0; i < 3; i++) {
            score = await D.readScore(st);
            if (score && score.ok) break;
            QSC.hud.msg(`成绩读取失败（第 ${i + 1} 次）${score && score.reason ? '：' + score.reason : ''}`, true);
            await D.sleep(2500);
            if (st.active === false) return;
        }
        if (!score || !score.ok) {
            const r = score ? score.reason : 'unknown';
            if (r === 'score-locked' || r === 'unauthorized') return D.fail(st, `成绩不可读：${r}`);
            QSC.hud.msg('成绩一直读不到 · 停在本页等手动处理', true);
            return;
        }
        if (st.active === false) return; // 读分时已判定全满
        QSC.hud.sync(st, score);

        const mE = QSC.planner.metric(score, 'ebook');
        if (!mE.trackable) return D.fail(st, '本课程没有网络资料学习分');
        if (mE.done) return D.afterEbook(st, score, mE);
        eb.score = mE.score;
        eb.gap = mE.gap;
        eb.full = mE.full;
        eb.need = E.needSegments(mE.gap);
        // 理论段数只在进阶段时定一次，且把「已经跑过的段」算进去（续跑也安全）：
        // 逐段用「剩余缺口」重算会越算越小 —— 实测跑到 24/25（还差 1 分）时，
        // 剩余缺口只剩 1 分 → need 变成 1 段，而 segs 已经 6 段 → 被判成「跑超了」提前收工。
        eb.needTotal = Math.max(eb.needTotal | 0, (eb.segs | 0) + eb.need);

        // 资料清单只在第一次取，之后沿用（同一门课就这一本）
        if (!eb.materialId) {
            QSC.hud.msg('读取网络资料清单…');
            const list = await QSC.ebook.list({ ids: st.ids });
            if (!list.ok) return D.fail(st, `网络资料清单读取失败：${list.reason || 'unknown'}`);
            const entry = QSC.ebook.pick(list.rows);
            if (!entry) return D.fail(st, '本课程没有可打开的网络资料');
            eb.materialId = entry.materialId;
            eb.resId = entry.resId;
            eb.title = entry.title;
        }
        QSC.store.write(st);

        QSC.hud.msg(
            `《${eb.title || '资料'}》 还差 ${mE.gap} 分 · 约 ${eb.need} 段（每段 5 分钟 2 分）`
        );
        await D.wait(D.rand(800, 1600), '准备打开资料…');
        D.openSegment(st);
    },

    /**
     * 开一段：开窗 → 记账 → 驻留等满 5.0~5.7 分钟
     * @param {object} st 状态（读写 st.ebook）
     * 副作用：开资料窗口（可能被拦，被拦就走无窗模式）、写 localStorage、改 HUD 段进度；
     * 结束后自己接 closeSegment / verifySegment
     */
    async openSegment(st) {
        const D = QSC.driver;
        const E = QSC.ebook;
        const eb = st.ebook;
        if (!st || st.active === false || !eb) return;
        if (eb.state === 'opening' || eb.state === 'reading') return;

        eb.state = 'opening';
        eb.segStartedAt = Date.now();
        // 按剩余缺口决定这一段刻几个 5 分钟（一般 10 分钟 = 4 分，最后一分只刻 1 个）
        eb.segTargetMs = E.targetMs(eb.gap != null ? eb.gap : eb.full || 25);
        eb.scoreAtSegStart = eb.score != null ? eb.score : 0;
        QSC.store.write(st);
        QSC.hud.segment(st, 0, eb.segTargetMs, '打开资料…');

        // 原生 openNewPage 要靠表格行取 resId，所以先让「网络资料」子 tab 渲染出来
        const table = await E.ensureTable(8000);
        if (st.active === false) return;

        let handle;
        try {
            handle = await E.open(eb);
        } catch (e) {
            handle = { mode: 'windowless', win: null, error: e && e.message };
        }
        if (st.active === false) {
            try {
                E.end();
            } catch (e) {
                /* 忽略 */
            }
            return;
        }

        eb.mode = handle.mode;
        eb.popup = handle.mode === 'windowless' ? 'blocked' : 'ok';
        if (handle.url) eb.url = handle.url;
        eb.tableRow = table && table.ok ? 'ok' : 'missing';
        eb.state = 'reading';
        QSC.store.write(st);

        D.segHandle = handle;
        D.segStart = eb.segStartedAt;

        const label =
            handle.mode === 'native'
                ? '已打开资料（原生）'
                : handle.mode === 'manual'
                  ? '已打开资料（自开）'
                  : '窗口没打开 · 只记账（弹窗被拦）';
        const segDone = eb.segs | 0;
        const segTotal = segDone + (eb.need | 0);
        QSC.hud.msg(`第 ${segDone + 1}${segTotal ? '/' + segTotal : ''} 段 · ${label}`);

        const why = await D.waitSegment(st, handle);
        if (st.active === false) {
            // 收工 / 停止时别把资料窗口留在屏幕上
            try {
                if (handle && handle.mode !== 'windowless') E.closeWin(handle);
            } catch (e) {
                /* 忽略 */
            }
            return;
        }
        await D.closeSegment(st, why);
        if (st.active === false) return;
        await D.verifySegment(st);
    },

    /**
     * 驻留等待：满一段或窗口被关就结束
     * @param {object} st 状态
     * @param {object} handle QSC.ebook.open 的返回（{ mode, win }）
     * @returns {Promise<string>} timeout | window-closed | stopped | finished
     */
    waitSegment(st, handle) {
        const D = QSC.driver;
        const E = QSC.ebook;
        const eb = st.ebook;
        const start = D.segStart || Date.now();
        const target = eb.segTargetMs || 300000;

        // 巡检走 QSC.vital 的心跳（worker + 主线程双源，窗口最小化/切标签页都不被节流），
        // 顺带每一拍问一次「平台心跳是不是被后台拖住了」。用 setInterval 会被后台节流到
        // 每分钟一拍，段长就会溢出几十秒，poking 也一起晚。
        return new Promise((resolve) => {
            let done = false;
            let wd = null;
            const stop = (why) => {
                if (done) return;
                done = true;
                if (wd) clearInterval(wd);
                QSC.vital.off(beat);
                resolve(why);
            };
            const beat = () => {
                if (st.active === false) return stop('stopped');
                const now = Date.now();
                // 看门狗：课件分可能在资料驻留期间被涨满（别的地方看完 / 平台延迟入账）
                if (now - (D.wdAt || 0) > 6000) {
                    D.wdAt = now;
                    if (QSC.driver.maybeFinish(st, '全部满分')) return stop('finished');
                }
                const elapsed = now - start;
                QSC.hud.segment(st, elapsed, target, null);
                // 顺带顶一下平台心跳：台账真的断了由 record.guard 按平台入口补记账
                if (eb.state === 'reading') E.poke(st);
                // 窗口被提前关掉（用户手动关 / 第三方页面自己关）
                if (handle && handle.mode !== 'windowless' && elapsed > 5000 && E.closed(handle)) {
                    return stop('window-closed');
                }
                if (elapsed >= target) return stop('timeout');
            };
            // 兜底哨兵：用户点停止时 stop() 会先把 vital 关掉，这时没有心跳可用了，
            // 只靠心跳判断「已停止」会把这条 Promise 永远挂着。1 秒一次的定时器只干这一件事。
            wd = setInterval(() => {
                if (st.active === false) stop('stopped');
            }, 1000);
            QSC.vital.start();
            QSC.vital.on(beat);
            beat();
        });
    },

    /**
     * 关段并结算：关窗 → 主动 studyEnd（平台关窗时也是这么做的）→ 存一份本段的记账画像。
     * @param {object} st 状态（写 st.ebook.state / closeReason / net）
     * @param {string} why waitSegment 给出的结束原因
     * 副作用：关窗口、发一次结束记账请求、写 localStorage、HUD 显示「结算中」
     */
    async closeSegment(st, why) {
        const D = QSC.driver;
        const E = QSC.ebook;
        const eb = st.ebook;
        eb.state = 'closing';
        eb.closeReason = why;
        if (why === 'window-closed') {
            QSC.hud.notice('warn', '资料窗口被关掉', '本段可能白跑 · 继续下一段', { key: 'win-' + (eb.segs | 0) });
        }
        QSC.store.write(st);
        QSC.hud.segment(st, eb.segTargetMs, eb.segTargetMs, '结算中…');

        const h = D.segHandle;
        if (h && h.mode !== 'windowless') {
            QSC.ebook.closeWin(h);
            await D.sleep(E.POLICY.CLOSE_CONFIRM_MS);
        }
        // 不管窗口关没关掉都主动结算一次：平台自己在关窗时也是调 studyEnd
        const alive = E.alive();
        if (alive !== false) E.end();
        D.segHandle = null;
        eb.net = E.netStats(); // 本段的记账请求画像：begin/cont/end 次数、有没有被平台重开
        QSC.store.write(st);

        await D.wait(D.rand(2000, 3000), '结算本段…');
    },

    /**
     * 资料阶段是不是「跑超了还补不满」。
     *
     * 拿**进阶段时定的总段数**（eb.needTotal）比，而不是逐段重算的剩余缺口（eb.need）：
     * 剩余缺口会越跑越小 —— 实测跑到 24/25（还差 1 分）时 eb.need 变成 1 段，
     * 而 eb.segs 已经 6 段，旧判据 `segs > need + 2` 直接把任务判死（v0.13.1 现场）。
     * @param {object} eb st.ebook
     * @returns {boolean} true = 段数已经超出「进阶段时定的总段数 + 容错」，该判死
     */
    ebookOverrun(eb) {
        const E = QSC.ebook;
        const extra = (E && E.POLICY ? E.POLICY.MAX_EXTRA_SEGS : 3) | 0;
        return ((eb && eb.segs) | 0) > (((eb && eb.needTotal) | 0) + extra);
    },

    /**
     * 结算后核对：读分算本段增益，决定「下一段 / 换阶段 / 收工 / 判死」。
     * 判死有三条线，一条都不能省：① 连续 MAX_NO_GAIN 段一分不涨（账被锁 / 记录发不出去）；
     * ② 段数超过「进阶段时定的总段数 + 容错」（ebookOverrun）；③ 读不到成绩也计 noGain
     * （读不到就等于判不了，空转比停下更糟）。
     * @param {object} st 状态（写 st.ebook.score / gap / need / segs / noGain / lastDelta）
     * 副作用：读 3 次分（每次隔 900ms）、写 localStorage、改 HUD；最后交给 nextSegment 或 fail
     */
    async verifySegment(st) {
        const D = QSC.driver;
        const E = QSC.ebook;
        const eb = st.ebook;
        const before = eb.scoreAtSegStart || 0;
        eb.state = 'verifying';
        eb.lastSegMs = D.segStart ? Date.now() - D.segStart : 0;
        QSC.store.write(st);

        let score = null;
        for (let i = 0; i < 3; i++) {
            score = await D.readScore(st);
            if (score && score.ok) break;
            await D.sleep(900);
            if (st.active === false) return;
        }

        if (!score || !score.ok) {
            eb.noGain = (eb.noGain | 0) + 1;
            QSC.store.write(st);
            QSC.hud.msg(`本段结束 · 分数没读到（${score ? score.reason : 'unknown'}）`, true);
            if (eb.noGain >= E.POLICY.MAX_NO_GAIN) return D.fail(st, `连续 ${eb.noGain} 段拿不到成绩`);

            return D.nextSegment(st);
        }
        if (st.active === false) return; // 读分时已判定全满

        const m = QSC.planner.metric(score, 'ebook');
        eb.score = m.score;
        eb.gap = m.gap;
        eb.need = E.needSegments(m.gap);
        const delta = Math.round(((m.score || 0) - before) * 10) / 10;
        eb.lastDelta = delta;

        if (delta > 0) {
            eb.segs = (eb.segs | 0) + 1;
            eb.noGain = 0;
        } else {
            eb.noGain = (eb.noGain | 0) + 1;
        }
        QSC.store.write(st);
        QSC.hud.sync(st, score);

        if (m.trackable && m.done) return D.afterEbook(st, score, m);
        if (eb.noGain >= E.POLICY.MAX_NO_GAIN) return D.fail(st, `连续 ${eb.noGain} 段分数未增长`);
        // 跟「进阶段时算出的总段数」比，不能跟逐段缩小的 eb.need 比（那样剩 1 分时必被判超）
        if (D.ebookOverrun(eb)) {
            return D.fail(st, `已跑 ${eb.segs} 段（预计 ${eb.needTotal | 0} 段）仍有 ${m.gap} 分缺口`);
        }

        QSC.hud.msg(`第 ${eb.segs} 段完成 · 资料 ${m.score}/${m.full}（本段 +${delta}）`);
        if (delta > 0) {
            QSC.hud.notice('gain', `资料 +${Math.round(delta * 10) / 10}`, `${m.score}/${m.full} · 第 ${eb.segs} 段`, {
                key: 'ebook-' + m.score,
            });
        }
        D.nextSegment(st);
    },

    /**
     * 段间：顺带用整页重载把登录分补一次
     * @param {object} st 状态
     * 副作用：写 localStorage；登录分还差就整页重载补一次，否则 1.5~2.6 秒后开下一段
     */
    nextSegment(st) {
        const D = QSC.driver;
        const eb = st.ebook;
        if (!st || st.active === false || !eb) return;
        eb.state = 'idle';
        QSC.store.write(st);

        if ((st.loginGap | 0) > 0) {
            QSC.hud.msg(`登录分还差 ${st.loginGap} · 重载补一次`);
            D.leave(D.materialsUrl(st, true), '重载补登录分');
            return;
        }
        D.wait(D.rand(1500, 2600), '准备下一段…').then(() => {
            if (st.active === false) return;
            D.openSegment(st);
        });
    },

    /**
     * 状态收尾：停在原地，不动平台记录、不重试，只在本地标记，等人工处理。
     * 与 finish() 的区别：finish 是「做完了」，fail 是「做不下去了」，面板看到的文案不同。
     * @param {object} st 状态（写 active / note / stoppedAt 与阶段内的 failReason）
     * @param {string} reason 给用户看的原因
     * 副作用：写 localStorage、停 vital / awake、改 HUD
     */
    fail(st, reason) {
        st.active = false;
        st.note = reason;
        st.stoppedAt = Date.now();
        if (st.ebook && st.phase !== 'quiz') {
            st.ebook.state = 'failed';
            st.ebook.failReason = reason;
            st.ebook.failedAt = Date.now();
        }
        if (st.quiz) {
            // 作业没交成：当前那份留在「进行中」，下次进来可以续答
            st.quiz.failReason = reason;
            st.quiz.waitUntil = 0;
        }
        QSC.store.write(st);
        QSC.driver.live = null;
        QSC.vital.stop();
        QSC.awake.stop();
        QSC.hud.done('已停止：' + reason);
        QSC.hud.notice('warn', '任务停止', reason, { key: 'fail-' + reason });
    },

    // ===== 八、课程作业阶段（一份作业一跳） =====
    // 流程位置：资料也满分之后。选一份 → 等 10~15 秒 → 答题页作答 → 交卷 → 回课程页核对下一份。

    /**
     * 资料满分之后的去向：还有作业就去作业，否则收工
     * @param {object} st 状态
     * @param {object} score 最近一次成绩
     * @param {object} mE 资料分 metric
     * 副作用：还有作业就整页跳答题入口，否则收工
     */
    afterEbook(st, score, mE) {
        const D = QSC.driver;
        const q = QSC.planner.metric(score, 'quiz');
        const note = `网络资料已满分 ${mE.score}/${mE.full}`;
        QSC.hud.notice('done', '网络资料满分', `${mE.score}/${mE.full}`, { key: 'ebook-done' });
        if (q.trackable && !q.done) {
            QSC.hud.msg(`${note} · 转课程作业（还差 ${q.gap} 分）`);
            return D.enterQuiz(st, 'start', `${note} · 转课程作业`);
        }
        return D.finish(st, note);
    },

    /**
     * 页内等待：HUD 上有进度条与倒计时，用户可以随时点停止
     * @param {object} st 状态（把 qz.waitUntil 落盘，刷新后能接着等）
     * @param {number} ms 要等多久
     * @param {string} [label] HUD 文案
     * @returns {Promise<boolean>} false = 等待期间被停止 / 收工
     */
    async hold(st, ms, label) {
        const D = QSC.driver;
        const qz = st.quiz;
        if (!qz) return false;
        qz.waitUntil = Date.now() + ms;
        qz.waitedAt = Date.now();
        QSC.store.write(st);
        await D.wait(ms, label || '等待中');
        qz.waitUntil = 0;
        QSC.store.write(st);
        return st.active !== false;
    },

    /**
     * 刷新后接着把没等完的延迟等完
     * @param {object} st 状态
     * @param {string} [label] HUD 文案
     * @returns {Promise<boolean>} false = 被停止 / 收工
     */
    async holdUntil(st, label) {
        const D = QSC.driver;
        const qz = st.quiz;
        if (!qz || !qz.waitUntil) return st.active !== false;
        const ms = Math.max(0, qz.waitUntil - Date.now());
        await D.wait(ms, label || '等待中');
        qz.waitUntil = 0;
        QSC.store.write(st);
        return st.active !== false;
    },

    /**
     * 进入作业阶段：读清单 → 选一份 → 等 10~15 秒 → 跳答题页。
     *
     * kind: 'start'（第一次进作业）/ 'switch'（交完一份接着下一份），
     * 两段时长一样，只是提示文案不同。
     * @param {object} st 状态
     * @param {'start'|'switch'} kind 首次进作业 / 交完一份接着下一份
     * @param {string|null} note HUD 文案
     * 副作用：写 localStorage、起 awake / vital、读作业清单，等 10~15 秒后整页跳答题页（或直接收工）
     */
    async enterQuiz(st, kind, note) {
        const D = QSC.driver;
        const Q = QSC.quiz;
        if (!st || st.active === false) return;
        const qz = (st.quiz = st.quiz || QSC.store.emptyQuiz());

        st.phase = 'quiz';
        st.punch = { pending: false, returnIndex: 0, at: 0 };
        QSC.store.write(st);
        QSC.hud.mount();
        QSC.hud.sync(st, null);
        QSC.driver.live = st;
        QSC.awake.start(); // 持 Web Lock：后台标签页不会被冻结（见 awake.js）
        // 作业阶段全程：定时器一律挂 worker 心跳，切标签页不会把等待拖成几分钟
        QSC.vital.start();
        if (note) QSC.hud.msg(note);

        // 刷新打断在延迟段里：不要重新选题、不要重复计次，只把剩下的时间等完
        if (qz.current && qz.waitUntil > Date.now()) {
            const left = await D.holdUntil(st, '等待开始作答');
            if (!left) return;
            return D.leave(Q.paperUrl(qz.current.quizId), `进入作业：${qz.current.title}`);
        }

        // 收工判断：成绩里作业分已满就不再翻清单
        const score = D.score || QSC.app.score;
        const mQ = QSC.planner.metric(score, 'quiz');
        if (mQ.trackable && mQ.done) {
            qz.score = mQ.score;
            qz.full = mQ.full;
            qz.gap = mQ.gap;
            qz.trackable = true;
            // 交完卷平台会自己跳页，submitPaper 的收尾经常跑不完 —— 收工前用清单核准一次：
            //   · done 数（末次交卷的 +1 可能没执行）
            //   · lastSubmit 的成绩（回执没等到就是 null）
            const l2 = await Q.list({ ids: st.ids });
            if (l2.ok) {
                const rows = l2.rows || [];
                qz.total = l2.total | 0 || qz.total;
                qz.done = rows.filter((r) => r && Q.isDone(r.status)).length;
                // 回执没等到时 lastSubmit 是 pending / null，用清单里的真实成绩补上
                if (!qz.lastSubmit || qz.lastSubmit.pending) {
                    const doneRows = rows.filter((r) => r && Q.isDone(r.status));
                    const hit = qz.lastSubmit
                        ? rows.find((r) => r && String(r.exerciseId) === String(qz.lastSubmit.quizId))
                        : doneRows.sort((a, b) => (b.submitTime | 0) - (a.submitTime | 0))[0];
                    if (hit) {
                        qz.lastSubmit = {
                            quizId: hit.exerciseId,
                            title: hit.exerciseName,
                            score: hit.takenScore,
                            at: hit.submitTime || Date.now(),
                            pending: false,
                        };
                    }
                }
            }
            QSC.store.write(st);
            return D.finish(st, `课程作业已满分 ${mQ.score}/${mQ.full}`);
        }

        QSC.hud.msg('读取作业清单…');
        const list = await Q.list({ ids: st.ids });
        if (!list.ok) return D.fail(st, `作业清单读取失败：${list.reason}`);
        if (st.active === false) return;

        qz.total = list.total | 0;
        qz.done = (list.rows || []).filter((r) => r && Q.isDone(r.status)).length;
        qz.score = mQ.trackable ? mQ.score : qz.score;
        qz.full = mQ.trackable ? mQ.full : qz.full;
        qz.gap = mQ.trackable ? mQ.gap : qz.gap;
        QSC.store.write(st);

        const entry = Q.pick(list.rows);
        if (!entry) {
            if (mQ.trackable && mQ.done) return D.finish(st, `课程作业已满分 ${mQ.score}/${mQ.full}`);
            return D.finish(st, '没有待提交的作业（可能已全部提交）');
        }

        // 同一份作业反复失败就别再试了，免得来回跳
        qz.attempts = qz.attempts || {};
        const n = (qz.attempts[entry.quizId] | 0) + 1;
        qz.attempts[entry.quizId] = n;
        if (n > Q.POLICY.MAX_ATTEMPTS) {
            return D.fail(st, `《${entry.title}》已尝试 ${n - 1} 次仍未交成`);
        }

        qz.current = { quizId: entry.quizId, title: entry.title, status: entry.status, openedAt: 0 };
        QSC.store.write(st);

        const label = `第 ${(qz.done | 0) + 1}/${qz.total || '?'} 份：${entry.title}`;
        QSC.hud.msg(`${label} · 等待 ${Q.delayText()}后开考`);
        const ok = await D.hold(st, Q.delayMs(kind), `等待开始作答`);
        if (!ok) return;
        D.leave(Q.paperUrl(entry.quizId), `进入作业：${entry.title}`);
    },

    /**
     * 课程页上的续跑：交完卷回来、或被刷新打断后接着做
     * @param {object} st 状态
     * 副作用：可能读一次分、写 localStorage，然后交给 enterQuiz
     */
    async resumeQuiz(st) {
        const D = QSC.driver;
        if (!st || st.active === false) return;
        QSC.hud.mount();
        QSC.driver.live = st;
        QSC.awake.start(); // 持 Web Lock：后台标签页不会被冻结（见 awake.js）
        QSC.hud.sync(st, null);

        if (!D.score) {
            const s = await D.readScore(st);
            if (st.active === false) return;
            if (!s || !s.ok) {
                QSC.hud.msg('成绩读不到 · 稍后重试', true);
                await D.sleep(2500);
                if (st.active === false) return;
            }
        }

        const qz = (st.quiz = st.quiz || QSC.store.emptyQuiz());
        // 刚交完卷：平台会跳到作业 tab，这里先确认分数有没有入账
        if (qz.lastSubmit && Date.now() - (qz.lastSubmit.at || 0) < 60000) {
            QSC.hud.msg(`上一份已交：${qz.lastSubmit.score} 分`);
            await D.wait(D.rand(2000, 3200), '核对上一份成绩…');
            if (st.active === false) return;
        }
        const kind = (qz.done | 0) > 0 ? 'switch' : 'start';
        return D.enterQuiz(st, kind, null);
    },

    /**
     * 答题页入口：读答案 → 逐题作答 → 校验答题卡 → 交卷 → 等回执。
     *
     * 时序上只在「已经跳过延迟」时才走到这里；若刷新时延迟还没等完，
     * 先把剩下的等完，避免刷新绕过限速。
     * 副作用：挂 HUD、起 awake / vital、读试卷与答案、逐题作答、交卷
     * 现象：交卷后平台会自己跳页，本函数后半截可能跑不完 → 关键信息一律先落盘（见 submitPaper）
     */
    async bootQuiz() {
        const D = QSC.driver;
        const Q = QSC.quiz;
        const st = QSC.store.read();
        if (!st || !st.active) return;
        if (st.phase !== 'quiz') return; // 不是作业阶段：路过不接管

        const q = QSC.env.query(location.search);
        const quizId = q.quizId;
        if (!quizId) return;
        const qz = (st.quiz = st.quiz || QSC.store.emptyQuiz());

        QSC.hud.mount();
        QSC.hud.sync(st, null);
        QSC.driver.live = st;
        QSC.awake.start(); // 持 Web Lock：后台标签页不会被冻结（见 awake.js）
        QSC.vital.start();

        if (!qz.current || String(qz.current.quizId) !== String(quizId)) {
            qz.current = { quizId, title: qz.current ? qz.current.title : '', status: 0, openedAt: 0 };
            QSC.store.write(st);
        }

        if (qz.waitUntil && Date.now() < qz.waitUntil) {
            const ok = await D.holdUntil(st, '等待开始作答');
            if (!ok) return;
        }

        // 等答题页把题目渲染出来
        // 现象：答题页的题目是异步渲染的 → 对策：等 ready()，20 秒还空就重载本页一次
        const ready = await QSC.app.waitFor(() => Q.ready(), 20000);
        if (st.active === false) return;
        if (!ready) {
            QSC.hud.msg('答题页没有渲染出题目 · 10 秒后重试', true);
            await D.wait(10000, '答题页没渲染出题目 · 10 秒后重载');
            if (st.active === false) return;
            return D.leave(Q.paperUrl(quizId), '重载答题页');
        }

        QSC.hud.msg('读取试卷与答案…');
        const detail = await Q.detail(quizId);
        if (st.active === false) return;
        if (!detail.ok) return D.fail(st, `试卷读取失败：${detail.reason}`);

        // 已经交过就别再动（防止状态错乱时把已得的分清掉）
        if (Q.isDone(detail.userStatus)) {
            qz.current = null;
            QSC.store.write(st);
            QSC.hud.msg('这份已经交过了 · 返回课程页');
            await D.wait(D.rand(1600, 2600), '这份已交过 · 回课程页');
            return D.leave(D.studyUrl(st), '已提交过 · 回课程页');
        }

        const plans = Q.answers(detail);
        const blockers = Q.blockers(detail, plans);
        if (blockers.length) {
            const why = blockers.join('；');
            qz.current = null;
            qz.failReason = why;
            QSC.store.write(st);
            QSC.hud.msg(`跳过这份：${why}`, true);
            await D.wait(D.rand(2200, 3400), '跳过这份 · 回课程页');
            return D.leave(D.studyUrl(st), '跳过：' + why);
        }

        qz.current.openedAt = Date.now();
        qz.current.qCount = plans.length;
        qz.current.title = detail.title || qz.current.title;
        QSC.store.write(st);

        const scorable = (detail.totalScore || 0) > 0 ? detail.totalScore : 100;
        QSC.hud.msg(`《${qz.current.title || '作业'}》 ${plans.length} 题 / ${scorable} 分 · 开始作答`);

        const answered = await D.answerAll(st, plans);
        if (st.active === false) return;
        if (!answered.ok) return D.fail(st, answered.reason);

        // 答题卡自检：没答满绝不交卷（交卷不可逆）
        let card = Q.answered();
        if (card.total && card.answered < card.total) {
            QSC.hud.msg(`答题卡 ${card.answered}/${card.total} · 补答一轮`, true);
            await D.answerAll(st, plans, true);
            if (st.active === false) return;
            card = Q.answered();
            if (card.total && card.answered < card.total) {
                return D.fail(st, `答题卡未答满 ${card.answered}/${card.total}，未交卷`);
            }
        }

        return D.submitPaper(st, quizId);
    },

    /**
     * 逐题作答。每题之间停 10~15 秒（拟人节奏），并刷新 HUD。
     * 所有题都在 DOM 里，所以直接按 questionId 定位 option，不依赖「当前显示的是哪题」。
     * @param {object} st 状态
     * @param {Array<object>} plans QSC.quiz.answers() 的产物（{ questionId, letters, typeDesc }）
     * @param {boolean} [silent] true = 补答模式（每题只停 600ms，不刷逐题进度）
     * @returns {Promise<{ok:boolean, filled?:number, reason?:string}>}
     * 副作用：真点 DOM 选项、改 HUD
     */
    async answerAll(st, plans, silent) {
        const D = QSC.driver;
        const Q = QSC.quiz;
        const total = plans.length;
        let filled = 0;
        for (let i = 0; i < total; i++) {
            if (st.active === false) return { ok: false, reason: 'stopped' };
            const p = plans[i];
            const sel = Q.selectAnswer(p.questionId, p.letters);
            if (!sel.ok) {
                // 兜底：题不在这一页的 DOM 里时翻页找一次
                let moved = 0;
                while (moved < total && !Q.selectAnswer(p.questionId, p.letters).ok) {
                    if (!Q.next()) break;
                    moved += 1;
                }
                if (!Q.selectAnswer(p.questionId, p.letters).ok) {
                    return { ok: false, reason: `第 ${i + 1} 题找不到选项` };
                }
            }
            filled += 1;

            const tag = p.typeDesc || '题目';
            const wait = silent ? 600 : Q.perQuestionMs();
            await D.wait(wait, '', (el) => {
                const left = Math.max(0, wait - el);
                QSC.hud.quizAnswer(
                    st,
                    i + 1,
                    total,
                    `作答 ${i + 1}/${total} · ${tag} ${p.letters.join('')} · 本题 ${Math.ceil(left / 1000)}s`
                );
            });
            if (st.active === false) return { ok: false, reason: 'stopped' };

            if (i < total - 1) Q.next();
        }
        QSC.hud.quizAnswer(st, total, total, `已作答 ${filled}/${total} 题`);
        return { ok: true, filled };
    },

    /**
     * 点交卷 → 确认 → 等回执到 status ≥ 2
     * @param {object} st 状态
     * @param {string} quizId 这份作业的 id
     * 副作用：点交卷 + 确认（不可逆）、写 localStorage、轮询 20 秒回执、最后整页回课程页
     */
    async submitPaper(st, quizId) {
        const D = QSC.driver;
        const Q = QSC.quiz;
        const qz = st.quiz;

        QSC.hud.msg('交卷…');
        // 步 1：先只找交卷按钮、不点；等确认框里的「确定」拿到手再动手（交卷不可逆）
        const sub = await Q.submit(false);
        if (!sub.ok) return D.fail(st, '找不到交卷按钮');
        if (!sub.confirmed || !sub.el) return D.fail(st, '没等到交卷确认框');

        await D.sleep(D.rand(700, 1600));
        sub.el.click();

        // 平台提交成功后会自己跳转，轮询可能来不及跑完 —— 先把「已提交」落盘，
        // 否则跳页后状态里还挂着 current，看起来像没交（实测就是这么丢的）
        qz.submitted = (qz.submitted || []).concat([quizId]);
        qz.lastSubmit = {
            quizId,
            title: (qz.current && qz.current.title) || '',
            score: null,
            pending: true,
            at: Date.now(),
        };
        qz.current = null;
        qz.waitUntil = 0;
        QSC.store.write(st);

        // 步 2：轮询 detail 直到 isDone。平台可能同时自己跳页，所以「已提交」必须在点下去之后立刻落盘
        QSC.hud.msg('已点确认提交 · 等待回执…');

        const t0 = Date.now();
        let last = null;
        while (Date.now() - t0 < Q.POLICY.VERIFY_TIMEOUT_MS) {
            if (st.active === false) return;
            // 单次轮询 1.2 秒，但进度条按「总共等 20 秒」走，别让人看到一根原地跳的条
            await D.wait(
                1200,
                '等待交卷回执…',
                () => {
                    QSC.hud.quizWait(
                        st,
                        Date.now() - t0,
                        Q.POLICY.VERIFY_TIMEOUT_MS,
                        '等待交卷回执…'
                    );
                }
            );
            const d = await Q.detail(quizId);
            if (d.ok && Q.isDone(d.userStatus)) {
                last = d;
                break;
            }
        }
        // 步 3：回执没等到不等于没交上（平台可能已经跳页）：回课程页用成绩说话
        if (!last) {
            QSC.hud.msg('回执没等到 · 回课程页核对', true);
            await D.wait(D.rand(1200, 2000), '回执未确认 · 回课程页核对');
            return D.leave(D.studyUrl(st), '回执未确认 · 回课程页核对');
        }

        qz.current = null;
        qz.waitUntil = 0;
        qz.done = (qz.done | 0) + 1;
        if ((qz.submitted || []).indexOf(quizId) < 0) qz.submitted = (qz.submitted || []).concat([quizId]);
        qz.lastSubmit = {
            quizId,
            title: last.title,
            score: last.userScore,
            objective: last.objectiveScore,
            correct: last.objectiveCorrect,
            at: Date.now(),
            pending: false,
        };
        qz.failReason = '';
        QSC.store.write(st);

        QSC.hud.msg(`交卷完成 · ${last.userScore == null ? '—' : last.userScore} 分`);
        QSC.hud.notice('gain', '作业已交', `${last.title || ''} · ${last.userScore == null ? '—' : last.userScore} 分`, {
            key: 'quiz-' + quizId,
        });
        await D.wait(D.rand(2400, 3600), '交卷完成 · 回课程页核对');
        if (st.active === false) return;
        // 回课程页：读成绩 + 决定是否还有下一份
        return D.leave(D.studyUrl(st), '交卷完成 · 回课程页核对成绩');
    },

};
