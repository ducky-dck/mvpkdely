'use strict';
// Проекты бизнеса и диагностика в виде чата.
// Владелец описывает проект свободным текстом (и/или прикрепляет документы, или заполняет анкету);
// GigaChat задаёт пару уточняющих вопросов и составляет карточку проекта, которая сама
// показывается прямо в чате. Проект можно дополнить следующими сообщениями. Из проекта — подбор
// исполнителей и запуск пилота. Без GigaChat карточка собирается по правилам.
const gigachat = require('./gigachat');
const { match } = require('./matching');
const okved = require('./okved');

const INDUSTRIES = ['HoReCa', 'ритейл', 'услуги', 'медицина', 'агро', 'производство', 'логистика', 'туризм', 'образование', 'другое'];
const TAGS = ['прогноз спроса', 'склад', 'аналитика', 'iiko', '1С', 'чат-бот', 'обработка заявок', 'CRM', 'голосовой ассистент', 'компьютерное зрение', 'распознавание документов', 'контент', 'маркетинг'];
const STATUS = { draft: 'Черновик', search: 'Ищем исполнителя', pilot: 'Идёт пилот', done: 'Завершён' };
const MAX_TURNS = 4; // после стольких ответов пользователя карточка собирается в любом случае

const str = (v, max = 300) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const text = (v, max) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
const list = (v, n, max = 200) => (Array.isArray(v) ? v : String(v ?? '').split(/\n|;/)).map((x) => str(x, max)).filter(Boolean).slice(0, n);
const num = (v, min, max) => {
  const n = Math.round(Number(String(v ?? '').replace(/[^\d.,-]/g, '').replace(',', '.')));
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};
const maskPii = (s) => String(s).replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[почта]').replace(/\+?\d[\d\s()-]{8,}\d/g, '[телефон]');

function ensure(db) {
  if (!Array.isArray(db.projects)) db.projects = [];
  if (!Array.isArray(db.projectChats)) db.projectChats = [];
}

function normalizeKpis(v) {
  return (Array.isArray(v) ? v : [])
    .map((k) => ({ name: str(k?.name, 120), unit: str(k?.unit, 20), baseline: Number(k?.baseline), target: Number(k?.target) }))
    .filter((k) => k.name)
    .map((k) => ({ ...k, baseline: Number.isFinite(k.baseline) ? k.baseline : null, target: Number.isFinite(k.target) ? k.target : null }))
    .filter((k) => !(k.baseline !== null && k.baseline === k.target)) // «было 0 → стало 0» — не показатель
    .slice(0, 5);
}

// Поля проекта из любого источника: чат, анкета, ручной ввод.
function normalizeOkved(v) {
  const raw = Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : x?.code)) : String(v ?? '').split(/[,;\s]+/);
  return okved.checkSuggestions(raw.filter(Boolean)).map((d) => ({ code: d.code, name: d.name, exact: d.exact }));
}

function normalize(p = {}) {
  const codes = normalizeOkved(p.okved);
  const byCode = codes.length ? okved.decode(codes[0].code) : null;
  const industry = INDUSTRIES.find((x) => x.toLowerCase() === str(p.industry, 40).toLowerCase()) || (str(p.industry, 40) ? 'другое' : '');
  const tagsFromCode = codes.flatMap((c) => okved.decode(c.code)?.tags || []);
  return {
    title: str(p.title, 120),
    company: str(p.company, 120),
    // отрасль по ОКВЭД точнее, чем по тексту: берём её, если модель не определила отрасль
    industry: (!industry || industry === 'другое') && byCode ? byCode.industry : industry,
    okved: codes,
    summary: text(p.summary, 1200),
    problem: text(p.problem, 1500),
    goal: text(p.goal, 800),
    tasks: list(p.tasks, 8),
    data: list(p.data, 8, 120),
    kpis: normalizeKpis(p.kpis),
    budget: num(p.budget, 1000, 50_000_000),
    durationDays: num(p.durationDays ?? p.duration_days, 7, 365),
    tags: [...new Set([...tagsFromCode, ...list(p.tags, 6, 40)].filter((t) => TAGS.some((x) => x.toLowerCase() === t.toLowerCase())).map((t) => TAGS.find((x) => x.toLowerCase() === t.toLowerCase())))].slice(0, 8),
  };
}

function create(db, user, fields, newId, { source = 'manual', files = [] } = {}) {
  ensure(db);
  const p = normalize(fields);
  if (!p.title) throw Object.assign(new Error('Укажите название проекта'), { status: 400 });
  if (!p.company) p.company = user.company || '';
  const now = new Date().toISOString();
  const rec = { id: newId('prj'), ownerId: user.id, ...p, status: 'search', source, files: files.map((f) => ({ id: f.id, name: f.name })), pilotId: null, createdAt: now, updatedAt: now };
  db.projects.push(rec);
  return rec;
}

function update(p, fields) {
  Object.assign(p, normalize({ ...p, ...fields }));
  if (fields.status && STATUS[fields.status]) p.status = fields.status;
  p.updatedAt = new Date().toISOString();
  return p;
}

// ---------- правила (без GigaChat) ----------
const TAG_RULES = [
  [/прогноз|спрос|заказ.*постав|закуп/i, 'прогноз спроса'],
  [/склад|остатк|списан|инвентар/i, 'склад'],
  [/отч[её]т|аналит|дашборд|таблиц|выручк/i, 'аналитика'],
  [/iiko|айко/i, 'iiko'],
  [/\b1с\b|1c/i, '1С'],
  [/бот|мессенджер|whatsapp|telegram|телеграм/i, 'чат-бот'],
  [/заявк|запис|обращени/i, 'обработка заявок'],
  [/crm|срм|битрикс|amo/i, 'CRM'],
  [/звонк|телефон|голос/i, 'голосовой ассистент'],
  [/камер|видео|фото.*контрол|распозна.*изображ/i, 'компьютерное зрение'],
  [/накладн|документ|счет-фактур|счёт|договор|акт/i, 'распознавание документов'],
  [/контент|соцсет|отзыв|smm/i, 'контент'],
  [/реклам|маркетинг|продвиж|клиентов привлеч/i, 'маркетинг'],
];
const INDUSTRY_RULES = [
  [/кафе|ресторан|кофейн|пекарн|столов|общепит|доставк[аи] еды/i, 'HoReCa'],
  [/магазин|ритейл|торгов|маркетплейс/i, 'ритейл'],
  [/салон|клиник|стоматол|медиц|аптек/i, 'медицина'],
  [/автосервис|ремонт|услуг|клининг|фитнес/i, 'услуги'],
  [/ферм|агро|урожа|теплиц/i, 'агро'],
  [/производ|цех|завод/i, 'производство'],
  [/логист|перевоз|склад.*достав|курьер/i, 'логистика'],
  [/турбаз|гостиниц|отел|туризм|глэмпинг/i, 'туризм'],
  [/школ|курс|обучен/i, 'образование'],
];

function rulesProject(allText, company) {
  const t = String(allText);
  const first = t.split(/(?<=[.!?\n])\s+/).find((x) => x.trim().length > 15) || t;
  return normalize({
    title: str(first.replace(/^(у нас|мы|я|нужно|хочу|хотим)\s+/i, ''), 80).replace(/[.!?]$/, ''),
    company,
    industry: (INDUSTRY_RULES.find(([re]) => re.test(t)) || [])[1] || 'другое',
    summary: text(t, 600),
    problem: text(t, 1500),
    goal: '',
    tasks: [],
    tags: TAG_RULES.filter(([re]) => re.test(t)).map(([, tag]) => tag),
  });
}

// ---------- GigaChat ----------
const SCHEMA =
  '{"title": "короткое название проекта", "company": "название бизнеса или пусто", "industry": "одно из: ' + INDUSTRIES.join(', ') + '", ' +
  '"summary": "2–3 предложения: что за бизнес и что делаем", "problem": "в чём проблема и сколько она стоит", "goal": "какой результат нужен", ' +
  '"tasks": ["3–5 задач проекта"], "data": ["какие данные и системы есть"], ' +
  '"kpis": [{"name": "показатель", "unit": "единица", "baseline": число сейчас, "target": число цель}], ' +
  '"budget": бюджет в рублях или null, "duration_days": срок пилота в днях или null, "tags": ["подходящие метки из списка: ' + TAGS.join(', ') + '"], "okved": ["коды ОКВЭД2 бизнеса, если известны"]}';

function systemPrompt(force, codes = []) {
  return (
    'Ты — консультант платформы «К делу». Помогаешь владельцу малого бизнеса описать проект: что улучшить или автоматизировать. ' +
    'Обращайся на «вы», пиши по-русски коротко и дружелюбно. Если данных мало, задай ОДИН короткий уточняющий вопрос: о бизнесе, о задаче, как сейчас, во что это обходится (время или деньги), какой нужен результат, бюджет и срок. ' +
    'Не задавай больше трёх вопросов за весь разговор. Не выдумывай цифры: если их нет — оставь null или спроси; проверяй арифметику. Учитывай текст прикреплённых документов. ' +
    (codes.length
      ? `Коды ОКВЭД бизнеса по справочнику: ${okved.forPrompt(codes)}. Опирайся на них, чтобы правильно понять направление. `
      : 'Если вид деятельности по описанию неочевиден, добавь в ответ поле "okved_suggest": [2–3 кода ОКВЭД2] и в reply коротко спроси, какой из них верный. ') +
    'Поле reply — живой текст по-русски для человека, без названий полей и без JSON. ' +
    'Ответ строго JSON без пояснений: {"reply": "сообщение пользователю", "ready": false} — если нужен вопрос, ' +
    'или {"reply": "короткое резюме и что дальше", "ready": true, "project": ' + SCHEMA + '} — если данных достаточно.' +
    (force ? ' Данных уже достаточно — верни ready: true с проектом.' : '')
  );
}

function chatOf(db, user, id) {
  ensure(db);
  return db.projectChats.find((c) => c.userId === user.id && (!id || c.id === id) && !c.closed) || null;
}

function newChat(db, user, newId) {
  ensure(db);
  for (const c of db.projectChats) if (c.userId === user.id) c.closed = true;
  const c = { id: newId('pch'), userId: user.id, messages: [], log: [], files: [], projectId: null, createdAt: new Date().toISOString() };
  db.projectChats.push(c);
  return c;
}

// Ответ клиенту: переписка, файлы и сама карточка проекта (у бизнеса она одна и живёт в чате).
function publicChat(c, db) {
  if (!c) return null;
  const p = c.projectId && db ? (db.projects || []).find((x) => x.id === c.projectId) : null;
  return {
    id: c.id,
    log: c.log,
    files: c.files.map((f) => ({ id: f.id, name: f.name, kind: f.kind, status: f.status, note: f.note })),
    projectId: c.projectId,
    project: p ? { ...p, statusLabel: STATUS[p.status] } : null,
    enabled: gigachat.isEnabled(),
  };
}

// Сообщение пользователя: текст + новые документы → вопрос или готовый проект.
async function chatTurn(db, user, c, userText, newId, readFileText) {
  const t = text(userText, 4000);
  const fresh = c.files.filter((f) => !f.sent);
  if (!t && !fresh.length) throw Object.assign(new Error('Опишите проект или прикрепите документ'), { status: 400 });
  let docs = '';
  for (const f of fresh) {
    f.sent = true;
    const body = f.status === 'text' ? readFileText(f) : '';
    docs += body ? `\n\n[Документ «${f.name}»]\n${body.slice(0, 6000)}` : `\n\n[Документ «${f.name}» — содержимое не прочитано: ${f.note || 'формат не поддерживается'}]`;
  }
  const found = okved.fromText(t);
  if (found.length) c.okved = normalizeOkved([...(c.okved || []), ...found].map((d) => d.code));
  if (!c.okved?.length) {
    const prof = (db.businessProfiles || []).find((x) => x.userId === user.id);
    if (prof?.okved?.length) c.okved = prof.okved;
  }
  const decoded = found.length ? `\n[Справочник ОКВЭД: ${okved.forPrompt(found)}]` : '';
  c.log.push({ role: 'user', text: t || 'Прикрепил документы', files: fresh.map((f) => f.name) });
  c.messages.push({ role: 'user', content: maskPii(`${t}${decoded}${docs}`) });
  const turns = c.messages.filter((m) => m.role === 'user').length;
  const force = turns >= MAX_TURNS;

  let out = null;
  if (gigachat.isEnabled()) {
    try {
      out = await gigachat.chatJson([{ role: 'system', content: systemPrompt(force, c.okved || []) }, ...c.messages], { temperature: 0.3, maxTokens: 1800, timeoutMs: 45_000 });
    } catch (e) {
      console.warn('[projects] GigaChat:', e.message);
    }
  }
  const allUser = c.messages.filter((m) => m.role === 'user').map((m) => m.content).join('\n');
  if (!out || typeof out !== 'object') {
    // без GigaChat: после подробного описания или двух сообщений — собираем карточку по правилам
    out = allUser.length >= 150 || turns >= 2
      ? { reply: 'Собрал карточку проекта по вашему описанию. Проверьте её и дополните цифры — это поможет подобрать исполнителя.', ready: true, project: rulesProject(allUser, user.company) }
      : { reply: 'Расскажите подробнее: что за бизнес, какую работу хотите упростить и во что она обходится сейчас — в часах или деньгах?', ready: false };
  }
  const reply = str(out.reply, 1500) || (out.ready ? 'Проект готов.' : 'Расскажите подробнее о задаче.');
  c.messages.push({ role: 'assistant', content: JSON.stringify({ reply, ready: Boolean(out.ready) }) });
  // подсказки кодов ОКВЭД — только существующие по справочнику; человек выбирает нажатием
  const suggest = c.okved?.length ? [] : okved.checkSuggestions(out.okved_suggest).map((d) => ({ code: d.code, name: d.name }));
  c.log.push({ role: 'assistant', text: reply, ...(suggest.length ? { okved: suggest } : {}) });
  if (out.ready && out.project && c.projectId) {
    // проект уже есть — новые подробности дополняют его карточку
    const p = (db.projects || []).find((x) => x.id === c.projectId && x.ownerId === user.id);
    if (p) {
      const fields = normalize({ ...out.project, okved: c.okved?.length ? c.okved : out.project.okved });
      const merged = {};
      for (const [k, v] of Object.entries(fields)) if (k !== 'title' && (Array.isArray(v) ? v.length : v)) merged[k] = v;
      update(p, merged);
      c.log.push({ role: 'project', projectId: p.id, title: p.title, updated: true });
    }
  } else if (out.ready && out.project && !c.projectId) {
    const fields = normalize({ ...out.project, okved: c.okved?.length ? c.okved : out.project.okved });
    if (!fields.title) fields.title = rulesProject(allUser, user.company).title || 'Проект';
    const p = create(db, user, fields, newId, { source: 'chat', files: c.files });
    p.chatId = c.id;
    c.projectId = p.id;
    c.log.push({ role: 'project', projectId: p.id, title: p.title });
  }
  return c;
}

// Анкета: поля формы → текст → карточка проекта (GigaChat сводит, без него — правила).
async function fromForm(db, user, form, newId) {
  const f = {
    company: str(form.company, 120) || user.company || '',
    industry: str(form.industry, 60),
    problem: text(form.problem, 1500),
    current: text(form.current, 800),
    goal: text(form.goal, 800),
    budget: num(form.budget, 1000, 50_000_000),
    deadline: str(form.deadline, 80),
    okved: normalizeOkved(okved.fromText(form.okved, { field: true }).map((d) => d.code)),
  };
  if (f.problem.length < 15) throw Object.assign(new Error('Опишите задачу хотя бы в одном-двух предложениях'), { status: 400 });
  const asText = `Компания: ${f.company || '—'}. Отрасль: ${f.industry || '—'}.${f.okved.length ? ` ОКВЭД: ${okved.forPrompt(f.okved)}.` : ''}\nЗадача: ${f.problem}\nКак сейчас: ${f.current || '—'}\nНужный результат: ${f.goal || '—'}\nБюджет: ${f.budget ? `${f.budget} ₽` : 'не указан'}. Срок: ${f.deadline || 'не указан'}.`;
  let fields = null;
  if (gigachat.isEnabled()) {
    try {
      const out = await gigachat.chatJson([{ role: 'system', content: systemPrompt(true, f.okved) }, { role: 'user', content: maskPii(asText) }], { temperature: 0.2, maxTokens: 1500, timeoutMs: 45_000 });
      if (out?.project) fields = normalize(out.project);
    } catch (e) {
      console.warn('[projects] form:', e.message);
    }
  }
  if (!fields || !fields.title) fields = { ...rulesProject(asText, f.company), title: rulesProject(f.problem, f.company).title, problem: f.problem, goal: f.goal };
  fields.company = fields.company || f.company;
  if (f.okved.length) fields.okved = f.okved;
  fields.budget = fields.budget || f.budget;
  if (!fields.industry && f.industry) fields.industry = f.industry;
  return create(db, user, normalize(fields), newId, { source: 'form' });
}

// Подбор исполнителей под проект — тем же алгоритмом, что после диагностики.
function matchExecutors(db, p) {
  const report = { industry: p.industry, brief: { tags: [...p.tags, p.industry].filter(Boolean) }, pilot: { price: p.budget || 250000 } };
  return match(report, db.executors, db.cases, 5);
}

module.exports = { INDUSTRIES, TAGS, STATUS, ensure, normalize, create, update, rulesProject, chatOf, newChat, publicChat, chatTurn, fromForm, matchExecutors };
