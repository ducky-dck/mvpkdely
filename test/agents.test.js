'use strict';
// Агенты: куратор пилота, акт, масштабирование, маркетплейс.
// GigaChat «включён», но недоступен — проверяем, что агенты уходят в офлайн-режим и не падают.
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'iqarium-agents-'));
process.env.DATA_FILE = path.join(tmp, 'db.json');
process.env.GIGACHAT_AUTH_KEY = 'dummy-key-for-tests';
process.env.GIGACHAT_AUTH_URL = 'https://127.0.0.1:9/oauth'; // недоступный адрес
process.env.GIGACHAT_TIMEOUT_MS = '2000';
process.env.AI_MODE = 'auto';

const store = require('../lib/store');
const diagnostic = require('../lib/diagnostic');
const pilots = require('../lib/pilots');
const agents = require('../lib/agents');

console.warn = () => {}; // в тестах не шумим предупреждениями о фолбэке

function setup() {
  const db = store.reset();
  const session = {
    id: 'dg-test',
    business: { company: 'Хлебный двор', city: 'Краснодар' },
    answers: diagnostic.QUESTION_PLAN.map((q, i) => ({ question: q.text, topic: q.topic, answer: diagnostic.DEMO_ANSWERS[i] })),
  };
  session.report = diagnostic.buildReportOffline(session);
  db.diagnostics.push(session);
  const ex = db.executors.find((e) => e.id === 'ex-docrobot');
  const p = pilots.createPilot(db, store.newId, { diagnostic: session, executor: ex, amount: 250000, durationDays: 45, kpis: session.report.kpis });
  return { db, session, ex, p };
}

test('реестр: 3 агента по стадиям + помощник бухгалтера, у каждого роль, данные, умения, KPI, человек', () => {
  const stages = agents.BUILTIN_AGENTS.map((a) => a.stage);
  assert.deepStrictEqual(stages, ['diagnostic', 'pilot', 'scaling', 'function']);
  for (const a of [...agents.BUILTIN_AGENTS, ...agents.MARKET_SEED]) {
    assert.ok(a.role && a.sees.length && a.can.length && a.kpi.length && a.human, a.id);
  }
});

test('куратор: риск растёт к дедлайну, при сбое GigaChat — офлайн-режим', async () => {
  const { db, ex, p } = setup();
  pilots.transition(db, store.newId, p, 'pay');
  pilots.transition(db, store.newId, p, 'start');
  const today = await agents.curate(p, ex, { asOf: 'today' });
  const mid = await agents.curate(p, ex, { asOf: 'mid' });
  const late = await agents.curate(p, ex, { asOf: 'pre_deadline' });
  assert.strictEqual(today.source, 'offline');
  assert.strictEqual(today.risk.level, 'low');
  assert.strictEqual(mid.risk.level, 'medium');
  assert.strictEqual(late.risk.level, 'high');
  assert.strictEqual(late.daysLeft, 3);
  assert.ok(late.reminders.some((r) => r.to === 'Исполнитель'));
  assert.ok(late.summary.length > 10);
});

test('акт приёмки: детерминированный черновик, требует подписи человека', () => {
  const { db, ex, p } = setup();
  for (const a of ['pay', 'start']) pilots.transition(db, store.newId, p, a);
  pilots.transition(db, store.newId, p, 'submit', { kpiActuals: p.kpis.map((k) => k.target) });
  const act = agents.actDraft(p, ex);
  assert.strictEqual(act.status, 'draft');
  assert.strictEqual(act.requiresHumanSignature, true);
  assert.match(act.text, /АКТ ПРИЁМКИ/);
  assert.match(act.text, /выполнено 3 из 3 KPI/);
  assert.match(act.text, /30\s000\s₽/); // комиссия 12% от 250 000
});

test('масштабирование: эффект в ₽/год, следующий пилот с другим сценарием и исполнителем', async () => {
  const { db, session, ex, p } = setup();
  for (const a of ['pay', 'start']) pilots.transition(db, store.newId, p, a);
  pilots.transition(db, store.newId, p, 'submit', { kpiActuals: p.kpis.map((k) => k.target) });
  pilots.transition(db, store.newId, p, 'accept', { stars: 5 });
  const s = await agents.scale(p, session, db);
  assert.strictEqual(s.source, 'offline');
  assert.strictEqual(s.achievementPct, 100);
  assert.strictEqual(s.annual, session.report.economics.monthlySaving * 12);
  assert.ok(s.proposals.length >= 3);
  assert.notStrictEqual(s.next.scenarioKey, session.report.scenarioKey);
  assert.strictEqual(s.next.scenarioKey, 'inventory');
  assert.strictEqual(s.next.executorId, 'ex-kuban-data');
  assert.ok(s.proposals.some((x) => x.agentId === 'mkt-invoice'), 'предлагает подписку на агента того же исполнителя');
  assert.ok(ex);
});

test('масштабирование без диагностики не выдумывает деньги', async () => {
  const db = store.reset();
  const hist = db.pilots.find((p) => p.id === 'pl-hist-1');
  const s = await agents.scale(hist, null, db);
  assert.strictEqual(s.hasDiagnostic, false);
  assert.strictEqual(s.annual, 0);
  assert.strictEqual(s.next, null);
  const text = JSON.stringify(s.proposals || []);
  assert.ok(!/\d{4,}%/.test(text), 'нет абсурдных процентов окупаемости');
});
