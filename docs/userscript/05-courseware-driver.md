# 课件执行器（v0.4.x）

> 本文档描述**执行层**：点「开始学习」之后，脚本如何一个个打开课件、把视频播完、中途插打卡、到末尾回第一个，直到课件学习满分。
> 判定层（该做什么、优先级、登录分补给规则）在 [04-plan-decision.md](./04-plan-decision.md)。
> 所有结论都来自**在真实课程页上的实测**，实测记录见第 10 节。
>
> v0.10 起执行器升级成**两轮制**：第 1 轮 2 倍速、跳过已看 ≥95% 的课件；第 2 轮从第 1 节起 1 倍速复看。
> 跳过判据、排序、倍速伪装见 [15-courseware-skip-speed.md](./15-courseware-skip-speed.md)。
>
> v0.11 起每个课件页多了三样看护：播放时**放开音量**（否则标签页安静会被浏览器冻住）、
> **记账看护**（平台 2 分钟心跳断了就照平台入口补一发）、**卡死升级**（停住 45 秒 / 进度 90 秒不动 → 重载一次，
> 再不行就把这一节标记成「打不开」跳过）。见 [16-record-keepalive.md](./16-record-keepalive.md)。

## 1. 页面模型：为什么状态必须落盘

青书的课件学习是**整页跳转**的，不是单页路由：

```
CourseStudy（课程详情，有面板）
   │ 开始学习
   ▼
CourseShow?nodeId=jbxx_1   ← 每个课件一个独立文档
   │ 5 秒 / 播完 2 秒
   ▼
CourseShow?nodeId=jbxx_2   ← 又一次整页刷新，所有 JS 变量归零
   │ ...
   ▼
CourseShow?nodeId=kcjs_10_5
   │ 到末尾
   ▼
CourseShow?nodeId=jbxx_1   ← 回到第一个
```

所以：**执行器的全部状态存在 localStorage**（`qsc-chalk-driver`），每页只做

> 读状态 → 推进一格 → 写状态 → 跳下一页

内存变量只在单页内有效（本页累计的观看毫秒 `QSC.driver.localMs`），离开前必须结算进状态。

## 2. 模块与职责

```
src/core/
├── store.js         localStorage 状态仓库（读写 / 补丁 / 清空 / running()）
├── courseware.js    课件列表：读一次 → 展平 → 缓存
├── player.js        播放器：自动播放 + 阻断自动暂停（四道锁）
└── driver.js        状态机：每个页面推进一格
src/ui/
└── hud.js           左下角运行状态角标（播放页也看得到进度）
```

依赖方向：`driver` → `store / courseware / player / hud / score / planner`。没有反向依赖。

## 3. 课件列表：只读一次

目录树是课程详情页上的**内联变量** `window.coursewareMedias`，DOM 菜单和播放器都靠它渲染，所以既不需要额外请求，也不用去解析 `GetCoursewareTree` 的 `sign` 参数：

```js
[ { id:'jbxx', type:'chapter', nodes:[ {id:'jbxx_1', type:'html'}, ... ] },
  { id:'kcjs', type:'chapter', nodes:[ {id:'kcjs_1', type:'chapter', nodes:[ {id:'kcjs_1_1', type:'video'} ]} ]} ]
```

`QSC.courseware.flatten()` 深度优先展平成叶子，顺序**就是**平台上「上一个 / 下一个」的顺序。实测本课程：

| 项 | 数量 |
| --- | --- |
| 节点总数（含章节） | 68 |
| 章节 | 12 |
| `html`（课程简介 / 教学大纲 / 教师简介） | 3 |
| `video` | 53 |
| **叶子合计（执行序列长度）** | **56** |

缓存有效期 12 小时（`QSC.courseware.TTL`）。播放页不会再读一次 —— 树只存在于 `coursewareMedias` 里，播放页没有这个变量，按需求也不该重读。

> 兜底：万一 `coursewareMedias` 不在（平台改版），退回从左侧目录的 `onclick="clickNode('xxx')"` 抠。

## 4. 状态结构

```jsonc
{
  "v": 1,
  "active": true,              // false = 停止 / 已完成
  "startedAt": 1795...,

  "school": "lnsy",
  "ids": { "courseId": "3382", "teachplanCourseId": "15513",
           "teachPlanId": "533", "periodId": "26", "classId": "" },

  "nodes": [ { "id": "jbxx_1", "name": "课程简介", "type": "html", "chapter": "基本信息" } ],
  "nodesAt": 1795...,          // 列表读取时间，用于 TTL
  "nodeSource": "coursewareMedias",

  "index": 3,                  // 当前跑到的下标（0-based）
  "round": 1,                  // 第几轮

  "watchMs": 32062,            // 本轮累计观看毫秒（跨页累计，打卡清零）
  "thresholdMs": 956000,       // 本轮阈值 = (15 + rand(0,2)) 分钟
  "punches": 0,                // 已打卡次数
  "loginGap": 2,               // 登录分还差几分（每次读分刷新）

  "studyScore": 0.4,           // 课件学习得分（每次读分刷新）
  "studyFull": 35,

  "punch": { "pending": false, "returnIndex": 0, "at": 0 },
  "note": ""
}
```

`thresholdMs` 在**开始**和**每次打卡后**重算，不是每次跳页重算 —— 每次跳页重算会让阈值一直漂移，永远打不上卡。

## 5. 单个课件页的时序

```
bootShow()
  ├─ 读状态：不存在 / active=false / courseId 不匹配 → 直接返回（不干扰手动浏览）
  ├─ HUD 上屏
  ├─ beforeunload → 结算本页观看时长
  ├─ 对齐下标：URL 的 nodeId 在列表里找不到 → 跳回列表里的 index 位置
  ├─ 读成绩（需求 6：每次跳转都读）
  │    └─ 课件学习已满分 → finish()，active=false，收工（需求 7）
  ├─ 等 video（6 秒上限；看到 iframe 且没视频 → 1.5 秒内提前判定「无视频」）
  │    ├─ 无视频 → 5.0~6.5 秒后 advance()          （需求 2）
  │    └─ 有视频 → 上锁 + 播放
  │           ├─ timeupdate → 累加观看时长 + 刷新 HUD
  │           ├─ ended → 结算 → 2.0~3.2 秒后 advance()   （需求 3）
  │           └─ error（资源失效）→ 5.0~6.5 秒后 advance()
  └─ advance()
        ├─ watchMs ≥ threshold 且 loginGap > 0 → punch()     （需求 4）
        └─ 否则 index+1，越界取模回 0 且 round+1               （需求 5）
```

### advance 的四个分支（单元测试实证）

| # | 输入 | 结果 |
| --- | --- | --- |
| A | watchMs 20min / 阈值 15min / loginGap 2 | 去 `CourseStudy?tabType=score` 打卡，`watchMs=0`，`pending=true`，`returnIndex=1` |
| B | watchMs 5min / 阈值 15min / loginGap 2 | 直接下一个，`watchMs` 保留 300000 |
| C | watchMs 20min / 阈值 15min / **loginGap 0** | 直接下一个，**不打卡** |
| D | index=2（末尾）/ 不需要打卡 | 回 index 0，`round=2` |
| E | index=2（末尾）/ 需要打卡 | 打卡 `returnIndex=0`，回来后从第一个继续 |

## 6. 阻断自动暂停：四道锁

页面上会把视频掐掉的入口一共四个，逐个堵住（`QSC.player`）：

| # | 入口 | 谁在用 | 处理 |
| --- | --- | --- | --- |
| 1 | `CoursewarePlayer.pause()` | 平台自己的 `pausePlayer()`（防挂机弹窗） | 锁定期间直接 return |
| 2 | `videoPlayer.player.pause()` | videojs 包装层 | 锁定期间直接 return |
| 3 | `HTMLMediaElement.prototype.pause` | 任何库最终都会落到这里 | 只对「我们锁的那个 video」拦截 |
| 4 | `pause` 事件 / 代码不经过前三者 | 兜底 | 事件触发后 120ms 续播；另有 500ms 心跳巡检 |

> v0.7.0 起第 4 条的 1500ms `setInterval` 巡检换成 `QSC.vital` 的 worker 心跳，并补了「可见性/焦点伪装」
> 与「在播但进度不动的自愈」——后台被掐播放的完整分析见 [12-background-playback.md](./12-background-playback.md)。

外加一个针对性处理：`QingshuDialog.confirm` 的「确认是否在观看视频」弹窗，锁定期间自动回调 `true`，不让它把播放掐掉（当前这份课程配置里这个弹窗是关的：`if ('0' !== '0')` 恒假，但别的课程可能开着）。

**实测结果**（v0.4.1，播放中依次触发四条路径）：

| 触发 | 视频状态 | currentTime | 计数 |
| --- | --- | --- | --- |
| 基线 | playing | 21.84s | — |
| `video.pause()` | **playing** | 22.74s | blocked 1 |
| `CoursewarePlayer.pause()` | **playing** | 23.65s | blocked 2 |
| `videoPlayer.player.pause()` | **playing** | 24.55s | blocked 3 |
| `HTMLMediaElement.prototype.pause.call(video)` | **playing** | 25.45s | blocked 4 |

四条全挡，`currentTime` 一路向前。锁只对当前播放的 video 生效，跳转前 `unlock()`，平台自己的收尾（`studyEnd` → `UploadStudyRecordEnd`）照常工作。

### 为什么把暂停挡住比「暂停后重播」重要

平台的计分链路是：

```
play 事件 → uploadStudyRecordBegin → 每 2 分钟 UploadStudyRecordContinue → ended → UploadStudyRecordEnd
paused 事件 → StudyRecordService.pause() + 启动 3 分钟定时器 → studyTimeOut() → 结束本次学习记录
```

一旦真的暂停超过 3 分钟，记录被 end 掉，这段时间白看。所以要在**源头**挡，而不是暂停后补救。

## 7. 时间参数

| 参数 | 值 | 依据 |
| --- | --- | --- |
| 无视频停留 | 5.0 ~ 6.5 s | 需求「5 秒」+ 抖动 |
| 播完到跳转 | 2.0 ~ 3.2 s | 需求「2 秒之后」+ 抖动（只向上） |
| 打卡阈值 | 15 ~ 17 min | 需求「15 分钟」+ 抖动（只向上） |
| 打卡页停留 | 9 ~ 12 s | 等登录记录入账后读分确认 |
| 打卡后返回 | 1.4 ~ 2.4 s | 避免「读完分立刻跳」的机械感 |
| 视频等待上限 | 6 s | 实测视频 300~600ms 内出现 |
| 暂停巡检 | 1500 ms | 兜底 |

播放速率固定 **1x**：平台的计分是按**墙上时间**算的（每 2 分钟上报一次 continue），2 倍速只会让视频更快播完、单位视频拿到的时长更少，总时长一点不省，反而多一个 `playbackRate !== 1` 的破绽。同理**不用** `seek` 跳进度。

静音是必须的：后续页面没有用户手势，非静音 `play()` 会被自动播放策略直接拒绝。

## 8. 成绩刷新与结束条件

- 每个课件页都请求一次 `CourseScore`（`courseId` + `teachplanCourseId`），这是需求 6。
- 播放页 URL 上没有 `teachplanCourseId`，从页面内联脚本里兜一次（`QSC.driver.ensureTpc()`，匹配 `teachplanCourseId=15513`）。
- 结束条件只有一个：**课件学习满分**。判据是 `QSC.planner.metric(score,'study').done`，即 `score >= full`。
- 登录分满分不影响循环，只是不再插打卡。

本课程的得分规则（页面原文）：登录得分 1.0 分/次 共 15 分；课件学习「连续学习 1 分钟可得 0.1 分，共 35 分」→ 需要 **350 分钟**有效学习时长，一轮 56 个课件约 5.5 小时视频，实际要跑约两轮到满分（登录分上限 15 分，课件时长按墙上时间累计）。

## 9. 检测规避（AGENTS.md 的硬要求）

| 做法 | 说明 |
| --- | --- |
| 三个时间点都带抖动 | 5s / 2s / 15min 都不是整数节奏 |
| 阈值只向上偏 | 保证「满 15 分钟」这条硬线不被提前破 |
| 速率 1x、不 seek | 浏览行为与人工一致，`playbackRate` / `currentTime` 都正常 |
| 复用平台入口 | 跳转走 `CourseShow?nodeId=`（和平台 `clickNode` 完全同一条路径），不自己拼接口 |
| 不伪造上报 | 学习记录完全由平台自己的 `StudyRecordService` 上报，脚本只负责「让它一直播」 |
| 成绩请求 1 页 1 次 | 没有轮询，没有并发 |
| 打卡走真实页面 | 不是直接命中「记登录分」的接口，而是打开课程页——和人点一下没区别 |

## 10. 实测记录（2026-11-25）

| 场景 | 结果 |
| --- | --- |
| 列表读取 | 56 个叶子，`source=coursewareMedias`，0 请求 |
| 开始学习 | 面板按钮 → `CourseShow?nodeId=jbxx_1` |
| html 课件 | `jbxx_1` → `jbxx_2` → `jbxx_3`，每页约 5 秒，HUD 分别显示 1/56、2/56、3/56 |
| 视频课件 | 到 `kcjs_1_1` 自动播放，`muted=true`、`rate=1`、`LOCK.on=true`，HUD「播放中 0:06 / 10:35」 |
| 暂停阻断 | 四条路径全挡（见第 6 节表格） |
| 播放完成 | seek 到 `duration-4` → ended → 「播放完成 · 2 秒后跳下一个」→ `kcjs_1_2` 自动开播，HUD 5/56 |
| 观看时长累计 | 跨页 `watchMs` 32062ms（每次跳页结算正确） |
| 打卡链路 | 注入 `punch.pending` → HUD「打卡中 · 等待登录得分入账」→ 约 10s 后回 `kcjs_1_1`，`punches=1`，读分后课件分 0.3 → 0.4 |
| advance 决策 | A/B/C/D/E 五个分支全部符合预期（第 4 节表格） |
| 停止 | 视频真暂停、解锁、`active=false`；随后视频播到结尾**不会复活任务**（v0.4.3 修） |
| 停止后手动续播到结尾 | URL 仍停在本页，状态保持 `active=false` |

截图：`../../assets/screenshots/06-hud-courseware.png`（课程页）、`../../assets/screenshots/06-hud-courseware.png`（播放 + HUD）、`../../assets/screenshots/06-hud-courseware.png`（稳定运行态）、`../../assets/screenshots/06-hud-courseware.png`（交回用户时的课程页）。

## 11. 已知边界

- **关标签页 / 断网**：状态留在 localStorage，下次打开任意 `CourseShow` 页会继续（因为 `active` 还是 true）。要彻底停就点「停止自动学习」。
- **登录分已满**（本课程当前 15/15）：不会插打卡，阈值到了也直接下一个 —— 这是需求 4 的「根据登录得分是否满分」。
- **视频资源失效**：`error` 事件 → 不卡住，5 秒后跳下一个。
- **弹题 / 防挂机弹窗**：本课程配置里关闭；开了的话只自动确认「观看确认」，其它弹窗不动。
- **网络资料学习**（ebook，25 分）：仍在计划里显示为第 2 步，执行器尚未覆盖。

## 12. 实现过程中踩到并修掉的坑

| 版本 | 症状 | 原因 | 修法 |
| --- | --- | --- | --- |
| 0.4.0 | 点「开始学习」后状态写进去了但没有跳页 | `hud.mount()` 建了 `<div class="hud">` 却忘记 `shadow.appendChild(box)`，`paint()` 里 `querySelector('.node')` 拿到 null 抛异常，`driver.start()` 在 `leave()` 之前就中断 | 补上 append；`paint()` 外层 try/catch + refs 判空，HUD 出问题绝不能拖住跳页 |
| 0.4.1 | 播放页 `studyUrl()` 抛 `Cannot read properties of undefined (reading 'classId')` | `showUrl/studyUrl` 直接读 `st.ids.xxx`，状态缺字段就崩 | 统一 `const ids = st.ids || {}` |
| 0.4.2 | HUD 显示「打卡 1/0」看不出含义 | 直接拼 `已打卡/还差`，登录分满分时是 0 | 改成分支文案：`打卡 1 次` / `打卡 0 · 差 2` |
| 0.4.3 | 点「停止」后，当前视频播到结尾仍然会跳下一个课件，并且任务复活 | `stop()` 改的是**从 storage 重新读出来的对象**，而页面里 `runVideo` 闭包持有的 `st` 还是 `active:true`；`ended` → `advance()` → `store.write(st)` 把它写回去 | 新增 `driver.live` 保存本页状态引用，`stop()` 一并改掉；`advance()/settle()` 与 ended/error 处理器都先判 `active === false` 直接返回 |

这三条都是「页面级的连锁反应」——只测单页逻辑发现不了，必须在真实跳转链路上跑一遍才会暴露。
