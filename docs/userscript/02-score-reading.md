# 02 · 成绩读取

> 代码：`src/core/score.js`
> ⚠️ 本项目 `docs/archive/impl/02-remote-api.md` 里描述的成绩结构是**旧版**（`table#loginSummaryTbl`、`.countUsualScore`），
> 2026-11 实测线上已经换成 `ul.class-score` + `li#loginSummaryTbl`。以本文为准。

## 1. 接口

```http
GET /lnsy/Student/Course/CourseScore?courseId=3382&teachplanCourseId=15513&_=<ts>&_t=<ts>
Cookie: <会话>
x-requested-with: XMLHttpRequest
accept: */*
```

| 项 | 值 |
| --- | --- |
| 方法 | GET |
| 返回 | **HTML 片段**（不是 JSON），实测 14074 字节 |
| 必需参数 | `courseId`、`teachplanCourseId` |
| 缓存击穿 | `_` 和 `_t` 两个同值时间戳（页面自己也是这么写的，重复但无害） |
| 鉴权 | 纯 Cookie 会话，同源请求自动带上 |

响应开头是一大段 `<style>`，真正的数据在 `doc.body` 里。所以必须用 `DOMParser` 解析，不能用正则抠数字。

## 2. HTML 结构（实测）

```html
<ul class="class-score">
  <!-- 分组标题行 -->
  <li class="title-background">
    <span class="title-class-score">网上学习(共100分)</span>
    <span class="score-right">得分</span>
  </li>

  <!-- 分组容器：这个 div 直接嵌在 ul 里，HTML 不合法但浏览器保留了 -->
  <div class="usual-score-container">
    <li id="loginSummaryTbl" class="title-white pointer">
      <img src="/resources/default/images/arrow-right.png">
      <span class="title-class-score">登录得分(15分)</span>
      <span class="study-login">6</span>
      <table id="loginDetailTbl" style="display:none;">…</table>
    </li>
    <li id="signSummaryTbl"    class="title-white pointer">…</li>
    <li id="studySummaryTbl"   class="title-white pointer">…</li>
    <li id="materialSummaryTbl" class="title-white pointer">…</li>
    <li id="ebookSummaryTbl"   class="title-white pointer">…</li>
    <li id="quizSummaryTbl"    class="title-white pointer">…</li>
    <li id="forumSummaryTbl"   class="title-white pointer">…</li>
    <li id="scheduleSummaryTbl" class="title-white pointer">…</li>
  </div>

  <!-- 第二个分组标题 + 一个没有 id 的明细行 -->
  <li class="title-background">
    <span class="title-class-score">教学点学习 ( 0分 )</span>
    <span class="score-right">得分</span>
  </li>
  <li class="title-white">
    <span class="title-class-score">纸质作业及参加活动</span>
    <span class="study-login">0</span>
  </li>
</ul>

<div class="caption">
  <div class="caption-title">实时总成绩 <span class="score">总分：2分 </span> …</div>
  <p>平时成绩：6分</p>
</div>
```

### 结构要点

1. **分组不是嵌套 `<ul>`**，是平铺的 `<li>` 序列，中间夹一个非法位置的 `<div class="usual-score-container">`。所以解析要按**文档顺序扫描**，遇到 `title-background` 就换组，不能靠父子选择器。
2. **`#xxxSummaryTbl` 现在是 `<li>` 的 id**，不是 `<table>` 的 id。旧文档写的「`#loginSummaryTbl .study-login`」选择器本身还能用（因为查询按后代算），但语义已经变了。
3. **数值在两个 span 里**：`.title-class-score` 是「名称(满分)」，`.study-login` 是「已得分」。明细 `<table>` 默认 `display:none`，里面只有时间/设备这类行，当前这几种模块都是空的。

## 3. 解析规则

```js
doc.querySelectorAll('ul.class-score li').forEach(li => {
  if (li.class.includes('title-background')) → 开新分组
  else if (li.querySelector('.study-login')) → 记一条明细
});
```

### 名称与满分拆分

```js
/^(.+?)\s*[(（]\s*(?:共\s*)?(\d+(?:\.\d+)?)\s*分?\s*[)）]\s*$/
```

覆盖的三种形态：

| 原文 | name | full |
| --- | --- | --- |
| `登录得分(15分)` | 登录得分 | 15 |
| `教学点学习 ( 0分 )` | 教学点学习 | 0 |
| `网络资料学习 (25分)` | 网络资料学习 | 25 |
| `纸质作业及参加活动` | 纸质作业及参加活动 | `null` |

注意两个括号之间有空格、全角半角混用，正则里都做了兼容。

### 分组标题

`网上学习(共100分)` → `{ name:'网上学习', full:100 }`。

实测 `教学点学习 ( 0分 )` 的满分是 0，所以那组的进度条不显示（除零保护）。

## 4. 总分与平时分

| 数据 | 选择器 | 原文 | 取值 |
| --- | --- | --- | --- |
| 总分 | `.caption .caption-title .score` | `总分：2分` | `2` |
| 平时分 | `.caption p`（含「平时成绩」） | `平时成绩：6分` | `6` |
| 期末分 | `.caption p`（含「期末成绩」） | 本课程没有这一行 | `null` |

## 5. 输出结构

```jsonc
{
  "ok": true,
  "total": 2,                  // 总评分数
  "usual": 6,                  // 平时成绩 ← 总览只关心这一个
  "final": null,               // 期末（没考试时是 null / 0）
  "groups": [
    { "name":"网上学习", "full":100, "items":[ … 8 条 … ] },
    { "name":"教学点学习", "full":0, "items":[ … 1 条 … ] }
  ],
  "items": [
    { "id":"loginSummaryTbl", "key":"login", "name":"登录得分",
      "full":15, "score":6, "ratio":40.0 },
    …
    { "id":null, "key":null, "name":"纸质作业及参加活动",
      "full":null, "score":0, "ratio":null }
  ]
}
```

`key` 由 `id` 去掉 `SummaryTbl` 后缀得到：`login` / `sign` / `study` / `material` / `ebook` / `quiz` / `forum` / `schedule`。没有 id 的那条 `key` 为 `null`。

| 字段 | 谁在用 |
| --- | --- |
| `usual` | 成绩总览、面板大字 |
| `total` | 课程面板「总分」 |
| `items[].key/full/score` | `QSC.planner` 判缺口、`QSC.list.detail()` 画分段条 |
| `items[].ratio` | 面板明细里的百分比 |
| `groups` | 面板「网上学习 / 教学点学习」分组 |

v0.16 删掉了 `totalText` / `usualText` / `finalText` / `detailTableId` / `sumItems` 五个字段：
解析层一直算着、但没有任何地方读。要原始文案就直接看 `items[].name`，要校验就自己把 `score` 加起来。

## 6. 一致性校验（手工）

把 `items` 里各 `score` 相加，应当等于 `usual`。实测：

| 时间点 | 登录得分 | 明细之和 | usual | 总分 |
| --- | --- | --- | --- | --- |
| 首次读取 | 6 | 6 | 6 | 2 |
| 若干次页面刷新后 | 9 | 9 | 9 | 4 |
| 再刷新 | 10 | 10 | 10 | 4 |

两条结论：

1. **校验成立**——解析没有漏项也没有重复计。
2. **每次进课程页都会加登录分**（规则是「1.0 分/次，共 15 分」），所以反复刷新页面会让总分一直涨。这不是脚本的副作用，是页面自己记的。

总分换算也吻合：`平时 6 × 40% + 期末 0 × 60% = 2.4 → 2`（页面向下取整/四舍五入到整数显示）。

## 7. 错误分支

| 情况 | 返回 |
| --- | --- |
| `ul.class-score` 不存在且文本含「暂不开放 / 未激活」 | `{ ok:false, reason:'score-locked' }` |
| `ul.class-score` 不存在且没有任何结构 | `{ ok:false, reason:'empty-score' }` |
| HTTP 401 / 403 | `{ ok:false, reason:'unauthorized' }` |
| 网络异常 | `{ ok:false, reason:'request-failed', message }` |
| 缺 `courseId` | `{ ok:false, reason:'missing-courseId' }`（不请求） |

上层 `QSC.app.readScore()` 会重试 3 次、每次间隔 700ms。之所以重试，是因为课程页刚加载完时 `teachplanCourseId` 可能还没渲染出来，第一次拼出的 URL 缺参数——这不是接口不稳定，是抢跑。

## 8. 为什么不用「打开成绩 tab 再读 DOM」

理论上可以点一下「成绩」tab 让页面自己渲染，但：

- tab 是 JS 注入，得等它渲染完，还要处理「已经打开过」的状态；
- 面板要展示 9 个分项，页面上是折叠的，还得逐个展开；
- 直接请求接口只花一次 RTT，还能拿到明细表里看不见的行。

接口返回的就是页面用的那份 HTML，解析成本一样，但时序可控。选接口。
