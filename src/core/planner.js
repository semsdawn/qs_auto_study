/**
 * 学习计划生成器（纯函数，无副作用、不发请求、不碰 DOM）。
 *
 * 输入：课程上下文 + 当前成绩
 * 输出：这一步该做什么的有序列表，以及课件学习期间「登录分补给」的插入规则。
 *
 * 本模块只做判定：真正动手的是 `QSC.driver`（按 steps[].kind 分派到
 * courseware / ebook / quiz 三条流程）。所以这里的输出结构就是两者的契约，
 * 改字段名要同时改 driver 和面板。
 */
var QSC = (window.QSC = window.QSC || {});

QSC.planner = {
    // ===== 一、节奏参数与执行顺序 =====

    /**
     * 节奏参数。
     *
     * 登录补给的规则（按需求原话）：
     *   每次「切到下一个视频」之前检查一次累计观看时长；
     *   满阈值就打卡一次，然后把计时器清零；
     *   没满就什么都不做，继续累计。
     *
     * 所以阈值只有一个，不是 15/30/45 的阶梯——台阶式会让长视频一次性连打好几次卡。
     */
    POLICY: {
        LOGIN_BRIDGE_THRESHOLD_MIN: 15, // 累计观看满这么多分钟才打卡
        LOGIN_BRIDGE_JITTER_MIN: 2, // 阈值随机后移 0~N 分钟，避开「每次都是 15:00」的固定节奏
        LOGIN_BRIDGE_MAX: null, // null = 上限由登录缺口决定

        /**
         * 平台写在成绩页上的得分规则（2026-11 实测原文）：
         *   登录得分：1.0 分 / 次，共 15 分
         *   课件学习：连续学习 1.0 分钟可得 0.1 分，共 35 分
         *   课程作业：完成作业数 / 总数 × 25 分，共 25 分
         *   网络资料学习：连续学习 5.0 分钟可得 2.0 分，共 25 分
         *
         * 单位是「分 / 分钟」。这是「还要多久」唯一有据可依的换算：
         * 课件学习差 13.3 分 = 还要 133 分钟学习时长，2 倍速时现实时间减半。
         */
        RATE: {
            login: 1,
            study: 0.1,
            ebook: 2 / 5,
        },
    },

    /** 本轮负责推进的计分项，顺序即优先级 */
    ORDER: [
        { key: 'study', kind: 'courseware', label: '课件学习', action: '播放课件' },
        { key: 'ebook', kind: 'ebook', label: '网络资料学习', action: '打开网络资料' },
        { key: 'quiz', kind: 'quiz', label: '课程作业', action: '提交作业' },
    ],

    /** 本轮暂不处理的项，只做记录，避免让人以为漏了 */
    DEFERRED: ['sign', 'material', 'forum', 'schedule'],

    // ===== 二、单个计分项的判定 =====

    /**
     * 取某一计分项的状态。
     * 成绩片段里没有这一项（present:false）或这项满分为 0，都算「这门课不考它」，
     * 按 done 处理，免得计划里排出一个永远补不满的步骤。
     *
     * @returns {{key:string, present:boolean, trackable:boolean, full:number|null, score:number|null, gap:number, done:boolean}}
     */
    metric(score, key) {
        const items = (score && score.ok && score.items) || [];
        const hit = items.find((it) => it.key === key);
        if (!hit) {
            return { key, present: false, trackable: false, name: key, full: null, score: null, gap: 0, done: true };
        }
        // 满分为 0 或 null 都意味着「这项在这门课里拿不到分」，不参与计划
        const trackable = typeof hit.full === 'number' && hit.full > 0;
        const have = typeof hit.score === 'number' ? hit.score : 0;
        const gap = trackable ? Math.max(0, Math.round((hit.full - have) * 10) / 10) : 0;
        return {
            key,
            present: true,
            trackable,
            name: hit.name,
            full: hit.full,
            score: hit.score,
            gap,
            done: trackable ? gap <= 0 : true,
        };
    },

    // ===== 三、生成计划 =====

    /**
     * 生成计划。
     * 只有「摊得上有分、且没满分」的项才进 steps；登录分不单独成步，
     * 它是靠课件学习期间顺带打卡补的，规则写在 loginBridge 里交给 driver 执行。
     *
     * @param {object} course  QSC.course.read() 的结果
     * @param {object} score   QSC.score.load() 的结果
     */
    build(course, score) {
        if (!course || !course.ok) {
            return { ok: false, reason: 'no-course', steps: [] };
        }
        if (!score || !score.ok) {
            return { ok: false, reason: 'no-score', steps: [] };
        }

        const metrics = {};
        ['login', 'study', 'ebook', 'quiz'].forEach((k) => (metrics[k] = QSC.planner.metric(score, k)));

        // 按 ORDER 收集未满分的步骤
        const steps = [];
        QSC.planner.ORDER.forEach((def) => {
            const m = metrics[def.key];
            if (!m || !m.trackable || m.done) return;
            steps.push({
                key: def.key,
                kind: def.kind,
                label: def.label,
                action: def.action,
                metric: def.key,
                gap: m.gap,
                have: m.score,
                full: m.full,
                reason: `${m.score}/${m.full}，还差 ${m.gap} 分`,
            });
        });

        const login = metrics.login;
        const hasCourseware = steps.some((s) => s.kind === 'courseware');
        const threshold = QSC.planner.POLICY.LOGIN_BRIDGE_THRESHOLD_MIN;
        const jitter = QSC.planner.POLICY.LOGIN_BRIDGE_JITTER_MIN;

        const loginBridge = {
            enabled: !!(login && login.trackable && login.gap > 0 && hasCourseware),
            // 检查点：每次切到下一个视频之前，查一次累计观看时长
            checkpoint: 'before-video-switch',
            thresholdMinutes: threshold,
            jitterMinutes: jitter,
            thresholdRange: [threshold, threshold + jitter],
            // 打卡成功即刻清零计时器，避免长视频把余额带进下一次检查
            resetOnTrigger: true,
            missing: login && login.trackable ? login.gap : 0,
            maxTriggers: 0,
            usedTriggers: 0,
            note: '',
        };

        if (loginBridge.enabled) {
            const cap =
                QSC.planner.POLICY.LOGIN_BRIDGE_MAX == null
                    ? loginBridge.missing
                    : Math.min(loginBridge.missing, QSC.planner.POLICY.LOGIN_BRIDGE_MAX);
            loginBridge.maxTriggers = cap;
            const range = jitter > 0 ? `${threshold}~${threshold + jitter}` : `${threshold}`;
            loginBridge.note =
                `每次切到下一个视频前检查一次：累计观看满 ${range} 分钟就打卡，打卡后计时清零；` +
                `登录分还差 ${cap} 次，补满即止`;
        } else if (login && login.trackable && login.gap <= 0) {
            loginBridge.note = '登录得分已满分，课件学习期间不打卡';
        } else if (!hasCourseware) {
            loginBridge.note = '本轮不跑课件学习，没有检查点';
        }

        const deferred = QSC.planner.DEFERRED.map((k) => metrics[k] || QSC.planner.metric(score, k)).filter(
            (m) => m && m.trackable && !m.done
        );

        return {
            ok: true,
            status: steps.length ? 'pending' : 'done',
            courseKey: `${course.ids.courseId}:${course.ids.teachplanCourseId}`,
            courseName: course.info ? course.info.name : null,
            createdAt: new Date().toISOString(),
            metrics,
            steps,
            loginBridge,
            deferred: deferred.map((m) => ({
                key: m.key,
                name: m.name,
                gap: m.gap,
                reason: `${m.name} ${m.score}/${m.full}，本轮不处理`,
            })),
        };
    },

    /**
     * 把计划翻成人话，用来打日志 / 渲染（面板的「执行计划」和 console 都吃这个）。
     * @returns {string[]} 一行一条，已经是给人看的中文
     */
    describe(plan) {
        if (!plan || !plan.ok) return ['计划不可用：' + (plan ? plan.reason : 'unknown')];
        if (!plan.steps.length) return ['所有纳入计划的计分项都已满分，本轮无任务'];

        const lines = [];
        let i = 0;
        plan.steps.forEach((s) => {
            i += 1;
            lines.push(`${i}. ${s.label} 未满分（${s.have}/${s.full}）→ ${s.action}`);
            if (s.kind === 'courseware' && plan.loginBridge.enabled) {
                lines.push(`   └ ${plan.loginBridge.note}`);
            }
        });
        if (plan.deferred.length) {
            lines.push(`（不处理：${plan.deferred.map((d) => d.name).join('、')}）`);
        }
        return lines;
    },
};
