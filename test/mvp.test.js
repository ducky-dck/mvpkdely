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

test('офлайн-отчёт: боль про списания, гипотеза X/Y, 3 KPI, бриф с тегами', () => {
  const r = diagnostic.buildReportOffline(demoSession());
  assert.match(r.hypothesis, /^Автоматизируем .+ экономим/);
  assert.match(r.pain.title, /списан/i);
  assert.strictEqual(r.industry, 'HoReCa');
  assert.strictEqual(r.kpis.length, 3);
  assert.ok(r.brief.tags.includes('прогноз спроса'));
  assert.ok(r.pilot.price <= 300000, 'цена пилота в пределах бюджета владельца');
  assert.ok(r.economics.monthlySaving > 0);
});

test('матчинг: под задачу пекарни первым идёт исполнитель по прогнозу спроса', () => {
  const db = store.reset();
  const r = diagnostic.buildReportOffline(demoSession());
  const m = match(r, db.executors, db.cases);
  assert.strictEqual(m[0].executor.id, 'ex-kuban-data');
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
  const call = async (p, body) => {
    const res = await fetch(base + p, body !== undefined ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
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
