# 03 · 课程列表渲染

> ⚠️ **历史文档（不随代码更新）**：本文描述的是旧版单文件脚本 `before_super_study_user.js`（行号引用都指向它），
> 与 `src/` 下的现行实现无关，只作为演进历史保留。
> 现行脚本（青书学习面板 · Chalk）的文档在 [userscript](../../userscript/README.md)。
> 旧脚本本体 `before_super_study_user.js` 已在 v0.16.0 从仓库删除，文中的 `文件名:行号` 只作定位记号，不再可跳转。


> 源码区间：`before_super_study_user.js:364-473`
> 辅助函数：`346-362`（`createMetaSpan` / `formatScore` / `isScoreGood`）
> 数据来源：`loadCourses` 传入的 `courses` 数组（`996-1060`）
> 返回索引：[docs/README.md](../../README.md)

---

## 1. 函数签名

```js
function renderCourseList(courses, options)
```

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| `courses` | `Array<Course>` | 要渲染的课程数组（**已由调用方过滤**，可能是全量，也可能是当前课 1 条） |
| `options.hideEmptyGroups` | `boolean` | `true` 时不渲染空分组（当前课模式下用，避免三个大色块里两个写着「暂无课程」） |

返回值：无。**副作用是清空并重建 `#nas-course-list` 的全部子节点**。

---

## 2. 执行流程

```
renderCourseList
├─ 空输入？── 是 ──▶ 显示「暂无课程信息」 ── 结束
├─ list.innerHTML = ''                                （清屏）
├─ 遍历 courses，按 learnStatusName 归入三桶
│    ├─ 含「已通过」          → passed
│    ├─ 含「在修/在学/学习」  → inProgress
│    └─ 其余（含空/未知）     → notStarted
├─ appendGroup('已通过', 'nas-group-pass',    passed)
├─ appendGroup('在修',   'nas-group-progress', inProgress)
└─ appendGroup('未修',   'nas-group-pending',  notStarted)
```

**分组顺序固定**为 已通过 → 在修 → 未修，即"从完成到未完成"，与用户决策顺序一致（先看哪些不用管）。

---

## 3. 分组判定逻辑（这里是隐性缺陷）

```js
const statusName = course.learnStatusName || '';
if (statusName.includes('已通过')) {
    passed.push(course);
} else if (statusName.includes('在修') || statusName.includes('在学') || statusName.includes('学习')) {
    inProgress.push(course);
} else {
    notStarted.push(course);
}
```

| 输入 `learnStatusName` | 命中 | 结果 |
| --- | --- | --- |
| `"已通过"` | 第 1 支 | 已通过 |
| `"在修"` / `"在学"` / `"学习中"` | 第 2 支 | 在修 |
| `"未修"` / `"未开始"` | 都不含 | 未修 |
| `""` / `undefined` / 字段缺失 | 都不含 | 未修 |
| `"已通过（重修中）"` | 第 1 支先命中 | 已通过（可能不符预期） |

⚠ **两个缺陷**：
1. `"学习"` 这个关键词过于宽泛。任何含「学习」的状态文案（如"可学习""学习完成""学习中"）都会被归为**在修**，包括本应属于未修的「可学习」。
2. 纯字符串 `includes` 匹配，没有枚举映射。站点改一个字（例如"已合格"），整组就会错位，且**无任何报错**——用户只会看到分类怪怪的。

改进方向：把 `learnStatusName` 映射成枚举（`pass | active | idle | unknown`），匹配不到时落到 `unknown` 而不是硬塞进未修，并在 UI 上单独标灰。

---

## 4. 空输入分支

```js
if (!courses || courses.length === 0) {
    list.textContent = '暂无课程信息';
    return;
}
```

注意此处用 `textContent` 而非建节点，所以此时 `#nas-course-list` 里**没有** `.nas-course-group`。后续任何依赖 `.nas-course-item` 的代码（如 `#nas-fetch-detail`）会因 `items.length === 0` 而走"暂无课程可获取详细成绩"分支——这是自洽的。

---

## 5. 卡片构建：`buildCourseItem(course, showStart)`

### 5.1 DOM 结构

```
div.nas-course-item[data-course-id][data-teachplan-course-id]
├── div.nas-course-title            课程名（courseName || '未命名课程'）
├── div.nas-course-meta             四个 span，flex wrap
│   ├── span  状态：{learnStatusName || '状态未知'}
│   ├── span  总评：{finalScore|archivedFinalScore|score}  ← 达标时加 .nas-score-good
│   ├── span  平时：{usualScore || '暂无'}
│   └── span  学期 {term} | '学期未知'
├── button.nas-btn.secondary「开始学习」   ← 仅 showStart === true
└── div.nas-course-detail           "详细成绩：未获取"（占位）
```

### 5.2 `dataset` 是卡片的身份标识

```js
item.dataset.courseId = course.courseId || '';
item.dataset.teachplanCourseId = course.teachingPlanCourseId || '';
```

这两个 `data-*` 是**卡片与课程对象的唯一桥**。`#nas-fetch-detail` 后续就是靠它们回查 `courseCache`：

```js
const courseId = item.dataset.courseId;
const teachplanCourseId = item.dataset.teachplanCourseId;
const course = courseCache.find(
    entry => String(entry.courseId) === courseId
          && String(entry.teachingPlanCourseId) === teachplanCourseId
);
```

⚠ **空值风险**：若某门课缺 `teachingPlanCourseId`，`dataset` 写入 `''`，`loadCourses` 里那条属性选择器（1036）就拼出 `data-teachplan-course-id=""`，虽然还有 `.nas-course-item` 兜底选择器，但 `fetch-detail` 遍历时该卡片会被 `if (!courseId || !teachplanCourseId) return;`（1129）静默跳过——**用户点了"获取详细成绩"，那张卡永远显示"未获取"，且没有日志解释**。

### 5.3 总评字段的三级兜底

```js
const finalScore = course.finalScore || course.archivedFinalScore || course.score;
```

| 优先级 | 字段 | 含义（推断） |
| --- | --- | --- |
| 1 | `finalScore` | 当前总评 |
| 2 | `archivedFinalScore` | 归档总评（学期结束后） |
| 3 | `score` | 兜底字段（旧接口残留） |

用 `||` 而非 `??`，所以 **`0` 分会被跳过**——总评为 0 的课会显示成下一级字段或「暂无」。这是真实缺陷（战五渣的可能性存在）。

### 5.4 「开始学习」按钮

```js
if (showStart) {
    const startBtn = document.createElement('button');
    startBtn.className = 'nas-btn secondary';
    startBtn.textContent = '开始学习';
    startBtn.addEventListener('click', () => { ... });
    item.appendChild(startBtn);
}
```

`showStart` 由 `appendGroup` 传入：`appendGroup` 里写的是

```js
groupCourses.forEach(course => {
    group.appendChild(buildCourseItem(course, className !== 'nas-group-pass'));
});
```

即 **`已通过` 组不显示按钮，其余两组都显示**。这是脚本里少见的、有明确产品含义的隐性规则：已通过的课不需要再学，所以不给按钮，避免误点。

点击行为（426-441）：

```js
if (!isLoggedIn) return;                       // 门禁
const payload = { courseId, teachingPlanCourseId, teachPlanId, periodId, courseName };
localStorage.setItem(currentCourseKey, JSON.stringify(payload));  // 持久化
currentCourse = payload;                       // 内存
currentCourseScore = null;                     // 作废旧成绩缓存
showToast(`已选择课程：${payload.courseName}`);
appendLog(`已选择课程：${payload.courseName}`);
loadCourses();                                 // 重载 → 过滤成 1 条 → 拉成绩 → 5s 后开跑
```

⚠ **`teachPlanId` / `periodId` 可能为 `undefined`**：`CourseData` 若某些课程不带这两个字段，payload 里就是 `undefined`，`JSON.stringify` 会**丢掉该键**；之后 `buildScoreUrl` 拼出 `teachPlanId=undefined`，跳转后站点返回错误页。`loadCourses` 有补字段逻辑（1027-1034）但只在**已存在 `currentCourse`** 时跑，第一次点选就写入残缺 payload 的路径没被兜住。实际上 `loadCourses` 随后会用 `displayCourses[0]` 补齐——**但补齐发生在异步成功后**，中间这段窗口期里 `currentCourse` 是残缺的。

---

## 6. 分组容器：`appendGroup(titleText, className, groupCourses)`

```js
function appendGroup(titleText, className, groupCourses) {
    if (hideEmptyGroups && groupCourses.length === 0) return;   // ① 可选跳过空组
    const group = document.createElement('div');
    group.className = `nas-course-group ${className}`;          // ② 基类 + 配色类
    const title = document.createElement('h5');
    title.textContent = titleText;                              // ③ 组标题
    group.appendChild(title);
    if (groupCourses.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'nas-course-item';
        empty.textContent = '暂无课程';                          // ④ 空组占位
        group.appendChild(empty);
    } else {
        groupCourses.forEach(course => {
            group.appendChild(buildCourseItem(course, className !== 'nas-group-pass'));
        });
    }
    list.appendChild(group);
}
```

| 特性 | 说明 |
| --- | --- |
| `hideEmptyGroups` 闭包捕获 | 来自 `renderCourseList` 的 `options`，通过闭包在 `appendGroup` 内可见（`appendGroup` 定义在 `renderCourseList` 内部） |
| 空组占位 | 用 `.nas-course-item` 类做占位条（复用卡片样式，但无 `dataset`）→ 所以 `fetch-detail` 会把它也当卡片扫到，然后因 `!courseId` 而 `return` 跳过。**能跑，但属于"靠字段缺失侥幸正确"** |
| 组标题用 `h5` | 语义层级 OK（面板本身无 `h1-h3`），不会被宿主样式污染太多 |

---

## 7. 一次渲染的完整示例（DOM 快照）

```html
<div id="nas-course-list">
  <div class="nas-course-group nas-group-pass">
    <h5>已通过</h5>
    <div class="nas-course-item" data-course-id="1001" data-teachplan-course-id="2001">
      <div class="nas-course-title">高等数学</div>
      <div class="nas-course-meta">
        <span>状态：已通过</span><span class="nas-score-good">总评：86</span>
        <span>平时：90</span><span>学期 2024</span>
      </div>
      <div class="nas-course-detail">详细成绩：未获取</div>
    </div>
  </div>
  <div class="nas-course-group nas-group-progress">
    <h5>在修</h5>
    <div class="nas-course-item" data-course-id="1002" data-teachplan-course-id="2002">
      <div class="nas-course-title">线性代数</div>
      <div class="nas-course-meta">
        <span>状态：在修</span><span>总评：暂无</span><span>平时：暂无</span><span>学期未知</span>
      </div>
      <button class="nas-btn secondary">开始学习</button>   <!-- 有按钮 -->
      <div class="nas-course-detail">详细成绩：未获取</div>
    </div>
  </div>
  <div class="nas-course-group nas-group-pending">
    <h5>未修</h5>
    <div class="nas-course-item">暂无课程</div>            <!-- 空组占位 -->
  </div>
</div>
```

---

## 8. 重入与性能

- 每次 `renderCourseList` 都**全量重建**：`list.innerHTML = ''` 后逐节点 `appendChild`。课程数在十几到几十的量级，无性能问题；课程上百时会卡一次（无虚拟滚动）。
- 重建会导致**已加载的成绩详情丢失**（`#nas-course-detail` 被打回"未获取"）。所以"取消当前学习"（`#nas-clear-current`）后必须重新走一遍加载；这也是它调用 `loadCourses()` 的原因。
- ⚠ 重建与异步写详情存在**竞态**：`#nas-fetch-detail` 是串行链（`chain = chain.then(...)`），若期间用户点了「取消当前学习」触发 `loadCourses()` 重建，链上后续的 `detailEl` 已脱离文档，写入无效但**不报错**（`innerHTML` 照样能写），用户看到的是"点了没反应"。

---

## 9. 小结：这一层的契约

| 契约 | 值 |
| --- | --- |
| 输入 | `Course[]`，字段 `courseId` / `teachingPlanCourseId` / `courseName` / `learnStatusName` / `finalScore` / `archivedFinalScore` / `score` / `usualScore` / `term` / `teachPlanId` / `periodId` |
| 输出 | `#nas-course-list` 下三个 `.nas-course-group`，内含 `.nas-course-item` |
| 身份锚点 | 卡片的 `data-course-id` + `data-teachplan-course-id` |
| 详情锚点 | 卡片内的 `.nas-course-detail` |
| 唯一消费者 | `#nas-fetch-detail`（遍历卡片）、`loadCourses`（定位当前课卡片） |
