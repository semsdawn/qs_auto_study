/**
 * 面板样式：黑板/粉笔质感，Shadow DOM 内生效，不污染宿主页。
 *
 * 谁在用这份 QSC.css（两个使用方，改之前先确认改的是哪一边）：
 *   1. QSC.panel（panel.js）—— 课程详情板 + 成绩总览，两种视图共用同一个 .board 外壳，只换 innerHTML
 *   2. QSC.panel.mountNotice() —— 账号被平台静默时贴在左下角的 .notice 卡片
 * HUD 的样式不在这里：它自带一份（QSC.hud.css，见 hud.js），因为牌子是独立 shadow root。
 */
var QSC = (window.QSC = window.QSC || {});

QSC.css = `
/* ===== 一、变量与基调 ===== */
/* 整块板子的颜色/字体只在这里定义一次：换皮肤改这一段就够，下面的规则一律 var(--x)。
   不写成变量的只有两类：阴影与压暗用的 rgba(0,0,0,…)（叠加层，不是色板色），
   以及少数必须显式写回以压住兄弟规则的底色（见「分段进度条」那段的注释）。 */
:host {
    --board: #16211D;                       /* 黑板底色：面板主体、折叠球、风控卡片都取它 */
    --ink: #E9EDE4;                         /* 正文（粉笔白） */
    --ink-dim: rgba(233, 237, 228, .55);    /* 次要文字：meta、说明、按钮默认色 */
    --ink-faint: rgba(233, 237, 228, .3);   /* 最弱一档：区段标题、刻度、空态 */
    --chalk-y: #E6C36A;                     /* 黄 = 要点/进行中：CTA、ID 值、进行中的 tag */
    --chalk-g: #8FD3A8;                     /* 绿 = 已完成/满分 */
    --chalk-r: #EBA294;                     /* 红 = 异常：读不到数据、风控、零分条 */
    --chalk-b: #9DC4E4;                     /* 蓝 = 在修的课程、总览的「已完成」状态 */
    --chalk-p: #C3A6D8;                     /* 紫 = 分段条第 4 段（作业），与前三段分开 */
    --rule: rgba(233, 237, 228, .12);       /* 分隔线：虚线边框、分数格间隙的垫色 */
    --mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace;  /* 数字/ID 统一等宽 */

    /* 固定右下、z-index 取到 32 位有符号上限：面板要压在平台自己的浮层之上；
       bottom 留 96px 是不和平台右下角那组固定按钮（客服/返回顶部）叠在一起 */
    position: fixed;
    right: 26px;
    bottom: 96px;
    z-index: 2147483647;
    font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;
    color: var(--ink);
    -webkit-font-smoothing: antialiased;
}

/* ===== 二、reset ===== */
/* shadow root 里没有宿主页的全局 reset；面板又把 <button> 当图标和整行开关用，
   所以先把盒模型、标题/段落的默认外边距、按钮的 UA 底色一次抹平。
   影响范围只在这两个 shadow root 内（QSC.css 只装进面板与风控卡片）。 */
* { box-sizing: border-box; margin: 0; padding: 0; }

/* 按钮一律褪成「可点的文字」：底色/hover 由各自区块按需加，避免 UA 的灰底灰框 */
button {
    font: inherit;
    color: inherit;
    background: none;
    border: 0;
    cursor: pointer;
}

/* 只给键盘焦点画框（:focus-visible 而非 :focus）：鼠标点过的按钮不留一圈残留描边 */
button:focus-visible {
    outline: 1px solid rgba(230, 195, 106, .75);
    outline-offset: 2px;
}

/* ===== 三、动效抑制 ===== */
/* 系统里关掉动效时，只去掉入场动画和两根进度条的补间；终点值、显隐一律照旧 ——
   面板功能不依赖动画。这三条正好对应本文件仅有的三处动效。 */
@media (prefers-reduced-motion: reduce) {
    .board { animation: none; }
    .seg > span > i { transition: none; }
    .mod-bar > i { transition: none; }
}

/* ===== 四、黑板骨架 ===== */
/* .board 是面板唯一的外壳：课程详情与成绩总览共用它，靠整体替换内部 innerHTML 换视图
   （panel.render / renderOverview），所以这里只定壳的尺寸与质感。 */
.board {
    /* 定宽 360：最宽的一行是「课程名 + 三个 22px 窗口按钮」，再宽就是空白 */
    width: 360px;
    /* min() 取「720px」与「视口 82%」里小的那个：1080p 上封顶 720，
       768 高的笔记本上收到约 630，保证底部「开始学习」和状态条不被推出屏幕 */
    max-height: min(720px, 82vh);
    display: flex;
    flex-direction: column;
    background:
        radial-gradient(120% 80% at 15% 0%, rgba(255,255,255,.035), transparent 60%),
        var(--board);
    border: 1px solid rgba(233, 237, 228, .16);
    border-radius: 3px;
    box-shadow:
        0 18px 48px rgba(0, 0, 0, .48),
        0 2px 0 rgba(255, 255, 255, .04) inset;
    overflow: hidden;
    position: relative;
    animation: qs-in .22s ease-out;
}

/* 木框感：顶部一条细高光 */
.board::before {
    content: "";
    position: absolute;
    inset: 0 0 auto 0;
    height: 1px;
    background: linear-gradient(90deg, transparent, rgba(230, 195, 106, .5), transparent);
}

/* 入场：从下方 8px 推上来并微缩复位，0.22s —— 只求「这里有东西刚出现」；reduced-motion 里关掉 */
@keyframes qs-in {
    from { opacity: 0; transform: translateY(8px) scale(.98); }
    to   { opacity: 1; transform: none; }
}

/* ===== 五、面板头部 ===== */
/* .hd：课程名（楷体板书）+ 状态 chip + 分类/学时/学分 + 右上三个窗口按钮。 */
.hd {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 14px 14px 10px;
    border-bottom: 1px dashed var(--rule);
}

.titles { flex: 1; min-width: 0; }

.course {
    /* 楷体打头、宋体/Georgia 兜底：课程名当板书标题，和下面的等宽数字形成对照；
       平台自己的标题也是楷体，跟着走才不像外挂贴上去的 */
    font-family: "Kaiti SC", KaiTi, STKaiti, "楷体", "KaiTi_GB2312", "SimSun", "宋体", Georgia, serif;
    font-size: 18px;
    line-height: 1.3;
    letter-spacing: .02em;
    color: var(--ink);
    word-break: break-all;
}

.meta {
    margin-top: 6px;
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    color: var(--ink-dim);
}

/* chip 不按枚举写分支，而是直接把平台返回的中文状态塞进 data-s（panel 原样拼属性）：
   平台多一个新状态，这里最多少一档颜色，不会变成没样式的裸字 */
.chip {
    padding: 1px 7px;
    border-radius: 999px;
    border: 1px solid currentColor;
    font-size: 10px;
    line-height: 1.6;
    letter-spacing: .04em;
}
.chip[data-s="在修"]     { color: var(--chalk-y); }
.chip[data-s="已通过"]   { color: var(--chalk-g); }
.chip[data-s="未修"]     { color: var(--ink-faint); }
.chip[data-s="已完成"]   { color: var(--chalk-b); }

.sep { color: var(--ink-faint); }

.acts { display: flex; gap: 2px; flex-shrink: 0; }
.acts button {
    width: 22px; height: 22px;
    border-radius: 3px;
    color: var(--ink-dim);
    font-size: 14px;
    line-height: 1;
    display: grid;
    place-items: center;
    transition: background .15s, color .15s;
}
.acts button:hover { background: rgba(233, 237, 228, .1); color: var(--ink); }
.acts button[data-act="close"]:hover { background: rgba(235, 162, 148, .18); color: var(--chalk-r); }

/* ===== 六、分数三联 ===== */
/* .scores：总分 / 平时 / 期末。三列等分，格线靠 gap 露出的底色画，不用 border。 */
.scores {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    padding: 12px 14px;
    /* 1px 的 gap + 容器底色 = 两条 1px 竖线：比给每格加边框少算一次盒模型，三格仍等宽 */
    gap: 1px;
    background: var(--rule);
    border-bottom: 1px solid var(--rule);
}
.sc {
    background: var(--board);
    padding: 6px 2px;
    text-align: center;
}
.sc b {
    display: block;
    font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
    font-size: 26px;
    font-weight: 600;
    line-height: 1.1;
    color: var(--chalk-y);
    /* 等宽数字：刷新时 88.5 → 79.5 不会左右跳字 */
    font-variant-numeric: tabular-nums;
}
/* 三格顺序固定（总/平时/期末），颜色按位置给，不再额外加 class */
.sc:nth-child(2) b { color: var(--chalk-g); }
.sc:nth-child(3) b { color: var(--chalk-b); }
/* 空值「—」降到 20px 并置灰：没有的分数不该和真分数一样抢眼 */
.sc b[data-empty="1"] { color: var(--ink-faint); font-size: 20px; }
.sc span {
    display: block;
    margin-top: 3px;
    font-size: 10px;
    letter-spacing: .12em;
    color: var(--ink-dim);
}

/* ===== 七、通用区段 ===== */
/* .sec = 「区段标题 + 内容」的通用块，课程板与成绩总览共用；虚线分隔也是它自带的。 */
.sec { padding: 10px 14px; }
.sec + .sec { border-top: 1px dashed var(--rule); }

/* 会让位的区段：板子高度被 max-height 限死，只有它能吃掉剩余高度、由内部滚动条接管。
   min-height: 0 是关键 —— flex 子项默认 min-height:auto 会被内容撑住，滚动条就永远不出现 */
.sec-grow {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    padding-bottom: 6px;
}

.sec-title {
    font-size: 10px;
    letter-spacing: .16em;
    color: var(--ink-faint);
    text-transform: uppercase;
    margin-bottom: 7px;
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
}
/* 标题右侧拉一条细线到行尾：区段分割只靠这一笔，不用给整块加边框 */
.sec-title::after {
    content: "";
    flex: 1;
    height: 1px;
    background: var(--rule);
}

/* ===== 八、ID 行 ===== */
/* .ids/.id-row：课程 ID 点一下复制（panel.onClick 的 [data-copy] 分支）；
   hover 变底色，复制成功时 data-copied=1 把值染绿 1.1 秒。 */
.ids { display: grid; grid-template-columns: 1fr 1fr; gap: 5px 10px; }
.id-row {
    display: flex;
    align-items: baseline;
    gap: 6px;
    font-size: 11px;
    cursor: pointer;
    border-radius: 2px;
    padding: 1px 3px;
    margin: -1px -3px;
    transition: background .15s;
}
.id-row:hover { background: rgba(233, 237, 228, .07); }
.id-row i {
    font-style: normal;
    color: var(--ink-dim);
    flex-shrink: 0;
}
.id-row em {
    font-style: normal;
    font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
    color: var(--chalk-y);
    font-variant-numeric: tabular-nums;
    margin-left: auto;
}
.id-row[data-copied="1"] em { color: var(--chalk-g); }

/* ===== 九、成绩构成明细 ===== */
/* .mods/.mod：一项一行 = 名字 + 54px 细条 + 分数；列表自己滚动，不吃板子高度。 */
.mods {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    padding-right: 2px;
    /* 细滚动条要写两份：scrollbar-* 给 Firefox，::-webkit-scrollbar 给 Chromium */
    scrollbar-width: thin;
    scrollbar-color: rgba(233,237,228,.2) transparent;
}
.mods::-webkit-scrollbar { width: 5px; }
.mods::-webkit-scrollbar-thumb { background: rgba(233,237,228,.2); border-radius: 3px; }

.mod {
    display: grid;
    grid-template-columns: 1fr auto auto;
    align-items: center;
    gap: 8px;
    padding: 4px 0;
    font-size: 12px;
}
.mod-name { color: var(--ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mod-bar {
    width: 54px;
    height: 3px;
    border-radius: 2px;
    background: rgba(233, 237, 228, .13);
    overflow: hidden;
    align-self: center;
}
.mod-bar > i {
    display: block;
    height: 100%;
    background: var(--chalk-g);
    border-radius: 2px;
    transition: width .5s ease;
}
.mod[data-state="part"] .mod-bar > i { background: var(--chalk-y); }
.mod[data-state="zero"] .mod-bar > i { background: rgba(235, 162, 148, .8); }
.mod-score {
    font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
    font-size: 11px;
    color: var(--ink-dim);
    font-variant-numeric: tabular-nums;
    /* 固定最小宽度 + 右对齐：38/100 与 8/100 占同样位置，上下行的分数才对得齐 */
    min-width: 52px;
    text-align: right;
}
.mod-score b { color: var(--ink); font-weight: 600; }

/* ===== 十、主操作 ===== */
/* .cta：整个面板唯一的主按钮（开始/停止只换文案，样式不变）。 */
.cta { padding: 10px 14px 2px; }

.cta button {
    width: 100%;
    height: 36px;
    border-radius: 3px;
    border: 1px solid rgba(230, 195, 106, .5);
    background: rgba(230, 195, 106, .07);
    color: var(--chalk-y);
    font-size: 13px;
    letter-spacing: .2em;
    text-indent: .2em;
    transition: background .16s, border-color .16s;
}
/* 按钮文字已经说清了要发生什么（开始 / 停止），不再追加装饰性箭头：
   停止类动作配一个 → 只会让人以为是跳转 */
.cta button:hover {
    background: rgba(230, 195, 106, .18);
    border-color: var(--chalk-y);
}
.cta button:active { transform: translateY(1px); }
.cta button[data-busy="1"] { opacity: .55; pointer-events: none; }

/* ===== 十一、执行计划 ===== */
/* .plan*：三步怎么排（序号 + 名称 + 理由 + 右侧状态 tag），页脚那行和 HUD 共用一份摘要。 */
.plan { background: rgba(255, 255, 255, .015); }

.plan-list {
    list-style: none;
    display: flex;
    flex-direction: column;
}

/* 三列：序号定宽 14px、正文吃剩余宽度、tag 按内容自适应；align-items:start 让多行正文顶齐 */
.plan-list li {
    display: grid;
    grid-template-columns: 14px 1fr auto;
    gap: 8px;
    align-items: start;
    padding: 7px 0;
    border-bottom: 1px dashed rgba(233, 237, 228, .08);
}
.plan-list li:last-child { border-bottom: 0; padding-bottom: 2px; }

.plan-idx {
    font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
    font-size: 10px;
    line-height: 16px;
    text-align: right;
    color: var(--ink-faint);
}

.plan-body b {
    display: block;
    font-size: 12px;
    font-weight: 500;
    line-height: 16px;
    color: var(--ink);
}
.plan-body small {
    display: block;
    margin-top: 2px;
    font-size: 10px;
    line-height: 1.4;
    color: var(--ink-dim);
}

/* 登录分桥接说明：金左线把它标成「这一步的附加条件」，不是正文 */
.plan-sub {
    margin-top: 5px;
    padding-left: 7px;
    border-left: 1px solid rgba(230, 195, 106, .45);
    font-size: 10px;
    line-height: 1.5;
    color: var(--chalk-y);
}

/* tag 不换行：宁可正文折行，也别让「进行中」裂成两行 */
.plan-tag {
    font-size: 9px;
    letter-spacing: .08em;
    color: var(--ink-faint);
    border: 1px solid var(--rule);
    border-radius: 2px;
    padding: 1px 5px;
    white-space: nowrap;
}

/* 正在跑的那一步：和 HUD 上「进行中」同一套颜色 */
.plan-tag[data-run="1"] {
    color: var(--chalk-g);
    border-color: rgba(143, 211, 168, .45);
}

.plan-empty {
    font-size: 11px;
    line-height: 1.5;
    color: var(--ink-faint);
}

.plan-foot {
    margin-top: 8px;
    font-size: 9px;
    letter-spacing: .1em;
    color: var(--ink-faint);
}

/* ===== 十二、底部状态条 ===== */
/* .ft：同步状态点 + 视图切换 / 重新抓取；.grow 把右侧按钮顶到右边。 */
.ft {
    padding: 8px 14px 11px;
    border-top: 1px dashed var(--rule);
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 10px;
    color: var(--ink-faint);
}
/* dot 四态：默认绿=已同步；data-err 红=读失败；data-idle 灰=还没读；data-busy 黄且呼吸=请求中 */
.ft .dot { width: 5px; height: 5px; border-radius: 50%; background: var(--chalk-g); }
.ft .dot[data-err="1"] { background: var(--chalk-r); }
.ft .dot[data-idle="1"] { background: var(--ink-faint); }
.ft .dot[data-busy="1"] { background: var(--chalk-y); animation: qs-pulse 1s infinite; }
@keyframes qs-pulse { 50% { opacity: .3; } }
.ft .grow { flex: 1; }
.ft button {
    color: var(--chalk-y);
    font-size: 10px;
    letter-spacing: .08em;
    padding: 2px 6px;
    border-radius: 2px;
}
.ft button:hover { background: rgba(230, 195, 106, .14); }

/* ===== 十三、折叠球 ===== */
/* .ball：面板收起后的圆形入口，中间的总分由 panel.syncBall 写进 innerHTML。 */
.ball {
    display: none;
    width: 60px;
    height: 60px;
    border-radius: 50%;
    background: var(--board);
    border: 1px solid rgba(233, 237, 228, .2);
    box-shadow: 0 10px 28px rgba(0, 0, 0, .45);
    place-items: center;
    cursor: pointer;
    transition: transform .2s;
}
.ball:hover { transform: scale(1.06); }
.ball b {
    font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
    font-size: 20px;
    font-weight: 600;
    color: var(--chalk-y);
    font-variant-numeric: tabular-nums;
}
.ball u {
    display: block;
    font-size: 8px;
    letter-spacing: .1em;
    color: var(--ink-dim);
    text-decoration: none;
    text-align: center;
    margin-top: -1px;
}

/* ===== 十四、关闭后的圆点 ===== */
/* .tab：关掉面板后唯一还留着的东西（22px 黄点），点它重新展开。 */
.tab {
    display: none;
    width: 22px;
    height: 22px;
    border-radius: 50%;
    background: var(--chalk-y);
    box-shadow: 0 4px 14px rgba(0, 0, 0, .4);
    cursor: pointer;
}

/* ===== 十五、三态切换 ===== */
/* expanded / collapsed / closed 三种形态常驻同一个 shadow root，只靠 data-state 显隐：
   面板不反复 append/remove，换形态时滚动位置和手上的数据都不会丢。
   默认全隐藏，再按状态点亮其中一种。 */
.board[data-state="collapsed"], .board[data-state="closed"],
.ball[data-state="expanded"], .ball[data-state="closed"],
.tab[data-state="expanded"], .tab[data-state="collapsed"] { display: none; }

.ball[data-state="collapsed"] { display: grid; }
.tab[data-state="closed"] { display: block; }

/* ===== 十六、错误态 ===== */
/* .fail：课程页/成绩接口读不到时的红字（renderError 与总览的空态都复用它）。 */
.fail {
    padding: 18px 14px;
    font-size: 12px;
    color: var(--chalk-r);
    line-height: 1.6;
}
.fail small { display: block; color: var(--ink-faint); margin-top: 6px; font-size: 10px; }

/* ===== 十七、风控静默卡片 ===== */
/* .notice：/FrozenAccount 静默页上唯一能说话的地方（panel.mountNotice 单独挂一个 host）。
   这一页没有课程也没有成绩，所以红边 + 感叹号 + 倒计时文字就是全部内容。 */
.notice {
    width: 300px;
    display: flex;
    gap: 10px;
    padding: 12px 13px;
    background: var(--board);
    border: 1px solid rgba(235, 162, 148, .45);
    border-radius: 3px;
    box-shadow: 0 14px 36px rgba(0, 0, 0, .45);
    animation: qs-in .22s ease-out;
}
.notice > i {
    flex: 0 0 auto;
    width: 18px;
    height: 18px;
    margin-top: 1px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    font-style: normal;
    font-size: 11px;
    font-weight: 700;
    color: var(--board);
    background: var(--chalk-r);
}
.notice-body { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.notice-body b {
    font-family: "Kaiti SC", KaiTi, STKaiti, "楷体", "SimSun", "宋体", Georgia, serif;
    font-size: 13px;
    font-weight: 600;
    letter-spacing: .02em;
    color: var(--chalk-r);
}
.notice-body span { font-size: 11px; line-height: 1.6; color: var(--ink-dim); }

/* ===== 十八、成绩总览骨架 ===== */
/* .ov-*：一次读完全部学期后的列表视图；复用 .board 外壳、.sec 和 .ft，只多自己的滚动区。 */
.ov-intro {
    padding: 12px 14px 6px;
    font-size: 11px;
    line-height: 1.7;
    color: var(--ink-dim);
}
/* 读取中那颗会呼吸的黄点：一次要串几十个请求，不闪一下用户会以为界面卡死 */
.ov-intro .dot {
    display: inline-block;
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: var(--chalk-y);
    animation: qs-pulse 1s infinite;
    vertical-align: middle;
}

.ov-sum {
    padding: 9px 14px;
    border-bottom: 1px dashed var(--rule);
    font-size: 11px;
    line-height: 1.6;
    color: var(--ink-dim);
}
.ov-sum b {
    font-family: var(--mono);
    color: var(--ink);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
}
.ov-sep { color: var(--ink-faint); padding: 0 5px; }

/* 总览的滚动容器：和 .sec-grow 同理，min-height:0 才滚得起来 */
.ov-body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    scrollbar-width: thin;
    scrollbar-color: rgba(233, 237, 228, .2) transparent;
}
.ov-body::-webkit-scrollbar { width: 5px; }
.ov-body::-webkit-scrollbar-thumb { background: rgba(233, 237, 228, .2); border-radius: 3px; }

.ov-sec { padding: 11px 14px 12px; }
.ov-sec + .ov-sec { border-top: 1px dashed var(--rule); }
.ov-sec .sec-title em {
    font-style: normal;
    letter-spacing: .04em;
    text-transform: none;
    color: var(--chalk-b);
}
/* 空态与「还有 N 门没列出来」这类尾注：都用最弱一档灰，只占一行 */
.ov-empty,
.ov-note {
    font-size: 11px;
    line-height: 1.6;
    color: var(--ink-faint);
    padding: 2px 0;
}

/* 当前学期标题可点：收起后「未满分」那段一次多看 3 门（panel.ov.curCollapsed）。
   整行当按钮用，所以这里显式去掉按钮的居中与换行，让内部 .sec-title 保持自己的排版 */
.ov-toggle {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    text-align: left;
    margin-bottom: 2px;
}
.ov-toggle .sec-title { flex: 1 1 auto; margin-bottom: 0; }
.ov-toggle:hover .sec-title { color: var(--ink-dim); }
.ov-toggle .reg-caret { flex: 0 0 auto; }

/* 每门课右下角的「开始学习」：19px 高的小按钮，必须 nowrap —— 宁可行内文字省略，
   也别让它折成两行把 .crs 撑高 */
.crs-sub .go {
    flex: 0 0 auto;
    height: 19px;
    padding: 0 7px;
    border-radius: 2px;
    border: 1px solid rgba(230, 195, 106, .45);
    background: rgba(230, 195, 106, .06);
    color: var(--chalk-y);
    font-size: 10px;
    line-height: 17px;
    letter-spacing: .04em;
    white-space: nowrap;
    transition: background .15s, border-color .15s;
}
.crs-sub .go:hover { background: rgba(230, 195, 106, .2); border-color: var(--chalk-y); }
.crs-sub .go:active { transform: translateY(1px); }

/* ===== 十九、课程行（成绩总览） ===== */
/* 一门课 = 一条 100 分刻度线：课程名 + 平时分 + 分段条 + 一行 meta / tag / 按钮。 */
.crs { padding: 6px 0 7px; }
.crs + .crs { border-top: 1px solid rgba(233, 237, 228, .06); }

.crs-hd { display: flex; align-items: baseline; gap: 8px; }
.crs-name {
    flex: 1 1 auto;
    min-width: 0;
    font-size: 12px;
    color: var(--ink);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
/* 平时分大字：等宽 + tabular-nums，竖着扫一列数字时位数才对得齐 */
.crs-total {
    font-family: var(--mono);
    font-size: 15px;
    font-weight: 600;
    line-height: 1;
    font-variant-numeric: tabular-nums;
}
.crs[data-state="open"] .crs-total { color: var(--chalk-b); }
.crs[data-state="done"] .crs-total { color: var(--chalk-g); }
.crs[data-state="todo"] .crs-total { color: rgba(233, 237, 228, .5); }

/* ===== 二十、分段进度条 ===== */
/* 平时分（0~100）按计分项切段：段宽 = 该项满分占比，段内填充 = 该项达成率，段色区分项目。
   这两个值都由 panel.ovBar() 写在行内样式上（flex-grow / width），CSS 只管形状与配色，
   所以段数从 4 项变 3 项、或退化成「标准四项估算」时，这里一行都不用改。 */
.seg {
    display: flex;
    /* 1px 缝 + overflow 裁切：段与段之间自然出现刻度缝，不必给每段加边框 */
    gap: 1px;
    height: 7px;
    margin: 7px 0 6px;
    border-radius: 1px;
    overflow: hidden;
}
.seg > span {
    position: relative;
    /* flex-basis 归零 + 行内 flex-grow(=该项满分) = 段宽由分值占比决定，这是整条进度条的核心：
       面板只写 flex-grow 不写 width，满分变了、段数变了都不用回头改 CSS。
       position:relative 给段内那根填充条的定位与裁切做锚 */
    flex-basis: 0;
    background: rgba(0, 0, 0, .3);
}
/* 段内填充：宽度 = 达成率（行内 width），从 0 起手 —— 数据到位的瞬间有一次 0.45s 的生长 */
.seg > span > i {
    display: block;
    height: 100%;
    width: 0;
    transition: width .45s ease;
}
/* data-i 是段序号（panel 取 i % 4）：登录蓝 / 课件绿 / 资料黄 / 作业紫，顺序本身就是图例 */
.seg > span[data-i="0"] > i { background: var(--chalk-b); }
.seg > span[data-i="1"] > i { background: var(--chalk-g); }
.seg > span[data-i="2"] > i { background: var(--chalk-y); }
.seg > span[data-i="3"] > i { background: var(--chalk-p); }
/* 一项完全没动：整段垫一层淡红 —— 只剩暗底时看不出「这里缺了一整块」 */
.seg > span[data-st="zero"] { background: rgba(235, 162, 148, .16); }
/* 只拿了一部分的项：没填到的那截打 45° 斜纹（0~3px 黄、3~6px 透明 = 3px 一个齿），
   缺口一眼看得见，又不会和「满」「零」混淆。
   底色必须显式写回 rgba(0,0,0,.3)：下面 .seg-std / .seg-off 的更深底色会漏上来 */
.seg > span[data-st="part"] {
    background-color: rgba(0, 0, 0, .3);
    background-image: repeating-linear-gradient(45deg, rgba(230, 195, 106, .3) 0 3px, transparent 3px 6px);
}
/* 没有明细的课：段长按平台标准四项（登录 15 / 课件 35 / 资料 25 / 作业 25）估，
   四项内按总达成率平铺。整条降透明度 + 底色深一档 =「这是估的」；红也比实测那档淡（.12 vs .16）。
   最后一条必须重复声明：[data-st="zero"] 的特异性更高，不重复就压不住实测那条红 */
.seg-std { opacity: .82; }
.seg-std > span { background: rgba(0, 0, 0, .34); }
.seg-std > span[data-st="zero"] { background: rgba(235, 162, 148, .12); }
/* 压根不设平时分的课：整条只剩形状（极浅灰底），一眼看出「不是分低，是没有分」；
   同样得把 zero 的淡红再压回灰一次 */
.seg-off { opacity: 1; }
.seg-off > span { background: rgba(233, 237, 228, .07); }
.seg-off > span[data-st="zero"] { background: rgba(233, 237, 228, .07); }

.crs-sub {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 10px;
    color: var(--ink-dim);
}
/* 行内三段：meta 文字吃剩余宽度（省略号收尾），tag 与按钮 nowrap 不缩 */
.crs-sub .t {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.crs-sub em {
    font-style: normal;
    font-family: var(--mono);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
}
.crs-sub em[data-k="gap"] { color: var(--ink-faint); }
.crs-sub em[data-k="gain"] { color: var(--chalk-y); }
.crs-sub em[data-k="idle"] { color: var(--ink-faint); }

/* ===== 二十一、学期折叠 ===== */
/* .reg*：「全部学期」分组，每组一个可点标题（门数 / 均分 / 在修）+ 展开后的紧凑课表。 */
.reg { display: flex; flex-direction: column; }
.reg-hd {
    display: flex;
    align-items: baseline;
    gap: 8px;
    width: 100%;
    padding: 7px 0;
    text-align: left;
    border-top: 1px dashed rgba(233, 237, 228, .07);
}
.reg > .reg-hd:first-child { border-top: 0; }
.reg-name {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    align-items: baseline;
    gap: 6px;
    font-size: 11px;
    color: var(--ink);
    transition: color .15s;
}
.reg-hd:hover .reg-name { color: var(--chalk-y); }
.reg-name i {
    font-style: normal;
    font-size: 9px;
    line-height: 1.5;
    padding: 0 3px;
    color: var(--chalk-b);
    border: 1px solid rgba(157, 196, 228, .4);
    border-radius: 2px;
}
.reg-meta {
    font-family: var(--mono);
    font-size: 10px;
    color: var(--ink-faint);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
}
.reg-caret {
    width: 10px;
    text-align: right;
    font-family: var(--mono);
    font-size: 11px;
    color: var(--ink-faint);
}
/* 展开后的课表缩进一格 + 左侧竖线：一眼看出这些课属于上面那个学期 */
.reg-body {
    padding: 2px 0 8px 10px;
    margin-left: 1px;
    border-left: 1px solid rgba(233, 237, 228, .12);
}
/* 学期展开后的紧凑行：只给名字 + 平时分，不画分段条（一屏要看十几门） */
.crs-mini {
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 3px 0;
    font-size: 11px;
}
.crs-mini-name {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--ink-dim);
}
.crs-mini-score {
    font-family: var(--mono);
    font-size: 11px;
    color: var(--ink);
    font-variant-numeric: tabular-nums;
}
.crs-mini[data-state="open"] .crs-mini-score { color: var(--chalk-b); }
.crs-mini[data-state="done"] .crs-mini-score { color: var(--chalk-g); }
.crs-mini[data-state="todo"] .crs-mini-score { color: var(--ink-faint); }

/* ===== 二十二、响应式 ===== */
/* 本文件没有宽度断点：面板是定宽 360 的浮层，不随视口变宽，只在「高矮」上让位 ——
   就靠 .board 的 max-height: min(720px, 82vh) 一条。真正跟视口走的是 HUD
   （hud.js 里 .wrap 的 max-width: 46vw）。以后要加窄屏适配，@media 从这一行往下写。 */
`;
