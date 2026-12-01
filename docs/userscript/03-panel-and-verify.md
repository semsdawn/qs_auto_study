# 03 · 面板与验证

> 代码：`src/ui/panel.js`、`src/ui/styles.js`
> 视觉语言：黑板 + 粉笔。不是为了好看，是为了跟「课堂/学习」这个场景对得上，
> 也避免落进「白底圆角卡片 + 蓝色主按钮」那套通用 SaaS 模板。

## 1. Shadow DOM

宿主 `<div id="csc-chalk-panel">` 挂在 `documentElement` 下，`attachShadow({mode:'open'})`，CSS 全部塞进 shadow 里的 `<style>`。

这么做解决的是旧脚本最烦人的问题：宿主页面的全局样式（青书用的是 Bootstrap 3 + 一堆 `!important`）会把注入的 UI 改得面目全非，反过来注入的 UI 也会影响宿主。Shadow DOM 一次解决双向污染。

宿主元素本身只承担定位，样式作用在 `:host` 上：

```css
:host {
  position: fixed;
  right: 26px;
  bottom: 96px;
  z-index: 2147483647;
}
```

## 2. 三态

| 状态 | 尺寸 | 内容 |
| --- | --- | --- |
| `expanded` | 360 × 自适应（≤ min(640px, 78vh)） | 完整面板 |
| `collapsed` | 60 × 60 圆 | 总分数字 + 「总分」二字 |
| `closed` | 22 × 22 圆点 | 只有一个恢复入口 |

状态写在三个元素各自的 `data-state` 上，靠 CSS 开关：

```css
.board[data-state="collapsed"], .board[data-state="closed"],
.ball[data-state="expanded"],  .ball[data-state="closed"],
.tab[data-state="expanded"],   .tab[data-state="collapsed"] { display: none; }

.ball[data-state="collapsed"] { display: grid; }
.tab[data-state="closed"]     { display: block; }
```

**踩过的坑**：第一版只写了 `.board[data-state="collapsed"] { display:none }`，漏了 `closed`。结果点关闭后 `data-state` 变成了 `closed`，但 `.board` 没有对应规则、仍然是 `flex`——面板不消失，又冒出来一个小圆点，两个一起显示。修法是把三种形态的「默认隐藏」全部列出来，再单独点亮当前该显示的那个，而不是逐个状态去关。

状态持久化在 `localStorage['qsc-chalk-state']`。刷新页面后保持上次的选择。

## 3. 层级避让

青书右下角有个客服气泡 `#aicc-widget-launcher`（56×56），`z-index` 也是 `2147483647`，而且 DOM 顺序在面板之后。

| 位置 | 结果 |
| --- | --- |
| `bottom: 24px` | 被客服气泡完全盖住，`elementFromPoint` 返回气泡 |
| `bottom: 96px` + `z-index: 2147483647` | 命中面板自身 |

结论：**位置避让比抢层级可靠**。`z-index` 已经顶格了，再往上没有空间；把面板抬到气泡上方就没有冲突。

另一个 60×60 的折叠态正好压在气泡正上方，也不遮挡。

验证方法不是看截图，是 `document.elementFromPoint(x, y)`：

```js
const hit = document.elementFromPoint(r.x + r.width/2, r.y + r.height/2);
hit === host ? 'panel' : hit.tagName + '#' + hit.id
```

截图会骗人（面板画出来了但被透明层挡住），`elementFromPoint` 走的是真实命中栈。

## 4. 事件委托

整个 shadow 只挂一个 `click` 监听器，靠 `closest()` 分派：

```js
shadow.addEventListener('click', QSC.panel.onClick);
```

**踩过的坑（两个，都是同一类）**：

1. 旧版在 `.board` 上挂了两个监听器，一个负责「点空白处收起到 folded」，一个负责「点按钮展开」。同一次点击冒泡时两个都跑，后一个把前一个设的状态又改回去了 —— 表现是「点关闭没反应」。
2. 新版分派顺序写反：先 `if (!target.closest('[data-act]')) return;`，再处理复制。而 `.id-row` 上只有 `data-copy`、没有 `data-act`，于是点击在第一行就被 `return` 掉了，复制永远不触发（实测反馈一直是空的）。修法是把 `[data-copy]` 的判断提到 `[data-act]` 之前。

教训：**单一监听器 + 明确的优先级顺序**，不要让两条分支各自 `stopPropagation` 去抢。

## 5. 复制降级

`navigator.clipboard.writeText()` 需要页面有焦点。自动化环境（CDP 驱动、页面在后台）里会抛错，所以还有一层 `execCommand('copy')` 兜底。

两层都失败时，标签会显示「复制失败」并在 1.1 秒后复原 —— 不骗用户。实测在 ego 自动化环境里就是走这条分支（页面无焦点），真人点击时走第一层。

## 6. 渲染策略

`render(course, score)` 每次整体重建 `.board` 的 `innerHTML`，不做增量 diff。

理由：数据量小（4 个 ID + 9 个分项），重建成本可以忽略；而增量更新要维护一堆引用，容易在切课时出错。代价是滚动位置会重置——但 9 个分项在当前高度下不需要滚动（实测 `scrollHeight === clientHeight === 216`）。

所有来自页面的字符串都过 `esc()` 再插进 HTML。课程名是用户可控的（学校能改），不能直接拼。

## 7. 成绩项过滤

成绩接口对每门课都返回 9 个固定槽位，但其中几项的满分是 0——意思是这门课根本没开这个计分项：

| 项 | 满分 | 处理 |
| --- | --- | --- |
| 登录得分 | 15 | 显示 |
| 课件学习 | 35 | 显示 |
| 网络资料学习 | 25 | 显示 |
| 课程作业 | 25 | 显示 |
| 纸质作业及参加活动 | `null` | 显示（平台未给满分，可能由教师手工录入） |
| 签到得分 | **0** | 过滤 |
| 学校资料学习 | **0** | 过滤 |
| 课程讨论 | **0** | 过滤 |
| 直播录播得分 | **0** | 过滤 |

判定条件就一句：

```js
items.filter((it) => it.full !== 0)
```

用 `!== 0` 而不是 `> 0`，是为了保留 `full === null` 的那种——满分未知不等于拿不到分。

注意过滤发生在**渲染层**，`QSC.score.parse()` 仍然返回全部 9 项。以后要做「自动补分」时，需要知道哪些项是 0 分而不是不存在，数据层不能丢。

被过滤后如果一项都不剩，面板显示「暂无可计分项」而不是空白。

## 8. 开始学习按钮

面板底部的整宽按钮，点击后**不直接跳转**，而是交给装配层：

```
点击 → QSC.app.startStudy()
        ├─ QSC.planner.build(course, score)   纯判定，生成计划（不执行）
        ├─ 三项都满分 → HUD 提示「课件学习、网络资料与课程作业都已满分」
        └─ 否则       → QSC.driver.start()    写状态 → 跳到第 1 个课件开始跑
```

按钮文案随之变化：有缺口时「开始学习」/「重新判定」，全满分时「已全部满分」，
执行器在跑时变成「停止」。详细判定见 [04 · 开始学习判定](./04-plan-decision.md)。

### 平台自己的入口

`window.openCourseware(nodeId)` 是页面自带的入口函数，第一行是
`StudentUnactivatedLimit.checkUnactivatedLimit(...)`——账号未激活时弹提示并 `return`，
然后 `location.href = "CourseShow?courseId=…&nodeId=" + nodeId` 整页跳到播放页。

v0.16 之前面板留过一个 `QSC.panel.startStudy()` 包着它（还能退回模拟点原生链接），
但执行器接管之后**没有任何调用点**，已删除。要手动进课件，点页面右上角那个绿色按钮就行，
效果完全一样——而且不必在脚本里再维护一份"如何点原生按钮"的知识。

## 9. 实测验证

在真实课程页（`courseId=3382`，形势与政策4）上，用脚本猫安装后验证：

| 项 | 结果 |
| --- | --- |
| 自动注入（`document-idle`） | ✅ 页面加载后自动出现，无需手动触发 |
| 宿主数量 | 1（重复注入被 `getElementById` 挡住） |
| 课程名 | `形势与政策4(专升本)` ✅ |
| 状态 | `在修` ✅ |
| 类别 / 学时 / 学分 | `公共基础课` / `5学时` / `0.3学分` ✅ |
| 4 个 ID | `3382` / `15513` / `533` / `26` ✅ |
| 总分 / 平时 / 期末 | `4` / `10` / `—` ✅（随登录次数变化） |
| 成绩构成 | 5 行（4 个满分为 0 的项已过滤），登录得分 `12/15` 进度条 80% ✅ |
| 开始学习按钮 | `330 × 36`，命中面板；点击后文案变「重新判定」，面板插入执行计划区 ✅ |
| 执行计划区块 | 2 步（课件 0/35 → 网络资料 0/25）+ 登录补给子行「还差 2 · 每 15 分钟一次 · 最多 2 次」✅ |
| 面板高度 | 计划展开后 `360 × 648`，仍在视口内（上限 `min(720px, 82vh)`）✅ |
| 展开态几何 | `360 × 527`，右距 26、下距 96 ✅ |
| 折叠态 | `60 × 60` @ `(1594, 844)`，命中面板 ✅ |
| 关闭态 | `22 × 22` @ `(1632, 882)`，`.board` 为 `none` ✅ |
| 三态持久化 | `localStorage` 写入 `expanded` / `collapsed` / `closed` ✅ |
| 遮挡检测 | 面板中心、左上、分数行、右下角 `elementFromPoint` 全部命中面板 ✅ |
| 同页切课 | MutationObserver 400ms 防抖，key 变化才重读 |

### 截图

| 文件 | 内容 |
| --- | --- |
| [22-plan.png](../../assets/screenshots/22-plan.png) | 最新：5 项成绩 + 展开后的执行计划 |
| [21-cta.png](../../assets/screenshots/21-cta.png) | 5 项成绩 + 开始学习按钮 |
| [16-live-expanded.png](../../assets/screenshots/16-live-expanded.png) | 真实安装后的展开态（整屏） |
| [19-final-expanded.png](../../assets/screenshots/19-final-expanded.png) | 9 项时期的展开态 |
| [20-final-collapsed.png](../../assets/screenshots/20-final-collapsed.png) | 折叠态 |
| [17-live-collapsed.png](../../assets/screenshots/17-live-collapsed.png) | 折叠态裁剪 |
| [11-panel-crop.png](../../assets/screenshots/11-panel-crop.png) | 面板细节裁剪 |

## 10. 已知限制

1. **只在 `CourseStudy` 页挂载**。课程列表页、成绩总览页暂时没有面板。
2. **期末分经常是 `null`**。平台把期末放在考试模块，成绩接口里没有这一项时显示 `—`。
3. **每次刷新课程页会长登录分**。这是平台行为（1 分/次），不是脚本产生的写入。
4. **`usualScoreWeight` 等字段没读**。`CourseData` 接口里有 40/60/0 的权重，课程页是从规则文本正则解析的；两者目前一致，但平台改文案时正则要跟着改。
5. **`elementFromPoint` 只能证明不遮挡，不证明视觉正确**。视觉还得看截图。
