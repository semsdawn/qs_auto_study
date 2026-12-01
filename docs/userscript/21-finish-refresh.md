# 21 · 收工后把分数刷成真的（v0.13.4）

> 现象：课程跑完了，牌子写着「已完成 · 得分 100/100」，面板却还是「总分 32 / 平时 79 / 网络资料 4/25」。

## 一、现场

`中学英语教学设计(专升本)`（courseId 3338）跑完那一下的真机截图：

| 位置 | 显示 |
| --- | --- |
| HUD | 已完成 · 全部满分 · 课件 35/35 · 资料 25/25 · 作业 25/25 · **得分 100/100** |
| 面板 | 总分 **32** · 平时 **79** · 课件 35/35 · **网络资料 4/25** · 作业 25/25 |
| 平台成绩页（直接请求） | 平时 **100** · 总分 **40** · 资料 25/25 |

同一个页面上一半说 100、一半说 79。

## 二、根因

面板是在**页面打开那一瞬间**渲染的：

```js
// main.js
QSC.panel.render(course, score, plan);   // 只在这里渲染
```

而这次开页是早上 08:00 —— 当时资料刚 4/25。之后几小时脚本自己在页内切换、记账、涨分，**面板没有再重渲染过一次**。HUD 是每次读分都 `hud.sync()` 的，所以它是对的。

也就是说：不是分算错了，是面板显示的是几小时前的快照。

## 三、改法

`finish()` 收工后再读一次分，把牌子、面板一起刷成真实成绩：

```js
        QSC.hud.done(reason);
        QSC.hud.notice('done', '全部完成', reason, { key: 'finish' });
        // 面板是开页那一瞬间渲染的，跑了几小时之后它还停在半路的分数
        Promise.resolve()
            .then(() => QSC.driver.refreshAfterFinish(st))
            .catch((e) => console.warn('[chalk] 收工后刷新成绩失败', e));
```

```js
    async refreshAfterFinish(st) {
        const score = await QSC.score.load({ ids: st.ids, school: st.school, ok: true });
        if (!score || !score.ok) return null;
        QSC.driver.score = score;
        if (QSC.app) QSC.app.score = score;
        QSC.hud.sync(st, score);
        if (QSC.app && QSC.app.course && QSC.panel && QSC.panel.render) {
            let plan = null;
            try { plan = QSC.planner.build(QSC.app.course, score); QSC.app.plan = plan; } catch (e) {}
            QSC.panel.render(QSC.app.course, score, plan);
        }
        return score;
    },
```

几个刻意的选择：

| 选择 | 原因 |
| --- | --- |
| `finish()` 里用 `Promise.resolve().then(...)` 而不是 `await` | `finish()` 是同步函数，多个分支（读分、心跳、翻页）都会调它，改成 async 会把一整串调用点都变成异步；这里只需要「顺手刷一下」 |
| 读分失败就静默返回 | 收工本身已经完成了，刷新只是显示层的事，不能因为一次 HTTP 失败去改状态 |
| 不碰 `st.active` / `st.phase` | 刷新分数不等于重新开工；fixture 里专门断言了刷新后仍是 `done / active:false` |
| 榜上 `plan` 重新生成 | 面板的成绩段和「开始学习」按钮状态都依赖 plan，光换 score 会前后矛盾 |

## 四、实测

装 v0.13.4，重载页面：

```
phase = done · active = false · note = 全部满分（课件 35/35 · 资料 25/25 · 作业 25/25）
面板  = 总分 40 · 平时 100 · 登录 15/15 · 课件 35/35 · 网络资料 25/25 · 课程作业 25/25
```

![收工后的面板](../../assets/screenshots/88-course-3338-done.png)

单测 **116/116**（新增 3 条：收工后会再读一次分、`driver.score` 换成真实成绩、刷新后状态仍是 done）。

## 五、顺带记一笔

这一轮还发现：`page.evaluate` 里读 `shadowRoot.textContent` 会把 `<style>` 的 CSS 文本一起读出来（面板/牌子的样式都写在 shadow root 的 style 里）。想读文字要用 `querySelector('.wrap').innerText` 之类，别直接 `textContent`。
