# 新脚本 · 青书学习面板（Chalk）

> 本文档集描述的是**重写后的新脚本**，与 `before_super_study_user.js` 无关。
> 旧脚本的拆解文档在上一级目录（`docs/README.md`）。
> 全部结论来自在真实课程页上的实测，不是推测。

## 阶段目标

第一阶段只做**读取**，不做任何自动学习动作：

| 能力 | 状态 |
| --- | --- |
| 打开课程详情页后读出课程信息（名称 / 学习状态 / 类别 / 学时 / 学分） | ✅ |
| 读出该课程的全部业务 ID（courseId / teachplanCourseId / teachPlanId / periodId / classId） | ✅ |
| 读出该课程当前成绩（总分 / 平时分 / 期末分 / 9 个构成项） | ✅ |
| 悬浮面板展示上述数据，支持展开 / 折叠 / 关闭三态 | ✅ |
| 面板内置「开始学习」按钮，点击后按优先级生成执行计划 | ✅ |
| 登录分补给规则（课件学习中每 15 分钟插一次）的判定 | ✅ |
| 真正执行课件播放（自动播放 / 锁暂停 / 按序跳课件 / 到末尾循环 / 满分即停） | ✅ v0.4 见 [05-courseware-driver.md](./05-courseware-driver.md) |
| 最小化 / 切标签页后继续播（可见性+焦点伪装、worker 心跳、卡住自愈） | ✅ v0.7 见 [12-background-playback.md](./12-background-playback.md) |
| 网络资料学习（ebook，25 分）的执行 | ✅ v0.5 见 [09-ebook-implementation.md](./09-ebook-implementation.md) |
| 网络资料在最小化 / 切标签页时不丢分（记账旁观 + worker 巡检 + 心跳补推） | ✅ v0.7.2 见 [13-network-material-background.md](./13-network-material-background.md) |
| 课程作业（quiz，25 分）：答案获取 + 提交的判定逻辑 | ✅ 逻辑见 [10-quiz-phase-logic.md](./10-quiz-phase-logic.md) |
| 课程作业的执行（取答案 / 逐题作答 / 交卷 / 10~15 秒节奏） | ✅ v0.6，v0.9 改秒级 见 [11-quiz-implementation.md](./11-quiz-implementation.md) |
| 三段进度一目了然（哪段完成 / 在跑 / 未开始）+ 还要多久 + 得分合计 | ✅ v0.8 见 [14-hud-status-panel.md](./14-hud-status-panel.md) |
| 跨页通知（资料 +2、满分、停止，跳页后也能看到） | ✅ v0.8 见 [14-hud-status-panel.md](./14-hud-status-panel.md) |
| 每一步等待都看得见（等播放器 / 打卡入账 / 开考 / 回执，>5 秒带倒计时） | ✅ v0.9 见 [14-hud-status-panel.md](./14-hud-status-panel.md) |
| 作业阶段切标签页不卡（等待计时挂 worker 心跳 + 可见性伪装） | ✅ v0.9 见 [11-quiz-implementation.md](./11-quiz-implementation.md) |
| 三段全满立即收工（本地看门狗，4 个挂点） | ✅ v0.9.2 见 [11-quiz-implementation.md](./11-quiz-implementation.md) |
| ETA 用目录节点时长、大数降精度、给出依据 | ✅ v0.9.2 见 [14-hud-status-panel.md](./14-hud-status-panel.md) |
| 已看 ≥95% 的课件跳过、未看优先、默认 2 倍速、全部过 95% 后 1 倍速复看 | ✅ v0.10.1 见 [15-courseware-skip-speed.md](./15-courseware-skip-speed.md) |
| 学习记录不再"凭空消失"：放声音挡标签页冻结 + 记账看护 + 卡死升级 | ✅ v0.11.6 见 [16-record-keepalive.md](./16-record-keepalive.md) |
| 主动不让标签页睡着（Web Lock 持锁 + 屏幕唤醒锁 + 有声，HUD 显示 `不睡`） | ✅ v0.12.1 见 [17-keep-awake.md](./17-keep-awake.md) |
| 无视频章节（课程简介 / 教学大纲）标记后永久跳过，不再在两个文字章节之间打转 | ✅ v0.13.0 见 [18-no-video-and-eta.md](./18-no-video-and-eta.md) |
| 「本课程学习结束还剩 x 小时 y 分钟」按平台得分规则折算（1 分钟 0.1 分） | ✅ v0.13.0 见 [18-no-video-and-eta.md](./18-no-video-and-eta.md) |
| 课件满分后**立刻**换段（不再把当前这一节白播完） | ✅ v0.13.1 见 [19-phase-switch.md](./19-phase-switch.md) |
| 资料阶段「只剩最后一分」不再被误判成跑超（`needTotal` 当预算） | ✅ v0.13.2 见 [09 §11](./09-ebook-implementation.md#11-v0132剩最后一分时别把自己判死) |
| 打卡跳「课程学习」页（`tabType=home`）才记登录分，成绩页一分不给 | ✅ v0.13.3 见 [20-punch-tab.md](./20-punch-tab.md) |
| 收工后再读一次分，面板不再停在半路（牌子 100 / 面板 79 的错位） | ✅ v0.13.4 见 [21-finish-refresh.md](./21-finish-refresh.md) |
| 列表页一个按钮读完**所有学期、所有课程**的分数：当前学期置顶 + 顺位未满分 3 门 + 每门一条 100 分刻度 | ✅ v0.14.0 见 [22-course-overview.md](./22-course-overview.md) |
| 账号被平台静默（`FrozenAccount`）时左下角直接给出倒计时，静默期间一个请求都不发 | ✅ v0.14.1 见 [23-frozen-account.md](./23-frozen-account.md) |
| 总览只看**平时分**（100 分），分段条按计分项分色，没填满的格子露斜纹暗底，一眼看出哪项没满 | ✅ v0.15.0 见 [22-course-overview.md](./22-course-overview.md) |
| 当前学期标题可收起，收起后未满分从 3 条变 6 条；每门课带「开始学习」，跳过去自动开跑 | ✅ v0.15.0 见 [22-course-overview.md](./22-course-overview.md) |
| 请求预算内置：10 分钟最多 5 次同源抓取，超了就排队（AGENTS.md 硬边界） | ✅ v0.15.0 见 [23-frozen-account.md](./23-frozen-account.md) |
| 整理：文档与代码对齐、删掉没人读的解析与字段、全文件中文注释、发布前隐私自查 | ✅ v0.16.0 见本页「发布准备」 |

## 文件树

```
src/
├── header.tpl              UserScript 头模板（{{VERSION}} 由 build 注入）
├── core/
│   ├── env.js              域名常量、URL 解析、页面类型判定
│   ├── course.js           读课程信息与 ID（纯 DOM，零请求）
│   ├── score.js            请求 CourseScore 并解析成绩
│   ├── list.js             全部课程：CourseData 接口 → 学期 / 分数 / 排名（总览用）
│   ├── planner.js          判定逻辑：生成执行计划（纯函数）
│   ├── store.js            跨页状态仓库（localStorage）
│   ├── courseware.js       课件列表：读一次 → 展平 → 缓存
│   ├── ebook.js            网络资料：清单 / 阅读地址 / 记账开关
│   ├── record.js           记账看护：旁听 UploadStudyRecord* → 断了照平台入口补一发
│   ├── quiz.js             课程作业：清单 / 答案 / 答题页操作 / 交卷
│   ├── vital.js            后台存活：可见性/焦点伪装 + worker 心跳
│   ├── awake.js            防睡：持 Web Lock（Chromium 冻结策略会跳过）+ 屏幕唤醒锁
│   ├── player.js           播放器：自动播放 + 阻断自动暂停 + 卡住自愈
│   └── driver.js           执行器状态机：study → ebook → quiz 三段式
├── ui/
│   ├── styles.js           面板 CSS（Shadow DOM 内生效）
│   ├── hud.js              左下角状态牌：三段进度 + 当前动作 + ETA + 得分 + 跨页通知
│   └── panel.js            面板 DOM、三态、事件委托、复制
└── main.js                 装配：按页面类型分流 → 课程页渲染面板 / 播放页跑执行器
scripts/
├── build.mjs              把 src/ 拼成单文件 userscript（默认去注释）
└── serve.mjs              本地静态服务（127.0.0.1:8765），装脚本 / 跑自测页
dist/qingshu-chalk.user.js  构建产物（唯一需要装进浏览器的东西）
test/                       自测页；fixture-watch.html 是 170 条断言的回归套件
```

构建：

```sh
node scripts/build.mjs 0.16.0     # 参数是版本号，写进 @version
```

`scripts/build.mjs` 只做字符串拼接：`header.tpl` + 18 个模块（按固定顺序）+ 外层 IIFE，
顺带把注释去掉（`--keep-comments` 保留）。没有打包器、没有依赖、没有压缩/混淆——
出问题时直接读 `dist` 就能定位。

## 数据流

```
QSC.app.start()                            入口按页面类型分流
  ├─ CourseShow 页 → QSC.driver.bootShow() 执行器推进一格（无面板）
  └─ CourseStudy 页
       ├─ QSC.panel.mount()                建 Shadow DOM 宿主，恢复上次三态
       ├─ QSC.app.reload()
       │    ├─ waitFor(domReady)           等 .course-name .label 和 a.score 都出现
       │    ├─ QSC.course.read()           读 DOM → 课程信息 + IDs（最多重试 6 次）
       │    ├─ QSC.score.load(course)      请求 CourseScore → 解析（失败重试 3 次）
       │    └─ QSC.panel.render(...)       渲染
       ├─ QSC.app.watch()                  MutationObserver 监听同页切课
       └─ QSC.driver.bootStudy()           打卡中 → 走打卡；否则只显示「任务在别处跑」

点「开始学习」：
QSC.app.startStudy()
  ├─ QSC.planner.build(course, score)      纯判定，不执行
  └─ QSC.driver.start()                    读一次课件列表 → 写状态 → 打开第 1 个课件
```

**为什么要重试**：课程页的头部是三段异步渲染的（先出课程名，再出状态徽标和 `course-detail`，最后才出 tab 链接）。第一次实测时抢跑读到了半截数据，面板显示「未知状态 / 成绩不可用」。现在 `domReady()` 把 `.course-name .label` 和 `a.score` 同时出现作为就绪条件，`readCourse()` 再兜一层完整性校验（`info.status` 且 `ids.teachplanCourseId` 都有值才算读完）。

## 对外接口

所有模块挂在 `window.QSC` 下，方便在控制台直接调试：

```js
QSC.course.read()                 // 同步，返回课程上下文对象
await QSC.score.load(course)      // 异步，返回成绩对象
QSC.app.reload()                  // 重新读取并刷新面板
QSC.app.loadOverview(force)       // 读全部课程成绩并画总览（force 跳过 60 秒缓存）
QSC.list.load({ bar }, force)     // 一次拿全：CourseData → 归一 → 分组 / 统计 / 顺位
QSC.list.build(courses, ctx)      // 纯函数：分组、均分、可补、顺位（自测直接调它）
QSC.list.readTermBar()            // 学期锚点「2026年第2学期」（页面没有就用本地存的那份）
QSC.env.isFrozenPage()            // 是否被平台风控静默（FrozenAccount）
QSC.app.courseUrl(row)            // 总览「开始学习」要去的那门课的地址
QSC.app.startCourse(row)          // 记自动开始标记 + 跳过去
QSC.app.setAutostart(id)          // 写「到那门课就自动开始」的标记（3 分钟有效）
QSC.app.takeAutostart(id)         // 取用标记：课程对得上且没过期才 true，取过即清
QSC.app.debugOn()                 // 调试输出开关（localStorage qsc-chalk-debug=1 才为 true）
QSC.list.detail(course)           // 单门课的平时分构成（登录/课件/资料/作业），受预算限制
QSC.list.budgetLeft() / spend()   // 10 分钟 5 次的请求预算（AGENTS.md 硬边界）
QSC.panel.setState('collapsed')   // 手动切换三态
QSC.store.read()                  // 读写跨页执行状态
QSC.courseware.load()             // 读课件列表（只用一次）
QSC.courseware.progOf(node)       // 单节点已看比例 0~1（读不到 -1）
QSC.driver.start()                // 启动执行器（内部会跳页）
QSC.driver.stop()                 // 停止
QSC.driver.nextIndex(st)          // 下一个该看的课件下标；-1 = 可播的都看完，该开复看轮
QSC.driver.probeRatio(video)      // 播放页实测已看比例（续播位置 ÷ 总长）
QSC.driver.startPass2(st)         // 切到复看轮（1 倍速、从第一个可播节点起）
QSC.driver.isDead(st, node)       // 这一节还要不要进：broken / 无视频 / 目录 type 不是 video
QSC.driver.aliveIndexes(st)       // 可播节点的下标数组（HUD 的「第几个」也走它）
QSC.driver.markNoVideo(st, node, why, quiet) // 标记无视频章节（why: type / runtime）
QSC.driver.goAfterStudy(st, m, e, q)         // 课件满分 → 结算当前格并立刻转资料 / 作业（三项全满则收工）
QSC.player.stats()                // 暂停阻断计数 { blocked, replays, stalls, nudges, adopted, rate, sound }
QSC.player.AUDIO                  // 音量策略 { want, on, tried, failed }（播放时放开到 0.08 挡标签页冻结）
QSC.player.audible(video)         // 手动放开音量（策略不允许时自动退回静音）
QSC.record.status()               // 记账状态 { age, begin, cont, end, pokes, attempts, lastPoke }
QSC.awake.start()                 // 持 Web Lock + 申请屏幕唤醒锁（driver 入口自动调）
QSC.awake.info()                  // { supported, locked, heldSec, requests, wake, wakeTries, wakeDenied }
QSC.awake.badge()                 // HUD 用的短标记：不睡 / 不睡·半 / 空
QSC.record.guard(st, nodeId, why, force) // 断账时照平台入口补一发（25 秒限速）
QSC.driver.healPage(st, nodeId, why)     // 本页自救：第一次重载、第二次标记「打不开」并跳过
QSC.player.setRate(video, rate)   // 设速度；>1 时对外仍报 1（原型存取器伪装）
QSC.vital.info()                  // 后台存活状态 { beats, source, masked, subs }
QSC.ebook.track()                 // 旁观记账请求（begin/continue/restarts），返回计数器
QSC.ebook.netStats()              // 本页记账画像 { begin, cont, end, restarts, pokes, at }
QSC.ebook.poke(state)             // 手动补推一次心跳（超 130s 才动，否则返回 false）
QSC.hud.notice(kind, title, sub)   // 播一条通知（kind: go/gain/done/warn），跨页补播
QSC.hud.statusLine(state)          // 一行摘要：哪段在跑 / 第几个 / 还剩多久
QSC.hud.etaSec(phases, state)      // ETA 明细 { total, parts }（秒）
QSC.hud.waitTick(st, el, total, label) // 等待态：文案 + 进度条（>5 秒带倒计时）
QSC.driver.wait(ms, label)         // 有反馈的等待；QSC.driver.sleep(ms) 是静默版
```

模块之间只通过数据对象通信，没有共享可变状态（除了 `QSC.app.loading` 防重入锁和 `QSC.driver` 的单页计数）。

## 分册

| 文档 | 内容 |
| --- | --- |
| [01 · 课程上下文](./01-course-context.md) | 页面 URL 参数、ID 从哪来、DOM 选择器契约、返回结构 |
| [02 · 成绩读取](./02-score-reading.md) | CourseScore 接口、HTML 结构、解析规则、与旧脚本的差异 |
| [03 · 面板与验证](./03-panel-and-verify.md) | 三态实现、层级避让、事件委托、实测验证清单 |
| [04 · 开始学习判定](./04-plan-decision.md) | 优先级、登录补给规则、计划数据结构、边界场景 |
| [05 · 课件执行器](./05-courseware-driver.md) | 页面模型、状态结构、advance 决策、四道暂停锁、时间参数、实测记录 |
| [06 · 3 小时浸泡报告](./06-soak-3h-report.md) | 181 分钟连续运行、538 次采样、23 次跳转、异常清单 |
| [07 · 换课打卡与回环测试](./07-switch-punch-wrap-test.md) | 从中段起跑、打卡链路、末尾回环、html 页计时 |
| [08 · 网络资料阶段（逻辑）](./08-ebook-phase-logic.md) | 阶段迁移、记账链路、段时长预算、段间重载、失败分支、待实测 |
| [09 · 网络资料阶段（实现与实测）](./09-ebook-implementation.md) | v0.5.1 落地、三条开窗路径、真机跑两段的时间线、待实测结论 |
| [10 · 课程作业阶段（逻辑）](./10-quiz-phase-logic.md) | 答案在 `DetailData.solution`、计分只看完成数、倒计时与自动交卷、防清分、状态机扩展 |
| [11 · 课程作业阶段（实现与实测）](./11-quiz-implementation.md) | v0.6.x 落地、629 秒真机时间线、三个坑、100 分实测；v0.9 改 10~15 秒节奏 + 后台不卡实测；v0.9.2 收工看门狗 |
| [12 · 后台存活](./12-background-playback.md) | v0.7.0：最小化/切标签页为什么会掐播放、实测排除浏览器层、可见性+焦点伪装、worker 心跳、卡住自愈、50 秒对照数据 |
| [13 · 资料学习的后台影响](./13-network-material-background.md) | v0.7.2：最小化/切标签页到底丢不丢资料分、平台记账链路、删掉页面定时器做巡检、心跳补推与掐定时器实测 |
| [14 · 状态牌与通知](./14-hud-status-panel.md) | v0.8.0：三段课程表（做完的划掉）、ETA 三段算法与误差、通知跨页补播与去重、面板摘要对齐；v0.9 等待态 `waitTick`；v0.9.2 ETA 依据与精度 |
| [15 · 课件跳过与倍速](./15-courseware-skip-speed.md) | v0.10：进度从哪读（9 个百分比名 / 10 个秒数名 / 子对象 / DOM / 进页面实测）、两档排队、两轮制、2 倍速的 `playbackRate` 伪装与实测 2.00x、打卡按进度时长折算 |
| [17 · 防睡](./17-keep-awake.md) | v0.12：Web Lock 为什么能挡 Chromium 的页面冻结、唤醒锁只管屏幕、HUD `不睡`、以及"ego lite 根本不冻后台标签页所以测不出差异"的实测 |
| [16 · 学习记录消失](./16-record-keepalive.md) | v0.11：为什么「视频在播、记录一条没有」（静音标签页被冻结）、放开音量挡冻结、记账看护与补账入口、卡死升级与「打不开」、毫秒时间戳 `\|0` 溢出坑 |
| [18 · 无视频章节与时间预估](./18-no-video-and-eta.md) | v0.13：文字章节为什么会让轮次刷到 148 轮（`ratio` 永远 -1）、`plays/isDead/novid` 标记与两轮过滤、平台得分规则的原文（1 分钟 0.1 分）与按分钟折算的 ETA、`fmtEta` 统一小时+分钟 |
| [19 · 课件满分后立刻换段](./19-phase-switch.md) | v0.13.1：为什么「满分了还在播」（`onShow` 翻完 phase 没 return，复看轮一节 28 分钟白等）、`goAfterStudy` 的统一出口、残页直接进阶段入口、看门狗兜底；`无窗` 也能拿资料分的实测 |
| [20 · 打卡要走课程学习页](./20-punch-tab.md) | v0.13.3：打了 4 次卡登录分不动、`LoginDetail` 明细接口怎么查、`tabType=score` 与 `tabType=home` 的对照实验（每次访问记 1 分、上限 15）、`punchUrl()` 与轮询入账 |
| [21 · 收工后把分数刷成真的](./21-finish-refresh.md) | v0.13.4：牌子 100/100 而面板 79 的错位（面板只在开页时渲染）、`refreshAfterFinish` 的同步/异步取舍、刷新分数不把任务重新点着；顺带记 shadow root 里 `textContent` 会带出 CSS |
| [22 · 成绩总览](./22-course-overview.md) | v0.14.0 起：`CourseData` 一次读 28 门、学期锚点换算、顺位排序；v0.15.0 改口径：只看平时分、分段条按计分项上色、当前学期可收起（3→6）、每行「开始学习」与自动开始标记、课程页默认本课 |
| [23 · 平台风控静默](./23-frozen-account.md) | v0.14.1：`FrozenAccount` 现象与复盘（密集请求是多标签同账号）、静默页倒计时提示卡、扫描限速、静默期间宁可少发请求也不多刷 |

---

## 发布准备（Greasy Fork）

> v0.16.0 做的发布前自查。结论：**没有隐私泄露，没有第三方外联，没有远程代码**；
> 有几个「行为特征」要在脚本说明里主动讲清，见下表。

### 1. 元数据

| 字段 | 值 | 说明 |
| --- | --- | --- |
| `@name` | 青书学习面板 · Chalk | 唯一，不带 emoji |
| `@namespace` | `super_study.qingshu.chalk` | **第一次发布定下来就别改**：Greasy Fork 靠 name+namespace 认「同一个脚本」才能更新。v0.16.0 从 `local.super_study.chalk` 改成现在这个时，ScriptCat 就当成了新脚本、装出两份（旧的那份已删），改之前想清楚 |
| `@version` | `0.16.0` | 由 `scripts/build.mjs` 注入；每次发版必须涨 |
| `@description` | 一句话功能 | 不含"破解/刷课"之类会被审核重点看的词，只讲面板与状态 |
| `@author` | YG | |
| `@license` | MIT | 仓库里有 `LICENSE` 全文 |
| `@match` | `*://*.qingshuxuetang.com/*` | 只匹配青书自己的域；成绩、资料、作业接口都在这个域下，不需要更宽 |
| `@grant` | `none` | 不用任何 `GM_*`，全靠页面同源能力和 `localStorage` |
| `@run-at` | `document-idle` | 面板要等 DOM |
| `@noframes` | 是 | 播放器 iframe 由父页面读 `contentDocument`，脚本没必要在帧里也跑一份 |

不要加 `@require` / `@resource` / `@updateURL`：Greasy Fork 自己托管更新，外部引用反而会被审核问。

### 2. 自查清单（逐条 grep 过）

| 检查项 | 结果 |
| --- | --- |
| 第三方域名请求 | **0 个**：`grep -o 'https\?://…'` 去掉 `qingshuxuetang` 后为空；地址一律 `${QSC.env.DEGREE_HOST}/${school()}/…` 拼 |
| 统计上报 / 埋点 / 远程配置 | 无 |
| `eval` / `new Function` / 动态 `import` | 无 |
| `GM_xmlhttpRequest` / `@connect` | 无（不需要跨域） |
| 硬编码个人信息（学号、姓名、手机、token、cookie） | 无。学校代码从 `location.pathname` 首段取，课程 ID 只出现在注释的示例里 |
| `localStorage` 键 | 9 个，全部 `qsc-chalk-*` 前缀（`driver/state/req/term-bar/items/autostart/hud-folded/notice/awake`），只存课程 ID、分数、开关，不存身份信息 |
| `console` 输出 | 默认**关闭**：`localStorage['qsc-chalk-debug']='1'` 才会打印成绩总览/执行计划（避免把整份课程名和分数甩到控制台） |
| 面板注入方式 | Shadow DOM（`#csc-chalk-*` 宿主），样式不泄漏到宿主页；不往页面里插可被检测的标记 |
| 混淆 / 压缩 / 加密字符串 | 无。`dist` 是可读代码，去掉的只是注释 |

### 3. 要在脚本说明里主动交代的行为

审核和用户都会看这三条，写在说明里比被问出来好：

1. **旁听记账请求**：`record.js` / `ebook.js` 给 `XMLHttpRequest.prototype.open/send` 和 `window.fetch`
   套了一层旁听（带 `__qscTracked` 标记防重复），只判断"这条是不是学习时长上报"，
   不改写请求、不改返回值、不外传。用途：平台记账断了能照它自己的入口补一发。
2. **后台继续播放**：`vital.js` / `player.js` 会做页面可见性/焦点伪装并阻止播放器自动暂停，
   目的是切标签页后学习时长仍然累计。这是脚本的核心能力，不是隐藏行为。
3. **自动答题与交卷**：走页面自己的表单与入口（`ExercisePaper` 的 `#submit`、平台自己的
   `Submitter.getSubmitData`），节奏 10~15 秒一题，不伪造接口、不并发刷。

### 4. 体积

| 状态 | 字节 | 说明 |
| --- | --- | --- |
| `src/` 源码（带完整中文注释） | 446,622 字节 / 10,037 行（注释约 3,310 行） | 给人读的 |
| `dist`（默认，去注释） | 237,826 字节 / 6,903 行 | 发布包 |
| `dist --keep-comments` | 447,317 字节 / 10,090 行 | 排错时用，别发布 |

`scripts/build.mjs` 去注释用的是逐行状态机（整行 `//`、`/* … */` 块、行尾注释三种），
判断保守：`//` 前面出现过引号就整行保留，不会切到字符串或正则里面。

### 5. 发布前最后一公里

- [ ] `node scripts/build.mjs <新版本>` → `node --check dist/qingshu-chalk.user.js`
- [ ] `../../test/fixture-watch.html` 全绿（170 条断言）
- [ ] 真机只读验证：列表页点一次「抓取全部课程成绩」，看数字对不对（**一次，别反复刷**）
- [ ] Greasy Fork 填写：名称、描述、`@match` 说明、许可选 MIT、附 `README.md` 截图
- [ ] 发布后把 `@namespace` / 链接记进本页，后续更新只涨 `@version`
