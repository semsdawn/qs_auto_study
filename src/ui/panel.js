/**
 * QSC.panel —— 学习面板的 DOM 层（Shadow DOM，宿主页面里不留可被检测的标记）
 *
 * 【负责什么】
 *   1) 建宿主 + Shadow（mount / mountNotice），维护 expanded / collapsed / closed 三态；
 *   2) 本课视图 'course'：课程名与状态、可点击复制的各类 ID、成绩构成明细、执行计划；
 *   3) 总览视图 'overview'：本教学计划下全部课程按学期分组的平时分统计与「开始学习」入口；
 *   4) 交互只走 shadow 上的一个 click 委托（onClick），按 data-act / data-copy 分发。
 *
 * 【被谁调用】
 *   - QSC.app（src/main.js）：mount / render / renderError / renderOverviewLoading /
 *     renderOverviewIdle / renderOverview / mountNotice / ovText，并直接读写
 *     QSC.panel.view 与 QSC.panel.ov.data；
 *   - .ego/fixture-watch.html 直接调 mount / mountNotice / render / renderOverview，
 *     并断言结构与文案（平时 / 开始学习 / data-auto / data-st / ov-toggle / .crs / .seg），
 *     这些函数名与节点属于对外契约，只能加注释，不能改名改结构。
 *
 * 【数据从哪来】
 *   本模块不读页面、不发请求：课程对象来自 QSC.course.read()，成绩对象来自
 *   QSC.score.load()，计划来自 QSC.planner.build()，总览聚合来自 QSC.list.load()，
 *   全部由 QSC.app 传进来（或写到 ov.data 上再让这里读）。
 *
 * 【渲染到哪去】
 *   #csc-chalk-panel（正常面板）与 #csc-chalk-frozen（风控静默卡）两个宿主，
 *   样式统一用 QSC.css（src/ui/styles.js）。
 */
var QSC = (window.QSC = window.QSC || {});

QSC.panel = {
    // ============ 一、字段字典 ============
    /** 面板宿主 id；同时当「挂过就不再挂」的判定依据 */
    HOST_ID: 'csc-chalk-panel',
    /** localStorage 里存三态的位置，值域只有 'expanded' | 'collapsed' | 'closed' */
    STATE_KEY: 'qsc-chalk-state',
    /** 当前三态；唯一写入口是 setState()，别处只读 */
    state: 'expanded',
    /** 挂载后缓存的 DOM 引用 { host, shadow, board, ball, tab }，未挂载时是空对象 */
    refs: {},
    /** 当前视图：'course' 单课详情 | 'overview' 全部课程成绩总览（render 会强制回 'course'） */
    view: 'course',
    /**
     * 总览的数据与状态：
     *   data          QSC.list.load() 的返回；未读为 null，失败是 { ok:false, reason, message }
     *   busy          正在读，兼防重入（连点不补发请求）
     *   open          学期折叠表 { [term]: true } 展开，缺省收起
     *   curCollapsed  当前学期整段是否收起；收起后顺位候选由 3 条放宽到 6 条
     */
    ov: { data: null, busy: false, open: {}, curCollapsed: false },

    // ============ 二、工具函数（转义 / 数字展示） ============

    /** 所有插进 innerHTML 的文本都必须过这里：& < > " ' 五个字符走实体 */
    esc(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;',
        })[c]);
    },

    /** 数字展示：null / NaN → fallback（默认 —），其余转字符串 */
    fmt(value, fallback) {
        return value == null || (typeof value === 'number' && isNaN(value))
            ? fallback || '—'
            : String(value);
    },

    // ============ 三、挂载（面板主体 / 风控静默卡） ============

    /**
     * 建宿主 + Shadow（里面依次是 <style>QSC.css、board 黑板、ball 折叠球、tab 关闭后的入口），
     * 恢复上次三态，挂上唯一的事件委托，然后画骨架。
     * 幂等：宿主已在就直接返回 false，不重复插 DOM。
     * @returns {boolean} 这次是否真的挂上了
     */

    mount() {
        if (document.getElementById(QSC.panel.HOST_ID)) return false;

        const host = document.createElement('div');
        host.id = QSC.panel.HOST_ID;
        const shadow = host.attachShadow({ mode: 'open' });

        const style = document.createElement('style');
        style.textContent = QSC.css;
        shadow.appendChild(style);

        // 黑板本体
        const board = document.createElement('div');
        board.className = 'board';
        board.setAttribute('data-state', 'expanded');

        // 折叠球
        const ball = document.createElement('div');
        ball.className = 'ball';
        ball.setAttribute('data-act', 'expand');
        ball.setAttribute('title', '展开学习面板');

        // 关闭后的入口
        const tab = document.createElement('div');
        tab.className = 'tab';
        tab.setAttribute('data-act', 'expand');
        tab.setAttribute('title', '打开学习面板');

        shadow.append(board, ball, tab);
        document.documentElement.appendChild(host);

        QSC.panel.refs = { host, shadow, board, ball, tab };

        // 恢复上次状态
        let saved = null;
        try {
            saved = localStorage.getItem(QSC.panel.STATE_KEY);
        } catch (e) {
            /* 隐私模式忽略 */
        }
        QSC.panel.setState(saved || 'expanded', true);

        // 唯一的事件委托
        shadow.addEventListener('click', QSC.panel.onClick);

        QSC.panel.renderSkeleton();
        return true;
    },

    /**
     * 账号被平台静默（/FrozenAccount）时贴在左下角的一张小卡片：这页没有课程、没有成绩，
     * 只有倒计时，所以不走 board，单独一个 #csc-chalk-frozen 宿主。
     * @param {string} title 标题，如「账号被平台静默中」
     * @param {string[]} lines 正文行，逐行转义后渲染
     * @returns {boolean} 已存在则 false（不叠第二张）
     */
    mountNotice(title, lines) {
        if (document.getElementById('csc-chalk-frozen')) return false;
        const host = document.createElement('div');
        host.id = 'csc-chalk-frozen';
        host.style.cssText = 'position:fixed;left:26px;bottom:26px;z-index:2147483647;';
        const shadow = host.attachShadow({ mode: 'open' });
        const style = document.createElement('style');
        style.textContent = QSC.css;
        shadow.appendChild(style);

        const box = document.createElement('div');
        box.className = 'notice';
        box.innerHTML = `<i>!</i><div class="notice-body">
                <b>${QSC.panel.esc(title)}</b>
                ${(lines || []).map((l) => `<span>${QSC.panel.esc(l)}</span>`).join('')}
            </div>`;
        shadow.appendChild(box);
        document.documentElement.appendChild(host);
        return true;
    },

    // ============ 四、点击事件分发（shadow 上唯一的委托） ============

    /**
     * 面板里所有点击都在这里落地，两类目标：
     *   [data-copy]  ID 行，点一下复制（必须先判，这些行上没有 data-act）
     *   [data-act]   按钮，按动作名分发
     * 每个分支都 stopPropagation——面板浮在宿主页面上，别让点击穿到下面的课程链接。
     */
    onClick(event) {
        const target = event.target;
        if (!target || typeof target.closest !== 'function') return;

        // ID 复制优先：id-row 上没有 data-act，不能再被按钮分支挡掉
        const copyEl = target.closest('[data-copy]');
        if (copyEl) {
            event.stopPropagation();
            const text = copyEl.getAttribute('data-copy');
            const em = copyEl.querySelector('em');
            if (!em) return;
            const prev = em.textContent;
            QSC.panel.copy(text).then((ok) => {
                if (ok) copyEl.setAttribute('data-copied', '1');
                em.textContent = ok ? '已复制' : '复制失败';
                // 1.1 秒后还原文案，避免一直停在「已复制」
                setTimeout(() => {
                    copyEl.removeAttribute('data-copied');
                    em.textContent = prev;
                }, 1100);
            });
            return;
        }

        const actEl = target.closest('[data-act]');
        if (!actEl) return;
        const act = actEl.getAttribute('data-act');

        // 折叠成一个小球（只留 ball）
        if (act === 'collapse') {
            QSC.panel.setState('collapsed');
            event.stopPropagation();
            return;
        }
        // 从折叠球 / 关闭后的 tab 展开回黑板
        if (act === 'expand') {
            QSC.panel.setState('expanded');
            event.stopPropagation();
            return;
        }
        // 关掉面板（留一条 tab 边条，点它还能回来）
        if (act === 'close') {
            QSC.panel.setState('closed');
            event.stopPropagation();
            return;
        }
        // 本课视图的「刷新」：重读课程与成绩
        if (act === 'refresh') {
            event.stopPropagation();
            if (QSC.app && QSC.app.reload) QSC.app.reload();
            return;
        }
        // 总览的「重新抓取」：强制读一遍全部学期（仍受 10 秒节流 + 请求预算）
        if (act === 'scan') {
            event.stopPropagation();
            if (QSC.app && QSC.app.loadOverview) QSC.app.loadOverview(true);
            return;
        }
        // 本课视图页脚「全部课程」：切到总览（有缓存就直接用）
        if (act === 'view-overview') {
            event.stopPropagation();
            if (QSC.app && QSC.app.showOverview) QSC.app.showOverview();
            else QSC.panel.renderOverview();
            return;
        }
        // 总览页脚「返回本课」：切回单课视图并重读
        if (act === 'view-course') {
            event.stopPropagation();
            QSC.panel.view = 'course';
            if (QSC.app && QSC.app.reload) QSC.app.reload();
            return;
        }
        // 「全部学期」里的一个学期标题：按 term 号翻转展开态后重画总览
        if (act === 'term') {
            event.stopPropagation();
            const term = actEl.getAttribute('data-term');
            QSC.panel.ov.open[term] = !QSC.panel.ov.open[term];
            QSC.panel.renderOverview();
            return;
        }
        // 「当前学期」整段标题：收起 / 展开（收起后顺位候选放宽到 6 条）
        if (act === 'cur') {
            event.stopPropagation();
            QSC.panel.ov.curCollapsed = !QSC.panel.ov.curCollapsed;
            QSC.panel.renderOverview();
            return;
        }
        // 某门课的「开始学习」：data-auto=1 表示到了那门课要顺手把执行器点着
        if (act === 'learn') {
            event.stopPropagation();
            const row = {
                courseId: actEl.getAttribute('data-cid'),
                teachPlanId: actEl.getAttribute('data-tpid'),
                periodId: actEl.getAttribute('data-pid'),
                auto: actEl.getAttribute('data-auto') === '1',
            };
            if (QSC.app && QSC.app.startCourse) QSC.app.startCourse(row);
            return;
        }
        // 本课视图底部那颗大按钮：开始 / 停止执行器
        if (act === 'start') {
            event.stopPropagation();
            if (QSC.app && QSC.app.startStudy) QSC.app.startStudy();
            return;
        }
    },

    // ============ 五、剪贴板 ============

    /**
     * 复制文本：先走 Clipboard API，非安全上下文或被拒绝时退回 textarea + execCommand。
     * @param {string} text
     * @returns {Promise<boolean>} 是否复制成功（onClick 用它决定显示「已复制」还是「复制失败」）
     */
    async copy(text) {
        try {
            await navigator.clipboard.writeText(text);
            return true;
        } catch (e) {
            try {
                const ta = document.createElement('textarea');
                ta.value = text;
                ta.style.cssText = 'position:fixed;opacity:0;';
                document.body.appendChild(ta);
                ta.select();
                const ok = document.execCommand('copy');
                ta.remove();
                return ok;
            } catch (e2) {
                return false;
            }
        }
    },

    // ============ 六、三态切换、骨架与折叠球 ============

    /**
     * 切三态并同步到 board / ball / tab 的 data-state（样式全靠这个属性）。
     * 非法值一律当 'expanded'。
     * @param {'expanded'|'collapsed'|'closed'} next
     * @param {boolean} [silent] 为 true 只改内存不写 localStorage（首次恢复状态时用）
     */
    setState(next, silent) {
        if (!['expanded', 'collapsed', 'closed'].includes(next)) next = 'expanded';
        QSC.panel.state = next;
        const { board, ball, tab } = QSC.panel.refs;
        if (board) board.setAttribute('data-state', next);
        if (ball) ball.setAttribute('data-state', next === 'collapsed' ? 'collapsed' : next);
        if (tab) tab.setAttribute('data-state', next);
        if (!silent) {
            try {
                localStorage.setItem(QSC.panel.STATE_KEY, next);
            } catch (e) {
                /* 忽略 */
            }
        }
    },

    /** 首次渲染：先把骨架（头部 + 三类动作按钮 + 一行占位）放上去，数据到齐再整块覆盖 */
    renderSkeleton() {
        const board = QSC.panel.refs.board;
        if (!board) return;
        board.innerHTML = `
            <div class="hd">
                <div class="titles">
                    <h1 class="course">读取中…</h1>
                    <div class="meta"><span class="sep">正在解析课程页</span></div>
                </div>
                <div class="acts">
                    <button data-act="refresh" title="重新读取">&#x21bb;</button>
                    <button data-act="collapse" title="折叠">&#x2013;</button>
                    <button data-act="close" title="关闭">&#x00d7;</button>
                </div>
            </div>
            <div class="fail">正在读取课程信息…</div>
        `;
        QSC.panel.syncBall('…', '读取中');
    },

    /**
     * 折叠球上那个数字 + 一行小标签：本课视图是总分，总览视图是平时均分/满分。
     * @param {string|number|null} total 数字，null 显示 …
     * @param {string} label 下面那行小字（总分 / 无数据 / 平时均 / 满分 …）
     */
    syncBall(total, label) {
        const ball = QSC.panel.refs.ball;
        if (!ball) return;
        ball.innerHTML = `<div><b>${QSC.panel.esc(total == null ? '…' : total)}</b><u>${QSC.panel.esc(label || '总分')}</u></div>`;
    },

    // ============ 七、本课视图：错误态 / 执行计划 / 主渲染 ============

    /**
     * 失败态：头部尽量留着已读到的课程名，正文写原因；按钮仍是刷新 / 折叠 / 关闭。
     * @param {object|null} course QSC.course.read() 的结果，可能为 null
     * @param {object|null} score QSC.score.load() 的结果，用 score.message 补一行细节
     * @param {string} errText 主原因（如「不在课程详情页（no-anchor）」）
     */
    renderError(course, score, errText) {
        const board = QSC.panel.refs.board;
        if (!board) return;
        const title = course && course.info && course.info.name ? course.info.name : '课程页读取失败';
        board.innerHTML = `
            <div class="hd">
                <div class="titles">
                    <h1 class="course">${QSC.panel.esc(title)}</h1>
                    <div class="meta"><span class="sep">${QSC.panel.esc(errText || '数据不可用')}</span></div>
                </div>
                <div class="acts">
                    <button data-act="refresh" title="重新读取">&#x21bb;</button>
                    <button data-act="collapse" title="折叠">&#x2013;</button>
                    <button data-act="close" title="关闭">&#x00d7;</button>
                </div>
            </div>
            <div class="fail">${QSC.panel.esc(errText || '数据不可用')}
                <small>${QSC.panel.esc(score && score.message ? score.message : '')}</small>
            </div>
        `;
        QSC.panel.syncBall('—', '无数据');
    },

    /**
     * 执行计划区块（判定结果，不执行动作）。输入 plan 来自 QSC.planner.build()：
     *   null / false        → 返回空串，整块不出现（数据还没齐，别画假计划）
     *   { ok:false, reason } → 「计划不可用：<reason>」
     *   { ok:true, steps:[] } → 「纳入计划的计分项都已满分，本轮无任务」
     *   正常 steps           → <ol>：序号 + label + reason；课件那一步若开了登录分桥接，
     *                          再补一行 plan-sub（差几分 / 门槛分钟 / 最多几次）；
     *                          右侧 plan-tag 按 QSC.store.running().phase 显示「进行中 / 待执行」
     * 底部 plan-foot 与 HUD 共用 QSC.hud.statusLine()，两处说法不会打架。
     * @param {object|null} plan
     * @returns {string} HTML 片段
     */
    renderPlan(plan) {
        if (!plan) return '';

        const head = '<div class="sec-title">执行计划</div>';

        if (!plan.ok) {
            return `<section class="sec plan">${head}<div class="plan-empty">计划不可用：${QSC.panel.esc(
                plan.reason || 'unknown'
            )}</div></section>`;
        }
        if (!plan.steps.length) {
            return `<section class="sec plan">${head}<div class="plan-empty">纳入计划的计分项都已满分，本轮无任务</div></section>`;
        }

        // 一次读取就够：相位判定和底部摘要用的是同一份 QSC.store.running()
        const runningNow = QSC.store.running();
        const rows = plan.steps
            .map((s, i) => {
                const sub =
                    s.kind === 'courseware' && plan.loginBridge.enabled
                        ? `<div class="plan-sub">登录分还差 ${plan.loginBridge.missing} · 每次切视频检查，满 ${plan.loginBridge.thresholdMinutes} 分钟打卡并清零，最多 ${plan.loginBridge.maxTriggers} 次</div>`
                        : '';
                return `<li>
                    <span class="plan-idx">${i + 1}</span>
                    <div class="plan-body">
                        <b>${QSC.panel.esc(s.label)}</b>
                        <small>${QSC.panel.esc(s.reason)}</small>
                        ${sub}
                    </div>
                    <span class="plan-tag" data-run="${runningNow && runningNow.phase === s.key ? '1' : '0'}">${
                        runningNow && runningNow.phase === s.key ? '进行中' : '待执行'
                    }</span>
                </li>`;
            })
            .join('');

        // 底部这行和 HUD 用同一份摘要：哪一段在跑、到第几个、还剩多久
        const foot = runningNow
            ? `执行器运行中 · ${QSC.hud.statusLine(runningNow) || '准备中'} · 已打卡 ${runningNow.punches || 0} 次`
            : '执行器就绪 · 点「开始学习」自动播放课件';

        return `<section class="sec plan">${head}<ol class="plan-list">${rows}</ol><div class="plan-foot">${QSC.panel.esc(
            foot
        )}</div></section>`;
    },

    /**
     * 本课视图主渲染：整块覆盖 board.innerHTML，并把 view 拉回 'course'
     * （从总览点「返回本课」时靠这一下复位）。
     * 自上而下：头部（课程名 / 状态 chip / 分类·时长·学分）→ 三个大数字（总分·平时·期末）
     * → IDs 可复制行 → 成绩构成（每项一条 mod）→ CTA 大按钮 → 执行计划 → 页脚。
     * 同时刷新折叠球上的总分。
     * @param {object} course QSC.course.read() 的结果，读 info 与 idList
     * @param {object|null} score QSC.score.load() 的结果，读 ok / total / usual / final / items
     * @param {object|null} plan 执行计划；传 null 就不画计划区块（makePlan 后会再调一次）
     */
    render(course, score, plan) {
        const board = QSC.panel.refs.board;
        if (!board) return;
        QSC.panel.view = 'course';

        const info = course.info || {};
        const ids = course.idList || [];

        const idHtml = ids
            .map(
                (id) => `<div class="id-row" data-copy="${QSC.panel.esc(id.value)}" title="点击复制 ${QSC.panel.esc(id.label)}">
                    <i>${QSC.panel.esc(id.label)}</i><em>${QSC.panel.esc(id.value)}</em>
                </div>`
            )
            .join('');

        // 满分为 0 的项在当前课程里拿不到分（签到未开通、讨论未纳入计分等），
        // 留在面板上只会占位，直接过滤掉
        const visibleItems = (score && score.ok ? score.items : []).filter((it) => it.full !== 0);

        const mods = visibleItems
            .map((it) => {
                const full = it.full;
                const val = it.score;
                const ratio = full > 0 && val != null ? Math.min(100, (val / full) * 100) : 0;
                const state = full > 0 && val >= full ? 'full' : val > 0 ? 'part' : 'zero';
                const scoreText = full == null ? QSC.panel.fmt(val, '0') : `${QSC.panel.fmt(val, '0')}<span style="opacity:.5">/${full}</span>`;
                return `<div class="mod" data-state="${state}">
                    <span class="mod-name">${QSC.panel.esc(it.name)}</span>
                    <span class="mod-bar"><i style="width:${ratio.toFixed(1)}%"></i></span>
                    <span class="mod-score">${scoreText}</span>
                </div>`;
            })
            .join('');

        // 三个大数字：只要成绩没读到（ok=false）就统一 null，模板里显示 —
        const total = score && score.ok ? score.total : null;
        const usual = score && score.ok ? score.usual : null;
        const final = score && score.ok ? score.final : null;
        const okScore = score && score.ok;
        // 计划为 null 时 renderPlan 返回空串，这一块直接不出现
        const planHtml = QSC.panel.renderPlan(plan);

        // 执行器在跑时，按钮变成停止；否则按计划状态给文案
        const running = QSC.store.running(course && course.ids ? course.ids.courseId : null);
        let startLabel = '开始学习';
        if (running) {
            startLabel =
                running.phase === 'ebook'
                    ? '停止网络资料学习'
                    : running.phase === 'quiz'
                      ? '停止作业任务'
                      : '停止自动学习';
        } else if (plan && plan.ok) {
            if (plan.status === 'done') startLabel = '已全部满分';
            else if (plan.steps.length && plan.steps[0].kind === 'ebook') startLabel = '开始补网络资料';
            else if (plan.steps.length && plan.steps[0].kind === 'quiz') startLabel = '开始补课程作业';
        }

        // 头部第二行：状态 chip（样式按 data-s 走）+ 分类 / 时长 / 学分，空值不占位
        const statusText = info.status || '未知状态';
        const metaBits = [info.category, info.duration, info.credit].filter(Boolean);

        // 一次 innerHTML 落地（不逐块插节点，少惊动宿主页面的 MutationObserver）
        board.innerHTML = `
            <div class="hd">
                <div class="titles">
                    <h1 class="course">${QSC.panel.esc(info.name || '未命名课程')}</h1>
                    <div class="meta">
                        <span class="chip" data-s="${QSC.panel.esc(statusText)}">${QSC.panel.esc(statusText)}</span>
                        ${metaBits
                            .map((b, i) => `${i ? '<span class="sep">·</span>' : ''}<span>${QSC.panel.esc(b)}</span>`)
                            .join('')}
                    </div>
                </div>
                <div class="acts">
                    <button data-act="refresh" title="重新读取">&#x21bb;</button>
                    <button data-act="collapse" title="折叠">&#x2013;</button>
                    <button data-act="close" title="关闭">&#x00d7;</button>
                </div>
            </div>

            <div class="scores">
                <div class="sc"><b ${total == null ? 'data-empty="1"' : ''}>${QSC.panel.fmt(total)}</b><span>总分</span></div>
                <div class="sc"><b ${usual == null ? 'data-empty="1"' : ''}>${QSC.panel.fmt(usual)}</b><span>平时</span></div>
                <div class="sc"><b ${final == null ? 'data-empty="1"' : ''}>${QSC.panel.fmt(final)}</b><span>期末</span></div>
            </div>

            <section class="sec">
                <div class="sec-title">IDs</div>
                <div class="ids">${idHtml}</div>
            </section>

            <section class="sec sec-grow">
                <div class="sec-title">成绩构成</div>
                <div class="mods">${mods || '<div class="mod"><span class="mod-name" style="color:var(--ink-faint)">暂无可计分项</span></div>'}</div>
            </section>

            <div class="cta">
                <button data-act="start">${startLabel}</button>
            </div>

            ${planHtml}

            <div class="ft">
                <span class="dot" data-err="${okScore ? '0' : '1'}"></span>
                <span>${okScore ? '已同步' : '成绩不可用'}</span>
                <span class="grow"></span>
                <button data-act="view-overview" title="读一遍全部学期的课程成绩">全部课程</button>
                <button data-act="refresh">刷新</button>
            </div>
        `;

        QSC.panel.syncBall(okScore ? QSC.panel.fmt(total, '—') : '—', '总分');
    },

    // ============ 八、总览：头部与文本工具 ============

    /**
     * 时间戳 / Date → 'HH:MM'（本地时区），非法值给空串。
     * @param {number|string|Date} value
     * @returns {string}
     */
    hhmm(value) {
        const t = value instanceof Date ? value : new Date(value);
        if (isNaN(t.getTime())) return '';
        const p = (n) => String(n).padStart(2, '0');
        return `${p(t.getHours())}:${p(t.getMinutes())}`;
    },

    /**
     * 总览副标题：当前学期叫什么，从页面上的学期条（.current-semester-bar）读。
     * 现象 → 对策：学期条是平台异步塞进 DOM 的，刚进页面可能还没有，
     * 这时退化成「全部学期 · 一次读完」，不报错也不阻塞。
     * @returns {string}
     */
    ovSub() {
        const bar = QSC.list.readTermBar();
        return bar ? `当前学期 ${bar.name} · 全部学期` : '全部学期 · 一次读完';
    },

    /**
     * 总览固定头部：标题 + 副标题 + 右侧三颗按钮。
     * 与本课视图的头部同构，只是「刷新」换成 scan（重抓整个教学计划，不是重读本课）。
     * @param {string} sub 副标题，一般传 ovSub() 的结果
     * @returns {string} `<div class="hd">…</div>`
     */
    ovHead(sub) {
        return `<div class="hd">
                <div class="titles">
                    <h1 class="course">成绩总览</h1>
                    <div class="meta"><span class="sep">${QSC.panel.esc(sub)}</span></div>
                </div>
                <div class="acts">
                    <button data-act="scan" title="重新抓取全部课程">&#x21bb;</button>
                    <button data-act="collapse" title="折叠">&#x2013;</button>
                    <button data-act="close" title="关闭">&#x00d7;</button>
                </div>
            </div>`;
    },

    // ============ 九、总览：平时分分段进度条 ============

    /**
     * 平时分 → 一条分段进度条。输入是总览的一行 r：
     *   r.usual  平时分（null 当 0，越界夹进 0~100）
     *   r.items  这门的成绩构成明细（QSC.app 用 QSC.list.detail 补读后挂上来的），可能没有
     *   r.noUsual 平台标了「不设平时分」→ 整条再挂 seg-off 变灰
     * 两种画法：
     *   有明细 → 按真实计分项分段，每段 flex-grow = 该项满分（登录 15 / 课件 35 / 资料 25 / 作业 25 这种）；
     *   没明细 → seg-std 骨架固定四项，每段都用整体的 usual/100 估算，只表示「大概到这」。
     * 每段三态，样式由 styles.js 认 [data-st]：
     *   full  ratio ≥ 0.999  该项拿满
     *   part  0 < ratio < 1  拿了一部分
     *   zero  ratio = 0      一分没有（含明细里 score 为 null 的项）
     * 输出：<div class="seg"><span data-i="0..3" data-st="full|part|zero"
     *         style="flex-grow:满分" title="名称 得分/满分"><i style="width:已得比例%"></i></span>…</div>
     * data-i 是 0..3 的色板序号（CSS 按它换底色），段数超过 4 时循环复用。
     * @param {object} r 总览里的一行课程数据
     * @returns {string} HTML 片段
     */
    ovBar(r) {
        const usual = r.usual == null ? 0 : Math.max(0, Math.min(100, r.usual));
        const items = (r.items || []).filter((it) => it.full > 0);
        // 没有明细（没补读或读了空）→ 走标准四项骨架，不再假装知道真实分段
        const approx = !items.length;
        const parts = items.length
            ? items.map((it) => ({
                  name: String(it.name || '').replace(/\s*[（(].*$/, ''),
                  full: it.full,
                  got: it.score,
                  ratio: Math.min(1, Math.max(0, (it.score || 0) / it.full)),
              }))
            : [
                  { name: '登录', full: 15, got: null, ratio: usual / 100 },
                  { name: '课件', full: 35, got: null, ratio: usual / 100 },
                  { name: '资料', full: 25, got: null, ratio: usual / 100 },
                  { name: '作业', full: 25, got: null, ratio: usual / 100 },
              ];
        const cells = parts
            .map((p, i) => {
                const st = p.ratio >= 0.999 ? 'full' : p.ratio > 0 ? 'part' : 'zero';
                const tip = p.got == null ? `${p.name} · 未读明细` : `${p.name} ${p.got}/${p.full}`;
                return `<span data-i="${i % 4}" data-st="${st}" style="flex-grow:${p.full}" title="${QSC.panel.esc(tip)}"><i style="width:${(
                    p.ratio * 100
                ).toFixed(1)}%"></i></span>`;
            })
            .join('');
        // 三个类名决定条子的观感：不设平时分 → seg-off 变灰；骨架 → seg-std 虚线底
        const cls = r.noUsual ? 'seg seg-off' : approx ? 'seg seg-std' : 'seg';
        return `<div class="${cls}">${cells}</div>`;
    },

    // ============ 十、总览：课程行与紧凑行 ============

    /**
     * 总览里一门课的完整行（当前学期整段和顺位候选都用它）。
     * 输入 r 是 QSC.list.build() 的一行：usual / credit / termLabel / noUsual / recoverable /
     * status / courseId / teachPlanId / periodId；opts.term 为真时小字里带学期名
     * （顺位候选是跨学期的，必须标清楚是哪一学期）。
     * 输出：
     *   <div class="crs" data-state="open|done|todo">     在修 / 已通过 / 其他
     *     <div class="crs-hd">课程名 + 平时分大数字</div>
     *     <div class="seg">…</div>                        ovBar() 的分段条
     *     <div class="crs-sub">小字 · 状态标签 · 「开始学习」按钮</div>
     *   </div>
     * 小字顺序：学期（可选）· 平时 x/100（或「不设平时分」）· n 学分。
     * 右侧标签五选一，配色由 data-k 决定：未开课 / 无平时分 / 满分 / 可补 n / 差 n。
     * 按钮上的 data-auto 只在「在修」时为 1：跳过去顺手把执行器点着；
     *   未开课和已通过的课是 0，只跳过去看 —— 这就是「未开课不自动开始」的落点，
     *   .ego/fixture-watch.html 会断言这两个取值的区别，别改成别的条件。
     * @param {object} r 一行课程数据
     * @param {{term?: boolean}} [opts]
     * @returns {string} HTML 片段
     */
    ovRow(r, opts) {
        opts = opts || {};
        // 行底色：在修=open（高亮），已通过=done，其余=todo
        const state = r.status === '在修' ? 'open' : r.status === '已通过' ? 'done' : 'todo';

        const bits = [];
        if (opts.term) bits.push(r.termLabel);
        if (r.noUsual) bits.push('不设平时分');
        else bits.push(`平时 ${QSC.panel.fmt(r.usual)}/100`);
        if (r.credit != null) bits.push(`${r.credit} 学分`);

        let tag = '';
        let tagKind = 'idle';
        if (r.status === '未修') {
            tag = '未开课';
        } else if (r.noUsual) {
            tag = '无平时分';
        } else if (r.usual >= 100) {
            tag = '满分';
            tagKind = 'gain';
        } else if (r.recoverable > 0) {
            tag = `可补 ${r.recoverable}`;
            tagKind = 'gain';
        } else {
            tag = `差 ${Math.round((100 - r.usual) * 10) / 10}`;
            tagKind = 'gap';
        }

        return `<div class="crs" data-state="${state}">
                <div class="crs-hd">
                    <span class="crs-name">${QSC.panel.esc(r.name)}</span>
                    <span class="crs-total">${QSC.panel.fmt(r.usual)}</span>
                </div>
                ${QSC.panel.ovBar(r)}
                <div class="crs-sub">
                    <span class="t">${QSC.panel.esc(bits.join(' · '))}</span>
                    <em data-k="${tagKind}">${QSC.panel.esc(tag)}</em>
                    <button class="go" data-act="learn" data-cid="${QSC.panel.esc(r.courseId || '')}" data-auto="${
                        r.status === '在修' ? '1' : '0'
                    }" title="${
                        r.status === '在修' ? '跳到这门课并自动开始学习' : '打开这门课的页面'
                    }"${r.teachPlanId ? ` data-tpid="${QSC.panel.esc(r.teachPlanId)}"` : ''}${
                        r.periodId ? ` data-pid="${QSC.panel.esc(r.periodId)}"` : ''
                    }>开始学习</button>
                </div>
            </div>`;
    },

    /**
     * 「全部学期」展开后的一行紧凑版：只有课程名 + 平时分，不出进度条和按钮。
     * 输出：<div class="crs-mini" data-state="open|done|todo">
     *         <span class="crs-mini-name">课程名</span><span class="crs-mini-score">平时分或「无」</span></div>
     * @param {object} r 一行课程数据
     * @returns {string} HTML 片段
     */
    ovMini(r) {
        const state = r.status === '在修' ? 'open' : r.status === '已通过' ? 'done' : 'todo';
        return `<div class="crs-mini" data-state="${state}">
                <span class="crs-mini-name">${QSC.panel.esc(r.name)}</span>
                <span class="crs-mini-score">${r.noUsual ? '无' : QSC.panel.fmt(r.usual)}</span>
            </div>`;
    },

    // ============ 十一、总览：纯文本摘要 ============

    /**
     * 把 ov.data 摊成纯文本：汇总一行 → 当前学期各班（收起时省略）→ 未满分顺位 → 各学期统计。
     * 用途只有两个：QSC.app 里 console.log 打一份，以及 .ego/r45 的自检脚本读。
     * 不参与面板渲染，改文案不会影响页面。
     * @returns {string} 多行文本；没读过/读失败时是一句话
     */
    ovText() {
        const d = QSC.panel.ov.data;
        if (!d) return '（还没读取）';
        if (!d.ok) return `读取失败：${d.message || d.reason}`;
        const s = d.summary;
        const out = [
            `${s.total} 门 · 平时满分 ${s.usualFull} · 未满 ${s.underfull} · 未开课 ${s.pending} · 学分 ${QSC.panel.fmt(
                s.credit
            )}`,
        ];
        if (d.current) {
            out.push(`[当前学期 ${d.current.label} · ${d.current.count} 门${QSC.panel.ov.curCollapsed ? '（已收起）' : ''}]`);
            if (!QSC.panel.ov.curCollapsed) {
                d.current.courses.forEach((r) => {
                    out.push(`  ${r.name} 平时 ${QSC.panel.fmt(r.usual)}/100 · ${r.status}`);
                });
            }
        }
        const limit = QSC.panel.ov.curCollapsed ? 6 : 3;
        const cand = (d.candidates || []).slice(0, limit);
        out.push(`[未满分 · 顺位 ${cand.length} 门]`);
        cand.forEach((r) => {
            out.push(`  ${r.name}（${r.termLabel}）平时 ${QSC.panel.fmt(r.usual)}/100 · ${r.status}`);
        });
        out.push('[全部学期]');
        d.groups.forEach((g) => {
            const b = [`${g.count} 门`];
            if (g.avg != null) b.push(`平时均分 ${g.avg}`);
            if (g.studying) b.push(`在修 ${g.studying}`);
            out.push(`  ${g.label} ${b.join(' · ')}`);
        });
        return out.join('\n');
    },

    // ============ 十二、总览：加载态 / 空态 / 就绪态 ============

    /**
     * 加载态：头部 + 一行「正在读取…」+ 一颗读不了的重试按钮。
     * 进来之前 QSC.app 已经置了 ov.busy 并 renderOverviewLoading()，
     * 所以这屏只是等待画面，防连点的活在外面。
     */
    renderOverviewLoading() {
        const board = QSC.panel.refs.board;
        if (!board) return;
        board.innerHTML = `${QSC.panel.ovHead(QSC.panel.ovSub())}
            <div class="ov-intro"><span class="dot" data-busy="1"></span> 正在读取本教学计划的课程与平时分…</div>
            <div class="cta"><button data-act="scan" data-busy="1">读取中…</button></div>
            <div class="ft"><span class="dot" data-busy="1"></span><span>读取中</span><span class="grow"></span></div>`;
        QSC.panel.syncBall('…', '读取中');
    },

    /**
     * 未读取 / 读取失败都停在这一屏，中间一颗按钮重试；同时把 view 置成 'overview'
     * （课程列表页首次挂载时还没人设过 view，靠这里定位）。
     * @param {string} [note] 失败原因。有值即失败态：按钮「再读一次」、圆点标红；
     *                        没值即首次进来：按钮「抓取全部课程成绩」、圆点灰
     */
    renderOverviewIdle(note) {
        const board = QSC.panel.refs.board;
        if (!board) return;
        QSC.panel.view = 'overview';
        board.innerHTML = `${QSC.panel.ovHead(QSC.panel.ovSub())}
            <div class="ov-intro">一次读完本教学计划的每一门课：只看<b>平时分</b>（满分 100），按学期分开，没拿满的排在前面。</div>
            ${note ? `<div class="fail">${QSC.panel.esc(note)}</div>` : ''}
            <div class="cta"><button data-act="scan">${note ? '再读一次' : '抓取全部课程成绩'}</button></div>
            <div class="ft"><span class="dot" data-err="${note ? '1' : '0'}"${note ? '' : ' data-idle="1"'}></span><span>${
                note ? '没读到' : '还没读取'
            }</span><span class="grow"></span></div>`;
        QSC.panel.syncBall('—', note ? '失败' : '总览');
    },

    /**
     * 总览就绪态主渲染。输入 QSC.panel.ov.data（QSC.list.load() 的返回）：
     *   ok / message / reason  失败就直接转 renderOverviewIdle(原因)
     *   summary  { total, usualFull, underfull, pending, credit, avg }        顶部统计行
     *   current  { label, count, studying, courses }                          当前学期整段，可收起
     *   candidates []                                                         未满分顺位，默认 3 条
     *   groups []{ term, label, count, avg, studying, current, courses }      全部学期，逐个可折叠
     *   fetchedAt                                                             读取时间 → 页脚 HH:MM
     * 输出结构：ovHead → ov-sum 统计行 → ov-body（当前学期 / 未满分 / 全部学期）→ ft 页脚。
     * 收起当前学期（ov.curCollapsed）时：整段只留标题，顺位候选从 3 条放宽到 6 条并提示「多看 n 门」。
     * 页脚的「明细待读 n」= 已展示但还没补读计分明细、且本来能补分的行数。
     * 折叠球：有平时均分显示均分，没有就显示满分门数。
     */
    renderOverview() {
        const board = QSC.panel.refs.board;
        if (!board) return;
        QSC.panel.view = 'overview';
        const d = QSC.panel.ov.data;
        if (!d || !d.ok) {
            QSC.panel.renderOverviewIdle(d && (d.message || d.reason) ? d.message || d.reason : '');
            return;
        }

        const s = d.summary;
        const cur = d.current;
        const collapsed = !!QSC.panel.ov.curCollapsed;
        // 收起当前学期后正文少了那一整段，顺位候选就多露 3 条（3 → 6）
        const limit = collapsed ? 6 : 3;
        const pool = d.candidates || [];
        const cand = pool.slice(0, limit);
        const hidden = pool.length - cand.length;

        // 统计行：门数 · 平时满分 · 未满 · 未开课 · 学分（计数为 0 的两项不占位）
        const sumLine = [
            `<b>${s.total}</b> 门`,
            `平时满分 <b>${s.usualFull}</b>`,
            s.underfull ? `未满 <b>${s.underfull}</b>` : null,
            s.pending ? `未开课 <b>${s.pending}</b>` : null,
            `学分 <b>${s.credit}</b>`,
        ]
            .filter(Boolean)
            .join('<span class="ov-sep">·</span>');

        // 当前学期整段：标题本身是按钮（data-act="cur"），收起时正文整块不渲染
        const curSec = cur
            ? `<section class="sec ov-sec">
                    <button class="ov-toggle" data-act="cur" title="${collapsed ? '展开当前学期' : '收起当前学期'}">
                        <span class="sec-title">当前学期 · ${QSC.panel.esc(cur.label)}<em>${cur.count} 门${
                            cur.studying && cur.studying !== cur.count ? ` · ${cur.studying} 在修` : ''
                        }</em></span>
                        <span class="reg-caret">${collapsed ? '+' : '−'}</span>
                    </button>
                    ${collapsed ? '' : cur.courses.map((r) => QSC.panel.ovRow(r)).join('')}
                </section>`
            : '';

        // 未满分顺位：跨学期，所以每行小字里带学期名（opts.term）
        const slSec = `<section class="sec ov-sec">
                <div class="sec-title">${cand.length ? `未满分 · 顺位 ${cand.length} 门` : '未满分'}${
                    collapsed && cand.length > 3 ? `<em>当前学期已收起 · 多看 ${cand.length - 3} 门</em>` : ''
                }</div>
                ${
                    cand.length
                        ? cand.map((r) => QSC.panel.ovRow(r, { term: true })).join('')
                        : '<div class="ov-empty">所有课程的平时分都拿满了，没有要补的课</div>'
                }
                ${hidden > 0 ? `<div class="ov-note">还有 ${hidden} 门没列出来</div>` : ''}
            </section>`;

        // 全部学期：一行一个学期，点标题展开成紧凑行（展开态记在 ov.open[term]）
        const regRows = d.groups
            .map((g) => {
                const open = !!QSC.panel.ov.open[g.term];
                const meta = [g.count + ' 门', g.avg != null ? `平时均分 ${g.avg}` : null, g.studying ? `在修 ${g.studying}` : null]
                    .filter(Boolean)
                    .join(' · ');
                return `<button class="reg-hd" data-act="term" data-term="${g.term}">
                        <span class="reg-name">${QSC.panel.esc(g.label)}${g.current ? '<i>当前</i>' : ''}</span>
                        <span class="reg-meta">${QSC.panel.esc(meta)}</span>
                        <span class="reg-caret">${open ? '−' : '+'}</span>
                    </button>
                    ${open ? `<div class="reg-body">${g.courses.map((r) => QSC.panel.ovMini(r)).join('')}</div>` : ''}`;
            })
            .join('');

        // 页脚「明细待读 n」：当前已经展示出来的行里，还能补分、但明细还没补读到的有几门
        const shown = (cur && !collapsed ? cur.courses : []).concat(cand);
        const waiting = shown.filter((r) => r.recoverable > 0 && !r.items).length;

        board.innerHTML = `${QSC.panel.ovHead(QSC.panel.ovSub())}
            <div class="ov-sum">${sumLine}</div>
            <div class="ov-body">
                ${curSec}
                ${slSec}
                <section class="sec ov-sec"><div class="sec-title">全部学期</div><div class="reg">${regRows}</div></section>
            </div>
            <div class="ft">
                <span class="dot"></span>
                <span>${d.fetchedAt ? QSC.panel.hhmm(d.fetchedAt) + ' 读取' : '刚读取'}${waiting ? ` · 明细待读 ${waiting}` : ''}</span>
                <span class="grow"></span>
                ${QSC.env.isCourseStudyPage() ? '<button data-act="view-course">返回本课</button>' : ''}
                <button data-act="scan">重新抓取</button>
            </div>`;

        QSC.panel.syncBall(s.avg != null ? s.avg : s.usualFull, s.avg != null ? '平时均' : '满分');
    },
};
