# 不让标签页睡着：脚本能做什么、不能做什么（v0.12）

> 上一篇 [16-record-keepalive.md](./16-record-keepalive.md) 的根因是「后台标签页被冻住 → 页面 JS 全停 → 平台记账心跳断」。
> 这一篇只讲一件事：**脚本能不能主动让页面别睡**。
> 结论：能做的有三层（Web Lock / 屏幕唤醒锁 / 有声），都已经在 v0.12 里；**Edge 的「睡眠标签页」这一层站点没有 API 能退出**，只有用户设置能保证。

## 1. 三层手段

| 层 | API | 挡的是什么 | 代价 |
| --- | --- | --- | --- |
| **Web Lock**（主） | `navigator.locks.request('qsc-chalk-awake', {mode:'exclusive'}, () => 永不 resolve 的 promise)` | Chromium 的页面冻结策略（`PageFreezingPolicy`）会跳过「持有 Web Lock」或「有未提交 IndexedDB 事务」的页面 | 零：不上 UI、不发请求、不改 DOM、页面脚本自己看不出来 |
| **屏幕唤醒锁** | `navigator.wakeLock.request('screen')` | 屏幕/设备进入休眠（屏保、显示超时） | 零；但**只在页面可见时有效**，切后台会被浏览器自行释放，所以每次回到可见都要重新申请 |
| **有声** | 见 16 篇的 `QSC.player.AUDIO` | 浏览器与 Edge 的睡眠标签页都排除「正在出声」的页面 | 需要用户手势才能放声音，脚本伪造不了 |

为什么把 Web Lock 放在第一位：它是**唯一一个不需要用户手势、不需要权限、也不改变页面行为**的机制，
而且正是 Chromium 冻结策略里明确核查的条件；出问题只可能"没生效"，不可能"帮倒忙"。

## 2. 实现要点（`src/core/awake.js`）

```js
// 持锁：callback 返回一个永不 settle 的 promise —— 锁就一直被这个页面占着
navigator.locks.request('qsc-chalk-awake', { mode: 'exclusive' }, () => hold);
// 放锁：stop() 时 resolve 它
hold_release();
```

| 细节 | 为什么 |
| --- | --- |
| `start()` 幂等，`driver.bootShow / bootStudy / bootMaterials / bootQuiz` 各调一次 | 每次整页跳转都是新文档，锁要重新持；资料页那 5 分钟驻留段落尤其需要 |
| `visibilitychange → 可见时重申请` | 唤醒锁在切后台时被浏览器释放，不解绑的话回到前台就再也拿不到 |
| `driver.stop() / finish() / fail()` 里 `awake.stop()` | 收工、停止、失败都把锁与唤醒锁放掉，不给浏览器留一个"永远不睡"的页面 |
| 唤醒锁失败 3 次就不再试 | 有些环境直接拒（不可见 / 策略），不必每 3 秒打一次 |
| HUD 副行 `不睡` / 不睡·半 | 锁到手写 `不睡`，只有唤醒锁写 `不睡·半`，都没有就不写 |

## 3. 实测

### 函数级（`../../test/fixture-watch.html`，75/75）

| 断言 | 结果 |
| --- | --- |
| 支持 Web Locks | `true` |
| 持到了防睡锁 | `navigator.locks.query().held` 里出现 `qsc-chalk-awake` |
| 牌子报「不睡」 | `badge() === '不睡'`，HUD 副行末尾出现 `不睡` |
| 停止后把锁放掉 | `held` 里只剩别的页面的锁，`awake.locked === false` |
| 回归 | v0.11 的 70 条（记账 / 冻醒 / 卡死升级 / 音量 / 进度 / 倍速 / ETA）全绿 |

### 真站（v0.12.1，`nodeId=kcjs_10`）

| 检查 | 结果 |
| --- | --- |
| 锁 | `{supported:true, locked:true, heldSec:37, requests:1}`，`navigator.locks.query()` = `["qsc-chalk-awake"]` |
| 唤醒锁 | `wake:true, wakeTries:1, wakeDenied:0` —— 一次就拿到 |
| 播放/记账 | 一帧没被打断：`0:15 → 1:11 / 11:59`（2 倍速）、`记账 0分` 照常推进 |
| 牌子 | `跳过 1 · 本轮 173:20 · 打卡 0 · 记账 0分 · 不睡` |

![防睡状态](../../assets/screenshots/06-hud-courseware.png)

### 测不出差异的那一半（要如实说）

想在 ego lite 里量「持锁 vs 不持锁」的差别，失败了 —— 因为这个浏览器的后台标签页**根本不会被冻**：

```
实验：两个标签页各跑一个 Worker 500ms 心跳，一个持 Web Lock 一个不持，
      再切到第三个标签页把它们放到后台，等 510 秒。

结果：两页的 maxGap 都只有 ~510ms、bigGaps 都是 0 —— 一帧都没停过。
原因：Target.activateTarget 切走之后，两个页面自己报的仍然是 visibilityState=visible；
      ego lite 没有实现「非活动标签页 = hidden」，冻结策略自然不触发。
```

也就是说：

1. **ego lite 里这套锁用不上，但也不会有副作用**（页面行为、播放、记账全都没变）；
2. 真正的价值在**会冻标签页的浏览器**（Edge / 原生 Chrome）上；
3. 也因此可以反推：用户 11-28 早上那 4 小时空白**只可能发生在 Edge 那种会冻标签页的环境里**，
   ego lite 这边从来没冻过（这也是为什么之前几轮"后台播放"实测都是干净通过的）。

## 4. 做不到的部分

| 想做的事 | 为什么做不到 |
| --- | --- |
| 让 Edge 不把我们列进「睡眠标签页」 | 这是 Edge 自己的省电策略，站点没有任何 API、响应头或权限能退出；只有用户在设置里加白名单 |
| 阻止系统休眠 / 合盖 | 浏览器没有这个能力（唤醒锁只管屏幕） |
| 无手势就放声音 | 自动播放策略只认「用户激活」，脚本造不出来（见 16 篇的 `waitGesture`） |
| 后台强行执行 JS | 冻结是进程级的，页面里没有任何 API 能拒绝；能做的是"别被冻"和"醒了立刻补" |

## 5. 建议的用法

1. 脚本侧：什么都不用做 —— `不睡` 出现就说明锁和唤醒锁都到位了。
2. 浏览器侧（真正管用的一条）：Edge → 设置 → 系统和性能 → **睡眠标签页** → 把
   `degree.qingshuxuetang.com` 加进「永不睡眠」，或直接关掉这个功能。
3. 万一还是被冻：16 篇那三层（记账看护 / 冻醒补账 / 卡死升级）会在恢复后立刻把账接上，
   HUD 会弹「页面被冻住过 · 断档 N 秒 · 已补记账」；冻住期间的时长补不回来，但之后不再丢。
