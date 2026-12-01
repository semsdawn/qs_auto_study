/**
 * 课程作业：作业清单、答案获取、答题页操作、交卷。
 *
 * 【位置】谁调、哪一页、进出什么：
 *   - 调用方：`QSC.driver` 的作业阶段。
 *     课程页上：`list({ ids })` → `pick()` → `paperUrl()` 跳答题页；
 *     答题页上：`ready()` → `detail()` → `answers()` → `blockers()` → 逐题 `selectAnswer()` /
 *     `next()` / `perQuestionMs()` → `answered()` → `submit()` / `findConfirm()`。
 *     HUD 用 `delayText()` 显示「10~15 秒」的区间文案。
 *   - 页面：课程详情页（读清单）+ 答题页 `ExercisePaper?quizId=…`（做题、交卷）。
 *   - 输入：`{ ids: { teachplanCourseId } }`、quizId、`{ questionId, letters }`。
 *   - 输出：清单 `{ ok, rows, total }`；试卷 `{ ok, questions, userStatus, … }`；
 *     作答计划 `[{ questionId, typeId, letters, hasAnswer, … }]`；
 *     交卷 `{ ok, confirmed, el? }`。循环本身在 driver。
 *   - 失败退回：清单/试卷接口失败 → driver 把作业阶段判失败（不猜数据）；
 *     找不到选项 input → `{ ok: false, reason: 'options-not-found' }`，driver 重载答题页再试；
 *     找不到确认弹窗 → `{ ok: true, confirmed: false }`，由 driver 决定是否直接点第二次。
 *
 * 平台机制（2026-11-25 实测，见 10-quiz-phase-logic.md）：
 *   GET  AssignmentData?teachplanCourseId=…   → 作业清单（status 0/1/2/3/4）
 *   GET  DetailData?quizId=…                  → 试卷 + 每题 solution（答案就在这里）
 *   GET  ExercisePaper?quizId=…               → 答题页（一页一题，全部题都在 DOM 里）
 *   POST ExercisePaper                        → 交卷（由页面自己发，本模块只点按钮）
 *
 * 三条硬约束：
 *   1. DetailData 不是纯查询 —— 第一次 GET 就会创建一条「进行中」记录；
 *   2. 交卷不可逆，重答会清掉先前得分，所以 status ≥ 2 的一律不碰；
 *   3. 答案是客观题字段 solution（"A" / "ABC"），判断题为 A=正确 B=错误。
 */
var QSC = (window.QSC = window.QSC || {});

QSC.quiz = {
    // ===== 一、节奏参数与状态码 =====
    // 等待区间、各类超时、重试上限，以及平台的状态码取值。

    /**
     * 节奏参数。
     *
     * 两处「10~15 秒」是需求指定的（v0.9 起，原先是 2~5 分钟 / 30~45 秒）：
     * 开做之前等一次，换下一份之前再等一次；答题本身逐题停顿一次。
     * 次数和顺序没变，只是把秒级抖动压小 —— 这类平台限速看的是「两次提交的间隔」，
     * 而间隔的大头其实是作答时长，硬等几分钟没有额外收益。
     */
    POLICY: {
        DELAY_MIN_MS: 10000, // 进答题页 / 换下一份之前：10~15 秒
        DELAY_MAX_MS: 15000,
        PER_Q_MIN_MS: 10000, // 同一张试卷内题与题之间：10~15 秒
        PER_Q_MAX_MS: 15000,
        SUBMIT_CONFIRM_MS: 8000, // 点「确认提交」后等弹窗消失：8 秒足够一次 XHR 往返 + 渲染
        VERIFY_TIMEOUT_MS: 20000, // 轮询交卷回执的上限：交卷请求本身要几秒，20 秒不会再长了
        MAX_ATTEMPTS: 2, // 同一份作业最多尝试几次（防死循环）
    },

    /** 作业状态码（列表页 AssignmentList 里的常量） */
    STATUS: {
        NOT_STARTED: 0,
        IN_PROGRESS: 1,
        SUBMITTED: 2,
        AUTO_REVIEWED: 3,
        REVIEWED: 4,
    },

    /** 作业清单接口 */
    LIST_PATH: '/Student/Course/AssignmentData',
    /** 试卷 + 答案接口（注意：第一次 GET 会创建「进行中」记录） */
    DETAIL_PATH: '/Student/DetailData',
    /** 答题页 */
    PAPER_PATH: '/Student/ExercisePaper',

    /** 本站根地址（带学校段） */
    host() {
        return `https://${QSC.env.DEGREE_HOST}/${QSC.env.school()}`;
    },

    /**
     * 某个状态是否算「已交」，交过的一律不再碰。
     * @param {number} status 平台返回的 status（0~4）
     * @returns {boolean} 2/3/4 都算已交（含自动批阅、已批阅）
     */
    isDone(status) {
        return (status | 0) >= QSC.quiz.STATUS.SUBMITTED;
    },

    /**
     * 是否需要动手（未开始 / 有记录但没交）。
     * @param {number} status
     * @returns {boolean}
     */
    isPending(status) {
        const s = status | 0;
        return s === QSC.quiz.STATUS.NOT_STARTED || s === QSC.quiz.STATUS.IN_PROGRESS;
    },

    // ===== 二、作业清单 =====
    // 读清单，挑一份还能做的（进行中优先）。

    /**
     * GET AssignmentData（同源，自带会话）。
     *
     * @param {object} course `{ ids: { teachplanCourseId } }`
     * @returns {Promise<{ok:true, rows:Array, total:number, url:string}
     *                  |{ok:false, reason:string, message?:string, url?:string}>}
     *     reason: 'missing-teachplanCourseId' | 'bad-response' | 'request-failed'
     * 副作用：发一次同源 GET（计入 AGENTS.md 的请求预算）。
     */
    async list(course) {
        const ids = (course && course.ids) || {};
        const tpc = ids.teachplanCourseId;
        if (!tpc) return { ok: false, reason: 'missing-teachplanCourseId' };
        const ts = Date.now();
        // limit=50：一门课一学期的作业远少于 50，取 50 一次拿全，避免翻页多抓（多抓就是多次请求）
        const url =
            QSC.quiz.host() +
            QSC.quiz.LIST_PATH +
            `?offset=0&limit=50&teachplanCourseId=${encodeURIComponent(tpc)}&_=${ts}&_t=${ts}`;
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
            // 两种外层包装都见过：直接带 rows，或者裹一层 data
            const box = (json && (json.rows ? json : json.data)) || {};
            if (!json || (json.hr != null && json.hr !== 0)) {
                return { ok: false, reason: 'bad-response', message: json && json.message, url };
            }
            const rows = box.rows || [];
            return { ok: true, rows, total: box.total != null ? box.total : rows.length, url };
        } catch (e) {
            return { ok: false, reason: 'request-failed', message: e.message, url };
        }
    },

    /**
     * 从清单里挑一份要做的：优先「进行中」，其次「未开始」。
     *
     * 为什么优先进行中：那种作业已经有一条 userQuiz 记录，重开一次不会再多一条；
     * 而未开始的作业点进去就会新建记录，能少建就少建。
     *
     * @param {Array} rows `list()` 的 rows
     * @returns {{quizId:*, title:string, status:number, totalScore:*, passScore:*}|null}
     *         null = 没有待做的（全交了）
     */
    pick(rows) {
        const pend = (rows || []).filter((r) => r && QSC.quiz.isPending(r.status));
        if (!pend.length) return null;
        const hit = pend.find((r) => (r.status | 0) === QSC.quiz.STATUS.IN_PROGRESS) || pend[0];
        return {
            quizId: hit.exerciseId,
            title: hit.exerciseName || '未命名作业',
            status: hit.status | 0,
            totalScore: hit.totalScore,
            passScore: hit.passScore,
        };
    },

    // ===== 三、答案 =====
    // 试卷里本来就带答案，这里只做解析与「能不能自动做」的判断。

    /**
     * GET DetailData → 逐题答案。
     *
     * 注意副作用：第一次拉会创建「进行中」记录。所以只在真正要做这份作业时调，
     * 别为了「看一眼」去拉。
     *
     * @param {*} quizId
     * @returns {Promise<{ok:true, url:string, quizId:*, title:string, totalTime:*, autoSubmit:*,
     *                    timeRemainingLimit:*, userQuizId:*, userStatus:*, timeSpend:number,
     *                    userScore:*, objectiveScore:*, objectiveCorrect:*, objectiveCount:number,
     *                    subjectiveCount:number, totalScore:*, questions:Array}
     *                  |{ok:false, reason:string, message?:string, url?:string}>}
     * 副作用：发一次同源 GET，**并且会在服务端建一条「进行中」记录**。
     */
    async detail(quizId) {
        if (!quizId) return { ok: false, reason: 'missing-quizId' };
        const ts = Date.now();
        const url = `${QSC.quiz.host()}${QSC.quiz.DETAIL_PATH}?quizId=${encodeURIComponent(quizId)}&_=${ts}`;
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
            if (!json || json.hr !== 0 || !json.data) {
                return { ok: false, reason: 'bad-response', message: json && json.message, url };
            }
            const d = json.data;
            const pd = d.paperDetail || {};
            const uq = d.userQuiz || null;
            return {
                ok: true,
                url,
                quizId,
                title: pd.title || d.title || '',
                totalTime: d.totalTime,
                autoSubmit: d.autoSubmit,
                timeRemainingLimit: d.timeRemainingLimit,
                userQuizId: uq ? uq.userQuizId : null,
                userStatus: uq ? uq.status : null,
                timeSpend: uq ? uq.timeSpend : 0,
                userScore: uq ? uq.totalScore : null,
                objectiveScore: uq ? uq.objectiveScore : null,
                objectiveCorrect: uq ? uq.objectiveCorrectCount : null,
                objectiveCount: pd.objectiveQuestionCount | 0,
                subjectiveCount: pd.subjectiveQuestionCount | 0,
                totalScore: pd.totalScore,
                questions: pd.questions || [],
            };
        } catch (e) {
            return { ok: false, reason: 'request-failed', message: e.message, url };
        }
    },

    /**
     * 把 detail 的题目压成作答计划。
     * solution 形态：单选 "A"、多选 "ABC"（升序连写）、判断 "A"/"B"。
     *
     * @param {object} detail `detail()` 的返回值
     * @returns {Array<{questionId:*, typeId:number, typeDesc:string, score:*, sequence:*,
     *                  solution:*, letters:string[], hasAnswer:boolean}>}
     *     `letters` 才是点选用的（已经把 "ABC" 拆成 ['A','B','C'] 并去掉了所有非字母）
     * 纯读，无副作用。
     */
    answers(detail) {
        const qs = (detail && detail.questions) || [];
        const out = [];
        for (const q of qs) {
            // 平台偶尔把答案写成 "A,B" / " a " / "AB。"，统一成纯大写字母串
            const raw = String(q.solution == null ? '' : q.solution).toUpperCase().replace(/[^A-Z]/g, '');
            out.push({
                questionId: q.questionId,
                typeId: q.typeId | 0,
                typeDesc: q.typeDesc || '',
                score: q.score,
                sequence: q.sequence,
                solution: q.solution,
                letters: raw.split(''),
                hasAnswer: raw.length > 0,
            });
        }
        return out;
    },

    /**
     * 有没有不能自动作答的题（缺答案 / 主观题）。
     * @param {object} detail
     * @param {Array} plans `answers()` 的返回值
     * @returns {string[]} 人话原因列表；空数组 = 可以全自动做完
     */
    blockers(detail, plans) {
        const out = [];
        if (!detail || !detail.ok) return ['试卷读取失败'];
        if ((detail.subjectiveCount | 0) > 0) out.push(`含 ${detail.subjectiveCount} 道主观题`);
        const missing = (plans || []).filter((p) => !p.hasAnswer);
        if (missing.length) out.push(`${missing.length} 题没有答案`);
        return out;
    },

    /**
     * 答题页地址。
     * @param {*} quizId
     * @returns {string}
     */
    paperUrl(quizId) {
        return `${QSC.quiz.host()}${QSC.quiz.PAPER_PATH}?quizId=${encodeURIComponent(quizId)}`;
    },

    // ===== 四、答题页 DOM =====
    // 一页一题，靠点选与翻页推进。

    /**
     * 选中一道题的答案。
     * 多选题先清掉不在答案里的已选项 —— 否则「之前手滑点过」会变成多选扣分。
     *
     * @param {*} questionId 题号（input 的 id 前缀是 `<questionId>_`）
     * @param {string[]} letters 要选的选项字母（大写）
     * @returns {{ok:true, changed:number, total:number}|{ok:false, reason:'options-not-found'}}
     *     changed = 这次实际点了几下（0 = 本来就对，不用等那么多秒）
     * 副作用：对 input 调 click()（会触发平台的 change 处理）。
     */
    selectAnswer(questionId, letters) {
        const want = new Set(letters || []);
        const inputs = Array.from(document.querySelectorAll(`input[id^="${questionId}_"]`));
        if (!inputs.length) return { ok: false, reason: 'options-not-found' };
        let changed = 0;
        for (const el of inputs) {
            const label = String(el.value || '').toUpperCase();
            const should = want.has(label);
            if (should && !el.checked) {
                el.click();
                changed += 1;
            } else if (!should && el.checked) {
                el.click();
                changed += 1;
            }
        }
        return { ok: true, changed, total: inputs.length };
    },

    /**
     * 翻到下一题。
     *
     * 平台怪癖：一页只显示一题（`.question-detail-container` 全在 DOM 里，靠 display 切），
     * 所以「下一题」是点按钮而不是滚动；最后一题上按钮会带 disabled。
     * @returns {boolean} false = 没有按钮或已到最后一题
     * 副作用：点一下按钮。
     */
    next() {
        const btn = document.querySelector('.switch_btn.next');
        if (!btn || /disabled/.test(btn.className || '')) return false;
        btn.click();
        return true;
    },

    /**
     * 答题卡计数 → { answered, total }。
     * 两种文案都认（平台改过一次版）：
     *   '答题卡 (3 / 10)'         —— 直接给两个数
     *   '已答 3 题 未答 7 题'      —— 第二个数要相加
     * @returns {{answered:number, total:number}} 认不出来返回 {0, 0}（调用方按「读不到」处理）
     */
    answered() {
        const t = String((document.body && document.body.innerText) || '');
        const m = t.match(/答题卡\s*\(\s*(\d+)\s*\/\s*(\d+)\s*\)/);
        if (m) return { answered: parseInt(m[1], 10), total: parseInt(m[2], 10) };
        const m2 = t.match(/已答\s*(\d+)\s*题[^\d]{0,4}(\d+)\s*题/);
        if (m2) return { answered: parseInt(m2[1], 10), total: parseInt(m2[1], 10) + parseInt(m2[2], 10) };
        return { answered: 0, total: 0 };
    },

    /**
     * 答题页加载完成：题目容器出现，或「交卷」按钮出现。
     * @returns {boolean}
     */
    ready() {
        if (document.querySelector('.question-detail-container')) return true;
        if (document.querySelector('.submit_btn')) return true;
        return false;
    },

    // ===== 五、交卷 =====
    // 点按钮、认弹窗；提交请求由页面自己发，本模块不碰。

    /**
     * 点交卷，返回弹窗（找不到弹窗就直接点）。
     *
     * @param {boolean} [clickIt] true = 只点一下「交卷」按钮，不等确认框（给「关掉弹窗」的调用用）
     * @returns {Promise<{ok:true, confirmed:true, el?:Element}
     *                  |{ok:true, confirmed:false}
     *                  |{ok:false, reason:'no-submit-btn'}>}
     * 副作用：点按钮、每 220ms 查一次 DOM 最多 8 秒。
     */
    async submit(clickIt) {
        const btn = document.querySelector('.submit_btn');
        if (!btn) return { ok: false, reason: 'no-submit-btn' };
        btn.click();
        if (clickIt) return { ok: true, confirmed: true };

        // 等确认框出现。220ms 一拍：弹窗是前端自己画的，出得比接口快，但也不可能当场就绪；
        // 220 是「比一次渲染多一点点」，8 秒能试 36 次，够用又不会把页面刷爆
        const t0 = Date.now();
        while (Date.now() - t0 < QSC.quiz.POLICY.SUBMIT_CONFIRM_MS) {
            const ok = QSC.quiz.findConfirm();
            if (ok) return { ok: true, confirmed: true, el: ok };
            await QSC.vital.tick(220);
        }
        return { ok: true, confirmed: false };
    },

    /**
     * 提交确认弹窗里的「确认提交」按钮。
     * 先在弹窗容器里找（避免误点页面上同名的按钮），找不到再全页退一步找。
     * @returns {Element|null}
     */
    findConfirm() {
        const panes = Array.from(document.querySelectorAll('.ui-dialog-buttonpane, .dialog-btn, .dialog-footer'));
        for (const p of panes) {
            const btns = Array.from(p.querySelectorAll('button, a'));
            const hit = btns.find((b) => /确认提交|确定提交|确认/.test(String(b.innerText || '').trim()));
            if (hit) return hit;
        }
        const all = Array.from(document.querySelectorAll('button'));
        return all.find((b) => /确认提交/.test(String(b.innerText || '').trim())) || null;
    },

    // ===== 六、随机等待 =====
    // 两个随机区间 + 一个给人看的区间文案。

    /**
     * 10~15 秒（毫秒）。
     *
     * kind 只影响提示文案（'start' 第一次进 / 'switch' 换下一份），
     * 两段用同一个区间：随机量已经足够打散节奏。
     *
     * @param {string} [kind] 'start' | 'switch' —— 当前实现不读它，只为了调用点自解释
     * @returns {number} 毫秒
     */
    delayMs(kind) {
        const P = QSC.quiz.POLICY;
        return Math.round(P.DELAY_MIN_MS + Math.random() * (P.DELAY_MAX_MS - P.DELAY_MIN_MS));
    },

    /**
     * 10~15 秒（毫秒）：题与题之间。
     * @returns {number} 毫秒
     */
    perQuestionMs() {
        const P = QSC.quiz.POLICY;
        return Math.round(P.PER_Q_MIN_MS + Math.random() * (P.PER_Q_MAX_MS - P.PER_Q_MIN_MS));
    },

    /**
     * 「10~15 秒」这种给人看的区间文案。
     * @returns {string}
     */
    delayText() {
        const P = QSC.quiz.POLICY;
        return `${Math.round(P.DELAY_MIN_MS / 1000)}~${Math.round(P.DELAY_MAX_MS / 1000)} 秒`;
    },
};
