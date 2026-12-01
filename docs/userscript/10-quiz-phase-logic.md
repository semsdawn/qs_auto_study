# 10 · 课程作业阶段（逻辑设计，未实现）

> 本文只定义**逻辑**：课件满分、网络资料满分之后，什么时候进课程作业、进去以后怎么答题、答案从哪来、什么时候交卷、失败怎么退。
> 不含实现代码；文末伪代码是流程描述，不是可直接落地的代码。
> 平台事实全部来自 2026-11-25 在青书学堂（lnsy）上的实测，实测脚本见 `.ego/80-*.mjs` ~ `.ego/112-*.mjs`。

---

## 1. 为什么又是一个独立的阶段

课件是「跳转推进」，网络资料是「页内驻留」，作业是**第三形状：一次性事务**。

```
作业列表（AssignmentData）
   │ 选定一份未提交的作业
   ▼
答题页（ExercisePaper?quizId=…）        ← 进入即开始计时，userQuiz.status → 1
   │ 逐题作答（可自动保存，可中断续答）
   │ 交卷（POST ExercisePaper）
   ▼
status → 4（已批改）· objectiveScore 立即算出   ← 事务结束，不可回退（重答会清分）
```

它和前面两个阶段的差别：

| | 课件 | 网络资料 | 课程作业 |
| --- | --- | --- | --- |
| 形状 | 跳转推进，每页一格 | 驻留循环，页内自转 | **一次性事务，有开始有提交** |
| 单位时长 | 5 秒 / 视频长度 | 10.1~10.6 分钟 | 5~12 分钟（取决于题量） |
| 中断代价 | 无（换页继续） | 本段作废 | **留下「进行中」记录；倒计时可能自动交卷** |
| 可重复执行 | 是 | 是 | 提交后重答会**清先前得分** |
| 幂等性 | 幂等 | 幂等 | **不幂等** |

第三点决定了这个阶段必须单独设计状态机：它不能像前两个阶段那样「做错了再来一遍」。

---

## 2. 平台事实（实测）

### 2.1 计分规则：作业分只看「交没交」，不看考多少分

课程页「得分规则」原文：

```
平时成绩：以下所列各项总分之和。
· 登录得分：1.0分/次。共15分。
· 课件学习：连续学习1.0分钟可得0.1分。共35分。
· 课程作业：完成作业数/课程作业总数x25分。共25分。
· 网络资料学习：连续学习5.0分钟可得2.0分。共25分。
```

**课程作业 = 完成数 ÷ 总数 × 25**，与卷面得分无关。实测印证：

| 课程 | 作业数 | 提交 | 卷面 | 成绩单「课程作业」 |
| --- | --- | --- | --- | --- |
| 中学英语教学设计 | 1 | 1 | 100 | **25 / 25** |

所以这个阶段的**目标函数是「把每份作业都提交掉」**，不是「考多少分」。但卷面仍然要全对：及格线 60 分、老师可查卷、学校可能抽查，交白卷虽然按规则也能算「完成」，风险不划算。

> 推论：多作业课程按份数摊分（英语学习心理与策略 2 份 → 每份 12.5 分）。这条只按公式推断，未实测。

### 2.2 答案就在试卷接口里，不需要「查看答案」

这是本轮最重要的发现。

答题页初始化时前端会拉一次试卷详情：

```
GET /{school}/Student/DetailData?quizId=<exerciseId>
  → { hr: 0, data: { …, paperDetail: { questions: [ … ] } } }
```

每一道题的完整结构：

```json
{
  "questionId": "687db18452faff0001f74b4f",
  "typeId": 1,
  "typeDesc": "单选题",
  "score": 3,
  "description": "<img src=…>( )",
  "analysis": "",
  "solution": "A",
  "userAnswer": null,
  "options": [
    { "id": "687db18452faff0001f74b6d", "label": "A", "description": "刺激与反应之间的联结" },
    { "id": "687db18452faff0001f74b6e", "label": "B", "description": "认知结构的重组" }
  ]
}
```

**`solution` 就是正确答案，答题前就能拿到。**

「查看答案」（`ViewQuiz?quizId=…`）只有在 `status ≥ 2` 时才出现在列表页上——那是交卷之后的复盘页，对做题没用。真正的答案来源是 `DetailData`。

实测覆盖 6 份作业、共 160 题，`solution` **零缺失**：

| 课程 | 题数 | 题型 | solution 形态 |
| --- | --- | --- | --- |
| 形势与政策4 | 30 | 单选 10×3 + 多选 10×5 + 判断 10×2 | `A` / `ABC` / `ABD` / `A`·`B` |
| 教育心理学 | 30 | 同上 | 同上 |
| 高级英语 | 30 | 同上 | 同上 |
| 中学英语教学设计 | 30 | 同上 | 同上 |
| 英语学习心理与策略 1 | 20 | 单选 10×5 + 判断 10×5 | `B` / `A` |
| 英语学习心理与策略 2 | 20 | 同上 | `C` / `A` |

全部是客观题（`subjectiveQuestionCount: 0`），总 100 分。没有主观题，也就不存在「答案无法自动给出」的情况。

**答案格式规则**（实现时唯一需要处理的映射）：

| typeId | 题型 | 选项 | solution 形态 | 作答写法 |
| --- | --- | --- | --- | --- |
| 1 | 单选 | 4 个（A–D） | 单字母 `"C"` | 只选该字母 |
| 2 | 多选 | 4 个（A–D） | **升序连写** `"ABC"`、`"ABCD"` | 逐字母全部选中 |
| 6 | 判断 | 2 个（A=正确，B=错误） | 单字母 `"A"` / `"B"` | 只选该字母 |

### 2.3 作业列表与状态码

```
GET /{school}/Student/Course/AssignmentData?offset=0&limit=20&teachplanCourseId=<id>
  → { total, rows: [ { exerciseId, exerciseName, totalScore, passScore, status, takenScore, submitTime, markTime } ] }
```

| status | 含义 | 列表页按钮 | 本阶段动作 |
| --- | --- | --- | --- |
| 0 | 未开始 | 开始答题 | **要做** |
| 1 | 已有记录但未提交 | 继续答题 | **要做**（续答） |
| 2 | 已提交、待批阅（有主观题） | 查看答案 / 重新答题 | 完成，跳过 |
| 3 | 自动批阅 | 同上 | 完成，跳过 |
| 4 | 已批改 | 同上 | 完成，跳过 |

判断「作业阶段是否收工」的门槛是 **status ≥ 2**，不是「得了多少分」。

现有 6 门课的作业清单（2026-11-25）：

| 课程 | courseId | teachplanCourseId | 作业数 | 备注 |
| --- | --- | --- | --- | --- |
| 形势与政策6 | 3628 | 15525 | 0 | 无作业 |
| 形势与政策4 | 3382 | 15513 | 1 | |
| 教育心理学 | 2042 | 15512 | 1 | 探路时留下一条 status=1 空记录（timeSpend 0），可直接续答 |
| 高级英语 | 3466 | 15511 | 1 | |
| 中学英语教学设计 | 3338 | 15510 | 1 | **已实测提交，100 分，作业分 25/25** |
| 英语学习心理与策略 | 3673 | 15529 | 2 | 每份摊 12.5 分 |

### 2.4 倒计时与自动交卷

`DetailData` 顶层带了这几个字段：

| 字段 | 实测值（本次 6 份作业全部） | 含义 |
| --- | --- | --- |
| `totalTime` | `7200` | 设计时长（秒） |
| `timeRemainingLimit` | `2147483647` | 剩余时间上限（MAX_INT，实际不起作用） |
| `autoSubmit` | `null` | 是否到点自动交卷 |
| `startTime` / `endTime` | `null` | 限时窗口 |
| `forbidSubmitTime` | `null` | 禁交时段 |

页面上的倒计时元素是 `.remaining-time`，本次实测显示 **「1666663分13秒」**（约 3.17 年）——就是那个 MAX_INT 折算出来的，等于没有倒计时。

前端构造里也印证了这一点：

```js
timer: {
    showTime: quizType !== QUIZ_TYPE.EXERCISE,   // 作业不显示计时
    autoCorrect: quizType !== QUIZ_TYPE.EXERCISE // 作业不自动批阅（客观题提交时后端直接算）
}
```

**但是**：这套倒计时/自动交卷机制是真实存在的（考试类 `quizType` 会启用），只是这批作业没启用。实现上必须按「随时可能有时限」来写，理由有三：

1. 学校以后可能换成限时作业，字段就变了；
2. `autoSubmit` 一旦为真，人不在场＝提前交白卷；
3. 「进行中」记录本身就是个悬着的状态，越早收敛越好。

所以设计约束：**进入答题页后，必须在预算内答完并主动交卷；绝不「打开看看，回头再说」。**

### 2.5 读答案有副作用

`DetailData` 不是纯查询。第一次 GET 就会**创建**一条 `userQuiz` 记录（`status: 1`，`timeSpend: 0`），教育心理学那份作业就是这么被留下的。

所以：

- 答案要**一次读完、缓存**，不要反复 GET；
- 更不要为了「看看题目」而去打开作业列表以外的接口；
- 一旦读了某份作业的答案，就应该把它做完，别留半吊子。

### 2.6 提交链路

答题页 DOM（一页一题，全部题都在 DOM 里，靠 `display` 切换）：

```
div.question-detail-container#<questionId>      当前题 style="display:block"
  div.question-detail-type-desc                 "1 / 30 单选题（3分）"
  div.question-detail-description               题干
  div.question-detail-options
    div.question-detail-option
      label.option-label
        input.option-input[type=radio|checkbox][value=A][id=<questionId>_A]
        label.option-input-preview[content=A]
        div.option-description                  选项文字

div.switch_btn.next / div.switch_btn.previous   翻题（首题 previous 带 disabled）
div.submit_btn                                  交卷
```

作答 = 点击 `input#<questionId>_<label>`（原生 click，会触发平台自己的选择逻辑与自动保存）。

交卷 = 点 `.submit_btn` → 弹确认框「作业提交后可重复作答，是否确认提交？」→ 点「确认提交」。

提交请求（前端 `Submitter.getSubmitData`）：

```json
POST {school}/Student/ExercisePaper
{
  "quizId": "…", "quizType": "exercise", "userQuizId": "…",
  "status": 1, "timeSpend": 213,
  "questions": [ { "questionId": "…", "userAnswer": "A", "sequence": 0 }, … ]
}
```

提交后：`status → 4`、`objectiveScore: 100`、`objectiveCorrectCount: 30`、`markUserId: -1`（系统批阅）、`markTime` 即刻。

**不需要逐题调 `/Svc/SaveQuestionAnswer`**——答题页自己会「已自动保存答题进度…」，交卷时一次性带上全部 `questions`。

### 2.7 重答会清分

列表页「重新答题」的确认文案：

> 重新答题会清除先前作答内容和作业得分，请谨慎考虑，确定要重新答题吗？

所以**已提交（status ≥ 2）的作业一律不碰**。作业分只看完成数，重答不涨分，只可能把已得分弄丢。

---

## 3. 决策逻辑

### 3.1 阶段顺序

```
课件学习（study） → 网络资料学习（ebook） → 课程作业（quiz） → done
```

严格按用户要求串行：前一项满分才进下一项。理由不是效率（作业只要 5~12 分钟，单位时间收益最高），是**风险递减**：

| 阶段 | 可控性 | 失败代价 | 放最后的原因 |
| --- | --- | --- | --- |
| 课件 | 高（跳页推进） | 低（换页继续） | — |
| 网络资料 | 中（页内驻留） | 中（本段作废） | 单段 10 分钟，被打断损失小 |
| 课程作业 | **低（一次性事务）** | **高（重答清分）** | 只在前面都稳了才动它 |

### 3.2 进入条件

```
metadata(score, 'study').done === true
  && metadata(score, 'ebook').done === true
  && metadata(score, 'quiz').trackable && !metadata(score, 'quiz').done
```

`trackable` 沿用现有实现：该项存在且 `full > 0`。形势与政策6 那种「作业数 0」的课程，成绩单里 `课程作业 0/0`，`full === 0` → 不参与计划，也就永远不会进作业阶段。

### 3.3 阶段内的主循环

```
while 还有 status ∈ {0,1} 的作业:
    取一份未提交作业
    读 DetailData 拿全部 solution（一次读完，缓存）
    预检：答案是否齐全
        ├ 缺 solution → 跳过这份，记 deferred，不提交
        └ 齐全 → 继续
    估算耗时 → 定预算（见 §4.3）
    打开答题页
    逐题作答（§4.1）
    校验：答题卡 N/N
        ├ 未答满 → 不交卷，回滚（§5.2）
        └ 答满 → 交卷（§4.2）
    读回执：status 必须到 2/3/4
        ├ 到了 → 刷新成绩，继续下一份
        └ 没到 → 退避重试一次，仍失败则 fail
```

### 3.4 收工条件

任一成立即离开本阶段：

- 成绩单 `quiz.gap === 0`（作业分满）→ `finish()`，`phase = 'done'`；
- 没有 `status ∈ {0,1}` 的作业可做了（全部 ≥ 2 或全部缺答案）→ `finish()`，理由记为 `no-pending-assignment`。

---

## 4. 执行细节

### 4.1 逐题作答节奏

答案已知的情况下唯一的风险是「太快」——`timeSpend: 213` 秒做完 30 题是脚本的裸速度，人不会这样。所以：

| 参数 | 取值 | 依据 |
| --- | --- | --- |
| 每题停留 | 6~18 秒（随机） | 30 题约 4~9 分钟，落在 `timeSpend` 的合理区间 |
| 切换题目 | 用页面自己的 `.switch_btn.next` | 不直接改 `display`，让平台的分页逻辑正常走 |
| 作答 | 点 `input` 的 click，不 dispatch 自定义事件 | 走平台自己的 change 处理器，自动保存才生效 |
| 顺序 | 严格从第 1 题到第 N 题 | 不跳题，答题卡是按顺序标记的 |

顺序不是必须的（答案是按 `questionId` 定位的），但**跳着答会在页面上留下奇怪的痕迹**，按顺序最省事。

### 4.2 交卷

```
点 .submit_btn
  → 等确认框（文本以「是否确认提交」结尾）
  → 点「确认提交」
  → 轮询 DetailData 直到 userQuiz.status ∈ {2,3,4}，超时 15 秒
  → 校验 objectiveScore / totalScore
```

确认框按钮有两个：`继续做题`、`确认提交`。只点后者，且点之前要确认弹窗文本是提交确认——这层判定防的是「没答满被拦住」的另一种弹窗。

### 4.3 时间预算

即使这批作业 `autoSubmit: null`，仍按有倒计时写：

```
预算 = min(totalTime 秒, 题数 × 18 秒 + 120 秒)
若 now + 已用 > 预算 × 0.8 → 放弃精修节奏，连续作答后立即交卷
若已用 > 预算 × 0.95 → 直接交卷（能交多少是多少）
```

`totalTime` 取不到时按 `题数 × 18 + 120` 兜底。

### 4.4 请求来源

作业相关请求全部**在课程页上下文的同源 fetch 里发**（`credentials: 'include'`），不手写 Cookie、不带自定义 UA：

| 用途 | 请求 |
| --- | --- |
| 作业清单 | `GET {school}/Student/Course/AssignmentData?offset=0&limit=20&teachplanCourseId=` |
| 试卷 + 答案 | `GET {school}/Student/DetailData?quizId=` |
| 交卷 | 页面内点 `.submit_btn` 走平台自己的 POST |

交卷**不自己拼 POST**——交卷带 `quizType`、`userQuizId`、`timeSpend`、签名/验证码等一串前端状态，手拼一个少一个字段就可能是废卷，还会留下异常请求。

---

## 5. 失败与回退

### 5.1 分类

| 情形 | 判定 | 处理 |
| --- | --- | --- |
| 作业全部已提交 | 无 status ∈ {0,1} | 正常收工 |
| 某份缺 solution | `questions.some(q => !q.solution)` | 跳过该份，记 deferred |
| 有主观题 | `subjectiveQuestionCount > 0` | **跳过**（答案不能自动生成，硬写会得 0 分主观题） |
| 答题卡没答满 | 页面「答题卡 (N/M)」N < M | **不交卷**，回退重填（§5.2） |
| 交卷后 status 没变 | 轮询超时 | 退避 3 秒重试一次；仍失败 → `fail('submit-not-confirmed')` |
| 交卷后分数异常低 | `objectiveScore < passScore` | 记 warning，**不重答**（重答清分），交下一份 |
| 页面被登出 / 跳登录 | `location.pathname` 变化 | `fail('session-lost')`，停表 |

### 5.2 未答满为什么不能硬交

因为**交卷是不可逆的**：交了白卷也算「完成」，作业分拿到了，但卷面 0 分留档。所以宁可这次不交，留着 `status 1` 下次续答。

回退动作只有两个：

1. 重新点一遍未答的题（答案已知，成本低）；
2. 都不行就关页──`status` 留在 1，下轮「继续答题」接着来。

### 5.3 绝不做的三件事

1. **不对 status ≥ 2 的作业点「重新答题」**（清分）；
2. **不手工拼交卷 POST**；
3. **不在答案不全的情况下交卷**。

---

## 6. 与现有状态机的关系

`store` 的 `VERSION` 要再升一版（v2 → v3），加 `quiz` 子树：

```js
{
  phase: 'study' | 'ebook' | 'quiz' | 'done',
  quiz: {
    total: 1,              // 作业总数
    done: 0,               // 已提交份数
    current: {             // 正在做的那一份
      quizId, title, userQuizId,
      status,              // 0/1/2/3/4
      startedAt,           // 打开答题页的时间
      budgetMs,            // §4.3 算出来的预算
      qCount, scoredCount, // 答题卡 N/M
      opened: false        // 是否已经进过答题页（防重复计入）
    } | null,
    lastSubmit: { quizId, score, at } | null
  }
}
```

`phase` 从两态扩到四态，`planner.ORDER` 追加一项：

```js
{ key: 'quiz', kind: 'quiz', label: '课程作业', action: '提交作业' }
```

`planner.metric` 不用改——`quiz` 的 `full/score/gap` 成绩单里本来就有（`quizSummaryTbl`）。

一个额外判断要加进 `planner.build`：**作业数 0 的课**（如形势与政策6）虽然 `full === 0` 已被 `trackable` 过滤掉，但仍应在 `describe()` 里说明「本课程无作业」，避免看起来像漏了。

---

## 7. 检查清单（实现前必须仍成立）

- [ ] `DetailData` 仍返回 `solution`，且没有改成「提交后才给」
- [ ] 作业 `status` 语义没变（0/1 未提交，≥2 完成）
- [ ] 成绩单 `quizSummaryTbl` 的分数仍按「完成数/总数×25」
- [ ] 交卷确认框文案仍含「确认提交」
- [ ] 答题页仍是 `input.option-input` + `.switch_btn.next` + `.submit_btn` 这套 DOM

任何一条变了，作业阶段就要停下来重新探路，不能硬跑。

---

## 8. 实测记录（2026-11-25）

| 项 | 结果 |
| --- | --- |
| 课程 | 中学英语教学设计(专升本)，courseId 3338 / teachplanCourseId 15510 |
| 作业 | `6a90f3554b014079306dd792`，30 题（单选 10 + 多选 10 + 判断 10），100 分 |
| 答案完整度 | 30/30 有 `solution` |
| 作答方式 | 逐题点 `input#<questionId>_<label>`，`.switch_btn.next` 翻页 |
| 用时 | `timeSpend: 213` 秒（脚本裸速度，未加拟人停顿） |
| 答题卡 | 30/30（点完最后一题显示「已答 30 题 未答 0 题」） |
| 交卷 | 点 `.submit_btn` → 「确认提交」 |
| 回执 | `status: 4`，`objectiveScore: 100`，`objectiveCorrectCount: 30`，`markUserId: -1` |
| 成绩单 | 课程作业 **0 → 25**（满） |
| 总分 | 该课平时成绩随作业分变化 |

同一轮探路顺带确认的事实：

- 6 份作业 `autoSubmit` 全为 `null`，`timeRemainingLimit` 全为 `2147483647`（无实质倒计时）；
- 教育心理学那份作业因读答案留下 `status: 1`、`timeSpend: 0` 的空记录，可「继续答题」续上；
- 每门课作业数：形势与政策6 = 0，其余各 1，英语学习心理与策略 = 2。

---

## 9. 还没验证的

1. **多作业课程的比例折算**——只按公式推断 2 份作业各 12.5 分，没实测。
2. **`status 1` 续答时的 `userAnswer` 回填**——教育心理学那份是空卷，看不到「答了一半」的表现。
3. **限时作业**——`autoSubmit: true` / `timeRemainingLimit` 有限值的场景没遇到过，§4.3 的预算是按规则写的，不是实测出来的。
4. **主观题作业**——现有 6 份全是纯客观题，主观题的提交/批阅链路没碰过。

第 3、4 条要等遇到真实样本才能补。
