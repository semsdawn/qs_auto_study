# 04 · 开始学习 · 判定逻辑

> 代码：`src/core/planner.js`
> 本文档只管**判定**（该做什么、什么顺序、打卡规则）。真正执行的代码在
> [05-courseware-driver.md](./05-courseware-driver.md)，两者用 `plan.loginBridge` 这个结构对接。

## 1. 一句话

点「开始学习」→ 读一次成绩 → 按固定优先级筛出未满分的项 → 排成有序步骤 → 课件步骤如果存在，再挂一条「登录分补给」的插入规则 → 渲染成计划列表。

## 2. 判定口径

只有同时满足这两条的项才会进计划：

```js
typeof full === 'number' && full > 0     // 这门课真的开了这个计分项
score < full                              // 还没拿满
```

`full === 0` 和 `full === null` 都视为「拿不到分」，直接跳过。这和面板隐藏 `0/0` 项用的是同一套口径，但**判定发生在数据层**，面板只是不再显示。

因此每门课实际参与计划的项是 3 个以内：

| 项 | 参与计划 | 说明 |
| --- | --- | --- |
| 登录得分 | ✅ | 但只作为课件步骤的附属规则，不单独成步 |
| 课件学习 | ✅ | 主步骤 |
| 网络资料学习 | ✅ | 主步骤 |
| 课程作业 | ⛔ | 本轮不处理，只在计划里列为「不处理」 |
| 签到 / 学校资料 / 讨论 / 直播录播 | ⛔ | 满分为 0，不进计划 |
| 纸质作业及参加活动 | ⛔ | 满分为 null，不进计划 |

## 3. 步骤顺序

顺序写死在 `QSC.planner.ORDER`，不参与排序计算：

```js
[
  { key: 'study', kind: 'courseware', label: '课件学习',     action: '播放课件' },
  { key: 'ebook', kind: 'ebook',      label: '网络资料学习', action: '打开网络资料' },
]
```

规则是「前面的没做完，不跳到后面」，所以是**串行**的，不是并行。

## 4. 登录分补给

### 规则原话

> 如果登录得分未满分则课件学习的时候进行时间累计统计，每满 15 分组的课件学习之后的下个视频跳转前先跳转一次登录得分的操作，然后再执行下个视频的跳转。

### 落地成五条约束

1. **检查点是「切到下一个视频之前」这一个动作**，不是持续监听播放进度。播放中不查，只在切视频时查一次。
2. **每次检查只判一次**：累计观看时长 ≥ 阈值？是就打一次卡，否就什么都不做。
3. **打卡之后计时器清零**，从 0 重新累计。
4. **没打卡就不清零**，累计继续往上走——所以一个小视频单独不够 15 分钟，会和后面的视频累计凑满。
5. **只在课件步骤存在、且登录未满分时启用**。登录补给挂在课件学习的时长累计上，课件已满分就没有检查点——这时即使登录分没满，也不会有打卡（`note` 写明「本轮不跑课件学习，没有检查点」）。次数上限 = 登录缺口，补满即止。

### 为什么阈值只能有一个

早期实现把阈值做成阶梯（15 / 30 / 45 各触发一次，不清零），这是错的：

> 某个视频一次看了 40 分钟 → 切视频时满足 15，打卡，阈值升到 30
> → 下次切视频累计仍 ≥ 30，再打卡，阈值升到 45
> → 第三次切视频累计仍 ≥ 45，又打卡

**累计 40 分钟被连打三次卡**。既不符合「满 15 分钟打卡一次」的本意，也是行为检测里最容易抓的密集特征。

改成单阈值 + 清零后，同样 40 分钟只打一次卡，剩下的 25 分钟作废（不结转）。这是有意的：宁可少拿，不要出现机械的连击。

### 阈值与抖动

```js
POLICY.LOGIN_BRIDGE_THRESHOLD_MIN = 15   // 满这么多分钟才打卡
POLICY.LOGIN_BRIDGE_JITTER_MIN    = 2    // 阈值随机后移 0~2 分钟
```

固定「每次都是 15:00 整」是很明显的机器节奏，所以实际判定用 `[15, 17]` 区间内的随机值（`thresholdRange`）。

计划里同时给出名义值 `thresholdMinutes: 15` 和区间 `thresholdRange: [15, 17]`，执行器用区间。要严格 15 分钟就把 `POLICY.LOGIN_BRIDGE_JITTER_MIN` 设成 0。

## 5. 输出结构

```jsonc
{
  "ok": true,
  "status": "pending",                    // pending | done
  "courseKey": "3382:15513",
  "courseName": "形势与政策4(专升本)",
  "createdAt": "2026-11-25T…",
  "metrics": {
    "login": { "key":"login", "present":true, "trackable":true, "name":"登录得分",
               "full":15, "score":13, "gap":2, "done":false },
    "study": { … "full":35, "score":0, "gap":35, "done":false },
    "ebook": { … "full":25, "score":0, "gap":25, "done":false },
    "quiz":  { … "full":25, "score":0, "gap":25, "done":false }
  },
  "steps": [
    { "key":"study", "kind":"courseware", "label":"课件学习", "action":"播放课件",
      "metric":"study", "gap":35, "have":0, "full":35, "reason":"0/35，还差 35 分" },
    { "key":"ebook", "kind":"ebook", "label":"网络资料学习", "action":"打开网络资料",
      "metric":"ebook", "gap":25, "have":0, "full":25, "reason":"0/25，还差 25 分" }
  ],
  "loginBridge": {
    "enabled": true,
    "checkpoint": "before-video-switch",   // 只在切视频前检查，播放中不查
    "thresholdMinutes": 15,                // 名义阈值
    "jitterMinutes": 2,
    "thresholdRange": [15, 17],            // 执行器用的实际判定区间
    "resetOnTrigger": true,                // 打卡后计时清零
    "missing": 2,
    "maxTriggers": 2,
    "usedTriggers": 0,
    "note": "每次切到下一个视频前检查一次：累计观看满 15~17 分钟就打卡，打卡后计时清零；登录分还差 2 次，补满即止"
  },
  "deferred": [
    { "key":"quiz", "name":"课程作业", "gap":25, "reason":"课程作业 0/25，本轮不处理" }
  ]
}
```

`metrics` 保留全部四项，`steps` 只放要做的，`deferred` 放明确不做的——三者分工清楚，后面加「课程作业」只要把它挪进 `ORDER`。

## 6. 边界场景实测

用真实成绩构造各种状态跑出来的结果：

| 场景 | steps | loginBridge |
| --- | --- | --- |
| 真实数据（课件 0/35、网络资料 0/25、登录 13/15） | `study(35) → ebook(25)` | 开，最多 2 次 |
| 课件已满、网络资料未满 | `ebook(25)` | 关 —— 「本轮不跑课件学习，没有挂载点」 |
| 登录已满、两项都未满 | `study(35) → ebook(25)` | 关 —— 「登录得分已满分」 |
| 三项全满 | `[]`，`status: done` | 关 |
| 登录已满 + 课件已满 | `ebook(25)` | 关 |
| 成绩读不到 | `[]`，`ok: false` | 无 |

第 2 行是设计上最容易搞错的地方：课件已经满分了，登录还差 3 分，**不会**凭空产生一个「登录任务」——因为登录分本来就不是独立任务，它是课件学习的副产品。

### 打卡节奏模拟

拿真实计划（阈值 15、上限 2 次）跑一个和规则等价的模拟器，验证清零行为：

| 视频时长序列 | 实际得到 | 过程 |
| --- | --- | --- |
| `[8, 8, 8, 8]` | 2 次 | 16 分打卡清零 → 再 16 分打卡 |
| `[40, 5, 5]` | **1 次** | 40 分打卡清零 → 5 分跳过 → 10 分跳过 |
| `[10, 10, 10]` | 1 次 | 10 跳过 → 20 打卡清零 → 10 跳过 |
| `[20]` | 1 次 | 20 分打卡清零 |
| `[3,3,3,3,3,3]` | 1 次 | 3/6/9/12 跳过 → 15 打卡清零 → 3 跳过 |

第二行是关键：**40 分钟的长视频只打一次卡**，不会因为余额过大在后续几次切换里连击。旧阶梯写法在同样输入下会打出 2 次。

## 7. 执行器怎么写（v0.4 已落地）

计划对象已经把所有判定结果固定下来了，执行器只需要照着跑，不需要重新判断：

```js
const bridge = plan.loginBridge;
let acc = 0;   // 累计观看时长
let used = 0;  // 已打卡次数

const pickThreshold = () => {
  const [lo, hi] = bridge.thresholdRange;   // [15, 17]
  return lo + Math.random() * (hi - lo);
};

for (const node of coursewareNodes) {
  play(node);                               // 播放，acc 随进度增长

  // —— 切到下一个视频之前，唯一的检查点 ——
  if (bridge.enabled && used < bridge.maxTriggers && acc >= pickThreshold()) {
    doLoginBoost();                         // 跳一次登录操作
    used += 1;
    acc = 0;                                // 计时器清零，重新累计
  }

  goto(nextNode);                           // 再执行跳转
}
// 全部跑完 → 重新读成绩 → 重新 build → 未满分则继续
```

三个必须遵守的点：

1. **检查只在切视频这一处**，播放中途不要顺手判断——否则又变成「随时触发」。
2. **打卡必须清零**，不清零会让长视频在后续几次切换里连击。
3. **每轮结束要重新读成绩再 build**，`loginBridge.maxTriggers` 只是生成计划那一刻的快照，平台会异步结算。

落地成代码后的对应关系（`src/core/driver.js`）：

| 伪代码 | 实际实现 | 实测 |
| --- | --- | --- |
| `acc += 播放时长` | `video.addEventListener('timeupdate')` → `driver.localMs`，跳页前 `settle()` 写进 `state.watchMs` | 跨页累计 32062ms |
| `if (acc >= pickThreshold())` | `advance()` 里的 `watchMs >= thresholdMs`，`thresholdMs` 在开始/打卡后重算 | 15~17 分钟区间实测 956s、998s |
| `doLoginBoost()` | `punch()` → 打开 `CourseStudy?tabType=score`，`doPunch()` 等 9~12s 后读分再返回 | 打卡后课件分 0.3 → 0.4 |
| `acc = 0` | `punch()` 与 `doPunch()` 都清零，两处都做是防中途刷新重复计入 | — |
| `goto(nextNode)` | `index = (index + 1) % nodes.length`，越界时 `round += 1` | 末尾回第一个，第 2 轮 |
| `重新读成绩 → 未满分则继续` | 每个课件页 `readScore()`；满分则 `finish()` | 判据 `metric(study).done` |

## 8. 反检测约束（给执行器）

本阶段不实现执行，但计划数据结构已经给执行器留好了位置：

| 约束 | 在哪 |
| --- | --- |
| 阈值不落在整分钟 | `jitterMinutes` / `thresholdRange` |
| 检查点唯一，不随时触发 | `checkpoint: 'before-video-switch'` |
| 打卡后清零，避免长视频连击 | `resetOnTrigger` |
| 打卡频率受登录缺口限制，不会无限刷 | `maxTriggers` |
| 步骤串行，不并发开多个学习流程 | `steps` 是有序数组 |
| 不伪造请求，只走页面已有入口（`openCourseware` 等） | 执行器约定，见 03 文档第 8 节 |

后续实现课件播放时，时长节奏、切视频间隔、登录补给的跳转方式都要继续按「像人」来设计，不能出现固定秒数的循环。
