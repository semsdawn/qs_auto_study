# 课件跳过与倍速（v0.10）

> 需求：**学习时长已经到该节视频时长 95% 以上的课件直接跳过**，优先看还没看的；**默认 2 倍速**；
> 等所有课件都过 95% 之后，再从第 1 节起以 **1 倍速**重新做一遍观看循环。
> 判定配方（谁能看、看多少）在 [04](./04-plan-decision.md)，执行器骨架在 [05](./05-courseware-driver.md)，
> 本文只讲这一层新增的东西：**怎么知道一节看过没有、按什么顺序挑、速度怎么给而不被看出来**。

## 1. 需求拆成四条可执行规则

| # | 规则 | 落点 |
| --- | --- | --- |
| 1 | 已看 ≥95% → 不播，直接下一个 | `driver.onShow` 早退 + `driver.nextIndex` 过滤 |
| 2 | 优先看还没看的 | `driver.nextIndex` 两档排队（未看 → 半截） |
| 3 | 默认 2 倍速 | `driver.runVideo` → `player.setRate(video, 2)` |
| 4 | 全过 95% 后从第 1 节 1 倍速重来 | `driver.startPass2` + `state.pass / speed` |

## 2. 怎么知道「这一节看过多少」

三条来源，按可信度从高到低；没有来源就交给运行期实测。**任何一条读不出来都不猜——宁可当没看过**，
因为猜错一次就会把没看的视频永远跳过，这个代价比多播一遍大得多。

### 2.1 目录树里的进度字段（`courseware.progOf`）

平台把 `coursewareMedias` 内联在课程页里，每节的进度可能挂在很多名字上。这里一次性认全：

```
百分比：progress / percent / studyPercent / learnPercent / progressPercent
        / finishPercent / progressRate / studyRate / finishRate
        → 0.98 与 98 与 '98%' 都收敛成 0.98（pctVal）
秒数：  studyTime / studySecond / studyDuration / learnTime / learnSecond
        / playTime / playSecond / watchedTime / lastTime / currentTime
        → 除以节点时长 secOf(node)；超过总长 1.5 倍的当毫秒
布尔：  finished / isFinished / completed / isCompleted / studied === true
子对象：studyRecord / record / studyInfo / stat / progressInfo / watch
        里再试一遍上面两批字段（有些平台把记录挂在第二层）
```

读不到返回 `-1`，而不是 `0`。`0` 的含义是「确认没看过」，`-1` 是「不知道」，两者在排序里同档、
但在状态里不能混：写进 `state.seen` 的只允许是真实数字。

### 2.2 目录行上的痕迹（`courseware.rowProg`，DOM 兜底）

`coursewareMedias` 不在时走 `fromDom()`，顺手从目录行抠进度：行内百分比文字、进度条
`style="width: 96%"`、行上的「已学完 / 已看完 / finished / completed」类标记。

### 2.3 进页面看一眼（`driver.probeRatio`，真站兜底）

前两条都读不到的时候，还有一条最硬的路：**播放器会从平台记录的位置续播**。
`probeRatio(video)` 取

```
max(video.currentTime, getLastPlayerTime(), CoursewarePlayer.getLastPlayerTime(), CoursewarePlayer.lastTime)
÷ video.duration
```

`getLastPlayerTime` 在播放器创建前就返回了（`player.wait` 的注释里记过这一点），所以它比
`currentTime` 更早可用。两个量级保护：

- 值 > 总长 × 1.5 → 当毫秒，除以 1000；
- 除完还 > 总长 × 1.02 → **丢弃**，这不是「本节播放位置」（可能是整门课的累计时长），不能当判据。

实测值同时也是我们自己的记录：每 15 秒（`driver.seenAt`）和每次离开页面（`settle`）都会把
`currentTime / duration` 写进 `state.seen`，所以第 2 轮、刷新、重开任务都还知道哪节看过。

## 3. 挑下一个：两档排队（`driver.nextIndex`）

```
第 1 轮：
  一档  = 已看 < 2%（含「不知道」）     ← 需求 2 的「还没看的」
  二档  = 2% ≤ 已看 < 95%              ← 看了一半的
  从当前下标往后扫，先在一档里取第一个，没有再看二档；
  两档都空 → 返回 -1（表示该开复看轮了）
第 2 轮：直接顺序循环，不再过滤
```

三个细节：

| 细节 | 为什么 |
| --- | --- |
| 档内按目录顺序，不做「全局最空优先」 | 每跳一格是一次整页加载（~6 秒），来回横跳会把跳页开销吃光 |
| 不把自己算成「下一个」 | 只剩自己没看时，返回自己会导致同一页反复刷新打转；单节点课程例外 |
| 「不知道」排在一档 | 没读过就当没看过：漏播一节比多播一节贵 |

## 4. 两轮制状态机

`state` 新增四个字段（store v4，老状态自动迁移）：

```js
pass:  1,   // 1 = 快进轮（2 倍速 + 跳过已看） / 2 = 复看轮（1 倍速，从第 1 节重放）
speed: 2,   // 本任务的播放速度，只由 pass 决定（speedOf）
seen:  {},  // nodeId → 已看比例 0~1，只增不减
skips: 0,   // 跳过计数，HUD 上显示
```

流程：

```
开始学习
  └─ seedSeen()（把目录进度灌进 seen）
      └─ nextIndex(st, n-1)
            ├─ 有候选 → 打开它
            └─ -1     → startPass2()（pass=2 / speed=1 / index=0）→ 打开第 1 节

CourseShow 每页
  ├─ 读分（已有逻辑）
  ├─ 目录说这一节 ≥95% ？→ skipNode()：记 seen、skips+1、1 秒后 advance（不播）
  ├─ 等播放器 → probeRatio ≥95% ？→ skipNode()
  ├─ 无视频 → 5 秒后 advance
  └─ 播（2 倍速）→ 播完 → advance
        └─ nextIndex()
              ├─ 有候选 → 打开
              └─ -1 → startPass2() → 第 1 节 1 倍速
```

`startPass2` 之后 `pass` 固定为 2，`round` 记 2，`advance` 里「绕回第一个 +1 轮」的逻辑对复看轮不再生效。
复看轮不会再被跳过逻辑中断——那一轮的目的就是把每节从头再放一遍，直到课件分满（满分收工由
[11 §11](./11-quiz-implementation.md) 的看门狗负责）。

同一门课重开任务时，`seen / pass / skips / round` 会从旧状态带过来，不会每点一次「开始学习」就把 39 节重探一遍。

## 5. 2 倍速：跑 2 倍，对外报 1

`AGENTS.md` 要求避开网站检测。倍速是最容易被平台读到的一个量，处理方式是**改原型存取器，只对我们上锁的那个
video 说谎**：

```js
// player.patch() 第 5 项（幂等）
const desc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'playbackRate');
Object.defineProperty(HTMLMediaElement.prototype, 'playbackRate', {
    get() { return (LOCK.hide && this === LOCK.video && !LOCK.allow) ? LOCK.report : desc.get.call(this); },
    set(v) {
        // 平台想按回 1（换清晰度 / 点倍速按钮 / 恢复默认）时，强制翻译成我们的目标速度
        if (LOCK.hide && this === LOCK.video && !LOCK.allow) return desc.set.call(this, LOCK.rate);
        return desc.set.call(this, v);
    },
});
```

几个刻意的选择：

| 选择 | 理由 |
| --- | --- |
| 改原型而不是 `video.playbackRate` 实例属性 | 实例属性会被下一次 `el.playbackRate = 1` 直接换掉；原型存取器一直有效 |
| `LOCK.report` 恒为 1 | 平台读到的永远是 1 倍速；真实速度放在 `LOCK.rate`，我们自己的代码不读 `video.playbackRate` |
| 只对 `LOCK.video` 说谎 | 页面上其它 `<video>`（广告、推荐位）读到的是真值，行为没有变化 |
| setter 也一起接管 | 平台在我们播到一半把速度改回 1，等于把我们拖慢一倍；接管后它改不动 |
| `play()` 每次都 `applyRate()` | 播放器重建元素、切清晰度、恢复默认都会把 rate 打回 1，所以要反复压 |
| `defaultPlaybackRate` 压成 1 | 元素重建时浏览器会按它起速 |
| `unlock()` 把真实速度还回 1 | 离开页面前让平台自己的收尾按原速走，不留痕迹 |

`player.setRate(video, rate)` 里还有一层保护：`_rateDesc` 拿不到（原型被别的脚本改过之类）就退回
直接赋值，功能降级但不会崩。

另外，**打卡门槛按「进度时长」算**：心跳里 `localMs += gap × rate`。2 倍速看 15 分钟视频只花 7.5 分钟真实时间，
如果按真实时间记账，打卡会被拖后一倍，HUD 上「本轮 x:xx / 15:00」也会和平台记录的时长对不上。

## 6. 实测（`47/47`，`../../test/fixture-watch.html`）

复刻页：7 个节点的目录树（进度字段故意混着 `progress` / `studyTime` / `percent:'52%'` / `finished:true` / 完全没有），
外加一段 `MediaRecorder` 现场录的视频（真的会播，能测真实速率）。

| 组 | 用例 | 结果 |
| --- | --- | --- |
| 读进度 | `progress:1` / `0.97` / `studyTime=1398&duration=1398` / `percent:'52%'` / `finished:true` / 无字段 | `1 / 0.97 / 1 / 0.52 / 1 / -1` |
| | `pctVal` 收 `98`、`'52%'`、`0.5` | `0.98 / 0.52 / 0.5` |
| | 子对象 `studyRecord.progress` / `.studyTime` | `0.9 / 0.8` |
| 排序 | 开局（4 个看过，104 未知）| 下标 `3`（未知的排第一档）|
| | index=3 → 下一个 | `4`（101/102/103/202 全跳）|
| | index=4 → 下一个 | `3`（回头补还没看的 104）|
| | 全部 0.99 | `-1` → 换轮 |
| | 只剩自己没看 | `-1`（不返回自己，不打转）|
| 换轮 | `startPass2` | `pass=2 / speed=1 / index=0 / HUD 提示「1 倍速复看」` |
| | 复看轮顺序 / 末尾回第 1 节 | `2→3` / `6→0` |
| | 全看过时 `advance` | 自动换轮并跳到 `nodeId=<第 1 节>` |
| 跳过 | `skipNode` 一次 | `skips=1`、`seen[102]=0.97`、耗时 1501 ms、下一个是还没看的 104 |
| 实测进度 | `96/100` / `ended` / `duration=0` | `0.96 / 1 / -1` |
| | 续播位置 `60s`、`100000ms`、`5000`（量级不对）| `0.6 / 1.0 / 丢弃，仍按 currentTime=0.1` |
| 2 倍速 | `video.playbackRate`（平台视角）| **1** |
| | 原生取值（真实速度）| **2** |
| | 平台写 `video.playbackRate = 1` 之后 | 原生仍是 **2**，平台视角仍是 **1** |
| | 实测 1 秒真实时间推进的 `currentTime` | **x=2.00** |
| | 切回 1 倍速 | 视角 1 / 真实 1 / 实测 **x=1.00** |
| HUD | 播放行 | `播放中 11:39 / 23:18 · 2×` |
| | 面板一行摘要 | `第 4/7 个 · 第 1 轮 · 2 倍速` |
| | ETA（同一份目录，只差速度）| `2x=1 小时 24 分 / 1x=2 小时 48 分`（正好一半）|
| | ETA 依据 | `按目录时长 · 还要 7 个 · 2 倍速` |
| | 已看过 4 个时 | `跳过版=38 分钟 / 全量=2 小时 48 分` |

![2 倍速播放中的状态牌](../../assets/screenshots/06-hud-courseware.png)
![复看轮（1 倍速）](../../assets/screenshots/06-hud-courseware.png)

### 6.1 端到端：真跑执行器

上面是函数级。下面是**整条链路**：`.ego/Student/Course/CourseShow.html` 把路径伪装成
`/Student/Course/CourseShow`，页面里有真会播的视频（现场 `MediaRecorder` 录 2.5 秒），
localStorage 里预置一份 v4 状态，`fetch` 拒绝（这台机器上没有平台），`driver.leave` 换成记录，
于是 `bootShow → onShow → runVideo → advance` 会完整跑一遍。

| 场景 | 观察到的 |
| --- | --- |
| `nodeId=104`（列表里进度未知） | t≈2.8 s：原生速率 **2**、`video.playbackRate` 仍 **1**、`currentTime=1.58`（1.2 秒内走了 1.58 秒）；播完 `watchMs=1998`（真实约 1.0 秒 × 2，证明打卡按进度时长记）；`seen['104']=0.82`；翻页 `nodeId=201` |
| `nodeId=102`（列表 97%） | 一帧都没播，HUD `已看过 97% · 跳过这一节`，`skips=1`，翻页 `nodeId=104`（优先去还没看的那节）|
| `nodeId=104` + 播放位置 97%（列表无进度）| 兜底路径命中：`seen['104']=0.97`、`skips=1`，翻页 `nodeId=201` |
| `nodeId=203` + 全部 99% | 跳过之后没有候选项 → 换轮：`pass=2 / speed=1 / index=0`，HUD `全部 7 个课件都已看过 95% 以上 · 从第 1 节开始 1 倍速复看`，翻页 `nodeId=101` |

![跳过已看的一节](../../assets/screenshots/06-hud-courseware.png)

## 7. 界面上的三处配套

| 位置 | 改动 |
| --- | --- |
| 动作行 | `播放中 8:42 / 23:18 · 2×` —— 进度条跑得比墙钟快时必须自证，否则像出错 |
| 副行（改成两行） | 第一行 `第 4/39 个 · 还要 35 个 · 第 1 轮 · 2 倍速`，第二行 `跳过 3 · 本轮 8:46/15:07 · 打卡 0`；原来单行会被省略号吃掉「跳过/打卡」这半句 |
| ETA | 课件段按速度折算（`coreSec / speed`），第 1 轮按「还要看的节点数」封顶；依据里标 `2 倍速` |

> **v0.10.1** 修了一个下标兜底错误：副行的「第 N 个」原来写成 `(st.index|0) || d.idx`，
> 而 `0` 是合法的下标（复看轮就从第 1 节开始），于是被 `||` 兜到上一节的下标，
> 复看轮开头会显示成「第 7/7 个」。改成 `typeof st.index === 'number' ? st.index|0 : d.idx|0`。

## 8. 限制与未验证

| 项 | 说明 |
| --- | --- |
| 真站进度字段名 | 未核对（本次会话真站登录态过期）。`progOf` 覆盖了 9 个百分比名、10 个秒数名、5 个布尔名、6 个子对象；**都没命中也不影响跳过**，会走 `probeRatio` 逐页实测，代价是每节多一次跳页（~6 秒） |
| 2 倍速与平台判定 | 平台若用「进度增量 ÷ 墙钟」核对观看真实性，2 倍速本身是能被看出来的；脚本能做的是不把速度暴露给 JS 层（`playbackRate` 恒读 1）。这条属平台策略层，未实测 |
| 复看轮的终止 | 复看轮没有「再扫一遍就算完」的判定，靠课件分满分收工（[11 §11](./11-quiz-implementation.md)）。若平台在 2 倍速下按观看分钟计分，复看轮就是用来补这段时间的 |
| 95% 阈值 | 常量 `QSC.driver.SKIP_RATIO = 0.95`，单点可改 |

## 9. v0.13：没有视频的章节不进队列

本节讲的是「看过 95% 就跳过」。还有另一类节点根本不该进队列：**课程简介 / 教学大纲**这种
`type: 'html'` 的文字章节 —— 没有播放器就没有进度，`ratioOf` 永远返回 -1，于是它们永远落在
「完全没看过」那一档，两个文字章节互相把对方算成「下一个」，一夜之间把轮次刷到 148 轮。

现在由 `QSC.courseware.plays()` 静态判定 + `QSC.driver.isDead()` 统一过滤，`nextIndex()`、
`startPass2()`、`advance()` 全部走它；标记落在 `state.novid`，重开课程也不会再撞。
细节见 [18-no-video-and-eta.md](./18-no-video-and-eta.md)。
