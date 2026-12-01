/**
 * 把 src/ 下的模块拼成单个 userscript。
 *
 * 用法：node build.mjs [version] [--keep-comments]
 *
 * 默认会去掉注释（源码里写满中文注释，但不该让它们进发布包：
 * 输出从 ~330KB 降到 ~250KB）。去掉的只有「整行注释」「JSDoc 块」和
 * 「代码后面的行内注释」三种，判断规则保守——拿不准就保留，绝不碰字符串和正则。
 * 想看带注释的产物就加 --keep-comments。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 脚本在 scripts/ 下，仓库根在上一层
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const KEEP = argv.includes('--keep-comments');
const VERSION = argv.find((a) => /^\d+\.\d+\.\d+/.test(a)) || '0.1.0';

const FILES = [
    'src/core/env.js',
    'src/core/course.js',
    'src/core/score.js',
    'src/core/list.js',
    'src/core/planner.js',
    'src/core/store.js',
    'src/core/courseware.js',
    'src/core/ebook.js',
    'src/core/record.js',
    'src/core/quiz.js',
    'src/core/vital.js',
    'src/core/awake.js',
    'src/core/player.js',
    'src/core/driver.js',
    'src/ui/styles.js',
    'src/ui/hud.js',
    'src/ui/panel.js',
    'src/main.js',
];

/**
 * 去注释：逐行状态机。
 * - 整行 `//`：丢
 * - `/* … *\/` 块（含 JSDoc）：整段丢；单行块原地丢
 * - 行尾 ` // …`：只有「`//` 前面的代码里一个引号都没有」时才截断（避免切到字符串里的 //）
 * - 行尾 ` /* … *\/`：块里没有引号才截断
 */
function stripComments(text) {
    const out = [];
    let inBlock = false;
    for (const raw of text.split('\n')) {
        const line = raw;
        const trim = line.trim();

        if (inBlock) {
            if (trim.includes('*/')) inBlock = false;
            continue;
        }
        if (trim.startsWith('/*')) {
            if (!trim.includes('*/')) inBlock = true;
            continue;
        }
        if (trim.startsWith('//')) continue;

        let code = line;

        // 行内块注释：`foo(); /* 说明 */`
        const bi = code.indexOf(' /*');
        if (bi >= 0 && code.indexOf('*/', bi) > bi) {
            const block = code.slice(bi, code.indexOf('*/', bi) + 2);
            if (!/['"`]/.test(block)) code = code.slice(0, bi) + code.slice(bi + block.length);
        }

        // 行尾 `//` 注释：只在 `//` 之前完全没有引号时处理（URL 里的 // 前面有引号，天然被排除）
        const li = code.indexOf(' //');
        if (li >= 0 && !/['"`]/.test(code.slice(0, li))) code = code.slice(0, li);

        out.push(code.replace(/\s+$/, ''));
    }
    // 连续空行压成一行
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

const header = fs.readFileSync(path.join(ROOT, 'src/header.tpl'), 'utf8').replace('{{VERSION}}', VERSION);

const body = FILES.map((rel) => {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) throw new Error(`缺少模块: ${rel}`);
    const src = fs.readFileSync(abs, 'utf8');
    const code = KEEP ? src.trim() : stripComments(src);
    return `/* ===== ${rel} ===== */\n${code}`;
}).join('\n\n');

const out = `${header}\n(function () {\n    'use strict';\n\n${body}\n})();\n`;

const distDir = path.join(ROOT, 'dist');
fs.mkdirSync(distDir, { recursive: true });
const outPath = path.join(distDir, 'qingshu-chalk.user.js');
fs.writeFileSync(outPath, out, 'utf8');

const lines = out.split('\n').length;
console.log(
    `built ${path.relative(ROOT, outPath)}  v${VERSION}  ${out.length} bytes  ${lines} lines${KEEP ? '  [保留注释]' : '  [已去注释]'}`
);
