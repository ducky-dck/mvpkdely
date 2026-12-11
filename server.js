'use strict';
// IQarium — MVP. Node.js без внешних зависимостей: `node server.js`.
const http = require('http');
const fs = require('fs');
const path = require('path');
const config = require('./lib/config');
const store = require('./lib/store');
const diagnostic = require('./lib/diagnostic');
const { match } = require('./lib/matching');
const pilots = require('./lib/pilots');

const PUBLIC_DIR = path.join(__dirname, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function send(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 1e6) {
        reject(new HttpError(413, 'Слишком большой запрос'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch {
        reject(new HttpError(400, 'Некорректный JSON'));
      }
    });
    req.on('error', reject);
  });
}

const str = (v, max = 2000) => String(v ?? '').trim().slice(0, max);

function executorView(db, e) {
  const cases = db.cases.filter((c) => c.executorId === e.id);
  return { ...e, casesCount: cases.length };
}

function pilotView(db, p) {
  return {
    ...p,
    statusLabel: pilots.STATUS_LABELS[p.status],
    executor: db.executors.find((e) => e.id === p.executorId) || null,
    escrowBalance: pilots.escrowBalance(db, p.id),
    kpiSummary: pilots.kpiSummary(p.kpis),
    ledger: db.ledger.filter((l) => l.pilotId === p.id),
  };
}

function findOr404(list, id, what) {
  const item = list.find((x) => x.id === id);
  if (!item) throw new HttpError(404, `${what} не найден(а)`);
  return item;
}

// ---------- маршруты API ----------
const routes = [];
const route = (method, pattern, handler) => routes.push({ method, pattern, handler });

route('GET', /^\/api\/health$/, async () => ({ ok: true }));

route('GET', /^\/api\/config$/, async () => ({
  aiMode: config.gigachat.enabled ? 'gigachat' : 'demo',
  model: config.gigachat.enabled ? config.gigachat.model : null,
  commissionRate: config.commissionRate,
  minQuestions: diagnostic.MIN_QUESTIONS,
  maxQuestions: diagnostic.MAX_QUESTIONS,
}));

route('GET', /^\/api\/stats$/, async () => {
  const db = store.get();
  const accepted = db.pilots.filter((p) => p.status === 'accepted');
  return {
    executors: db.executors.length,
    cases: db.cases.length,
    diagnostics: db.diagnostics.filter((d) => d.report).length,
    pilotsAccepted: accepted.length,
    gmv: accepted.reduce((s, p) => s + p.amount, 0),
    revenue: accepted.reduce((s, p) => s + (p.commission || 0), 0),
    inEscrow: db.pilots.reduce((s, p) => s + pilots.escrowBalance(db, p.id), 0),
  };
});

// --- AI-диагност ---
route('POST', /^\/api\/diagnostics$/, async (req) => {
  const body = await readBody(req);
  const db = store.get();
  const session = {
    id: store.newId('dg'),
    business: {
      company: str(body.company, 120) || 'Мой бизнес',
      city: str(body.city, 80) || 'Краснодар',
      industry: str(body.industry, 80),
      owner: str(body.owner, 80),
    },
    answers: [],
    current: null,
    report: null,
    createdAt: new Date().toISOString(),
  };
  session.current = await diagnostic.nextQuestion(session);
  db.diagnostics.push(session);
  store.save();
  return session;
});

route('GET', /^\/api\/diagnostics\/([\w-]+)$/, async (req, [id]) => findOr404(store.get().diagnostics, id, 'Диагностика'));

route('POST', /^\/api\/diagnostics\/([\w-]+)\/answer$/, async (req, [id]) => {
  const body = await readBody(req);
  const db = store.get();
  const s = findOr404(db.diagnostics, id, 'Диагностика');
  if (s.report) throw new HttpError(409, 'Диагностика уже завершена');
  const answer = str(body.answer);
  if (!answer) throw new HttpError(400, 'Ответ пустой');
  if (!s.current) throw new HttpError(409, 'Вопросы закончились — сформируйте результат');
  s.answers.push({ question: s.current.question, topic: s.current.topic, answer });
  s.current = await diagnostic.nextQuestion(s);
  store.save();
  return s;
});

route('POST', /^\/api\/diagnostics\/([\w-]+)\/demo-answer$/, async (req, [id]) => {
  // Подсказка для живого демо: вернуть пример ответа на текущий вопрос
  const s = findOr404(store.get().diagnostics, id, 'Диагностика');
  return { answer: diagnostic.DEMO_ANSWERS[s.answers.length] || '' };
});

route('POST', /^\/api\/diagnostics\/([\w-]+)\/finish$/, async (req, [id]) => {
  const db = store.get();
  const s = findOr404(db.diagnostics, id, 'Диагностика');
  if (s.answers.length < diagnostic.MIN_QUESTIONS) {
    throw new HttpError(400, `Нужно ответить минимум на ${diagnostic.MIN_QUESTIONS} вопросов`);
  }
  s.report = await diagnostic.buildReport(s);
  s.current = null;
  s.finishedAt = new Date().toISOString();
  store.save();
  return s;
});

route('GET', /^\/api\/diagnostics\/([\w-]+)\/matches$/, async (req, [id]) => {
  const db = store.get();
  const s = findOr404(db.diagnostics, id, 'Диагностика');
  if (!s.report) throw new HttpError(409, 'Сначала завершите диагностику');
  return match(s.report, db.executors, db.cases).map((m) => ({ ...m, executor: executorView(db, m.executor) }));
});

// --- Каталог исполнителей ---
route('GET', /^\/api\/executors$/, async () => {
  const db = store.get();
  return db.executors.map((e) => executorView(db, e)).sort((a, b) => b.rating - a.rating);
});

route('GET', /^\/api\/executors\/([\w-]+)$/, async (req, [id]) => {
  const db = store.get();
  const e = findOr404(db.executors, id, 'Исполнитель');
  return { ...executorView(db, e), cases: db.cases.filter((c) => c.executorId === e.id) };
});

route('GET', /^\/api\/cases$/, async () => {
  const db = store.get();
  return db.cases.map((c) => ({ ...c, executorName: db.executors.find((e) => e.id === c.executorId)?.name }));
});

// --- Пилоты ---
route('GET', /^\/api\/pilots$/, async () => {
  const db = store.get();
  return db.pilots
    .slice()
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((p) => pilotView(db, p));
});

route('POST', /^\/api\/pilots$/, async (req) => {
  const body = await readBody(req);
  const db = store.get();
  const diag = body.diagnosticId ? findOr404(db.diagnostics, body.diagnosticId, 'Диагностика') : null;
  const executor = db.executors.find((e) => e.id === body.executorId);
  const pilot = pilots.createPilot(db, store.newId, {
    diagnostic: diag,
    executor,
    amount: body.amount ?? diag?.report?.pilot?.price,
    durationDays: body.durationDays ?? diag?.report?.pilot?.durationDays,
    kpis: body.kpis ?? diag?.report?.kpis,
    title: body.title ? str(body.title, 200) : undefined,
  });
  store.save();
  return pilotView(db, pilot);
});

route('GET', /^\/api\/pilots\/([\w-]+)$/, async (req, [id]) => {
  const db = store.get();
  return pilotView(db, findOr404(db.pilots, id, 'Пилот'));
});

route('POST', /^\/api\/pilots\/([\w-]+)\/(pay|start|submit|accept|dispute|resolve_accept|resolve_refund|cancel)$/, async (req, [id, action]) => {
  const body = await readBody(req);
  const db = store.get();
  const p = findOr404(db.pilots, id, 'Пилот');
  pilots.transition(db, store.newId, p, action, body);
  store.save();
  return pilotView(db, p);
});

route('POST', /^\/api\/reset$/, async () => {
  store.reset();
  return { ok: true };
});

// ---------- статика ----------
function serveStatic(req, res, pathname) {
  let file = path.normalize(path.join(PUBLIC_DIR, decodeURIComponent(pathname)));
  if (!file.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end();
  }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(PUBLIC_DIR, 'index.html');
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}

function createServer() {
  return http.createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    if (!pathname.startsWith('/api/')) return serveStatic(req, res, pathname);
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = pathname.match(r.pattern);
      if (!m) continue;
      try {
        return send(res, 200, await r.handler(req, m.slice(1)));
      } catch (e) {
        const status = e.status || 500;
        if (status >= 500) console.error(e);
        return send(res, status, { error: status >= 500 ? 'Внутренняя ошибка сервера' : e.message });
      }
    }
    send(res, 404, { error: 'Не найдено' });
  });
}

if (require.main === module) {
  store.get(); // создаёт data/db.json из сидов при первом запуске
  createServer().listen(config.port, () => {
    console.log(`IQarium MVP: http://localhost:${config.port}`);
    console.log(
      config.gigachat.enabled
        ? `AI: GigaChat (${config.gigachat.baseUrl}, модель ${config.gigachat.model})`
        : 'AI: демо-режим без сети (задайте GIGACHAT_AUTH_KEY для GigaChat)'
    );
  });
}

module.exports = { createServer };
