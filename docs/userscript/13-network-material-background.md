# 13 · 网络资料学习的后台影响（最小化 / 切标签页）

> 记账机制本身见 [09-ebook-implementation.md](./09-ebook-implementation.md)，课件播放的后台问题见
> [12-background-playback.md](./12-background-playback.md)。本文只回答一件事：
> **用户把窗口最小化、或切到别的标签页，网络资料这 25 分会不会少拿。**

## 1. 结论先给

| 段 | 条件 | 版本 | 墙钟 | 资料分变化 | 平台 CONTINUE 间隔 | 页面 500ms 心跳最大间隔 | 页面收到的 visibilitychange |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A | 前台（对照） | v0.7.1 | 330.0 s | 0 → 2（应得 2） | 120.1 / 120.2 s | 0.50 s | 0 |
| B | **窗口最小化** | v0.7.1 | 659.0 s | 2 → 6（应得 4） | 120.2 s ×4 | 0.50 s | 0（`visibilityState` 全程 visible） |
| C | **切到别的标签页** | v0.7.1 | 391.6 s | 6 → 8（应得 2） | 121.0 s ×2 | **60.0 s（被节流）** | hidden → visible 各 1 次 |
| D | **切到别的标签页** | v0.7.2 | 391.6 s | 8 → 10（应得 2） | 121.0 s ×2 | 探针 60 s / **vital 0.50 s（783 拍 / 392 s）** | **0 次（被捕获阶段截住）** |
| E | 掐掉平台定时器 | v0.7.2 | 168 s | 不变（不足 5 分钟） | 补推 1 次 → t=130 s 补出 CONTINUE | — | — |

三句话：

1. **两种操作都不丢分。** 得分是 `floor(连续学习分钟 / 5) × 2`，服务端按 `Begin → Continue → End`
   的时间算，跟页面可见性无关。最小化 11 分钟拿满 +4，切标签页 6.5 分钟拿满 +2。
2. **平台不读 `document.hidden`**，切标签页时也没有 `pause()` / `studyEnd()`（C 段事件里只有 visibilitychange）。
   这和课件播放（平台收到 `visibilitychange` 就 pause 视频）完全不同。
3. **真正被后台影响的是我们自己的巡检。** C 段里 500 ms 的心跳被浏览器节流到 **60 s/次**
   ——这就是浏览器对隐藏标签页的「1 分钟」规则。后果只有「段长最多多等一分钟」，不影响得分，
   所以 v0.7.2 把它换成 worker 心跳。

另外一条容易误判的事实：**最小化在 ego 上连 timer 都不节流**（CONTINUE 准点 120.2 s、心跳 0.50 s、
`visibilityState` 一直是 visible）。所以「最小化」和「切标签页」是两个不同的场景，不能互相外推。

## 2. 平台的记账链路（源码摘录）

`StudyRecordService`（`.ego/lib-studyRecordService.js`）就三段：

| 环节 | 实现 | 后果 |
| --- | --- | --- |
| 开始 | `UploadStudyRecordBegin` → 返回 `recordId`，然后 `setTimeout(120s)` | 记录从这一刻开始计时 |
| 保活 | 每 120 s `UploadStudyRecordContinue`（带 `recordId` / `position` / `timeOutConfirm`） | 心跳断了，服务端就认为人走了 |
| 结算 | `UploadStudyRecordEnd`（`sendBeacon`） | 分数在这一刻落库 |
| 失败 | `restartStudy()` → 5~15 s 后重新 `Begin` | **记录从零重开，之前那截时间没了** |
| `pause()` | `clearUploadTimer()` | 只停心跳，不清 `recordId` |

所以唯一的真实风险是「心跳被拖到 restart」，而不是「页面被认为不可见」。E 段就是专门打这个洞的：
把平台自己的定时器 `pause()` 掉（模拟被后台拖死），由我们的 worker 心跳在 t=130 s 补出一次
`UploadStudyRecordContinue`，记录没断，`restarts` 保持 0。

## 3. 改动（v0.7.2 / v0.7.3）

| 文件 | 改动 |
| --- | --- |
| `src/core/ebook.js` | 新增 `POLICY.KEEPALIVE_MS = 130000`；新增 `track()`（XHR 旁观 UploadStudyRecord*）/ `sinceLast()` / `poke(st)` / `netStats()`；`begin()` 记住 `_args` 并打 `_expectBegin` 标记 |
| `src/core/driver.js` | `bootMaterials()` 起 `QSC.vital.start()` + `E.track()`；`waitSegment()` 的巡检从 `setInterval(500)` 换成 `QSC.vital.on()` 心跳（每拍顺带 `E.poke()`）；`closeSegment()` 把 `E.netStats()` 写进状态；`stop()/finish()/fail()` 收 `QSC.vital.stop()` |
| `src/ui/hud.js` | 资料阶段「本段」行后面加 `· 记账 1/3·补0`（begin / continue / 补推次数） |

`poke()` 的两条分支都安全：记录还活着 → `resume()` 内部只重排 timer 或直接 Continue；
记录已经断了 → 用我们 `begin` 时的真实参数重新 Begin，不会写成 `undefined`。
两路节奏取小值（旁观到的请求时间、上次补推时间），所以即使旁观没装上也不会一拍一次地猛推。

HUD 现在长这样（真页面，shadow DOM 里读出来的）：

```
青书学习 – 网络资料 · 第 3/6 段（无窗）
本段 1:36 / 10:36 · 记账 1/0
已读 2 段        资料 10/25        剩 15 分
第 3 段 · 窗口没打开 · 只记账（弹窗被拦）
```

## 4. 实测过程

同一条资料（《大学生形势与政策教程》materialId 104721，course 3382），每段都用页面自己的
`uploadStudyRecordBegin` / `StudyRecordService.studyEnd` 起停，页面里另装只读探针：XHR 旁观、
`StudyRecordService` 的方法包装、`visibilitychange/blur` 记录、500 ms 心跳间隔统计。

| 段 | 做法 | 数据来源 |
| --- | --- | --- |
| A | 窗口前台，跑 5.5 分钟 | `233-armA.mjs` |
| B | `ShowWindow(hwnd, SW_MINIMIZE)` 700 s，记录在最小化窗口里跑 11 分钟 | `234-armB.mjs` + `.ego/minimize.ps1` |
| C | 另一个标签页 `Page.bringToFront`，记录在隐藏标签页里跑 6.5 分钟 | `236-armC.mjs` |
| D | 同 C，但页面上跑 v0.7.2 的 `track()` + `vital` 心跳 + `poke()` | `238-armD.mjs` |
| E | v0.7.2，主动 `StudyRecordService.pause()` 掐掉平台定时器，看补推 | `239-poke.mjs` |

各段请求时间戳（秒）：

```
A  front   Begin@0  Cont@120.1  Cont@240.3                      330 s  +2
B  minify  Begin@9  Cont@129.1  Cont@249.3  Cont@369.4  489.6  609.8   659 s  +4
C  tab     Begin@0  Cont@120.5  Cont@241.5  Cont@362.5          391.6 s  +2
D  tab     Begin@0  Cont@121.1  Cont@242.1  Cont@363.1          391.6 s  +2
E  cut     Begin@0  ─(平台 timer 被掐)─  Cont@130（补推补出来的）  168 s  +0（不足 5 分钟）
```

D 段那一行最能说明问题：同一个 392 秒里

- 页面自己的 `setInterval(500)`：最大间隔 **60 s**（被节流到 1 分钟一次）
- `QSC.vital` 的 worker 心跳：**783 拍**，平均 0.50 s（没被节流）

也就是说 `waitSegment` 只要还挂在页面定时器上，段长就会溢出最多一分钟；换到 vital 之后不会。
同时 D 段页面收到的 visibilitychange 是 **0 次**（vital 在 window 捕获阶段 `stopPropagation`
截住了），C 段是 2 次——这就是「伪装」在资料页上的可见效果。

## 5. 还没验证 / 已知边界

| 项 | 状态 |
| --- | --- |
| 补推心跳在**自然**节流下有没有用 | 只在人为掐定时器（E 段）验证过；C/D 段里平台自己的 120 s 定时器压根没被拖（121 s 准点），所以补推一次都没触发 |
| 隐藏几小时后标签页被冻结/丢弃 | 未测。页面被冻结或回收时任何 JS 都救不回来，只能下次进页面重开一段 |
| `end` 计数 | XHR 旁观看不到 `sendBeacon`，所以 `net.end` 恒为 0（不是漏记，是不可见） |
| 单日上限 / 连跑到 25 分封顶 | 见 09 §6，今天从 0 跑到 10 分都是满额给分 |
| 段长溢出对总分的影响 | 只浪费时间，不丢分；一分钟溢出的最坏情况是每段 10 分钟多等 60 秒（v0.7.2 之后没有了） |

## 6. 复现

```sh
cd .ego
ego-browser nodejs < 232-hook.mjs      # 装探针 + 前台第一轮
ego-browser nodejs < 233-armA.mjs      # 前台对照段
powershell -NoProfile -File minimize.ps1 -Seconds 700   # 另开一个 shell
ego-browser nodejs < 234-armB.mjs      # 最小化段
ego-browser nodejs < 236-armC.mjs      # 切标签页段（旧代码）
ego-browser nodejs < 238-armD.mjs      # 切标签页段（v0.7.2 守护）
ego-browser nodejs < 239-poke.mjs      # 掐掉平台定时器验补推
```

注意：`minimize.ps1` 是 PowerShell，必须用 `powershell -File` 跑；用 bash 直接执行会报
`syntax error near unexpected token`，而那种情况是最小化**根本没生效**（第一次就踩了，
所以 B 段重跑过一遍）。
