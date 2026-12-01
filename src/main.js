/**
 * QSC.app —— 装配层：分派页面类型 → 读数据 → 交给 QSC.panel 画 → 需要动作时交给 QSC.driver
 *
 * 【负责什么】
 *   1) 按页型分派（start）：静默页 / 课程列表页 / 播放页 / 答题页 / 课程详情页；
 *   2) 课程详情页：等 DOM 就绪 → 读课程 → 读成绩 → 渲染本课面板 → 盯课程切换（watch）；
 *   3) 成绩总览：读整个教学计划的平时分（loadOverview）、补读缺口明细（loadOverviewItems）；
 *   4) 总览 → 单课的跳转（courseUrl / startCourse）与「到了那门课自动开始」标记
 *      （setAutostart / takeAutostart / maybeAutostart）。
 *
 * 【被谁调用】
 *   - 脚本入口：文件末尾 QSC.app.start()（页型分派）；
 *   - QSC.panel 的点击分支：reload / loadOverview / showOverview / startStudy / startCourse；
 *   - .ego/fixture-watch.html 直接调 courseUrl / setAutostart / takeAutostart 做断言。
 *
 * 【数据从哪来 / 到哪去】
 *   读：QSC.course.read()（页面 DOM）、QSC.score.load()（平台成绩接口）、
 *       QSC.planner.build()（纯判定）、QSC.list.load() / QSC.list.detail()（课程列表接口）。
 *   写：QSC.panel.*（渲染）、QSC.hud.*（提示条）、QSC.driver.*（真正的执行）、
 *       localStorage（面板三态由 panel 管；这里的 AUTOSTART_KEY 与 QSC.list 的请求预算）。
 *
 * 【平台怪癖】（细节见对应方法的注释）
 *   - 课程页是异步渲染的，读到半截数据会得到「未知状态 / 成绩不可用」→ 就绪判定 + 重试；
 *   - 抓课程列表有风控预算（10 分钟 5 次，QSC.list.budgetLeft()）→ 总览不全量重抓、补读有上限；
 *   - 总览结果 60 秒缓存，强制刷新也至少隔 10 秒 → 连点不会把账号送进静默页。
 */
var QSC = (window.QSC = window.QSC || {});

QSC.app = {
    // ============ 一、字段字典 ============
    /** reload 的防重入锁：同一时刻只跑一份读取流程（watch 反复触发也只排队一次） */
    loading: false,
    /** 上次渲染的「courseId:teachplanCourseId」，watch 拿它判断是不是换了课 */
    lastKey: null,
    /** 当前课程上下文（QSC.course.read() 的结果），未读为 null */
    course: null,
    /** 当前成绩（QSC.score.load() 的结果），未读为 null */
    score: null,
    /** 当前执行计划（QSC.planner.build() 的结果）；reload 后先置空，makePlan 时重算 */
    plan: null,
    /** localStorage 键：总览点「开始学习」后留给课程页的标记（3 分钟内有效，见 takeAutostart） */
    AUTOSTART_KEY: 'qsc-chalk-autostart',
    /*
     * 另有两个不在字面量里、用到时才挂上的状态：
     *   _ovAt     上次发起总览请求的时间戳，用于「强制刷新也至少隔 10 秒」的节流（loadOverview）
     *   _observer 盯课程名节点的 MutationObserver 句柄，防止重复 watch
     */

    // ============ 二、等待与就绪判定 ============

    /**
     * @param {number} ms
     * @returns {Promise<void>} 到点 resolve，不抛错也没法取消
     */
    /** 调试输出开关：默认静默，localStorage 里设 qsc-chalk-debug=1 才往控制台打 */
    DEBUG_KEY: 'qsc-chalk-debug',

    debugOn() {
        try {
            return localStorage.getItem(QSC.app.DEBUG_KEY) === '1';
        } catch (e) {
            return false;
        }
    },

    sleep(ms) {
        return new Promise((r) => setTimeout(r, ms));
    },

    /**
     * 轮询等到 check() 成立为止。
     * 间隔用 QSC.vital.tick 而不是 setTimeout —— 它跟着心跳走，久等也不会把页面等僵。
     * 现象 → 对策：课程页是异步渲染的，只能等；但等必须有上限，
     * 超时就返回 false，由调用方降级（渲染错误态），不会无限挂在这。
     * @param {() => boolean} check 判定函数，抛错按 false 算
     * @param {number} [timeout=10000] 总超时 ms
     * @param {number} [interval=150] 轮询间隔 ms
     * @returns {Promise<boolean>} 是否等到
     */
    waitFor(check, timeout, interval) {
        timeout = timeout || 10000;
        interval = interval || 150;
        return new Promise((resolve) => {
            const t0 = Date.now();
            const tick = () => {
                let ok = false;
                try {
                    ok = !!check();
                } catch (e) {
                    ok = false;
                }
                if (ok) return resolve(true);
                if (Date.now() - t0 > timeout) return resolve(false);
                QSC.vital.tick(interval).then(tick);
            };
            tick();
        });
    },

    /**
     * 课程页骨架是否画完：课程名标签 + 成绩入口 tab 都在。
     * 只认这两处，是因为它们属于异步渲染里最后出现的一批节点，比它们早读到的数据一定是半截。
     * @returns {boolean}
     */
    domReady() {
        return !!document.querySelector('.course-name .label') && !!document.querySelector('a.score');
    },

    /**
     * 反复读课程上下文，直到「学习状态」和「教学计划课程 id」都非空为止。
     * 现象 → 对策：这两项都是页面异步补进来的，抢读的话面板会显示「未知状态」、
     * 成绩也定位不到教学计划。所以宁可多等，读到一半就连不上任何结论。
     * @param {number} [tries=6] 最多读几次；每次间隔 350ms
     * @returns {Promise<object>} QSC.course.read() 的结果；读满仍不全就原样返回（ok 可能为 true）
     */
    async readCourse(tries) {
        tries = tries || 6;
        let course = QSC.course.read();
        for (let i = 0; i < tries; i++) {
            const complete = course.ok && course.info.status && course.ids.teachplanCourseId;
            if (complete) return course;
            await QSC.app.sleep(350);
            course = QSC.course.read();
        }
        return course;
    },

    /**
     * 读成绩，失败按固定间隔重试。
     * @param {object} course readCourse() 的结果（成绩接口要用里面的 ids）
     * @param {number} [tries=3] 失败后再试几次，每次隔 700ms
     * @returns {Promise<object>} QSC.score.load() 的结果；最终仍失败也原样返回（ok=false）
     */
    async readScore(course, tries) {
        tries = tries || 3;
        let score = await QSC.score.load(course);
        for (let i = 0; i < tries && !score.ok; i++) {
            await QSC.app.sleep(700);
            score = await QSC.score.load(course);
        }
        return score;
    },

    // ============ 三、本课面板装配（计划 / 重读 / 换课监听） ============

    /**
     * 生成执行计划并重渲染本课面板：只做判定，不执行任何动作。
     * 顺序由 QSC.planner.ORDER 决定（课件学习 → 网络资料学习 → 课程作业）。
     * 副作用：写 QSC.app.plan、重调 QSC.panel.render()、往控制台打一份计划摘要。
     * @returns {object|null} 计划对象；课程或成绩还没读到时返回 null，面板保持现状
     */
    makePlan() {
        if (!QSC.app.course || !QSC.app.score) return null;
        const plan = QSC.planner.build(QSC.app.course, QSC.app.score);
        QSC.app.plan = plan;
        QSC.panel.render(QSC.app.course, QSC.app.score, plan);
        try {
            if (QSC.app.debugOn()) console.log('[chalk] 执行计划\n' + QSC.planner.describe(plan).join('\n'));
        } catch (e) {
            /* 控制台不可用不影响面板 */
        }
        return plan;
    },

    /**
     * 重读当前课程并渲染。面板上的「刷新」、「返回本课」、以及换课都收敛到这里，
     * loading 锁保证同一时刻只有一份在读。
     * 副作用：等 DOM（最多 12s）→ 读课程 → 发一次成绩请求 → 整块重渲染 → 首次调用时起 watch。
     * @returns {Promise<void>} 不抛错：所有失败都落到 panel.renderError() 上
     */
    async reload() {
        if (QSC.app.loading) return;
        QSC.app.loading = true;
        try {
            await QSC.app.waitFor(() => QSC.app.domReady(), 12000);

            const course = await QSC.app.readCourse();
            if (!course.ok) {
                QSC.panel.renderError(null, null, `不在课程详情页（${course.reason}）`);
                return;
            }

            const score = await QSC.app.readScore(course);
            QSC.app.lastKey = `${course.ids.courseId}:${course.ids.teachplanCourseId}`;
            QSC.app.course = course;
            QSC.app.score = score;
            QSC.app.plan = null;
            QSC.panel.render(course, score, null);
            QSC.app.watch();
        } catch (e) {
            QSC.panel.renderError(null, null, '读取异常：' + e.message);
        } finally {
            QSC.app.loading = false;
        }
    },

    /**
     * 盯住课程名节点：同一页内换课时（平台重绘 / 换 URL 参数）重读一遍。
     * 只有 key（courseId:teachplanCourseId）真变了才 reload —— 平台为了刷新时间戳
     * 会反复写同一个课程名，不比对 key 就会连环重读。
     * 副作用：在 .course-name 上挂一个 MutationObserver（句柄存 QSC.app._observer，
     *         重复调用不会挂第二个；回调 400ms 防抖）。
     * @returns {void} 找不到锚点或已经挂过时什么都不做
     */
    watch() {
        if (QSC.app._observer) return;
        const anchor = document.querySelector('.course-name');
        if (!anchor) return;
        let timer = null;
        const obs = new MutationObserver(() => {
            clearTimeout(timer);
            timer = setTimeout(() => {
                const cur = QSC.course.read();
                if (!cur.ok || !cur.info.status) return;
                const key = `${cur.ids.courseId}:${cur.ids.teachplanCourseId}`;
                if (key !== QSC.app.lastKey) QSC.app.reload();
            }, 400);
        });
        obs.observe(anchor, { childList: true, characterData: true, subtree: true });
        QSC.app._observer = obs;
    },

    // ============ 四、「开始学习」（本课面板那颗大按钮） ============

    /**
     * 本课面板的「开始学习」/「停止」：先判定，判定通过才交给执行器真跑。
     *   - 执行器正在跑（QSC.store.running(cid) 有值）→ 先 stop，再重算计划让按钮文案复位；
     *   - 课程或成绩还没读到 → HUD 提示「稍后再试」，不静默失败；
     *   - 课件 / 网络资料 / 作业三类都已满分 → HUD 直接说「都已满分」，不白跑一轮；
     *   - 其余 → QSC.driver.start()，起不来就把原因写 HUD。
     * 副作用：可能调 QSC.driver.stop() / QSC.driver.start()、挂 HUD、重渲染面板。
     * @returns {Promise<void>}
     */
    async startStudy() {
        const cid = QSC.app.course && QSC.app.course.ids ? QSC.app.course.ids.courseId : null;
        if (QSC.store.running(cid)) {
            QSC.driver.stop();
            QSC.app.makePlan();
            return;
        }
        const plan = QSC.app.makePlan();
        if (!plan) {
            QSC.hud.mount();
            QSC.hud.msg('课程或成绩还没读到，稍后再试', true);
            return;
        }
        const courseware = plan.steps.find((s) => s.kind === 'courseware');
        const ebook = plan.steps.find((s) => s.kind === 'ebook');
        const quiz = plan.steps.find((s) => s.kind === 'quiz');
        if (!courseware && !ebook && !quiz) {
            QSC.hud.mount();
            QSC.hud.done('课件学习、网络资料与课程作业都已满分');
            return;
        }
        const res = QSC.driver.start();
        if (!res.ok) {
            QSC.hud.mount();
            QSC.hud.msg(res.message || '执行器启动失败', true);
        }
    },

    // ============ 五、成绩总览（整个教学计划的平时分） ============

    /**
     * 读一次本教学计划下全部课程（所有学期）的平时分，交给面板出图。只有点按钮才会走到这里。
     * 三道闸，都是为了别把账号送进 /FrozenAccount 静默页：
     *   1) ov.busy：正在读就直接返回，连点不会并发；
     *   2) QSC.list.load 的 60 秒缓存：不带 force 且缓存新鲜时直接用，不发请求；
     *   3) force 也至少隔 10 秒（_ovAt）：手抖连点「重新抓取」不会真的多抓一次。
     * 真正的请求预算在 QSC.list.spend()（10 分钟 5 次），用完只会拿回 { ok:false, reason:'budget' }。
     * 副作用：发课程列表请求、写 panel.ov.data、重渲染总览、控制台打一份、随后触发明细补读。
     * @param {boolean} [force] true = 面板上的「重新抓取 / scan」
     * @returns {Promise<void>} 不抛错，异常会写进 ov.data 再按失败态渲染
     */
    async loadOverview(force) {
        if (QSC.panel.ov.busy) return;
        // 手抖连点不再补发请求：60 秒缓存之外，强制刷新也至少隔 10 秒
        const now = Date.now();
        if (force && QSC.app._ovAt && now - QSC.app._ovAt < 10000 && QSC.panel.ov.data && QSC.panel.ov.data.ok) {
            QSC.panel.view = 'overview';
            QSC.panel.renderOverview();
            return;
        }
        QSC.app._ovAt = now;
        QSC.panel.ov.busy = true;
        QSC.panel.view = 'overview';
        QSC.panel.renderOverviewLoading();
        try {
            const data = await QSC.list.load({ bar: QSC.list.readTermBar() }, force);
            QSC.panel.ov.data = data;
            QSC.panel.renderOverview();
            try {
                if (QSC.app.debugOn()) console.log('[chalk] 成绩总览\n' + QSC.panel.ovText());
            } catch (e) {
                /* 控制台不可用不影响面板 */
            }
            QSC.app.loadOverviewItems();
        } catch (e) {
            QSC.panel.ov.data = { ok: false, reason: 'exception', message: '读取异常：' + e.message };
            QSC.panel.renderOverview();
        } finally {
            QSC.panel.ov.busy = false;
        }
    },

    /**
     * 给「有缺口」的课补读平时分明细 —— 分段进度条要靠它才知道真实计分项。
     * 挑谁读（push 的筛选）：有 courseId、不是「不设平时分」、还有可补的分，
     * 且明细既没挂在行上、也没有命中 QSC.list 的 6 小时缓存；同一门课只挑一次。
     * 范围只限当前学期全部 + 顺位候选前 6 门，不做全量轰炸。
     * 现象 → 对策：每读一门都是一次请求，而预算是 10 分钟 5 次 →
     * 循环里逐门看 budgetLeft()，见底就收手；某门读失败也立刻停，不拿剩下的预算试错。
     * 副作用：发成绩明细请求（经 QSC.list.detail，成功会写缓存）、把 items 挂回行、重渲染总览。
     * @returns {Promise<void>}
     */
    async loadOverviewItems() {
        const d = QSC.panel.ov.data;
        if (!d || !d.ok) return;
        const need = [];
        const seen = {};
        const push = (r) => {
            if (!r || !r.courseId || r.noUsual || seen[r.courseId]) return;
            if (!(r.recoverable > 0) || r.items || QSC.list.itemsOf(r)) return;
            seen[r.courseId] = 1;
            need.push(r);
        };
        (d.current ? d.current.courses : []).forEach(push);
        (d.candidates || []).slice(0, 6).forEach(push);
        if (!need.length) return;

        let changed = 0;
        for (const r of need) {
            // 预算见底就停，宁可这轮少画几段明细，也别把账号送进静默页
            if (QSC.list.budgetLeft() <= 0) break;
            const res = await QSC.list.detail(r);
            if (res.ok) {
                r.items = res.items;
                changed++;
            } else {
                // 读到失败（预算 / 接口 / 没明细）就收手，剩下的下轮再说
                break;
            }
        }
        if (changed) QSC.panel.renderOverview();
    },

    // ============ 六、总览 → 课程页：跳转与「自动开始」标记 ============

    /**
     * 总览里点「开始学习」要去的地址（课程详情页，tabType=home）。
     * classId 故意留空 —— 平台这个参数可以为空，课程靠 courseId + teachPlanId + periodId 定位。
     * @param {{courseId: string, teachPlanId?: string, periodId?: string}} row
     * @returns {string} 绝对 URL，域名统一取 QSC.env.DEGREE_HOST
     */
    courseUrl(row) {
        const qs = [
            'classId=',
            `courseId=${encodeURIComponent(row.courseId)}`,
            row.teachPlanId ? `teachPlanId=${encodeURIComponent(row.teachPlanId)}` : '',
            row.periodId ? `periodId=${encodeURIComponent(row.periodId)}` : '',
            'tabType=home',
        ]
            .filter(Boolean)
            .join('&');
        return `https://${QSC.env.DEGREE_HOST}/${QSC.env.school()}/Student/Course/CourseStudy?${qs}`;
    },

    /**
     * 记一个「到了那门课就自动开始」的标记。
     * 现象 → 对策：跳课程页是一次整页导航，脚本上下文全丢，只能用 localStorage 传话。
     * 副作用：往 localStorage 写 { courseId, at }。
     * @param {string|number} courseId
     * @returns {boolean} 写成功与否（隐私模式下会失败，不抛）
     */
    setAutostart(courseId) {
        try {
            localStorage.setItem(QSC.app.AUTOSTART_KEY, JSON.stringify({ courseId: String(courseId), at: Date.now() }));
            return true;
        } catch (e) {
            return false;
        }
    },

    /**
     * 取用标记：课程对得上、且没过期（3 分钟）才返回 true。
     * 读出来第一件事就是删掉 —— 所以一个标记只点一次火，刷新页面也不会重复触发。
     * 副作用：读写并删除 localStorage 里的 AUTOSTART_KEY。
     * @param {string|number} courseId 当前页面的课程 id
     * @returns {boolean}
     */
    takeAutostart(courseId) {
        let flag = null;
        try {
            flag = JSON.parse(localStorage.getItem(QSC.app.AUTOSTART_KEY) || 'null');
        } catch (e) {
            flag = null;
        }
        if (!flag || !flag.courseId) return false;
        try {
            localStorage.removeItem(QSC.app.AUTOSTART_KEY);
        } catch (e) {
            /* 忽略 */
        }
        if (String(flag.courseId) !== String(courseId)) return false;
        if (Date.now() - (flag.at || 0) > 180000) return false;
        return true;
    },

    /**
     * 总览里点某门课的「开始学习」：拼地址跳过去；在修的课顺便留一个自动开始标记。
     * row.auto 来自按钮上的 data-auto，只有「在修」才是 true（见 panel.ovRow）——
     * 未开课 / 已通过的课只跳过去看一眼，不会白跑一轮自动播放。
     * 副作用：可能写 localStorage，然后整页跳转（location.href）。
     * @param {{courseId: string, teachPlanId?: string, periodId?: string, auto?: boolean}} row
     * @returns {boolean} 没有 courseId 时返回 false，不跳
     */
    startCourse(row) {
        if (!row || !row.courseId) return false;
        if (row.auto) QSC.app.setAutostart(row.courseId);
        location.href = QSC.app.courseUrl(row);
        return true;
    },

    /**
     * 课程页数据就绪后调用：这次若是从总览点「开始学习」过来的，就把执行器点着。
     * 延 700ms 是留给面板首帧和执行器初始化；takeAutostart 已经保证只点一次。
     * 副作用：可能 setTimeout 里调 QSC.app.startStudy()（进而启动执行器、发请求）。
     * @returns {boolean} 这次是否点了火
     */
    maybeAutostart() {
        const cid = QSC.app.course && QSC.app.course.ids ? String(QSC.app.course.ids.courseId) : null;
        if (!cid) return false;
        if (!QSC.app.takeAutostart(cid)) return false;
        setTimeout(() => QSC.app.startStudy(), 700);
        return true;
    },

    /**
     * 从课程详情切到总览：已有可用缓存就直接重画，不再发请求。
     * 副作用：改 panel.view；没缓存时转给 loadOverview（会发请求，受预算与节流约束）。
     * @returns {void}
     */
    showOverview() {
        if (QSC.panel.ov.data && QSC.panel.ov.data.ok) {
            QSC.panel.view = 'overview';
            QSC.panel.renderOverview();
            return;
        }
        QSC.app.loadOverview(false);
    },

    // ============ 七、页面分派（脚本入口） ============

    /**
     * 入口：按页型分派，一个页面只走一个分支，其余分支直接返回。
     *   静默页  → 只挂倒计时提示卡，别的一概不做（连读都不读）；
     *   列表页  → 挂面板 + 总览空态，等用户点「抓取全部课程成绩」才发请求；
     *   播放页  → QSC.driver.bootShow()，不挂面板（推进一格就走）；
     *   答题页  → QSC.driver.bootQuiz()，不挂面板；
     *   课程页  → 先挂本课面板再读数据；tabType=materials 时先起驻留式资料执行器再读
     *            （记录期间不能跳页，所以不能等 reload 跑完才进去）。
     * 副作用：挂 DOM、读接口、可能启动执行器或跳页。
     * @returns {Promise<void>}
     */
    async start() {
        // 账号被平台静默：这一页什么都做不了，只把倒计时摆在脸上
        if (QSC.env.isFrozenPage()) {
            const left = QSC.env.frozenLeft();
            QSC.panel.mountNotice('账号被平台静默中', [
                left ? `还需 ${Math.ceil(left / 60)} 分钟才能进入学习界面` : '平台暂时不允许进入学习界面',
                '静默期间读不到课程、也记不上学习时长；等倒计时走完再继续。',
            ]);
            return;
        }
        // 课程列表页：面板给一个「抓取全部课程成绩」的入口
        if (QSC.env.isCourseListPage()) {
            QSC.panel.mount();
            QSC.panel.view = 'overview';
            QSC.panel.renderOverviewIdle();
            return;
        }
        // 播放页：执行器推进一格，没有面板
        if (QSC.env.isCourseShowPage()) {
            QSC.driver.bootShow();
            return;
        }
        // 答题页：读答案 → 逐题作答 → 交卷，同样没有面板
        if (QSC.env.isQuizPage()) {
            QSC.driver.bootQuiz();
            return;
        }
        // 其余页型（首页 / 个人空间 / 别的模块）什么都不做，直接退出
        if (!QSC.env.isCourseStudyPage()) return;
        // 课程页永远先显示这门课自己的面板（总览只从页脚按钮进）
        QSC.panel.view = 'course';
        QSC.panel.mount();

        const q = QSC.env.query(location.search);
        // 资料页是驻留式执行器（记录期间不能跳页），所以不能等 reload 跑完再进去
        if (q.tabType === 'materials') {
            QSC.driver.bootMaterials();
            QSC.app.reload();
            return;
        }

        await QSC.app.reload();
        QSC.driver.bootStudy();
        QSC.app.maybeAutostart();
    },
};

QSC.app.start();
