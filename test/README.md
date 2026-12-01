# test/ · 自测页与截图台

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
| `gallery.html` | **截图台**：用假数据把面板 / 状态牌摆成 13 种状态，并暴露 `window.__scene(name)` 返回该状态要截的元素矩形 | 配合 ego-browser 逐帧截图，产物在 `assets/screenshots/` |

`fixture-watch.html` 里的课程数据是**真实抓下来的一份快照**（28 门课、多学期），
所以断言跑的是真实形状，不是手捏的理想结构。`gallery.html` 用的是纯虚构数据
（课程名、分数都是编的），所以截图里不会出现任何真实课程或账号信息。

发版前的最小验证：`node scripts/build.mjs <版本>` → `node --check dist/…` → `fixture-watch.html` 全绿。

## 重新生成截图

```js
// ego-browser nodejs -e "await import('file:///…/shots.mjs')"
const page = (await taskSpace("shots")).page("p1");
await page.goto("http://127.0.0.1:8765/test/gallery.html");
for (const name of await page.evaluate(() => window.__names)) {
  const { rect } = await page.evaluate((n) => window.__scene(n), name);
  // ClipPage.captureScreenshot({ clip: rect, scale: 2 }) 落盘为 assets/screenshots/<name>.png
}
```

注意两点：截图前把页面里的定时器清掉（`for (let i = 0; i <= hi; i++) clearInterval(i)`），
否则 CDP 截图会一直等不到稳定帧；ego lite 窗口被最小化时截图同样会挂住，先把它还原到前台。
