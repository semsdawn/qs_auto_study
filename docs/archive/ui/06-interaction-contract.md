# 06 · 交互契约与登录门禁

> ⚠️ **历史文档（不随代码更新）**：本文描述的是旧版单文件脚本 `before_super_study_user.js`（行号引用都指向它），
> 与 `src/` 下的现行实现无关，只作为演进历史保留。
> 现行脚本（青书学习面板 · Chalk）的文档在 [userscript](../../userscript/README.md)。
> 旧脚本本体 `before_super_study_user.js` 已在 v0.16.0 从仓库删除，文中的 `文件名:行号` 只作定位记号，不再可跳转。


> 事件绑定区间：`before_super_study_user.js:1072-1144`
> 禁用策略：`338-344`、`1149`
> 登录判定：`289-290`
> 返回索引：[docs/README.md](../../README.md)

---

## 1. 双层门禁模型

脚本对"未登录用户"做了两层防护，两层相互独立：

```
第一层（视觉）：setButtonsDisabled(!isLoggedIn)
    └─ 除 #nas-close 外，所有 .nas-btn 加 disabled
       └─ 样式 .nas-btn[disabled] { opacity:.55; cursor:not-allowed }
       └─ 局限：只影响「按钮」，不影响卡片内的「开始学习」按钮？

第二层（行为）：每个 handler 内部 if (!isLoggedIn) return;
    └─ 即使第一层被绕过（DOM 被手动解禁、或按钮是动态创建的），也直接短路
```

### ⚠ 第一层的一个真实漏网：动态生成的「开始学习」按钮

`setButtonsDisabled` 的实现：

```js
function setButtonsDisabled(disabled) {
    const buttons = panel.querySelectorAll('.nas-btn');
    buttons.forEach((button) => {
        if (button.id === 'nas-close') return;
        button.disabled = disabled;
    });
}
```

它按 `.nas-btn` 选择器批量禁用。但「开始学习」按钮是**渲染时动态创建**的（`buildCourseItem` @423），且它只在 `isLoggedIn` 为真时才会被渲染（因为未登录时 `loadCourses` 根本不会被调用）——所以实际上**没有漏网**。

不过要注意调用时机：

```js
setButtonsDisabled(!isLoggedIn);   // @1149，脚本启动时执行一次
```

**这是唯一一次调用**。之后如果 `renderCourseList` 重建了列表（例如用户登录后来刷新），新生成的按钮**不会被禁用**——此时 `isLoggedIn` 仍为 `false`（因为它是启动时快照的常量），但按钮可点。所幸 handler 内 `if (!isLoggedIn) return;` 兜住了，用户点了没反应。

结论：两层设计是有效的，但第一层是"装饰性"的，真正的正确性靠第二层。**从未见过哪处漏掉第二层检查**——审计如下表。

---

## 2. 逐按钮契约表

| 按钮 | 触发 | 门禁 | 前置条件 | 副作用 | 失败/边界表现 |
| --- | --- | --- | --- | --- | --- |
| `#nas-fab` | click | — | — | `togglePanel()` + 日志「面板切换」 | 无 |
| `#nas-close` | click | — | — | `togglePanel(false)` + 日志 | 无 |
| `#nas-test-1` | click | ✓ | — | 日志「测试 01 已执行」 | **无实际功能** |
| `#nas-test-2` | click | ✓ | — | 日志「测试 02 已执行」 | **无实际功能** |
| `#nas-test-3` | click | ✓ | — | 日志「测试 03 已执行」 | **无实际功能** |
| `#nas-ping` | click | ✓ | — | 日志「连通性正常」 | **假连通性**：不请求任何东西 |
| `#nas-clear` | click | ✓ | — | `#nas-log` 置空 | 无 |
| `#nas-clear-current` | click | ✓ | — | 删 `localStorage['nas-current-course']`、`currentCourse=null`、`currentCourseScore=null`、toast、日志、`loadCourses()` | 无当前课时也照跑，等价于"刷新列表" |
| `#nas-fetch-detail` | click | ✓ | `courseCache.length > 0` 且有卡片 | 串行拉所有卡片成绩 | 见 §3 |
| 卡片「开始学习」 | click | ✓ | — | 写 `localStorage`、设 `currentCourse`、清 `currentCourseScore`、toast、日志、`loadCourses()` | 见 §4 |

---

## 3. `#nas-fetch-detail` 的串行链

```js
if (!courseCache || courseCache.length === 0) { appendLog('暂无课程可获取详细成绩'); return; }
const items = Array.from(panel.querySelectorAll('.nas-course-item'));
if (items.length === 0) { appendLog('暂无课程可获取详细成绩'); return; }

appendLog('开始获取课程详细成绩');
let chain = Promise.resolve();
items.forEach((item, index) => {
    const courseId = item.dataset.courseId;
    const teachplanCourseId = item.dataset.teachplanCourseId;
    if (!courseId || !teachplanCourseId) return;              // ← 静默跳过
    const course = courseCache.find(...);
    const detailEl = item.querySelector('.nas-course-detail');
    if (course && detailEl) {
        detailEl.textContent = '详细成绩：加载中...';
        chain = chain
            .then(() => loadCourseDetail(course, detailEl))
            .then(() => sleep(500 + index * 50));             // ← 递减节奏：500, 550, 600...
    }
});
chain.then(() => appendLog('课程成绩已更新'));
```

### 设计意图（值得肯定的一处）

- **串行而非并发**：把 N 个请求排成 Promise 链，绝不同时打。这是对站点限流（会返回 429）的合理防御。
- **节奏递增**：`500 + index * 50` ms 间隔，第 20 门课等 1.5 秒。随课程数线性放缓，越往后越保守。
- **空值跳过**：缺 `courseId`/`teachingPlanCourseId` 的卡片不发起请求（但也不提示）。

### ⚠ 问题清单

| 问题 | 后果 |
| --- | --- |
| 跳过时无日志 | 用户看到某张卡永远"未获取"，不知为何 |
| `chain.then(...)` 无 catch | 若 `loadCourseDetail` 内部抛出（如 `detail` 缺键），整条链断掉，后续课程全部不再拉取，**且最后的「课程成绩已更新」也不会打印** → 完全静默停止 |
| 重入无保护 | 连点两次按钮 → 两条链并行跑，请求量翻倍，极易触发 429 |
| 无进度指示 | 20 门课要 20×(请求+1s)，全程只有一条"开始"日志，用户以为卡死 |
| `items` 快照 | 链跑期间若列表重建，`detailEl` 已脱离文档，写入无效（不报错） |

---

## 4. 卡片「开始学习」的状态迁移

这是全脚本**唯一改变持久化状态**的用户操作，值得单独画清：

```
初始：localStorage['nas-current-course'] = 空
      currentCourse = null

点击「开始学习」（以 course X 为例）
   ├─ localStorage['nas-current-course'] = JSON({courseId, teachingPlanCourseId, teachPlanId, periodId, courseName})
   ├─ currentCourse = payload（内存副本，与 localStorage 内容同构）
   ├─ currentCourseScore = null          ← 作废旧成绩，强制重新拉
   ├─ showToast + appendLog
   └─ loadCourses()
         ├─ POST CourseData
         ├─ displayCourses = 全部课程.filter(匹配 currentCourse)   ← 只剩 1 条
         ├─ renderCourseList(displayCourses, {hideEmptyGroups: true})
         │     └─ 三个组里两个被隐藏，只剩 X 所在的组 + 1 张卡
         ├─ 若缺 teachPlanId/periodId → 用 displayCourses[0] 回填 + 写 localStorage
         ├─ 定位卡片 → detailEl = '详细成绩：加载中...'
         └─ loadCourseDetail(X)
               └─ 成功后：learningScheduled = true
                          → toast「5秒后开始学习」
                          → setTimeout(startLearning, 5000)

此时面板表现：只剩一张卡 + 一组配色，用户立刻知道"目标已锁定"
```

`hideEmptyGroups: !!currentCourse` 这个参数的意图就在这：**锁定目标后，列表从"全景"切换成"聚焦"模式**，把干扰项全部隐藏。这是一个不显眼但很有效的产品决策。

取消（`#nas-clear-current`）则是反向：删存储 → 清内存 → `loadCourses()`（此时 `currentCourse` 为 null，`hideEmptyGroups` 为 false，恢复全景三分组）。

---

## 5. 交互上的"静默"与"假反馈"

审计全脚本，用户可能感到"按钮没反应"的具体场景：

| 场景 | 用户感受 | 真实原因 |
| --- | --- | --- |
| 未登录点任意按钮 | 完全无反应 | 第一层已 disabled，或第二层 `return`（无任何提示） |
| 点「连通性」 | 显示"连通性正常" | **假的**：不发请求、不校验会话，纯日志 |
| 点「测试 01/02/03」 | 显示"测试 01 已执行" | **假的**：无任何逻辑 |
| 点「获取详细成绩」，某卡缺 `teachingPlanCourseId` | 该卡一直"未获取" | 静默 `return` |
| 成绩返回全空（会话过期） | 卡片"暂无数据"，日志无痕 | 无日志 |
| 点了「开始学习」，但 `loadCourses` 请求失败 | 列表变成"课程信息加载失败" | 有日志，但用户点了卡片后焦点在卡片上，容易漏看 |
| 面板关着时脚本继续跑 | 只看到 toasted 一闪而过 | toast 2.5s 消失 + 重叠 |

> 这些是**体验层最重要的改进方向**：把"静默 return"改成"有说明的 return"。

---

## 6. 键盘与无障碍

现状：

- **无键盘快捷键**（没有 `keydown` 监听，Esc 不能关面板）。
- **无 `aria-*` 属性**，面板对屏幕阅读器是一团无标注的 div。
- **无焦点管理**：面板打开后焦点不转移，Tab 顺序按 DOM 走（FAB → 面板内按钮）。
- **对比度**：主色 `#2b5cff` 配白字 ≈ 5.4:1，达 AA；`.nas-btn.secondary` 的 `#2b5cff` 配 `#eef2ff` ≈ 4.6:1，勉强达 AA。分组标题的配色也都达标（深字浅底）。

最小改进：
```js
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') togglePanel(false);
});
```

---

## 7. 事件绑定的时序陷阱

所有 `addEventListener` 都在 `panel.innerHTML` 之后、`appendChild` 之前执行（1072-1144 在 1146 之前）：

```js
panel.querySelector('#nas-close').addEventListener(...)   // ✅ 元素已在 innerHTML 里，游离状态下可查
...
document.body.appendChild(fab);
document.body.appendChild(panel);
```

`querySelector` 对**游离节点**同样有效，所以这个顺序是安全的。

⚠ 但存在一个**真实的死锁风险**：若某处 id 拼错（如 `#nas-close` 写成 `#nas-closed`），`querySelector` 返回 `null`，`.addEventListener` 抛 `TypeError`，**IIFE 立即中断** → `appendChild` 永不执行 → 面板根本不会出现，且控制台只有一行报错。油猴脚本没有错误边界，用户只会觉得"脚本没生效"。

建议：把绑定改成容错式：

```js
function onClick(sel, fn) {
    const el = panel.querySelector(sel);
    if (el) el.addEventListener('click', fn);
    else console.warn('[NAS] 缺少节点', sel);
}
```

---

## 8. 交互契约速查（给后续改造用）

```
点击 FAB          → 面板开合（无门禁）
点击 关闭          → 面板关闭（无门禁）
点击 获取详细成绩   → 串行拉全部卡片成绩（需登录 + 有课程）
点击 取消当前学习   → 清目标 + 恢复全景列表（需登录）
点击 清空日志      → 清 #nas-log（需登录）
点击 开始学习(卡片) → 锁定目标 + 自动开跑（需登录，仅非"已通过"组）
点击 测试/连通性    → 仅打日志（需登录，无实际作用）
```

**唯一会引发整页跳转的交互**：卡片「开始学习」→（成绩判定后）→ 跳成绩页 / 课件页。其余全部在页内完成。
