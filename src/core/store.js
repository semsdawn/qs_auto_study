/**
 * 跨页状态仓库。
 *
 * 课件播放要一个页面一个页面地跳，而每次跳转都是一次整页刷新，
 * 内存里的变量全部丢失。所以驱动器的全部状态都落在 localStorage，
 * 每页只做「读出来 → 推进一格 → 写回去 → 跳页」。
 *
 * v2 起多了一个 phase：课件阶段（study）跑完再进网络资料阶段（ebook），
 * 资料阶段是驻留式的（不跳页），但同样要落盘，否则刷新就丢。
 *
 * v3 再加一个 phase：课程作业（quiz）。作业是一次性事务，状态里要多记
 * 「这一份做到哪了 / 交没交 / 每次尝试用了几回」，否则刷新一次就会重复提交。
 *
 * v4 记「哪节课件看过多少」：seen（nodeId → 0~1）+ pass（1 = 2 倍速快进轮 /
 * 2 = 1 倍速复看轮）+ skips（跳过计数）。跳过判定全靠它，丢了就会把看过的重播一遍。
 *
 * v5 记「哪些课件没有视频」：novid（nodeId → { n, why, at, bad }）+ durs
 * （nodeId → 实测视频秒数，HUD 估时间用）。文字章节没有播放器、永远「没看过」，
 * 放进循环就会在两个文字章节之间来回跳 —— 标记之后再进循环直接跳过。
 */
var QSC = (window.QSC = window.QSC || {});

QSC.store = {
    /** localStorage 里就一个键：整份任务状态压在这里 */
    KEY: 'qsc-chalk-driver',
    VERSION: 5,

    /** 任一版本的老状态升级到当前版本，避免升级时把在跑的任务判死 */
    migrate(obj) {
        if (!obj || typeof obj !== 'object') return null;
        if (obj.v === 1) {
            obj.v = 2;
            if (!obj.phase) obj.phase = 'study';
            if (!obj.ebook) obj.ebook = null;
        }
        if (obj.v === 2) {
            obj.v = 3;
            if (!obj.quiz) obj.quiz = QSC.store.emptyQuiz();
        }
        if (obj.v === 3) {
            obj.v = 4;
            if (!obj.seen || typeof obj.seen !== 'object') obj.seen = {};
            obj.pass = obj.pass | 0 || 1;
            obj.skips = obj.skips | 0;
        }
        if (obj.v === 4) {
            obj.v = 5;
            if (!obj.novid || typeof obj.novid !== 'object') obj.novid = {};
            if (!obj.durs || typeof obj.durs !== 'object') obj.durs = {};
            // 老版本把文字章节当成「永远没看过」，它们把轮次刷到了几百轮
            // （实测 148 轮）。复看轮本身的轮次就是 2，不动它。
            if ((obj.pass | 0) !== 2 && (obj.round | 0) > 1) obj.round = 1;
        }
        return obj;
    },

    /** 作业阶段的初始状态 */
    emptyQuiz() {
        return {
            total: 0, // 作业总数
            done: 0, // 已提交份数
            current: null, // { quizId, title, status, openedAt }
            attempts: {}, // quizId → 尝试次数
            waitUntil: 0, // 延迟到什么时候（开考 / 换卷那 10~15 秒）
            waitKind: '', // 'start' | 'switch'
            waitedAt: 0,
            lastSubmit: null, // { quizId, title, score, at }
            submitted: [], // 已提交的 quizId
            failReason: '',
        };
    },

    /** 读状态：老版本先升级，升不上来（或坏了）就当没有，绝不抛 */
    read() {
        try {
            const raw = localStorage.getItem(QSC.store.KEY);
            if (!raw) return null;
            const obj = QSC.store.migrate(JSON.parse(raw));
            if (!obj || obj.v !== QSC.store.VERSION) return null;
            return obj;
        } catch (e) {
            return null;
        }
    },

    /** 写状态（顺手盖版本号）；存不下也只是降级，不影响当前这一页 */
    write(state) {
        try {
            state.v = QSC.store.VERSION;
            localStorage.setItem(QSC.store.KEY, JSON.stringify(state));
        } catch (e) {
            /* 隐私模式 / 配额满：功能降级但不报错 */
        }
        return state;
    },

    /** 局部更新：读 → 合并 → 写，一次落盘 */
    patch(patch) {
        const s = QSC.store.read() || { v: QSC.store.VERSION };
        Object.assign(s, patch);
        return QSC.store.write(s);
    },

    /** 清空（面板上的「停止/重置」用） */
    clear() {
        try {
            localStorage.removeItem(QSC.store.KEY);
        } catch (e) {
            /* 忽略 */
        }
    },

    /** 该课程是否有正在跑的任务；courseId 传 null 就是「有没有任务」 */
    running(courseId) {
        const s = QSC.store.read();
        if (!s || !s.active) return null;
        if (courseId != null && String(s.ids && s.ids.courseId) !== String(courseId)) return null;
        return s;
    },
};
