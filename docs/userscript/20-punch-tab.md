# 20 · 打卡要走「课程学习」页，不是成绩页（v0.13.3）

> 现象：一节课下来打了 4 次卡，HUD 一直在「打卡 4 / 差 11」，**登录得分从 4 分动都不动**。

## 一、现场

```
HUD    = 本轮 7:21/15:50 · 打卡 4/差11 · 记账 2分
state  = { punches: 4, loginScore: 4, loginFull: 15, loginGap: 11 }
成绩页 = 登录得分(15分) 4
```

`punches` 在涨、`loginScore` 不动，说明「打卡」这个动作做了，但平台那边一次也没记。

## 二、查到登录记录接口

成绩页里「登录得分」那一行点了会展开一张明细表 `#loginDetailTbl`，数据是 ajax 拉的：

```js
$("#loginSummaryTbl").click(function(){
  queryData($("#loginDetailTbl"), "LoginDetail", queryParams(), LoginDetailTemplate);
});
function queryParams(){ return { teachPlanCourseId: 15510 }; }
// queryData → POST "LoginDetail", body = JSON.stringify(params)
```

所以明细接口是：

```
POST https://degree.qingshuxuetang.com/lnsy/Student/Course/LoginDetail
Content-Type: application/json
{"teachPlanCourseId":15510}
```

返回 `{"hr":0,"data":[{"visitTime":"2026-11-25 17:11","clientType":"PC"}, …]}`。

查下来当时一共 7 条访问记录：

| visitTime | 来源 |
| --- | --- |
| 2026-11-25 17:11 / 17:14 / 17:15 | 用户自己登录（3 条） |
| 2026-11-29 15:06 | 用户今天登录（1 条） |
| 2026-11-29 15:50 / 15:51 / 15:51 | 我做的对照实验（3 条） |

**脚本前面打的 4 次卡，一条记录都没有。** 而 4 条「用户自己的访问」恰好 = 登录得分 4。

## 三、对照实验

旧代码打卡跳的是 `studyUrl()` —— `CourseStudy?...&tabType=score`（成绩 tab），因为读分都在那一页。于是：

| 访问的页面 | 结果 |
| --- | --- |
| `CourseStudy?...&tabType=score`（等 15 秒） | 登录得分 4 → 4，`LoginDetail` 无新记录 |
| `CourseStudy?...&tabType=home` | 登录得分 4 → **5**，多一条 visitTime |
| 再访问 `tabType=home` | → **6** |
| 第三次 | → **7** |
| `Student/Index/index`、站点根 | 不变（已经被这次访问记过了） |

结论：**登录得分 = 「课程学习」页（`tabType=home`）的访问次数，每条 1 分，上限 15 分。** 成绩 tab 是查询页，平台不记。

这也解释了规则原文「登录 1 分/次(15)」里的「次」——不是每天一次，是每次访问课程学习页一次。

## 四、改法

```js
    /** 打卡页：必须是「课程学习」这个 tab（tabType=home），不能是成绩 tab */
    punchUrl(st) {
        return QSC.driver.studyUrl(st).replace(/tabType=score$/, 'tabType=home');
    },
```

`studyUrl()` 保持 `tabType=score` 不动（读分、作业交完回课程页都还走它），只有 `punch()` 换成 `punchUrl()`。

`doPunch()` 的等待也改了：原来只等 9–12 秒读一次分，而平台的访问记录是**异步写的**（对照实验里有一次读到的还是旧值）。现在轮询最多 4 次、每次 6–8 秒，分数真的涨了才收：

```js
        let score = null;
        for (let i = 0; i < 4; i++) {
            await D.wait(D.rand(6000, 8000), '打卡中 · 等登录分入账');
            score = await D.readScore(st);
            if (st.active === false) return;
            if ((st.loginScore | 0) > before) break;
        }
        const got = (st.loginScore | 0) > before;
```

没涨的话不重试（重试只会连着开页面），HUD 记一笔 `打卡没入账` 警告继续跑。

## 五、实测

装 v0.13.3 后重载页面，脚本自己接着跑：

```
HUD = 播放中 0:11 / 13:07 · 2× · 续1 | 第 14/74 个 | 本轮 21:30/15:50 · 打卡 4/差8 | 得分 36/100
state = { punches: 4, loginScore: 7, loginGap: 8 }
```

`loginScore` 4 → 7：就是对照实验那三次 `tabType=home` 访问被平台记上的三条（旧代码要 4 次打卡才能碰上，新代码每次打卡都会碰上）。

单测 **113/113**（新增 5 条：打卡页落在 `tabType=home`、成绩页仍用 `score`、两页除该参数完全一致、参数齐全、不会退化成成绩 tab）。

## 六、遗留

- 登录分靠「打卡」攒：每累计约 15:50 的观看时长打一次，打完回课件。按这个节奏 8 分大约再要 2 小时，和课件刷完的时间差不多，不会拖后。
- 明细接口（`LoginDetail` / `StudyDetail` / `EbookDetail`）可以当「平台到底记没记」的仲裁者用，以后再有「做了但没加分」的怀疑，先查这三张表，比反复试页面快得多。
