'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

// Изолированный файл данных и офлайн-режим AI для тестов
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'iqarium-'));
process.env.DATA_FILE = path.join(tmp, 'db.json');
process.env.AI_MODE = 'demo';
process.env.DEMO_DATA = '1'; // нужны исполнители и кейсы из сидов
process.env.COMMISSION_RATE = '0.12';

const diagnostic = require('../lib/diagnostic');
const pilots = require('../lib/pilots');
const store = require('../lib/store');
const { match } = require('../lib/matching');
const { createServer } = require('../server');

test('парсер денег и часов', () => {
  assert.strictEqual(diagnostic.parseRub('примерно 180 тыс. ₽ в месяц'), 180000);
  assert.strictEqual(diagnostic.parseRub('до 1,2 млн руб'), 1200000);
  assert.strictEqual(diagnostic.parseRub('4 пекарни, 38 сотрудников'), 0);
  assert.strictEqual(diagnostic.parseHours('около 12 часов в неделю'), 12);
});

test('сиды: 5–8 исполнителей и 2–3 подтверждённых кейса', () => {
  const db = store.reset();
  assert.ok(db.executors.length >= 5 && db.executors.length <= 8);
  assert.ok(db.cases.length >= 2 && db.cases.length <= 3);
  assert.ok(db.cases.every((c) => c.verified));
});

function demoSession() {
  return {
    business: { company: 'Хлебный двор', city: 'Краснодар' },
    answers: diagnostic.QUESTION_PLAN.map((q, i) => ({ question: q.text, topic: q.topic, answer: diagnostic.DEMO_ANSWERS[i] })),
  };
}

test('офлайн-отчёт: боль про ручную сверку накладных, гипотеза X/Y, 3 KPI, бриф с тегами', () => {
  const r = diagnostic.buildReportOffline(demoSession());
  assert.match(r.hypothesis, /^Автоматизируем .+ экономим/);
  assert.strictEqual(r.scenarioKey, 'documents');
  assert.strictEqual(r.industry, 'HoReCa');
  assert.strictEqual(r.kpis.length, 3);
  assert.ok(r.brief.tags.includes('распознавание документов'));
  assert.ok(r.pilot.price <= 300000, 'цена пилота в пределах бюджета владельца');
  assert.ok(r.economics.monthlySaving > 0);
});

test('матчинг: под сверку накладных пекарни первым идёт исполнитель по документам', () => {
  const db = store.reset();
  const r = diagnostic.buildReportOffline(demoSession());
  const m = match(r, db.executors, db.cases);
  assert.strictEqual(m[0].executor.id, 'ex-docrobot');
  assert.ok(m[0].score > m[m.length - 1].score);
});

test('машина состояний пилота: полный путь, комиссия, кейс, рейтинг', () => {
  const db = store.reset();
  const ex = db.executors.find((e) => e.id === 'ex-kuban-data');
  const casesBefore = db.cases.length;
  const reviewsBefore = ex.reviews;
  const p = pilots.createPilot(db, store.newId, {
    executor: ex,
    amount: 250000,
    durationDays: 45,
    kpis: [{ name: 'Списания', baseline: 9, target: 6, unit: '%' }],
  });
  assert.throws(() => pilots.transition(db, store.newId, p, 'accept'), /Нельзя/);
  pilots.transition(db, store.newId, p, 'pay');
  assert.strictEqual(pilots.escrowBalance(db, p.id), 250000);
  pilots.transition(db, store.newId, p, 'start');
  pilots.transition(db, store.newId, p, 'submit', { kpiActuals: [5.8] });
  assert.ok(pilots.kpiSummary(p.kpis).allMet);
  pilots.transition(db, store.newId, p, 'accept', { stars: 5, review: 'ok' });
  assert.strictEqual(p.status, 'accepted');
  assert.strictEqual(p.commission, 30000);
  assert.strictEqual(p.payout, 220000);
  assert.strictEqual(pilots.escrowBalance(db, p.id), 0);
  assert.strictEqual(db.cases.length, casesBefore + 1);
  assert.strictEqual(ex.reviews, reviewsBefore + 1);
});

test('спор: деньги в эскроу до решения, возврат обнуляет баланс', () => {
  const db = store.reset();
  const ex = db.executors[0];
  const p = pilots.createPilot(db, store.newId, { executor: ex, amount: 100000, durationDays: 30, kpis: [{ name: 'K', baseline: 30, target: 5, unit: '%' }] });
  for (const a of ['pay', 'start']) pilots.transition(db, store.newId, p, a);
  pilots.transition(db, store.newId, p, 'submit', { kpiActuals: [12] });
  assert.strictEqual(pilots.kpiSummary(p.kpis).allMet, false);
  pilots.transition(db, store.newId, p, 'dispute', { reason: 'KPI не достигнут' });
  assert.strictEqual(pilots.escrowBalance(db, p.id), 100000);
  pilots.transition(db, store.newId, p, 'resolve_refund');
  assert.strictEqual(p.status, 'refunded');
  assert.strictEqual(pilots.escrowBalance(db, p.id), 0);
});

test('API: сквозной путь от диагностики до принятого пилота', async () => {
  store.reset();
  const server = createServer().listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api`;
  // пилоты — только для вошедшего бизнеса
  const reg = await fetch(`${base}/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `10.20.${Math.floor(Math.random() * 200)}.1` }, body: JSON.stringify({ name: 'Ольга Тест', email: `biz${Date.now()}${Math.random().toString(36).slice(2, 6)}@ex.com`, password: 'abcdefgh1', consent: true, offer: true, country: 'RU', region: 'Краснодарский край', role: 'business' }) });
  const ck = (reg.headers.get('set-cookie') || '').split(';')[0];
  const call = async (p, body) => {
    const res = await fetch(base + p, body !== undefined ? { method: 'POST', headers: { 'Content-Type': 'application/json', cookie: ck }, body: JSON.stringify(body) } : { headers: { cookie: ck } });
    const data = await res.json();
    if (!res.ok) throw new Error(`${p}: ${data.error}`);
    return data;
  };
  try {
    let s = await call('/diagnostics', { company: 'Хлебный двор', city: 'Краснодар' });
    assert.ok(s.current.question);
    for (const answer of diagnostic.DEMO_ANSWERS) s = await call(`/diagnostics/${s.id}/answer`, { answer });
    assert.strictEqual(s.current, null);
    s = await call(`/diagnostics/${s.id}/finish`, {});
    assert.ok(s.report.hypothesis);
    const matches = await call(`/diagnostics/${s.id}/matches`);
    let p = await call('/pilots', { diagnosticId: s.id, executorId: matches[0].executor.id });
    assert.strictEqual(p.status, 'created');
    for (const a of ['pay', 'start']) p = await call(`/pilots/${p.id}/${a}`, {});
    p = await call(`/pilots/${p.id}/submit`, { kpiActuals: p.kpis.map((k) => k.target) });
    p = await call(`/pilots/${p.id}/accept`, { stars: 5, review: 'Отлично' });
    assert.strictEqual(p.status, 'accepted');
    assert.strictEqual(p.commission, Math.round(p.amount * 0.12));
    const ex = await call(`/executors/${p.executorId}`);
    assert.ok(ex.cases.some((c) => c.pilotId === p.id), 'результат пилота стал кейсом');
  } finally {
    server.close();
  }
});

test('регресс: кривой URL не роняет сервер', async () => {
  const server = createServer().listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const bad = await fetch(`${base}/%`);
    assert.strictEqual(bad.status, 400);
    const ok = await fetch(`${base}/api/health`);
    assert.strictEqual(ok.status, 200);
  } finally {
    server.close();
  }
});

test('регресс: ответ модели приводится к типам, HTML и мусор не проходят', () => {
  const session = {
    business: { company: 'X' },
    answers: diagnostic.QUESTION_PLAN.map((q, i) => ({ question: q.text, topic: q.topic, answer: diagnostic.DEMO_ANSWERS[i] })),
  };
  const base = diagnostic.buildReportOffline(session);
  const r = diagnostic.normalizeReport(
    {
      economics: { paybackMonths: '<img src=x onerror=alert(1)>', monthlySaving: '9 000 000 ₽' },
      pilot: { price: 'бесплатно' },
      kpis: [{ name: 'Списания', baseline: '9%', target: '6%', unit: '%' }],
      brief: { integrations: 'iiko' },
      onePager: { steps: 'шаг' },
    },
    base
  );
  assert.strictEqual(typeof r.economics.paybackMonths, 'number');
  assert.ok(r.economics.monthlySaving <= base.pain.lossPerMonth, 'экономия не больше потерь');
  assert.strictEqual(r.pilot.price, base.pilot.price);
  assert.deepStrictEqual(r.kpis[0], { name: 'Списания', baseline: 9, target: 6, unit: '%' });
  assert.ok(Array.isArray(r.brief.integrations) && Array.isArray(r.onePager.steps));
});

test('регресс: ошибка при сдаче не портит KPI, лимиты на ввод', () => {
  const db = store.reset();
  const ex = db.executors[0];
  assert.throws(() => pilots.createPilot(db, store.newId, { executor: ex, amount: 1e300, durationDays: 30, kpis: [{ name: 'K', baseline: 1, target: 2 }] }), /10 000 000/);
  assert.throws(() => pilots.createPilot(db, store.newId, { executor: ex, amount: 50000, durationDays: 30, kpis: [{ name: 'K', baseline: 'x', target: 2 }] }), /числа/);
  const p = pilots.createPilot(db, store.newId, { executor: ex, amount: 50000, durationDays: 30, kpis: [{ name: 'K', baseline: 10, target: 5 }, { name: 'L', baseline: 1, target: 2 }] });
  pilots.transition(db, store.newId, p, 'pay');
  pilots.transition(db, store.newId, p, 'start');
  assert.throws(() => pilots.transition(db, store.newId, p, 'submit', { kpiActuals: [4] }), /всех KPI/);
  assert.strictEqual(p.kpis[0].actual, undefined);
  assert.strictEqual(p.status, 'in_progress');
  assert.throws(() => {
    pilots.transition(db, store.newId, p, 'submit', { kpiActuals: [4, 3] });
    pilots.transition(db, store.newId, p, 'dispute', { reason: '   ' });
  }, /причину спора/);
});

test('регресс: «Создать следующий пилот» не плодит дубли', async () => {
  store.reset();
  const server = createServer().listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api`;
  // пилоты — только для вошедшего бизнеса
  const reg = await fetch(`${base}/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `10.20.${Math.floor(Math.random() * 200)}.1` }, body: JSON.stringify({ name: 'Ольга Тест', email: `biz${Date.now()}${Math.random().toString(36).slice(2, 6)}@ex.com`, password: 'abcdefgh1', consent: true, offer: true, country: 'RU', region: 'Краснодарский край', role: 'business' }) });
  const ck = (reg.headers.get('set-cookie') || '').split(';')[0];
  const call = async (p, body) => {
    const res = await fetch(base + p, body !== undefined ? { method: 'POST', headers: { 'Content-Type': 'application/json', cookie: ck }, body: JSON.stringify(body) } : { headers: { cookie: ck } });
    const data = await res.json();
    if (!res.ok) throw new Error(`${p}: ${data.error}`);
    return data;
  };
  try {
    let s = await call('/diagnostics', { company: 'Хлебный двор' });
    for (const answer of diagnostic.DEMO_ANSWERS) s = await call(`/diagnostics/${s.id}/answer`, { answer });
    s = await call(`/diagnostics/${s.id}/finish`, {});
    const m = await call(`/diagnostics/${s.id}/matches`);
    let p = await call('/pilots', { diagnosticId: s.id, executorId: m[0].executor.id });
    for (const a of ['pay', 'start']) p = await call(`/pilots/${p.id}/${a}`, {});
    p = await call(`/pilots/${p.id}/submit`, { kpiActuals: p.kpis.map((k) => k.target) });
    p = await call(`/pilots/${p.id}/accept`, { stars: 5 });
    const n1 = await call(`/pilots/${p.id}/scaling/next`, {});
    const n2 = await call(`/pilots/${p.id}/scaling/next`, {});
    assert.strictEqual(n1.id, n2.id);
  } finally {
    server.close();
  }
});
