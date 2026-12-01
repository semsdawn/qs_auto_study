# 12 · 后台存活（最小化 / 切标签页不掐播放）

> 症状：窗口最小化或切到别的标签页后，课件视频像被按了暂停，进度一动不动，切回来才恢复。
> 本文记录**实测到的机制**、改了什么、以及改完之后的对照数据。
> 版本：v0.7.1（v0.7.0 新增 `src/core/vital.js` 并重写 `QSC.player` 的巡检与自愈；v0.7.1 补上
> `visibilitychange` 的捕获阶段截断 + `pause` 立即续播，专门解决切标签页）。

## 1. 先排除浏览器层

第一件要确认的是：到底是 Chromium 自己不播了，还是页面里的脚本把它掐了。
在本地受控页（`canvas.captureStream` + `MediaRecorder` 造的真实 webm，`loop` 播放）上测：

| 干扰方式 | 墙钟 | currentTime 推进 | timeupdate 最大间隔 | `setTimeout(500)` 最大间隔 |
| --- | --- | --- | --- | --- |
| 基线（前台） | 6.0 s | 2.53 s | — | 515 ms |
| **窗口最小化 32 s** | 38 s | **32.33 s** | — | 517 ms |
| **窗口最小化 46 s**（脱离 CDP） | 94 s | **85.8 s** | 281 ms | 505 ms |
| **切到别的应用 45 s**（失焦但可见） | 46.5 s | **43.07 s** | 280 ms | — |

结论：

1. **ego lite（0.6.3.17 / Windows）在最小化、失焦、被遮挡时都不会掐视频**，媒体管线照常推进，时间轴 1:1。
2. **主线程 timer 也没有被节流**（最大间隔 505 ms），`document.visibilityState` 大部分时间仍是 `visible`。
3. 所以「视频不动」不可能是浏览器行为，只能是页面里的 JS 主动 `pause()`。

这条排除很重要：它把问题从「浏览器挂起」移到了「页面脚本」，而页面在后台能拿到的判据只有三个——
`document.visibilityState` / `document.hasFocus()`（及 `blur`）/ 它自己的 `pause()` 调用。

## 2. 为什么之前的四道锁挡不住

v0.6.x 的 `QSC.player` 已经堵了四条：`CoursewarePlayer.pause`、`videojs player.pause`、
`HTMLMediaElement.prototype.pause`、`pause` 事件 + 1500 ms 巡检。但有两个缺口：

| 缺口 | 后果 |
| --- | --- |
| `patch()` 有个一次性门闩 `_hooked`，只在第一次 `lock()` 时尝试挂载 | `CoursewarePlayer.videoPlayer.player` 比 video 元素晚建时，第 2、3 条**整条漏掉** |
| 巡检是 `setInterval(1500)` | 主线程被节流的环境下（原生 Chrome 后台 5 分钟规则），续播要等 1 分钟才发生一次；平台那边 `paused → 3 分钟 → studyTimeOut()` 足以把这段记录作废 |

「被暂停后 3 分钟内必须续上」是硬约束（见 [05-courseware-driver.md](./05-courseware-driver.md) §6 的计分链路），
所以不能靠「事后补救」，必须**在源头让它根本不认为自己被切走**。

## 3. 改了什么

### 3.1 新增 `QSC.vital`（`src/core/vital.js`）

| 手段 | 做法 | 解决的问题 |
| --- | --- | --- |
| 可见性伪装 | 在 `Document.prototype` 与 `document` 实例上把 `hidden` / `visibilityState` 改成恒 `false` / `'visible'` | 平台的 `if (document.hidden) pause()` 永不成立 |
| 焦点伪装 | 覆盖 `Document.prototype.hasFocus` 返回 `true` | 平台的「定时看焦点，失焦当用户走了」永远看到「还在」 |
| worker 心跳 | 主线程 `setInterval(500)` + 一个 blob worker 里的 `setInterval(500)`，两个源同时跑、回调去重 | 主线程被节流时续播巡检照样准时 |

只改**读数**，不改任何行为；`stop()` 会把三个 getter/method 原样还原（实测 `masked: false`、`hasFocus()` 回到原值）。
worker 被 CSP 拦掉时自动退化成纯 timer，不会抛错（真实页面无 CSP，两条路都通）。

### 3.2 `QSC.player` 重写巡检与自愈

| 新增 | 说明 |
| --- | --- |
| `patch()` 去掉一次性门闩 | 每次 `lock()` 都重挂一遍，晚出现的 pause 入口能被补上 |
| 巡检改由 `QSC.vital.on()` 驱动 | 500 ms 一次，前后台同频；不再依赖会被节流的 `setInterval` |
| **播放器重建跟随**（`adopted`） | 心跳里比对 `find()` 与 `LOCK.video`，元素被换掉就把锁迁到新元素上 |
| **卡住自愈**（`stalls` / `nudges`） | 在播但 `currentTime` 连续 3 s 不推进 → 喊 `play()`；10 s 仍不动 → 轻推 `+0.3 s` 并再喊 `play()` |
| 倒退识别 | `currentTime` 变小（循环回绕、平台 seek）不算卡住，只重置基准 |

`stalls` / `nudges` / `adopted` 会露在 HUD 上（`续N 愈M 接K`），出问题时一眼能看出是哪一类。

### 3.3 观看时长改由心跳累计

原来的写法在 `timeupdate` 里按「距上次事件多久」累加，且**单次超过 6 s 就丢弃**。
后台 `timeupdate` 变稀疏时（实测最坏 2.3 s 一次，平台掐停时更极端）会静默丢时间。
现在改成心跳里按墙钟累加，判断条件只有「`!paused && !ended`」，与事件频率无关。

## 4. 对照测试

受控页里加载**同一份 `vital.js` + `player.js` 源码**，装一个「平台模拟器」复刻三条会掐播放的路径：

```js
document.addEventListener('visibilitychange', () => { if (document.hidden) pauseAll(); });
window.addEventListener('blur', pauseAll);
setInterval(() => { if (!document.hasFocus()) pauseAll(); }, 1000);  // 平台最常用的一条
```

`pauseAll()` 同时走 `v.pause()` / `CoursewarePlayer.pause()` / `videoPlayer.player.pause()`。
然后用 PowerShell `ShowWindow(SW_MINIMIZE)` 把 ego 窗口真的最小化 50 秒（期间无 CDP 附加），再读落盘采样：

| | 对照组（无补丁） | 实验组（v0.7.0） |
| --- | --- | --- |
| 墙钟 | 63.5 s | 61.5 s |
| **currentTime 推进** | **0.52 s** | **56.64 s** |
| paused 采样 | 249 / 252 | **0 / 241** |
| timeupdate 次数 | 4（最大间隔 2328 ms） | 246（最大间隔 281 ms） |
| 平台暂停调用 | 66 次（全部来自焦点判据） | **0 次**（判据被伪装掉） |
| 心跳 beats | 0 | 129（`source: both`） |
| 自愈 / 续播 | 0 / 0 | 0 / 0（没触发，因为源头就没事） |

对照组就是用户描述的现象：`currentTime` 卡在 0.52 s，一分钟里 `timeupdate` 只响 4 次。
实验组同一条件下一分钟推进 56.64 s（视频 3.99 s 一轮，`loops: 16`），`paused` 采样为 0。

### 真站点冒烟

在 `https://degree.qingshuxuetang.com/lnsy/Home` 上注入这两个模块（未登录也能跑）：

```
vital.start()  → beats 3 / source both / masked true
document.hasFocus()  原 false → 伪装后 true
document.hidden      false，visibilityState 'visible'
player.patch()       HTMLMediaElement.prototype.pause 已被替换
vital.stop()         masked false，hasFocus 回到原值，无异常
```

### 4.1 切标签页专项（v0.7.1）

最小化是干净的，切标签页不是同一件事。真站点实测（同一课件，已登录，v0.7.0 → v0.7.1）：

| 版本 | 墙钟 | currentTime 推进 | 比例 | pause 事件 | 页面收到的 visibilitychange |
| --- | --- | --- | --- | --- | --- |
| v0.7.0 | 93 s | +87.91 s | 94.5% | **23** | 2 次 |
| v0.7.1 | 91 s | +90.45 s | **99.4%** | **13** | **0 次** |
| 最小化（对照） | 123 s | +122.96 s | 100% | **0** | — |

两条追加修复：

1. **捕获阶段截住 `visibilitychange`**（v0.7.1）。实测平台**不读** `document.hidden`——它是收到事件就 pause
   （90 秒里 pause 响了 23 次，而 getter 一直是 `visible/false`）。所以只伪装 getter 不够。
   `visibilitychange` 的 target 是 `document`，在 `window` 捕获阶段 `stopPropagation()` 就能让它到不了 document 上的监听器。
   效果：页面收到的 visibilitychange 从 2 次变 0 次，推进率 94.5% → 99.4%。
2. **`pause` 事件里立即 `play()`**（原来是等 120 ms）。等 120 ms 会被「每几秒 pause 一次」的节奏压着打，
   现在是同步续播 + 120 ms / 400 ms 两次兜底。

### 4.2 剩下的 13 次暂停是谁发的

不是平台。在受控页上用 `mode=core`（只挂 pause 拦截，**没有平台代码、没有伪装、没有心跳**）切标签页 60 秒：

```
plat.hidePauses / focusPauses / blurPauses / cpPause / vjsPause  → 全 0
player.replays → 13
hiddenSamples → 70 / 74
```

页面里没有任何代码调用过 pause，pause 事件照样 13 次、且每次都在页面被标记 hidden 之后 ——
是**浏览器自己的后台媒体挂起**（约 5~7 秒一轮）在反复掐 muted 的媒体元素，我们的 `pause` 续播每轮都接住了。

代价是可以量化的：90 秒里累计丢 0.6 秒。想进一步压到 0，可选手段是「零增益音频链」
（`createMediaElementSource` → `GainNode(0)` → destination，再把 `muted` 设为 false，
让浏览器认为媒体在出声）。**没有采用**：真站点上 `createMediaElementSource` 有与 videojs 抢音频图的风险，
挂失败时必须保持静音，实测中调用挂起导致页面 evaluate 超时，收益（0.6 s / 90 s）不足以冒这个险。



## 5. 真站点结论（2026-11-26 已登录实机）

课程 3382 / 课件 `kcjs_1_1`（10:35），脚本猫里跑 v0.7.1：

| 场景 | 时长 | currentTime 推进 | 比例 | pause 次数 |
| --- | --- | --- | --- | --- |
| 前台 | 120 s | +120.18 s | 100% | 0 |
| 最小化（第 1 次，含起播缓冲） | 191 s | +170.53 s | 89% | 0 |
| 最小化（第 2 次） | 123 s | +122.96 s | 100% | 0 |
| 切标签页（v0.7.1） | 91 s | +90.45 s | 99.4% | 13（浏览器挂起，毫秒级接回） |

第一段少的 20 秒出现在视频刚起播的缓冲期（同一节点后面两段都是 1:1），不是最小化造成的。
整段 9 分钟里 `blocked` 一直是 0 —— 平台侧的暂停调用一次都没发生。

仍待观察的只有一件：**ego 的页面回收**。测试中发现 task space 里的页面会被 ego 在一定条件下回收
（`Managed Pages: none`），这不是脚本问题，但会让人误以为「脚本把页面弄没了」；用户自己的 tab 不受影响。

