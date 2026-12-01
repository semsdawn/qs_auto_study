# 青书学习面板 · Chalk

给青书学堂（`*.qingshuxuetang.com`）学历平台加一层「看得见」的学习面板：
课程数据一屏读完、成绩总览按学期排好、学习过程有状态牌和倒计时。
装进 ScriptCat / Tampermonkey 即可，不依赖任何后端服务。

![成绩总览](assets/screenshots/97-overview-live.png)

## 装

**从 Greasy Fork 安装**：打开脚本页 → 点「安装此脚本」→ 脚本管理器确认。

**本地装载（开发用）**：

```sh
node scripts/build.mjs 0.16.0   # 或：npm run build -- 0.16.0
npm run serve                   # 127.0.0.1:8765
# 浏览器打开 http://127.0.0.1:8765/dist/qingshu-chalk.user.js
```

## 能做什么

| 场景 | 能力 |
| --- | --- |
| 课程列表页 | 一个按钮读完**所有学期、所有课程**的平时分：当前学期置顶、未满分顺位、每门一条按计分项分色的进度条；标题可收起（顺位 3 → 6）；每门课带「开始学习」 |
| 课程详情页 | 课程信息 + 全部业务 ID + 成绩明细；面板三态（展开 / 收起 / 关闭） |
| 课件学习 | 自动播放、锁暂停、跳过已看 ≥95% 的节点、满分即停；卡住自愈 |
| 网络资料 | 按段推进到目标时长，中途切标签页也不丢记账 |
| 课程作业 | 读取答案、逐题作答、按节奏交卷 |
| 全流程 | 左下角状态牌：三段课程表 + 当前动作 + 还要多久 + 跨页通知 |
| 被平台静默时 | 直接显示倒计时，静默期间**一个请求都不发** |

## 边界（重要）

- **只读为主，写操作走平台自己的入口**：不伪造上传、不拼造请求，作业提交用页面自己的表单。
- **请求有硬上限**：10 分钟内对同源列表页/课程页的抓取最多 5 次（`QSC.list.budgetLeft()`）。
  这条不是装饰——实测超过这个密度，平台会把账号丢进 `FrozenAccount` 静默页，
  第一次 15 分钟、第二次 60 分钟，期间学习时长一条都记不上。见
  [docs/userscript/23-frozen-account.md](docs/userscript/23-frozen-account.md)。
- **不收集、不上传任何数据**：没有第三方域名请求，没有统计上报，没有远程代码。
  所有状态只写在本域的 `localStorage`（键名统一 `qsc-chalk-*`）。
  面板/状态牌挂在 Shadow DOM 里，不往宿主页面插标记。

## 目录

```
src/                 18 个模块（core 逻辑 / ui 面板 / main 装配）
scripts/build.mjs    拼成单文件 userscript，顺手去掉注释（--keep-comments 可保留）
scripts/serve.mjs    本地静态服务（127.0.0.1:8765），装脚本 / 跑自测页
dist/                构建产物 qingshu-chalk.user.js（唯一要装的东西）
test/                自测页，fixture-watch.html 是 170 条断言的回归套件
docs/userscript/     现行文档（23 篇 + 索引）
docs/archive/        旧版单文件脚本的拆解（历史，不随代码更新）
assets/screenshots/  实机截图
```

## 文档

- 现行文档索引：[docs/userscript/README.md](docs/userscript/README.md)
- 成绩总览：[22-course-overview.md](docs/userscript/22-course-overview.md)
- 平台风控与请求预算：[23-frozen-account.md](docs/userscript/23-frozen-account.md)
- 开发硬边界：[AGENTS.md](AGENTS.md)

## 许可

[MIT](LICENSE)
