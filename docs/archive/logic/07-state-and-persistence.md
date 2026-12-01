# 07 · 状态存储与跨页续跑

> ⚠️ **历史文档（不随代码更新）**：本文描述的是旧版单文件脚本 `before_super_study_user.js`（行号引用都指向它），
> 与 `src/` 下的现行实现无关，只作为演进历史保留。
> 现行脚本（青书学习面板 · Chalk）的文档在 [userscript](../../userscript/README.md)。
> 旧脚本本体 `before_super_study_user.js` 已在 v0.16.0 从仓库删除，文中的 `文件名:行号` 只作定位记号，不再可跳转。


> 涉及：
> `localStorage['nas-current-course']`（`918-938`、`435`、`1033`、`1105`）
> `sessionStorage['nas-ebook-pending']`（`22`、`871`、`877`）
> `sessionStorage['nas-ebook-running']`（`878-883`、`907`、`912`）
> 内存变量（`291-295`）
> 返回索引：[docs/README.md](../../README.md)

---

## 1. 三层存储，各管一件事

脚本没有状态管理库，用三种载体拼出一个"够用的"状态机：

| 层 | 载体 | 生命周期 | 管什么 |
| --- | --- | --- | --- |
| **内存** | IIFE 闭包变量 | 单个 document | 当前页面运行期的临时状态 |
| **localStorage** | `nas-current-course` | 跨标签、跨会话、永久 | 用户的"学习目标"（哪门课） |
| **sessionStorage** | `nas-ebook-pending` | 单标签、跨刷新 | 一次性交接单（要去成绩页做资料学习） |
| **sessionStorage** | `nas-ebook-running` | 单标签、跨刷新 | 互斥锁（资料学习进行中） |

> 选择依据很清楚：**"目标"要跨天保留（localStorage），"交接"只管一次导航（pending），"锁"只管本次会话（running）**。这个分层是对的，问题都在实现细节。

---

## 2. 内存变量表

```js
let courseCache = [];                    // 全量课程（过滤前）
const currentCourseKey = 'nas-current-course';
let currentCourse = null;                // 当前目标课（localStorage 的内存镜像）
let currentCourseScore = null;           // 当前课的成绩（纯缓存，不持久化）
let learningScheduled = false;           // 本页面是否已排过 5s 自动学习
```

| 变量 | 是否持久化 | 何时写 | 何时读 | 何时失效 |
| --- | --- | --- | --- | --- |
| `courseCache` | ✗ | `loadCourses` 成功 | `#nas-fetch-detail`、`startLearning` 补字段 | 每次 `loadCourses` 覆盖 |
| `currentCourse` | ✓（镜像） | 选课 / 补字段 / 取消 / 启动恢复 | 全流程 | 页面销毁 |
| `currentCourseScore` | ✗ | `loadCourseDetail` 成功 | `startLearning` 复用 | 选课/取消时置 null；页面销毁 |
| `learningScheduled` | ✗ | 排任务前 | 排任务前 | **页面销毁** ← 关键 |

### ⚠ `learningScheduled` 的致命边界

```js
if (!learningScheduled && currentCourse.courseName) {
    learningScheduled = true;
    setTimeout(() => startLearning(currentCourse), 5000);
}
```

它是**唯一**的"防重复触发"机制，但**不持久化**。而脚本的所有学习动作都以 `location.href = ...` 结束 → **整页导航 → 新 document → `learningScheduled` 归零**。

所以它只能防"同一页面内多次 `loadCourses`"（如点了取消再点选课），**完全防不住跨页循环**。而跨页循环正是最危险的场景（登录分不涨、课件环形播放、资料反复打开）。

结论：`learningScheduled` 是一个**作用域被误解的守卫**。它应该在 `sessionStorage` 里存一个"本次自动流程已启动"标记 + 时间戳，跨页也生效。

---

## 3. `localStorage['nas-current-course']`：学习目标

### 3.1 结构

```ts
type StoredCourse = {
  courseId: number | string;
  teachingPlanCourseId: number | string;
  teachPlanId?: number | string;      // 可能缺失（JSON.stringify 会丢掉 undefined）
  periodId?: number | string;         // 同上
  courseName?: string;
};
```

### 3.2 完整生命周期

```
【写入点 1：选课 @435】
  用户点卡片「开始学习」
  → JSON.stringify({courseId, teachingPlanCourseId, teachPlanId, periodId, courseName})
  → 存（此时 teachPlanId/periodId 可能是 undefined → 被 JSON 丢弃）

【写入点 2：自愈 @1033】
  loadCourses 发现缺字段
  → 用 displayCourses[0] 补齐 → 重新 stringify → 覆盖

【读取点：启动 @919】
  loadCurrentCourseFromStorage()
  → 解析 → 校验 courseId → 设 currentCourse

【删除点：取消 @1105】
  点「取消当前学习」
  → localStorage.removeItem + currentCourse=null + currentCourseScore=null

【删除点：脏数据 @936】
  JSON.parse 抛错
  → removeItem（自愈）
```

### 3.3 ⚠ 写入点 1 的 `undefined` 丢失问题（详细）

```js
const payload = {
    courseId: course.courseId,
    teachingPlanCourseId: course.teachingPlanCourseId,
    teachPlanId: course.teachPlanId,      // 若 undefined
    periodId: course.periodId,            // 若 undefined
    courseName: course.courseName || '未命名课程'
};
localStorage.setItem(currentCourseKey, JSON.stringify(payload));
```

`JSON.stringify({a: undefined})` → `"{}"`，**键被丢弃**。所以存进去的是：

```json
{"courseId":1002,"teachingPlanCourseId":2002,"courseName":"线性代数"}
```

然后：
1. `currentCourse` 内存里仍有 `teachPlanId: undefined`（因为对象属性在）；
2. 下一次进入页面，从 storage 读回来 → **连属性都没有**；
3. `startLearning` 的补字段逻辑（`if (!finalCourse.teachPlanId || !finalCourse.periodId)`）会救回来（若 `courseCache` 里有）；
4. 但如果 `courseCache` 还没加载完（`loadCourses` 是异步的），而某个流程提前用了 `currentCourse` → 拼出 `teachPlanId=undefined` 的 URL。

实际时序上 `loadCourses` 是初始化里唯一会用到 `teachPlanId` 的入口，且它在 `loadCourseDetail` 之前就有完整数据，所以**通常不会出问题**。但这是"靠时序侥幸"，不是设计保障。

### 3.4 ⚠ 缺少 schema 版本号

没有 `version` 字段。若将来改结构（例如把 `courseId` 改名、或不存 `courseName`），旧数据会让新代码读到"字段缺失"的对象，且**没有迁移逻辑**。

最小加固：
```js
const KEY = 'nas-current-course';
const VERSION = 2;
// 写：{ v: VERSION, course: {...} }
// 读：parsed.v !== VERSION → 丢弃 + 提示重新选课
```

---

## 4. `sessionStorage['nas-ebook-pending']`：一次性交接单

### 4.1 为什么需要"交接单"

资料学习必须在成绩页执行（见 [06-ebook-flow.md](./06-ebook-flow.md) §4）。当流程从别的页面发起时，需要"告诉下一个页面：请帮我做资料学习，课程是 X"。

整页导航会销毁所有内存状态，所以必须落到存储里。`sessionStorage` 的正确定位：**只在本标签页内有效、跟着导航走、关标签即焚**。

### 4.2 生命周期

```
写 @871：非成绩页 → setItem(pending, JSON(course)) → href=成绩页
读 @22 ：新页面启动 → 读到 → 800ms 后 startEbookLearning(course)
删 @877：进入 startEbookLearning 且已在成绩页 → removeItem
删 @30 ：JSON 解析失败 → removeItem（自愈）
```

⚠ **删除点只在"已在成绩页"时执行**。若 `startEbookLearning` 在参数校验处提前 return（`if (!course || !course.courseId || ...)`），`pending` 不会被删。下次进页面又读到、又重试——这算"意外自愈"，但**也可能形成持久残留**（每次进任何页面都触发一次无效尝试 + 800ms 延迟 + 一行 toast）。

### 4.3 ⚠ 无时间戳、无版本

```js
sessionStorage.setItem('nas-ebook-pending', JSON.stringify(course));
```

存的是**裸 course 对象**，没有 `{ts, course}` 包装。所以：
- 无法判断新鲜度（三天前留下的和刚才留下的等价）；
- 无法扩展（要加字段只能改结构，且不兼容旧值）。

---

## 5. `sessionStorage['nas-ebook-running']`：互斥锁

```js
const running = sessionStorage.getItem('nas-ebook-running');
if (running) {
    appendLog('网络资料学习已在进行中');
    return;
}
sessionStorage.setItem('nas-ebook-running', String(Date.now()));
```

### 5.1 它防的是什么

`startEbookLearning` 有两个可能的并发入口：

```
入口 A：脚本启动时读 pending → 800ms → startEbookLearning
入口 B：loadCourses → loadCourseDetail(成功) → 5s → startLearning → needsEbook → startEbookLearning
```

两个入口**在同一个成绩页上会同时发生**：
- A 在 800ms 后跑
- B 在 ~5s + 请求耗时后跑

A 先执行，设了 `running`；B 5 秒后进来，看到 `running` → 直接返回。**这是锁的主要价值**，设计正确。

### 5.2 ⚠ 缺陷汇总

| 缺陷 | 后果 |
| --- | --- |
| **无 TTL** | 值里存了 `Date.now()` 但**从不校验**，等于没用 |
| **无 `beforeunload` 清理** | 刷新/关闭标签后留在 `sessionStorage`（刷新保留，关标签才清） |
| **只在两条路径释放** | 成功回调、catch。任何异常中断（用户刷新、崩溃、`win.close()` 后的跳转被浏览器阻止）都会泄漏 |
| **泄漏后无自愈** | 用户唯一的办法是**关闭整个标签页**（因为 `sessionStorage` 跟标签走） |

### 5.3 泄漏的必然性推演

```
场景：用户点「开始学习」→ 成绩页 → 资料学习启动 → 开窗等待 5~10 分钟
用户行为（高概率）：切走、刷新、或关页面
  ├─ 刷新 → running 仍在 → 下次判定"已在进行中" → 永久卡死
  └─ 关标签 → running 清空（唯一自然恢复）
```

由于等待期长达 10 分钟，**刷新是极自然的操作**。所以这个锁的泄漏概率非常高。

### 5.4 修复代码

```js
const KEY = 'nas-ebook-running';
const TTL = 12 * 60 * 1000;          // 12 分钟 > 最大等待 10 分钟

const raw = sessionStorage.getItem(KEY);
const startedAt = Number(raw);
if (raw && Number.isFinite(startedAt) && Date.now() - startedAt < TTL) {
    appendLog('网络资料学习已在进行中');
    return;
}
if (raw) appendLog('清理过期的学习锁');   // 让用户知道发生了什么
sessionStorage.removeItem(KEY);
sessionStorage.setItem(KEY, String(Date.now()));
```

配套（可选）：在 `beforeunload` 里主动释放，换取"刷新即可重试"的更好体验：

```js
window.addEventListener('beforeunload', () => {
    sessionStorage.removeItem('nas-ebook-running');
});
```

但注意：这会牺牲"刷新后继续执行"的能力（本来是靠 pending 续跑，与 running 无关，所以**加 beforeunload 清锁是安全的**）。

---

## 6. 跨页续跑的统一模型

脚本的所有"多步流程"都靠同一个模式实现，理解它就能读懂全部跳转：

```
┌────────────────────────────────────────────────────────────┐
│ 模式：持久化交接单 → 整页跳转 → 新页面读取 → 继续           │
├────────────────────────────────────────────────────────────┤
│ 1. 当前页面判断「不能在这里做」                              │
│ 2. 把必要参数写到 sessionStorage/localStorage               │
│ 3. location.href = 目标页                                   │
│ 4. 目标页脚本重新执行（新 document，内存全丢）               │
│ 5. 启动代码读存储 → 若需要，恢复上下文 → 继续执行            │
└────────────────────────────────────────────────────────────┘
```

### 三个实例

| 流程 | 交接单 | 目标页 | 恢复点 | 恢复延迟 |
| --- | --- | --- | --- | --- |
| 资料学习 | `sessionStorage.pending` | `CourseStudy?tabType=score` | 脚本第 22 行 | 800ms |
| 课件学习 | **无**（靠 URL 参数 `nodeId` + `localStorage` 当前课） | `CourseShow?nodeId=` | 无显式恢复；靠 `loadCourses` → 5s → `startLearning` 重判 | 5s + 请求 |
| 登录分 | **无**（同上） | `CourseStudy?tabType=score` | 同上 | 同上 |

⚠ **只有资料学习用了显式交接单**。课件和登录分纯粹靠"目标页重新从头走一遍 `loadCourses → startLearning`"，URL 参数（`nodeId`）就是它们唯一的上下文。

这导致一个不对称：资料学习能在跳转后**立即**执行（800ms），而课件/登录分要**完整重跑一遍初始化**（3 个请求 + 5 秒）。后者慢得多，也是"每节课件都要等 5 秒"的原因。

### 统一的改进方向

给课件也加交接单：

```js
// 跳之前
sessionStorage.setItem('nas-courseware-pending', JSON.stringify({
    ts: Date.now(), course, startFrom: nextNode.id
}));
// 启动时
const cw = sessionStorage.getItem('nas-courseware-pending');
if (cw) {
    sessionStorage.removeItem('nas-courseware-pending');
    // 直接定位到 startFrom，跳过 5 秒倒计时和后端判定
}
```

这样每个课件小节的启动开销能从「5 秒 + 3 请求」降到「0.8 秒 + 0-1 请求」。

---

## 7. 存储键命名规范（现状）

| 键 | 载体 | 命名 |
| --- | --- | --- |
| `nas-current-course` | localStorage | kebab-case，`nas-` 前缀 ✓ |
| `nas-ebook-pending` | sessionStorage | 同上 ✓ |
| `nas-ebook-running` | sessionStorage | 同上 ✓ |
| `__NAS_RUNNING__` | window | SCREAMING_SNAKE + 双下划线 ✓（惯例） |

命名一致性不错，全部有 `nas` / `NAS` 标识，不会与其他脚本冲突。

⚠ 唯一缺失：**没有集中常量表**。三个键名散落在 6 处（22、871、877、878、883、907、912、919、1033、1105），改名字必须全文搜。建议：

```js
const KEYS = {
    CURRENT_COURSE: 'nas-current-course',
    EBOOK_PENDING: 'nas-ebook-pending',
    EBOOK_RUNNING: 'nas-ebook-running',
};
```

---

## 8. 状态一致性矩阵

| 状态组合 | 是否可达 | 表现 |
| --- | --- | --- |
| `currentCourse` 有 + `courseCache` 有 + 成绩成功 | ✓ 正常 | 聚焦列表 + 5s 后开跑 |
| `currentCourse` 有 + 列表里无此课 | ✓ | 列表空白「暂无课程信息」，静默卡住 |
| `currentCourse` 有 + 缺 `teachPlanId` | ✓ 常见 | 自愈补齐，或拼出 `undefined` URL |
| `pending` 有 + 不在成绩页 | ✓ | 每次进页面都跳成绩页（可能烦人） |
| `pending` 有 + `running` 有 | ✓ | 跳成绩页 → 判「已在进行中」→ 不动（脏锁） |
| `running` 有 + `pending` 无 | ✓ 高概率 | 资料学习永久无法启动，无提示原因 |
| `currentCourseScore` 有 + `currentCourse` 换课 | ✗ | 选课时已置 null，且 `isSameCourse` 二次保护 |
| `learningScheduled` 为 true + 跳转后 | ✗ | 页面重建，变量归零（守卫失效） |

**最危险的三格**：脏锁、课程消失、跨页守卫失效。三者都不会抛错，都以"静止"表现，用户无法区分"没做"和"做完了"。

---

## 9. 这一层的改造清单

| 优先级 | 改动 | 收益 |
| --- | --- | --- |
| P0 | `running` 加 TTL 校验 | 消除最常见的永久卡死 |
| P0 | `learningScheduled` 迁移到 `sessionStorage` + 时间戳 | 阻止跨页无限跳转 |
| P1 | `pending` / `current-course` 加 `{v, ts, data}` 包装 | 可过期、可迁移 |
| P1 | 提取 `KEYS` 常量表 | 改键名只改一处 |
| P1 | `currentCourse` 失效时提示并清理 | 消除"空白列表"死局 |
| P2 | 课件流程加 `pending` 交接单 | 每节省 5 秒 + 3 请求 |
| P2 | `beforeunload` 清 `running` | 刷新即可重试 |
| P3 | 统一"无效即删"的读取策略 | 消除脏数据残留 |
