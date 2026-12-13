'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kdelu-contests-'));
process.env.DATA_FILE = path.join(tmp, 'db.json');
process.env.AI_MODE = 'demo';
process.env.TRUST_PROXY = '1';
delete process.env.DEMO_DATA; // в подборе — только настоящие пользователи этого теста

const contests = require('../lib/contests');
const types = require('../lib/contest-types');
const store = require('../lib/store');
const { createServer } = require('../server');

const HOUR = 3600_000;
let n = 0;
const newId = (p) => `${p}-t${++n}`;

// ИИ — подменой: «модель» отвечает эталоном, но без ИНН, если сценарий о нём не просит.
contests._setRunImpl(async (messages, { doc, scenario }) => {
  const out = { ...doc.gold };
  if (!/ИНН/i.test(scenario.instruction)) delete out.inn;
  return out;
});

test('время конкурса: от 24 часов до 14 дней, иначе отказ на сервере', () => {
  assert.throws(() => contests.validateDuration(23), /не меньше 24/);
  assert.throws(() => contests.validateDuration(15 * 24), /не больше 14 дней/);
  assert.throws(() => contests.validateDuration(1), /не меньше 24/);
  assert.throws(() => contests.validateDuration(0.5), /целым числом/);
  assert.throws(() => contests.validateDuration(''), /целым числом/);
  assert.strictEqual(contests.validateDuration(24), 24);
  assert.strictEqual(contests.validateDuration('72'), 72);
  assert.strictEqual(contests.validateDuration(14 * 24), 336);
});

test('разбиение данных: 30% открытых, 35% скрытых, 35% финальных, без пересечений, детерминированно', () => {
  const ids = Array.from({ length: 40 }, (_, i) => `cx-${i}`);
  const a = contests.splitData(ids, 'salt');
  assert.deepStrictEqual([a.open.length, a.hidden.length, a.final.length], [12, 14, 14]);
  const all = [...a.open, ...a.hidden, ...a.final];
  assert.strictEqual(new Set(all).size, 40);
  assert.deepStrictEqual(contests.splitData(ids, 'salt'), a, 'та же соль — то же разбиение');
  assert.notDeepStrictEqual(contests.splitData(ids, 'other').open, a.open, 'другая соль — другое разбиение');
  const b = contests.splitData(ids.slice(0, 30), 'x');
  assert.deepStrictEqual([b.open.length, b.hidden.length, b.final.length], [9, 11, 10]);
});

test('метрика и балл считает код по пресету весов', () => {
  const m = { accuracy: 0.9, secPerDoc: 2, rubPer100: 10 };
  // скорость: 1 − 2/20 = 0.9; цена: 1 − 10/50 = 0.8
  // скорость и цена — бонус к точности: 100 × точность × (вес точности + вес скорости × скорость + вес цены × цена)
  assert.strictEqual(contests.scoreOf(m, 'balanced'), 84.6); // 90 × (0.6 + 0.2·0.9 + 0.2·0.8)
  assert.strictEqual(contests.scoreOf(m, 'accuracy'), 85.95); // 90 × (0.7 + 0.15·0.9 + 0.15·0.8)
  assert.strictEqual(contests.scoreOf(m, 'price'), 81.9); // 90 × (0.5 + 0.1·0.9 + 0.4·0.8)
  // пустой ответ: мгновенный и бесплатный, но без единого верного поля — 0 баллов в любом пресете
  for (const w of ['balanced', 'accuracy', 'price']) assert.strictEqual(contests.scoreOf({ accuracy: 0, secPerDoc: 0, rubPer100: 0 }, w), 0);
  const res = [
    { acc: 1, ms: 1000, chars: 3000 },
    { acc: 0.5, ms: 3000, chars: 3000 },
  ];
  const mm = contests.metricsOf(res, 'balanced');
  assert.strictEqual(mm.accuracy, 0.75);
  assert.strictEqual(mm.secPerDoc, 2);
  assert.strictEqual(mm.rubPer100, 40); // 3000 знаков ≈ 1000 токенов ≈ 0,4 ₽ на документ
  // сравнение с эталоном: формат даты и суммы не важен
  const T = types.TYPES.invoice_extract;
  assert.ok(T.same('date', '14.03.2026', '2026-03-14'));
  assert.ok(T.same('date', '3 марта 2026', '2026-03-03'));
  assert.ok(T.same('total', '37 450,00', 37450));
  assert.ok(T.same('supplier', 'ООО Мука Юга', 'ООО «Мука Юга»'));
  assert.ok(!T.same('inn', '', '2311045678'));
});

test('обезличивание не портит ИНН и суммы, но скрывает телефон, почту и ФИО', () => {
  const t = types.anonymize('Поставщик: ИП Петров А. В., ИНН 231104567812, тел. +7 (861) 245-12-34, buh@x.ru\nИтого: 7 638,00');
  assert.match(t, /ИНН 231104567812/);
  assert.match(t, /7 638,00/);
  assert.doesNotMatch(t, /245-12-34|buh@x\.ru|Петров/);
});

test('при равенстве балла выше тот, кто отправил раньше', () => {
  const metrics = { accuracy: 1, secPerDoc: 0, rubPer100: 0, score: 100 };
  const c = {
    participants: [
      { userId: 'u1', alias: 'Команда Ель', status: 'accepted' },
      { userId: 'u2', alias: 'Команда Сосна', status: 'accepted' },
    ],
    submissions: [
      { userId: 'u1', at: '2026-12-10T10:00:00.000Z', hidden: metrics, final: metrics },
      { userId: 'u2', at: '2026-12-10T09:00:00.000Z', hidden: metrics, final: metrics },
    ],
  };
  assert.deepStrictEqual(contests.ranking(c, 'hidden').map((r) => r.p.alias), ['Команда Сосна', 'Команда Ель']);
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
  const reg = { password: 'abcdefgh1', consent: true, country: 'RU', region: 'Краснодарский край' };
  const signup = async (body) => {
    const res = await fetch(`${base}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.7.0.${++ipN}` }, body: JSON.stringify({ ...reg, ...body }) });
    assert.strictEqual(res.status, 200, await res.clone().text());
    return res.headers.get('set-cookie').split(';')[0];
  };
  const call = async (cookie, method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    return { status: res.status, data: JSON.parse(text || '{}'), text };
  };
  const executor = async (name, email, position) => {
    const ck = await signup({ name, email, role: 'executor', birthDate: '2003-05-05' });
    const [first, last] = name.split(' ');
    await call(ck, 'PUT', '/resume/blocks/personal', { value: { firstName: first, lastName: last, position } });
    await call(ck, 'PUT', '/resume/blocks/contacts', { value: { phone: '+7 900 111-22-33', email } });
    await call(ck, 'PUT', '/resume/blocks/skills', { value: { hard: ['Excel', '1С', 'Python', 'Нейросети'], soft: ['Внимательность'] } });
    await call(ck, 'PUT', '/resume/blocks/format', { value: { workplace: 'remote', employment: 'project' } });
    return ck;
  };
  return { signup, call, executor };
}

const contestOf = (id) => store.get().contests.find((c) => c.id === id);

async function readyContest(call, biz, extra = {}) {
  let r = await call(biz, 'POST', '/contests', { title: 'Накладные поставщиков в 1С', task: 'Вносить накладные без ручного набора', type: 'invoice_extract', durationHours: 48, weights: 'accuracy', fee: 4000, ...extra });
  assert.strictEqual(r.status, 200, r.text);
  const id = r.data.contest.id;
  r = await call(biz, 'POST', `/contests/${id}/examples`, { demo: true });
  assert.strictEqual(r.status, 200, r.text);
  assert.strictEqual(r.data.contest.examples.length, 36);
  r = await call(biz, 'POST', `/contests/${id}/gold`, { labels: {} });
  assert.strictEqual(r.status, 200, r.text);
  assert.deepStrictEqual(r.data.contest.counts, { open: 11, hidden: 13, final: 12, total: 36 });
  return id;
}

test('API: время, короткий список, слепая таблица, лимит отправок, дедлайн, победитель и права', async () => {
  await withServer(async (base) => {
    const { signup, call, executor } = helpers(base);
    const biz = await signup({ name: 'Ольга', email: 'olga-c@ex.com', role: 'business', company: 'Пекарня «Колос»' });
    const biz2 = await signup({ name: 'Иван', email: 'ivan-c@ex.com', role: 'business', company: 'Другая' });
    const anna = await executor('Анна Белова', 'anna-c@ex.com', 'Аналитик данных');
    const boris = await executor('Борис Котов', 'boris-c@ex.com', 'Разработчик автоматизации');
    const outsider = await executor('Вера Лис', 'vera-c@ex.com', 'Аналитик');
    const guest = '';

    // время: минута, час и 23 часа отклоняются сервером, как и 15 дней
    for (const h of [1 / 60, 1, 23, 15 * 24]) {
      const r = await call(biz, 'POST', '/contests', { title: 'X', type: 'invoice_extract', durationHours: h, fee: 4000 });
      assert.strictEqual(r.status, 400, `durationHours=${h}`);
    }
    assert.strictEqual((await call(anna, 'POST', '/contests', { title: 'X', type: 'invoice_extract', durationHours: 48, fee: 4000 })).status, 403, 'исполнитель не устраивает конкурс');
    assert.strictEqual((await call(guest, 'GET', '/contests')).status, 401);

    const id = await readyContest(call, biz);
    // черновик: время меняется, но тоже с проверкой
    assert.strictEqual((await call(biz, 'PUT', `/contests/${id}`, { durationHours: 23 })).status, 400);
    assert.strictEqual((await call(biz, 'PUT', `/contests/${id}`, { durationHours: 72 })).data.contest.durationHours, 72);

    // посторонние не видят конкурс
    assert.strictEqual((await call(biz2, 'GET', `/contests/${id}`)).status, 404);
    assert.strictEqual((await call(anna, 'GET', `/contests/${id}`)).status, 404, 'до приглашения исполнитель конкурса не видит');

    // короткий список с причинами
    let r = await call(biz, 'GET', `/contests/${id}/candidates`);
    assert.strictEqual(r.status, 200, r.text);
    const byName = (nm) => r.data.candidates.find((c) => c.name === nm);
    assert.ok(byName('Анна Б.') && byName('Борис К.'), 'кандидаты из подбора');
    assert.ok(byName('Анна Б.').reasons.length > 0, 'причины выбора');
    assert.ok(!('userId' in byName('Анна Б.')), 'бизнес не получает id пользователя');
    assert.strictEqual((await call(biz, 'POST', `/contests/${id}/invite`, { resumeIds: [byName('Анна Б.').resumeId] })).status, 400, 'меньше двух — нельзя');
    r = await call(biz, 'POST', `/contests/${id}/invite`, { resumeIds: [byName('Анна Б.').resumeId, byName('Борис К.').resumeId] });
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual(r.data.contest.status, 'inviting');

    assert.strictEqual((await call(outsider, 'GET', `/contests/${id}`)).status, 404);
    assert.strictEqual((await call(biz, 'POST', `/contests/${id}/start`)).status, 409, 'старт только после двух согласий');
    r = await call(anna, 'GET', '/contests');
    assert.strictEqual(r.data.contests[0].myStatus, 'invited');
    assert.strictEqual(r.data.contests[0].openData, undefined);
    assert.strictEqual((await call(anna, 'POST', `/contests/${id}/submit`, { instruction: 'Достань поля', format: '{}' })).status, 403, 'до согласия решение не принимается');
    assert.strictEqual((await call(anna, 'POST', `/contests/${id}/accept`, { mentor: 'Наставник — Сергей' })).status, 200);
    assert.strictEqual((await call(boris, 'POST', `/contests/${id}/accept`)).status, 200);
    r = await call(biz, 'POST', `/contests/${id}/start`);
    assert.strictEqual(r.data.contest.status, 'open');
    assert.strictEqual(r.data.contest.escrow.held, 8000, 'эскроу: 2 × 4000');
    const deadline = Date.parse(r.data.contest.deadlineAt);
    assert.ok(Math.abs(deadline - Date.now() - 72 * HOUR) < 60_000);

    // участник видит открытые данные с ответами, но не скрытые и не финальные
    r = await call(anna, 'GET', `/contests/${id}`);
    const av = r.data.contest;
    assert.strictEqual(av.openData.length, 11);
    assert.ok(av.openData[0].gold);
    assert.strictEqual(av.examples, undefined);
    assert.strictEqual(av.finalData, undefined);
    const hiddenText = contestOf(id).examples.find((x) => x.set === 'hidden').text;
    assert.ok(!r.text.includes(JSON.stringify(hiddenText).slice(1, -1)), 'скрытых документов у участника нет');

    // отправки: 3 в сутки, четвёртая — 429
    const goodInstr = 'Ты бухгалтер. Найди номер, дату, поставщика, его ИНН, сумму и НДС.';
    const fmt = '{"number":"","date":"","supplier":"","inn":"","total":0,"vat":0}';
    for (let i = 0; i < 3; i++) {
      r = await call(anna, 'POST', `/contests/${id}/submit`, { instruction: goodInstr + ' Попытка ' + i, format: fmt });
      assert.strictEqual(r.status, 200, r.text);
    }
    assert.strictEqual(r.data.submission.hidden.accuracy, 1);
    r = await call(anna, 'POST', `/contests/${id}/submit`, { instruction: goodInstr, format: fmt });
    assert.strictEqual(r.status, 429);
    assert.ok(r.data.nextAt);
    const borisInstr = 'Секретный сценарий Бориса: номер, дата, поставщик, суммы.';
    r = await call(boris, 'POST', `/contests/${id}/submit`, { instruction: borisInstr, format: fmt });
    assert.strictEqual(r.status, 200, r.text);
    assert.ok(r.data.submission.hidden.accuracy < 1, 'без ИНН точность ниже');

    // слепая таблица: псевдонимы и цифры, без чужих сценариев и имён
    r = await call(anna, 'GET', `/contests/${id}`);
    assert.ok(!r.text.includes('Секретный сценарий Бориса'), 'чужой сценарий не виден');
    assert.ok(!r.text.includes('Борис'), 'имена соперников не видны');
    assert.strictEqual(r.data.contest.board.set, 'hidden');
    assert.strictEqual(r.data.contest.board.rows.length, 2);
    assert.ok(r.data.contest.board.rows[0].me);
    assert.strictEqual(r.data.contest.board.rows[0].attempts, 3);
    assert.strictEqual(r.data.contest.me.attemptsLeft, 0);
    assert.strictEqual(r.data.contest.me.submissions.length, 3, 'свои сценарии участник видит');
    r = await call(biz, 'GET', `/contests/${id}`);
    assert.ok(!r.text.includes('Секретный сценарий Бориса') && !r.text.includes(goodInstr), 'бизнес не видит сценарии');
    assert.ok(!r.data.contest.board.rows.some((x) => 'final' in x));
    assert.strictEqual(r.data.contest.answers.length, 0, 'до дедлайна — без примеров ответов');

    // согласие на раскрытие у Бориса
    assert.strictEqual((await call(boris, 'POST', `/contests/${id}/consent`, { reveal: true })).status, 200);

    // дедлайн прошёл — ленивое закрытие при следующем обращении
    contestOf(id).deadlineAt = new Date(Date.now() - 1000).toISOString();
    assert.strictEqual((await call(boris, 'POST', `/contests/${id}/submit`, { instruction: borisInstr, format: fmt })).status, 409, 'после дедлайна отправки закрыты');
    r = await call(biz, 'GET', `/contests/${id}`);
    let c = r.data.contest;
    assert.strictEqual(c.status, 'judging');
    assert.strictEqual(c.board.set, 'final');
    assert.strictEqual(c.board.rows[0].alias, contestOf(id).participants.find((p) => p.name === 'Анна Б.').alias, 'места — по финальным данным');
    assert.strictEqual(c.board.rows[0].accuracy, 1);
    assert.deepStrictEqual([c.escrow.paid, c.escrow.balance], [8000, 0], 'оба финалиста получили оплату участия');
    assert.strictEqual(c.answers.length, 2);
    assert.ok(c.answers.every((a) => a.samples.length === 3 && a.scenario === null), 'примеры ответов есть, сценариев нет');
    const finalHits = c.answers[0].samples.every((s) => contestOf(id).examples.find((x) => x.text === s.text).set === 'final');
    assert.ok(finalHits, 'примеры — на финальных данных');

    // после дедлайна: финальные данные и решения с согласия авторов
    r = await call(anna, 'GET', `/contests/${id}`);
    assert.strictEqual(r.data.contest.finalData.length, 12);
    assert.strictEqual(r.data.contest.revealed.length, 1);
    assert.strictEqual(r.data.contest.revealed[0].instruction, borisInstr);
    r = await call(boris, 'GET', `/contests/${id}`);
    assert.strictEqual(r.data.contest.revealed.length, 0, 'Анна не давала согласия');
    r = await call(anna, 'GET', '/contests');
    assert.strictEqual(r.data.badges[0].kind, 'finalist');
    assert.strictEqual(r.data.badges[0].place, 1);

    // победитель → пилот с KPI от его метрики; права — только после оплаты
    const annaAlias = contestOf(id).participants.find((p) => p.name === 'Анна Б.').alias;
    assert.strictEqual((await call(anna, 'POST', `/contests/${id}/winner`, { alias: annaAlias, amount: 30000 })).status, 403);
    assert.strictEqual((await call(biz2, 'POST', `/contests/${id}/winner`, { alias: annaAlias, amount: 30000 })).status, 404);
    r = await call(biz, 'POST', `/contests/${id}/winner`, { alias: annaAlias, amount: 30000, durationDays: 30 });
    assert.strictEqual(r.status, 200, r.text);
    c = r.data.contest;
    assert.strictEqual(c.status, 'closed');
    const pilot = store.get().pilots.find((p) => p.id === r.data.pilotId);
    assert.strictEqual(pilot.contestId, id);
    assert.strictEqual(pilot.kpis[0].name, 'Время на документ', 'точность 100% — KPI по скорости');
    const ex = store.get().executors.find((e) => e.id === pilot.executorId);
    const annaUser = store.get().users.find((u) => u.email === 'anna-c@ex.com');
    assert.strictEqual(ex.userId, annaUser.id, 'исполнитель каталога связан с пользователем');
    assert.ok(c.answers.every((a) => a.scenario === null), 'до оплаты сценарий победителя закрыт');
    assert.strictEqual((await call(biz, 'POST', `/pilots/${pilot.id}/pay`)).status, 200);
    r = await call(biz, 'GET', `/contests/${id}`);
    const win = r.data.contest.answers.find((a) => a.alias === annaAlias);
    const lose = r.data.contest.answers.find((a) => a.alias !== annaAlias);
    assert.match(win.scenario.instruction, /Ты бухгалтер/);
    assert.strictEqual(lose.scenario, null, 'у проигравшего бизнес видит только примеры ответов');
    r = await call(anna, 'GET', '/contests');
    assert.strictEqual(r.data.badges[0].kind, 'winner');
  });
});

test('меньше двух согласий: отказ — сразу в обычный подбор; молчание — к сроку старта', async () => {
  await withServer(async (base) => {
    const { signup, call, executor } = helpers(base);
    const biz = await signup({ name: 'Мария', email: 'maria-c@ex.com', role: 'business', company: 'Кофейня' });
    const gleb = await executor('Глеб Орлов', 'gleb-c@ex.com', 'Аналитик данных');
    const dina = await executor('Дина Сокол', 'dina-c@ex.com', 'Аналитик данных');

    const id1 = await readyContest(call, biz);
    let r = await call(biz, 'GET', `/contests/${id1}/candidates`);
    const ids = ['Глеб О.', 'Дина С.'].map((nm) => r.data.candidates.find((c) => c.name === nm).resumeId);
    await call(biz, 'POST', `/contests/${id1}/invite`, { resumeIds: ids });
    assert.strictEqual((await call(gleb, 'POST', `/contests/${id1}/decline`)).status, 200);
    r = await call(biz, 'GET', `/contests/${id1}`);
    assert.strictEqual(r.data.contest.status, 'fallback');
    const op = store.get().openings.find((o) => o.id === r.data.contest.fallback.openingId);
    assert.ok(op && op.ownerId === store.get().users.find((u) => u.email === 'maria-c@ex.com').id, 'черновик вакансии для обычного подбора');

    const id2 = await readyContest(call, biz);
    await call(biz, 'POST', `/contests/${id2}/invite`, { resumeIds: ids });
    await call(dina, 'POST', `/contests/${id2}/accept`);
    r = await call(biz, 'GET', `/contests/${id2}`);
    assert.strictEqual(r.data.contest.status, 'inviting', 'Глеб ещё может ответить');
    contestOf(id2).startsAt = new Date(Date.now() - 1000).toISOString();
    r = await call(dina, 'GET', `/contests/${id2}`);
    assert.strictEqual(r.data.contest.status, 'fallback');
    assert.match(r.data.contest.fallback.reason, /меньше двух/);
    assert.strictEqual(r.data.contest.openData, undefined);
  });
});
