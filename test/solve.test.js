'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kdelu-solve-'));
process.env.DATA_FILE = path.join(tmp, 'db.json');
process.env.AI_MODE = 'demo';
process.env.TRUST_PROXY = '1';
process.env.DEMO_DATA = '1'; // демо-резюме — чтобы внутренний подбор что-то нашёл

const plans = require('../lib/plans');
const assistant = require('../lib/assistant');
const { createServer } = require('../server');

const VARIANT = {
  title: 'Сервис + настройка специалистом',
  approach: 'amoCRM с ИИ-ботом принимает заявки из мессенджеров, специалист настраивает воронку',
  ai_takes: ['ответы на типовые вопросы', 'запись заявок в CRM'],
  services: [{ name: 'amoCRM', plan: 'Расширенный', monthly_rub: 6495, source_url: 'https://www.amocrm.ru/prices' }],
  setup_rub: 60000,
  staff_after: 5,
  stages: [
    { title: 'Аудит: что делает каждая должность', days: 5 },
    { title: 'Подключение amoCRM и ИИ-бота', days: 10, specialist_role: 'Интегратор amoCRM', specialist_skills: ['amoCRM', 'Чат-боты'] },
    { title: 'Проверка параллельно с людьми', days: 15, parallel_test: true },
  ],
  risks: ['ИИ ошибается в сложных заказах'],
};

test('экономика и план: деньги считает код, шаги по сокращению — после контрольной точки', () => {
  const v = plans.normalizeVariant(VARIANT);
  const e = plans.economics(v, { staffBefore: 10, salary: 60000, salaryAssumed: true });
  assert.strictEqual(e.payrollBefore, Math.round(10 * 60000 * 1.302));
  assert.strictEqual(e.severance, 5 * 60000 * 2);
  assert.strictEqual(e.savingsMonthly, e.payrollBefore - e.payrollAfter - 6495);
  assert.ok(e.assumptions.some((a) => /допущение/.test(a)));
  const plan = plans.buildPlan(v, e, { start: '2026-12-14' });
  const gate = plan.findIndex((s) => s.kind === 'checkpoint' && s.gate);
  const firstLegal = plan.findIndex((s) => s.kind === 'legal');
  assert.ok(gate > 0 && firstLegal > gate, 'сокращение — только после проверки');
  assert.ok(plan.every((s) => ![0, 6].includes(new Date(`${s.start}T12:00:00Z`).getUTCDay()) || s.kind === 'wait'), 'этапы не начинаются в выходные');
  assert.ok(!plan.some((s) => s.kind !== 'wait' && s.start.slice(5) === '01-05'), 'новогодние каникулы — нерабочие');
  for (let i = 1; i < plan.length; i++) assert.ok(plan[i].start > plan[i - 1].end, 'этапы идут друг за другом');
});

test('решение пользователя перестраивает план и меняется позже', () => {
  const v = plans.normalizeVariant(VARIANT);
  const e = plans.economics(v, { staffBefore: 10, salary: 60000 });
  const project = { plan: plans.buildPlan(v, e, { start: '2026-12-14' }), startedAt: '2026-12-14' };
  const st = project.plan.find((s) => s.specialist);
  const d = plans.decisionFor(st, { candidates: [{ resumeId: 'r1', position: 'Интегратор' }], executors: [] });
  const endBefore = project.plan[project.plan.length - 1].end;
  plans.applyDecision(project, d, 'hire', 'нужен свой человек');
  assert.ok(project.plan.some((s) => s.hireFor === st.id), 'добавлен этап найма');
  assert.ok(project.plan[project.plan.length - 1].end > endBefore, 'срок вырос на найм');
  plans.applyDecision(project, d, 'self');
  assert.ok(!project.plan.some((s) => s.hireFor === st.id), 'этап найма убран при смене решения');
  assert.strictEqual(d.history.length, 1);
  assert.strictEqual(d.history[0].option, 'hire');
});

function script(steps) {
  return async () => {
    const next = steps.shift();
    if (!next) return { message: { role: 'assistant', content: 'Готово.' } };
    return { message: typeof next === 'string' ? { role: 'assistant', content: next } : { role: 'assistant', content: '', function_call: next } };
  };
}

test('API: фраза → варианты → проект с планом, решениями и контрольной точкой; чат переносится', async () => {
  const server = createServer().listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  try {
    const reg = await fetch(`${base}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.9.0.1' }, body: JSON.stringify({ name: 'Ольга', email: 'olga@ex.com', password: 'abcdefgh1', consent: true, offer: true, country: 'RU', region: 'Краснодарский край', role: 'business', company: 'Пекарня' }) });
    const cookie = reg.headers.get('set-cookie').split(';')[0];
    const call = async (method, url, body) => {
      const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, data: await res.json() };
    };

    assistant._setChatImpl(script([
      { name: 'find_prices', arguments: { platform: 'amoCRM' } },
      { name: 'propose_solutions', arguments: { request: 'у меня 10 сотрудников, оставить 5', summary: 'Штат 10 → 5: заявки принимает ИИ', staff_before: 10, avg_salary_rub: 60000, salary_known: false, variants: [{ ...VARIANT, kind: 'hire' }, { ...VARIANT, kind: 'ready', title: 'Готовый сервис — настроите сами', setup_rub: 0, stages: VARIANT.stages.map((st) => ({ ...st, specialist_role: undefined })) }, { ...VARIANT, kind: 'alternative', title: 'Голосовой робот', services: [{ name: 'Zvonobot', monthly_rub: 3000, source_url: 'https://zvonobot.ru/prices' }], stages: VARIANT.stages.map((st) => ({ ...st, specialist_role: undefined })) }] } },
      'Вот два варианта. Какой выбираете?',
      { name: 'create_project', arguments: { variant: 2 } }, // вариант с исполнителем
    ]));
    let r = await call('POST', '/assistant/message', { text: 'У меня 10 сотрудников, нужно сократить до 5 и заменить ИИ' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    const cards = r.data.log.find((m) => m.role === 'variants');
    assert.strictEqual(cards.items.length, 3);
    assert.deepStrictEqual(cards.items.map((c) => c.kind), ['ready', 'hire', 'alternative'], 'порядок: готовое → исполнитель → другой подход');
    assert.ok(cards.items[0].e.savingsMonthly > 0);

    r = await call('POST', '/assistant/message', { text: 'Первый' });
    assert.ok(r.data.pending, 'создание проекта — с подтверждением');
    r = await call('POST', '/assistant/confirm', { id: r.data.pending.id, ok: true });
    assert.match(r.data.navigate, /^#\/project\//);
    assert.ok(r.data.log.some((m) => m.role === 'project'), 'общий чат начат заново');
    assert.ok(!r.data.log.some((m) => m.role === 'variants'));
    const id = r.data.navigate.split('/').pop();

    r = await call('GET', `/solutions/${id}`);
    const p = r.data.project;
    assert.ok(p.chat.log.some((m) => m.role === 'variants'), 'переписка перенесена в проект');
    assert.ok(p.plan.length >= 8);
    assert.strictEqual(p.decisions.length, 1, 'этапу со специалистом — решение пользователя');
    assert.ok(p.decisions[0].options.find((o) => o.id === 'hire'));
    assert.ok(p.forecast.end);
    const legal = p.plan.find((s) => s.kind === 'legal');
    assert.strictEqual(legal.open, false, 'сокращение закрыто до контрольной точки');
    assert.strictEqual((await call('POST', `/solutions/${id}/stage`, { stageId: legal.id, action: 'doing' })).status, 409);

    r = await call('POST', `/solutions/${id}/decision`, { decisionId: p.decisions[0].id, option: 'hire' });
    assert.strictEqual(r.data.project.decisions[0].chosen, 'hire');
    assert.ok(r.data.project.plan.some((s) => /^Найм/.test(s.title)));

    const first = r.data.project.plan[0];
    r = await call('POST', `/solutions/${id}/stage`, { stageId: first.id, action: 'done' });
    assert.strictEqual(r.data.project.plan[0].status, 'done');

    const gate = r.data.project.plan.find((s) => s.kind === 'checkpoint' && s.gate);
    r = await call('POST', `/solutions/${id}/checkpoint`, { stageId: gate.id, facts: { aiShare: 20, errors: 12 } });
    assert.strictEqual(r.data.checkpoint.passed, false);
    assert.ok(r.data.checkpoint.analysis.recommendations.length);
    assert.strictEqual(r.data.project.plan.find((s) => s.kind === 'legal').open, false, 'замена не заработала — сокращение закрыто');
    r = await call('POST', `/solutions/${id}/checkpoint`, { stageId: gate.id, facts: { aiShare: 55, errors: 3, cost: 6500 } });
    assert.strictEqual(r.data.checkpoint.passed, true);
    assert.strictEqual(r.data.project.plan.find((s) => s.kind === 'legal').open, true);

    r = await call('GET', '/solutions');
    assert.strictEqual(r.data.projects.length, 1);

    // «Найти специалиста» на этапе: сразу конкретные люди и исполнители
    const spSt = p.plan.find((s) => s.specialist);
    r = await call('GET', `/solutions/${id}/stage/${spSt.id}/specialists`);
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.stage.id, spSt.id);
    assert.ok(Array.isArray(r.data.candidates) && Array.isArray(r.data.executors));
    assert.strictEqual((await call('GET', `/solutions/${id}/stage/nope/specialists`)).status, 404);

    // «Другие варианты»: отдельный проект, повторный выбор не создаёт дубль
    assert.ok(p.alternatives.length >= 1 && p.alternatives[0].canOpen);
    r = await call('POST', `/solutions/${id}/alternative`, { index: 0 });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.created, true);
    const altId = r.data.projectId;
    assert.notStrictEqual(altId, id);
    r = await call('POST', `/solutions/${id}/alternative`, { index: 0 });
    assert.deepStrictEqual(r.data, { projectId: altId, created: false });
    r = await call('GET', `/solutions/${altId}`);
    assert.strictEqual(r.data.project.alternativeOf, id);
    assert.strictEqual(r.data.project.alternatives.length, 0);
    r = await call('GET', `/solutions/${id}`);
    assert.strictEqual(r.data.project.alternatives[0].projectId, altId, 'исходный проект помнит созданный вариант');
    assert.strictEqual((await call('POST', `/solutions/${id}/alternative`, { index: 9 })).status, 404);

    // чат проекта: свои функции
    assistant._setChatImpl(script([{ name: 'get_plan', arguments: {} }, 'Сейчас этап подключения.']));
    r = await call('POST', `/solutions/${id}/chat`, { text: 'Что сейчас делать?' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.chat.log.slice(-1)[0].text, 'Сейчас этап подключения.');

    // чужой проект не открыть
    const reg2 = await fetch(`${base}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.9.0.2' }, body: JSON.stringify({ name: 'Иван', email: 'ivan@ex.com', password: 'abcdefgh1', consent: true, country: 'RU', region: 'Краснодарский край', role: 'business' }) });
    const res = await fetch(`${base}/solutions/${id}`, { headers: { cookie: reg2.headers.get('set-cookie').split(';')[0] } });
    assert.strictEqual(res.status, 404);
  } finally {
    server.close();
    assistant._setChatImpl(null);
  }
});

test('цены без ссылки сайт ищет сам и пересчитывает экономику', async () => {
  const prices = require('../lib/prices');
  const solve = require('../lib/solve');
  const orig = prices.find;
  const asked = [];
  prices.find = async (db, name) => {
    asked.push(name);
    return { platform: name, plans: [{ name: 'Базовый', price: 12000, period: 'год', per: 'компания' }], sources: ['https://salebot.pro/prices'], summary: '' };
  };
  try {
    const sol = solve.proposal({ summary: 'x', staff_before: 4, staff_after: 3, avg_salary_rub: 50000, variants: [{ title: 'A', approach: 'a', services: [{ name: 'Salebot' }, { name: 'amoCRM', monthly_rub: 1000, source_url: 'https://amocrm.ru/p' }], stages: [{ title: 's', days: 2 }] }] });
    const before = sol.variants[0].economics.savingsMonthly;
    await solve.fillPrices({}, sol);
    assert.deepStrictEqual(asked, ['Salebot'], 'ищем только сервисы без цены');
    const svc = sol.variants[0].services[0];
    assert.strictEqual(svc.monthly, 1000, 'годовой тариф переведён в месяц');
    assert.strictEqual(svc.source, 'https://salebot.pro/prices');
    assert.strictEqual(sol.variants[0].economics.savingsMonthly, before - 1000);
  } finally {
    prices.find = orig;
  }
});

test('если модель обещает варианты текстом, сайт один раз просит вызвать функции', async () => {
  const seen = [];
  const replies = ['Какие задачи?', 'Какая зарплата?', 'Давайте рассмотрим варианты автоматизации.', { name: 'propose_solutions', arguments: { summary: 'x', staff_before: 4, avg_salary_rub: 50000, variants: [{ kind: 'ready', title: 'A', approach: 'a', services: [{ name: 'Salebot', monthly_rub: 1 }], stages: [{ title: 's', days: 2 }] }, { kind: 'hire', title: 'B', approach: 'b', stages: [{ title: 's', days: 2, specialist_role: 'интегратор' }] }, { kind: 'alternative', title: 'C', approach: 'c', services: [{ name: 'Zvonobot', monthly_rub: 1 }], stages: [{ title: 's', days: 2 }] }] } }, 'Вот варианты. Какой выбираете?'];
  assistant._setChatImpl(async (messages) => {
    seen.push(messages[messages.length - 1]);
    const r = replies.shift();
    return { message: typeof r === 'string' ? { role: 'assistant', content: r } : { role: 'assistant', content: '', function_call: r } };
  });
  try {
    const db = { users: [], projects: [] };
    const user = { id: 'u1', role: 'business' };
    const s = assistant.stateOf(db, user);
    const ctx = () => ({ db, user, s, state: s, newId: (p) => `${p}-1`, out: {} });
    await assistant.handleMessage(ctx(), 'Хочу сократить штат');
    await assistant.handleMessage(ctx(), 'Продавцы и курьеры');
    await assistant.handleMessage(ctx(), 'Не знаю, решайте сами');
    assert.ok(seen.some((m) => m.role === 'system' && /propose_solutions/.test(m.content)), 'модель получила напоминание');
    assert.ok(s.log.some((m) => m.role === 'variants'), 'варианты показаны');
    assert.ok(!s.log.some((m) => /рассмотрим варианты/.test(m.text || '')), 'пустое обещание не показано пользователю');
  } finally {
    assistant._setChatImpl(null);
  }
});

test('экономия без сокращения — по высвобожденным часам; цель по штату от пользователя главнее', () => {
  const v = plans.normalizeVariant({ title: 'ЭДО', approach: 'a', services: [{ name: 'Диадок', monthly_rub: 1250 }], stages: [{ title: 's', days: 2 }] });
  const e = plans.economics(v, { staffBefore: 1, staffAfter: 1, salary: 50000, freedHours: 70 });
  assert.strictEqual(e.cut, 0);
  assert.strictEqual(e.freedMonthly, Math.round((70 * 50000 * 1.302) / 164));
  assert.strictEqual(e.savingsMonthly, e.freedMonthly - 1250);
  const v2 = plans.normalizeVariant({ title: 'Бот', approach: 'a', staff_after: 0, stages: [{ title: 's', days: 2 }] });
  assert.strictEqual(plans.economics(v2, { staffBefore: 10, staffAfter: 5, salary: 40000 }).staffAfter, 5);
});


test('одинаковые варианты на одном сервисе не показываются, модель переделывает', async () => {
  const same = (t) => ({ title: t, approach: 'бот', services: [{ name: 'Salebot', monthly_rub: 2999 }], stages: [{ title: 's', days: 2 }] });
  const replies = [
    { name: 'propose_solutions', arguments: { summary: 'x', staff_before: 4, staff_after: 2, avg_salary_rub: 40000, variants: [same('Сам'), same('Со специалистом'), same('Под ключ')] } },
    { name: 'propose_solutions', arguments: { summary: 'x', staff_before: 4, staff_after: 2, avg_salary_rub: 40000, variants: [{ ...same('Сам'), kind: 'ready' }, { kind: 'hire', title: 'Исполнитель', approach: 'a', stages: [{ title: 'Настройка', days: 3, specialist_role: 'интегратор' }] }, { kind: 'alternative', title: 'Голосовой робот', approach: 'b', services: [{ name: 'Zvonobot', monthly_rub: 3000 }], stages: [{ title: 's', days: 2 }] }] } },
    'Вот три варианта.',
  ];
  let seenError = null;
  assistant._setChatImpl(async (messages) => {
    const last = messages[messages.length - 1];
    if (last.role === 'function' && /не показаны/.test(last.content)) seenError = last.content;
    const r = replies.shift();
    return { message: typeof r === 'string' ? { role: 'assistant', content: r } : { role: 'assistant', content: '', function_call: r } };
  });
  try {
    const db = { users: [], projects: [], resumes: [], executors: [], cases: [] };
    const user = { id: 'u2', role: 'business' };
    const s = assistant.stateOf(db, user);
    await assistant.handleMessage({ db, user, s, state: s, newId: (p) => `${p}-1`, out: {} }, 'покажите варианты');
    assert.match(seenError, /нет варианта kind/);
    const cards = s.log.filter((m) => m.role === 'variants');
    assert.strictEqual(cards.length, 1, 'показан только исправленный набор');
    assert.deepStrictEqual(cards[0].items.map((c) => c.kind), ['ready', 'hire', 'alternative']);
    assert.ok(cards[0].items[1].platform, 'для варианта с исполнителем проверен подбор на платформе');
  } finally {
    assistant._setChatImpl(null);
  }
});

test('тип проекта определяет показатели контрольных точек; шаги по ТК — только при сокращении', async () => {
  const solve = require('../lib/solve');
  const base = { summary: 'Запуск доставки', staff_before: 3, avg_salary_rub: 50000, variants: [{ kind: 'ready', title: 'A', approach: 'a', stages: [{ title: 'Сайт доставки', days: 5 }, { title: 'Первые заказы', days: 10, parallel_test: true }] }] };
  const db = { users: [], projects: [], resumes: [], executors: [], cases: [] };
  const user = { id: 'u-type', role: 'business' };
  const launch = await solve.createProject(db, user, solve.proposal({ ...base, project_type: 'launch' }), 0, (p) => `${p}-${Math.random().toString(36).slice(2, 8)}`);
  assert.strictEqual(launch.type, 'launch');
  assert.deepStrictEqual(launch.metrics.map((m) => m.key), ['leads', 'conversion', 'cost']);
  assert.ok(!launch.plan.some((s) => s.kind === 'legal'), 'без сокращения — без шагов по ТК');
  assert.strictEqual(solve.view(launch).typeLabel, 'Запуск направления');
  const wrong = await solve.createProject(db, user, solve.proposal({ ...base, project_type: 'staff' }), 0, (p) => `${p}-${Math.random().toString(36).slice(2, 8)}`);
  assert.strictEqual(wrong.type, 'automation', '«сокращение» без сокращения штата — это автоматизация');
  const cut = await solve.createProject(db, user, solve.proposal({ ...base, staff_after: 1, project_type: 'automation' }), 0, (p) => `${p}-${Math.random().toString(36).slice(2, 8)}`);
  assert.strictEqual(cut.type, 'staff');
  assert.ok(cut.plan.some((s) => s.kind === 'legal'));
  const plans = require('../lib/plans');
  const rec = plans.checkpoint(launch, launch.plan.find((s) => s.kind === 'checkpoint').id, { leads: 25, conversion: 4 }, '2026-12-20');
  assert.strictEqual(rec.rows.find((r) => r.key === 'conversion').ok, false, 'конверсия ниже 80% цели');
});
