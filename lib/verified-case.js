'use strict';
// Подтверждённый кейс в резюме: после приёмки результата по KPI помощник сам пишет исполнителю
// и предлагает добавить кейс в «Опыт» и «Достижения» с пометкой «Подтверждено платформой».
//
// Как устроено (подробно — docs/verified-case.md):
//  • событие — приёмка пилота (lib/pilots.js → onAccepted); позже — микрозадача или победа в конкурсе:
//    они вызывают offer(db, newId, { source, refId, userId, facts }) сами;
//  • исполнитель-пользователь находится по связи каталога executor.userId → users.id (её же использует
//    конкурс прототипов); нет связи — нет предложения;
//  • в чатах помощника исполнителя появляется новый чат: сообщение помощника и карточка
//    «Подтвердить / Отмена» (s.pending, как у любой правки резюме помощником) на функцию add_verified_case;
//  • цифры берутся только из пилота: текст от ИИ с «чужими» числами отбрасывается (без ИИ — шаблон кодом);
//  • «Отмена» — больше по этому пилоту не предлагаем; повторная приёмка не дублирует.
const llm = require('./ai');
const resume = require('./resume');
const roles = require('./roles');
const youth = require('./youth');
const pilots = require('./pilots');
const relations = require('./relations');

const ISSUER = 'Платформа «К делу»';
const MARK = 'Подтверждено платформой';

const str = (v, max = 300) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const num = (n) => String(n).replace('.', ',');
const fail = (message) => Object.assign(new Error(message), { status: 400 });

function ensure(db) {
  if (!Array.isArray(db.verifiedOffers)) db.verifiedOffers = [];
  return db.verifiedOffers;
}

// ---------- кто исполнитель ----------
// Связь исполнителя каталога с пользователем: db.executors[i].userId (решение сессии конкурсов, docs/contest.md).
function executorUserOf(db, executorId) {
  const ex = (db.executors || []).find((e) => e.id === executorId);
  if (!ex?.userId) return null;
  const u = (db.users || []).find((x) => x.id === ex.userId);
  return u && roles.hasRole(u, 'executor') ? u : null; // исполнитель, даже если сейчас в роли бизнеса
}

// ---------- факты ----------
const kpiFacts = (kpis) =>
  (kpis || [])
    .filter((k) => k && k.actual !== undefined && k.actual !== null && Number.isFinite(Number(k.actual)))
    .map((k) => {
      const actual = Number(k.actual);
      const met = k.target < k.baseline ? actual <= k.target : actual >= k.target;
      return { name: str(k.name, 120), baseline: Number(k.baseline), target: Number(k.target), actual, unit: str(k.unit, 20), met };
    });

function pilotFacts(db, pilot) {
  const ex = (db.executors || []).find((e) => e.id === pilot.executorId);
  const end = pilot.acceptedAt || new Date().toISOString();
  // пилот без диагностики хранит заглушку «Компания» — берём название из анкеты или профиля бизнеса
  const owner = (db.users || []).find((u) => u.id === pilot.ownerId);
  const profile = (db.businessProfiles || []).find((p) => p.userId === pilot.ownerId);
  const client = pilot.clientName && pilot.clientName !== 'Компания' ? pilot.clientName : profile?.company || owner?.company || pilot.clientName;
  return {
    source: 'pilot',
    refId: pilot.id,
    title: str(pilot.title, 150) || 'Пилот',
    clientName: str(client, 120) || 'Компания',
    hypothesis: str(pilot.hypothesis, 400),
    report: str(pilot.report, 600),
    kpis: kpiFacts(pilot.kpis),
    durationDays: pilot.durationDays || null,
    from: String(pilot.startedAt || pilot.createdAt || end).slice(0, 7),
    to: String(end).slice(0, 7),
    link: ex ? `#/executor/${ex.id}` : null, // публичный профиль исполнителя с подтверждёнными кейсами
    clientId: pilot.ownerId || null, // в рейтинге резюме считаются разные заказчики
  };
}

const kpiLine = (k) => `${k.name}: ${num(k.baseline)} → ${num(k.actual)}${k.unit ? ` ${k.unit}` : ''} (цель ${num(k.target)})`;
const kpiShort = (k) => `«${k.name} ${num(k.baseline)} → ${num(k.actual)}${k.unit ? ` ${k.unit}` : ''}»`;

// Числа, которые можно упоминать в текстах: только из фактов
function allowedNumbers(f) {
  const set = new Set();
  for (const k of f.kpis) for (const v of [k.baseline, k.target, k.actual]) set.add(Number(v));
  for (const v of [f.durationDays, f.from?.slice(0, 4), f.to?.slice(0, 4), f.from?.slice(5, 7), f.to?.slice(5, 7)]) if (v) set.add(Number(v));
  return set;
}
function strangeNumbers(text, f) {
  const ok = allowedNumbers(f);
  // числа внутри названий (компания, пилот, KPI) тоже разрешены — они из пилота
  const names = [f.title, f.clientName, ...f.kpis.map((k) => k.name)].join(' ');
  const inNames = new Set((names.match(/\d+(?:[.,]\d+)?/g) || []).map((x) => Number(x.replace(',', '.'))));
  return (String(text || '').match(/\d+(?:[.,]\d+)?/g) || []).filter((x) => {
    const n = Number(x.replace(',', '.'));
    return !ok.has(n) && !inNames.has(n);
  });
}

// ---------- тексты: шаблон кодом ----------
// «Пекарня «Колос»» не оборачиваем в кавычки второй раз
const q = (s) => (/[«"]/.test(s) ? s : `«${s}»`);
function templateTexts(f) {
  const met = f.kpis.filter((k) => k.met);
  const result = met.length === 1 ? `KPI ${kpiShort(met[0])} выполнен` : met.length ? `KPI выполнены: ${met.map(kpiShort).join(', ')}` : `пилот ${q(f.title)} принят`;
  return {
    message: `Поздравляю! Компания ${q(f.clientName)} приняла ваш результат: ${result}. Добавить это в резюме?`,
    role: 'Исполнитель пилотного проекта',
    experience_text: str(`Пилот ${q(f.title)}${f.durationDays ? ` (${f.durationDays} дн.)` : ''}. Результат: ${f.kpis.map(kpiLine).join('; ') || 'принят заказчиком'}. Принят заказчиком по KPI на платформе «К делу».`, 600),
    achievement_title: str(`Подтверждённый кейс: ${q(f.title)} для ${q(f.clientName)}`, 150),
  };
}

// Берём из текстов ИИ только то, что прошло проверку; остальное — шаблон
function cleanTexts(f, ai) {
  const t = templateTexts(f);
  const pick = (key, max) => {
    const v = str(ai?.[key], max);
    return v && !strangeNumbers(v, f).length ? v : t[key];
  };
  let message = pick('message', 500);
  if (!/\?\s*$/.test(message)) message = `${message} Добавить это в резюме?`;
  return { message, role: pick('role', 120), experience_text: pick('experience_text', 600), achievement_title: pick('achievement_title', 150) };
}

// ---------- тексты: ИИ ----------
let draftImpl = null; // для тестов
function _setDraftImpl(fn) {
  draftImpl = fn;
}
async function aiDraft(f, user) {
  const run = draftImpl || (llm.isEnabled() ? (messages) => llm.chatJson(messages, { temperature: 0.3, maxTokens: 700, timeoutMs: 20000 }) : null);
  if (!run) return null;
  const facts = { pilot: f.title, company: f.clientName, period: [f.from, f.to], days: f.durationDays, kpis: f.kpis, what_was_done: f.report || f.hypothesis };
  return run([
    {
      role: 'system',
      content:
        `Ты — помощник платформы «К делу». Бизнес принял по KPI результат исполнителя${youth.isYoung(user) ? ' — молодого специалиста' : ''}. ` +
        'Поздравь его и оформи подтверждённый кейс для резюме. Пиши по-русски, на «вы» в сообщении, без воды. ' +
        'Используй ТОЛЬКО числа из фактов, ровно как они даны: не округляй, не считай проценты и разы, не добавляй новых чисел. ' +
        'Ответ строго JSON: {"message": "1–2 предложения: поздравление, компания, KPI было → стало; в конце вопрос «Добавить это в резюме?»", ' +
        '"role": "роль в проекте, 2–5 слов", "experience_text": "что сделано и результат в цифрах, 1–3 предложения, до 500 знаков", ' +
        '"achievement_title": "название достижения, до 120 знаков"}',
    },
    { role: 'user', content: JSON.stringify(facts) },
  ]);
}

// ---------- карточка подтверждения ----------
function entries(f, t, addTo = 'both') {
  const exp = addTo !== 'achievement' ? { role: t.role, company: f.clientName, from: f.from, to: f.to, text: t.experience_text } : null;
  const ach =
    addTo !== 'experience'
      ? { type: 'other', title: t.achievement_title, issuer: ISSUER, year: Number(f.to.slice(0, 4)) || null, verified: 'platform', source: f.source, refId: f.refId, ...(f.source === 'pilot' ? { pilotId: f.refId } : {}), ...(f.clientId ? { clientId: f.clientId } : {}), kpis: f.kpis.map(({ name, baseline, target, actual, unit }) => ({ name, baseline, target, actual, unit })), link: f.link }
      : null;
  return { exp, ach };
}

function cardDetails(f, t, addTo) {
  const { exp, ach } = entries(f, t, addTo);
  const rows = [];
  if (exp) rows.push(`Опыт: ${exp.role}, ${exp.company} · ${exp.from}${exp.to && exp.to !== exp.from ? ` — ${exp.to}` : ''}\n${exp.text}`);
  if (ach) rows.push(`Достижения: ${ach.title} — ${MARK}\n${f.kpis.map(kpiLine).join('\n')}`);
  return rows.join('\n\n');
}

const argsOf = (f, t, addTo = 'both') => ({ pilot_id: f.refId, role: t.role, experience_text: t.experience_text, achievement_title: t.achievement_title, add_to: addTo });

// ---------- предложение ----------
const offerOf = (db, userId, refId) => ensure(db).find((o) => o.userId === userId && o.refId === refId);

// Создаёт предложение: новый чат помощника с сообщением и карточкой. Повторно по тому же событию — ничего.
function offer(db, newId, { source = 'pilot', refId, userId, facts, texts }) {
  const user = (db.users || []).find((u) => u.id === userId);
  if (!user || !roles.hasRole(user, 'executor') || !refId) return null;
  if (offerOf(db, userId, refId)) return null; // уже предлагали (или добавлено, или отказ)
  const f = { ...facts, source, refId };
  const t = texts ? cleanTexts(f, texts) : templateTexts(f);
  const assistant = require('./assistant'); // лениво: assistant.js подключает этот модуль
  const chat = assistant.newChat(db, user, 'executor'); // чат роли исполнителя, даже если сейчас в роли бизнеса
  chat.title = str(`Кейс в резюме: ${f.title}`, 60);
  chat.unread = true;
  const args = argsOf(f, t);
  // история для модели: событие платформы → вызов функции; пользователь видит только сообщение и карточку
  chat.messages.push(
    { role: 'user', content: `[Событие платформы, пишет не пользователь] Заказчик принял результат по KPI. Факты (цифры менять нельзя): ${JSON.stringify({ pilot_id: f.refId, title: f.title, company: f.clientName, period: [f.from, f.to], kpis: f.kpis })}. Предложи добавить подтверждённый кейс в резюме.` },
    { role: 'assistant', content: t.message, function_call: { name: 'add_verified_case', arguments: args } },
  );
  chat.log.push({ role: 'assistant', text: t.message, at: new Date().toISOString() });
  const o = { id: newId('vo'), source, refId, userId, chatId: chat.id, status: 'offered', facts: f, createdAt: new Date().toISOString() };
  chat.pending = { id: newId('act'), name: 'add_verified_case', args, title: 'Добавить подтверждённый кейс в резюме', details: cardDetails(f, t, 'both') };
  o.pendingId = chat.pending.id;
  ensure(db).push(o);
  return o;
}

// ИИ переформулирует тексты, пока пользователь ещё не ответил на карточку
const inflight = new Set();
function polish(db, o, user, save) {
  const p = (async () => {
    let ai;
    try {
      ai = await aiDraft(o.facts, user);
    } catch (e) {
      console.warn('[verified-case] ИИ не сформулировал текст, остаётся шаблон:', e.message);
      return;
    }
    if (!ai || o.status !== 'offered') return;
    const chat = (db.assistantChats || []).find((c) => c.id === o.chatId);
    if (!chat || chat.pending?.id !== o.pendingId) return; // пользователь уже ответил или переписывается
    const t = cleanTexts(o.facts, ai);
    chat.pending.args = argsOf(o.facts, t);
    chat.pending.details = cardDetails(o.facts, t, 'both');
    const call = chat.messages.find((m) => m.function_call?.name === 'add_verified_case');
    if (call) Object.assign(call, { content: t.message, function_call: { name: 'add_verified_case', arguments: chat.pending.args } });
    const msg = chat.log.find((m) => m.role === 'assistant');
    if (msg) msg.text = t.message;
    if (save) save();
  })();
  inflight.add(p);
  p.finally(() => inflight.delete(p));
  return p;
}
const settled = () => Promise.all([...inflight]);

let saveImpl = null;
function setSave(fn) {
  saveImpl = fn;
}

// Событие приёмки пилота (accept / resolve_accept)
// Почему кейс из пилота не получит «Подтверждено платформой» (null — получит).
function blockReason(db, pilot, user) {
  const rel = [...new Set([...(pilot.related || []), ...relations.related(db, pilot.ownerId, user.id)])];
  if (rel.length) return `исполнитель связан с заказчиком: ${relations.describe(rel)}`;
  // победу в конкурсе проще всего «организовать» с другом — такой кейс подтверждаем только по реальной оплате
  if (pilot.contestId && pilot.paymentMode !== 'bank') return 'пилот конкурса оплачен в тестовом режиме, без банка';
  return null;
}

function onPilotAccepted(db, newId, pilot) {
  const user = executorUserOf(db, pilot.executorId);
  if (!user || user.id === pilot.ownerId) return null; // бизнес и чужие пользователи предложения не получают
  const why = blockReason(db, pilot, user);
  if (why) {
    (pilot.history || (pilot.history = [])).push({ status: pilot.status, at: new Date().toISOString(), note: `Кейс не отмечен «${MARK}»: ${why}` });
    return null;
  }
  const o = offer(db, newId, { source: 'pilot', refId: pilot.id, userId: user.id, facts: pilotFacts(db, pilot) });
  if (o) polish(db, o, user, saveImpl);
  return o;
}
pilots.onAccepted(onPilotAccepted);

// ---------- запись в резюме ----------
function apply(db, user, newId, f, t, addTo) {
  const r = resume.getOrCreate(db, user, newId);
  const { exp, ach } = entries(f, t, addTo);
  const dup = (r.achievements || []).some((a) => a.verified === 'platform' && a.refId === f.refId);
  if (exp && !dup && !(r.experience || []).some((e) => e.company === exp.company && e.text === exp.text)) {
    resume.saveBlock(r, 'experience', [...r.experience, exp], { source: 'platform', newId });
  }
  if (ach && !dup) {
    const [norm] = resume.NORMALIZE.achievements([ach]);
    const { verified, source, refId, pilotId, clientId, kpis, link } = ach;
    r.achievements = [...(r.achievements || []), { ...norm, id: newId('ach'), verified, source, refId, ...(pilotId ? { pilotId } : {}), ...(clientId ? { clientId } : {}), kpis, link, verifiedAt: new Date().toISOString() }].slice(-20);
    r.filledFrom = { ...(r.filledFrom || {}), achievements: 'platform' };
    r.updatedAt = new Date().toISOString();
  }
  return r;
}

// ---------- функция помощника ----------
const ADD_TO = ['both', 'experience', 'achievement'];
function textsFromArgs(o, a) {
  const t = templateTexts(o.facts);
  const pick = (key, max) => {
    const v = str(a?.[key], max);
    if (!v) return t[key];
    const bad = strangeNumbers(v, o.facts);
    if (bad.length) throw fail(`В тексте есть числа, которых нет в пилоте: ${bad.join(', ')}. Используй только цифры пилота: ${o.facts.kpis.map(kpiLine).join('; ')}`);
    return v;
  };
  return { role: pick('role', 120), experience_text: pick('experience_text', 600), achievement_title: pick('achievement_title', 150) };
}
function myOffer(ctx, a) {
  const o = offerOf(ctx.db, ctx.user.id, String(a?.pilot_id || ''));
  if (!o) throw fail('Нет подтверждённого кейса с таким pilot_id — возьми его из предложения платформы');
  return o;
}

const TOOL = {
  name: 'add_verified_case',
  description:
    'Добавить в резюме подтверждённый платформой кейс (пилот, принятый заказчиком по KPI): запись в «Опыт» и в «Достижения» с пометкой «Подтверждено платформой». ' +
    'pilot_id — из предложения платформы. Тексты можно переформулировать по просьбе пользователя, но цифры — только из пилота, без округлений и пересчётов. ' +
    'KPI и ссылку на пилот сайт добавит сам.',
  parameters: {
    type: 'object',
    properties: {
      pilot_id: { type: 'string', description: 'id пилота из предложения платформы' },
      role: { type: 'string', description: 'роль в проекте для «Опыта», 2–5 слов' },
      experience_text: { type: 'string', description: 'что сделано и результат в цифрах пилота, до 500 знаков' },
      achievement_title: { type: 'string', description: 'название достижения, до 120 знаков' },
      add_to: { type: 'string', enum: ADD_TO, description: 'куда добавить: both — и в опыт, и в достижения' },
    },
    required: ['pilot_id'],
  },
  confirm: (ctx, a) => {
    const o = myOffer(ctx, a);
    if (o.status === 'added') throw fail('Этот кейс уже добавлен в резюме');
    const addTo = ADD_TO.includes(a.add_to) ? a.add_to : 'both';
    const t = textsFromArgs(o, a);
    a.add_to = addTo;
    return { title: 'Добавить подтверждённый кейс в резюме', details: cardDetails(o.facts, t, addTo) };
  },
  run: (ctx, a) => {
    const o = myOffer(ctx, a);
    if (o.status === 'added') throw fail('Этот кейс уже добавлен в резюме');
    const addTo = ADD_TO.includes(a.add_to) ? a.add_to : 'both';
    const r = apply(ctx.db, ctx.user, ctx.newId, o.facts, textsFromArgs(o, a), addTo);
    o.status = 'added';
    o.addedAt = new Date().toISOString();
    ctx.out.refresh = true;
    return { added: true, to: addTo, percent: resume.completeness(r).percent };
  },
  // «Отмена» на карточке — больше по этому событию не предлагаем (новое сообщение вместо ответа — не отказ)
  onCancel: (ctx, a) => {
    const o = offerOf(ctx.db, ctx.user.id, String(a?.pilot_id || ''));
    if (o && o.status === 'offered') {
      o.status = 'declined';
      o.declinedAt = new Date().toISOString();
    }
  },
  offlineReply: (ok) => (ok ? 'Готово: кейс добавлен в резюме с пометкой «Подтверждено платформой». Посмотреть — в «Моё резюме».' : 'Хорошо, не добавляю. По этому пилоту больше предлагать не буду.'),
};

module.exports = { TOOL, MARK, ISSUER, ensure, executorUserOf, pilotFacts, templateTexts, cleanTexts, strangeNumbers, offer, onPilotAccepted, polish, settled, setSave, apply, _setDraftImpl };
