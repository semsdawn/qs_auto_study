/**
 * 本地静态服务：把仓库根挂到 http://127.0.0.1:8765。
 *
 * 用途有两个：
 *   1. 给脚本管理器提供安装来源 —— 浏览器打开 /dist/qingshu-chalk.user.js；
 *   2. 跑自测页 —— 浏览器打开 /test/fixture-watch.html（加载的正是构建产物）。
 *
 * 只监听回环地址，不做任何鉴权；它是开发工具，不要放到公网。
 * 用法：node scripts/serve.mjs [port]
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.argv[2]) || 8765;

const TYPES = {
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.mp4': 'video/mp4',
};

const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    const rel = urlPath === '/' ? '/README.md' : urlPath;
    const file = path.join(ROOT, rel);

    // 防目录穿越：解析后的路径必须还在仓库内
    if (file !== ROOT && !file.startsWith(ROOT + path.sep)) {
        res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('forbidden');
        return;
    }

    fs.readFile(file, (err, buf) => {
        if (err) {
            res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
            res.end('not found: ' + rel);
            return;
        }
        const ext = rel.endsWith('.user.js') ? '.js' : path.extname(file);
        res.writeHead(200, {
            'content-type': TYPES[ext] || 'text/plain; charset=utf-8',
            'access-control-allow-origin': '*',
            'cache-control': 'no-store',
        });
        res.end(buf);
    });
});

server.listen(PORT, '127.0.0.1', () => {
    console.log(`serving ${ROOT}`);
    console.log(`  安装：http://127.0.0.1:${PORT}/dist/qingshu-chalk.user.js`);
    console.log(`  自测：http://127.0.0.1:${PORT}/test/fixture-watch.html`);
});
