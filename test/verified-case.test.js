'use strict';
// Подтверждённый кейс в резюме: после приёмки пилота по KPI помощник сам предлагает исполнителю
// добавить кейс в «Опыт» и «Достижения» с пометкой «Подтверждено платформой».
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kdelu-vcase-'));
process.env.DATA_FILE = path.join(tmp, 'db.json');
process.env.AI_MODE = 'demo';
process.env.TRUST_PROXY = '1';
process.env.DEMO_DATA = '1'; // исполнители каталога нужны для пилота

const assistant = require('../lib/assistant');
const verifiedCase = require('../lib/verified-case');
const resume = require('../lib/resume');
const store = require('../lib/store');
const { createServer } = require('../server');

function script(steps) {
  const seen = [];
  const fn = async (messages, functions) => {
    seen.push({ messages: JSON.parse(JSON.stringify(messages)), functions: functions.map((f) => f.name) });
    const next = steps.shift();
    if (!next) return { message: { role: 'assistant', content: 'Готово.' } };
    return { message: typeof next === 'string' ? { role: 'assistant', content: next } : { role: 'assistant', content: '', function_call: next } };
  };
  return { fn, seen };
}

let server;
let base;
test.before(async () => {
  server = createServer().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
test.after(() => server.close());
test.afterEach(() => {
  assistant._setChatImpl(null);
  verifiedCase._setDraftImpl(null);
});

let ipN = 0;
async function signup(body) {
  const res = await fetch(`${base}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.7.0.${++ipN}` }, body: JSON.stringify({ password: 'abcdefgh1', consent: true, country: 'RU', region: 'Краснодарский край', ...body }) });
  assert.strictEqual(res.status, 200, await res.clone().text());
  return res.headers.get('set-cookie').split(';')[0];
}
const call = async (cookie, method, url, body) => {
  const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json() };
};
const userByEmail = (email) => store.get().users.find((u) => u.email === email);

// Связь исполнителя каталога с пользователем (executor.userId — как в docs/contest.md)
function linkExecutor(executorId, email) {
  const ex = store.get().executors.find((e) => e.id === executorId);
  ex.userId = userByEmail(email).id;
  return ex;
}

// Пилот бизнеса до статуса «Сдан»: KPI «время на накладную 6 → 1 мин»
async function submittedPilot(biz, executorId, title = 'Распознавание накладных') {
  let r = await call(biz, 'POST', '/pilots', { executorId, amount: 60000, durationDays: 30, title, kpis: [{ name: 'время на накладную', baseline: 6, target: 2, unit: 'мин' }] });
  assert.strictEqual(r.status, 200, JSON.stringify(r.data));
  const id = r.data.id;
  for (const a of ['pay', 'start']) assert.strictEqual((await call(biz, 'POST', `/pilots/${id}/${a}`, {})).status, 200);
  r = await call(biz, 'POST', `/pilots/${id}/submit`, { kpiActuals: { 0: 1 }, report: 'Настроил распознавание накладных и выгрузку в 1С' });
  assert.strictEqual(r.status, 200, JSON.stringify(r.data));
  return id;
}

const chatsWithCase = (email) => (store.get().assistantChats || []).filter((c) => c.userId === userByEmail(email).id && c.pending?.name === 'add_verified_case');

let biz;
test('приёмка → у исполнителя сообщение помощника и карточка; бизнес и чужие ничего не получают', async () => {
  biz = await signup({ name: 'Ольга', company: 'Пекарня «Колос»', email: 'olga@vc.ru', role: 'business' });
  const me = await signup({ name: 'Анна Белова', email: 'anna@vc.ru', role: 'executor', birthDate: '2004-02-02' });
  await signup({ name: 'Пётр Иванов', email: 'petr@vc.ru', role: 'executor', birthDate: '2003-03-03' });
  linkExecutor('ex-kuban-data', 'anna@vc.ru');

  const id = await submittedPilot(biz, 'ex-kuban-data');
  assert.strictEqual(chatsWithCase('anna@vc.ru').length, 0, 'до приёмки предложения нет');
  const acc = await call(biz, 'POST', `/pilots/${id}/accept`, { stars: 5 });
  assert.strictEqual(acc.status, 200);
  assert.ok(!JSON.stringify(acc.data).includes('add_verified_case'), 'бизнес в ответе предложения не видит');

  // у исполнителя: новый непрочитанный чат
  let list = await call(me, 'GET', '/assistant/chats');
  const chat = list.data.chats.find((c) => c.unread);
  assert.ok(chat, 'есть непрочитанный чат');
  assert.match(chat.title, /Кейс в резюме/);

  const r = await call(me, 'GET', `/assistant?chat=${chat.id}`);
  const msg = r.data.log.find((m) => m.role === 'assistant').text;
  assert.match(msg, /Поздравляю! Компания Пекарня «Колос» приняла ваш результат/);
  assert.match(msg, /время на накладную 6 → 1 мин/);
  assert.match(msg, /Добавить это в резюме\?/);
  assert.strictEqual(r.data.pending.title, 'Добавить подтверждённый кейс в резюме');
  assert.match(r.data.pending.details, /Подтверждено платформой/);
  assert.match(r.data.pending.details, /6 → 1 мин \(цель 2\)/);
  list = await call(me, 'GET', '/assistant/chats');
  assert.ok(!list.data.chats.some((c) => c.unread), 'открытый чат больше не отмечен');

  // бизнес и чужой исполнитель — без сообщений
  const bizChats = (await call(biz, 'GET', '/assistant/chats')).data.chats;
  assert.ok(!bizChats.some((c) => /Кейс в резюме/.test(c.title)));
  assert.strictEqual(chatsWithCase('olga@vc.ru').length, 0);
  assert.strictEqual(chatsWithCase('petr@vc.ru').length, 0);
});

test('«Подтвердить» → запись в опыт и достижения с verified: platform и цифрами пилота, рейтинг растёт', async () => {
  const me = await signup({ name: 'Вера Котова', email: 'vera@vc.ru', role: 'executor', birthDate: '2005-05-05' });
  linkExecutor('ex-botfabrika', 'vera@vc.ru');
  const user = userByEmail('vera@vc.ru');
  const before = resume.rating(resume.getOrCreate(store.get(), user, store.newId), user).score;

  const id = await submittedPilot(biz, 'ex-botfabrika', 'Бот для заявок');
  await call(biz, 'POST', `/pilots/${id}/accept`, { stars: 5 });
  const chat = chatsWithCase('vera@vc.ru')[0];
  const r = await call(me, 'POST', '/assistant/confirm', { id: chat.pending.id, ok: true, chat: chat.id });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.data.refresh, true);
  assert.ok(r.data.log.some((l) => l.role === 'action' && /Выполнено/.test(l.text)));
  assert.match(r.data.log.at(-1).text, /кейс добавлен/, 'без ИИ — ответ кодом, а не «ИИ не ответил»');

  const cv = (await call(me, 'GET', '/resume')).data.resume;
  const ach = cv.achievements.find((a) => a.verified === 'platform');
  assert.ok(ach, 'достижение подтверждено платформой');
  assert.strictEqual(ach.pilotId, id);
  assert.deepStrictEqual(ach.kpis, [{ name: 'время на накладную', baseline: 6, target: 2, actual: 1, unit: 'мин' }]);
  assert.strictEqual(ach.issuer, 'Платформа «К делу»');
  const exp = cv.experience.find((e) => e.company === 'Пекарня «Колос»');
  assert.ok(exp && /6 → 1 мин/.test(exp.text), 'в опыте — результат в цифрах пилота');
  assert.ok(exp.from && exp.to);

  const after = resume.rating(resume.getOrCreate(store.get(), user, store.newId), user);
  assert.ok(after.score > before, `рейтинг вырос: ${before} → ${after.score}`);

  // платформенное подтверждение весит больше документа
  const withDoc = { ...resume.blank(user, store.newId), files: [{ id: 'file-abcd1', name: 'диплом.pdf' }], achievements: [{ id: 'ach-x1', title: 'Диплом', type: 'diploma', fileId: 'file-abcd1' }] };
  const withPlatform = { ...resume.blank(user, store.newId), achievements: [{ id: 'ach-x2', title: 'Кейс', type: 'other', verified: 'platform' }] };
  assert.ok(resume.rating(withPlatform, user).parts.confirmed > resume.rating(withDoc, user).parts.confirmed);

  // второй раз тот же кейс не добавляется
  const again = await call(me, 'POST', '/assistant/confirm', { id: chat.pending?.id || 'x', ok: true, chat: chat.id });
  assert.strictEqual(again.status, 409);
  assert.strictEqual((await call(me, 'GET', '/resume')).data.resume.achievements.filter((a) => a.verified === 'platform').length, 1);
});

test('пометку нельзя подделать, а правка подтверждённого достижения её сохраняет', async () => {
  const me = await signup({ name: 'Ира Лис', email: 'ira@vc.ru', role: 'executor', birthDate: '2004-04-04' });
  let cv = (await call(me, 'PUT', '/resume/blocks/achievements', { value: [{ title: 'Самоподтверждение', verified: 'platform', pilotId: 'pl-x', kpis: [{ name: 'x', baseline: 1, target: 9, actual: 99 }] }] })).data.resume;
  assert.strictEqual(cv.achievements[0].verified, undefined);
  assert.strictEqual(cv.achievements[0].kpis, undefined);

  // у Веры (предыдущий тест) — подтверждённое достижение: правим название через форму с id
  const vera = userByEmail('vera@vc.ru');
  const r = store.get().resumes.find((x) => x.userId === vera.id);
  const ach = r.achievements.find((a) => a.verified === 'platform');
  resume.saveBlock(r, 'achievements', [{ id: ach.id, title: 'Новое название', type: 'other' }], { newId: store.newId });
  assert.strictEqual(r.achievements[0].verified, 'platform');
  assert.strictEqual(r.achievements[0].title, 'Новое название');
  assert.strictEqual(r.achievements[0].kpis[0].actual, 1);
  // без id — это новая запись, без пометки
  resume.saveBlock(r, 'achievements', [{ title: 'Копия', type: 'other', verified: 'platform' }], { newId: store.newId });
  assert.strictEqual(r.achievements[0].verified, undefined);
  cv = null;
});

test('«Отмена» → по этому пилоту больше не предлагается; повторная приёмка и спор не дублируют', async () => {
  const me = await signup({ name: 'Глеб Сом', email: 'gleb@vc.ru', role: 'executor', birthDate: '2004-06-06' });
  linkExecutor('ex-botfabrika', 'gleb@vc.ru');
  const id = await submittedPilot(biz, 'ex-botfabrika', 'Бот для отзывов');
  await call(biz, 'POST', `/pilots/${id}/accept`, {});
  const chat = chatsWithCase('gleb@vc.ru')[0];
  const r = await call(me, 'POST', '/assistant/confirm', { id: chat.pending.id, ok: false, chat: chat.id });
  assert.ok(r.data.log.some((l) => /Отменено/.test(l.text)));
  assert.strictEqual(store.get().verifiedOffers.find((o) => o.refId === id).status, 'declined');

  // событие приёмки ещё раз (повтор, сбой, ручной вызов) — нового чата нет
  const pilot = store.get().pilots.find((p) => p.id === id);
  assert.strictEqual(verifiedCase.onPilotAccepted(store.get(), store.newId, pilot), null);
  const gleb = userByEmail('gleb@vc.ru');
  assert.strictEqual(store.get().assistantChats.filter((c) => c.userId === gleb.id && /Кейс в резюме/.test(c.title)).length, 1);
  assert.strictEqual((await call(me, 'GET', '/resume')).data.resume.achievements.length, 0);

  // спор → решение в пользу исполнителя: предложение одно
  const id2 = await submittedPilot(biz, 'ex-botfabrika', 'Бот для записи');
  await call(biz, 'POST', `/pilots/${id2}/dispute`, { reason: 'Не согласны с замером' });
  assert.strictEqual(store.get().verifiedOffers.filter((o) => o.refId === id2).length, 0, 'спор — не приёмка');
  await call(biz, 'POST', `/pilots/${id2}/resolve_accept`, {});
  verifiedCase.onPilotAccepted(store.get(), store.newId, store.get().pilots.find((p) => p.id === id2));
  assert.strictEqual(store.get().verifiedOffers.filter((o) => o.refId === id2).length, 1);
  assert.strictEqual(store.get().assistantChats.filter((c) => c.userId === gleb.id && c.pending?.args?.pilot_id === id2).length, 1);

  // возврат денег бизнесу — не приёмка, предложения нет
  const id3 = await submittedPilot(biz, 'ex-botfabrika', 'Бот без результата');
  await call(biz, 'POST', `/pilots/${id3}/dispute`, { reason: 'KPI не достигнут' });
  await call(biz, 'POST', `/pilots/${id3}/resolve_refund`, {});
  assert.strictEqual(store.get().verifiedOffers.filter((o) => o.refId === id3).length, 0);
});

test('исполнитель без связи с пользователем — предложения нет, приёмка проходит', async () => {
  const ex = store.get().executors.find((e) => e.id === 'ex-kuban-data');
  delete ex.userId;
  const before = (store.get().verifiedOffers || []).length;
  const id = await submittedPilot(biz, 'ex-kuban-data', 'Прогноз спроса');
  const r = await call(biz, 'POST', `/pilots/${id}/accept`, {});
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.data.status, 'accepted');
  assert.strictEqual(store.get().verifiedOffers.length, before);
});

test('текст формулирует ИИ, но чужие цифры не проходят — остаётся шаблон', async () => {
  await signup({ name: 'Дина Рыбак', email: 'dina@vc.ru', role: 'executor', birthDate: '2004-07-07' });
  linkExecutor('ex-kuban-data', 'dina@vc.ru');

  // 1) ИИ с правильными цифрами — текст ИИ
  verifiedCase._setDraftImpl(async () => ({ message: 'Отличная работа! «Пекарня «Колос»» приняла пилот: время на накладную сократилось с 6 до 1 мин.', role: 'Разработчик распознавания', experience_text: 'Настроила распознавание накладных: время обработки 6 → 1 мин при цели 2.', achievement_title: 'Распознавание накладных для пекарни' }));
  const id = await submittedPilot(biz, 'ex-kuban-data', 'Накладные ИИ');
  await call(biz, 'POST', `/pilots/${id}/accept`, {});
  await verifiedCase.settled();
  let chat = chatsWithCase('dina@vc.ru').find((c) => c.pending.args.pilot_id === id);
  assert.match(chat.log[0].text, /^Отличная работа!.*Добавить это в резюме\?$/);
  assert.strictEqual(chat.pending.args.role, 'Разработчик распознавания');
  assert.match(chat.pending.details, /6 → 1 мин при цели 2/);

  // 2) ИИ «улучшил» цифры (в 6 раз, 83%) — эти поля заменяются шаблоном
  verifiedCase._setDraftImpl(async () => ({ message: 'Поздравляю! Время сократилось на 83%!', role: 'Аналитик', experience_text: 'Ускорил обработку в 6 раз, сэкономив 120 часов.', achievement_title: 'Экономия 120 часов' }));
  const id2 = await submittedPilot(biz, 'ex-kuban-data', 'Накладные 2');
  await call(biz, 'POST', `/pilots/${id2}/accept`, {});
  await verifiedCase.settled();
  chat = chatsWithCase('dina@vc.ru').find((c) => c.pending.args.pilot_id === id2);
  assert.match(chat.log[0].text, /^Поздравляю! Компания Пекарня «Колос» приняла ваш результат/);
  assert.ok(!/83|120/.test(chat.pending.details), 'выдуманных чисел нет');
  assert.strictEqual(chat.pending.args.role, 'Аналитик', 'поле без чисел из ИИ берётся');
  assert.match(chat.pending.args.experience_text, /6 → 1 мин/);

  // 3) ИИ недоступен — шаблон, приёмка не ломается
  verifiedCase._setDraftImpl(async () => {
    throw new Error('нет связи');
  });
  const id3 = await submittedPilot(biz, 'ex-kuban-data', 'Накладные 3');
  assert.strictEqual((await call(biz, 'POST', `/pilots/${id3}/accept`, {})).status, 200);
  await verifiedCase.settled();
  assert.match(chatsWithCase('dina@vc.ru').find((c) => c.pending.args.pilot_id === id3).log[0].text, /^Поздравляю!/);
});

test('пользователь просит поправить формулировку до подтверждения; цифры менять нельзя', async () => {
  const me = await signup({ name: 'Лев Ким', email: 'lev@vc.ru', role: 'executor', birthDate: '2004-08-08' });
  linkExecutor('ex-kuban-data', 'lev@vc.ru');
  const id = await submittedPilot(biz, 'ex-kuban-data', 'Накладные для Льва');
  await call(biz, 'POST', `/pilots/${id}/accept`, {});
  const chat = chatsWithCase('lev@vc.ru')[0];

  // модель сначала «округляет» (ошибка от сайта), потом исправляется
  const s = script([
    { name: 'add_verified_case', arguments: { pilot_id: id, experience_text: 'Ускорил обработку накладных на 83%.', add_to: 'achievement' } },
    { name: 'add_verified_case', arguments: { pilot_id: id, achievement_title: 'Автоматизация накладных: 6 → 1 мин', add_to: 'achievement' } },
  ]);
  assistant._setChatImpl(s.fn);
  let r = await call(me, 'POST', '/assistant/message', { text: 'Добавь только в достижения и назови короче', chat: chat.id });
  assert.strictEqual(r.status, 200);
  assert.ok(s.seen[0].messages.some((m) => m.function_call?.name === 'add_verified_case'), 'модель видит своё предложение');
  assert.ok(s.seen[0].messages.some((m) => /Событие платформы/.test(m.content || '')), 'и факты пилота');
  assert.match(s.seen[1].messages.at(-1).content, /нет в пилоте/);
  assert.match(r.data.pending.details, /Автоматизация накладных: 6 → 1 мин/);
  assert.ok(!/Опыт:/.test(r.data.pending.details));
  assert.strictEqual(store.get().verifiedOffers.find((o) => o.refId === id).status, 'offered', 'правка текста — не отказ');

  r = await call(me, 'POST', '/assistant/confirm', { id: r.data.pending.id, ok: true, chat: chat.id });
  const cv = (await call(me, 'GET', '/resume')).data.resume;
  assert.strictEqual(cv.experience.length, 0);
  assert.strictEqual(cv.achievements[0].title, 'Автоматизация накладных: 6 → 1 мин');
  assert.strictEqual(cv.achievements[0].verified, 'platform');

  // чужой пилот модель добавить не может
  const s2 = script([{ name: 'add_verified_case', arguments: { pilot_id: 'pl-чужой' } }, 'Такого кейса нет.']);
  assistant._setChatImpl(s2.fn);
  r = await call(me, 'POST', '/assistant/message', { text: 'Добавь кейс pl-чужой' });
  assert.strictEqual(r.data.pending, null);
  assert.match(s2.seen[1].messages.at(-1).content, /Нет подтверждённого кейса/);
});

test('у бизнеса нет функции add_verified_case', () => {
  assert.ok(assistant.toolsFor('executor').some((t) => t.name === 'add_verified_case'));
  assert.ok(!assistant.toolsFor('business').some((t) => t.name === 'add_verified_case'));
});

test('исполнитель, который сейчас в роли бизнеса, получает предложение в чат роли исполнителя', async () => {
  const me = await signup({ name: 'Лена Роль', email: 'lena@vc.ru', role: 'executor', birthDate: '2004-08-08' });
  linkExecutor('ex-docrobot', 'lena@vc.ru');
  const sw = await call(me, 'POST', '/me/role', { role: 'business', confirm: true });
  assert.strictEqual(sw.status, 200, JSON.stringify(sw.data));
  const id = await submittedPilot(biz, 'ex-docrobot', 'Сверка накладных');
  assert.strictEqual((await call(biz, 'POST', `/pilots/${id}/accept`, {})).status, 200);
  const chats = chatsWithCase('lena@vc.ru');
  assert.strictEqual(chats.length, 1, 'предложение создано');
  assert.strictEqual(chats[0].role, 'executor', 'чат роли исполнителя, а не бизнеса');
  // в роли бизнеса чата не видно, после переключения обратно — видно
  assert.ok(!(await call(me, 'GET', '/assistant/chats')).data.chats.some((c) => c.id === chats[0].id));
  assert.strictEqual((await call(me, 'POST', '/me/role', { role: 'executor', confirm: true })).status, 200);
  assert.ok((await call(me, 'GET', '/assistant/chats')).data.chats.some((c) => c.id === chats[0].id));
});
