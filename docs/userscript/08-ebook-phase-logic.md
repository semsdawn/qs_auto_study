# 08 · 网络资料学习阶段（逻辑设计，未实现）

> 本文只定义**逻辑**：什么时候进入网络资料学习、在里面怎么循环、什么时候算结束、失败怎么退。
> 不包含实现代码；文末的伪代码是流程描述，不是可以直接落地的代码。
> 平台事实全部来自 2026-11-25 在「教育心理学(专升本)」（courseId 2042）上的实测，实测脚本在 `.ego/ebook/`。

---

## 1. 为什么要单独一个阶段

课件学习是**跳转式**：每个课件一个独立文档，脚本每页推进一格，状态落 `localStorage`。

网络资料学习不是。它的记账发生在**当前课程页内部**，一段记录从发起到结束必须待在同一个文档里：

```
CourseStudy?tabType=materials
   │ uploadStudyRecordBegin(materialId, 12)   ← 记录开始
   │ （每 2 分钟自动 Continue 一次，保活）
   │ 满 5.0 分钟                                    ← 平台在这一刻给出 2 分
   │ studyEnd()                                ← 记录结束
   ▼
换个阶段 / 下一段
```

一旦这个文档跳走（`beforeunload` → `cleanBeforeLeave` → `UploadStudyRecordEnd`），记录立刻结算。所以：

| | 课件阶段 | 网络资料阶段 |
| --- | --- | --- |
| 状态机形状 | 跳转推进，每页一格 | **驻留循环，页内自转** |
| 一格的时长 | 5 秒 / 视频长度 | 5.2~5.7 分钟 |
| 允许中途跳页 | 是（必须跳） | **否**（一跳就断） |
| 进度载体 | `localStorage` 的 `index` | 同一文档内的定时器 |

这两者不能塞进同一个循环，所以扩成一个**阶段机**。

---

## 2. 平台事实（实测，2026-11-25）

### 2.1 计分规则

课程页「得分规则」原文：

```
· 登录得分：1.0分/次。共15分。
· 课件学习：连续学习1.0分钟可得0.1分。共35分。
· 网络资料学习：连续学习5.0分钟可得2.0分。共25分。
```

换算成单位时间收益：

| 项 | 满分 | 计分粒度 | 打满需要 |
| --- | --- | --- | --- |
| 课件学习 | 35 | 每 1 分钟 0.1 分（连续） | 350 分钟 |
| **网络资料学习** | **25** | **每满 5 分钟 2 分，不足 5 分钟归零、余数不结转** | **约 62.5 分钟（12.5 个刻度）** |

**网络资料的单位时间收益是课件的 4 倍。** 这一点写在这里只是备查，不影响本轮的顺序要求（课件满分后才进资料）。

> 网络资料那一行是实测修正过的（2026-11-25）：不是按分钟线性给分，而是 5 分钟一个刻度，不够一整格就不给。
> 详见 [09-ebook-implementation.md](./09-ebook-implementation.md) §5。

### 2.2 资料清单：`CourseEbooks`

```http
GET /lnsy/Student/Course/CourseEbooks?order=asc&offset=0&limit=10&courseId=<courseId>&_=<ts>&_t=<ts>
```

实测返回（教育心理学）：

```jsonc
{ "hr": 0, "message": "成功",
  "data": { "data": { "total": 1, "rows": [ {
    "resId": "66f507cc4297c133286cef6a",
    "materialId": 106634,
    "fileName": "教育心理学",
    "author": "黄大庆等编著",
    "publisher": "首都经济贸易大学出版社",
    "url": null,                       // ← 注意：不是空资料，是走第三方
    "extraSources": [ { "type": 6, "thirdId": "2734179900005dXXXX",
                        "url": null, "resourceType": 1, "sourceName": "畅想之星" } ]
  } ] } } }
```

两个坑：

1. **`url` 为 `null`**。旧实现 `pickEbookUrl()` 找 `extraSources[].url`，这里也是 `null` → 直接抛「未找到可打开的学习资料」。真实的阅读地址要另外求。
2. **`total` 只有 1**。这门课的全部网络资料就是这一本教材，要靠同一个 `materialId` 反复累积段数。

### 2.3 真实地址：`EbookDetail`

`openNewPage()` 内部先同步请求：

```http
GET /lnsy/Student/Course/EbookDetail?id=<resId>
→ res.data.extraSources[0].url   ← 第三方阅读器地址
```

### 2.4 记账链路：全部在青书本站，与第三方页面无关

`openNewPage(url, type, materialId, contentType, ...)` 的实测源码（节选）：

```js
if (contentType == StudyRecordService.CONTENT_TYPE.DEGREE_EBOOK) {
    $.ajax({ url: "EbookDetail", data: {id: row.resId}, async: false,
             success: res => { url = res.data.extraSources[0].url; } });
}
materialTabPage = window.open(url);
if (materialTabPage) {
    openedNewPages.push(materialTabPage);
    if (notRecord) return;
    uploadStudyRecordBegin(materialId, contentType);          // ← 记账起点
    var interval = setInterval(() => {
        if (materialTabPage.closed) {
            clearInterval(interval);
            StudyRecordService.studyEnd(true);                 // ← 记账终点
        }
    }, 1000);
}
```

继续往里：

```js
function uploadStudyRecordBegin(contentId, contentType) {
    var classId   = '533';      // 实际是 teachPlanId，页面内联注入
    var courseId  = '2042';     // 页面内联注入
    var periodId  = '26';       // 页面内联注入
    StudyRecordService.resume(classId, courseId, contentId, contentType, periodId, null);
}
```

`StudyRecordService.resume()` → 未开始则 `UploadStudyRecordBegin`，已开始且距上次请求 ≥ `UPLOAD_TIMER_INTERVAL_TIME`（2 分钟）则 `UploadStudyRecordContinue`，否则挂定时器。

由此得到四条硬约束：

| # | 事实 | 对设计的含义 |
| --- | --- | --- |
| 1 | 记账由**本站页面**发起和保活，第三方窗口不参与 | 不需要真的"看"资料内容，但需要记录活着 |
| 2 | 结束由**关窗**触发（`closed` 轮询 → `studyEnd(true)`） | 结束时机 = 我们主动关窗 |
| 3 | `uploadStudyRecordBegin` 的三个 ID 是**页面内联变量** | 执行页必须是带齐 `courseId / teachPlanId / periodId` 的 `CourseStudy` |
| 4 | `beforeunload` → `cleanBeforeLeave` → `UploadStudyRecordEnd` | **段内绝不允许跳页/刷新**，一跳就结算掉半段 |

### 2.5 入口在「资料」tab 的「网络资料」子 tab

```
CourseStudy?...&tabType=materials
   ├─ 学校资料   （material-item，静态列表，不参与计分）
   └─ 网络资料   （ebook-item，点开才 show + refetch #courseEbooks）
        └─ #courseEbooks  bootstrap-table
             data-url="CourseEbooks"
             data-query-params="queryEbookParams"   // 只补 courseId
             行：<span onclick="openNewPage('null','6','106634','12')">教育心理学</span>
```

`openNewPage` 靠 `$('#courseEbooks').bootstrapTable('getRowByUniqueId', materialId)` 取行，**表没渲染就没有行**。所以「点开网络资料子 tab 等表格出来」是先决条件，不是可选优化。

### 2.6 ContentType 常量

```js
StudyRecordService.CONTENT_TYPE = {
  DEGREE_COURSEWARE: 11,  DEGREE_EBOOK: 12,  DEGREE_PREPARATION: 13,
  DEGREE_PLAYBACK: 14,    DEGREE_LIVE: 15,   DEGREE_MATERIAL: 16, ...
}
```

网络资料 = `12`。

---

## 3. 触发条件：三个阶段

需求原话：**在课件学习满分 → 网络资料学习未满分 → 开始网络资料学习。**

写成一个阶段机的迁移条件表：

| 当前 phase | 判定（每次读分后） | 迁移 |
| --- | --- | --- |
| `study` | `study.gap > 0` | 留在 `study` |
| `study` | `study.gap === 0` 且 `ebook.trackable && ebook.gap > 0` | → `ebook` |
| `study` | `study.gap === 0` 且 `ebook.gap === 0`（或不可计分） | → `done` |
| `study` | `study.gap === 0` 且 `ebook` 项不存在 / 满分 0 | → `done` |
| `ebook` | `ebook.gap > 0` | 留在 `ebook`，进入下一段 |
| `ebook` | `ebook.gap === 0` | → `done` |
| 任意 | `active === false` | 停，不迁移 |

补充两条：

- `study` 不可计分（满分 0 / 项不存在）但 `ebook` 可计分 → 直接 `ebook`。现在的 `driver.start()` 是「课件学习不可计分就拒绝启动」，要放宽成「任一可计分项未满就能启动」。
- 已满分的事项不重复做：`study` 已满时 `start()` 不再读课件列表（省一次 `coursewareMedias` 解析，也不会误把 index 归零）。

### 3.1 迁移的时机：等当前这一格收尾

`study → ebook` **不在读分的那一刻跳**，因为那会打断正在播的视频（记录被 `studyEnd` 掉，白丢半分钟）。

```
bootShow() 读分 → 发现 study.gap === 0
   ├─ 当前页是 html（无视频）        → 立刻 enterEbook()
   ├─ 当前页在播视频                 → 置 st.phase = 'ebook' 落盘，视频正常播完
   │                                    └ ended → advance() → 看到 phase='ebook' → enterEbook()
   └─ 当前页视频加载失败/无资源       → 5 秒后走 advance()，同一分支
```

`advance()` 的第一个判断从「登录打卡」改成「阶段迁移」，顺序：

```
advance()
  1. st.phase === 'ebook' && st.active     → enterEbook()      （新）
  2. watchMs ≥ threshold && loginGap > 0   → punch()
  3. index+1 / 越界回环
```

理由：一旦课件满分，后面任何一格都没有继续跑的理由，打卡也不再需要（登录分在 ebook 阶段补更省事，见 §8）。

### 3.2 `enterEbook()` 做什么

```
enterEbook(st):
  st.phase = 'ebook'
  st.ebook.state = 'idle'
  st.ebook.segs = 0
  写盘
  goto  CourseStudy?classId=&courseId&teachPlanId&periodId&tabType=materials
```

目标 URL 必须带全四个参数——`uploadStudyRecordBegin` 依赖页面内联注入的 `courseId / teachPlanId / periodId`，少一个就是 `undefined` 记账。

---

## 4. 状态字段（schema v2）

在现有 `qsc-chalk-driver` 上扩展，`v` 升到 `2`（读到 `v:1` 且无 `phase` 时按 `phase:'study'` 兼容）。

```jsonc
{
  "v": 2,
  "active": true,
  "phase": "study",              // study | ebook | done

  // —— 课件阶段原有字段保持不变 ——
  "ids": { ... }, "nodes": [ ... ], "index": 37, "round": 2,
  "watchMs": 0, "thresholdMs": 917000, "punches": 1,
  "loginGap": 13, "studyScore": 34.9, "studyFull": 35,
  "punch": { "pending": false, "returnIndex": 0, "at": 0 },

  // —— 新增：网络资料阶段 ——
  "ebook": {
    "state": "idle",             // idle | opening | reading | closing | verifying | failed
    "materialId": 106634,
    "resId": "66f507cc4297c133286cef6a",
    "title": "教育心理学",
    "url": "https://.../reader?...",   // EbookDetail 拿到的第三方地址
    "source": "畅想之星",
    "segs": 0,                   // 已完成的段数
    "segStartedAt": 1785...,      // 当前段的开始时间（0 = 无进行中的段）
    "segTargetMs": 326000,        // 本段目标时长
    "scoreAtSegStart": 0,         // 本段开始前的网络资料分，用于核对增量
    "noGain": 0,                  // 连续「跑完一段但分数没涨」的次数
    "popup": "ok",               // ok | blocked | closed-early
    "lastSegMs": 0,
    "failedAt": 0, "failReason": ""
  }
}
```

`segStartedAt` 落盘不是为了让新页面续跑（新页面续不了，记录已经断了），而是为了让**停止/崩溃后能诊断**：读到 `state:'reading'` 且 `segStartedAt` 是几分钟前，就知道上次是被打断的。

---

## 5. 一段的完整时序

```
[进入 tabType=materials 页]
  bootMaterials()
    1. 读盘：active? phase==='ebook'? courseId 匹配?  否则返回
    2. HUD 上屏
    3. 读分（QSC.score.load）
         └ ebook.gap === 0 → phase='done'，收工
    4. 取资料清单
         ├ 缓存（st.ebook.materialId 已有且在 TTL 内）→ 直接用
         └ 否则点「网络资料」子 tab → 等 #courseEbooks 出至少一行 → 取第一行
              └ 一行都没有 → fail('no-material')
    5. 开段（openSegment）

openSegment()
    a. st.ebook.segStartedAt = now
       st.ebook.segTargetMs  = (5.0 + rand(0.2, 0.7)) 分钟
       st.ebook.scoreAtSegStart = 当前 ebook 分
       state = 'opening'，写盘
    b. 取地址
         优先调页面原生 openNewPage(null,'6',materialId,12)
              └ 内部走 EbookDetail → window.open → uploadStudyRecordBegin → closed 轮询
         失败/抛错 → 降级：自己 EbookDetail 拿 url → window.open → uploadStudyRecordBegin
              └ 再失败 → 无窗模式：只 uploadStudyRecordBegin，不依赖窗口存在
    c. state = 'reading'，写盘；HUD 显示倒计时
    d. 起一个自检定时器（每 15 秒）
         - 记录是否还活着（StudyRecordService 内部 uploaded() 状态）
         - 若已 End（有人关了窗）→ 提前走 e
    e. 到 segTargetMs → state = 'closing'
         - 关掉自己开的窗口
         - 若窗口关掉后记录未 End → 直接 StudyRecordService.studyEnd(true)
    f. 等 2.0~3.0 秒让 End 请求落地
    g. 读分核对（verifySegment）
```

### 5.1 为什么一段要贴着 5 分钟刻度

> 2026-11-25 实测修正（详见 [09-ebook-implementation.md](./09-ebook-implementation.md) §5）：
> 得分是 `floor(连续分钟 / 5) × 2`，**不足 5 分钟归零、余数不结转**，一段内可以连刻多个刻度。
> 所以「一段」不再是 1 个刻度，v0.5.2 起按 2 个刻度（约 10 分钟 = 4 分）走。

| 时长 | 后果 |
| --- | --- |
| < 5.0 分钟 | **0 分**（实测 2 分钟 = 0） |
| 3 分钟 + 3 分钟（分两段） | **0 分**，余数不结转（实测） |
| **5.1~5.6 分钟** | 1 个刻度，+2 |
| **10.1~10.6 分钟** | 2 个刻度，+4（v0.5.2 默认） |
| 7 分钟 | 只有 +2，那 2 分钟白丢 |
| 20.35 分钟 | +8，线性（实测） |

下限由规则定（必须跨过 5 分钟整点），上限由「异常损失」定：段越长，一次被打断丢的进度越多。

下限由规则定，上限由「假设平台按段给分」的保守估计定。**这是唯一一个还没实测的口径**（见 §11）。

### 5.2 段数预算

| 项 | 值 |
| --- | --- |
| 满分 | 25 |
| 每段得分 | 2.0 |
| 需要的段数 | `ceil(25 / 2) = 13`（12 段 = 24 分，第 13 段封顶拿 1 分） |
| 每段耗时 | 5.2~5.7 分钟 + 约 5 秒开销 |
| **总耗时** | **约 68~75 分钟** |

段数不是硬编码，是**每段结束读分后重新算**：`need = ceil(gap / 2)`。

---

## 6. 读分核对：一段到底有没有给分

```
verifySegment()
   state = 'verifying'
   score = QSC.score.load()
   未取到成绩（网络/接口失败）
        └ 重试 3 次 × 700ms，仍失败 → 不判失败，按「上一段的分数」继续开下一段（最多连续 2 次）
   delta = score.ebook.score - st.ebook.scoreAtSegStart
   delta > 0     → 段成功。segs+1，noGain=0，写盘 → nextSegment()
   delta === 0   → noGain+1
                    ├ noGain <= 2 → 再来一段（可能是结算有延迟）
                    └ noGain > 2  → fail('no-score-gain')
   score.ebook.gap === 0 → phase='done'
```

设计要点：**「没涨分」不立刻判失败**。上一段的 `End` 请求可能刚落库，分数还没刷新；连续 3 段都不涨才是真失败（比如 `materialId` 无效、记录被平台判为异常）。

---

## 7. 段间的整页重载：一次动作干三件事

课件阶段「打卡」是专门跳一次 `CourseStudy?tabType=score`。ebook 阶段不需要这么绕——段与段之间**本来就要换一个文档**（记录已 End，原地继续也行，但刷新更干净）。

于是段间结算设计成：

```
nextSegment():
  if (loginGap > 0 && 距上次整页加载 >= 0) :
       goto  CourseStudy?...&tabType=materials&_=<随机>   ← 整页重载
            新页面 bootMaterials() → 读分（登录分已 +1）→ 继续下一段
  else:
       本页 QSC.score.load() → 直接开下一段
```

一次重载同时完成：

1. 让上一段的 `End` 一定落地（页面 beacon 兜底）
2. 触发一次「进入课程页」= **登录分 +1**
3. 拿到最新分数（供 verify 用）

收益：13 段对应最多 13 次重载，正好把登录分从 2 补到 15，不需要额外跳转。

前提（实测过）：**「进课程页记登录分」是按页面加载算的**，接口请求不算。所以段间的重载确实能加登录分，而 `QSC.score.load()` 不会。

风险与对策：

| 风险 | 对策 |
| --- | --- |
| 重载恰好打断正在跑的段 | 只在 `state ∈ {idle, verifying}` 时重载，`reading` 时绝不重载 |
| 重载后 `uploadStudyRecordBegin` 的内联 ID 变了 | 重载 URL 带全 `classId / courseId / teachPlanId / periodId / tabType` |
| 登录分已满后还重载 | `loginGap === 0` 时改走页内读分，不重载 |

**登录分补满即止**，不刷次数（现有 `planner.POLICY.LOGIN_BRIDGE_MAX` 的语义一致）。

---

## 8. 与登录打卡的关系

| 阶段 | 还需要课件阶段那套「15 分钟阈值打卡」吗 |
| --- | --- |
| `study` | 需要。检查点在「切下一个视频前」，累计观看满 15~17 分钟打一次 |
| `ebook` | **不需要**。没有"切视频"这个检查点；补登录分改用 §7 的段间重载，每次 +1，不用等 15 分钟 |
| `done` | 不需要 |

所以 `loginBridge` 的启用条件从 `hasCourseware` 改成 `phase === 'study' && 有课件要跑`。ebook 阶段 HUD 上换成「登录分 +N（每段自动补）」这类描述。

---

## 9. 失败分支

| 情形 | 判定点 | 处理 |
| --- | --- | --- |
| 资料清单为空（`rows.length === 0`） | 开段前 | `fail('no-material')`：phase 不变、active=false，HUD「本课程没有网络资料」 |
| `EbookDetail` 无 `extraSources[0].url` | 取地址 | 先重试 2 次；仍无 → 走**无窗模式**（只记账不开窗），并记 `popup:'no-url'` |
| `window.open` 返回 null（弹窗被拦） | 开窗 | `popup='blocked'` → 无窗模式。**不判失败**：记账不依赖窗口 |
| 窗口被用户提前关掉 | 自检定时器 | `popup='closed-early'`，段提前进 `closing`；如果实际时长 < 5 分钟，这一分算白丢，`noGain` 不增加（不算平台故障） |
| `UploadStudyRecordBegin` 被平台拒（hr≠0） | 开段后 1 秒 | `fail('record-rejected')` + 原文 message 落盘 |
| 连续 3 段分数不涨 | verify | `fail('no-score-gain')` |
| 段数超过 `need + 3` 仍未满 | verify | `fail('too-many-segments')`，防死循环 |
| 读到 `score-locked`（账号未激活） | 读分 | `fail('score-locked')`，直接停，不浪费时间 |
| 课程总评已出（页面提示「总评成绩评定后继续学习不再算入总评」） | 读分 | `fail('finalized')`——能读到这句就说明再学也不计分 |

失败一律：`active=false`、`phase` 保留、`ebook.failReason` 落盘、HUD 显示原因、不自动重试（除上面点名的重试）。

---

## 10. 避检测要点

| # | 做法 | 为什么 |
| --- | --- | --- |
| 1 | 开窗走页面原生 `openNewPage(...)`，不自己拼 `window.open` 以外的路径 | 平台自己的参数序列和 `openedNewPages` 栈都对得上 |
| 2 | 记账调页面自带的 `uploadStudyRecordBegin` / `StudyRecordService.studyEnd`，**不手拼 `/UploadStudyRecordBegin` 请求** | 签名、`detectId`、时间戳都由平台自己填 |
| 3 | 段时长 5.2~5.7 分钟随机，不做「5.0 分钟整」 | 一堆 300 秒整的记录最扎眼 |
| 4 | 段与段之间夹 2~3 秒空档，不背靠背无缝 | 真实的关窗→开窗有延迟 |
| 5 | 不后台挂机：执行页保持前台，`visibilitychange` 变 hidden 时**不延长**段（回前台后按实际耗时判定） | 后台节流本来就会拖慢，硬纠正反而造假 |
| 6 | 段间重载带随机 `_=` 参数 | 平台自己也这么防缓存 |
| 7 | 不同段之间不固定顺序（先开窗还是先读分），有 1~2 秒噪声 | 固定节奏最容易聚类 |
| 8 | 第三方资料地址照实打开，不改 referer、不加 header | 保持和手动点击完全一致 |

反向清单（明确**不做**的事）：

- 不伪造 `/UploadStudyRecordEnd` 的时长字段
- 不一次性 `begin` 多条记录
- 不改系统时间
- 不用无头模式（`openedNewPages` 和 `closed` 轮询在无头下行为不同）

---

## 11. 待实测（实现前必须补的）

| # | 问题 | 影响 | 怎么测 |
| --- | --- | --- | --- |
| 1 | 一段 6.5 分钟给 2 分还是 2.6 分 | 决定段时长能不能放宽到 8 分钟一换 | 跑 2 段：5.3 分钟 vs 7.5 分钟，比 delta |
| 2 | 同一 `materialId` 能否连续多段累积 | 若一天只能一次，13 段要拆到 13 天 | 连续跑 3 段看 delta |
| 3 | 单日上限是否存在 | 同上 | 跑满 13 段看是否卡在某个分 |
| 4 | `End` 后分数落库延迟 | 决定 verify 要不要多等 | End 后 0/1/3/5 秒各读一次 |
| 5 | `window.open` 在无手势上下文是否被拦 | 决定要不要无窗降级 | 定时器里开一次，看返回值 |
| 6 | `tabType=materials` 页能否直接读成绩（不跳 score tab） | 决定段间要不要换 tab | 已初步验证可读（走接口），待确认登录分不受影响 |

第 5 条在实现前就能测，其余要跑满段才有结论。

> **2026-11-25 已实现并实测，结论见 [09-ebook-implementation.md](./09-ebook-implementation.md) §5。**
> 简答：第 2/4/5/6 条已证实（同资料可连续累积、`End` 落库 < 2.5 秒、无手势开窗被拦且不影响记分、资料页可直接读分）；
> 第 1/3 条仍未测。

---

## 12. 流程伪代码（仅描述，不是实现）

```text
bootMaterials():
    st = store.read()
    if !st || !st.active || st.phase !== 'ebook' || st.ids.courseId !== 当前: return
    hud.mount(); hud.sync(st)
    score = score.load()
    if !score.ok: 按 §6 重试，仍失败则 hud 提示并停（保留 active）
    st.ebook.score  = metric(score,'ebook').score
    st.ebook.gap    = metric(score,'ebook').gap
    if st.ebook.gap === 0: phase='done'; finish(); return
    store.write(st)

    material = 已缓存的 materialId ? 沿用 : 选资料()
    if !material: fail('no-material'); return

    openSegment(st, material)

openSegment(st, material):
    st.ebook.segStartedAt = now
    st.ebook.segTargetMs  = (5.0 + rand(0.2,0.7)) * 60000
    st.ebook.scoreAtSegStart = st.ebook.score
    st.ebook.state = 'opening'
    store.write(st)

    url = material.url || EbookDetail(material.resId).extraSources[0].url
    opened =
      原生 openNewPage(null,'6',materialId,12) 成功  → 'native'
      否则 url && window.open(url) 非空          → 'manual'
      否则                                        → 'windowless'
    st.ebook.popup = opened === 'windowless' ? 'blocked' : 'ok'
    st.ebook.url = url
    store.write(st)

    若 opened === 'windowless': uploadStudyRecordBegin(materialId, 12)

    state = 'reading'; store.write(st)
    hud 倒计时(segTargetMs)
    every 15s:
        若 记录已结束 → 提前 goto closing
        若 窗口已关闭 → 提前 goto closing

    等到 now - segStartedAt >= segTargetMs
        或 记录已被结束
        或 窗口被关

    state = 'closing'
    if opened !== 'windowless': 关闭窗口（必要时等 1 秒确认）
    if 记录仍活着: StudyRecordService.studyEnd(true)
    等 rand(2.0, 3.0) 秒
    verifySegment(st)

verifySegment(st):
    state = 'verifying'
    s = score.load()
    if !s.ok: 记 'score-unavailable'，按 §6 处理
    delta = metric(s,'ebook').score - st.ebook.scoreAtSegStart
    if delta > 0:
        segs+1; lastSegMs = now - segStartedAt; noGain = 0
        if metric(s,'ebook').gap === 0: phase='done'; finish(); return
        nextSegment(st)
    else:
        noGain+1
        if noGain > 2: fail('no-score-gain')
        if segs > ceil(gap/2) + 3: fail('too-many-segments')
        nextSegment(st)

nextSegment(st):
    if st.loginGap > 0 && st.ebook 阶段首次进入本页:
        state='idle'; store.write(st)
        goto 同 URL 加随机参数            // 顺带 +1 登录分
    else:
        直接 openSegment(st, material)
```

---

## 13. 对现有模块的改动面（只列接口，不改代码）

| 模块 | 变化 |
| --- | --- |
| `planner.js` | `build()` 的步骤顺序已经是 `study → ebook`，不改；`loginBridge.enabled` 改成只在 `study` 阶段生效 |
| `store.js` | `VERSION` 1 → 2；读 `v:1` 时补 `phase:'study'`、`ebook:{state:'idle'}` |
| `driver.js` | 新增 `phase` 分支与 `bootMaterials()` / `openSegment()` / `verifySegment()` / `nextSegment()`；`advance()` 首位插入阶段迁移判断；`start()` 放宽到「任一可计分项未满」 |
| `score.js` | 不改（`metric('ebook')` 已经能取到 25 分项） |
| `main.js` | `CourseStudy` 页：`tabType === 'materials'` 时也调 `driver.bootMaterials()`（现在只处理面板 + `bootStudy`） |
| `hud.js` | 新增 `ebook` 的显示分支：`第 N 段 · 已读 X 分钟 · 3:12 后结算` |
| `panel.js` | 「开始学习」在 `study` 已满时直接进 ebook 阶段，文案改成 `开始补网络资料` |
