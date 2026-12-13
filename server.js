'use strict';
// «К делу» — MVP. Node.js без внешних зависимостей: `node server.js`.
const http = require('http');
const fs = require('fs');
const path = require('path');
const config = require('./lib/config');
const store = require('./lib/store');
const diagnostic = require('./lib/diagnostic');
const { match } = require('./lib/matching');
const pilots = require('./lib/pilots');
const agents = require('./lib/agents');
const auth = require('./lib/auth');
const relations = require('./lib/relations');
const resume = require('./lib/resume');
const resumeAi = require('./lib/resume-ai');
const hiring = require('./lib/hiring');
const talent = require('./lib/talent');
const youth = require('./lib/youth');
const roles = require('./lib/roles');
const docs = require('./lib/docs');
const resumeImport = require('./lib/resume-import');
const assistant = require('./lib/assistant');
require('./lib/verified-case').setSave(() => store.save()); // ИИ дописывает текст предложения после ответа бизнесу
const projects = require('./lib/projects');
const okved = require('./lib/okved');
const totp = require('./lib/totp');
const plans = require('./lib/plans');
const solve = require('./lib/solve');
const stt = require('./lib/stt');
const mailer = require('./lib/mailer');
const { codeMail } = require('./lib/mail-templates');

const PUBLIC_DIR = path.join(__dirname, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.mjs': 'application/javascript; charset=utf-8', // pdf.js (распознавание сканов)
  '.gz': 'application/octet-stream', // языки Tesseract: распаковывает сам браузер
  '.wasm': 'application/wasm',
};

// обработчик сам отправил ответ (например, файл потоком)
const SENT = Symbol('sent');

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Версия выкладки (файл REVISION): клиент сравнивает её и перезагружается, если сайт обновился.
const APP_VERSION = (() => {
  try {
    return fs.readFileSync(path.join(__dirname, 'REVISION'), 'utf8').trim() || 'dev';
  } catch {
    return 'dev';
  }
})();

function send(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-App-Version': APP_VERSION });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.setEncoding('utf8');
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
  aiMode: config.aiProvider,
  model: config.aiProvider === 'yandex' ? config.yandex.model : config.aiProvider === 'gigachat' ? config.gigachat.model : null,
  commissionRate: config.commissionRate,
  minQuestions: diagnostic.MIN_QUESTIONS,
  maxQuestions: diagnostic.MAX_QUESTIONS,
  mail: mailer.enabled(), // есть ли отправка писем: подтверждение почты и сброс пароля
  voice: stt.enabled(), // голосовой ввод (SpeechKit)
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

route('POST', /^\/api\/diagnostics$/, async (req) => {
  const body = await readBody(req);
  const db = store.get();
  const session = {
    id: store.newId('dg'),
    business: {
      company: str(body.company, 120) || 'Мой бизнес',
      city: str(body.city, 80),
      industry: str(body.industry, 80),
      owner: str(body.owner, 80),
    },
    answers: [],
    current: null,
    report: null,
    ownerId: auth.userFromRequest(db, req)?.id || null,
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

// --- Пилоты: только для вошедшего бизнеса и только свои ---
function myPilot(db, req, id) {
  const user = ownerFrom(db, req);
  const p = db.pilots.find((x) => x.id === id && x.ownerId === user.id);
  if (!p) throw new HttpError(404, 'Пилот не найден');
  return p;
}

route('GET', /^\/api\/pilots$/, async (req) => {
  const db = store.get();
  const user = ownerFrom(db, req);
  return db.pilots
    .filter((p) => p.ownerId === user.id)
    .slice()
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((p) => pilotView(db, p));
});

route('POST', /^\/api\/pilots$/, async (req) => {
  const body = await readBody(req);
  const db = store.get();
  const owner = ownerFrom(db, req);
  const diag = body.diagnosticId ? findOr404(db.diagnostics, body.diagnosticId, 'Диагностика') : null;
  if (diag && diag.ownerId && diag.ownerId !== owner.id) throw new HttpError(404, 'Диагностика не найдена');
  const executor = db.executors.find((e) => e.id === body.executorId);
  const pilot = pilots.createPilot(db, store.newId, {
    diagnostic: diag,
    executor,
    amount: body.amount ?? diag?.report?.pilot?.price,
    durationDays: body.durationDays ?? diag?.report?.pilot?.durationDays,
    kpis: body.kpis ?? diag?.report?.kpis,
    title: body.title ? str(body.title, 200) : undefined,
  });
  pilot.ownerId = owner.id;
  store.save();
  return pilotView(db, pilot);
});

route('GET', /^\/api\/pilots\/([\w-]+)$/, async (req, [id]) => {
  const db = store.get();
  return pilotView(db, myPilot(db, req, id));
});

route('POST', /^\/api\/pilots\/([\w-]+)\/(pay|start|submit|accept|dispute|resolve_accept|resolve_refund|cancel)$/, async (req, [id, action]) => {
  const body = await readBody(req);
  const db = store.get();
  const p = myPilot(db, req, id);
  pilots.transition(db, store.newId, p, action, body);
  store.save();
  return pilotView(db, p);
});

// --- Куратор пилота и итоги пилота ---
route('POST', /^\/api\/pilots\/([\w-]+)\/curator$/, async (req, [id]) => {
  const body = await readBody(req);
  const db = store.get();
  const p = myPilot(db, req, id);
  return agents.curate(p, db.executors.find((e) => e.id === p.executorId), { asOf: str(body.asOf, 40) });
});

route('GET', /^\/api\/pilots\/([\w-]+)\/act$/, async (req, [id]) => {
  const db = store.get();
  const p = myPilot(db, req, id);
  if (!['submitted', 'disputed', 'accepted'].includes(p.status)) throw new HttpError(409, 'Акт готовится после сдачи результата');
  return agents.actDraft(p, db.executors.find((e) => e.id === p.executorId));
});

route('GET', /^\/api\/pilots\/([\w-]+)\/scaling$/, async (req, [id]) => {
  const db = store.get();
  const p = myPilot(db, req, id);
  if (p.status !== 'accepted') throw new HttpError(409, 'Агент масштабирования работает после приёмки пилота');
  const diag = p.diagnosticId ? db.diagnostics.find((d) => d.id === p.diagnosticId) : null;
  return agents.scale(p, diag, db);
});

route('POST', /^\/api\/pilots\/([\w-]+)\/scaling\/next$/, async (req, [id]) => {
  const db = store.get();
  const p = myPilot(db, req, id);
  if (p.status !== 'accepted') throw new HttpError(409, 'Сначала примите пилот');
  const diag = p.diagnosticId ? db.diagnostics.find((d) => d.id === p.diagnosticId) : null;
  // повторное нажатие не плодит дубли: возвращаем уже созданный следующий пилот
  const existing = db.pilots.find((x) => x.parentPilotId === p.id && x.status !== 'cancelled');
  if (existing) return pilotView(db, existing);
  const f = agents.scalingFacts(p, diag, db);
  if (!f.next?.executorId) throw new HttpError(409, 'Нет данных диагностики для следующего пилота');
  const next = pilots.createPilot(db, store.newId, {
    diagnostic: diag,
    executor: db.executors.find((e) => e.id === f.next.executorId),
    amount: f.next.price,
    durationDays: f.next.durationDays,
    kpis: f.next.kpis,
    title: f.next.title,
  });
  next.hypothesis = `Следующий шаг после пилота «${p.title}»: ${f.next.x}.`;
  next.parentPilotId = p.id;
  next.history[0].note = 'Карточка создана агентом масштабирования';
  store.save();
  return pilotView(db, next);
});

// ---------- аккаунты ----------
// Письмо с кодом. Если не ушло — код отзываем, чтобы сразу можно было запросить новый.
async function sendCode(db, user, purpose) {
  const { code, undo } = auth.issueCode(db, user, purpose);
  store.save();
  try {
    await mailer.sendMail({ to: user.email, ...codeMail({ kind: purpose, name: user.name, code }) });
  } catch (e) {
    undo();
    store.save();
    console.error(`[mail] не удалось отправить письмо (${purpose}): ${e.message}`);
    throw new HttpError(502, 'Не удалось отправить письмо с кодом. Проверьте адрес почты или попробуйте через минуту.');
  }
}

function signIn(req, res, db, user) {
  relations.noteNetwork(user, auth.clientIp(req)); // для проверки связанных аккаунтов (lib/relations.js), хранится хэш
  res.setHeader('Set-Cookie', auth.sessionCookie(req, auth.createSession(db, user)));
  store.save();
  return { user: auth.publicUser(user) };
}

route('POST', /^\/api\/auth\/register$/, async (req, _p, res) => {
  auth.checkRate(req);
  const body = await readBody(req);
  const db = store.get();
  const verify = mailer.enabled();
  let user;
  try {
    user = auth.register(db, store.newId, body, { verify });
  } catch (e) {
    auth.noteFail(req);
    throw e;
  }
  auth.noteSuccess(req);
  if (!verify) return signIn(req, res, db, user); // почта не настроена — входим сразу, как раньше
  store.save();
  await sendCode(db, user, 'verify');
  return { needVerify: true, email: user.email };
});

route('POST', /^\/api\/auth\/login$/, async (req, _p, res) => {
  auth.checkRate(req);
  const body = await readBody(req);
  const db = store.get();
  let user;
  try {
    user = auth.login(db, body);
  } catch (e) {
    auth.noteFail(req);
    throw e;
  }
  auth.noteSuccess(req);
  if (user.pendingVerification) {
    if (!mailer.enabled()) {
      auth.confirmEmail(user); // отправку писем отключили — не держим человека за дверью
    } else {
      // пароль верный, почта не подтверждена: шлём свежий код, если старый уже не действует
      if (!auth.hasLiveCode(db, user, 'verify')) await sendCode(db, user, 'verify').catch(() => {});
      throw new auth.AuthError(403, 'Почта ещё не подтверждена — введите код из письма', { needVerify: true, email: user.email });
    }
  }
  return signIn(req, res, db, user);
});

route('POST', /^\/api\/auth\/verify$/, async (req, _p, res) => {
  auth.checkRate(req);
  const body = await readBody(req);
  const db = store.get();
  const user = auth.findUser(db, body.email);
  if (user && !user.pendingVerification) throw new HttpError(409, 'Почта уже подтверждена — войдите');
  try {
    auth.useCode(db, user, 'verify', body.code);
  } catch (e) {
    auth.noteFail(req);
    store.save(); // неверная попытка засчитана
    throw e;
  }
  auth.noteSuccess(req);
  auth.confirmEmail(user);
  return signIn(req, res, db, user);
});

// Повторная отправка кода. Ответ одинаковый, есть такой аккаунт или нет.
route('POST', /^\/api\/auth\/resend$/, async (req) => {
  auth.checkRate(req);
  const body = await readBody(req);
  if (!mailer.enabled()) throw new HttpError(503, 'Отправка писем пока не настроена');
  const purpose = body.purpose === 'reset' ? 'reset' : 'verify';
  const db = store.get();
  const user = auth.findUser(db, body.email);
  const fits = user && (purpose === 'reset' || user.pendingVerification);
  if (fits) await sendCode(db, user, purpose);
  return { ok: true, retryIn: 60 };
});

route('POST', /^\/api\/auth\/forgot$/, async (req) => {
  auth.checkRate(req);
  const body = await readBody(req);
  if (!mailer.enabled()) throw new HttpError(503, 'Восстановление пароля пока недоступно — напишите нам');
  const db = store.get();
  const user = auth.findUser(db, body.email);
  if (user) {
    try {
      await sendCode(db, user, 'reset');
    } catch (e) {
      if (e.status !== 429) throw e; // код уже отправлен недавно — прежний ещё действует
    }
  } else {
    auth.noteFail(req); // перебор адресов тоже ограничиваем
  }
  return { ok: true, retryIn: 60 };
});

route('POST', /^\/api\/auth\/reset$/, async (req, _p, res) => {
  auth.checkRate(req);
  const body = await readBody(req);
  const db = store.get();
  const user = auth.findUser(db, body.email);
  try {
    auth.validatePassword(String(body.password ?? ''));
    if (!user) throw new auth.AuthError(400, 'Неверный код — проверьте письмо или отправьте новый');
    auth.useCode(db, user, 'reset', body.code);
  } catch (e) {
    auth.noteFail(req);
    store.save();
    throw e;
  }
  auth.noteSuccess(req);
  auth.resetPassword(db, user, body.password);
  if (user.pendingVerification) auth.confirmEmail(user); // код из письма подтверждает и почту
  if (user.totpEnabled) {
    store.save();
    return { reset: true, needLogin: true }; // письмо не заменяет второй фактор — вход с кодом из приложения
  }
  return signIn(req, res, db, user);
});

route('POST', /^\/api\/auth\/logout$/, async (req, _p, res) => {
  const db = store.get();
  auth.destroySession(db, req);
  store.save();
  res.setHeader('Set-Cookie', auth.clearCookie(req));
  return { ok: true };
});

route('GET', /^\/api\/auth\/me$/, async (req) => ({ user: auth.publicUser(auth.userFromRequest(store.get(), req)) }));

route('GET', /^\/api\/me\/overview$/, async (req) => {
  const db = store.get();
  const user = auth.userFromRequest(db, req);
  if (!user) throw new HttpError(401, 'Войдите в кабинет');
  const diagnostics = db.diagnostics
    .filter((d) => d.ownerId === user.id)
    .map((d) => ({ id: d.id, company: d.business.company, createdAt: d.createdAt, answered: d.answers.length, hypothesis: d.report?.hypothesis || null }))
    .reverse();
  const myPilots = db.pilots.filter((p) => p.ownerId === user.id).map((p) => pilotView(db, p)).reverse();
  return { user: auth.publicUser(user), diagnostics, pilots: myPilots };
});

// ---------- резюме исполнителя ----------
function executorFrom(db, req) {
  const user = auth.userFromRequest(db, req);
  if (!user) throw new HttpError(401, 'Войдите в кабинет');
  if (user.role !== 'executor') throw new HttpError(403, 'Резюме заполняют исполнители. Бизнесу подбор специалистов откроется в своём разделе.');
  return user;
}

route('GET', /^\/api\/resume$/, async (req) => {
  const db = store.get();
  const user = executorFrom(db, req);
  const before = (db.resumes || []).length;
  const r = resume.getOrCreate(db, user, store.newId);
  if (db.resumes.length !== before) store.save();
  return resume.view(r, user);
});

route('PUT', /^\/api\/resume\/blocks\/(\w+)$/, async (req, [blockId]) => {
  const body = await readBody(req);
  const db = store.get();
  const user = executorFrom(db, req);
  const r = resume.getOrCreate(db, user, store.newId);
  resume.saveBlock(r, blockId, body.value, { source: body.source === 'ai' ? 'ai' : 'manual', newId: store.newId });
  store.save();
  return resume.view(r, user);
});

route('PUT', /^\/api\/resume\/visibility$/, async (req) => {
  const body = await readBody(req);
  const db = store.get();
  const user = executorFrom(db, req);
  const r = resume.getOrCreate(db, user, store.newId);
  resume.setVisibility(r, body);
  r.updatedAt = new Date().toISOString();
  store.save();
  return resume.view(r, user);
});

// «О себе» в диалоге: клиент присылает историю, получает следующий вопрос или готовый текст
route('POST', /^\/api\/resume\/ai\/about$/, async (req) => {
  const body = await readBody(req);
  const db = store.get();
  const user = executorFrom(db, req);
  const r = resume.getOrCreate(db, user, store.newId);
  return resumeAi.aboutStep(r, body.history);
});

route('POST', /^\/api\/resume\/ai\/skills$/, async (req) => {
  const db = store.get();
  const user = executorFrom(db, req);
  const r = resume.getOrCreate(db, user, store.newId);
  return resumeAi.suggestSkills(r);
});

// ---------- документы для резюме: загрузка, разбор, отмена ----------
const FILES_DIR = path.join(path.dirname(config.dataFile), 'files');
const MAX_FILE = 10 * 1024 * 1024;
const MAX_FILES = 10;
const FILE_MIME = { xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', txt: 'text/plain; charset=utf-8', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new HttpError(413, 'Файл больше 10 МБ'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const userFilesDir = (userId) => path.join(FILES_DIR, userId.replace(/[^\w-]/g, ''));
const filePath = (userId, f) => path.join(userFilesDir(userId), `${f.id}.${f.kind}`);
// Текст, распознанный на устройстве пользователя (фото, скан PDF), лежит рядом с файлом
const ocrPath = (userId, f) => path.join(userFilesDir(userId), `${f.id}.ocr.txt`);
function fileText(userId, f) {
  if (f.ocr) {
    const o = ocrPath(userId, f);
    return fs.existsSync(o) ? fs.readFileSync(o, 'utf8') : '';
  }
  const p = filePath(userId, f);
  return fs.existsSync(p) ? docs.extract(fs.readFileSync(p), f.name).text : '';
}
const MIN_OCR_CHARS = 20;

route('POST', /^\/api\/resume\/files$/, async (req) => {
  // тело читаем до проверок: если ответить раньше, соединение рвётся и nginx отдаёт 502
  const buf = await readRaw(req, MAX_FILE);
  const db = store.get();
  const user = executorFrom(db, req);
  const r = resume.getOrCreate(db, user, store.newId);
  r.files = r.files || [];
  if (r.files.length >= MAX_FILES) throw new HttpError(400, `Можно загрузить не больше ${MAX_FILES} файлов — удалите лишние`);
  if (!buf.length) throw new HttpError(400, 'Пустой файл');
  let name = 'документ';
  try {
    name = decodeURIComponent(String(req.headers['x-file-name'] || 'документ')).replace(/[\\/\r\n]/g, ' ').slice(0, 120);
  } catch {
    /* имя в неверной кодировке — оставляем «документ» */
  }
  const ex = docs.extract(buf, name);
  if (!FILE_MIME[ex.kind]) throw new HttpError(400, ex.error || 'Поддерживаются PDF, Word (.docx), TXT и фото (JPG, PNG, WebP)');
  const f = {
    id: store.newId('file'),
    name,
    kind: ex.kind,
    size: buf.length,
    status: ex.image ? 'image' : ex.error ? 'error' : 'text',
    chars: ex.text ? ex.text.length : 0,
    // фото и PDF без текстового слоя (скан) браузер распознаёт сам — бесплатно, файл никуда не уходит
    ocrable: Boolean(ex.image || (ex.kind === 'pdf' && !ex.text)),
    note: ex.image ? 'Фото сохранено. Текст с него можно распознать прямо на устройстве.' : ex.kind === 'pdf' && !ex.text ? 'В PDF нет текстового слоя (скан) — распознаем текст на устройстве.' : ex.error || '',
    uploadedAt: new Date().toISOString(),
  };
  fs.mkdirSync(userFilesDir(user.id), { recursive: true, mode: 0o700 });
  fs.writeFileSync(filePath(user.id, f), buf, { mode: 0o600 });
  r.files.push(f);
  store.save();
  return { file: f, ...resume.view(r, user) };
});

route('GET', /^\/api\/resume\/files\/([\w-]+)$/, async (req, [id], res) => {
  const db = store.get();
  const user = executorFrom(db, req);
  const r = resume.getOrCreate(db, user, store.newId);
  const f = (r.files || []).find((x) => x.id === id);
  if (!f || !fs.existsSync(filePath(user.id, f))) throw new HttpError(404, 'Файл не найден');
  res.writeHead(200, {
    'Content-Type': FILE_MIME[f.kind] || 'application/octet-stream',
    'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
  });
  fs.createReadStream(filePath(user.id, f)).pipe(res);
  return SENT;
});

route('DELETE', /^\/api\/resume\/files\/([\w-]+)$/, async (req, [id]) => {
  const db = store.get();
  const user = executorFrom(db, req);
  const r = resume.getOrCreate(db, user, store.newId);
  const f = (r.files || []).find((x) => x.id === id);
  if (!f) throw new HttpError(404, 'Файл не найден');
  fs.rmSync(filePath(user.id, f), { force: true });
  fs.rmSync(ocrPath(user.id, f), { force: true });
  r.files = r.files.filter((x) => x.id !== id);
  r.achievements = (r.achievements || []).map((a) => (a.fileId === id ? { ...a, fileId: null } : a));
  r.updatedAt = new Date().toISOString();
  store.save();
  return resume.view(r, user);
});

// Текст фото или скана, распознанный в браузере (Tesseract.js): сам файл на сервере не распознаётся
route('PUT', /^\/api\/resume\/files\/([\w-]+)\/text$/, async (req, [id]) => {
  const body = await readBody(req);
  const db = store.get();
  const user = executorFrom(db, req);
  const r = resume.getOrCreate(db, user, store.newId);
  const f = (r.files || []).find((x) => x.id === id);
  if (!f) throw new HttpError(404, 'Файл не найден');
  // файлы, загруженные до появления распознавания, — по виду и статусу
  const ocrable = f.ocrable || f.status === 'image' || (f.kind === 'pdf' && f.status === 'error') || f.ocr;
  if (!ocrable) throw new HttpError(400, 'Текст этого файла уже прочитан сайтом');
  f.ocrable = true;
  const text = docs.cleanText(str(body.text, 60_000));
  if (text.replace(/\s/g, '').length < MIN_OCR_CHARS) {
    f.status = f.kind === 'pdf' ? 'error' : 'image';
    f.note = 'Текст не распознан: сфотографируйте документ ровно, при хорошем свете, или вставьте текст вручную.';
  } else {
    fs.mkdirSync(userFilesDir(user.id), { recursive: true, mode: 0o700 });
    fs.writeFileSync(ocrPath(user.id, f), text, { mode: 0o600 });
    Object.assign(f, { status: 'text', ocr: true, chars: text.length, note: 'проверьте блоки после разбора: распознавание иногда путает похожие буквы' });
  }
  r.updatedAt = new Date().toISOString();
  store.save();
  return { file: f, ...resume.view(r, user) };
});

// Разбор загруженных документов и/или вставленного текста по блокам резюме
route('POST', /^\/api\/resume\/import$/, async (req) => {
  const body = await readBody(req);
  const db = store.get();
  const user = executorFrom(db, req);
  const r = resume.getOrCreate(db, user, store.newId);
  const ids = new Set(Array.isArray(body.fileIds) ? body.fileIds.map(String) : (r.files || []).filter((f) => f.status === 'text').map((f) => f.id));
  const texts = [];
  for (const f of (r.files || []).filter((x) => ids.has(x.id) && x.status === 'text')) {
    const text = fileText(user.id, f);
    if (text) texts.push({ title: f.name, text, fileId: f.id });
  }
  const pasted = docs.cleanText(str(body.text, 30_000));
  if (pasted.length >= 30) texts.push({ title: 'Вставленный текст', text: pasted, fileId: null });
  if (!texts.length) throw new HttpError(400, 'Нет текста для разбора: загрузите PDF или Word либо вставьте текст резюме');
  const result = await resumeImport.importTexts(r, texts, store.newId);
  store.save();
  return { ...result, docs: texts.length, ...resume.view(r, user) };
});

route('POST', /^\/api\/resume\/import\/undo$/, async (req) => {
  const db = store.get();
  const user = executorFrom(db, req);
  const r = resume.getOrCreate(db, user, store.newId);
  resumeImport.undo(r);
  store.save();
  return resume.view(r, user);
});

// Расшифровка кодов ОКВЭД для подсказки под полем формы
route('GET', /^\/api\/okved$/, async (req) => {
  const db = store.get();
  if (!auth.userFromRequest(db, req)) throw new HttpError(401, 'Войдите в кабинет');
  const q = new URL(req.url, 'http://x').searchParams.get('codes') || '';
  return { codes: okved.fromText(q.slice(0, 200), { field: true }) };
});

// ---------- проекты бизнеса и диагностика в виде чата ----------
function ownerFrom(db, req) {
  const user = auth.userFromRequest(db, req);
  if (!user) throw new HttpError(401, 'Войдите в кабинет');
  if (user.role !== 'business') throw new HttpError(403, 'Проекты и диагностика — для бизнеса');
  projects.ensure(db);
  return user;
}
const readUserFile = (user) => (f) => {
  const p = filePath(user.id, f);
  return fs.existsSync(p) ? docs.extract(fs.readFileSync(p), f.name).text : '';
};
function chatFor(db, user) {
  return projects.chatOf(db, user) || projects.newChat(db, user, store.newId);
}
function myProject(db, user, id) {
  const p = db.projects.find((x) => x.id === id && x.ownerId === user.id);
  if (!p) throw new HttpError(404, 'Проект не найден');
  return p;
}

route('GET', /^\/api\/project-chat$/, async (req) => {
  const db = store.get();
  const user = ownerFrom(db, req);
  const c = chatFor(db, user);
  store.save();
  return projects.publicChat(c, db);
});

route('POST', /^\/api\/project-chat\/new$/, async (req) => {
  const db = store.get();
  const user = ownerFrom(db, req);
  const c = projects.newChat(db, user, store.newId);
  store.save();
  return projects.publicChat(c, db);
});

// Документы любого формата: текст читаем из PDF, Word, Excel, PowerPoint, TXT/CSV; остальное — просто прикладываем
route('POST', /^\/api\/project-chat\/files$/, async (req) => {
  const buf = await readRaw(req, MAX_FILE);
  const db = store.get();
  const user = ownerFrom(db, req);
  const c = chatFor(db, user);
  if (c.files.length >= MAX_FILES) throw new HttpError(400, `Не больше ${MAX_FILES} файлов в одном разговоре`);
  if (!buf.length) throw new HttpError(400, 'Пустой файл');
  let name = 'документ';
  try {
    name = decodeURIComponent(String(req.headers['x-file-name'] || 'документ')).replace(/[\\/\r\n]/g, ' ').slice(0, 120);
  } catch {
    /* оставляем «документ» */
  }
  const ex = docs.extract(buf, name);
  const kind = FILE_MIME[ex.kind] ? ex.kind : 'bin';
  const f = {
    id: store.newId('file'),
    name,
    kind,
    size: buf.length,
    status: ex.text ? 'text' : 'stored',
    note: ex.text ? '' : ex.image ? 'фото сохранено, текст с изображений пока не читаем' : ex.error || 'файл сохранён, содержимое не читаем',
    uploadedAt: new Date().toISOString(),
  };
  fs.mkdirSync(userFilesDir(user.id), { recursive: true, mode: 0o700 });
  fs.writeFileSync(filePath(user.id, f), buf, { mode: 0o600 });
  c.files.push(f);
  store.save();
  return projects.publicChat(c, db);
});

route('DELETE', /^\/api\/project-chat\/files\/([\w-]+)$/, async (req, [id]) => {
  const db = store.get();
  const user = ownerFrom(db, req);
  const c = chatFor(db, user);
  const f = c.files.find((x) => x.id === id && !x.sent);
  if (!f) throw new HttpError(404, 'Файл не найден или уже отправлен');
  fs.rmSync(filePath(user.id, f), { force: true });
  c.files = c.files.filter((x) => x.id !== id);
  store.save();
  return projects.publicChat(c, db);
});

route('POST', /^\/api\/project-chat\/message$/, async (req) => {
  const body = await readBody(req);
  const db = store.get();
  const user = ownerFrom(db, req);
  const c = chatFor(db, user);
  await projects.chatTurn(db, user, c, body.text, store.newId, readUserFile(user));
  store.save();
  return projects.publicChat(c, db);
});

// Анкета вместо свободного описания
route('POST', /^\/api\/projects\/form$/, async (req) => {
  const body = await readBody(req);
  const db = store.get();
  const user = ownerFrom(db, req);
  const p = await projects.fromForm(db, user, body, store.newId);
  const c = chatFor(db, user);
  c.log.push({ role: 'user', text: 'Заполнил анкету' });
  c.log.push({ role: 'assistant', text: 'Спасибо! Составил карточку проекта по анкете — проверьте её и дополните цифры.' });
  c.log.push({ role: 'project', projectId: p.id, title: p.title });
  c.projectId = c.projectId || p.id;
  store.save();
  return { project: p, chat: projects.publicChat(c, db) };
});

route('GET', /^\/api\/projects$/, async (req) => {
  const db = store.get();
  const user = ownerFrom(db, req);
  return { projects: db.projects.filter((p) => p.ownerId === user.id).reverse(), statuses: projects.STATUS, industries: projects.INDUSTRIES, tags: projects.TAGS };
});

// Проект вручную
route('POST', /^\/api\/projects$/, async (req) => {
  const body = await readBody(req);
  const db = store.get();
  const user = ownerFrom(db, req);
  const p = projects.create(db, user, body, store.newId, { source: 'manual' });
  store.save();
  return { project: p };
});

route('GET', /^\/api\/projects\/([\w-]+)$/, async (req, [id]) => {
  const db = store.get();
  const user = ownerFrom(db, req);
  const p = myProject(db, user, id);
  return { project: p, statuses: projects.STATUS, industries: projects.INDUSTRIES, tags: projects.TAGS, pilot: p.pilotId ? pilotView(db, db.pilots.find((x) => x.id === p.pilotId) || {}) : null };
});

route('PUT', /^\/api\/projects\/([\w-]+)$/, async (req, [id]) => {
  const body = await readBody(req);
  const db = store.get();
  const user = ownerFrom(db, req);
  const p = projects.update(myProject(db, user, id), body);
  if (!p.title) throw new HttpError(400, 'Укажите название проекта');
  store.save();
  return { project: p };
});

route('DELETE', /^\/api\/projects\/([\w-]+)$/, async (req, [id]) => {
  const db = store.get();
  const user = ownerFrom(db, req);
  myProject(db, user, id);
  db.projects = db.projects.filter((x) => x.id !== id);
  store.save();
  return { deleted: true };
});

route('GET', /^\/api\/projects\/([\w-]+)\/match$/, async (req, [id]) => {
  const db = store.get();
  const user = ownerFrom(db, req);
  const p = myProject(db, user, id);
  return { matches: projects.matchExecutors(db, p).map((m) => ({ ...m, executor: executorView(db, m.executor) })) };
});

// Пилот из проекта: исполнитель, бюджет, срок и KPI — из карточки
route('POST', /^\/api\/projects\/([\w-]+)\/pilot$/, async (req, [id]) => {
  const body = await readBody(req);
  const db = store.get();
  const user = ownerFrom(db, req);
  const p = myProject(db, user, id);
  if (p.pilotId) throw new HttpError(409, 'По проекту уже запущен пилот');
  const executor = db.executors.find((e) => e.id === body.executorId);
  const kpis = p.kpis.filter((k) => k.baseline !== null && k.target !== null).map((k) => ({ name: k.name, unit: k.unit, baseline: k.baseline, target: k.target }));
  if (!kpis.length) throw new HttpError(400, 'Добавьте в проект хотя бы один KPI с числами «сейчас» и «цель»');
  const pilot = pilots.createPilot(db, store.newId, { diagnostic: null, executor, amount: p.budget, durationDays: p.durationDays || 30, kpis, title: p.title });
  pilot.ownerId = user.id;
  pilot.clientName = p.company || user.company || 'Компания';
  pilot.projectId = p.id;
  p.pilotId = pilot.id;
  p.status = 'pilot';
  p.updatedAt = new Date().toISOString();
  store.save();
  return { pilot: pilotView(db, pilot) };
});

// ---------- помощник: чат с GigaChat, который выполняет действия на сайте ----------
const assistantHits = new Map(); // userId -> [время сообщений] — не больше 12 в минуту

// Защита от спама в нейросеть: в один чат — не чаще одного запроса раз в 10 с.
// Ранний запрос не отклоняем, а молча придерживаем (пользователь видит обычное «печатает»).
// В очереди одного чата — не больше двух запросов; дальше — отказ (так делает только скрипт, не человек).
const AI_CHAT_GAP_MS = Number(process.env.AI_CHAT_GAP_MS ?? (process.env.NODE_TEST_CONTEXT ? 0 : 10_000));
const aiGate = new Map(); // «пользователь:чат» -> { last, chain, waiting }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function aiPace(user, chatKey) {
  if (!AI_CHAT_GAP_MS) return () => {};
  const key = `${user.id}:${chatKey || 'main'}`;
  let g = aiGate.get(key);
  if (!g) {
    g = { last: 0, chain: Promise.resolve(), waiting: 0 };
    aiGate.set(key, g);
    if (aiGate.size > 5000) for (const [k, v] of aiGate) if (!v.waiting && Date.now() - v.last > 60_000) aiGate.delete(k);
  }
  if (g.waiting >= 2) throw new HttpError(429, 'Подождите немного — предыдущий запрос ещё обрабатывается');
  g.waiting++;
  // очередь: ждём, пока закончится предыдущий запрос этого чата, и ещё не меньше 10 с от его начала
  const prev = g.chain;
  let release;
  const done = new Promise((r) => (release = r));
  g.chain = prev.then(() => done);
  await prev;
  const wait = g.last + AI_CHAT_GAP_MS - Date.now();
  if (wait > 0) await sleep(wait);
  g.last = Date.now();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    g.waiting--;
    release();
  };
}
const chatParam = (req) => {
  const v = new URL(req.url, 'http://x').searchParams.get('chat');
  return v && /^ach-[\w]+$/.test(v) ? v : null;
};
function assistantCtx(db, req, chat) {
  const user = auth.userFromRequest(db, req);
  if (!user) throw new HttpError(401, 'Войдите в кабинет');
  if (!['executor', 'business'].includes(user.role)) throw new HttpError(403, 'Помощник доступен бизнесу и исполнителям');
  hiring.ensure(db);
  let s = null;
  try {
    // chat === false — чат не нужен (список чатов, страница проекта): ничего не создаём
    if (chat !== false) s = assistant.stateOf(db, user, chat === undefined ? chatParam(req) : chat);
  } catch (e) {
    throw new HttpError(e.status || 400, e.message);
  }
  return {
    db,
    user,
    s,
    state: s,
    newId: store.newId,
    out: {},
    readFileText: (f) => fileText(user.id, f),
  };
}
const assistantReply = (ctx) => ({ ...assistant.publicState(ctx.s, ctx.user.role), chats: assistant.chatList(ctx.db, ctx.user), navigate: ctx.out.navigate || null, refresh: Boolean(ctx.out.refresh) });

route('GET', /^\/api\/assistant$/, async (req) => {
  const db = store.get();
  const ctx = assistantCtx(db, req);
  if (ctx.s.unread) ctx.s.unread = false; // чат открыт — отметка «новое сообщение» снимается
  store.save();
  return assistantReply(ctx);
});

// Список чатов помощника, новый чат, удаление
route('GET', /^\/api\/assistant\/chats$/, async (req) => {
  const db = store.get();
  const ctx = assistantCtx(db, req, false);
  return { chats: assistant.chatList(db, ctx.user) };
});

route('POST', /^\/api\/assistant\/chats$/, async (req) => {
  const db = store.get();
  const user = auth.userFromRequest(db, req);
  if (!user) throw new HttpError(401, 'Войдите в кабинет');
  if (!['executor', 'business'].includes(user.role)) throw new HttpError(403, 'Помощник доступен бизнесу и исполнителям');
  // пустой новый чат не плодим: если последний чат ещё пустой — возвращаем его
  const last = assistant.chatsOf(db, user)[0];
  const c = last && !last.log.length && !(last.files || []).length ? last : assistant.newChat(db, user);
  c.updatedAt = new Date().toISOString();
  store.save();
  return { ...assistant.publicState(c, user.role), chats: assistant.chatList(db, user) };
});

route('DELETE', /^\/api\/assistant\/chats\/([\w-]+)$/, async (req, [id]) => {
  const db = store.get();
  const ctx = assistantCtx(db, req, false);
  const c = assistant.chatsOf(db, ctx.user).find((x) => x.id === id);
  if (!c) throw new HttpError(404, 'Чат не найден');
  for (const f of c.files || []) fs.rmSync(filePath(ctx.user.id, f), { force: true });
  assistant.deleteChat(db, ctx.user, id);
  store.save();
  return { chats: assistant.chatList(db, ctx.user) };
});

route('POST', /^\/api\/assistant\/message$/, async (req) => {
  const body = await readBody(req);
  const db = store.get();
  const ctx = assistantCtx(db, req, body.chat ? str(body.chat, 40) : undefined);
  const now = Date.now();
  const hits = (assistantHits.get(ctx.user.id) || []).filter((t) => now - t < 60_000);
  if (hits.length >= 12) throw new HttpError(429, 'Слишком много сообщений подряд — подождите минуту');
  hits.push(now);
  assistantHits.set(ctx.user.id, hits);
  const release = await aiPace(ctx.user, ctx.project ? `prj:${ctx.project.id}` : ctx.s.id);
  try {
    await assistant.handleMessage(ctx, body.text);
  } finally {
    release();
  }
  ctx.s.updatedAt = new Date().toISOString();
  store.save();
  return assistantReply(ctx);
});

route('POST', /^\/api\/assistant\/confirm$/, async (req) => {
  const body = await readBody(req);
  const db = store.get();
  const ctx = assistantCtx(db, req, body.chat ? str(body.chat, 40) : undefined);
  const release = await aiPace(ctx.user, ctx.project ? `prj:${ctx.project.id}` : ctx.s.id);
  try {
    await assistant.handleConfirm(ctx, str(body.id, 60), body.ok === true);
  } finally {
    release();
  }
  ctx.s.updatedAt = new Date().toISOString();
  store.save();
  return assistantReply(ctx);
});

route('POST', /^\/api\/assistant\/reset$/, async (req) => {
  const db = store.get();
  const ctx = assistantCtx(db, req);
  Object.assign(ctx.s, { messages: [], log: [], pending: null, draft: null, title: '' });
  store.save();
  return assistantReply(ctx);
});

// ---------- проекты с календарным планом (из помощника-решателя) ----------
function solutionCtx(db, req, id) {
  const ctx = assistantCtx(db, req, false);
  if (ctx.user.role !== 'business') throw new HttpError(403, 'Проекты доступны бизнесу');
  const p = solve.myProject(db, ctx.user, id);
  if (!p.chat) p.chat = { messages: [], log: [], pending: null };
  return { ...ctx, s: p.chat, state: p.chat, project: p, tools: assistant.PROJECT_TOOLS, prompt: solve.projectPrompt(ctx.user, p) };
}
const solutionReply = (ctx) => ({ project: solve.view(ctx.project), chat: assistant.publicState(ctx.s, 'project'), navigate: ctx.out.navigate || null });

route('GET', /^\/api\/solutions$/, async (req) => {
  const db = store.get();
  const user = ownerFrom(db, req);
  const t = solve.today();
  return {
    projects: (db.projects || [])
      .filter((p) => p.ownerId === user.id && p.kind === 'solution')
      .reverse()
      .map((p) => ({ id: p.id, title: p.title, status: p.status, type: p.type || plans.typeOf(null, p.economics), typeLabel: plans.TYPES[p.type || plans.typeOf(null, p.economics)], variant: p.variant?.title, createdAt: p.createdAt, economics: { savingsMonthly: p.economics?.savingsMonthly ?? null, staffBefore: p.economics?.staffBefore ?? null, staffAfter: p.economics?.staffAfter ?? null, cut: p.economics?.cut ?? 0, freedHours: p.economics?.freedHours ?? null }, forecast: plans.forecast(p, t), openDecisions: (p.decisions || []).filter((d) => !d.chosen).length, total: p.plan.length, done: p.plan.filter((x) => x.status === 'done').length })),
  };
});

route('GET', /^\/api\/solutions\/([\w-]+)$/, async (req, [id]) => {
  const db = store.get();
  const ctx = solutionCtx(db, req, id);
  return solutionReply(ctx);
});

route('POST', /^\/api\/solutions\/([\w-]+)\/stage$/, async (req, [id]) => {
  const body = await readBody(req);
  const db = store.get();
  const ctx = solutionCtx(db, req, id);
  const sid = str(body.stageId, 40);
  if (body.action === 'shift') plans.shift(ctx.project, sid, body.days);
  else if (['doing', 'done', 'todo'].includes(body.action)) plans.setStatus(ctx.project, sid, body.action, solve.today());
  else throw new HttpError(400, 'Неизвестное действие');
  ctx.project.updatedAt = new Date().toISOString();
  store.save();
  return solutionReply(ctx);
});

route('POST', /^\/api\/solutions\/([\w-]+)\/checkpoint$/, async (req, [id]) => {
  const body = await readBody(req);
  const db = store.get();
  const ctx = solutionCtx(db, req, id);
  const f = body.facts && typeof body.facts === 'object' ? body.facts : {};
  const facts = Object.fromEntries((ctx.project.metrics || []).map((m) => [m.key, f[m.key]])); // только показатели этого проекта
  const rec = await solve.recordCheckpoint(ctx.project, str(body.stageId, 40), facts);
  store.save();
  return { ...solutionReply(ctx), checkpoint: rec };
});

route('POST', /^\/api\/solutions\/([\w-]+)\/decision$/, async (req, [id]) => {
  const body = await readBody(req);
  const db = store.get();
  const ctx = solutionCtx(db, req, id);
  const d = (ctx.project.decisions || []).find((x) => x.id === str(body.decisionId, 40));
  if (!d) throw new HttpError(404, 'Решение не найдено');
  plans.applyDecision(ctx.project, d, str(body.option, 20), body.note);
  ctx.project.updatedAt = new Date().toISOString();
  store.save();
  return solutionReply(ctx);
});

route('POST', /^\/api\/solutions\/([\w-]+)\/chat$/, async (req, [id]) => {
  const body = await readBody(req);
  const db = store.get();
  const ctx = solutionCtx(db, req, id);
  const now = Date.now();
  const hits = (assistantHits.get(ctx.user.id) || []).filter((t) => now - t < 60_000);
  if (hits.length >= 12) throw new HttpError(429, 'Слишком много сообщений подряд — подождите минуту');
  hits.push(now);
  assistantHits.set(ctx.user.id, hits);
  const release = await aiPace(ctx.user, ctx.project ? `prj:${ctx.project.id}` : ctx.s.id);
  try {
    await assistant.handleMessage(ctx, body.text);
  } finally {
    release();
  }
  store.save();
  return solutionReply(ctx);
});

route('POST', /^\/api\/solutions\/([\w-]+)\/chat\/confirm$/, async (req, [id]) => {
  const body = await readBody(req);
  const db = store.get();
  const ctx = solutionCtx(db, req, id);
  const release = await aiPace(ctx.user, ctx.project ? `prj:${ctx.project.id}` : ctx.s.id);
  try {
    await assistant.handleConfirm(ctx, str(body.id, 60), body.ok === true);
  } finally {
    release();
  }
  store.save();
  return solutionReply(ctx);
});

route('DELETE', /^\/api\/solutions\/([\w-]+)$/, async (req, [id]) => {
  const db = store.get();
  const ctx = solutionCtx(db, req, id);
  db.projects = db.projects.filter((x) => x.id !== ctx.project.id);
  store.save();
  return { deleted: true };
});

// Подбор из этапа проекта: конкретные специалисты нужного профиля, без анкеты и запроса
route('GET', /^\/api\/solutions\/([\w-]+)\/stage\/([\w-]+)\/specialists$/, async (req, [id, sid]) => {
  const db = store.get();
  const ctx = solutionCtx(db, req, id);
  const st = (ctx.project.plan || []).find((x) => x.id === sid);
  if (!st || !st.specialist) throw new HttpError(404, 'У этого этапа нет профиля специалиста');
  const role = str(st.specialist.role, 80);
  const skills = (st.specialist.skills || []).map((x) => str(x, 40)).filter(Boolean).slice(0, 6);
  const opening = { title: role, skills, tasks: [str(st.title, 140)], type: 'vacancy', paid: true, workplace: 'any' };
  const m = await talent.matchResumes(db, opening, ctx.user.id, { limit: 8, withAi: false });
  const want = [role, ...skills, st.title].join(' ').toLowerCase();
  // только люди нужного профиля: навык из профиля этапа или слово из роли в должности/навыках; случайных не подставляем
  const stems = [...new Set(`${role} ${skills.join(' ')}`.toLowerCase().split(/[^a-zа-яё0-9]+/i).filter((w) => w.length >= 4).map((w) => w.slice(0, 6)))];
  const skillSet = new Set(skills.map((x) => x.toLowerCase()));
  const relevant = (c) => {
    const text = [c.position, ...(c.skills || [])].join(' ').toLowerCase();
    return (c.skills || []).some((k) => skillSet.has(String(k).toLowerCase())) || stems.some((w) => text.includes(w));
  };
  const candidates = m.candidates.filter(relevant).map((c) => {
    const r = db.resumes.find((x) => x.id === c.resumeId);
    const skill = (c.skills || []).find((k) => want.includes(String(k).toLowerCase())) || (c.skills || [])[0] || '';
    const wp = { office: 'офис', remote: 'удалённо', hybrid: 'гибрид', any: '' }[r?.format?.workplace] || '';
    return { ...c, workplace: wp, skill };
  });
  const tags = projects.TAGS.filter((t) => want.includes(t.toLowerCase()));
  const executors = projects
    .matchExecutors(db, { industry: '', tags, budget: null })
    .filter((x) => x.matchedTags.length)
    .map((x) => ({ id: x.executor.id, name: x.executor.name, type: x.executor.type, city: x.executor.city, remote: x.executor.remote, skill: x.matchedTags.slice(0, 2).join(', ') }));
  return { project: { id: ctx.project.id, title: ctx.project.title }, stage: { id: st.id, title: st.title }, role, skills, candidates, executors };
});

// «Другие варианты»: отдельный проект по выбранной альтернативе; исходный не меняется, дубль не создаётся
route('POST', /^\/api\/solutions\/([\w-]+)\/alternative$/, async (req, [id]) => {
  const body = await readBody(req);
  const db = store.get();
  const ctx = solutionCtx(db, req, id);
  const r = await solve.createFromAlternative(db, ctx.user, ctx.project, Number(body.index), store.newId);
  store.save();
  return { projectId: r.project.id, created: r.created };
});

// ---------- фото профиля: браузер присылает уже обрезанное и сжатое изображение ----------
const AVATAR_MAX = 1024 * 1024;
const avatarKind = (b) => (b[0] === 0xff && b[1] === 0xd8 ? 'jpeg' : b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'png' : b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP' ? 'webp' : null);
const avatarPath = (user) => path.join(userFilesDir(user.id), `avatar.${user.avatar.kind}`);

route('POST', /^\/api\/me\/avatar$/, async (req) => {
  const buf = await readRaw(req, AVATAR_MAX + 1024);
  const db = store.get();
  const user = meFrom(db, req);
  if (buf.length > AVATAR_MAX) throw new HttpError(413, 'Фото больше 1 МБ');
  const kind = avatarKind(buf);
  if (!kind) throw new HttpError(400, 'Нужна картинка JPG, PNG или WebP');
  if (user.avatar) fs.rmSync(avatarPath(user), { force: true });
  user.avatar = { kind, v: Date.now() };
  fs.mkdirSync(userFilesDir(user.id), { recursive: true, mode: 0o700 });
  fs.writeFileSync(avatarPath(user), buf, { mode: 0o600 });
  store.save();
  return { user: auth.publicUser(user) };
});

route('GET', /^\/api\/me\/avatar$/, async (req, _m, res) => {
  const db = store.get();
  const user = meFrom(db, req);
  if (!user.avatar || !fs.existsSync(avatarPath(user))) throw new HttpError(404, 'Фото нет');
  res.writeHead(200, { 'Content-Type': FILE_MIME[user.avatar.kind], 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' });
  res.end(fs.readFileSync(avatarPath(user)));
  return SENT;
});

route('DELETE', /^\/api\/me\/avatar$/, async (req) => {
  const db = store.get();
  const user = meFrom(db, req);
  if (user.avatar) fs.rmSync(avatarPath(user), { force: true });
  delete user.avatar;
  store.save();
  return { user: auth.publicUser(user) };
});

// ---------- документы и голос в чате помощника (общий и в проекте) ----------
async function chatFileAdd(req, ctx, buf) {
  const s = ctx.s;
  s.files = (s.files || []).filter((f) => !f.sent || Date.now() - Date.parse(f.uploadedAt) < 30 * 86_400_000);
  if (s.files.filter((f) => !f.sent).length >= 5) throw new HttpError(400, 'Не больше 5 документов в одном сообщении');
  if (!buf.length) throw new HttpError(400, 'Пустой файл');
  let name = 'документ';
  try {
    name = decodeURIComponent(String(req.headers['x-file-name'] || 'документ')).replace(/[\\/\r\n]/g, ' ').slice(0, 120);
  } catch {
    /* оставляем «документ» */
  }
  const ex = docs.extract(buf, name);
  const kind = FILE_MIME[ex.kind] ? ex.kind : 'bin';
  const f = {
    id: store.newId('file'),
    name,
    kind,
    size: buf.length,
    status: ex.text ? 'text' : 'stored',
    note: ex.text ? '' : ex.image ? 'фото сохранено, текст с изображений пока не читаем' : ex.error || 'содержимое не читаем',
    uploadedAt: new Date().toISOString(),
  };
  fs.mkdirSync(userFilesDir(ctx.user.id), { recursive: true, mode: 0o700 });
  fs.writeFileSync(filePath(ctx.user.id, f), buf, { mode: 0o600 });
  s.files.push(f);
  return f;
}
function chatFileRemove(ctx, id) {
  const f = (ctx.s.files || []).find((x) => x.id === id && !x.sent);
  if (!f) throw new HttpError(404, 'Файл не найден или уже отправлен');
  fs.rmSync(filePath(ctx.user.id, f), { force: true });
  ctx.s.files = ctx.s.files.filter((x) => x.id !== id);
}

route('POST', /^\/api\/assistant\/files$/, async (req) => {
  const buf = await readRaw(req, MAX_FILE); // тело читаем до проверок, иначе nginx отдаёт 502
  const db = store.get();
  const ctx = assistantCtx(db, req);
  await chatFileAdd(req, ctx, buf);
  store.save();
  return assistantReply(ctx);
});

route('DELETE', /^\/api\/assistant\/files\/([\w-]+)$/, async (req, [id]) => {
  const db = store.get();
  const ctx = assistantCtx(db, req);
  chatFileRemove(ctx, id);
  store.save();
  return assistantReply(ctx);
});

route('POST', /^\/api\/solutions\/([\w-]+)\/files$/, async (req, [id]) => {
  const buf = await readRaw(req, MAX_FILE);
  const db = store.get();
  const ctx = solutionCtx(db, req, id);
  await chatFileAdd(req, ctx, buf);
  store.save();
  return solutionReply(ctx);
});

route('DELETE', /^\/api\/solutions\/([\w-]+)\/files\/([\w-]+)$/, async (req, [id, fid]) => {
  const db = store.get();
  const ctx = solutionCtx(db, req, id);
  chatFileRemove(ctx, fid);
  store.save();
  return solutionReply(ctx);
});

// Голосовой ввод: PCM 16 кГц → текст (SpeechKit). Аудио не сохраняем.
const sttHits = new Map();
route('POST', /^\/api\/assistant\/stt$/, async (req) => {
  const buf = await readRaw(req, stt.MAX_BYTES + 64 * 1024);
  const db = store.get();
  const user = auth.userFromRequest(db, req);
  if (!user) throw new HttpError(401, 'Войдите в кабинет');
  const now = Date.now();
  const hits = (sttHits.get(user.id) || []).filter((t) => now - t < 60_000);
  if (hits.length >= 20) throw new HttpError(429, 'Слишком много голосовых подряд — подождите минуту');
  hits.push(now);
  sttHits.set(user.id, hits);
  try {
    return { text: await stt.recognize(buf) };
  } catch (e) {
    throw new HttpError(e.status || 502, e.message);
  }
});

// ---------- личный кабинет: избранное, настройки, удаление аккаунта ----------
function meFrom(db, req) {
  const user = auth.userFromRequest(db, req);
  if (!user) throw new HttpError(401, 'Войдите в кабинет');
  hiring.ensure(db);
  if (!Array.isArray(db.favorites)) db.favorites = [];
  return user;
}
const FAV_KIND = { executor: 'opening', business: 'resume' };

// Избранное: исполнитель сохраняет вакансии и стажировки, бизнес — кандидатов
route('GET', /^\/api\/favorites$/, async (req) => {
  const db = store.get();
  const user = meFrom(db, req);
  // у каждой роли своё избранное: вакансии исполнителя не попадают к бизнесу и наоборот
  const mine = db.favorites.filter((f) => f.userId === user.id && f.kind === FAV_KIND[user.role]);
  if (user.role === 'executor') {
    const r = resume.getOrCreate(db, user, store.newId);
    const ids = new Set(mine.map((f) => f.id));
    const live = talent.matchOpenings(db, r, user).filter((o) => ids.has(o.id));
    const closed = db.openings.filter((o) => ids.has(o.id) && o.status !== 'published').map((o) => ({ ...talent.publicOpening(o), closed: true }));
    return { kind: 'opening', openings: [...live, ...closed] };
  }
  const cards = mine
    .map((f) => {
      const r = db.resumes.find((x) => x.id === f.id);
      const u = r && talent.candidateUser(db, r);
      return r && u ? talent.candidateCard(db, r, u, user.id) : null;
    })
    .filter(Boolean);
  return { kind: 'resume', candidates: cards };
});

route('POST', /^\/api\/favorites$/, async (req) => {
  const body = await readBody(req);
  const db = store.get();
  const user = meFrom(db, req);
  const kind = FAV_KIND[user.role];
  const id = str(body.id, 60);
  if (!kind) throw new HttpError(403, 'Избранное доступно бизнесу и исполнителям');
  const exists = kind === 'opening' ? db.openings.some((o) => o.id === id && o.ownerId !== user.id) : db.resumes.some((r) => r.id === id && r.userId !== user.id);
  if (!exists) throw new HttpError(404, kind === 'opening' ? 'Вакансия не найдена' : 'Кандидат не найден');
  db.favorites = db.favorites.filter((f) => !(f.userId === user.id && f.id === id));
  if (body.on !== false) db.favorites.push({ userId: user.id, kind, id, at: new Date().toISOString() });
  store.save();
  return { id, on: body.on !== false };
});

// Переключение роли внутри одного аккаунта: «Я бизнес» ⇄ «Я исполнитель».
// Данные обеих ролей остаются и не смешиваются; доступ сервер везде проверяет по текущей роли.
// Первый вход в роль исполнителя — с датой рождения (с 16 лет), бизнеса — с названием компании (необязательно).
route('POST', /^\/api\/me\/role$/, async (req) => {
  const body = await readBody(req);
  const db = store.get();
  const user = meFrom(db, req);
  const r = roles.switchRole(user, body, { checkBirthDate: youth.checkBirthDate });
  if (r.changed) store.save();
  return { user: auth.publicUser(user), changed: r.changed, first: r.first };
});

// Настройки: имя, компания, регион, дата рождения (исполнителю)
route('PUT', /^\/api\/me\/profile$/, async (req) => {
  const body = await readBody(req);
  const db = store.get();
  const user = meFrom(db, req);
  const name = str(body.name, 80).replace(/\s+/g, ' ');
  if (name.length < 2) throw new HttpError(400, 'Укажите имя — хотя бы 2 символа');
  const place = require('./public/regions.js').find(String(body.country ?? ''), String(body.region ?? ''));
  if (!place) throw new HttpError(400, 'Выберите регион из списка');
  if (user.role === 'executor') {
    const b = youth.checkBirthDate(body.birthDate);
    if (b.error) throw new HttpError(400, b.error);
    user.birthDate = b.value;
  }
  user.name = name;
  user.company = user.role === 'business' ? str(body.company, 120) : user.company;
  user.country = place.country;
  user.region = place.name;
  store.save();
  return { user: auth.publicUser(user) };
});

route('POST', /^\/api\/me\/password$/, async (req, _m, res) => {
  const body = await readBody(req);
  const db = store.get();
  const user = meFrom(db, req);
  if (!auth.verifyPassword(String(body.current ?? ''), user.passwordHash)) throw new HttpError(400, 'Текущий пароль указан неверно');
  try {
    auth.resetPassword(db, user, body.next); // заодно закрывает все сессии
  } catch (e) {
    throw new HttpError(400, e.message);
  }
  return signIn(req, res, db, user); // новая сессия на этом устройстве, остальные закрыты
});

// Двухфакторная защита: приложение-аутентификатор (TOTP)
route('GET', /^\/api\/me\/2fa$/, async (req) => {
  const db = store.get();
  const user = meFrom(db, req);
  return { enabled: Boolean(user.totpEnabled), setupAt: user.totpSetupAt || null };
});

route('POST', /^\/api\/me\/2fa\/setup$/, async (req) => {
  const db = store.get();
  const user = meFrom(db, req);
  if (user.totpEnabled) throw new HttpError(400, 'Защита уже включена — сначала отключите её');
  const secret = totp.generateSecret();
  user.totpPendingSecret = secret; // активируется только после подтверждения кодом
  store.save();
  return { secret, otpauth: totp.keyUri(user.email, 'К делу', secret) };
});

route('POST', /^\/api\/me\/2fa\/verify$/, async (req) => {
  auth.checkRate(req);
  const body = await readBody(req);
  const db = store.get();
  const user = meFrom(db, req);
  if (!user.totpPendingSecret) throw new HttpError(400, 'Сначала нажмите «Подключить приложение»');
  const step = totp.verify(body.code, user.totpPendingSecret);
  if (step === null) {
    auth.noteFail(req);
    throw new HttpError(400, 'Неверный код. Проверьте, что время на телефоне выставлено автоматически');
  }
  auth.noteSuccess(req);
  Object.assign(user, { totpSecret: user.totpPendingSecret, totpEnabled: true, totpSetupAt: new Date().toISOString(), totpLastStep: step });
  delete user.totpPendingSecret;
  store.save();
  return { enabled: true, user: auth.publicUser(user) };
});

route('POST', /^\/api\/me\/2fa\/disable$/, async (req) => {
  auth.checkRate(req);
  const body = await readBody(req);
  const db = store.get();
  const user = meFrom(db, req);
  if (!auth.verifyPassword(String(body.password ?? ''), user.passwordHash)) {
    auth.noteFail(req);
    throw new HttpError(400, 'Пароль указан неверно');
  }
  auth.noteSuccess(req);
  for (const k of ['totpSecret', 'totpEnabled', 'totpSetupAt', 'totpLastStep', 'totpPendingSecret']) delete user[k];
  store.save();
  return { enabled: false, user: auth.publicUser(user) };
});

// Удаление аккаунта со всеми данными (152-ФЗ): резюме, файлы, анкета, вакансии, переписка
route('POST', /^\/api\/me\/delete$/, async (req, _m, res) => {
  const body = await readBody(req);
  const db = store.get();
  const user = meFrom(db, req);
  if (!auth.verifyPassword(String(body.password ?? ''), user.passwordHash)) throw new HttpError(400, 'Пароль указан неверно');
  const myResumes = new Set((db.resumes || []).filter((r) => r.userId === user.id).map((r) => r.id));
  const myOpenings = new Set((db.openings || []).filter((o) => o.ownerId === user.id).map((o) => o.id));
  db.users = db.users.filter((u) => u.id !== user.id);
  db.sessions = db.sessions.filter((s) => s.userId !== user.id);
  db.authCodes = (db.authCodes || []).filter((c) => c.userId !== user.id);
  db.resumes = (db.resumes || []).filter((r) => r.userId !== user.id);
  db.businessProfiles = (db.businessProfiles || []).filter((p) => p.userId !== user.id);
  db.openings = (db.openings || []).filter((o) => o.ownerId !== user.id);
  db.invitations = (db.invitations || []).filter((i) => i.businessId !== user.id && !myResumes.has(i.resumeId) && !myOpenings.has(i.openingId));
  db.favorites = (db.favorites || []).filter((f) => f.userId !== user.id && !myResumes.has(f.id) && !myOpenings.has(f.id));
  db.assistantChats = (db.assistantChats || []).filter((c) => c.userId !== user.id);
  db.verifiedOffers = (db.verifiedOffers || []).filter((o) => o.userId !== user.id);
  db.projects =(db.projects || []).filter((p) => p.ownerId !== user.id);
  db.projectChats = (db.projectChats || []).filter((c) => c.userId !== user.id);
  if (/^usr-[\w-]+$/.test(user.id)) fs.rmSync(userFilesDir(user.id), { recursive: true, force: true });
  store.save();
  res.setHeader('Set-Cookie', auth.clearCookie(req));
  return { deleted: true };
});

// ---------- подбор специалистов: бизнес ----------
function businessFrom(db, req) {
  const user = auth.userFromRequest(db, req);
  if (!user) throw new HttpError(401, 'Войдите в кабинет');
  if (user.role !== 'business') throw new HttpError(403, 'Подбор специалистов — для бизнеса. Исполнителям — раздел «Вакансии и стажировки».');
  hiring.ensure(db);
  return user;
}

function hireOverview(db, user) {
  const profile = db.businessProfiles.find((p) => p.userId === user.id) || null;
  const openings = db.openings.filter((o) => o.ownerId === user.id).reverse();
  const inbox = db.invitations
    .filter((i) => i.businessId === user.id)
    .reverse()
    .map((i) => {
      const r = db.resumes.find((x) => x.id === i.resumeId);
      const u = r && talent.candidateUser(db, r);
      return { ...i, candidate: r && u ? talent.candidateCard(db, r, u, user.id) : null };
    });
  return { profile, openings, inbox, levels: hiring.LEVELS, defaults: { company: user.company || '', region: user.region || '' } };
}

route('GET', /^\/api\/hire$/, async (req) => {
  const db = store.get();
  return hireOverview(db, businessFrom(db, req));
});

// Анкета бизнеса: короткие ответы → GigaChat составляет анкету
route('POST', /^\/api\/hire\/profile$/, async (req) => {
  const body = await readBody(req);
  const db = store.get();
  const user = businessFrom(db, req);
  await hiring.buildProfile(db, user, {
    company: body.company,
    industry: body.industry,
    size: body.size,
    systems: str(body.systems, 300),
    about: str(body.about, 800),
    canHostInterns: body.canHostInterns === true,
    mentor: body.mentor === true,
    payBand: body.payBand,
    workplace: body.workplace,
    okved: str(body.okved, 200),
  });
  store.save();
  return hireOverview(db, user);
});

// «Кто вам нужен» своими словами: черновик вакансии + сразу подходящие резюме
route('POST', /^\/api\/hire\/request$/, async (req) => {
  const body = await readBody(req);
  const text = str(body.text, 800);
  if (text.length < 10) throw new HttpError(400, 'Опишите задачу хотя бы парой предложений');
  const db = store.get();
  const user = businessFrom(db, req);
  const profile = db.businessProfiles.find((p) => p.userId === user.id) || null;
  const { opening, source } = await hiring.draftOpening(profile, text);
  const draft = { ...opening, company: profile?.company || user.company || user.name, region: profile?.region || user.region || '' };
  const m = await talent.matchResumes(db, draft, user.id);
  return { draft, draftSource: source, candidates: m.candidates, matchSource: m.source };
});

route('POST', /^\/api\/hire\/openings$/, async (req) => {
  const body = await readBody(req);
  const db = store.get();
  const user = businessFrom(db, req);
  const profile = db.businessProfiles.find((p) => p.userId === user.id) || null;
  const o = hiring.createOpening(db, user, profile, body.opening || {}, store.newId, { publish: body.publish === true });
  store.save();
  return { opening: o, ...hireOverview(db, user) };
});

route('POST', /^\/api\/hire\/openings\/([\w-]+)\/(publish|close)$/, async (req, [id, action]) => {
  const db = store.get();
  const user = businessFrom(db, req);
  const o = db.openings.find((x) => x.id === id && x.ownerId === user.id);
  if (!o) throw new HttpError(404, 'Вакансия не найдена');
  o.status = action === 'publish' ? 'published' : 'closed';
  store.save();
  return hireOverview(db, user);
});

route('GET', /^\/api\/hire\/openings\/([\w-]+)\/candidates$/, async (req, [id]) => {
  const db = store.get();
  const user = businessFrom(db, req);
  const o = db.openings.find((x) => x.id === id && x.ownerId === user.id);
  if (!o) throw new HttpError(404, 'Вакансия не найдена');
  const m = await talent.matchResumes(db, o, user.id);
  return { opening: o, candidates: m.candidates, source: m.source };
});

route('POST', /^\/api\/hire\/invite$/, async (req) => {
  const body = await readBody(req);
  const db = store.get();
  const user = businessFrom(db, req);
  const profile = db.businessProfiles.find((p) => p.userId === user.id);
  const inv = hiring.invite(db, { ...user, company: profile?.company || user.company }, { resumeId: str(body.resumeId, 60), openingId: str(body.openingId, 60) || null, message: body.message }, store.newId);
  store.save();
  return { invitation: inv };
});

// ---------- подбор: специалист ----------
function talentContext(db, req) {
  const user = executorFrom(db, req);
  hiring.ensure(db);
  const r = resume.getOrCreate(db, user, store.newId);
  return { user, r };
}

route('GET', /^\/api\/talent\/openings$/, async (req) => {
  const db = store.get();
  const { user, r } = talentContext(db, req);
  const comp = resume.completeness(r);
  return { openings: talent.matchOpenings(db, r, user), young: youth.isYoung(user), resumeReady: Boolean(r.personal?.position) && comp.count >= 3, completeness: comp };
});

route('POST', /^\/api\/talent\/apply$/, async (req) => {
  const body = await readBody(req);
  const db = store.get();
  const { user, r } = talentContext(db, req);
  if (!r.personal?.position || resume.completeness(r).count < 3) throw new HttpError(400, 'Сначала заполните резюме: должность и хотя бы три блока');
  const inv = hiring.apply(db, user, r, { openingId: str(body.openingId, 60), message: body.message }, store.newId);
  store.save();
  return { invitation: inv };
});

route('GET', /^\/api\/talent\/invitations$/, async (req) => {
  const db = store.get();
  const { r } = talentContext(db, req);
  const list = db.invitations
    .filter((i) => i.resumeId === r.id)
    .reverse()
    .map((i) => {
      const o = i.openingId ? db.openings.find((x) => x.id === i.openingId) : null;
      const profile = db.businessProfiles.find((p) => p.userId === i.businessId);
      const biz = (db.users || []).find((u) => u.id === i.businessId);
      // контакты бизнеса специалист видит после принятия приглашения или своего отклика
      const open = i.status === 'accepted' || i.from === 'specialist';
      return {
        ...i,
        opening: o ? talent.publicOpening(o) : null,
        business: { company: i.company, industry: profile?.industry || '', region: profile?.region || biz?.region || '', summary: profile?.summary || '', email: open && biz ? biz.email : null },
      };
    });
  return { invitations: list };
});

route('POST', /^\/api\/talent\/invitations\/([\w-]+)\/(accept|decline)$/, async (req, [id, action]) => {
  const db = store.get();
  const { user, r } = talentContext(db, req);
  hiring.respond(db, user, r, id, action);
  store.save();
  return { ok: true };
});

// ---------- кейс-чемпионат: конкурс прототипов (lib/contests.js, docs/contest.md) ----------
require('./lib/contests-routes').register({ route, readBody, HttpError });

route('POST', /^\/api\/reset$/, async () => {
  // сброс данных — только в режиме разработки с демо-данными; на рабочем сайте его нет
  if (!config.demoData) throw new HttpError(404, 'Не найдено');
  store.reset();
  return { ok: true };
});

// ---------- статика ----------
function serveStatic(req, res, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400);
    return res.end();
  }
  let file = path.normalize(path.join(PUBLIC_DIR, decoded));
  if (file !== PUBLIC_DIR && !file.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403);
    return res.end();
  }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(PUBLIC_DIR, 'index.html');
  // Страницы, скрипты и стили браузер перепроверяет при каждом открытии (no-cache + Last-Modified):
  // после выкладки он сразу берёт новые файлы, иначе старый скрипт ломается о новый сервер.
  // Картинки и шрифты меняются редко — кэшируем на сутки.
  const ext = path.extname(file);
  const mtime = fs.statSync(file).mtime;
  mtime.setMilliseconds(0);
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Last-Modified': mtime.toUTCString(),
    'Cache-Control': ['.html', '.js', '.css', '.json', '.webmanifest'].includes(ext) ? 'no-cache' : 'public, max-age=86400',
  };
  const since = Date.parse(req.headers['if-modified-since'] || '');
  if (Number.isFinite(since) && since >= mtime.getTime()) {
    res.writeHead(304, headers);
    return res.end();
  }
  // Запросы по частям (Range): без них видео-фоны не играют в Safari и не перематываются
  const size = fs.statSync(file).size;
  headers['Accept-Ranges'] = 'bytes';
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || '').trim());
  if (range && (range[1] || range[2])) {
    const start = range[1] === '' ? Math.max(0, size - Number(range[2])) : Number(range[1]);
    const end = range[1] !== '' && range[2] !== '' ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start >= size || start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` });
      return res.end();
    }
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...headers, 'Content-Length': size });
  fs.createReadStream(file).pipe(res);
}

function createServer() {
  return http.createServer(async (req, res) => {
    let pathname;
    try {
      ({ pathname } = new URL(req.url, 'http://localhost'));
      if (!pathname.startsWith('/api/')) return serveStatic(req, res, pathname);
    } catch (e) {
      console.error(e);
      if (!res.headersSent) res.writeHead(400);
      return res.end();
    }
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = pathname.match(r.pattern);
      if (!m) continue;
      try {
        const out = await r.handler(req, m.slice(1), res);
        if (out === SENT) return;
        return send(res, 200, out);
      } catch (e) {
        const status = e.status || 500;
        if (status >= 500) console.error(e);
        // текст HttpError (в т. ч. 502/503) написан для пользователя; прочие сбои — без подробностей
        const shown = status < 500 || e instanceof HttpError;
        return send(res, status, shown ? { error: e.message, ...(e.extra || {}) } : { error: 'Внутренняя ошибка сервера' });
      }
    }
    send(res, 404, { error: 'Не найдено' });
  });
}

if (require.main === module) {
  store.get(); // создаёт data/db.json из сидов при первом запуске
  createServer().listen(config.port, () => {
    console.log(`«К делу» MVP: http://localhost:${config.port}`);
    console.log(
      config.aiProvider === 'yandex'
        ? `AI: Alice AI (${config.yandex.baseUrl}, модель ${config.yandex.model})`
        : config.aiProvider === 'gigachat'
          ? `AI: GigaChat (${config.gigachat.baseUrl}, модель ${config.gigachat.model})`
          : 'AI: без сети (задайте YANDEX_API_KEY и YANDEX_FOLDER_ID)'
    );
  });
}

module.exports = { createServer };
