# 01 · 课程上下文

> 代码：`src/core/course.js`、`src/core/env.js`
> 这一层只读 DOM，一个请求都不发。

## 1. 页面判定

```js
isCourseStudyPage()  // /\/Student\/Course\/CourseStudy\b/i.test(location.pathname)
```

只在这一种页面上挂**课程面板**。播放页（CourseShow）和作业页（ExercisePaper）不挂面板，只跑执行器；
课程列表页挂的是另一套「成绩总览」视图（见 [22 · 成绩总览](./22-course-overview.md)）。

学校代码也不硬编码，从路径首段取：

```js
school()  // /lnsy/Student/... → 'lnsy'
```

这样换学校（`hbkjdx`、`qsxt` 之类）不用改代码。

## 2. URL 参数 → 主 ID

课程详情页的真实地址：

```
https://degree.qingshuxuetang.com/lnsy/Student/Course/CourseStudy
  ?classId=
  &courseId=3382
  &teachPlanId=533
  &periodId=26
```

| 参数 | 含义 | 实测值 | 备注 |
| --- | --- | --- | --- |
| `courseId` | 课程 ID | `3382` | 成绩接口也用它，**必需** |
| `teachPlanId` | 教学计划 ID | `533` | 同一学生的所有课都是 533（按培养方案走） |
| `periodId` | 学期批次 ID | `26` | 每个学期一个号 |
| `classId` | 班级 ID | 空 | 实测为空串，可能只对分班课程有值 |

来源是 `showCourseDetail()` 这个页面函数拼的 URL：

```js
var courseDetailUrl = "Course/CourseStudy?classId="+ classId
    + "&courseId=" + courseId
    + "&teachPlanId=" + teachPlanId
    + "&periodId=" + periodId;
```

## 3. `teachplanCourseId` 不在 URL 上

这是最容易踩空的一个 ID：它**不在地址栏**，只出现在顶部 tab 的链接里。

```html
<a href="CourseScore?courseId=3382&teachplanCourseId=15513" class="score">
<a href="AssignmentList?courseId=3382&teachplanCourseId=15513&teachPlanId=533&periodId=26" class="homework">
<a href="PostList?courseId=3382&teachplanCourseId=15513&postId=" class="talk">
```

所以取法是扫一遍所有 `a[href]`，正则抠第一个 `teachplanCourseId`：

```js
href.match(/[?&]teachplanCourseId=(\d+)/i)
```

### 坑：两个名字只差一个字母大小写

| 出现位置 | 字段名 |
| --- | --- |
| `CourseData` 接口返回的 JSON | `teachingPlanCourseId`（**ing**） |
| `CourseScore` 接口的查询参数 | `teachplanCourseId`（**an**，没有 i） |

实测两者数值一致（都是 `15513`），但拼参数时用错了名字服务端不认，会返回一个没有成绩结构的空壳。取值一律以 tab 链接里的为准。

## 4. 课程信息 DOM 契约

全部实测于 `CourseStudy` 页：

```html
<div class="course-name">
  <span class="name">形势与政策4(专升本)</span>
  <span class="label label-info">在修</span>
</div>

<div class="course-detail"><span><img …>课程类别</span><p>公共基础课</p></div>
<div class="course-detail"><span><img …>课程时长</span> <p>5学时</p> </div>
<div class="course-detail"><span><img …>课程学分</span><p>0.3学分</p></div>
```

| 数据 | 选择器 | 取值方式 |
| --- | --- | --- |
| 课程名 | `.course-name .name` | `textContent` |
| 学习状态 | `.course-name .label` | `textContent`（`在修` / `已通过` / `未修`） |
| 课程类别 / 时长 / 学分 | `.course-detail` | `span` 是标签，`p` 是值 |

不要按 `.course-detail` 的**顺序**取值——用 `span` 里的中文标签做 key，这样页面加一行「开课时间」也不会错位。代码里维护了一张映射表：

```js
const KEYMAP = { 课程类别:'category', 课程时长:'duration', 课程学分:'credit',
                 开课时间:'startDate', 结课时间:'endDate', 课程性质:'nature' };
```

`readFields()` 返回 `{ category, duration, credit, startDate, endDate, nature }` 这样的键值表；
面板只画前三个，后三个留在 `info` 里当调试现场的证据。

时长 / 学分原样保留平台的字符串（`"5学时"` / `"0.3学分"`），不再另外抠数字——
面板直接显示原文，少一层换算就少一处对不上的机会。

## 5. 返回结构

```jsonc
{
  "ok": true,
  "school": "lnsy",
  "ids": { "courseId":"3382", "teachPlanId":"533", "periodId":"26",
           "classId":null, "teachplanCourseId":"15513" },
  "idList": [                                  // 面板「各类 ID」那一栏直接渲染
    { "key":"courseId", "label":"课程 ID", "value":"3382" },
    { "key":"teachplanCourseId", "label":"教学计划课程 ID", "value":"15513" },
    { "key":"teachPlanId", "label":"教学计划 ID", "value":"533" },
    { "key":"periodId", "label":"学期批次 ID", "value":"26" }
  ],
  "info": {
    "name":"形势与政策4(专升本)", "status":"在修",
    "category":"公共基础课", "duration":"5学时", "credit":"0.3学分",
    "startDate":null, "endDate":null
  }
}
```

失败时返回 `{ ok:false, reason }`，`reason` 取值：`not-course-study-page` / `missing-courseId`。

`QSC.app.readCourse()` 拿 `ok && info.status && ids.teachplanCourseId` 做「读全了没有」的判定，
所以这三个字段是硬契约，改名字要同步改装配层。

## 6. 已移除的两段解析（v0.16）

| 曾经有 | 现在 | 为什么删 |
| --- | --- | --- |
| `readRules()` 解析 `.score-rule` 得分规则区（`{label,text,scope}` + 权重 40/60） | 无 | 面板从 v0.15 起只展示平时分，不再渲染规则区；权重改由 `CourseData` 接口自带（`usualScoreWeight` 等） |
| `readTabs()` 解析顶部 7 个 tab + `scoreUrl` | 无 | 面板不渲染 tab 链接；成绩地址由 `QSC.score.url()` 用 ID 现拼，比抓页面链接更稳 |

省掉约 60 行 DOM 解析，也少了两处「平台改版就静默失效」的地方。

## 8. 同页切换课程

课程页内切课**不整页跳转**（tab 都是锚点，切课是 JS 重绘 DOM）。所以 `QSC.app.watch()` 用 `MutationObserver` 盯 `.course-name` 的子树；名字变化后重新读一次，如果 `${courseId}:${teachplanCourseId}` 变了就整体刷新面板。

防抖 400ms——页面重绘会连续触发几十次 mutation。
