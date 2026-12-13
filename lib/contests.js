'use strict';
// Кейс-чемпионат на задачу бизнеса: конкурс прототипов на данных бизнеса.
// Статусы: draft → inviting → open → judging → closed; fallback — конкурс не состоялся, задача ушла в обычный подбор.
// Принцип платформы: цифры, места и деньги считает код; модель только выполняет сценарий участника.
// Крона нет: дедлайны проверяет tick() при каждом обращении к конкурсу (ленивое закрытие).
const crypto = require('crypto');
const llm = require('./ai');
const config = require('./config');
const talent = require('./talent');
const hiring = require('./hiring');
const { scoreExecutor } = require('./matching');
const pilots = require('./pilots');
const resume = require('./resume');
const youth = require('./youth');
const roles = require('./roles');
const relations = require('./relations');
const { TYPES, DEFAULT_CATEGORIES, anonymize, demoExamples } = require('./contest-types');

// ---------- константы ----------
const HOUR = 3600_000;
const MIN_HOURS = 24; // меньше суток прототип на реальных данных не сделать
const MAX_HOURS = 14 * 24;
const DURATION_PRESETS = [
  { hours: 24, label: '24 ч' },
  { hours: 48, label: '48 ч' },
  { hours: 72, label: '72 ч' },
  { hours: 168, label: '7 дней' },
];
const FEE_MIN = 3000;
const FEE_MAX = 5000;
const EXAMPLES_MIN = 30;
const EXAMPLES_MAX = 50;
const SHORTLIST_MIN = 2;
const SHORTLIST_MAX = 3;
const SUBMITS_PER_DAY = 3; // скользящие 24 часа
const INVITE_HOURS = 24; // столько участники отвечают на приглашение; дальше — автостарт или обычный подбор
const SPLIT = { open: 0.3, hidden: 0.35 }; // остальное — финальные
const WEIGHTS = {
  accuracy: { label: 'Важнее точность', a: 0.7, s: 0.15, c: 0.15 },
  price: { label: 'Важнее цена', a: 0.5, s: 0.1, c: 0.4 },
  balanced: { label: 'Сбалансированно', a: 0.6, s: 0.2, c: 0.2 },
};
// Шкалы баллов — абсолютные, чтобы балл участника не менялся от чужих отправок.
const SPEED_CAP_SEC = 20; // 0 с на документ → 1, 20 с и дольше → 0
const COST_CAP_RUB = 50; // ₽ на 100 документов: 0 → 1, 50 ₽ и дороже → 0
const RUB_PER_1K_TOKENS = 0.4; // оценка цены токенов модели
const CHARS_PER_TOKEN = 3;
const RUN_CONCURRENCY = 4;
const SAMPLE_ANSWERS = 3; // столько примеров ответов на финальных данных видит бизнес
// Защита от «пустых» решений: ниже порога точности решение не засчитывается — без места, оплаты участия
// и записи «финалист». Во время таймера порог проверяется на скрытых данных, итог — на финальных.
const MIN_ACCURACY = 0.3;
const JUDGING_DAYS = 7; // столько бизнес выбирает победителя; дальше конкурс закрывается без победителя
const ALIASES = ['Ель', 'Сосна', 'Кедр', 'Пихта', 'Липа', 'Клён', 'Дуб', 'Ясень', 'Рябина', 'Берёза'];
const PAID_PILOT = ['paid_escrow', 'in_progress', 'submitted', 'accepted', 'disputed'];

const STATUS_LABELS = {
  draft: 'Черновик',
  inviting: 'Приглашения отправлены',
  open: 'Идёт конкурс',
  judging: 'Выбор победителя',
  closed: 'Завершён',
  fallback: 'Ушёл в обычный подбор',
};

class ContestError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
const fail = (msg, status) => {
  throw new ContestError(msg, status);
};
const str = (v, max) => String(v ?? '').trim().slice(0, max);
const iso = (ms) => new Date(ms).toISOString();
const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

function ensure(db) {
  if (!Array.isArray(db.contests)) db.contests = [];
  if (!Array.isArray(db.contestBadges)) db.contestBadges = [];
  if (!Array.isArray(db.ledger)) db.ledger = [];
  if (!Array.isArray(db.executors)) db.executors = [];
}

// ---------- проверки параметров ----------
function validateDuration(v) {
  const h = Number(v);
  if (v === null || v === undefined || v === '' || !Number.isFinite(h) || !Number.isInteger(h)) fail('Укажите время конкурса целым числом часов');
  if (h < MIN_HOURS) fail(`Время конкурса — не меньше ${MIN_HOURS} часов: за меньший срок прототип на реальных данных не сделать`);
  if (h > MAX_HOURS) fail(`Время конкурса — не больше ${MAX_HOURS / 24} дней`);
  return h;
}
function validateFee(v) {
  const f = Math.round(Number(v));
  if (!Number.isFinite(f) || f < FEE_MIN || f > FEE_MAX) fail(`Оплата участия — от ${FEE_MIN.toLocaleString('ru-RU')} до ${FEE_MAX.toLocaleString('ru-RU')} ₽ каждому финалисту`);
  return f;
}
function typeOf(c) {
  return TYPES[c.type];
}
function categoriesOf(c) {
  return c.type === 'requests_classify' ? (c.categories?.length ? c.categories : DEFAULT_CATEGORIES) : null;
}

function applySettings(c, body, { partial }) {
  if (!partial || body.title !== undefined) {
    c.title = str(body.title, 120);
    if (!c.title) fail('Назовите задачу');
  }
  if (!partial || body.task !== undefined) c.task = str(body.task, 2000);
  if (!partial || body.type !== undefined) {
    if (!TYPES[body.type]) fail('Тип задачи: распознавание накладных или разбор заявок');
    if (partial && c.examples.length && body.type !== c.type) fail('Тип задачи нельзя сменить после загрузки примеров');
    c.type = body.type;
  }
  if (!partial || body.weights !== undefined) {
    const w = body.weights ?? 'balanced';
    if (!WEIGHTS[w]) fail('Неизвестный пресет весов');
    c.weights = w;
  }
  if (!partial || body.durationHours !== undefined) c.durationHours = validateDuration(body.durationHours);
  if (!partial || body.fee !== undefined) c.fee = validateFee(body.fee ?? FEE_MIN);
  if (body.categories !== undefined && c.type === 'requests_classify') {
    const list = (Array.isArray(body.categories) ? body.categories : String(body.categories).split(','))
      .map((x) => str(x, 40))
      .filter(Boolean);
    const uniq = [...new Set(list)].slice(0, 10);
    if (uniq.length < 2) fail('Нужно хотя бы две категории заявок');
    c.categories = uniq;
  }
}

function create(db, owner, body, newId, now = Date.now()) {
  ensure(db);
  const c = {
    id: newId('ct'),
    ownerId: owner.id,
    company: str(owner.company, 120) || owner.name || 'Компания',
    projectId: str(body.projectId, 60) || null,
    status: 'draft',
    examples: [],
    goldConfirmed: false,
    labelSource: null,
    participants: [],
    submissions: [],
    winner: null,
    fallback: null,
    seed: crypto.randomBytes(6).toString('hex'),
    history: [{ status: 'draft', at: iso(now), note: 'Черновик конкурса' }],
    createdAt: iso(now),
    updatedAt: iso(now),
  };
  applySettings(c, body, { partial: false });
  if (c.type === 'requests_classify' && !c.categories) c.categories = [...DEFAULT_CATEGORIES];
  db.contests.push(c);
  return c;
}

function update(c, body, now = Date.now()) {
  if (c.status !== 'draft') fail('Параметры меняются только в черновике — до приглашений', 409);
  applySettings(c, body, { partial: true });
  c.updatedAt = iso(now);
  return c;
}

// ---------- данные бизнеса ----------
// Примеры: текст через строку «---» или массив строк. Обезличиваем сразу при загрузке.
function parseExamples(raw) {
  if (Array.isArray(raw)) return raw.map((x) => String(typeof x === 'object' && x ? x.text ?? '' : x ?? ''));
  return String(raw ?? '').split(/^\s*-{3,}\s*$/m);
}

let labelImpl = null; // подмена в тестах
let runImpl = null;
function _setLabelImpl(fn) {
  labelImpl = fn;
}
function _setRunImpl(fn) {
  runImpl = fn;
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k], k);
      }
    }),
  );
  return out;
}

function pickFields(c, obj) {
  const T = typeOf(c);
  const out = {};
  for (const f of T.fields) {
    const v = obj && typeof obj === 'object' ? obj[f.key] : undefined;
    out[f.key] = v === undefined || v === null ? '' : typeof v === 'number' || typeof v === 'boolean' ? v : String(v).slice(0, 200);
  }
  return out;
}

// ИИ предразмечает эталон; без ИИ — правила. Владелец подтверждает.
async function preLabel(c, text) {
  const T = typeOf(c);
  const cats = categoriesOf(c);
  const rules = () => T.rules(text, cats || undefined);
  if (labelImpl) return { label: await labelImpl(text, c), source: 'test' };
  if (!llm.isEnabled()) return { label: rules(), source: 'rules' };
  try {
    const prompt = typeof T.labelPrompt === 'function' ? T.labelPrompt(cats) : T.labelPrompt;
    const ai = await llm.chatJson([{ role: 'system', content: prompt }, { role: 'user', content: T.mask(text) }], { temperature: 0, maxTokens: 300 });
    return { label: ai && typeof ai === 'object' && !Array.isArray(ai) ? ai : rules(), source: 'ai' };
  } catch (e) {
    console.warn('[contests] предразметка:', e.message);
    return { label: rules(), source: 'rules' };
  }
}

async function setExamples(c, body, newId, now = Date.now()) {
  if (c.status !== 'draft') fail('Примеры меняются только в черновике', 409);
  const texts = (body.demo ? demoExamples(c.type, 36).map((x) => x.text) : parseExamples(body.text ?? body.examples))
    .map((t) => anonymize(t).trim().slice(0, 4000))
    .filter((t) => t.length >= 10);
  if (texts.length < EXAMPLES_MIN) fail(`Нужно от ${EXAMPLES_MIN} до ${EXAMPLES_MAX} примеров, сейчас ${texts.length}. Разделяйте документы строкой «---».`);
  if (texts.length > EXAMPLES_MAX) fail(`Не больше ${EXAMPLES_MAX} примеров, сейчас ${texts.length}`);
  const labeled = await pool(texts, RUN_CONCURRENCY, (t) => preLabel(c, t));
  c.examples = texts.map((text, i) => ({ id: newId('cx'), text, label: pickFields(c, labeled[i].label), gold: null, set: null }));
  c.labelSource = labeled.some((x) => x.source === 'ai') ? 'ai' : labeled[0]?.source || 'rules';
  c.goldConfirmed = false;
  c.updatedAt = iso(now);
  return c;
}

// Детерминированное перемешивание по «соли» конкурса: 30% открытых, 35% скрытых, 35% финальных.
function splitData(ids, seed) {
  const h = (id) => crypto.createHash('sha256').update(`${seed}:${id}`).digest('hex');
  const order = [...ids].sort((a, b) => (h(a) < h(b) ? -1 : h(a) > h(b) ? 1 : 0));
  const nOpen = Math.round(ids.length * SPLIT.open);
  const nHidden = Math.round(ids.length * SPLIT.hidden);
  return { open: order.slice(0, nOpen), hidden: order.slice(nOpen, nOpen + nHidden), final: order.slice(nOpen + nHidden) };
}

function confirmGold(c, labels, now = Date.now()) {
  if (c.status !== 'draft') fail('Эталон меняется только в черновике', 409);
  if (!c.examples.length) fail('Сначала загрузите примеры');
  const given = labels && typeof labels === 'object' ? labels : {};
  for (const ex of c.examples) {
    const src = given[ex.id] && typeof given[ex.id] === 'object' ? { ...ex.label, ...given[ex.id] } : ex.label;
    ex.gold = pickFields(c, src);
  }
  const empty = c.examples.filter((ex) => typeOf(c).fields.every((f) => ex.gold[f.key] === ''));
  if (empty.length) fail(`В ${empty.length} пример(ах) эталон пуст — заполните поля или удалите такие примеры`);
  const parts = splitData(c.examples.map((x) => x.id), c.seed);
  for (const [set, ids] of Object.entries(parts)) for (const id of ids) c.examples.find((x) => x.id === id).set = set;
  c.goldConfirmed = true;
  c.updatedAt = iso(now);
  return c;
}

// ---------- короткий список ----------
function pseudoOpening(db, c) {
  const T = typeOf(c);
  const profile = (db.businessProfiles || []).find((p) => p.userId === c.ownerId);
  return {
    type: 'vacancy',
    paid: true,
    pay: null,
    title: `Прототип: ${T.label.toLowerCase()}`,
    tasks: [c.task || T.hint, T.hint].filter(Boolean),
    skills: T.skills,
    workplace: 'remote',
    region: profile?.region || '',
    company: c.company,
  };
}

async function shortlist(db, c, { withAi = true, now = Date.now() } = {}) {
  hiring.ensure(db);
  const m = await talent.matchResumes(db, pseudoOpening(db, c), c.ownerId, { limit: 8, now, withAi });
  const T = typeOf(c);
  const report = { brief: { tags: T.tags }, industry: '', pilot: { price: 10_000 } };
  const candidates = m.candidates.map((card) => {
    const r = db.resumes.find((x) => x.id === card.resumeId);
    const reasons = [...(card.reasons || [])];
    // исполнитель, уже прошедший пилот на платформе, — подтверждённые кейсы из каталога (lib/matching.js)
    const ex = r && db.executors.find((e) => e.userId && e.userId === r.userId);
    if (ex) reasons.push(...scoreExecutor(ex, report, db.cases).reasons.filter((x) => /кейс/i.test(x)));
    if (card.young) reasons.push('Молодой специалист — может участвовать в паре «стажёр + наставник»');
    const invited = c.participants.find((p) => p.resumeId === card.resumeId);
    const rel = r ? relations.related(db, c.ownerId, r.userId) : [];
    return {
      // связанный аккаунт: общий телефон/почта — пригласить нельзя, общая сеть — пометка
      related: rel.length ? { blocked: relations.isHard(rel), label: relations.describe(rel) } : null,
      resumeId: card.resumeId,
      name: card.name,
      position: card.position,
      young: card.young,
      region: card.region,
      skills: card.skills,
      score: card.score,
      why: card.why || null,
      reasons,
      gaps: card.gaps || [],
      demo: card.demo,
      invited: invited ? invited.status : null,
    };
  });
  return { candidates, source: m.source };
}

// ---------- приглашения и старт ----------
function invite(db, c, resumeIds, now = Date.now()) {
  if (c.status !== 'draft') fail('Приглашения уже отправлены', 409);
  if (!c.goldConfirmed) fail('Сначала подтвердите эталон на примерах');
  const ids = [...new Set((Array.isArray(resumeIds) ? resumeIds : []).map((x) => str(x, 60)))];
  if (ids.length < SHORTLIST_MIN || ids.length > SHORTLIST_MAX) fail(`В коротком списке ${SHORTLIST_MIN}–${SHORTLIST_MAX} участника`);
  const people = ids.map((id) => {
    const r = (db.resumes || []).find((x) => x.id === id);
    const u = r && talent.candidateUser(db, r);
    // человек может сейчас быть в роли бизнеса — его резюме всё равно в подборе (lib/roles.js)
    if (!r || !u || !roles.hasRole(u, 'executor')) fail('Кандидат не найден', 404);
    if (r.userId === c.ownerId) fail('Нельзя пригласить себя');
    // связанный аккаунт (общий телефон или почта) — результат конкурса не был бы независимым
    const rel = relations.related(db, c.ownerId, r.userId);
    if (relations.isHard(rel)) fail(`Нельзя пригласить связанный с вами аккаунт (${relations.describe(rel.filter((x) => x !== 'network'))}): результат конкурса должен быть независимым`, 409);
    return { r, u, rel };
  });
  if (new Set(people.map((p) => p.r.userId)).size !== people.length) fail('Один человек — одно место в конкурсе');
  const aliases = [...ALIASES].sort((a, b) => (hash(c.seed + a) < hash(c.seed + b) ? -1 : 1));
  c.participants = people.map(({ r, u, rel }, i) => ({
    ...(rel.length ? { related: rel } : {}), // вход из одной сети: можно, но победа не даст «Подтверждено платформой»
    userId: r.userId,
    resumeId: r.id,
    name: `${r.personal?.firstName || 'Кандидат'}${r.personal?.lastName ? ` ${r.personal.lastName[0]}.` : ''}`,
    alias: `Команда ${aliases[i]}`,
    young: youth.isYoung(u, now),
    demo: r.demo === true,
    status: r.demo && config.demoData ? 'accepted' : 'invited', // демо-кандидаты без аккаунта соглашаются сразу
    invitedAt: iso(now),
    respondedAt: r.demo ? iso(now) : null,
    mentor: '',
    consentReveal: false,
  }));
  c.status = 'inviting';
  c.invitedAt = iso(now);
  c.startsAt = iso(now + INVITE_HOURS * HOUR);
  c.history.push({ status: 'inviting', at: iso(now), note: `Приглашены: ${c.participants.length}` });
  c.updatedAt = iso(now);
  return c;
}
function hash(s) {
  return crypto.createHash('md5').update(s).digest('hex');
}

function respond(c, userId, action, body = {}, now = Date.now()) {
  const p = c.participants.find((x) => x.userId === userId);
  if (!p) fail('Конкурс не найден', 404);
  if (c.status !== 'inviting') fail('Приглашение уже не действует', 409);
  if (p.status !== 'invited') fail('Вы уже ответили на приглашение', 409);
  if (!['accept', 'decline'].includes(action)) fail('Неизвестное действие');
  p.status = action === 'accept' ? 'accepted' : 'declined';
  p.respondedAt = iso(now);
  if (action === 'accept') p.mentor = str(body.mentor, 120);
  c.updatedAt = iso(now);
  return p;
}

const accepted = (c) => c.participants.filter((p) => p.status === 'accepted');

function ledgerAdd(db, newId, c, type, amount, note, userId = null, now = Date.now()) {
  if (!amount) return;
  db.ledger.push({ id: newId('tx'), contestId: c.id, pilotId: null, userId, type, amount, note, at: iso(now) });
}
function escrowOf(db, c) {
  const entries = db.ledger.filter((l) => l.contestId === c.id);
  const sum = (t) => entries.filter((l) => l.type === t).reduce((s, l) => s + l.amount, 0);
  return { held: sum('escrow_hold'), paid: sum('payout'), refunded: sum('refund'), balance: pilots.ledgerBalance(entries), entries };
}

function toFallback(db, c, reason, newId, now) {
  c.status = 'fallback';
  const owner = (db.users || []).find((u) => u.id === c.ownerId) || { id: c.ownerId, company: c.company };
  let openingId = null;
  try {
    hiring.ensure(db);
    const profile = db.businessProfiles.find((p) => p.userId === c.ownerId);
    const T = typeOf(c);
    openingId = hiring.createOpening(db, owner, profile, { type: 'vacancy', title: c.title, tasks: [c.task || T.hint], skills: T.skills, workplace: 'remote' }, newId).id;
  } catch (e) {
    console.warn('[contests] обычный подбор:', e.message);
  }
  c.fallback = { reason, openingId, at: iso(now) };
  const left = escrowOf(db, c).balance;
  if (left > 0) ledgerAdd(db, newId, c, 'refund', left, 'Возврат бизнесу: конкурс не состоялся', null, now);
  c.history.push({ status: 'fallback', at: iso(now), note: reason });
  c.updatedAt = iso(now);
}

function open(db, c, newId, now) {
  const n = accepted(c).length;
  c.status = 'open';
  c.startedAt = iso(now);
  c.deadlineAt = iso(now + c.durationHours * HOUR);
  ledgerAdd(db, newId, c, 'escrow_hold', c.fee * n, `Оплата участия ${n} финалистов зарезервирована в эскроу (имитация)`, null, now);
  c.history.push({ status: 'open', at: iso(now), note: `Старт: ${n} участника, до ${c.deadlineAt}` });
  c.updatedAt = iso(now);
}

function start(db, c, newId, now = Date.now()) {
  if (c.status !== 'inviting') fail('Конкурс уже запущен или ещё не готов', 409);
  if (accepted(c).length < SHORTLIST_MIN) fail(`Для старта нужно ${SHORTLIST_MIN} участника, принявших приглашение. Если к сроку их не будет — задача уйдёт в обычный подбор.`, 409);
  open(db, c, newId, now);
  return c;
}

// ---------- прогон сценария ----------
function buildMessages(c, scenario, text) {
  const T = typeOf(c);
  const cats = categoriesOf(c);
  const keys = T.fields.map((f) => f.key).join(', ');
  return [
    {
      role: 'system',
      content:
        `${scenario.instruction}\n\n` +
        (cats ? `Допустимые категории: ${cats.join(', ')}.\n` : '') +
        `Ответь строго JSON-объектом с полями (${keys}) в формате: ${scenario.format}`,
    },
    { role: 'user', content: T.mask(text) },
  ];
}

// Офлайн-«модель»: правила, но только по полям, которые сценарий просит в формате ответа.
function offlineRun(c, scenario, text) {
  const T = typeOf(c);
  const all = T.rules(text, categoriesOf(c) || undefined);
  const out = {};
  for (const f of T.fields) if (scenario.format.includes(f.key)) out[f.key] = all[f.key];
  return out;
}

async function runDoc(c, scenario, doc) {
  const messages = buildMessages(c, scenario, doc.text);
  const t0 = Date.now();
  let pred = {};
  let error = null;
  try {
    if (runImpl) pred = await runImpl(messages, { contest: c, doc, scenario });
    else if (llm.isEnabled()) pred = await llm.chatJson(messages, { temperature: 0, maxTokens: 400 });
    else pred = offlineRun(c, scenario, doc.text);
  } catch (e) {
    error = e.message;
  }
  const ms = Date.now() - t0;
  pred = pickFields(c, pred && typeof pred === 'object' && !Array.isArray(pred) ? pred : {});
  const T = typeOf(c);
  const correct = T.fields.filter((f) => T.same(f.key, pred[f.key], doc.gold[f.key])).length;
  const chars = messages.reduce((s, m) => s + m.content.length, 0) + JSON.stringify(pred).length;
  return { docId: doc.id, pred, acc: correct / T.fields.length, ms, chars, error };
}

// Метрики набора — кодом: точность, секунды на документ, ₽ на 100 документов, балл по пресету бизнеса.
function metricsOf(results, weightsKey) {
  const n = results.length || 1;
  const accuracy = results.reduce((s, r) => s + r.acc, 0) / n;
  const secPerDoc = results.reduce((s, r) => s + r.ms, 0) / n / 1000;
  const rubPerDoc = (results.reduce((s, r) => s + r.chars, 0) / n / CHARS_PER_TOKEN / 1000) * RUB_PER_1K_TOKENS;
  return { accuracy: round(accuracy, 4), secPerDoc: round(secPerDoc, 2), rubPer100: round(rubPerDoc * 100, 2), score: scoreOf({ accuracy, secPerDoc, rubPer100: rubPerDoc * 100 }, weightsKey), docs: results.length, errors: results.filter((r) => r.error).length };
}
function scoreOf(m, weightsKey) {
  const w = WEIGHTS[weightsKey] || WEIGHTS.balanced;
  const speed = Math.max(0, Math.min(1, 1 - m.secPerDoc / SPEED_CAP_SEC));
  const cost = Math.max(0, Math.min(1, 1 - m.rubPer100 / COST_CAP_RUB));
  // скорость и цена — бонус к точности, а не замена ей: пустой ответ быстрый и дешёвый, но балл у него 0
  return round(100 * m.accuracy * (w.a + w.s * speed + w.c * cost), 2);
}
const passes = (m) => Boolean(m) && m.accuracy >= MIN_ACCURACY;

function attemptsInDay(c, userId, now) {
  return c.submissions.filter((s) => s.userId === userId && Date.parse(s.at) > now - 24 * HOUR);
}

const running = new Set(); // «конкурс:участник» — одна отправка за раз

async function submit(db, c, userId, body, newId, now = Date.now()) {
  const p = c.participants.find((x) => x.userId === userId);
  if (!p) fail('Конкурс не найден', 404);
  if (p.status !== 'accepted') fail('Сначала примите приглашение', 403);
  if (c.status !== 'open' || now >= Date.parse(c.deadlineAt)) fail('Приём решений закрыт', 409);
  const scenario = { instruction: str(body.instruction, 3000), format: str(body.format, 1000) };
  if (scenario.instruction.length < 10) fail('Опишите инструкцию для модели — хотя бы одно предложение');
  if (scenario.format.length < 2) fail('Укажите формат ответа — JSON с полями задачи');
  const key = `${c.id}:${userId}`;
  if (running.has(key)) fail('Предыдущее решение ещё проверяется', 409);
  const recent = attemptsInDay(c, userId, now);
  if (recent.length >= SUBMITS_PER_DAY) {
    const next = Math.min(...recent.map((s) => Date.parse(s.at))) + 24 * HOUR;
    throw Object.assign(new ContestError(`Не больше ${SUBMITS_PER_DAY} отправок в сутки. Следующая — ${new Date(next).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })} (МСК)`, 429), { extra: { nextAt: iso(next) } });
  }
  running.add(key);
  try {
    const hidden = c.examples.filter((x) => x.set === 'hidden');
    const final = c.examples.filter((x) => x.set === 'final');
    const results = await pool([...hidden, ...final], RUN_CONCURRENCY, (doc) => runDoc(c, scenario, doc));
    if (results.every((r) => r.error)) fail('Модель платформы сейчас недоступна — попытка не засчитана, попробуйте позже', 502);
    const rh = results.slice(0, hidden.length);
    const rf = results.slice(hidden.length);
    const sub = {
      id: newId('cs'),
      userId,
      at: iso(now),
      ...scenario,
      hidden: metricsOf(rh, c.weights),
      // финальные метрики считаются сразу, но до дедлайна не выходят из API (см. viewFor)
      final: metricsOf(rf, c.weights),
      samples: rf.slice(0, SAMPLE_ANSWERS).map((r) => ({ docId: r.docId, pred: r.pred })),
    };
    c.submissions.push(sub);
    c.updatedAt = iso(Date.now());
    return sub;
  } finally {
    running.delete(key);
  }
}

// ---------- таблицы ----------
// Зачётное решение участника — лучшее на скрытых данных (при равенстве — более раннее).
function countedOf(c, userId) {
  return c.submissions
    .filter((s) => s.userId === userId)
    .sort((a, b) => b.hidden.score - a.hidden.score || Date.parse(a.at) - Date.parse(b.at))[0] || null;
}
// Места получают только решения, прошедшие порог точности; ниже порога — в конце таблицы без места.
function ranking(c, set) {
  return accepted(c)
    .map((p) => {
      const best = countedOf(c, p.userId);
      return { p, best, qualified: passes(best?.[set]), attempts: c.submissions.filter((s) => s.userId === p.userId).length };
    })
    .sort((x, y) => {
      if (x.qualified !== y.qualified) return x.qualified ? -1 : 1;
      if (!x.best || !y.best) return (y.best ? 1 : 0) - (x.best ? 1 : 0);
      return y.best[set].score - x.best[set].score || Date.parse(x.best.at) - Date.parse(y.best.at);
    })
    .map((row, i) => ({ ...row, place: row.qualified ? i + 1 : null }));
}
const metricRow = (m) => (m ? { accuracy: m.accuracy, secPerDoc: m.secPerDoc, rubPer100: m.rubPer100, score: m.score } : { accuracy: null, secPerDoc: null, rubPer100: null, score: null });

// ---------- ленивые переходы по времени ----------
async function tick(db, c, newId, now = Date.now()) {
  if (c.status === 'inviting') {
    const acc = accepted(c).length;
    const pending = c.participants.filter((p) => p.status === 'invited').length;
    if (acc + pending < SHORTLIST_MIN) {
      toFallback(db, c, 'Приглашение приняли меньше двух участников — задача ушла в обычный подбор', newId, now);
      return true;
    }
    if (now >= Date.parse(c.startsAt)) {
      if (acc < SHORTLIST_MIN) toFallback(db, c, 'К старту приглашение приняли меньше двух участников — задача ушла в обычный подбор', newId, now);
      else open(db, c, newId, Date.parse(c.startsAt));
      return true;
    }
  }
  if (c.status === 'open') {
    if (now < Date.parse(c.deadlineAt)) await demoAutopilot(db, c, newId, now);
    if (now >= Date.parse(c.deadlineAt)) {
      closeTimer(db, c, newId, now);
      return true;
    }
  }
  if (c.status === 'judging' && now >= judgingUntil(c)) {
    toFallback(db, c, `Победителя не выбрали за ${JUDGING_DAYS} дней — конкурс закрыт без победителя, задача ушла в обычный подбор`, newId, judgingUntil(c));
    c.noWinner = { reason: 'timeout', at: iso(judgingUntil(c)) };
    return true;
  }
  return false;
}
const judgingUntil = (c) => Date.parse(c.closedAt) + JUDGING_DAYS * 24 * HOUR;

// Таймер вышел: места по финальным данным, оплата участия — только решениям выше порога точности,
// остаток эскроу (не сдавшие и решения ниже порога) — бизнесу.
function closeTimer(db, c, newId, now) {
  const at = Math.min(now, Date.parse(c.deadlineAt) + 1);
  const board = ranking(c, 'final');
  const finalists = board.filter((r) => r.qualified);
  const below = board.filter((r) => r.best && !r.qualified);
  for (const r of finalists) {
    ledgerAdd(db, newId, c, 'payout', c.fee, `Оплата участия: ${r.p.alias}`, r.p.userId, at);
    db.contestBadges.push({ id: newId('cb'), userId: r.p.userId, contestId: c.id, kind: 'finalist', title: c.title, company: c.company, place: r.place, of: finalists.length, accuracy: r.best.final.accuracy, score: r.best.final.score, at: iso(at) });
  }
  const left = escrowOf(db, c).balance;
  if (left > 0) ledgerAdd(db, newId, c, 'refund', left, below.length ? 'Возврат бизнесу: участники без решения или с решением ниже порога точности' : 'Возврат бизнесу: участники, не сдавшие прототип', null, at);
  c.closedAt = iso(at);
  if (!finalists.length) {
    const reason = below.length
      ? `Ни одно решение не набрало порог точности ${Math.round(MIN_ACCURACY * 100)}% на финальных данных — задача ушла в обычный подбор, оплата участия вернулась`
      : 'Никто не сдал прототип — задача ушла в обычный подбор';
    toFallback(db, c, reason, newId, at);
    return;
  }
  c.status = 'judging';
  c.history.push({ status: 'judging', at: iso(at), note: `Таймер вышел. Места — по финальным данным, прошли порог: ${finalists.length}${below.length ? `, ниже порога: ${below.length}` : ''}` });
  c.updatedAt = iso(at);
}

// Демо-участники (DEMO_DATA=1, без аккаунта) один раз отправляют простой сценарий — чтобы было с кем соревноваться.
async function demoAutopilot(db, c, newId, now) {
  if (!config.demoData) return;
  for (const p of accepted(c)) {
    if (!p.demo || c.submissions.some((s) => s.userId === p.userId)) continue;
    try {
      await submit(db, c, p.userId, typeOf(c).demoScenario, newId, now);
    } catch (e) {
      console.warn('[contests] демо-участник:', e.message);
    }
  }
}

// ---------- победитель и пилот ----------
// Пилоту нужна запись в db.executors. Победителю-пользователю создаём (или находим) запись с userId.
function executorFor(db, c, userId, newId) {
  let ex = db.executors.find((e) => e.userId === userId);
  if (ex) return ex;
  const r = (db.resumes || []).find((x) => x.userId === userId);
  const u = (db.users || []).find((x) => x.id === userId);
  const T = typeOf(c);
  const name = r ? `${r.personal?.firstName || ''}${r.personal?.lastName ? ` ${r.personal.lastName[0]}.` : ''}`.trim() : '';
  ex = {
    id: newId('ex'),
    userId,
    name: name || u?.name || 'Исполнитель',
    type: u && youth.isYoung(u) ? 'Молодой специалист' : 'Специалист',
    city: u?.region || '',
    region: u?.region || '',
    remote: true,
    about: String(r?.about || r?.personal?.position || '').slice(0, 280),
    tags: [...new Set([...T.tags, ...(r?.skills?.hard || []).slice(0, 4)])],
    industries: [],
    team: 1,
    priceFrom: 0,
    rating: 0,
    reviews: 0,
    verified: false,
    responseHours: 24,
    fromContest: c.id,
    createdAt: new Date().toISOString(),
  };
  db.executors.push(ex);
  return ex;
}

function chooseWinner(db, c, body, newId, now = Date.now()) {
  if (c.status !== 'judging') fail(c.status === 'closed' ? 'Победитель уже выбран' : 'Победителя выбирают после окончания таймера', 409);
  const p = accepted(c).find((x) => x.alias === body.alias);
  const best = p && countedOf(c, p.userId);
  if (!best) fail('Победителем может быть только участник, сдавший прототип', 404);
  if (!passes(best.final)) fail(`Решение ${p.alias} не прошло порог точности ${Math.round(MIN_ACCURACY * 100)}% — выберите другое или закройте конкурс без победителя`, 409);
  const base = round(best.final.accuracy * 100, 1);
  let target = body.target !== undefined && body.target !== '' ? Number(body.target) : Math.min(100, round(base + 5, 1));
  if (!Number.isFinite(target) || target > 100 || target <= 0) fail('Цель по точности — число до 100%');
  const kpis =
    base >= 100
      ? [{ name: 'Время на документ', unit: 'с', baseline: Math.max(0.1, best.final.secPerDoc), target: round(Math.max(0.1, best.final.secPerDoc) * 0.8, 2) }]
      : [{ name: 'Точность на данных бизнеса', unit: '%', baseline: base, target: target === base ? Math.min(100, base + 1) : target }];
  const executor = executorFor(db, c, p.userId, newId);
  let pilot;
  try {
    pilot = pilots.createPilot(db, newId, { diagnostic: null, executor, amount: body.amount, durationDays: body.durationDays ?? 30, kpis, title: `Пилот по итогам конкурса: ${c.title}` });
  } catch (e) {
    fail(e.message, e.status || 400);
  }
  pilot.ownerId = c.ownerId;
  pilot.clientName = c.company;
  pilot.contestId = c.id;
  // связь участника с заказчиком (общий телефон, почта или сеть) — кейс из такого пилота не станет «Подтверждено платформой»
  if (p.related?.length) pilot.related = p.related;
  c.winner = { userId: p.userId, alias: p.alias, pilotId: pilot.id, at: iso(now) };
  c.status = 'closed';
  const badge = db.contestBadges.find((b) => b.contestId === c.id && b.userId === p.userId);
  if (badge) Object.assign(badge, { kind: 'winner', pilotId: pilot.id });
  c.history.push({ status: 'closed', at: iso(now), note: `Победитель: ${p.alias}. Пилот ${pilot.id}` });
  c.updatedAt = iso(now);
  return { contest: c, pilot };
}

// «Никто не подошёл»: бизнес закрывает конкурс без победителя. Оплата участия прошедшим порог уже выплачена
// (это их работа), пилот не создаётся, права на решения остаются у авторов, задача — в обычный подбор.
function noWinner(db, c, body, newId, now = Date.now()) {
  if (c.status !== 'judging') fail(c.status === 'closed' ? 'Победитель уже выбран' : 'Закрыть без победителя можно после окончания таймера', 409);
  const reason = str(body?.reason, 300).replace(/\s+/g, ' ');
  toFallback(db, c, `Заказчик закрыл конкурс без победителя${reason ? `: ${reason}` : ''} — задача ушла в обычный подбор`, newId, now);
  c.noWinner = { reason: reason || null, at: iso(now) };
  return c;
}

function rightsTransferred(db, c) {
  const pl = c.winner && db.pilots.find((x) => x.id === c.winner.pilotId);
  return Boolean(pl && PAID_PILOT.includes(pl.status));
}

// ---------- представления по ролям ----------
function roleOf(c, user) {
  if (!user) return null;
  if (c.ownerId === user.id) return 'owner';
  if (c.participants.some((p) => p.userId === user.id)) return 'participant';
  return null;
}

function base(c, now) {
  const T = typeOf(c);
  return {
    id: c.id,
    title: c.title,
    task: c.task,
    type: c.type,
    typeLabel: T.label,
    typeHint: T.hint,
    fields: T.fields,
    categories: categoriesOf(c),
    company: c.company,
    weights: c.weights,
    weightsLabel: WEIGHTS[c.weights].label,
    weightsShare: WEIGHTS[c.weights],
    durationHours: c.durationHours,
    fee: c.fee,
    status: c.status,
    statusLabel: STATUS_LABELS[c.status],
    startsAt: c.startsAt || null,
    deadlineAt: c.deadlineAt || null,
    closedAt: c.closedAt || null,
    now: iso(now),
    fallback: c.fallback,
    counts: { open: c.examples.filter((x) => x.set === 'open').length, hidden: c.examples.filter((x) => x.set === 'hidden').length, final: c.examples.filter((x) => x.set === 'final').length, total: c.examples.length },
    limits: { submitsPerDay: SUBMITS_PER_DAY, minAccuracy: MIN_ACCURACY },
    judgingUntil: c.status === 'judging' && c.closedAt ? iso(judgingUntil(c)) : null,
    noWinner: c.noWinner || null,
  };
}
const afterDeadline = (c) => ['judging', 'closed'].includes(c.status) || (c.status === 'fallback' && c.closedAt);

function boardRows(c, viewerId, { names }) {
  const set = afterDeadline(c) ? 'final' : 'hidden';
  return {
    set,
    rows: ranking(c, set).map((r) => ({
      place: r.place,
      alias: r.p.alias,
      ...(names ? { name: r.p.name, young: r.p.young } : {}),
      me: r.p.userId === viewerId,
      attempts: r.attempts,
      qualified: r.qualified,
      at: r.best?.at || null,
      ...metricRow(r.best?.[set]),
    })),
  };
}

function ownerView(db, c, now) {
  const set = afterDeadline(c) ? 'final' : 'hidden';
  const rights = rightsTransferred(db, c);
  const pilot = c.winner && db.pilots.find((x) => x.id === c.winner.pilotId);
  const esc = escrowOf(db, c);
  return {
    ...base(c, now),
    role: 'owner',
    projectId: c.projectId,
    goldConfirmed: c.goldConfirmed,
    labelSource: c.labelSource,
    examples: c.examples.map((x) => ({ id: x.id, text: x.text, label: x.label, gold: x.gold, set: x.set })),
    participants: c.participants.map((p) => ({ alias: p.alias, name: p.name, young: p.young, demo: p.demo, status: p.status, mentor: p.mentor, submitted: c.submissions.some((s) => s.userId === p.userId), related: p.related?.length ? relations.describe(p.related) : null })),
    board: boardRows(c, null, { names: true }),
    // после таймера бизнес видит примеры ответов каждого на финальных данных — но не сценарий
    answers: afterDeadline(c)
      ? accepted(c)
          .map((p) => {
            const best = countedOf(c, p.userId);
            if (!best) return null;
            return {
              alias: p.alias,
              samples: best.samples.map((s) => {
                const doc = c.examples.find((x) => x.id === s.docId);
                return { text: doc?.text || '', gold: doc?.gold || {}, pred: s.pred };
              }),
              scenario: rights && c.winner.userId === p.userId ? { instruction: best.instruction, format: best.format } : null,
            };
          })
          .filter(Boolean)
      : [],
    set,
    winner: c.winner ? { alias: c.winner.alias, pilotId: c.winner.pilotId, pilotStatus: pilot?.status || null, rights } : null,
    escrow: { held: esc.held, paid: esc.paid, refunded: esc.refunded, balance: esc.balance },
    history: c.history,
  };
}

function participantView(db, c, user, now) {
  const p = c.participants.find((x) => x.userId === user.id);
  const v = { ...base(c, now), role: 'participant' };
  const mine = c.submissions.filter((s) => s.userId === user.id);
  const recent = attemptsInDay(c, user.id, now);
  v.me = {
    alias: p.alias,
    status: p.status,
    mentor: p.mentor,
    consentReveal: p.consentReveal,
    attemptsLeft: Math.max(0, SUBMITS_PER_DAY - recent.length),
    nextAttemptAt: recent.length >= SUBMITS_PER_DAY ? iso(Math.min(...recent.map((s) => Date.parse(s.at))) + 24 * HOUR) : null,
    submissions: mine.map((s) => ({ id: s.id, at: s.at, instruction: s.instruction, format: s.format, hidden: metricRow(s.hidden), qualified: passes(s.hidden), ...(afterDeadline(c) ? { final: metricRow(s.final) } : {}) })).reverse(),
    paid: db.ledger.filter((l) => l.contestId === c.id && l.userId === user.id && l.type === 'payout').reduce((s, l) => s + l.amount, 0),
    winner: c.winner?.userId === user.id,
    pilotId: c.winner?.userId === user.id ? c.winner.pilotId : null,
  };
  if (p.status !== 'accepted') return v;
  v.starter = typeOf(c).starter;
  if (['open', 'judging', 'closed'].includes(c.status) || (c.status === 'fallback' && c.closedAt)) {
    v.openData = c.examples.filter((x) => x.set === 'open').map((x) => ({ id: x.id, text: x.text, gold: x.gold }));
    v.board = boardRows(c, user.id, { names: false });
  }
  if (afterDeadline(c)) {
    v.finalData = c.examples.filter((x) => x.set === 'final').map((x) => ({ id: x.id, text: x.text, gold: x.gold }));
    // решения других — только с согласия авторов и только после таймера
    v.revealed = accepted(c)
      .filter((o) => o.userId !== user.id && o.consentReveal)
      .map((o) => {
        const best = countedOf(c, o.userId);
        return best ? { alias: o.alias, instruction: best.instruction, format: best.format, ...metricRow(best.final) } : null;
      })
      .filter(Boolean);
    v.winnerAlias = c.winner?.alias || null;
  }
  return v;
}

function viewFor(db, c, user, now = Date.now()) {
  const role = roleOf(c, user);
  if (role === 'owner') return ownerView(db, c, now);
  if (role === 'participant') return participantView(db, c, user, now);
  return null;
}

function setConsent(c, userId, reveal, now = Date.now()) {
  const p = c.participants.find((x) => x.userId === userId);
  if (!p || p.status !== 'accepted') fail('Конкурс не найден', 404);
  p.consentReveal = reveal === true;
  c.updatedAt = iso(now);
  return p;
}

function listFor(db, user, now = Date.now()) {
  ensure(db);
  if (user.role === 'business') {
    return {
      contests: db.contests
        .filter((c) => c.ownerId === user.id)
        .map((c) => ({ ...base(c, now), participants: c.participants.length, accepted: accepted(c).length, submissions: c.submissions.length, winner: c.winner?.alias || null }))
        .reverse(),
    };
  }
  return {
    contests: db.contests
      .filter((c) => c.participants.some((p) => p.userId === user.id))
      .map((c) => {
        const p = c.participants.find((x) => x.userId === user.id);
        return { ...base(c, now), myStatus: p.status, alias: p.alias, attempts: c.submissions.filter((s) => s.userId === user.id).length };
      })
      .reverse(),
    badges: db.contestBadges.filter((b) => b.userId === user.id).reverse(),
  };
}

const settings = () => ({
  minHours: MIN_HOURS,
  maxHours: MAX_HOURS,
  presets: DURATION_PRESETS,
  feeMin: FEE_MIN,
  feeMax: FEE_MAX,
  examplesMin: EXAMPLES_MIN,
  examplesMax: EXAMPLES_MAX,
  shortlist: [SHORTLIST_MIN, SHORTLIST_MAX],
  inviteHours: INVITE_HOURS,
  submitsPerDay: SUBMITS_PER_DAY,
  minAccuracy: MIN_ACCURACY,
  judgingDays: JUDGING_DAYS,
  weights: Object.entries(WEIGHTS).map(([key, w]) => ({ key, ...w })),
  types: Object.values(TYPES).map((t) => ({ key: t.key, label: t.label, hint: t.hint, fields: t.fields })),
  defaultCategories: DEFAULT_CATEGORIES,
});

module.exports = {
  MIN_HOURS,
  MAX_HOURS,
  FEE_MIN,
  FEE_MAX,
  SUBMITS_PER_DAY,
  WEIGHTS,
  STATUS_LABELS,
  ContestError,
  ensure,
  validateDuration,
  create,
  update,
  setExamples,
  confirmGold,
  splitData,
  shortlist,
  invite,
  respond,
  start,
  submit,
  tick,
  ranking,
  metricsOf,
  scoreOf,
  chooseWinner,
  noWinner,
  MIN_ACCURACY,
  JUDGING_DAYS,
  rightsTransferred,
  roleOf,
  viewFor,
  setConsent,
  listFor,
  settings,
  escrowOf,
  offlineRun,
  _setLabelImpl,
  _setRunImpl,
};
