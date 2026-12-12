'use strict';
// Сборка для старых браузеров (browserslist в package.json: "> 0.1%, last 2 versions, not dead").
// Переписывает public/*.js в синтаксис ES2017 (без ?., ??, 1_000, {...obj}, catch {} и т. п.)
// и public/*.css (вендорные префиксы, inset → top/right/bottom/left и пр.) — НА МЕСТЕ, в копии.
// Файлы остаются отдельными классическими скриптами: без сборки в бандл и без модулей,
// объявления верхнего уровня (общие глобальные переменные между файлами) сохраняются.
//
//   node scripts/build-legacy.js <dir>
//     <dir>/public есть   — собирает её на месте (так делает ../tools/deploy.sh с распакованным git archive);
//     <dir> пуст/не существует — сначала копирует сюда рабочее дерево (без .git, node_modules, data), затем собирает.
//   npm run build:legacy -- <dir>
//
// Исходники в git не трогаются: каталог с .git собирать отказываемся.
// Любая ошибка (esbuild, проверка синтаксиса) — выход с ненулевым кодом, чтобы сломанная сборка не уехала на сервер.
// Нужен доступ к npm (npx скачивает esbuild и acorn один раз, дальше берёт из кэша); в рантайме зависимостей нет.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ESBUILD = 'esbuild@0.24.2';
const ACORN = 'acorn@8.14.0';
// ES2017 + самые старые движки, под которые esbuild знает обходы багов (Safari 11 / iOS 11, Chrome 61, Samsung 8 ≈ Chrome 59+).
// Для CSS esbuild учитывает только браузеры из списка.
const TARGET = 'es2017,chrome61,edge79,firefox60,safari11,ios11,opera48';

function fail(msg) {
  console.error(`build-legacy: ${msg}`);
  process.exit(1);
}

function npx(args, cwd) {
  // shell: true — на Windows npx это npx.cmd; аргументы — только простые имена файлов и флаги без пробелов
  const r = spawnSync('npx', ['--yes', ...args], { cwd, stdio: 'inherit', shell: true });
  if (r.error) fail(`не удалось запустить npx: ${r.error.message}`);
  if (r.status !== 0) fail(`npx ${args[0]} завершился с кодом ${r.status}`);
}

const arg = process.argv[2];
if (!arg) fail('укажите каталог: node scripts/build-legacy.js <dir>');
const dir = path.resolve(arg);
const repo = path.resolve(__dirname, '..');

if (fs.existsSync(path.join(dir, '.git'))) fail(`${dir} — git-репозиторий; сборка правит файлы на месте, укажите копию`);

const pub = path.join(dir, 'public');
if (!fs.existsSync(pub)) {
  if (fs.existsSync(dir) && fs.readdirSync(dir).length) fail(`в ${dir} нет public/, а каталог не пуст`);
  const skip = new Set(['.git', 'node_modules', 'data']);
  fs.mkdirSync(dir, { recursive: true });
  for (const name of fs.readdirSync(repo)) {
    if (skip.has(name)) continue;
    const from = path.join(repo, name);
    if (dir === from || dir.startsWith(from + path.sep)) continue; // цель внутри репозитория
    fs.cpSync(from, path.join(dir, name), { recursive: true });
  }
  console.log(`build-legacy: скопировано рабочее дерево в ${dir}`);
}

const files = fs.readdirSync(pub).filter((f) => /\.(js|css)$/.test(f) && fs.statSync(path.join(pub, f)).isFile());
const bad = files.filter((f) => !/^[\w.-]+$/.test(f));
if (bad.length) fail(`недопустимые имена файлов: ${bad.join(', ')}`);
const js = files.filter((f) => f.endsWith('.js'));
const css = files.filter((f) => f.endsWith('.css'));
if (!js.length) fail(`в ${pub} нет .js`);
if (!js.includes('compat.js')) fail('нет public/compat.js — полифилы для старых браузеров');

// 1. Транспиляция на месте. Без --bundle и --format: файлы остаются классическими скриптами (и CommonJS для Node,
//    где они require-ятся сервером/тестами). --charset=utf8 — кириллица остаётся как есть, а не \uXXXX.
npx([ESBUILD, ...js, ...css, '--outdir=.', '--allow-overwrite', `--target=${TARGET}`, '--charset=utf8', '--log-level=warning'], pub);

// 2. Проверка: результат должен разбираться парсером строго в рамках ES2017.
npx([ACORN, '--ecma2017', '--silent', ...js], pub);

// 3. Ни один файл не опустел.
for (const f of files) {
  const text = fs.readFileSync(path.join(pub, f), 'utf8');
  if (!text.trim()) fail(`${f} пуст после сборки`);
}
console.log(`build-legacy: ok — ${js.length} js, ${css.length} css в ${pub} (target ${TARGET})`);
