# 04 · 学习调度决策树

> ⚠️ **历史文档（不随代码更新）**：本文描述的是旧版单文件脚本 `before_super_study_user.js`（行号引用都指向它），
> 与 `src/` 下的现行实现无关，只作为演进历史保留。
> 现行脚本（青书学习面板 · Chalk）的文档在 [userscript](../../userscript/README.md)。
> 旧脚本本体 `before_super_study_user.js` 已在 v0.16.0 从仓库删除，文中的 `文件名:行号` 只作定位记号，不再可跳转。


> 源码区间：`before_super_study_user.js:609-679`（`startLearning`）
> 上游：[02-course-loading.md](./02-course-loading.md)（5 秒倒计时触发）
> 下游：[05-courseware-flow.md](./05-courseware-flow.md)、[06-ebook-flow.md](./06-ebook-flow.md)
> 返回索引：[docs/README.md](../../README.md)

---

## 1. 这是脚本的"大脑"

`startLearning` 只有 70 行，但它是整个产品的决策中枢：**读成绩 → 判断缺什么 → 决定做什么**。所有入口最终都汇到这里。

```js
function startLearning(course) {
    if (!course) return;
    appendLog(`预留：准备开始学习 ${course.courseName || '课程'}`);
    showToast(`准备开始学习：${course.courseName || '课程'}`);
    ...
}
```

注意第一行日志写着「**预留**」——说明作者当时把它当占位；现在它已经是主流程，日志文案属于遗留。

---

## 2. 决策树

```
startLearning(course)
│
├─ 补齐字段：teachPlanId / periodId 缺失时从 courseCache 反查
│
├─ 取成绩：currentCourseScore 命中 && isSameCourse ? 直接复用 : fetchCourseDetail()
│     └─ 失败 ──▶ log('学习检测失败：{error}') ──▶ END（不重试，不提示用户重试）
│
├─ 计算四项是否已满：isFull(detail.x) = Number(current) >= Number(total)
│      needsLogin = !isFull(login)      ← 登录得分
│      needsStudy = !isFull(study)      ← 课件学习
│      needsEbook = !isFull(ebook)      ← 网络资料学习
│      needsQuiz  = !isFull(quiz)       ← 课程作业
│
├─ 四项全满 ──▶ log+toast('平时成绩已满分，无需学习') ──▶ END ✔
│
├─ ① needsLogin ──▶ 5 秒后 window.location.href = 成绩页 ──▶ END（整页跳转）
│
├─ ② needsStudy ──▶ startCoursewareLearning(course) ──▶ END
│
├─ ③ needsEbook ──▶ startEbookLearning(course) ──▶ END
│
└─ ④ needsQuiz  ──▶ log + toast('准备执行学习') ──▶ END（什么也不做）
```

**关键结构特征：四个分支全部是 `if + return`，即严格串行优先级，一次只做一件事。**

| 优先级 | 项 | 理由（推断） |
| --- | --- | --- |
| 1 | 登录得分 | 最便宜、最基础——不登录就什么都白搭；且需要整页跳转，先做省得来回 |
| 2 | 课件学习 | 分值通常最高（如 40 分），耗时最长 |
| 3 | 网络资料学习 | 需要跨页 + 开新窗口，最"重" |
| 4 | 课程作业 | **未实现** |

---

## 3. 字段补齐（容错）

```js
const finalCourse = { ...course };   // 浅拷贝，不污染入参
if (!finalCourse.teachPlanId || !finalCourse.periodId) {
    const match = courseCache.find(item => String(item.courseId) === String(finalCourse.courseId));
    if (match) {
        finalCourse.teachPlanId = match.teachPlanId;
        finalCourse.periodId = match.periodId;
    }
}
```

| 细节 | 说明 |
| --- | --- |
| `{...course}` 浅拷贝 | 好习惯：不修改调用方（`currentCourse`）的引用。**这是全脚本唯一做防御性拷贝的地方** |
| `find` 只按 `courseId` | 不像 `loadCourses` 那样还比 `teachingPlanCourseId`，**匹配更宽松**（跨学期同名课可能取错） |
| 匹配失败时无提示 | 若 `courseCache` 里没有，`finalCourse` 仍是缺字段 → 后续 URL 拼出 `undefined` |

---

## 4. 成绩来源复用

```js
const detailSource = currentCourseScore && isSameCourse(finalCourse, currentCourse)
    ? Promise.resolve(currentCourseScore)
    : fetchCourseDetail(finalCourse);
```

- 命中缓存 → `Promise.resolve` 包一层，**让两条路径返回同类型**，后面统一 `.then`。这是标准的"promisify 同步值"写法，正确。
- `isSameCourse` 定义在 `564-571`，双字段比对（`teachingPlanCourseId` 任一缺失时宽松放行）。

⚠ **`fetchCourseDetail` 这条路没有重试**：`loadCourseDetail` 里有 3 次重试，但 `startLearning` 直接调裸的 `fetchCourseDetail`——**一次 429 或网络抖动就让整个学习流程中止**，且只写一行日志。这是明显的重试策略不一致。

---

## 5. 满分判定：`isFull`

```js
function toNumber(value) {
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
}
function isFull(detail) {
    const current = toNumber(detail && detail.current);
    const total = toNumber(detail && detail.total);
    if (current === null || total === null) return false;
    return current >= total;
}
```

| `current` | `total` | `isFull` | 行为 |
| --- | --- | --- | --- |
| `"10"` | `"10"` | `true` | 跳过该项 |
| `"10"` | `"10.0"` | `true` | 跳过 |
| `"8"` | `"10"` | `false` | 补该项 |
| `""` | `""` | `false` | 补该项 |
| `"8"` | `""` | `false`（`Number('')` 是 0 → **有限数**，所以 `total=0`） | `8 >= 0` → **`true`！** |

⚠ **最后一行是真实缺陷**：`Number('')` 等于 `0`（不是 `NaN`）。所以当 `total` 为空、`current` 有值时，判定为「已满分」→ **该项被跳过**。

更糟的组合：`current=''`、`total=''` → `0 >= 0` → **`true`** → 四项全判满分 → **直接输出"平时成绩已满分，无需学习"并结束**。

这意味着：**只要成绩页解析不出来（会话过期、HTML 改版），脚本会理直气壮地说"已满分，无需学习"**。这是最严重的逻辑缺陷之一，因为它把"数据缺失"误判成"任务完成"，且用户完全无法察觉。

修法：

```js
function isFull(detail) {
    if (!detail) return false;
    const c = String(detail.current ?? '').trim();
    const t = String(detail.total ?? '').trim();
    if (c === '' || t === '') return false;    // 缺失 = 未满 = 保守去学
    const current = Number(c), total = Number(t);
    if (!Number.isFinite(current) || !Number.isFinite(total) || total <= 0) return false;
    return current >= total;
}
```

原则：**数据不确定时，选择"去学习"而不是"跳过"**。宁可多跑一次，不可误判完成。

---

## 6. 四个分支的细节

### 6.1 ① 登录得分（needsLogin）

```js
if (needsLogin) {
    appendLog('登录得分未满，准备进入课程学习页');
    showToast('登录得分未满，准备进入课程学习页');
    setTimeout(() => {
        const url = `https://degree.qingshuxuetang.com/lnsy/Student/Course/CourseStudy?courseId=${...}&teachPlanId=${...}&periodId=${...}&tabType=score`;
        window.location.href = url;
    }, 5000);
    return;
}
```

- 唯一**硬编码内联 URL** 的分支（其它分支复用 `buildScoreUrl` / `buildCourseShowUrl`）。
  → 这说明 `buildScoreUrl` 是后加的，这里没回填。**同一件事两处实现，改一个漏一个**。
- `setTimeout(5000)` 后跳转：给用户 5 秒看清 toast/日志的时间。
- **登录得分怎么补？脚本没说。** 它只是把用户送到成绩页。推测依赖两件事之一：
  1. 站点成绩页本身会记录一次"登录"行为（`登录得分` 可能指"登录并查看"的次数/天数）；
  2. 跳转后新页面重新执行脚本，`loadCourses` → `loadCourseDetail` → 5 秒 → `startLearning` → 此时登录分可能因访问而增加。
- ⚠ **这是无限跳转循环的最高风险点**：如果登录分**不会**因为访问而增加（比如需要真的隔天登录），那么每次到成绩页 → 判定 `needsLogin` → 5 秒后**跳到同一个成绩页** → 再执行 → 再跳……**每 5 秒刷新一次，永不停止**。

  更何况 `learningScheduled` 每次整页跳转都归零，挡不住。实际触发条件：当前课已锁定（`localStorage` 有值）+ 登录分未满。

  这是**必须优先修复**的问题。修法：在 `localStorage` 里记录「本次自动流程对登录分已尝试次数/时间戳」，超过 N 次或同一天内重复则停止并提示用户手动处理。

### 6.2 ② 课件学习（needsStudy）

```js
if (needsStudy) {
    appendLog('课件学习未满，前置项已达标，准备执行学习');
    showToast('课件学习未满，前置项已达标，准备执行学习');
    startCoursewareLearning(finalCourse);
    return;
}
```

直接委托，无跳转（内部自己跳）。详见 [05-courseware-flow.md](./05-courseware-flow.md)。

### 6.3 ③ 网络资料学习（needsEbook）

```js
if (needsEbook) {
    appendLog('网络资料学习未满，前置项已达标，准备执行学习');
    showToast('网络资料学习未满，前置项已达标，准备执行学习');
    startEbookLearning(finalCourse);
    return;
}
```

同上，详见 [06-ebook-flow.md](./06-ebook-flow.md)。

### 6.4 ④ 课程作业（needsQuiz）—— 空实现

```js
if (needsQuiz) {
    appendLog('课程作业未满，前置项已达标，预留方法待确认');
    showToast('课程作业未满，准备执行学习');   // ← 文案说谎：没有执行学习
    return;
}
```

| 问题 | 说明 |
| --- | --- |
| **无任何动作** | 没有请求、没有跳转、没有开窗 |
| **toast 文案与实际不符** | 显示"准备执行学习"，但什么都不会发生 → 用户等半天 |
| **日志说了"预留"** | 只有打开面板看日志的人才知道真相 |

这是**最赤裸的未完成功能**。若平时成绩缺作业分，脚本会在这里静默停止，且用户被 toast 误导。

---

## 7. 无限跳转循环分析（重点）

把三个跳转点放在一起看：

| 分支 | 动作 | 新页面会做什么 | 会收敛吗 |
| --- | --- | --- | --- |
| ① 登录分 | 跳成绩页 | `loadCourses` → 拉成绩 → 5s → `startLearning` | **取决于登录分是否增加**。不增加 = 死循环 |
| ② 课件 | `startCoursewareLearning` → 跳 `CourseShow`（第一小节） | 该页脚本会 `fetchCoursewareTree` + `autoPlayVideo` + `ended` 跳下一节 | **会收敛**：播完所有节后 `ended` 循环回第一节（`% nodes.length`），但那时分数通常已满 |
| ③ 资料 | 跳成绩页 → pending → 开资料窗 → 5~10min → 关窗 → 跳成绩页 | 成绩页脚本会再判一次 | **会收敛**：资料分通常一次性加满 |

再看 `startCoursewareLearning` 的环形逻辑（`812-814`）：

```js
const nextNode = currentIndex >= 0
    ? nodes[(currentIndex + 1) % nodes.length]
    : nodes[0];
```

**取模意味着最后一节播完后回到第一节**——如果课件分还没满（例如每节只加一点点、或需要停留时长），会**在课件之间无限循环播放**。脚本没有任何"循环次数上限"或"总时长上限"。

综合看，脚本的收敛完全依赖**外部计分系统**（分数会涨）。一旦分数不涨（站点改规则、视频要求真实时长但 2 倍速无效、或该分项根本不看视频），就是无限循环 + 无限请求。

### 建议的最小防护

```js
// 每轮开始前记一次；连跳 N 次无进展则停
const guardKey = 'nas-guard';
const guard = JSON.parse(localStorage.getItem(guardKey) || '{"count":0,"score":"","ts":0}');
if (Date.now() - guard.ts < 60000 && guard.count >= 5) {
    appendLog('检测到连续无效跳转，已暂停自动流程');
    showToast('自动学习已暂停：请手动检查');
    return;
}
localStorage.setItem(guardKey, JSON.stringify({ count: guard.count + 1, ts: Date.now() }));
```

---

## 8. 决策树的状态机视角

```
        ┌──────────────┐
        │  IDLE        │  （无当前课 / 刚启动）
        └──────┬───────┘
               │ 用户点「开始学习」/ storage 有课
               ▼
        ┌──────────────┐
        │  LOADING     │  loadCourses → loadCourseDetail
        └──────┬───────┘
               │ 成功（拿到成绩）
               ▼
        ┌──────────────┐   5s 倒计时
        │  SCHEDULED   │ ─────────────┐
        └──────────────┘              │
                                      ▼
                               ┌──────────────┐
                               │  DISPATCH    │ startLearning
                               └──┬───┬───┬───┘
                    全满 │        │   │   │ 作业
                        ▼        ▼   ▼   ▼
                     DONE    LOGIN  COURSEWARE  EBOOK   STUB(不动)
                               │      │          │
                               ▼      ▼          ▼
                          跳成绩页  跳课件页   跳成绩页→开窗→回来
                               │      │          │
                               └──────┴──────────┘
                                      │ 整页跳转 = 状态全部丢弃
                                      ▼
                                  （回到 IDLE，重新走一遍）
```

**关键认识：没有"完成"态**。脚本永远不会记住"这门课已经尽力了"，每次页面加载都是全新的 IDLE。所谓"完成"只是当下判定的一个瞬时结果（四项全满 → DONE → 结束），下次进页面又会重判一次（这倒是安全的自愈）。

---

## 9. 改进优先级

| 优先级 | 问题 | 影响 | 修法 |
| --- | --- | --- | --- |
| P0 | `isFull` 空值误判满分 | 静默跳过学习，且输出"已满分" | 空值 → 返回 false |
| P0 | 登录分分支可能无限跳转 | 页面每 5 秒自刷新，无法使用 | 加跳转次数护栏 |
| P1 | 作业分支 toast 说谎 | 用户被误导 | 文案改为"作业功能待实现" |
| P1 | `startLearning` 内 `fetchCourseDetail` 无重试 | 一次抖动全盘中止 | 复用 `loadCourseDetail` 的重试 |
| P2 | 登录分分支 URL 内联 | 双份实现易漂移 | 改用 `buildScoreUrl(finalCourse)` |
| P2 | 补齐字段只按 courseId | 跨学期取错 | 加 `teachingPlanCourseId` 比对 |
| P3 | 首行日志含「预留」 | 误导排查 | 改文案 |
