# 项目硬边界（违反即事故）

## 一、平台访问频率

**任何工作（包括调试、测试、验证、演示）都不得在 10 分钟内刷新或抓取「列表页 / 课程页」超过 5 次。**

- 计数对象：课程列表页 `CourseList`、课程详情页 `CourseStudy`、播放页 `CourseShow`、以及它们自己的数据接口
  （`Course/CourseData`、`Student/Course/CourseScore` 等）——**所有同源请求一起算**。
- 超过这个密度，平台会判定「账号存在风险异常」，把账号丢进 `FrozenAccount` 静默页：
  第一次 15 分钟，第二次 60 分钟（2026-11-30 实测），期间所有学习页面打不开、学习时长记不上。
- 验证一个改动只需要：**读一次当前状态 + 点一次按钮**。要反复看效果，先看 `test/fixture-*.html` 里的自测页。
- 代码里也要自己数着：`QSC.list.budgetLeft() / spend()` 是同一本账，抓取前先问预算。

## 二、脚本行为

油猴脚本实现的时候，要记得注意避开网站的检测。

- 只调用平台自己的入口，不伪造上传、不拼造请求；
- 一切自动重试、定时轮询都要有上限，并且看到风控页（`/FrozenAccount`）立刻停手；
- 面板交互走 Shadow DOM，不往宿主页面插可被检测的标记。

## 三、发布

- `dist/qingshu-chalk.user.js` 是唯一发布产物；`scripts/build.mjs` 默认去注释（`--keep-comments` 只在排错时用）。
- 发版流程：`node scripts/build.mjs <版本>` → `node --check dist/…` → `test/fixture-watch.html` 全绿 → 真机只读验证一次 → 才发。
- `@namespace` 发布后不许再改：改了脚本管理器会当成新脚本装第二份，两份同时在页面里跑 = 请求翻倍 = 直接撞上第一节的频率限制。
- 发布前跑一遍隐私自查：外部域名、`console` 里的个人信息、硬编码的账号/学号/token、`localStorage` 键名。清单见
  [docs/userscript/README.md](docs/userscript/README.md) 的「发布准备」。
