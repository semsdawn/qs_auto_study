# 02 · 课程加载、缓存与筛选

> ⚠️ **历史文档（不随代码更新）**：本文描述的是旧版单文件脚本 `before_super_study_user.js`（行号引用都指向它），
> 与 `src/` 下的现行实现无关，只作为演进历史保留。
> 现行脚本（青书学习面板 · Chalk）的文档在 [userscript](../../userscript/README.md)。
> 旧脚本本体 `before_super_study_user.js` 已在 v0.16.0 从仓库删除，文中的 `文件名:行号` 只作定位记号，不再可跳转。


> 源码区间：`before_super_study_user.js:996-1060`（`loadCourses`）
> 关联：`918-938`（`loadCurrentCourseFromStorage`）、`940-994`（`loadCourseDetail`）
> 返回索引：[docs/README.md](../../README.md)

---

## 1. 函数职责

`loadCourses` 是整个脚本的**数据入口与调度枢纽**。它一份代码承担了五件事：

1. 拉取全量课程（`POST CourseData`）
2. 填充内存缓存 `courseCache`
3. 按「是否有当前目标课」决定列表是全量还是聚焦
4. 补齐目标课缺失的 `teachPlanId` / `periodId` 并持久化
5. **自动拉起当前课的详细成绩，成功后 5 秒自动开跑**

第 5 条让这个函数同时是"数据加载器"和"状态机驱动器"——这是它从 60 行膨胀起来的根本原因。

---

## 2. 请求契约

```js
const url = `https://degree.qingshuxuetang.com/lnsy/Student/Course/CourseData?_t=${Date.now()}`;
fetch(url, {
    method: 'POST',
    credentials: 'include',
    headers: {
        accept: '*/*',
        'x-requested-with': 'XMLHttpRequest'
    }
})
```

| 项 | 值 |
| --- | --- |
| 方法 | **POST**，但**无 body** |
| 缓存击穿 | `_t=Date.now()`（POST 本不该被缓存，加时间戳属于防御性习惯） |
| 认证 | `credentials: 'include'`（Cookie） |
| 自定义头 | `x-requested-with: XMLHttpRequest`（模拟 jQuery 的 ajax，部分后端据此走 JSON 分支） |
| 响应 | JSON，`{ hr: 0, data: Course[], message?: string }` |

⚠ **无 body 的 POST** 是这段代码最"可疑"的地方：真实站点通常要求参数，但这里能工作说明 `CourseData` 是**纯会话驱动**的接口（谁登录就返回谁的课）。这也意味着**脚本无法指定学校/学期**，全靠当前会话上下文。所有 URL 里的 `/lnsy/` 是硬编码的学校代码（辽宁石油化工大学？），换学校必须改代码。

---

## 3. 逐段拆解

### 3.1 占位与错误处理

```js
const list = panel.querySelector('#nas-course-list');
list.textContent = '正在加载课程信息...';
```

每次进来先把列表打成纯文本。注意这里**没有清空 `.nas-course-item`**——`textContent =` 会替换全部子节点，所以是等效清空。

```js
.catch((error) => {
    list.textContent = '课程信息加载失败';
    appendLog(`课程加载失败：${error.message}`);
});
```

⚠ 三重失败（网络断、`hr !== 0`、`response.json()` 抛错）全部汇到这个 catch，用户只看到"加载失败"+ 原始 `error.message`（可能是 `Unexpected token < in JSON` 这种技术语句）。

### 3.2 业务校验

```js
.then((payload) => {
    if (!payload || payload.hr !== 0) {
        throw new Error(payload && payload.message ? payload.message : '请求失败');
    }
    const courses = payload.data || [];
    courseCache = courses;
```

`hr !== 0` 是本脚本判业务成功的统一约定（`CourseEbooks`、`GetCoursewareTree` 同样）。**`hr` 的语义没有文档，只能从用法推断**：0 = 成功，非 0 = 业务失败（比如"未登录"、"无权限"）。

`courseCache = courses` 存的是**原始全量**，不受后面的过滤影响。这很重要：`#nas-fetch-detail` 依赖 `courseCache` 回查课程对象，若存的是过滤后的，点了"获取详细成绩"就只剩一张卡的数据。

### 3.3 筛选：聚焦模式

```js
let displayCourses = courses;
if (currentCourse && currentCourse.courseId) {
    displayCourses = courses.filter((course) => {
        const matchId = String(course.courseId) === String(currentCourse.courseId);
        const matchTeach = currentCourse.teachingPlanCourseId
            ? String(course.teachingPlanCourseId) === String(currentCourse.teachingPlanCourseId)
            : true;
        return matchId && matchTeach;
    });
}
renderCourseList(displayCourses, { hideEmptyGroups: !!currentCourse });
```

| 条件 | 结果 |
| --- | --- |
| 无 `currentCourse` | 全量渲染，三分组都显示（含空组占位「暂无课程」） |
| 有 `currentCourse` 且匹配到 1 条 | 只显示这 1 条，**其余两组被隐藏** |
| 有 `currentCourse` 但**一条都没匹配**（课程被删/学期变了） | `displayCourses = []` → `renderCourseList([])` → **显示「暂无课程信息」** |

⚠ 第三种情况是**死局**：`currentCourse` 还在 `localStorage` 里，但课程已不在服务端返回列表中。表现为「面板打开、列表空白、写着暂无课程信息」，而用户无从知道该点"取消当前学习"。而且 `if (currentCourse && displayCourses.length > 0)` 守卫生效，后续不会触发学习，所以**不会出错，只是卡住**。

修复建议：`displayCourses.length === 0 && currentCourse` 时，提示「当前学习目标已失效，请取消后重选」，并顺手清 key。

### 3.4 补齐字段并回写

```js
if (currentCourse && displayCourses.length > 0) {
    if (!currentCourse.teachPlanId || !currentCourse.periodId) {
        currentCourse = {
            ...currentCourse,
            teachPlanId: displayCourses[0].teachPlanId,
            periodId: displayCourses[0].periodId
        };
        localStorage.setItem(currentCourseKey, JSON.stringify(currentCourse));
    }
```

这是**自愈逻辑**：用户第一次点「开始学习」时，`CourseData` 的字段可能不全（`teachPlanId`/`periodId` 缺失），导致 `localStorage` 里存了残缺对象。等下一次 `loadCourses` 拿到完整数据，就回填并覆盖存储。

⚠ 三个隐患：
1. **只补 `teachPlanId`/`periodId`**，不补 `courseName`。若存的 payload 缺名字，`courseName` 一直是 undefined，列表标题显示「未命名课程」，日志里也是「准备开始学习：课程」。
2. **`displayCourses[0]` 假定唯一**。如果 `filter` 意外匹配到 2 条（同名课跨学期且 `teachingPlanCourseId` 缺失导致 `matchTeach` 为 true），补的是第一条，而卡片可能渲染了两张，后续 `querySelector` 取第一张——**行为不确定但不会报错**。
3. **写回 localStorage 的时机在异步回调里**，若用户此刻点了「取消当前学习」，`currentCourse=null` 但这段代码仍执行 → **取消被覆盖**。竞态真实存在（取消后 `loadCourses` 又跑一遍，此时读到 `currentCourse` 已是 null，所以实际很难触发；但若两个 `loadCourses` 交错，就可能）。

### 3.5 定位卡片并加载详情

```js
    const item = panel.querySelector(
        `.nas-course-item[data-course-id="${displayCourses[0].courseId}"][data-teachplan-course-id="${displayCourses[0].teachingPlanCourseId}"]`
    ) || panel.querySelector('.nas-course-item');
    const detailEl = item ? item.querySelector('.nas-course-detail') : null;
    if (item && detailEl) {
        detailEl.textContent = '详细成绩：加载中...';
        loadCourseDetail(displayCourses[0], detailEl).then((success) => {
            if (success) {
                appendLog('当前课程成绩已更新');
                if (!learningScheduled && currentCourse.courseName) {
                    learningScheduled = true;
                    showToast(`5秒后开始学习：${currentCourse.courseName}`, 3000);
                    appendLog(`准备开始学习：${currentCourse.courseName}`);
                    setTimeout(() => startLearning(currentCourse), 5000);
                }
            }
        });
    }
```

三层选择器策略：

| 层 | 选择器 | 命中条件 |
| --- | --- | --- |
| 1 | `[data-course-id="X"][data-teachplan-course-id="Y"]` | 精确匹配（正常路径） |
| 2 | `.nas-course-item`（第一个） | 兜底：数据集空或选择器语法问题 |
| 3 | `null` | 列表为空 → 跳过整个详情加载 |

⚠ **属性值未转义**：`${displayCourses[0].courseId}` 直接拼进选择器。若 `courseId` 含引号或特殊字符，选择器语法错误 → `querySelector` **抛 `SyntaxError`**（不是返回 null！）。虽然课程 ID 通常是数字，但这是典型的注入式脆弱点。应该用 `CSS.escape()` 或干脆遍历 `querySelectorAll` 比对 `dataset`。

### 3.6 自动开跑的门条件

```js
if (!learningScheduled && currentCourse.courseName) {
```

三个条件同时满足才排任务：

| 条件 | 作用 |
| --- | --- |
| `!learningScheduled` | 本页面生命周期内只排一次（防重入） |
| `currentCourse.courseName` | **必须知道课程名**。这是个奇怪的强约束——为什么没名字就不学？推测是早期为了只在"用户明确选过课"时触发（payload 一定带 `courseName`），用来区分"从 storage 恢复的残缺对象" |
| （隐式）`loadCourseDetail` 返回 `true` | 只有**真正拿到成绩**才开跑 |

⚠ 第三个条件隐含一个死锁：若成绩接口持续失败（3 次重试后返回 `false`），**自动学习永远不会启动**，且日志只写「课程成绩加载失败」，用户不知道自动流程已经放弃。

---

## 4. 调用矩阵

`loadCourses` 被 4 处调用：

| 调用点 | 行 | 场景 | 结果 |
| --- | --- | --- | --- |
| 初始化 | 1156 | 页面加载，已登录 | 首次拉数据；有当前课则自动开跑 |
| 卡片「开始学习」 | 440 | 用户选课 | 切聚焦模式 + 拉成绩 + 5s 后开跑 |
| `#nas-clear-current` | 1110 | 取消目标 | 恢复全景（`currentCourse=null`） |
| `#nas-fetch-detail` | — | **不调用** | 它直接遍历卡片，不复用 `loadCourses` |

净效果：**除 `#nas-fetch-detail` 外，所有"状态变化"都通过重新 `loadCourses` 实现全量刷新**。这是简单的"重载即同步"策略，代价是多余的网络请求（例如取消后不需要 `CourseData` 也能靠清空 DOM 达成，但还是发了一次）。

---

## 5. 数据形状（据用法反推）

```ts
type Course = {
  courseId: number | string;              // 课程 ID（列表身份的一半）
  teachingPlanCourseId: number | string;  // 教学计划课程 ID（另一半）
  teachPlanId?: number | string;          // 教学计划 ID（拼 URL 必需）
  periodId?: number | string;             // 学期/周期 ID（拼 URL 必需）
  courseName?: string;
  learnStatusName?: string;               // "已通过" / "在修" / "未修" / ...
  finalScore?: number | string;
  archivedFinalScore?: number | string;
  score?: number | string;
  usualScore?: number | string;
  term?: string | number;                 // 学期，用于展示
};
```

注意 `teachPlanId` / `periodId` 标了 `?`——**它们不是必然存在的**，这正是 3.4 补字段逻辑存在的理由，也是所有 URL 拼接的脆弱根源。

---

## 6. 执行流程图

```
loadCourses()
  │  list.textContent = '正在加载课程信息...'
  ▼
POST CourseData?_t=now  ──失败──▶ catch: '课程信息加载失败' + log
  │ JSON
  ▼
hr !== 0 ? ──是──▶ throw → catch
  │ 否
  ▼
courseCache = payload.data
  │
  ├─ currentCourse ? ──否──▶ displayCourses = 全部
  │                    └─是──▶ displayCourses = filter(匹配 courseId [+ teachingPlanCourseId])
  ▼
renderCourseList(displayCourses, { hideEmptyGroups: !!currentCourse })
  │
  ├─ currentCourse && displayCourses.length > 0 ? ──否──▶ log('课程信息已更新') ──▶ 结束
  │ 是
  ▼
缺 teachPlanId/periodId ? ──是──▶ 用 displayCourses[0] 回填 + 写 localStorage
  ▼
按 [data-*] 定位卡片（兜底取第一个 .nas-course-item）
  ▼
detailEl.textContent = '详细成绩：加载中...'
  ▼
loadCourseDetail(course, detailEl)        ← 内部最多 3 次重试
  │
  ├─ false ──▶ log('课程成绩加载失败' | '暂无数据') ──▶ 结束（自动学习放弃）
  │
  └─ true
      ├─ log('当前课程成绩已更新')
      └─ !learningScheduled && courseName ? ──是──▶ learningScheduled = true
                                                     toast('5秒后开始学习')
                                                     setTimeout(startLearning, 5000)
  ▼
log('课程信息已更新')
```

---

## 7. 小结

| 维度 | 评价 |
| --- | --- |
| 正确性 | 主路径正确；聚焦模式与自愈逻辑是亮点 |
| 健壮性 | 课程消失时死局；属性选择器未转义；竞态未处理 |
| 可读性 | 60 行做了 5 件事，圈复杂度偏高，建议拆成 `fetchCourses` / `resolveTargetCourse` / `renderAndLoadDetail` 三段 |
| 可测试性 | 强依赖 `panel` / `fetch` / `localStorage` 三个全局，无依赖注入，无法单测 |
