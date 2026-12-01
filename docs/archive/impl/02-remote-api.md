# 02 · 远端接口清单

> ⚠️ **历史文档（不随代码更新）**：本文描述的是旧版单文件脚本 `before_super_study_user.js`（行号引用都指向它），
> 与 `src/` 下的现行实现无关，只作为演进历史保留。
> 现行脚本（青书学习面板 · Chalk）的文档在 [userscript](../../userscript/README.md)。
> 旧脚本本体 `before_super_study_user.js` 已在 v0.16.0 从仓库删除，文中的 `文件名:行号` 只作定位记号，不再可跳转。


> 所有请求共用：`credentials: 'include'`（Cookie 会话）、`x-requested-with: XMLHttpRequest`
> 全部域名：`https://degree.qingshuxuetang.com/lnsy`（学校代码 `lnsy` 硬编码）
> 返回索引：[docs/README.md](../../README.md)

---

## 接口总表

| # | 接口 | 方法 | 响应 | 代码位置 | 用途 |
| --- | --- | --- | --- | --- | --- |
| 1 | `/Student/Course/CourseData` | **POST** | JSON | `999-1007` | 全部课程列表 |
| 2 | `/Student/Course/CourseScore` | GET | **HTML** | `586-594` | 单课成绩页（DOM 解析） |
| 3 | `/Student/Course/CourseStudy`（tabType=courseware） | GET | **HTML** | `709` | 只为抓课件树签名参数 |
| 4 | `/Svc/GetCoursewareTree` | GET | JSON | `720-728` | 课件树 |
| 5 | `/Student/Course/CourseEbooks` | GET | JSON | `834-842` | 网络资料列表 |

> 另有 3 个**只用于导航**（不 fetch）的页面 URL：`CourseStudy?tabType=score`、`CourseShow?nodeId=`、`CourseStudy?tabType=courseware`。

---

## 1. `CourseData` — 全部课程

### 请求

```http
POST /lnsy/Student/Course/CourseData?_t=1750000000000 HTTP/1.1
Host: degree.qingshuxuetang.com
accept: */*
x-requested-with: XMLHttpRequest
Cookie: AccessToken=...; ...

（无 body）
```

| 项 | 值 | 备注 |
| --- | --- | --- |
| 方法 | POST | **无 body**，纯会话驱动 |
| 参数 | 仅 `_t`（时间戳） | 缓存击穿 |
| 编码 | 无 | — |

### 响应

```json
{
  "hr": 0,
  "message": "",
  "data": [
    {
      "courseId": 1001,
      "teachingPlanCourseId": 2001,
      "teachPlanId": 3001,
      "periodId": 4001,
      "courseName": "高等数学",
      "learnStatusName": "在修",
      "finalScore": 86,
      "archivedFinalScore": null,
      "score": null,
      "usualScore": 90,
      "term": "2024-2025-1"
    }
  ]
}
```

| 字段 | 类型 | 用途 | 缺失时表现 |
| --- | --- | --- | --- |
| `hr` | number | **0 = 成功**（全脚本统一约定） | 非 0 → 抛 `message` 或「请求失败」 |
| `data` | array | 课程列表 | `\|\| []` → 空列表 |
| `courseId` | number | 身份（+ `teachingPlanCourseId`） | 卡片无法回查，被跳过 |
| `teachingPlanCourseId` | number | 身份（第二半） | 同上 |
| `teachPlanId` | number | 拼 URL | `undefined` 入 URL |
| `periodId` | number | 拼 URL | 同上 |
| `courseName` | string | 展示 | 「未命名课程」 |
| `learnStatusName` | string | 分组 | 归入「未修」 |
| `finalScore` | number | 总评展示 | 回退 `archivedFinalScore` → `score` |
| `archivedFinalScore` | number | 归档总评 | 回退 `score` |
| `score` | number | 兜底总评 | 「暂无」 |
| `usualScore` | number | 平时分展示 | 「暂无」 |
| `term` | string | 学期展示 | 「学期未知」 |

### 错误处理（代码现状）

```js
.then((response) => response.json())
.then((payload) => {
    if (!payload || payload.hr !== 0) {
        throw new Error(payload && payload.message ? payload.message : '请求失败');
    }
```

- 未检查 `response.ok`：401/500 的 JSON 也会被解析，然后 `hr !== 0` 兜住（大概率）。
- 若返回 HTML（登录页），`response.json()` 抛 `SyntaxError` → 落到 catch → 「课程信息加载失败」。

---

## 2. `CourseScore` — 单课成绩（HTML）

### 请求

```http
GET /lnsy/Student/Course/CourseScore?courseId=1001&teachplanCourseId=2001&_=1750000000000&_t=1750000000000 HTTP/1.1
accept: */*
x-requested-with: XMLHttpRequest
Cookie: AccessToken=...
```

| 参数 | 说明 |
| --- | --- |
| `courseId` | 课程 ID |
| `teachplanCourseId` | 教学计划课程 ID（注意是**小写 p**：`teachplanCourseId`） |
| `_` / `_t` | 两个相同的时间戳，重复的缓存击穿参数 |

### 响应：HTML 片段（关键 DOM）

```html
<div class="caption-title">
    <span class="score">82.5</span>
</div>

<div class="caption">
    <p>平时成绩：88</p>
    <p>期末成绩：79</p>
</div>

<!-- 路径 A：Summary 表格项 -->
<table id="loginSummaryTbl">
    <tr>
        <td class="title-class-score">10</td>
        <td class="study-login">10</td>
    </tr>
</table>
<table id="studySummaryTbl"> ... </table>
<table id="ebookSummaryTbl"> ... </table>
<table id="quizSummaryTbl">  ... </table>

<!-- 路径 B：明细表（兜底） -->
<div class="countUsualScore">
    <table>
        <tr><td>登录得分</td><td><span class="study-login">10</span></td><td><span class="study-login">10</span></td></tr>
        <tr><td>课件学习</td><td><span class="study-login">30</span></td><td><span class="study-login">40</span></td></tr>
        <tr><td>网络资料学习</td><td><span class="study-login">10</span></td><td><span class="study-login">10</span></td></tr>
        <tr><td>课程作业</td><td><span class="study-login">8</span></td><td><span class="study-login">10</span></td></tr>
    </table>
</div>
```

### 选择器契约表

| 数据 | 选择器 | 取值 | 备注 |
| --- | --- | --- | --- |
| 总分 | `.caption-title .score` | `extractNumber(textContent)` | |
| 平时成绩 | `.caption p` 中 `includes('平时成绩')` | 同上 | |
| 期末成绩 | `.caption p` 中 `includes('期末成绩')` | 同上 | |
| 登录得分当前 | `#loginSummaryTbl .study-login` | 同上 | |
| 登录得分满分 | `#loginSummaryTbl .title-class-score` | 同上 | |
| 课件学习 | `#studySummaryTbl` 同上两选择器 | | |
| 网络资料 | `#ebookSummaryTbl` 同上 | | |
| 课程作业 | `#quizSummaryTbl` 同上 | | |
| 兜底：按行标签 | `.countUsualScore table tr` → `td` 文本含标签 → 该行 `.study-login` | 第一个=当前，最后一个=满分 | 4 个标签见下 |

兜底标签：`登录得分`、`课件学习`、`网络资料学习`、`课程作业`。

### 错误处理

| 状态 | 代码行为 |
| --- | --- |
| 200 | `parseScoreHtml` |
| **429** | 重试（1.2s、2.4s），仍 429 → `text()` 解析空 |
| 其他 4xx/5xx | **当成功处理** → `text()` → 解析空 → 上层判"暂无数据"重试 |
| 网络异常 | `.catch` → `{error}` |
| 参数缺失 | **不请求** → `{error:'参数缺失'}` |

---

## 3. `CourseStudy?tabType=courseware` — 只为抓签名

### 请求

```http
GET /lnsy/Student/Course/CourseStudy?courseId=1001&teachPlanId=3001&periodId=4001&tabType=courseware HTTP/1.1
Cookie: AccessToken=...

（无 accept / x-requested-with，裸 fetch）
```

注意：这个请求**没有加自定义头**，与其它 4 个不同。说明作者可能从"浏览器地址栏直接访问"的行为复制的。

### 响应：整页 HTML（从中正则提取）

目标是页面里的一段 JS/HTML：

```html
... GetCoursewareTree?id=98765&timestamp=1750000000&sign=abc123def ...
```

正则：

```js
/GetCoursewareTree\?id=([^&"']+)&timestamp=(\d+)&sign=([^&"']+)/
```

| 组 | 含义 | 例 |
| --- | --- | --- |
| 1 | 树 ID | `98765` |
| 2 | 时间戳 | `1750000000` |
| 3 | 签名 | `abc123def` |

⚠ 抓不到 → `throw new Error('未获取到课件参数')`（文案会误导：真因常是会话过期返回登录页）。

---

## 4. `GetCoursewareTree` — 课件树

### 请求

```http
GET /lnsy/Svc/GetCoursewareTree?id=98765&timestamp=1750000000&sign=abc123def&_=1750000000&_t=1750000000 HTTP/1.1
accept: */*
x-requested-with: XMLHttpRequest
Cookie: AccessToken=...
```

| 参数 | 来源 |
| --- | --- |
| `id` / `timestamp` / `sign` | 从接口 3 的 HTML 正则提取 |
| `_` / `_t` | 复用 `timestamp`（不是 `Date.now()`）——注意区别 |

### 响应

```json
{
  "hr": 0,
  "message": "",
  "data": {
    "nodes": [
      {
        "id": 1,
        "name": "第一章 绪论",
        "nodes": [
          { "id": 11, "name": "1.1 导论", "type": "video" },
          { "id": 12, "name": "1.2 阅读材料", "type": "doc" }
        ]
      },
      { "id": 21, "name": "第二章", "nodes": [ { "id": 22, "name": "2.1", "type": "video" } ] }
    ]
  }
}
```

| 字段 | 用途 |
| --- | --- |
| `hr` | 0 = 成功 |
| `data.nodes` | 顶层节点（可嵌套） |
| `node.id` | 叶子的 `CourseShow?nodeId=` |
| `node.name` | toast 展示 |
| `node.type` | **被收集但从未使用**（video/doc 不区分） |
| `node.nodes` | 有子节点 = 容器，不收集 |

---

## 5. `CourseEbooks` — 网络资料

### 请求

```http
GET /lnsy/Student/Course/CourseEbooks?order=asc&offset=0&limit=10&courseId=1001&_=1750000000000&_t=1750000000000 HTTP/1.1
accept: application/json, text/javascript, */*; q=0.01
x-requested-with: XMLHttpRequest
Cookie: AccessToken=...
```

| 参数 | 值 | 说明 |
| --- | --- | --- |
| `order` | `asc` | 正序 |
| `offset` | `0` | **不分页**，固定 0 |
| `limit` | `10` | **固定 10**，多于 10 条的资料看不到 |
| `courseId` | 课程 ID | 唯一业务参数 |
| `_` / `_t` | `Date.now()` ×2 | 缓存击穿 |

### 响应（双层嵌套！）

```json
{
  "hr": 0,
  "message": "",
  "data": {
    "data": {
      "rows": [
        {
          "extraSources": [
            { "url": "https://example.com/book/123.pdf", "type": "pdf" }
          ]
        }
      ],
      "total": 1
    }
  }
}
```

访问路径：`payload.data.data.rows`

| 层 | 含义 |
| --- | --- |
| `payload.data` | 业务壳 |
| `payload.data.data` | **分页壳**（含 `rows` / `total`） |
| `rows[].extraSources[].url` | 实际资料地址 |

⚠ `limit=10` 硬编码 + `pickEbookUrl` 只取第一条：若前 10 条都学完了，第 11 条永远发现不了。

---

## 6. 导航 URL（不 fetch，仅 `location.href`）

| URL | 构造器 | 参数顺序 |
| --- | --- | --- |
| `CourseStudy?courseId=&teachPlanId=&periodId=&tabType=score` | `buildScoreUrl` | courseId → teachPlanId → periodId → tabType |
| `CourseShow?teachPlanId=&periodId=&courseId=&nodeId=` | `buildCourseShowUrl` | teachPlanId → periodId → courseId → nodeId |
| `CourseStudy?courseId=&teachPlanId=&periodId=&tabType=score`（内联） | `startLearning` @653 | 同 `buildScoreUrl`，但**代码重复** |

⚠ 三处 URL 拼装、两套参数顺序，无统一构造。

---

## 7. 请求头一致性审计

| 接口 | `accept` | `x-requested-with` | `credentials` |
| --- | --- | --- | --- |
| `CourseData` | `*/*` | ✓ | ✓ |
| `CourseScore` | `*/*` | ✓ | ✓ |
| 课件页 HTML | **✗** | **✗** | ✓ |
| `GetCoursewareTree` | `*/*` | ✓ | ✓ |
| `CourseEbooks` | `application/json, text/javascript, */*; q=0.01` | ✓ | ✓ |

只有课件页请求漏了两个头。可能是故意的（想模拟浏览器直接访问），也可能是遗漏。若为后者，说明后端对 HTML 页面不做 `x-requested-with` 校验。

---

## 8. 会话与认证

| 项 | 值 |
| --- | --- |
| 认证方式 | Cookie `AccessToken`（脚本只读它判断登录，不发送） |
| 发送方式 | `credentials: 'include'` |
| Token 刷新 | 无（依赖站点自身刷新 Cookie） |
| 跨域 | 全部同域（`degree.qingshuxuetang.com`），无 CORS 问题 |
| 401 处理 | **无**。会话过期表现为"返回 HTML/空数据"，被当作业务失败 |

⚠ **没有一处检查 401**。这是"会话过期"与"数据为空"无法区分的技术根源，也是 `isFull` 误判满分的上游原因。

---

## 9. 接口调用矩阵（哪个功能打哪些接口）

| 功能 | CourseData | CourseScore | 课件页 | Tree | Ebooks |
| --- | --- | --- | --- | --- | --- |
| 打开面板 | ✓ | | | | |
| 有当前课自动开跑 | ✓ | ✓ | | | |
| 点「获取详细成绩」 | | ✓ × N | | | |
| 课件学习 | ✓ | ✓ | ✓ | ✓ | |
| 资料学习 | ✓ | ✓ | | | ✓ |
| 取消当前学习 | ✓ | | | | |

一次完整的"资料学习"流程（含跨页）实际请求数：

```
页1: CourseData + CourseScore
页2: CourseData + CourseScore + CourseEbooks
页3（跳回）: CourseData + CourseScore
= 7 个请求
```

一次完整的"课件学习"（5 个课件）：

```
每节: CourseData + CourseScore + 课件页HTML + Tree = 4 个请求
5 节 = 20 个请求
```

这就是限流的来源。

---

## 10. 接口层的改进清单

| 优先级 | 改动 |
| --- | --- |
| P0 | 加 `response.ok` 检查；401 单独识别并提示"请重新登录" |
| P0 | 抽出 `apiFetch` 统一头/重试/错误分类 |
| P1 | `CourseEbooks` 的 `limit` 提到 50，或实现翻页 |
| P1 | `GetCoursewareTree` 的 `id/timestamp/sign` 提取改为容错（多正则/正则宽松化） |
| P1 | 课件页请求补 `x-requested-with`（试探是否影响返回内容体积） |
| P2 | 域名与 `/lnsy/` 提为常量，支持多学校 |
| P2 | 统一 URL 构造器（消除 `startLearning` 里的内联版本） |
| P3 | `_` / `_t` 去重（现在每处都传两个相同的时间戳） |
