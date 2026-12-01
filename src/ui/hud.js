/**
 * 运行状态 HUD：左下角那块牌子。
 *
 * 面板（panel.js）只在课程详情页有，而执行器最需要被看见的时候恰恰是在播放页。
 * 这块牌子只回答三个问题，从上到下就是回答顺序：
 *
 *   1. 三段里哪段做完了、哪段在跑（三行像课程表，做完的那行被粉笔划掉）
 *   2. 手上这一步到哪了（当前动作 + 一条实时进度条 + 一行计数）
 *   3. 一共还要多久、分拿到几分（右上角 ETA、底部得分）
 *
 * 通知（toast）挂在牌子上方，**跨页存活**：执行器一次要跳几十页，
 * 「资料 +2」这种事发生在 A 页，而用户看到它的时候往往已经在 B 页了，
 * 所以事件先落 sessionStorage，下一张页面 mount 时再补播一次。
 */
var QSC = (window.QSC = window.QSC || {});

/*
 * QSC.hud 契约 —— 谁挂它、画什么、和 driver 怎么接。
 *
 * 一、什么时候挂。都由 QSC.driver 的 boot* 入口在接管页面之后调一次 QSC.hud.mount()：
 *     CourseShow   播放页  bootShow()      → mount + sync + tick()            每拍报视频进度
 *     CourseStudy  课程页  bootStudy()     → mount + idle()                 打卡中 / 任务在别处跑
 *     Materials    资料页  bootMaterials() → mount + sync + segment()         每段一条计时条
 *     Quiz         作业页  bootQuiz()      → mount + sync + quizWait/quizAnswer
 *     main.js 另有 startStudy() 的三条失败路径（没读到课程 / 已全满分 / 执行器起不来）：
 *     mount + msg(..., true) 或 done(...)，让「点了没反应」有个说法。
 *     mount() 幂等：同一文档只挂一块牌（HOST_ID 已存在就返回 false）；跳页是新文档，自然重挂。
 *
 * 二、显示什么（自上而下就是阅读顺序）：
 *     .toasts  跨页补播的事件（一次运行要跳几十页，A 页发生的事在 B 页念）
 *     .hd      状态灯 + 标题 + 状态 chip + ETA + 折叠按钮
 *     .rail    课件 / 资料 / 作业三行（data-s = done | run | todo | skip）
 *     .now     当前动作 + 实时进度条 + 最多三行计数
 *     .foot    得分合计 + 「停止自动学习」
 *
 * 三、和 driver 怎么接：**执行器推、HUD 不拉**。
 *     driver 每变一次状态就调 sync / msg / segment / waitTick / quizAnswer / tick / idle / done，
 *     HUD 只把它落到 QSC.hud.d 然后 paint()；自己不开轮询、不读 store、不发请求。
 *     tick() 里读 driver.progRate、player.stats() 只是只读旁证，不算拉数据。
 *     反向只有两个出口：点「停止」→ QSC.driver.stop()；点「折叠」→ fold()。
 */
QSC.hud = {
    // ===== 一、常量与字段字典 =====
    /*
     * 常量
     *   HOST_ID        宿主 div 的 id：同一文档只挂一次，也是自测脚本 getElementById 的入口
     *   FOLD_KEY       localStorage 键：折叠状态，刷新 / 跳页后保持
     *   NOTICE_KEY     sessionStorage 键：跨页通知队列
     *   NOTICE_KEEP_MS 队列里超过这个年龄的事件不再补播（20 秒，别把十分钟前的事再念一遍）
     *   NOTICE_TTL / NOTICE_TTL_WARN  toast 停留 6 秒；warn 类 11 秒（要能读完）
     *   MAX_TOASTS     同时最多 3 条，多的挤掉最老的
     *   PHASES         三阶段：key 同时是 store 的 phase 和成绩接口的计分项 key，顺序就是 .rail 的顺序
     * 运行期
     *   refs     mount() 抓好的 shadow DOM 节点表，重绘只读它
     *   shown    本页已播过的通知 key（同页重复 notice 只响一次）
     *   collapsed 折叠状态（镜像 FOLD_KEY）
     *   _mem     sessionStorage 不可用时的内存兜底队列
     * d（渲染输入：driver 侧写，paint 侧只读）
     *   idx        播放页当前节点下标（st.index 缺失时兜底；0 是合法值，不能用 || 兜）
     *   st         最近一次拿到的 store 状态快照
     *   msg / err  动作行文字 + 是否按错误色画
     *   done       非空即「收工」：同一段文字既当动作行，也决定状态灯（/停止|失败|异常|出错/ → stop）
     *   segElapsed / segTarget / segMode  当前段已过 / 目标（毫秒或题数）/ 模式（'' | 'wait' | 'answer'）
     *   vPct       视频真实进度（0-100）；等播放器时清空，把进度条让给等待
     */
    HOST_ID: 'csc-chalk-hud',
    FOLD_KEY: 'qsc-chalk-hud-folded',
    NOTICE_KEY: 'qsc-chalk-notice',
    /** 通知跨页存活的时限：超过这个时间的旧事件不再补播（免得刷一次页面把十分钟前的事再念一遍） */
    NOTICE_KEEP_MS: 20000,
    NOTICE_TTL: 6000,
    NOTICE_TTL_WARN: 11000,
    MAX_TOASTS: 3,

    /** 三个阶段：key 同时是 store 的 phase 和成绩接口的计分项 key */
    PHASES: [
        { key: 'study', label: '课件学习' },
        { key: 'ebook', label: '网络资料' },
        { key: 'quiz', label: '课程作业' },
    ],

    refs: {},
    /** 本页已经播过的通知 key（同页重复 notice 只响一次） */
    shown: {},
    collapsed: false,
    /** sessionStorage 不可用时的内存兜底 */
    _mem: [],

    /* 字段含义见上面的字段字典。这里只留重绘真正会读的：写进来没人读的一律不留 */
    d: {
        idx: 0,
        st: null,
        msg: '',
        err: false,
        done: null,
        segElapsed: 0,
        segTarget: 0,
        segMode: '',
        vPct: null,
    },

    // ===== 二、浮层样式（Shadow DOM 内生效，不污染宿主页） =====
    /* 三块：.wrap 定位与堆叠、.toasts 通知、.hud 牌子。
       牌子钉在 bottom、通知挂在它上方 —— 内容变多只往上长，不推挤宿主页面。
       面板那份 QSC.css 在 styles.js 里，与这里互不共享变量（两个独立 shadow root）。 */
    css: `
:host { all: initial; }
* { box-sizing: border-box; }

/* 一个锚点，通知往上堆，牌子钉在底部 —— 高度变化只往上长，不推挤页面 */
/* 整块不吃鼠标（pointer-events:none），只有牌子和 toast 自己收回点击：
   否则左下角这块透明区域会把平台的「下一节」按钮挡住 */
.wrap {
    position: fixed; left: 18px; bottom: 18px; z-index: 2147483646;
    display: flex; flex-direction: column; align-items: flex-start;
    width: 304px; max-width: 46vw;
    font: 12px/1.5 "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
    color: #E9EDE4;
    -webkit-font-smoothing: antialiased;
    user-select: none;
    pointer-events: none;
}

/* ---------- 通知 ---------- */
.toasts { width: 100%; display: flex; flex-direction: column; gap: 6px; margin-bottom: 8px; }
.toast {
    display: flex; align-items: flex-start; gap: 8px;
    padding: 7px 10px 8px;
    background: #1E2C26;
    border: 1px solid rgba(233,237,228,.16);
    border-left: 2px solid #9DC4E4;
    border-radius: 7px;
    box-shadow: 0 8px 22px rgba(0,0,0,.42);
    pointer-events: auto;
    animation: t-in .18s ease-out;
    transition: opacity .2s ease, transform .2s ease;
}
.toast[data-out="1"] { opacity: 0; transform: translateY(-4px); }
@keyframes t-in { from { opacity: 0; transform: translateY(7px); } to { opacity: 1; transform: none; } }
.toast b { display: block; font-size: 12px; font-weight: 600; line-height: 1.35; }
.toast span { display: block; margin-top: 1px; font-size: 11px; color: rgba(233,237,228,.58); }
.toast[data-kind="done"] { border-left-color: #E6C36A; }
.toast[data-kind="done"] b { color: #E6C36A; }
.toast[data-kind="gain"] { border-left-color: #8FD3A8; }
.toast[data-kind="gain"] b { color: #8FD3A8; }
.toast[data-kind="warn"] { border-left-color: #EBA294; }
.toast[data-kind="warn"] b { color: #EBA294; }
.toast[data-kind="go"] { border-left-color: #9DC4E4; }
.toast[data-kind="go"] b { color: #9DC4E4; }

/* ---------- 牌子 ---------- */
/* 牌子本体：比面板的 .board 更小更轻 —— 播放页上它只是旁注，不该抢戏 */
.hud {
    width: 100%; padding: 10px 12px 11px;
    background: #16211D;
    border: 1px solid rgba(233,237,228,.14);
    border-radius: 10px;
    box-shadow: 0 10px 30px rgba(0,0,0,.46);
    pointer-events: auto;
    letter-spacing: .01em;
}
.hud[data-collapsed="1"] { width: max-content; padding: 7px 11px 8px; }

/* 头部 */
.hd { display: flex; align-items: center; gap: 7px; }
.led {
    width: 7px; height: 7px; border-radius: 50%; flex: none;
    background: #8FD3A8; box-shadow: 0 0 0 3px rgba(143,211,168,.14);
}
.hud[data-state="run"] .led { animation: led 2.8s ease-in-out infinite; }
@keyframes led { 0%, 100% { opacity: 1; } 50% { opacity: .4; } }
.hud[data-state="idle"] .led { background: #7C8C83; box-shadow: 0 0 0 3px rgba(124,140,131,.14); }
.hud[data-state="done"] .led { background: #E6C36A; box-shadow: 0 0 0 3px rgba(230,195,106,.14); }
.hud[data-state="stop"] .led { background: #EBA294; box-shadow: 0 0 0 3px rgba(235,162,148,.14); }

.title { font-weight: 600; font-size: 12px; letter-spacing: .02em; }
.chip {
    flex: none; font-size: 10px; line-height: 1.6; padding: 0 6px;
    border-radius: 999px; border: 1px solid rgba(233,237,228,.18);
    color: rgba(233,237,228,.55);
}
.hud[data-state="run"] .chip { color: #8FD3A8; border-color: rgba(143,211,168,.32); }
.hud[data-state="done"] .chip { color: #E6C36A; border-color: rgba(230,195,106,.32); }
.hud[data-state="stop"] .chip { color: #EBA294; border-color: rgba(235,162,148,.32); }

/* 折叠后的那一行摘要 */
.mins { display: none; font-size: 11px; color: rgba(233,237,228,.62); white-space: nowrap; }
.hud[data-collapsed="1"] .mins { display: inline; }
.hud[data-collapsed="1"] .title { display: none; }

.eta {
    margin-left: auto; font-size: 10px; color: rgba(233,237,228,.55);
    font-family: ui-monospace, Menlo, monospace; white-space: nowrap;
}
.eta b { color: #E6C36A; font-weight: 600; }
.mini {
    background: none; border: 0; color: rgba(233,237,228,.5); cursor: pointer;
    font-size: 13px; line-height: 1; padding: 0 1px 0 3px; flex: none;
}
.mini:hover { color: #E9EDE4; }

/* 三段课程表 */
/* 三行课程表：名字吃剩余宽度、62px 固定进度条、分数列按内容宽 ——
   分数从 3/35 变成 35/35 也不会把条挤短 */
.rail { margin-top: 9px; display: grid; gap: 5px; padding-left: 9px; }
.ph { display: grid; grid-template-columns: 1fr 62px auto; align-items: center; gap: 8px; font-size: 11px; }
.ph .nm { position: relative; color: rgba(233,237,228,.34); white-space: nowrap; }
.ph .tk { height: 3px; border-radius: 2px; background: rgba(233,237,228,.1); overflow: hidden; }
.ph .tk i { display: block; height: 100%; width: 0; background: rgba(233,237,228,.32); transition: width .4s linear; }
.ph .sc {
    font-family: ui-monospace, Menlo, monospace; font-size: 10px;
    color: rgba(233,237,228,.34); text-align: right; min-width: 44px;
}

/* 做完的：名字被一道粉笔划掉（比打勾更像黑板，也不用依赖颜色） */
.ph[data-s="done"] .nm { color: rgba(233,237,228,.46); }
.ph[data-s="done"] .nm::after {
    content: ""; position: absolute; left: -2px; right: -2px; top: 50%; height: 1.5px;
    transform: rotate(-.8deg);
    background: linear-gradient(90deg, rgba(230,195,106,0), #E6C36A 14%, #E6C36A 86%, rgba(230,195,106,0));
    opacity: .8;
}
.ph[data-s="done"] .tk i { background: rgba(230,195,106,.5); }
.ph[data-s="done"] .sc { color: rgba(230,195,106,.7); }

/* 正在跑的：名字提亮 + 前面一颗粉笔点 + 进度条上色 */
.ph[data-s="run"] .nm { color: #E9EDE4; font-weight: 600; }
.ph[data-s="run"] .nm::before {
    content: ""; position: absolute; left: -9px; top: 50%; margin-top: -2px;
    width: 3px; height: 4px; border-radius: 1px; background: #8FD3A8;
}
.ph[data-s="run"] .tk i { background: #8FD3A8; }
.ph[data-s="run"] .sc { color: #8FD3A8; }

/* 这门课根本不计分的项直接不出现，不拿 0/0 占位 */
.ph[data-s="skip"] { display: none; }

/* 当前这一步 */
.now { margin-top: 9px; padding-top: 8px; border-top: 1px dashed rgba(233,237,228,.12); }
.now .a {
    font-size: 11px; color: #C9D4CC;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.now .a b { color: #8FD3A8; font-weight: 600; font-family: ui-monospace, Menlo, monospace; }
.hud[data-err="1"] .now .a { color: #EBA294; }
.live { margin-top: 6px; height: 3px; border-radius: 2px; background: rgba(233,237,228,.1); overflow: hidden; }
.live i { display: block; height: 100%; width: 0; background: #8FD3A8; transition: width .4s linear; }
/* 没有可比对的进度时整条不占位（data-off=1）：宁可牌子矮一行，也别留一条空槽 */
.live[data-off="1"] { display: none; }
.sub {
    margin-top: 6px; font-size: 10px; color: rgba(233,237,228,.5);
    font-family: ui-monospace, Menlo, monospace;
    /* 两行：第一行「在哪、还剩几个、第几轮几倍速」，第二行「跳过几个、本轮打卡、登录差」。
       用 pre-line + 显式换行，避免自动折行把分隔符 · 甩到下一行行首。
       第二行内容一多会折成第三行（「无视频 / 不睡」这类尾巴不能被省略号吃掉），
       所以钳位给到 3 行，宁可牌子高一点 */
    line-height: 1.45;
    white-space: pre-line;
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
}

/* 底部：得分 + 刹车 */
.foot { margin-top: 9px; display: flex; align-items: center; gap: 8px; }
.score {
    font-size: 10px; color: rgba(233,237,228,.5);
    font-family: ui-monospace, Menlo, monospace; white-space: nowrap;
    overflow: hidden; text-overflow: ellipsis;
}
.score b { color: #E9EDE4; font-weight: 600; font-size: 11px; }
.stop {
    margin-left: auto; flex: none; height: 24px; padding: 0 10px; cursor: pointer;
    background: transparent; color: #C9D4CC;
    border: 1px solid rgba(233,237,228,.18); border-radius: 6px;
    font-size: 11px; font-family: inherit;
}
.stop:hover { border-color: #E6C36A; color: #E6C36A; }
.hud[data-state="stop"] .stop, .hud[data-state="done"] .stop { display: none; }
.hud[data-collapsed="1"] .rail,
.hud[data-collapsed="1"] .now,
.hud[data-collapsed="1"] .foot { display: none; }

/* 用户系统里关了动效：只停呼吸灯、入场与递增补间；灯的最终颜色、进度条的最终宽度不变 */
@media (prefers-reduced-motion: reduce) {
    .hud[data-state="run"] .led { animation: none; }
    .toast { animation: none; transition: none; }
    .ph .tk i, .live i { transition: none; }
}
`,

    // ===== 三、挂载与折叠 =====
    /* 一个页面只挂一次、抓一遍 refs；折叠状态只记在 localStorage，不占 store。 */

    /**
     * 挂载：建 shadow root、塞样式与骨架、抓 refs，再画第一帧并补播上一页留下的通知。
     * @returns {boolean} true = 这次挂上了；false = 本页已有同 id 的牌子（重复调用不重建）
     * DOM：往 document.documentElement 追加 div#csc-chalk-hud —— 全模块唯一碰宿主文档的地方。
     * 定时器：不设（toast 的 setTimeout 在 _toast 里，跟着元素走）。
     */
    mount() {
        if (document.getElementById(QSC.hud.HOST_ID)) return false;

        try {
            QSC.hud.collapsed = localStorage.getItem(QSC.hud.FOLD_KEY) === '1';
        } catch (e) {
            /* 忽略 */
        }

        const host = document.createElement('div');
        host.id = QSC.hud.HOST_ID;
        const sh = host.attachShadow({ mode: 'open' });

        const style = document.createElement('style');
        style.textContent = QSC.hud.css;
        sh.appendChild(style);

        const wrap = document.createElement('div');
        wrap.className = 'wrap';
        wrap.innerHTML = `
            <div class="toasts" role="status" aria-live="polite"></div>
            <div class="hud" data-state="run" data-collapsed="0" data-err="0">
                <div class="hd">
                    <i class="led"></i>
                    <span class="title">青书学习</span>
                    <span class="chip">准备中</span>
                    <span class="mins"></span>
                    <span class="eta"></span>
                    <button class="mini" data-act="fold" title="折叠">&#x2013;</button>
                </div>
                <div class="rail">
                    <div class="ph" data-k="study"><span class="nm"></span><span class="tk"><i></i></span><span class="sc"></span></div>
                    <div class="ph" data-k="ebook"><span class="nm"></span><span class="tk"><i></i></span><span class="sc"></span></div>
                    <div class="ph" data-k="quiz"><span class="nm"></span><span class="tk"><i></i></span><span class="sc"></span></div>
                </div>
                <div class="now">
                    <div class="a"></div>
                    <div class="live"><i></i></div>
                    <div class="sub"></div>
                </div>
                <div class="foot">
                    <span class="score"></span>
                    <button class="stop" data-act="stop">停止自动学习</button>
                </div>
            </div>
        `;
        sh.appendChild(wrap);
        document.documentElement.appendChild(host);

        const hud = sh.querySelector('.hud');
        const rows = {};
        sh.querySelectorAll('.ph').forEach((el) => {
            rows[el.getAttribute('data-k')] = {
                root: el,
                nm: el.querySelector('.nm'),
                bar: el.querySelector('.tk i'),
                sc: el.querySelector('.sc'),
            };
        });

        /* 只挂重绘真正会读的节点：宿主 div（自测脚本也要它）、文字槽、三行 .ph 子节点表。
           shadowRoot 与 .wrap / .stop 由这里的闭包直接持有，不必再存一份 */
        QSC.hud.refs = {
            host,
            hud,
            toasts: sh.querySelector('.toasts'),
            chip: sh.querySelector('.chip'),
            mins: sh.querySelector('.mins'),
            eta: sh.querySelector('.eta'),
            rows,
            nowA: sh.querySelector('.now .a'),
            live: sh.querySelector('.live'),
            liveBar: sh.querySelector('.live i'),
            sub: sh.querySelector('.sub'),
            score: sh.querySelector('.score'),
        };

        sh.addEventListener('click', (e) => {
            const btn = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
            if (!btn) return;
            const act = btn.getAttribute('data-act');
            if (act === 'fold') QSC.hud.fold();
            if (act === 'stop' && QSC.driver && QSC.driver.stop) QSC.driver.stop();
        });

        QSC.hud.paint();
        QSC.hud._drain(); // 上一张页面留下的通知，在这里补播
        return true;
    },

    /**
     * 折叠 / 展开牌子（右上角那个「–」）。
     * 副作用：写 localStorage[FOLD_KEY] + paint()；折叠态只留标题行和一行摘要（见 css 末尾那两条规则）。
     */
    fold() {
        QSC.hud.collapsed = !QSC.hud.collapsed;
        try {
            localStorage.setItem(QSC.hud.FOLD_KEY, QSC.hud.collapsed ? '1' : '0');
        } catch (e) {
            /* 忽略 */
        }
        QSC.hud.paint();
    },

    // ===== 四、通知（toast）队列 =====
    /* 队列在 sessionStorage 里：执行器一次跳几十页，A 页发生的事要到 B 页才被看到，
       所以「先落盘、下一张页面 mount 时补播」，同页则立刻从队列里 drain 出来。 */

    /**
     * 播一条通知：先入跨页队列（60 秒内同 key 只记一次），再立刻 _drain 画出来。
     * @param {string} kind  go（开跑）/ gain（加分、交卷）/ done（某阶段满分）/ warn（异常、停止）
     * @param {string} title 主行，短句
     * @param {string} [sub] 副行，细节
     * @param {{key?: string}} [opts] key 是去重键，跨页补播也靠它；不给就用 kind|title
     * @returns {boolean} true = 已入队；false = 命中去重（60 秒内同一件事）
     * 副作用：sessionStorage 写队列（只留最近 8 条）+ 立即建 toast DOM（含 setTimeout）。
     */
    notice(kind, title, sub, opts) {
        try {
            const now = Date.now();
            const key = (opts && opts.key) || kind + '|' + title;
            const q = QSC.hud._queue();
            // 同一件事在 1 分钟内不重复；跨页补播靠 key 去重
            if (q.some((n) => n.key === key && now - n.at < 60000)) return false;
            q.push({ key, kind: kind || 'info', title: String(title || ''), sub: sub ? String(sub) : '', at: now });
            QSC.hud._save(q.slice(-8));
        } catch (e) {
            /* 存储不可用就当没播过，不影响执行器 */
        }
        QSC.hud._drain();
        return true;
    },

    /**
     * 读通知队列：优先 sessionStorage；解析失败或存储不可用时退回内存 _mem
     * （隐私模式下队列只剩本页可见，功能不中断）。
     * @returns {Array<{key:string, kind:string, title:string, sub:string, at:number}>}
     */
    _queue() {
        try {
            const raw = sessionStorage.getItem(QSC.hud.NOTICE_KEY);
            const arr = raw ? JSON.parse(raw) : null;
            if (Array.isArray(arr)) return arr;
        } catch (e) {
            /* 忽略 */
        }
        return QSC.hud._mem.slice();
    },

    /**
     * 写通知队列：内存与 sessionStorage 同时更新，存储不可用时 _mem 仍保证同页内一致。
     * @param {Array} arr 要落盘的队列（调用方已截断长度）
     */
    _save(arr) {
        QSC.hud._mem = arr;
        try {
            sessionStorage.setItem(QSC.hud.NOTICE_KEY, JSON.stringify(arr));
        } catch (e) {
            /* 忽略 */
        }
    },

    /**
     * 把队列里「本页还没播过、且没超过 NOTICE_KEEP_MS」的通知画出来，然后清空队列。
     * 已播记录在 QSC.hud.shown（按 key），所以同一页重复 drain 不会念两遍。
     * 副作用：建 toast DOM + sessionStorage 清队列。
     */
    _drain() {
        const box = QSC.hud.refs.toasts;
        if (!box) return;
        const now = Date.now();
        const q = QSC.hud._queue();
        let fired = 0;
        q.forEach((n) => {
            if (!n || !n.key || QSC.hud.shown[n.key]) return;
            if (now - (n.at || 0) > QSC.hud.NOTICE_KEEP_MS) return; // 过期的不念旧账
            QSC.hud._toast(n);
            QSC.hud.shown[n.key] = 1;
            fired += 1;
        });
        if (fired || q.length) QSC.hud._save([]);
    },

    /**
     * 建一条 toast 并安排它自己消失：淡出 240ms 后移除。
     * @param {{kind:string, title:string, sub:string}} n 队列里的一条
     * 副作用：DOM 追加（超过 MAX_TOASTS 就挤掉最老的）+ 两个 setTimeout。
     */
    _toast(n) {
        const box = QSC.hud.refs.toasts;
        if (!box) return;
        const el = document.createElement('div');
        el.className = 'toast';
        el.setAttribute('data-kind', n.kind || 'info');
        const b = document.createElement('b');
        b.textContent = n.title || '';
        const body = document.createElement('div');
        body.appendChild(b);
        if (n.sub) {
            const s = document.createElement('span');
            s.textContent = n.sub;
            body.appendChild(s);
        }
        el.appendChild(body);
        box.appendChild(el);
        while (box.children.length > QSC.hud.MAX_TOASTS) box.removeChild(box.firstChild);

        const ttl = n.kind === 'warn' ? QSC.hud.NOTICE_TTL_WARN : QSC.hud.NOTICE_TTL;
        setTimeout(() => {
            el.setAttribute('data-out', '1');
            setTimeout(() => el.remove(), 240);
        }, ttl);
    },

    // ===== 五、数据推导（计分项 / 阶段 / ETA） =====
    /* 这一段的函数都是纯的：从 state 算显示用的数字与文案，不写 d、不碰 DOM，
       所以自测页（.ego/fixture-watch.html）可以直接拿它们对答案。 */

    /**
     * 计分项快照：全部从落盘状态读（readScore 会刷新它，所以永远是最新的一手）。
     * @param {object} [state] 省略时用最近一次 d.st
     * @returns {{login:Obj, study:Obj, ebook:Obj, quiz:Obj}} Obj = {score, full, gap}；
     *   full 为空表示这门课不计该项，对应 .rail 里那一行直接不出现。
     * 纯函数；ebook 的分数在 st.ebook 和 st.ebookScore 两处都有，优先取内层。
     */
    items(state) {
        const st = state || QSC.hud.d.st || {};
        const eb = st.ebook || {};
        const qz = st.quiz || {};
        const mk = (score, full, gap) => {
            const hasFull = typeof full === 'number' && full > 0;
            const s = typeof score === 'number' ? score : null;
            return {
                score: s,
                full: hasFull ? full : null,
                gap: typeof gap === 'number' ? Math.max(0, gap) : hasFull ? Math.max(0, full - (s || 0)) : 0,
            };
        };
        return {
            login: mk(st.loginScore, st.loginFull, typeof st.loginGap === 'number' ? st.loginGap : null),
            study: mk(st.studyScore, st.studyFull),
            ebook: mk(
                typeof eb.score === 'number' ? eb.score : st.ebookScore,
                typeof eb.full === 'number' ? eb.full : st.ebookFull,
                typeof eb.gap === 'number' ? eb.gap : null
            ),
            quiz: mk(qz.score, qz.full, qz.gap),
        };
    },

    /**
     * 三个阶段各自的 done / run / todo / skip。
     * @param {object} items items() 的结果
     * @param {object} st store 状态（只看 phase / active）
     * @returns {Array<{key:string, label:string, score:number, full:number, skip:boolean,
     *   done:boolean, run:boolean, state:string, pct:number}>} state ∈ skip | done | run | todo
     * 纯函数；pct 用 score/full 算，跳过项给 0 —— 条宽不能是 NaN。
     */
    phases(items, st) {
        const d = QSC.hud.d;
        const live = st.active !== false && !d.done;
        return QSC.hud.PHASES.map((p) => {
            const it = items[p.key] || {};
            const skip = !it.full;
            const done = !skip && it.gap <= 0;
            const run = !skip && !done && live && st.phase === p.key;
            return {
                key: p.key,
                label: p.label,
                score: it.score,
                full: it.full,
                skip,
                done,
                run,
                state: skip ? 'skip' : done ? 'done' : run ? 'run' : 'todo',
                pct: skip ? 0 : Math.min(100, ((it.score || 0) / (it.full || 1)) * 100),
            };
        });
    },

    /**
     * 牌子整体的四态，驱动 css 的状态灯与 chip 文案。
     * @param {object} st store 状态
     * @returns {'run'|'done'|'stop'|'idle'} 收工文字里带「停止/失败/异常/出错」时按 stop 画
     */
    stateOf(st) {
        const d = QSC.hud.d;
        if (d.done) return /停止|失败|异常|出错/.test(String(d.done)) ? 'stop' : 'done';
        if (st.active) return 'run';
        if (st.finishedAt) return 'done';
        if (st.stoppedAt) return 'stop';
        return 'idle';
    },

    /**
     * 还要多久（秒）。
     * 三段各自的算法都是「已知的节奏 × 还差的量」，误差来源写在 docs/14 里：
     *   课件：已看过的视频平均时长 × 节点数 × 剩余分数占比（+ 每次打卡的一次往返）
     *   资料：剩余刻度（每刻度 5 分钟 2 分）− 当前段已过的时长
     *   作业：剩余份数 × （开考 12.5 秒 + 每题 12.5 秒 × 题数 + 交卷与跳页约 25 秒）
     *
     * @param {Array} phases phases() 的结果
     * @param {object} st store 状态
     * @returns {{total:number, parts:object, basis:object, studyNeed:number}}
     *   basis 是给人看的依据（自测页断言里面必须出现「还差 … 分」，别改口径）；
     *   studyNeed 是「还要进几次播放页」，面板页脚会跟着说。
     * 纯函数：不写 d、不碰 DOM。
     */
    etaSec(phases, st) {
        const d = QSC.hud.d;
        const by = {};
        phases.forEach((p) => (by[p.key] = p));
        const parts = {};
        const basis = {};
        let studyNeed = 0;
        const RATE =
            (QSC.planner && QSC.planner.POLICY && QSC.planner.POLICY.RATE) || { study: 0.1, ebook: 0.4, login: 1 };
        const D = QSC.driver;

        const ps = by.study;
        if (ps && !ps.skip && !ps.done) {
            const nodes = st.nodes || [];
            // 只算能播的：课程简介 / 教学大纲这类文字章节没有视频，算进去就是白给时间
            const alive = D && D.aliveIndexes ? D.aliveIndexes(st) : nodes.map((x, i) => i);
            const pass2 = (st.pass | 0) === 2;
            const spd = pass2 ? 1 : 2;
            const gap = Math.max(0, (ps.full || 0) - (ps.score || 0));

            // 每节多长：目录树给的时长 > 这一节点实测过的时长 > 已看样本平均 > 10 分钟
            const durs = st.durs && typeof st.durs === 'object' ? st.durs : {};
            const avg = (st.videoCount | 0) > 0 ? (st.videoSecSum || 0) / (st.videoCount | 0) : 600;
            const durOf = (j) => {
                const node = nodes[j] || {};
                const t = (node.sec | 0) > 0 ? node.sec | 0 : durs[String(node.id)] | 0;
                return t > 0 ? t : avg;
            };

            // 第 1 轮还要播多少秒内容（复看轮整节重放；第 1 轮只补没看完的那一截）
            let secNodes = 0;
            let visits = 0;
            let seenN = 0;
            alive.forEach((j) => {
                const r = D && D.ratioOf ? D.ratioOf(st, nodes[j]) : -1;
                if (!pass2 && r >= D.SKIP_RATIO) {
                    seenN += 1;
                    return;
                }
                secNodes += durOf(j) * (pass2 ? 1 : Math.max(0.05, 1 - Math.max(0, r)));
                visits += 1;
            });

            // 平台得分规则（成绩页原文）：课件学习「连续学习 1.0 分钟可得 0.1 分，共 35 分」。
            // 关键是这 1 分钟算的是**现实时间**，不是倍速折算出来的进度：
            //   实测 22.4 → 23.8 这一跳 = 15 分钟现实播放（2 倍速推了 28 分钟内容）
            //   → 0.093 分/现实分钟。倍速只让内容跑得快，不会让分挣得快。
            const perMin = RATE.study > 0 ? RATE.study : 0.1;
            const punch = (st.loginGap | 0) > 0 ? (st.loginGap | 0) * 26 : 0;
            const needReal = (gap / perMin) * 60 * 1.02; // 秒
            // 每次进课件页的固定开销（整页加载 + 播放器就绪 + 记账开始）≈ 8 秒
            parts.study = Math.round(needReal + Math.min(visits, 40) * 8 + punch);
            studyNeed = Math.max(0, alive.length - seenN);
            basis.study = `还差 ${QSC.hud.num(gap)} 分 ≈ ${Math.round((gap / perMin) * 10) / 10} 分钟学习时长`;
            // 剩下的内容顶不够这段时长 → 后面还得复看，先说清楚
            if (secNodes > 0 && secNodes / spd < needReal * 0.9) basis.study += ' · 内容不够要复看';
            else if (secNodes > 0) basis.study += pass2 ? ' · 复看 1 倍速' : ` · ${spd} 倍速`;
        }

        const pe = by.ebook;
        if (pe && !pe.skip && !pe.done) {
            const gap = Math.max(0, (pe.full || 0) - (pe.score || 0));
            // 网络资料：连续学习 5.0 分钟可得 2.0 分（0.4 分/分钟）
            const perMin = RATE.ebook > 0 ? RATE.ebook : 0.4;
            const eb = st.ebook || {};
            const elapsed =
                eb.state === 'reading' && d.segTarget ? Math.max(0, (d.segElapsed || 0) / 1000) : 0;
            parts.ebook = Math.max(0, Math.round((gap / perMin) * 60 * 1.04 - elapsed));
        }

        const pq = by.quiz;
        if (pq && !pq.skip && !pq.done) {
            const qz = st.quiz || {};
            const left = Math.max(1, (qz.total | 0) - (qz.done | 0) || 1);
            // 题数未知时按 6 题算（本课实测的卷子规模），交卷收尾给 25 秒
            const qn = ((qz.current && qz.current.qCount) | 0) || 6;
            const perPaper = qn * 12.5 + 12.5 + 25;
            parts.quiz = Math.round(left * perPaper);
        }

        let total = 0;
        Object.keys(parts).forEach((k) => (total += parts[k]));
        return { total, parts, basis, studyNeed };
    },

    /**
     * 给面板用的一行摘要（panel.renderPlan 的页脚）：哪段在跑、到第几个、还要多久。
     * @param {object} st store 状态
     * @returns {string} 用「 · 」连起来的短句；无 DOM / 存储副作用
     */
    statusLine(st) {
        const items = QSC.hud.items(st);
        const phases = QSC.hud.phases(items, st);
        const cur = phases.find((p) => p.state === 'run') || phases.find((p) => !p.skip && !p.done);
        const eta = QSC.hud.etaSec(phases, st);
        const bits = [];
        if (cur) bits.push(`${cur.label} ${QSC.hud.num(cur.score)}/${QSC.hud.num(cur.full)}`);
        if (st.phase === 'study' && (st.nodes || []).length) {
            const spd = (st.pass | 0) === 2 ? 1 : 2;
            const D = QSC.driver;
            const alive = D && D.aliveIndexes ? D.aliveIndexes(st) : (st.nodes || []).map((x, i) => i);
            const ord = Math.max(0, alive.indexOf(st.index | 0));
            bits.push(
                `第 ${ord + 1}/${alive.length || st.nodes.length} 个 · ` +
                    ((st.pass | 0) === 2 ? '复看轮' : `第 ${st.round | 0 || 1} 轮`) +
                    ` · ${spd} 倍速`
            );
        }
        if (eta.total) bits.push(`本课程学习结束还剩 ${QSC.hud.fmtEta(eta.total)}`);
        // 正在等的时候把「等什么」也带出去：面板上没有 HUD 那根会走的进度条
        const d = QSC.hud.d;
        if (st.active && d.segMode === 'wait' && d.msg) bits.push(d.msg);
        return bits.join(' · ');
    },

    /**
     * 时间文字：一律「x 小时 y 分钟」。
     *
     * 之前三小时往上只报整小时（怕假精度），但用户要的就是「本课程还剩 3 小时 42 分钟」
     * 这种能对表的数 —— 估得粗可以写在 basis 里，别把分钟藏起来。
     *
     * @param {number} sec 秒；0 或 <30 一律「不到 1 分钟」（估不准就别假装精确到秒）
     * @returns {string}
     */
    fmtEta(sec) {
        if (!sec || sec < 30) return '不到 1 分钟';
        const m = Math.round(sec / 60);
        const hh = Math.floor(m / 60);
        const r = m % 60;
        if (!hh) return r + ' 分钟';
        return hh + ' 小时' + (r ? ' ' + r + ' 分钟' : '');
    },

    /**
     * 分数/比例的统一写法：保留一位小数，null / NaN 给「—」。
     * @param {number|null|undefined} v
     * @returns {string}
     */
    num(v) {
        if (v == null || (typeof v === 'number' && isNaN(v))) return '—';
        const n = Math.round(v * 10) / 10;
        return String(n);
    },

    /**
     * 得分合计：只算这门课有满分的项，0/0 的项不参与。
     * @param {object} items items() 的结果
     * @returns {{have:number, full:number}} 都保留一位小数
     */
    sum(items) {
        let have = 0;
        let full = 0;
        ['login', 'study', 'ebook', 'quiz'].forEach((k) => {
            const it = items[k];
            if (!it || !it.full) return;
            full += it.full;
            have += it.score || 0;
        });
        return { have: Math.round(have * 10) / 10, full: Math.round(full * 10) / 10 };
    },

    /**
     * 当前这一步：一行动作 + 一条实时进度 + 最多三行计数。
     * @param {Array} phases phases() 的结果
     * @param {object} st store 状态
     * @param {object} items items() 的结果
     * @returns {{html:string, pct:(number|null), sub:string}} pct 为 null 时进度条整条隐藏（data-off=1）
     * 纯函数：只读 d，以及别的模块的只读旁证（QSC.ebook.netStats / QSC.record.status / QSC.awake.badge）。
     */
    current(phases, st, items) {
        const d = QSC.hud.d;
        const f = QSC.hud.fmt;
        const esc = QSC.hud.esc;
        const n = QSC.hud.num;

        if (d.done) return { html: esc(d.done), pct: null, sub: '' };

        const phase = st.active === false ? 'idle' : st.phase || 'study';

        // 没有在跑：别再报「第 1 轮 · 本轮 0:00」这种看起来像在跑的计数
        if (phase === 'idle') {
            const stopped = !!(st.stoppedAt || st.finishedAt);
            return {
                html: esc(d.msg || (stopped ? '上次运行已停止 · 点「开始学习」重开' : '准备中…')),
                pct: null,
                sub: '',
            };
        }

        if (phase === 'ebook') {
            const eb = st.ebook || {};
            const segDone = eb.segs | 0;
            const total = segDone + (eb.need | 0);
            const el = Math.max(0, d.segElapsed || 0);
            const tg = d.segTarget || eb.segTargetMs || 0;
            const head = eb.gap === 0 ? '已满分' : `第 ${segDone + 1}${total ? '/' + total : ''} 段`;
            const html = tg ? `${esc(head)} · 本段 <b>${f(el)}</b> / ${f(tg)}` : esc(head);
            const bits = [`已读 ${segDone} 段`];
            if (typeof eb.gap === 'number' && eb.gap > 0) bits.push(`剩 ${QSC.hud.num(eb.gap)} 分`);
            if (eb.popup === 'blocked') bits.push('无窗');
            const net = QSC.ebook && QSC.ebook.netStats ? QSC.ebook.netStats() : null;
            if (net && net.begin) bits.push(`记账 ${net.begin}/${net.cont}${net.pokes ? '·补' + net.pokes : ''}`);
            return { html, pct: tg ? (el / tg) * 100 : null, sub: bits.join(' · ') };
        }

        if (phase === 'quiz') {
            const qz = st.quiz || {};
            const el = Math.max(0, d.segElapsed || 0);
            const tg = Math.max(0, d.segTarget || 0);
            let html = esc(d.msg || '准备作业');
            let pct = null;
            if (d.segMode === 'wait') {
                html = esc(d.msg || '等待中');
                pct = tg ? (el / tg) * 100 : null;
            } else if (d.segMode === 'answer') {
                html = d.msg ? esc(d.msg) : `作答 <b>${el}/${tg}</b> 题`;
                pct = tg ? (el / tg) * 100 : null;
            }
            const bits = [`已交 ${qz.done | 0}/${qz.total | 0 || '?'} 份`];
            if (qz.gap != null) bits.push(`剩 ${n(qz.gap)} 分`);
            if (qz.lastSubmit && qz.lastSubmit.score != null) bits.push(`上一份 ${qz.lastSubmit.score} 分`);
            return { html, pct, sub: bits.join(' · ') };
        }

        // 课件阶段：动作行用播放页自己报的「播放中 x / y」，
        // 进度条在播放时跟视频走、不在播时退回「本轮打卡」进度
        const nodes = st.nodes || [];
        // 下标以状态为准：0 是合法下标，不能被 `||` 兜掉（复看轮就从 0 开始）
        const idx = typeof st.index === 'number' ? st.index | 0 : d.idx | 0;
        const watch = Math.max(0, (st.watchMs || 0) + (QSC.driver ? QSC.driver.localMs : 0));
        const thr = st.thresholdMs || 0;
        const gapLogin = st.loginGap | 0;
        const bits = [];
        // 还没读到任何状态时（课程页读失败那种），别硬报「第 1 轮 · 本轮 0:00」
        const hasState = nodes.length || typeof st.studyScore === 'number';
        if (!hasState) return { html: esc(d.msg || '准备中…'), pct: null, sub: '' };
        // 只数能播的：文字章节（简介 / 大纲）不参与循环，也就不该出现在「第几个」里
        const alive = QSC.driver && QSC.driver.aliveIndexes ? QSC.driver.aliveIndexes(st) : nodes.map((x, i) => i);
        const ord = Math.max(0, alive.indexOf(idx));
        if (nodes.length) bits.push(`第 ${ord + 1}/${alive.length || nodes.length} 个`);
        // 还剩几个「没看过的可播课件」：这个数就是还要进几次播放页
        if (alive.length) {
            let left = 0;
            alive.forEach((j) => {
                const r = QSC.driver && QSC.driver.ratioOf ? QSC.driver.ratioOf(st, nodes[j]) : -1;
                if (!(r >= (QSC.driver ? QSC.driver.SKIP_RATIO : 0.95))) left += 1;
            });
            if (left) bits.push(`还要 ${left} 个`);
        }
        const pass2 = (st.pass | 0) === 2;
        const spd = pass2 ? 1 : 2;
        bits.push(pass2 ? '第 2 轮 · 复看 1 倍速' : `第 ${st.round | 0 || 1} 轮 · ${spd} 倍速`);
        // 第二行：跳过 / 打卡 / 登录差 —— 这一行才是「为什么进度没动」的解释
        const bits2 = [];
        if (st.skips) bits2.push(`跳过 ${st.skips}`);
        // 打卡阈值只在「还得打卡」的时候才有意义：登录分已满时把 /16:25 省掉，
        // 否则这一行会被省略号切掉后面的「记账 / 不睡」
        bits2.push(thr && gapLogin > 0 ? `本轮 ${f(watch)}/${f(thr)}` : `本轮 ${f(watch)}`);
        // 登录分没满时把「还差几分」摆出来：它决定的正是这个阶段要打几次卡
        bits2.push(gapLogin > 0 ? `打卡 ${st.punches | 0}/差${gapLogin}` : `打卡 ${st.punches | 0}`);
        // 记账状态：平台那条学习记录还活着没有 —— 「学了半天没有记录」唯一能提前看见的地方
        if (QSC.record && QSC.record.log && QSC.record.log.firstAt) {
            const rec = QSC.record.status();
            const stale = rec.age > (QSC.record.STALE_MS || 175000);
            const liveMin = Math.floor((Date.now() - QSC.record.log.firstAt) / 60000);
            bits2.push(stale ? `记账 断${Math.max(0, Math.floor(rec.age / 60000))}分` : `记账 ${liveMin}分`);
        }
        // 第三行：反常状态（无视频 / 打不开 / 防睡）—— 单独一行，免得被第二行的省略号吃掉
        const bits3 = [];
        const brokenN = st.broken && typeof st.broken === 'object' ? Object.keys(st.broken).length : 0;
        // 无视频章节：标记过就不再进，摆出来是为了让人一眼看出「为什么 17 个只跑 15 个」
        const novidN = Math.max(0, nodes.length - alive.length - brokenN);
        if (novidN) bits3.push(`无视频 ${novidN}`);
        if (brokenN) bits3.push(`打不开 ${brokenN}`);
        // 防睡状态：持到 Web Lock 才显示（后台标签页不会被冻），没持到就什么都不写
        const awake = QSC.awake ? QSC.awake.badge() : '';
        if (awake) bits3.push(awake);
        return {
            html: esc(d.msg || '准备中…'),
            // 正在播的时候进度条跟视频走；等待时跟等待计时走；都不占就退回「本轮打卡」进度
            pct:
                d.segMode === 'wait' && d.segTarget
                    ? Math.min(100, ((d.segElapsed || 0) / d.segTarget) * 100)
                    : d.vPct != null
                      ? d.vPct
                      : gapLogin > 0 && thr
                        ? (watch / thr) * 100
                        : null,
            sub: [bits.join(' · '), bits2.join(' · '), bits3.join(' · ')].filter(Boolean).join('\n'),
        };
    },

    // ===== 六、渲染 =====
    /* paint() 兜异常、_paint() 干活：调一次就是整块牌子重算一遍（不做局部 diff，量小且不会错）。 */

    /**
     * 统一重绘入口：包一层 try —— HUD 自己出错绝不能拖住执行器跳页。
     * 副作用：只调 _paint()；异常时留一行 console.warn（问题看得见，但不上抛）。
     */
    paint() {
        try {
            QSC.hud._paint();
        } catch (e) {
            // 渲染出错不能让执行器跟着停，但也不能悄悄吞掉：留一行控制台痕迹
            try {
                console.warn('[chalk] HUD 渲染异常', e);
            } catch (e2) {
                /* 忽略 */
            }
        }
    },

    /**
     * 实际重绘：读 d 与各推导函数，把结果写进 refs 里的节点。
     * 副作用：改属性（data-state / data-collapsed / data-err / data-s / data-off）、
     *   写 textContent 与少量 innerHTML、设两根进度条的宽度。不带定时器，不读存储。
     */
    _paint() {
        const r = QSC.hud.refs;
        if (!r.hud || !r.chip) return;
        const d = QSC.hud.d;
        const st = d.st || {};

        const items = QSC.hud.items();
        const phases = QSC.hud.phases(items, st);
        const state = QSC.hud.stateOf(st);

        r.hud.setAttribute('data-state', state);
        r.hud.setAttribute('data-collapsed', QSC.hud.collapsed ? '1' : '0');
        r.hud.setAttribute('data-err', d.err ? '1' : '0');
        r.chip.textContent = { run: '进行中', done: '已完成', stop: '已停止', idle: '准备中' }[state] || '进行中';

        // 三段
        let running = null;
        phases.forEach((p) => {
            const row = r.rows[p.key];
            if (!row) return;
            row.root.setAttribute('data-s', p.state);
            row.nm.textContent = p.label;
            row.bar.style.width = p.pct.toFixed(1) + '%';
            row.sc.textContent = p.skip ? '—' : `${QSC.hud.num(p.score)}/${QSC.hud.num(p.full)}`;
            if (p.state === 'run') running = p;
        });

        // 右上角：还要多久
        const tracked = phases.filter((p) => !p.skip);
        const allDone = tracked.length > 0 && tracked.every((p) => p.done);
        const eta = QSC.hud.etaSec(phases, st);
        if (allDone) {
            r.eta.innerHTML = '<b>全部满分</b>';
        } else if (state === 'run' && eta.total) {
            r.eta.innerHTML = `还剩 <b>${QSC.hud.fmtEta(eta.total)}</b>`;
        } else if (state === 'stop' || state === 'done') {
            // 收工之后「还要多久」没意义了，改说这次花了多久
            const endedAt = st.finishedAt || st.stoppedAt || Date.now();
            const used = st.startedAt ? Math.max(0, (endedAt - st.startedAt) / 1000) : 0;
            // 半路停下的老状态可能已经放了一整天，这种就别报「用时」了
            r.eta.innerHTML = used > 60 && used < 6 * 3600 ? `用时 <b>${QSC.hud.fmtEta(used)}</b>` : '';
        } else if (tracked.length) {
            r.eta.innerHTML = `预计 <b>${QSC.hud.fmtEta(eta.total)}</b>`;
        } else {
            r.eta.textContent = '';
        }

        // 折叠时的摘要：正在跑的那段 + 它的分
        const cur = running || tracked.filter((p) => !p.done)[0] || tracked[0];
        r.mins.textContent = cur && !cur.skip ? `${cur.label} ${QSC.hud.num(cur.score)}/${QSC.hud.num(cur.full)}` : '';

        // 当前这一步
        const view = QSC.hud.current(phases, st, items);
        r.nowA.innerHTML = view.html;
        if (view.pct == null) {
            r.live.setAttribute('data-off', '1');
        } else {
            r.live.setAttribute('data-off', '0');
            r.liveBar.style.width = Math.max(0, Math.min(100, view.pct)).toFixed(1) + '%';
        }
        r.sub.textContent = view.sub || '';

        // 得分合计
        const s = QSC.hud.sum(items);
        const gapAll = Math.max(0, Math.round((s.full - s.have) * 10) / 10);
        r.score.innerHTML =
            s.full > 0
                ? `得分 <b>${QSC.hud.num(s.have)}</b>/${QSC.hud.num(s.full)}${gapAll > 0 ? ' · 还差 ' + QSC.hud.num(gapAll) : ''}`
                : '得分 —';
    },

    // ===== 七、对外接口（driver 调这些，HUD 只画） =====
    /* 每个方法末尾都落一次 paint()：执行器只负责说「现在是什么」，不负责什么时候重绘。 */

    /**
     * HTML 转义：只有要拼进 innerHTML 的字符串才用它（动作行、摘要）。
     * @param {*} v 任意值；null / undefined 当空串
     * @returns {string}
     */
    esc(v) {
        return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;',
        })[c]);
    },

    /**
     * 毫秒 → 「分:秒」。实现委托给 QSC.driver.fmtMs —— 播放页和 HUD 必须用同一个时长口径。
     * @param {number} ms
     * @returns {string}
     */
    fmt(ms) {
        return QSC.driver && QSC.driver.fmtMs ? QSC.driver.fmtMs(ms) : '0:00';
    },

    /**
     * 换课件：告诉 HUD「现在是第几个」。driver 每次进播放页 / 换节点时调。
     * @param {number} idx 节点下标（0 合法）
     * @param {object} [st] 最新状态，省略则沿用旧的
     * @param {string} [msg] 给动作行的提示；不给就直接重绘
     * 副作用：清掉收工状态；给了 msg 时走 msg()（它自己会重绘），否则 paint()。
     */
    node(idx, st, msg) {
        QSC.hud.d.idx = idx | 0;
        if (st) QSC.hud.d.st = st;
        QSC.hud.d.done = null;
        if (msg) QSC.hud.msg(msg);
        else QSC.hud.paint();
    },

    /**
     * 写动作行。执行器绝大多数进度都从这里进 HUD。
     * @param {string} text 一行短句
     * @param {boolean} [isErr] true 时按错误色画（hud[data-err="1"]）
     * 副作用：清掉视频进度（vPct）后重绘 —— 新动作行不该被上一格视频的进度条盖着。
     */
    msg(text, isErr) {
        QSC.hud.d.msg = String(text == null ? '' : text);
        QSC.hud.d.vPct = null;
        QSC.hud.d.err = !!isErr;
        QSC.hud.paint();
    },

    /**
     * 同步状态快照并重绘。driver 每个页面的 boot* 入口都会先调它。
     * @param {object} [st] store 状态
     * @param {object} [score] 调用方仍会传（driver 侧写的是 sync(st, score)）；HUD 不展示它，
     *   形参留着只为不改编调用点
     * 副作用：st.active 为真时摘掉「收工」标记（否则牌子会一直停在上一轮）+ paint()。
     */
    sync(st, score) {
        if (st) QSC.hud.d.st = st;
        // 新任务起跑（或者在同一个页面里重开）时把「收工」状态摘掉，否则牌子会一直停在上一轮
        if (st && st.active) QSC.hud.d.done = null;
        QSC.hud.paint();
    },

    /**
     * 资料阶段：本段的计时条。
     * @param {object} [st] store 状态
     * @param {number} [elapsed] 本段已过毫秒
     * @param {number} [target] 本段目标毫秒
     * @param {string} [msg] 动作行文字
     * 副作用：清掉 segMode（退出「等待」形态）+ paint()；收工状态下整段忽略。
     */
    segment(st, elapsed, target, msg) {
        if (QSC.hud.d.done) return;
        if (st) QSC.hud.d.st = st;
        QSC.hud.d.segMode = '';
        if (elapsed != null) QSC.hud.d.segElapsed = elapsed;
        if (target != null) QSC.hud.d.segTarget = target;
        if (msg) {
            QSC.hud.d.msg = msg;
            QSC.hud.d.err = false;
        }
        QSC.hud.paint();
    },

    /**
     * 作业阶段：等开考 / 等回执的倒计时 —— 语义与 waitTick 相同，留这个别名让 driver 读起来更直白。
     * @param {object} [st] / @param {number} [elapsed] / @param {number} [target] / @param {string} [msg]
     *   参数含义同 waitTick
     */
    quizWait(st, elapsed, target, msg) {
        QSC.hud.waitTick(st, elapsed, target, msg);
    },

    /**
     * 通用「等待中」：任何阶段的等待都从这里进 HUD。
     *
     * 为什么要有它：执行器大量时间花在「等」上（等播放器、等打卡入账、等资料结算、
     * 等开考、等交卷回执、等回执超时）。这些等待原先只在控制台里发生，界面上什么都不动，
     * 看起来就是脚本卡死了。现在统一成「动作行写清在等什么 + 进度条 + 10 秒以上带倒计时」。
     *
     * @param {object} [st] store 状态
     * @param {number} [elapsed] 已经等了多久（毫秒）
     * @param {number} [target] 预计等到多久（毫秒）；和 elapsed 一起算倒计时
     * @param {string} [label] 在等什么（「等播放器就绪」「等打卡入账」…）
     * 副作用：segMode='wait'、清 vPct（让进度条改跟等待计时走）+ paint()。
     */
    waitTick(st, elapsed, target, label) {
        const d = QSC.hud.d;
        if (d.done) return;
        if (st) d.st = st;
        d.segMode = 'wait';
        if (elapsed != null) d.segElapsed = elapsed;
        if (target != null) d.segTarget = target;
        if (label) {
            const left = Math.max(0, (target || 0) - (elapsed || 0));
            // 5 秒以内不显示倒计时：数字跳太快反而吵
            d.msg = left > 5000 ? `${label} · 还需 ${QSC.hud.fmt(left)}` : label;
            d.err = false;
        }
        // 上一格视频的进度会盖住等待条，这里让位
        d.vPct = null;
        QSC.hud.paint();
    },

    /**
     * 作业阶段：作答进度（第几题 / 共几题）。
     * @param {object} [st] store 状态
     * @param {number} [i] 当前题号（从 1 数）
     * @param {number} [total] 总题数
     * @param {string} [msg] 覆盖动作行的文字
     * 副作用：segMode='answer' + paint()；收工后忽略。
     */
    quizAnswer(st, i, total, msg) {
        if (QSC.hud.d.done) return;
        if (st) QSC.hud.d.st = st;
        QSC.hud.d.segMode = 'answer';
        if (i != null) QSC.hud.d.segElapsed = i;
        if (total != null) QSC.hud.d.segTarget = total;
        if (msg) {
            QSC.hud.d.msg = msg;
            QSC.hud.d.err = false;
        }
        QSC.hud.paint();
    },

    /**
     * 播放页每一拍：把视频真实进度写进 HUD（外加续播 / 自愈 / 接管的计数）。
     * @param {object} [st] store 状态
     * @param {number} localMs 本页累计观看毫秒；driver 仍会传，HUD 目前不显示它
     * @param {HTMLVideoElement} [video] 真在播的 video；没有就只重绘
     * 副作用：改 msg / vPct + paint()；每拍调一次，函数内不建定时器。
     */
    tick(st, localMs, video) {
        if (QSC.hud.d.done) return;
        if (st) QSC.hud.d.st = st;
        if (video && isFinite(video.duration) && video.duration > 0) {
            let text = `播放中 ${QSC.driver.fmtMs(video.currentTime * 1000)} / ${QSC.driver.fmtMs(
                video.duration * 1000
            )}`;
            // 真在 2 倍速跑就把速度亮出来：否则用户看进度条跑得飞快会以为出错了
            const spd = QSC.driver.progRate > 1.01 ? QSC.driver.progRate : 0;
            if (spd) text += ` · ${spd}×`;
            const s = QSC.player && QSC.player.stats ? QSC.player.stats() : null;
            if (s && (s.replays || s.stalls || s.adopted)) {
                if (s.replays) text += ` · 续${s.replays}`;
                if (s.stalls) text += ` 愈${s.stalls}`;
                if (s.adopted) text += ` 接${s.adopted}`;
            }
            QSC.hud.d.msg = text;
            QSC.hud.d.vPct = Math.max(0, Math.min(100, (video.currentTime / video.duration) * 100));
        }
        QSC.hud.paint();
    },

    /**
     * 课程页：任务在别的页面跑着（这一页只负责打卡）。
     * @param {object} [st] store 状态
     * 副作用：写死一句说明 + 清收工状态 + paint()。
     */
    idle(st) {
        if (st) QSC.hud.d.st = st;
        QSC.hud.d.msg = '课件在播放页运行中 · 本页用于打卡';
        QSC.hud.d.done = null;
        QSC.hud.paint();
    },

    /**
     * 收工 / 停止：这段文字既当动作行，也决定状态灯（stop 还是 done）。
     * @param {string} text 例如「全部完成」「已手动停止」
     * 副作用：重读一次 store（让收工帧带最新分数）+ paint()。
     */
    done(text) {
        QSC.hud.d.done = text;
        QSC.hud.d.msg = text;
        QSC.hud.d.st = QSC.store ? QSC.store.read() || QSC.hud.d.st : QSC.hud.d.st;
        QSC.hud.paint();
    },
};
