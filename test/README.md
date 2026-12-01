# test/ · 自测页

三个纯前端页面，**不连平台**，用来验证构建产物。它们都通过
`<script src="/dist/qingshu-chalk.user.js">` 加载真脚本，所以要起静态服务（仓库根为根目录）。

```sh
npm run serve            # 等价于 node scripts/serve.mjs，监听 127.0.0.1:8765
# 然后开 http://127.0.0.1:8765/test/fixture-watch.html
```

| 文件 | 验什么 | 判定 |
| --- | --- | --- |
| `fixture-watch.html` | **回归主套件，170 条断言**：页面判定、成绩解析、总览分组与分段条、收起 3→6、请求预算、执行器状态机、HUD 文案、防睡、无视频过滤、满分换段… | 页面顶部打印 `RESULT 170/170`，失败项逐条列出 |
| `fixture-quiz.html` | 答题页复刻：12 号文档记录的真实 DOM 结构与两个「离开页面」监听器 | 面板识别题号、选项、作答态 |
| `freeze-test.html` | Web Lock 能不能挡住后台标签页被冻结（`awake.js` 的立论依据） | 大间隔出现即为被冻 |

`fixture-watch.html` 里的课程数据是**真实抓下来的一份快照**（28 门课、多学期），
所以断言跑的是真实形状，不是手捏的理想结构。

发版前的最小验证：`node scripts/build.mjs <版本>` → `node --check dist/…` → 本页全绿。
