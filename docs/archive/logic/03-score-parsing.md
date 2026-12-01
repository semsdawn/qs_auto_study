# 03 · 成绩解析与加权计算

> ⚠️ **历史文档（不随代码更新）**：本文描述的是旧版单文件脚本 `before_super_study_user.js`（行号引用都指向它），
> 与 `src/` 下的现行实现无关，只作为演进历史保留。
> 现行脚本（青书学习面板 · Chalk）的文档在 [userscript](../../userscript/README.md)。
> 旧脚本本体 `before_super_study_user.js` 已在 v0.16.0 从仓库删除，文中的 `文件名:行号` 只作定位记号，不再可跳转。


> 源码区间：`before_super_study_user.js:475-558`（`parseScoreHtml` + 权重常量）
> 请求侧：`573-607`（`fetchCourseDetail`）
> 渲染侧：[04-score-detail-render.md](../ui/04-score-detail-render.md)
> 返回索引：[docs/README.md](../../README.md)

---

## 1. 为什么这里要解析 HTML 而不是 JSON

成绩接口 `CourseScore` 返回的是**整页 HTML**（`response.text()` 而非 `.json()`），脚本用 `DOMParser` 在内存里解析。

```js
const response = await fetch(url, ...);
const htmlText = await response.text();
const doc = new DOMParser().parseFromString(htmlText, 'text/html');
```

这是**没有 API 时的常规手段**，也是全脚本最脆弱的一环：HTML 结构一变，解析全崩，且**不会抛错——只会返回一堆空字符串**，最终表现为"暂无数据"。

`DOMParser` 的内存文档不执行脚本、不加载图片，非常轻，是正确选择（而不是 `document.write` 或把 HTML 塞进隐藏 iframe）。

---

## 2. 权重模型

```js
const USUAL_WEIGHT = 0.4;
const FINAL_WEIGHT = 0.6;
```

```js
function computeTotal(usualValue, finalValue) {
    const u = Number(usualValue);
    const f = Number(finalValue);
    if (!Number.isFinite(u) || !Number.isFinite(f)) return '';
    const total = u * USUAL_WEIGHT + f * FINAL_WEIGHT;
    return Number.isInteger(total) ? String(total) : total.toFixed(1);
}
```

| 输入 | 输出 | 说明 |
| --- | --- | --- |
| `("88", "79")` | `"82.4"` | `35.2 + 47.4 = 82.6`？→ 实际 `88*0.4=35.2`、`79*0.6=47.4`，和 82.6。**注意**：见下方浮点说明 |
| `("90", "80")` | `"84"` | 整数 → `String(84)`，不补 `.0` |
| `("", "")` | `""` | `Number("")` = `0`，是有限数！ |

⚠ **两个实现缺陷**：

1. **`Number("")` 等于 `0`，不是 `NaN`**。所以当 `usual` 或 `final` 解析为空字符串时，`computeTotal` 会算出 `0*0.4 + 79*0.6 = 47.4`，返回 `"47.4"`——**显示一个看似正常但完全错误的分数**。这是最危险的一类 bug：不报错、有数值、看起来合理。
   正确写法应在转换前判空：`if (usualValue === '' || finalValue === '') return '';`

2. **`Number("88分")` = `NaN`**：`extractNumber` 已提取纯数字，所以上游不会传入带单位的串。但如果上游变更（比如直接传 `textContent`），这里会静默返回 `''`。

3. **浮点误差**：`88*0.4` 在 JS 里是 `35.199999999999996`。`toFixed(1)` 会修正到 `35.2`，但整体相加后 `toFixed(1)` 也可能略微偏差（如 `82.649999` → `"82.6"`）。`toFixed(1)` 是合理的展示精度，可接受。

### 硬编码的 40/60

权重是**全局常量**，UILabel 也硬编码为「总分(40/60)」。青书学堂不同学校/课程的平时:期末比例可能不同（常见 30:70、40:60、50:50），脚本无法感知。

改进：从页面 HTML 里抓权重（若有），或做成配置项；UI 文案用常量拼接。

---

## 3. 解析路径全景

```
CourseScore HTML
│
├─【路径 A】总分
│   .caption-title .score  ──textContent──▶ extractNumber ──▶ score.total
│
├─【路径 B】平时/期末
│   .caption p  中 textContent 含「平时成绩」 ──▶ extractNumber ──▶ score.usual
│   .caption p  中 textContent 含「期末成绩」 ──▶ extractNumber ──▶ score.final
│
└─【路径 C】四项明细（双来源兜底）
    ├─ 来源 1：Summary 表格项（优先）
    │   #loginSummaryTbl / #studySummaryTbl / #ebookSummaryTbl / #quizSummaryTbl
    │       .title-class-score  ──▶ total
    │       .study-login        ──▶ current
    │
    └─ 来源 2：countUsualScore 表格（兜底）
        .countUsualScore table tr
            找 td 文本含「登录得分」「课件学习」「网络资料学习」「课程作业」
            收集该行所有 .study-login 的数字
            → numbers[0] = current，numbers[last] = total
```

---

## 4. 三个提取原语

### 4.1 `extractNumber(text)` —— 取第一个数字

```js
function extractNumber(text) {
    const match = text.match(/([0-9]+(\.[0-9]+)?)/);
    return match ? match[1] : '';
}
```

| 输入 | 输出 |
| --- | --- |
| `"平时成绩：88.5分"` | `"88.5"` |
| `"总分 100"` | `"100"` |
| `"暂无"` | `""` |
| `"-5"` | `"5"`（负号被丢弃！） |
| `"1,234"` | `"1"`（千分位被截断） |

⚠ 负号与千分位都没处理。分数不会是负的，但「变化值 -3」这类文案会解析错。可接受。

### 4.2 `extractScoreItem(id)` —— 按表格 id 取一对数

```js
function extractScoreItem(id) {
    const item = doc.querySelector(`#${id}`);
    if (!item) return { current: '', total: '' };
    const titleText = item.querySelector('.title-class-score')?.textContent || '';
    const scoreText = item.querySelector('.study-login')?.textContent || '';
    return {
        current: extractNumber(scoreText),   // .study-login   → 当前分
        total:   extractNumber(titleText)    // .title-class-score → 满分
    };
}
```

| 项 | 选择器 | 语义 |
| --- | --- | --- |
| 登录得分 | `#loginSummaryTbl` | 登录次数相关分 |
| 课件学习 | `#studySummaryTbl` | 看课件视频得分 |
| 网络资料学习 | `#ebookSummaryTbl` | 看网络资料得分 |
| 课程作业 | `#quizSummaryTbl` | 作业得分 |

命名推断：`.study-login` 虽然叫 "login"，实际被复用作**"当前得分"的通用展示类**；`.title-class-score` 是**"该项满分"**。

⚠ 这里的字段语义**完全靠命名猜测**，没有注释、没有断言。若站点把 `.study-login` 换成 `.score-current`，四个 current 全部变 `''`。

### 4.3 `extractTableScore(label)` —— 按行标签扫表

```js
function extractTableScore(label) {
    const rows = doc.querySelectorAll('.countUsualScore table tr');
    for (const row of rows) {
        const cells = Array.from(row.querySelectorAll('td'));
        if (cells.length === 0) continue;
        const labelCell = cells.find(cell => cell.textContent.replace(/\s+/g, '').includes(label));
        if (!labelCell) continue;
        const spans = Array.from(row.querySelectorAll('.study-login'));
        const numbers = spans.map(s => extractNumber(s.textContent || '')).filter(v => v !== '');
        return {
            current: numbers[0] || '',
            total: numbers.length > 1 ? numbers[numbers.length - 1] : numbers[0] || ''
        };
    }
    return { current: '', total: '' };
}
```

| 细节 | 说明 |
| --- | --- |
| `replace(/\s+/g,'')` | 去掉单元格内所有空白再匹配，防止「登 录 得 分」这种排版导致匹配失败 |
| 返回第一个命中的行 | `for` 里 `return`，不继续扫 |
| `current = numbers[0]` | 假定行内第一个数字是"当前分" |
| `total = numbers[last]`（当 >1 个时） | 假定最后一个数字是"满分" |
| 只有 1 个数字时 | `total = current` → **该项视为已满分**（`isFull` 判 `current >= total` 成立） |

⚠ 最后这条最危险：**如果行内只有一个数字，脚本会认为该项满分，从而跳过该项的学习动作**。若站点某天把「当前分」和「满分」合并成一列（如 `"8/10"`），`extractNumber` 只取 `8`，`numbers.length===1` → `current=total=8` → 判定满分 → **本该补的学习被跳过**。

### 4.4 双来源合并策略

```js
detail: {
    login: loginScore.current || loginScore.total ? loginScore : loginTableScore,
    study: studyScore.current || studyScore.total ? studyScore : studyTableScore,
    ebook: ebookScore.current || ebookScore.total ? ebookScore : ebookTableScore,
    quiz:  quizScore.current  || quizScore.total  ? quizScore  : quizTableScore
}
```

逻辑：**Summary 项只要有任一值就用它，否则回退到表格扫描**。

⚠ 运算符优先级陷阱：`a || b ? x : y` 解析为 `(a || b) ? x : y`，符合本意（"a 或 b 有值就选 x"）。**这是对的，但极易误读**，加括号可读性更好。

---

## 5. 请求侧：`fetchCourseDetail`

```js
function fetchCourseDetail(course, attempt) {
    const courseId = course.courseId;
    const teachplanCourseId = course.teachingPlanCourseId;
    if (!courseId || !teachplanCourseId) {
        return Promise.resolve({ error: '参数缺失' });
    }
    const currentAttempt = attempt || 1;
    const params = new URLSearchParams({
        courseId: String(courseId),
        teachplanCourseId: String(teachplanCourseId),
        _: String(Date.now()),
        _t: String(Date.now())
    });
    const url = `https://degree.qingshuxuetang.com/lnsy/Student/Course/CourseScore?${params.toString()}`;
    return fetch(url, {
        method: 'GET',
        credentials: 'include',
        headers: { accept: '*/*', 'x-requested-with': 'XMLHttpRequest' }
    })
        .then((response) => {
            if (response.status === 429 && currentAttempt < 3) {
                const waitMs = 1200 * currentAttempt;
                return sleep(waitMs).then(() => fetchCourseDetail(course, currentAttempt + 1));
            }
            return response.text();
        })
        .then((htmlText) => {
            if (typeof htmlText !== 'string') return { error: '响应异常' };
            return parseScoreHtml(htmlText);
        })
        .catch((error) => ({ error: error.message }));
}
```

### 关键设计

| 项 | 值 | 说明 |
| --- | --- | --- |
| 方法 | GET | HTML 页面，天然可 GET |
| 参数 | `courseId`, `teachplanCourseId`, `_`, `_t` | 两个 `_` 是缓存击穿（重复了，无害） |
| 429 处理 | 重试 2 次，退避 `1200×attempt`（1.2s、2.4s） | **只处理 429**，其它状态码一律当成功 |
| 参数缺失 | 直接 `Promise.resolve({error})` | 不请求，短路 |
| 异常 | `.catch` → `{error}` | **永不 reject**，调用方只需判 `.error` |

⚠ **`response.ok` 未检查**：401/403/500 都会被 `response.text()` 吞下，然后交给 `parseScoreHtml` 解析一个错误页 → 四个字段全空 → 上层判"暂无数据"并重试 3 次。**一次会话过期会导致 3 次无用请求 + 15 秒等待**，且用户看到的只是"暂无数据"。

⚠ **递归重试没有深度保护**：`currentAttempt < 3` 是唯一的界。逻辑正确，但 `then` 里 `return fetchCourseDetail(...)` 的链会**把 inner promise 拍平**，所以外层 `.then((htmlText) => ...)` 收到的是最终成功那次的结果——这点写对了。

---

## 6. 返回值契约

```ts
type ScoreItem = { current: string; total: string };   // 数字字符串，可能 ''

type ParseResult = {
  total: string;          // extractNumber(.caption-title .score)
  usual: string;          // 含「平时成绩」的 p
  final: string;          // 含「期末成绩」的 p
  computedTotal: string;  // 0.4×usual + 0.6×final，不可算时 ''
  detail: {
    login: ScoreItem;
    study: ScoreItem;
    ebook: ScoreItem;
    quiz:  ScoreItem;
  };
};

type FetchResult = ParseResult | { error: string };
```

调用方判断顺序（`loadCourseDetail`）：
1. `!score || score.error` → 失败，重试
2. `!score.total && !score.usual && !score.final && !score.computedTotal` → 全空，重试
3. 否则渲染

注意第 2 步**只看四个顶层字段，不看 `detail`**。所以极端情况下：顶层全空但 `detail` 有值 → 被判"暂无数据"重试 → 3 次后放弃。逻辑上合理（没总分就是没意义），但值得知道。

---

## 7. 自测清单（改解析逻辑时逐条验证）

| # | 场景 | 期望 |
| --- | --- | --- |
| 1 | 正常成绩页 | 四个顶层字段有值，`detail` 四项有 `current/total` |
| 2 | 页面结构变更（`.caption` 消失） | `total/usual/final` 为 `''`，`computedTotal=''`，上层判"暂无数据" |
| 3 | 只有平时分、无期末分 | `usual` 有值、`final=''` → **`computedTotal` 会算出 `usual*0.4`（错！）** |
| 4 | Summary 表格缺失、只有 countUsualScore | 四项来自 `extractTableScore` |
| 5 | 行内只有一个数字 | 该 `current === total` → 被 `isFull` 判满分 |
| 6 | 会话过期返回登录页 HTML | 全空 → 重试 3 次 → "暂无数据" |
| 7 | 429 限流 | 1.2s 后重试 → 2.4s 后重试 → 仍 429 则 `text()` 解析空 → 走"暂无数据" |

第 3 条是**真实 bug**：`computeTotal` 用 `Number('')===0`，把"缺失的期末分"当作 0 分，算出偏低的总分并展示（虽然不会高亮，因为没有 `isScoreGood` 命中……实际上 `usual*0.4` 可能 < 60 不高亮，但会显示一个错误的数字）。

---

## 8. 与其他模块的耦合

```
parseScoreHtml
  ├─ 被 fetchCourseDetail 调用（唯一）
  ├─ 输出被 loadCourseDetail 渲染（两行布局）
  ├─ 输出被 currentCourseScore 缓存（供 startLearning 复用）
  └─ 输出的 detail.{4} 被 startLearning 的 isFull 判定消费  ← 最重要的下游
```

即：**解析的准确性直接决定学习行为是否被触发**。若 `extractTableScore` 因结构变化返回 `{current: X, total: X}`（单数字情况），学习会被**静默跳过**——用户以为脚本坏了。

这个耦合应该显式化：解析结果里带一个 `confidence` 或 `source` 字段（`'summary' | 'table' | 'missing'`），让决策层能对低置信度数据采取保守策略（如强制学习一次）。
