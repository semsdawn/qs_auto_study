# 04 · 成绩详情渲染

> ⚠️ **历史文档（不随代码更新）**：本文描述的是旧版单文件脚本 `before_super_study_user.js`（行号引用都指向它），
> 与 `src/` 下的现行实现无关，只作为演进历史保留。
> 现行脚本（青书学习面板 · Chalk）的文档在 [userscript](../../userscript/README.md)。
> 旧脚本本体 `before_super_study_user.js` 已在 v0.16.0 从仓库删除，文中的 `文件名:行号` 只作定位记号，不再可跳转。


> 源码区间：`before_super_study_user.js:940-994`（`loadCourseDetail`）
> 依赖：`353-362`（`formatScore` / `isScoreGood`）、`564-571`（`isSameCourse`）
> 数据模型：[archive/logic/03-score-parsing.md](../logic/03-score-parsing.md)
> 返回索引：[docs/README.md](../../README.md)

---

## 1. 职责边界

`loadCourseDetail` **只做渲染 + 重试**，不做解析。它接收一个已存在的 `.nas-course-detail` 容器，把 `parseScoreHtml` 产出的 `score` 对象画成两行文字。

```js
function loadCourseDetail(course, detailEl, attempt)
```

| 参数 | 说明 |
| --- | --- |
| `course` | 课程对象，只需 `courseId` + `teachingPlanCourseId`（供 `fetchCourseDetail` 用） |
| `detailEl` | 目标容器，必须是卡片内的 `.nas-course-detail` |
| `attempt` | 内部重试计数，外部不传（默认 1） |
| 返回 | `Promise<boolean>`：`true` = 渲染成功，`false` = 最终失败/无数据 |

返回布尔值是关键契约——`loadCourses` 靠它决定要不要启动「5 秒后自动学习」（见 [archive/logic/02-course-loading.md](../logic/02-course-loading.md)）。**只有真正拿到成绩才会自动开跑**，避免在数据缺失时乱跳页面。

---

## 2. 状态机：三个可见占位文案

容器在不同阶段被写入四种文案，这是用户唯一能感知的进度反馈：

| 阶段 | 文案 | 写入者 | 行号 |
| --- | --- | --- | --- |
| 初始（列表渲染时） | `详细成绩：未获取` | `buildCourseItem` | 418 |
| 请求前 | `详细成绩：加载中...` | 调用方（`loadCourses` @1040 / `#nas-fetch-detail` @1135） | 1040 / 1135 |
| 重试用尽·请求失败 | `详细成绩：加载失败` | `loadCourseDetail` | 947 |
| 重试用尽·响应无数据 | `详细成绩：暂无数据` | `loadCourseDetail` | 955 |
| 成功 | 两行结构化数据 | `loadCourseDetail` | 958-988 |

注意「加载中...」不是 `loadCourseDetail` 写的，而是**调用方**写的。所以单独调用 `loadCourseDetail` 时必须自己先设置占位，否则用户看不到"在转"。

---

## 3. 重试逻辑

```js
const currentAttempt = attempt || 1;
return fetchCourseDetail(course).then((score) => {
    if (!score || score.error) {
        if (currentAttempt < 3) {
            return sleep(800 * currentAttempt).then(() => loadCourseDetail(course, detailEl, currentAttempt + 1));
        }
        detailEl.textContent = '详细成绩：加载失败';
        appendLog(`课程成绩加载失败：${...}`);
        return false;
    }
    if (!score.total && !score.usual && !score.final && !score.computedTotal) {
        if (currentAttempt < 3) {
            return sleep(800 * currentAttempt).then(() => loadCourseDetail(course, detailEl, currentAttempt + 1));
        }
        detailEl.textContent = '详细成绩：暂无数据';
        return false;
    }
    // ... 渲染
});
```

| 触发重试的条件 | 退避 | 上限 |
| --- | --- | --- |
| `fetchCourseDetail` 返回 `{error}`（网络异常 / 429 耗尽 / 解析抛错） | `800 × attempt` ms（0.8s、1.6s） | 3 次 |
| 四个分数字段**全部**为空（页面被重定向到登录页、或 HTML 结构变了） | 同上 | 3 次 |

设计意图：「全空」几乎必然是**暂时性**的（会话刚过期、站点抽风返回空页），所以和网络错误同等对待，给三次机会。

⚠ **与内层重试叠加**：`fetchCourseDetail` 内部对 429 已经重试 2 次（1.2s、2.4s），外层再套 3 次 → 最坏 **9 次请求、约 15 秒**才放弃。而且 429 通常意味着被限流，此时继续打反而更糟。详见 [archive/logic/08-retry-and-fault-tolerance.md](../logic/08-retry-and-fault-tolerance.md)。

⚠ **`sleep` 不检查页面是否已卸载**：用户在重试期间导航走，`setTimeout` 随页面销毁，链自然中断（无害）。

---

## 4. 渲染：两行布局

```js
detailEl.innerHTML = '';

const topRow = document.createElement('div');
topRow.className = 'nas-detail-row';
// span1: 总分(40/60)：{computedTotal || total || '暂无'}   ← 达标加 .nas-score-good
// span2: 平时成绩：{usual || '暂无'}
// span3: 期末成绩：{final || '暂无'}

const detailRow = document.createElement('div');
detailRow.className = 'nas-detail-row';
// span: 登录得分({current||'暂无'}/{total||'暂无'})
// span: 课件学习(...)
// span: 网络资料学习(...)
// span: 课程作业(...)

detailEl.appendChild(topRow);
detailEl.appendChild(detailRow);
```

### 4.1 第一行：总览（3 项）

| 顺序 | 文案模板 | 取值优先级 | 高亮 |
| --- | --- | --- | --- |
| 1 | `总分(40/60)：{v}` | `score.computedTotal` → `score.total` → `'暂无'` | `isScoreGood(v)` 时 `class="nas-score-good"` |
| 2 | `平时成绩：{v}` | `score.usual` → `'暂无'` | 无 |
| 3 | `期末成绩：{v}` | `score.final` → `'暂无'` | 无 |

`总分(40/60)` 这个标签是**硬编码文案**，对应的权重常量 `USUAL_WEIGHT = 0.4` / `FINAL_WEIGHT = 0.6` 在 `475-476`。文案与常量分离 → 若学校改成 30/70，代码算得对但标签仍然写「40/60」，会误导用户。应改为模板拼接，如 `` `总分(${USUAL_WEIGHT*100}/${FINAL_WEIGHT*100})：` ``。

**取值优先级 `computedTotal || total`**：优先用自己的加权计算值，站点页面上的总分只作兜底。这是明智的——站点的 `.caption-title .score` 有时是「已出分」的最终成绩，有时是空，而本地算的 40/60 总能出来。

### 4.2 第二行：四项平时成绩（4 项）

| 顺序 | 文案模板 | 数据来源 |
| --- | --- | --- |
| 1 | `登录得分(a/b)` | `score.detail.login.{current,total}` |
| 2 | `课件学习(a/b)` | `score.detail.study.{current,total}` |
| 3 | `网络资料学习(a/b)` | `score.detail.ebook.{current,total}` |
| 4 | `课程作业(a/b)` | `score.detail.quiz.{current,total}` |

用 `a/b` 形式而非百分比，是为了**直接对应用户在站点成绩页看到的「当前分/满分」**，方便核对脚本算得对不对。

⚠ **假设 `score.detail` 四个键都存在**。`parseScoreHtml` 里 `detail` 结构是固定的 `{login, study, ebook, quiz}`，每个都是 `{current, total}`（失败时是 `{current:'', total:''}`），所以正常路径不会 `undefined`。但**如果解析函数将来增删了某个键**，这里 `score.detail.login.current` 会立刻抛 `TypeError`，整条链中断且无 catch → 该卡片永远停在「加载中...」。属于"隐式契约"。

### 4.3 为什么两行

一行放"结果"（总分/平时/期末），一行放"构成"（四项明细），视觉上形成 `结果 → 原因` 的阅读顺序，且都能 `flex-wrap`，窄面板下自动换行而不溢出。

`.nas-detail-row + .nas-detail-row { margin-top: 4px }` 提供行间距；`.nas-course-detail span { margin-right: 10px }` 提供项间距（与 `gap` 重复，见 [01-style-system.md](./01-style-system.md) §4.3）。

---

## 5. 副作用：写回 `currentCourseScore`

```js
if (isSameCourse(course, currentCourse)) {
    currentCourseScore = score;
}
```

这是渲染函数里唯一的**业务副作用**：把已解析的成绩缓存到内存，供 `startLearning` 复用（避免再请求一次）：

```js
// startLearning @621
const detailSource = currentCourseScore && isSameCourse(finalCourse, currentCourse)
    ? Promise.resolve(currentCourseScore)
    : fetchCourseDetail(finalCourse);
```

`isSameCourse` 的双条件：

```js
const matchId    = String(a.courseId) === String(b.courseId);
const matchTeach = a.teachingPlanCourseId && b.teachingPlanCourseId
    ? String(a.teachingPlanCourseId) === String(b.teachingPlanCourseId)
    : true;          // ← 任一缺失时视为匹配
return matchId && matchTeach;
```

⚠ `matchTeach` 的"任一缺失即视为匹配"是个宽松兜底，避免因为字段缺失导致缓存永远命中不了。副作用是同 `courseId` 不同 `teachingPlanCourseId`（同一门课跨学期）时可能误命中——但实际业务里 `courseId` 通常已隔离学期，风险低。

---

## 6. 渲染时序图

```
调用方（loadCourses 或 #nas-fetch-detail）
   │  detailEl.textContent = '详细成绩：加载中...'
   ▼
loadCourseDetail(course, detailEl, 1)
   │
   ├─ fetchCourseDetail ──▶ GET CourseScore（HTML）
   │      └─ parseScoreHtml ──▶ {total, usual, final, computedTotal, detail{4}}
   │
   ├─ error？ ── 是 ── attempt<3？ ── 是 ──▶ sleep(800×n) ──▶ 递归
   │                              └─ 否 ──▶ '加载失败' + 日志 + return false
   │
   ├─ 四字段全空？ ── 是 ── attempt<3？ ── 是 ──▶ sleep(800×n) ──▶ 递归
   │                                  └─ 否 ──▶ '暂无数据' + return false
   │
   ├─ innerHTML = ''
   ├─ 建 topRow（3 span）
   ├─ 建 detailRow（4 span）
   ├─ append ×2
   ├─ isSameCourse → currentCourseScore = score
   └─ return true
              │
              ▼
      loadCourses: success 为真 → 5s 后 startLearning
```

---

## 7. 典型渲染结果

```
┌───────────────────────────────────────────────┐
│ 高等数学                                       │
│ 状态：在修   总评：暂无   平时：88   学期 2024  │
│ [开始学习]                                     │
│ ┌───────────────────────────────────────────┐ │
│ │ 总分(40/60)：82.4  平时成绩：88  期末成绩：79│ │  ← 总分绿色（≥60）
│ │ 登录得分(10/10)  课件学习(30/40)            │ │
│ │ 网络资料学习(10/10)  课程作业(8/10)         │ │
│ └───────────────────────────────────────────┘ │
└───────────────────────────────────────────────┘
```

---

## 8. 这一层的输入契约（改解析函数时必须遵守）

```ts
type ScoreDetailItem = { current: string; total: string };  // 数字的字符串形式，可能 ''

type Score = {
  total: string;           // 站点页面总分，可能 ''
  usual: string;           // 平时成绩，可能 ''
  final: string;           // 期末成绩，可能 ''
  computedTotal: string;   // 本地 40/60 加权，不可算时 ''
  detail: {
    login: ScoreDetailItem;
    study: ScoreDetailItem;
    ebook: ScoreDetailItem;
    quiz:  ScoreDetailItem;
  };
};
```

- **所有数值都是字符串**，渲染层不再转换（只 `|| '暂无'`）。
- 空判断用**真值判断**（`score.total || '暂无'`），所以 `"0"` 是字符串，**`"0"` 为真**，能正常显示 0 分——这点比课程列表里的 `finalScore || ...` 安全（那里 `0` 是 number，会被跳过）。
- 缺字段 = 渲染层崩。新增/删除 `detail` 子键必须同步改 978-981 四行。
