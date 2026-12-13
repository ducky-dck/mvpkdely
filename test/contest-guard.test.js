'use strict';
// Защита конкурса прототипов от обхода: пустые решения, «никто не подошёл», зависший выбор, сговор.
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kdelu-cguard-'));
process.env.DATA_FILE = path.join(tmp, 'db.json');
process.env.AI_MODE = 'demo';
process.env.TRUST_PROXY = '1';
delete process.env.DEMO_DATA;
delete process.env.PAYMENTS_MODE;

const contests = require('../lib/contests');
const relations = require('../lib/relations');
const verifiedCase = require('../lib/verified-case');
const resume = require('../lib/resume');
const store = require('../lib/store');
const { createServer } = require('../server');

const DAY = 24 * 3600_000;

// «Модель» подменой: сценарий со словом ПУСТО отвечает пустым объектом, остальные — эталоном.
contests._setRunImpl(async (_messages, { doc, scenario }) => (/ПУСТО/.test(scenario.instruction) ? {} : { ...doc.gold }));

test('рейтинг: решение ниже порога точности — в конце таблицы и без места', () => {
  const good = { accuracy: 0.8, secPerDoc: 5, rubPer100: 20, score: 60 };
  const empty = { accuracy: 0, secPerDoc: 0, rubPer100: 0, score: 0 };
  const c = {
    participants: [
      { userId: 'u1', alias: 'Команда Ель', status: 'accepted' },
      { userId: 'u2', alias: 'Команда Сосна', status: 'accepted' },
    ],
    submissions: [
      { userId: 'u1', at: '2026-12-10T10:00:00.000Z', hidden: empty, final: empty },
      { userId: 'u2', at: '2026-12-10T11:00:00.000Z', hidden: good, final: good },
    ],
  };
  const rows = contests.ranking(c, 'final');
  assert.deepStrictEqual(rows.map((r) => [r.p.alias, r.place, r.qualified]), [
    ['Команда Сосна', 1, true],
    ['Команда Ель', null, false],
  ]);
});

test('связанные аккаунты: телефон и почта — явная связь, сеть — пометка; частные адреса не учитываются', () => {
  const db = {
    users: [{ id: 'a', email: 'boss@firm.ru' }, { id: 'b', email: 'friend@mail.ru' }, { id: 'c', email: 'other@mail.ru' }],
    resumes: [
      { userId: 'a', contacts: { phone: '+7 (918) 000-11-22', email: 'boss@firm.ru' } },
      { userId: 'b', contacts: { phone: '8 918 000 11 22', email: 'friend@mail.ru' } },
      { userId: 'c', contacts: { phone: '', email: 'boss@firm.ru' } },
    ],
  };
  assert.deepStrictEqual(relations.related(db, 'a', 'b'), ['phone']);
  assert.deepStrictEqual(relations.related(db, 'a', 'c'), ['email']);
  assert.ok(relations.isHard(['phone']) && !relations.isHard(['network']));
  for (const ip of ['127.0.0.1', '::1', '10.1.2.3', '192.168.0.5', '172.20.1.1', '100.70.0.1', '::ffff:10.0.0.1', 'unknown']) assert.ok(relations.isPrivate(ip), ip);
  relations.noteNetwork(db.users[1], '10.0.0.1');
  assert.strictEqual(db.users[1].netHashes, undefined, 'частный адрес не сохраняем');
  relations.noteNetwork(db.users[1], '95.24.1.7');
  relations.noteNetwork(db.users[2], '95.24.1.7');
  assert.ok(!db.users[1].netHashes[0].includes('95.24'), 'храним хэш, а не адрес');
  assert.deepStrictEqual(relations.related(db, 'b', 'c'), ['network']);
});

test('подтверждённый кейс: нет при связи с заказчиком и у пилота конкурса без банковской оплаты', () => {
  const db = {
    users: [
      { id: 'own', email: 'own@x.ru', role: 'business', roles: ['business'] },
      { id: 'exu', email: 'exu@x.ru', role: 'executor', roles: ['executor'], netHashes: ['h1'] },
    ],
    resumes: [],
    executors: [{ id: 'ex1', userId: 'exu', name: 'Исполнитель' }],
    pilots: [],
  };
  const pilot = (extra) => ({ id: `pl-${Math.random()}`, ownerId: 'own', executorId: 'ex1', status: 'accepted', title: 'Пилот', kpis: [], history: [], ...extra });
  const p1 = pilot({ contestId: 'ct-1', paymentMode: 'test' });
  assert.strictEqual(verifiedCase.onPilotAccepted(db, (x) => `${x}-1`, p1), null);
  assert.match(p1.history.at(-1).note, /тестовом режиме/);
  db.users[0].netHashes = ['h1'];
  const p2 = pilot({ paymentMode: 'bank' });
  assert.strictEqual(verifiedCase.onPilotAccepted(db, (x) => `${x}-2`, p2), null);
  assert.match(p2.history.at(-1).note, /связан с заказчиком: вход из одной сети/);
});

test('рейтинг резюме: подтверждённые кейсы считаются по разным заказчикам', () => {
  const ach = (clientId, i) => ({ id: `a${i}`, type: 'other', title: 'Кейс', verified: 'platform', refId: `pl${i}`, clientId });
  const base = { userId: 'u', personal: { firstName: 'А' }, achievements: [] };
  const user = { birthDate: '2003-05-05' };
  const conf = (achievements) => resume.rating({ ...base, achievements }, user).parts.confirmed;
  assert.strictEqual(conf([ach('c1', 1), ach('c1', 2), ach('c1', 3)]), conf([ach('c1', 1)]), 'три пилота у одного заказчика = один кейс');
  assert.ok(conf([ach('c1', 1), ach('c2', 2)]) > conf([ach('c1', 1)]), 'второй заказчик повышает рейтинг');
});

// ---------- API ----------
async function withServer(fn) {
  const server = createServer().listen(0);
  await new Promise((r) => server.once('listening', r));
  try {
    await fn(`http://127.0.0.1:${server.address().port}/api`);
  } finally {
    server.close();
  }
}
let ipN = 0;
function helpers(base) {
  const signup = async (body) => {
    const res = await fetch(`${base}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.9.0.${++ipN}` }, body: JSON.stringify({ password: 'abcdefgh1', consent: true, country: 'RU', region: 'Краснодарский край', ...body }) });
    assert.strictEqual(res.status, 200, await res.clone().text());
    return res.headers.get('set-cookie').split(';')[0];
  };
  const call = async (cookie, method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    return { status: res.status, data: JSON.parse(text || '{}'), text };
  };
  const executor = async (name, email, contactEmail = email) => {
    const ck = await signup({ name, email, role: 'executor', birthDate: '2003-05-05' });
    const [first, last] = name.split(' ');
    await call(ck, 'PUT', '/resume/blocks/personal', { value: { firstName: first, lastName: last, position: 'Аналитик данных' } });
    await call(ck, 'PUT', '/resume/blocks/contacts', { value: { phone: '', email: contactEmail } });
    await call(ck, 'PUT', '/resume/blocks/skills', { value: { hard: ['Excel', '1С', 'Python', 'Нейросети'], soft: ['Внимательность'] } });
    await call(ck, 'PUT', '/resume/blocks/format', { value: { workplace: 'remote', employment: 'project' } });
    return ck;
  };
  return { signup, call, executor };
}
const contestOf = (id) => store.get().contests.find((c) => c.id === id);
const GOOD = { instruction: 'Ты бухгалтер. Найди номер, дату, поставщика, ИНН, сумму и НДС.', format: '{"number":"","date":"","supplier":"","inn":"","total":0,"vat":0}' };
const EMPTY = { instruction: 'ПУСТО — просто ответь чем-нибудь', format: '{}' };

async function runContest(call, biz, people, names) {
  let r = await call(biz, 'POST', '/contests', { title: 'Накладные', task: 'Без ручного набора', type: 'invoice_extract', durationHours: 48, weights: 'price', fee: 4000 });
  const id = r.data.contest.id;
  await call(biz, 'POST', `/contests/${id}/examples`, { demo: true });
  await call(biz, 'POST', `/contests/${id}/gold`, { labels: {} });
  r = await call(biz, 'GET', `/contests/${id}/candidates`);
  const ids = names.map((nm) => r.data.candidates.find((c) => c.name === nm).resumeId);
  r = await call(biz, 'POST', `/contests/${id}/invite`, { resumeIds: ids });
  assert.strictEqual(r.status, 200, r.text);
  for (const p of people) assert.strictEqual((await call(p, 'POST', `/contests/${id}/accept`)).status, 200);
  assert.strictEqual((await call(biz, 'POST', `/contests/${id}/start`)).status, 200);
  return id;
}

test('API: пустое решение без места и оплаты; «Никто не подошёл»; выбор не висит дольше 7 дней; связанный аккаунт не пригласить', async () => {
  await withServer(async (base) => {
    const { signup, call, executor } = helpers(base);
    const biz = await signup({ name: 'Ольга', email: 'olga-g@ex.com', role: 'business', company: 'Пекарня' });
    const zhanna = await executor('Жанна Миро', 'zhanna-g@ex.com');
    const zakhar = await executor('Захар Лунин', 'zakhar-g@ex.com');
    await executor('Друг Владельца', 'friend-g@ex.com', 'olga-g@ex.com'); // в резюме — почта владелицы бизнеса

    // 1. пустое решение: 0 баллов, ниже порога, без места; оплату получает только прошедший порог
    const id1 = await runContest(call, biz, [zhanna, zakhar], ['Жанна М.', 'Захар Л.']);
    assert.strictEqual((await call(zhanna, 'POST', `/contests/${id1}/submit`, GOOD)).status, 200);
    let r = await call(zakhar, 'POST', `/contests/${id1}/submit`, EMPTY);
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.data.submission.hidden.score, 0, 'пустой ответ — 0 баллов даже в пресете «важнее цена»');
    r = await call(zakhar, 'GET', `/contests/${id1}`);
    const mine = r.data.contest.board.rows.find((x) => x.me);
    assert.deepStrictEqual([mine.place, mine.qualified], [null, false], 'во время конкурса участник видит, что не проходит порог');
    assert.strictEqual(r.data.contest.me.submissions[0].qualified, false);
    assert.strictEqual(r.data.contest.limits.minAccuracy, 0.3);
    contestOf(id1).deadlineAt = new Date(Date.now() - 1000).toISOString();
    r = await call(biz, 'GET', `/contests/${id1}`);
    let c = r.data.contest;
    assert.strictEqual(c.status, 'judging');
    assert.deepStrictEqual([c.escrow.held, c.escrow.paid, c.escrow.refunded], [8000, 4000, 4000], 'оплата — только решению выше порога, остальное — бизнесу');
    assert.ok(c.judgingUntil, 'срок выбора победителя виден бизнесу');
    const zakharAlias = contestOf(id1).participants.find((p) => p.name === 'Захар Л.').alias;
    r = await call(biz, 'POST', `/contests/${id1}/winner`, { alias: zakharAlias, amount: 30000 });
    assert.strictEqual(r.status, 409, 'решение ниже порога не может победить');
    r = await call(zakhar, 'GET', '/contests');
    assert.strictEqual(r.data.badges.length, 0, 'без записи «финалист»');

    // 2. «Никто не подошёл»: без пилота, с причиной; оплата прошедшим порог остаётся у них
    assert.strictEqual((await call(zhanna, 'POST', `/contests/${id1}/no-winner`, {})).status, 403, 'закрывает только бизнес');
    r = await call(biz, 'POST', `/contests/${id1}/no-winner`, { reason: 'Точность хорошая, но формат не подходит нашей 1С' });
    assert.strictEqual(r.status, 200, r.text);
    c = r.data.contest;
    assert.strictEqual(c.status, 'fallback');
    assert.match(c.fallback.reason, /без победителя: Точность хорошая/);
    assert.strictEqual(c.noWinner.reason, 'Точность хорошая, но формат не подходит нашей 1С');
    assert.ok(!store.get().pilots.some((p) => p.contestId === id1), 'пилот не создан');
    assert.strictEqual(c.escrow.paid, 4000);
    assert.strictEqual((await call(biz, 'POST', `/contests/${id1}/no-winner`, {})).status, 409, 'повторно нельзя');
    r = await call(zhanna, 'GET', '/contests');
    assert.strictEqual(r.data.badges[0].kind, 'finalist', 'финалист остаётся финалистом');

    // 3. бизнес молчит после таймера: через 7 дней конкурс закрывается сам, без победителя
    const id2 = await runContest(call, biz, [zhanna, zakhar], ['Жанна М.', 'Захар Л.']);
    await call(zhanna, 'POST', `/contests/${id2}/submit`, GOOD);
    await call(zakhar, 'POST', `/contests/${id2}/submit`, GOOD);
    contestOf(id2).deadlineAt = new Date(Date.now() - 1000).toISOString();
    assert.strictEqual((await call(biz, 'GET', `/contests/${id2}`)).data.contest.status, 'judging');
    contestOf(id2).closedAt = new Date(Date.now() - 7 * DAY - 1000).toISOString();
    r = await call(zakhar, 'GET', `/contests/${id2}`);
    assert.strictEqual(r.data.contest.status, 'fallback');
    assert.match(r.data.contest.fallback.reason, /не выбрали за 7 дней/);
    assert.strictEqual(contestOf(id2).noWinner.reason, 'timeout');

    // 4. ни одно решение не прошло порог: конкурс уходит в обычный подбор, деньги — бизнесу
    const id3 = await runContest(call, biz, [zhanna, zakhar], ['Жанна М.', 'Захар Л.']);
    await call(zhanna, 'POST', `/contests/${id3}/submit`, EMPTY);
    await call(zakhar, 'POST', `/contests/${id3}/submit`, EMPTY);
    contestOf(id3).deadlineAt = new Date(Date.now() - 1000).toISOString();
    r = await call(biz, 'GET', `/contests/${id3}`);
    assert.strictEqual(r.data.contest.status, 'fallback');
    assert.match(r.data.contest.fallback.reason, /порог точности 30%/);
    assert.deepStrictEqual([r.data.contest.escrow.paid, r.data.contest.escrow.refunded], [0, 8000]);

    // 5. связанный аккаунт (в резюме — почта владелицы): виден с пометкой, пригласить нельзя
    r = await call(biz, 'POST', '/contests', { title: 'Ещё', type: 'invoice_extract', durationHours: 48, fee: 4000 });
    const id4 = r.data.contest.id;
    await call(biz, 'POST', `/contests/${id4}/examples`, { demo: true });
    await call(biz, 'POST', `/contests/${id4}/gold`, { labels: {} });
    r = await call(biz, 'GET', `/contests/${id4}/candidates`);
    const friend = r.data.candidates.find((x) => x.name === 'Друг В.');
    assert.ok(friend, r.text);
    assert.deepStrictEqual(friend.related, { blocked: true, label: 'общая почта' });
    assert.strictEqual(r.data.candidates.find((x) => x.name === 'Жанна М.').related, null);
    r = await call(biz, 'POST', `/contests/${id4}/invite`, { resumeIds: [friend.resumeId, r.data.candidates.find((x) => x.name === 'Жанна М.').resumeId] });
    assert.strictEqual(r.status, 409);
    assert.match(r.data.error, /связанный с вами аккаунт \(общая почта\)/);
  });
});
