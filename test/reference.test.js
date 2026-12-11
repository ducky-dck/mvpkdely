'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kdelu-ref-'));
process.env.DATA_FILE = path.join(tmp, 'db.json');
process.env.AI_MODE = 'demo';
process.env.COMMISSION_RATE = '0.12';

const reference = require('../lib/reference');
const pilots = require('../lib/pilots');
const store = require('../lib/store');
const { match, reputation } = require('../lib/matching');
const diagnostic = require('../lib/diagnostic');
const { createServer } = require('../server');

// Детерминированный генератор, чтобы набор скрытых примеров был одинаковым в тестах
function seededRng(seed = 42) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

const examples = reference.template('documents');
const correctAnswers = (ref) => Object.fromEntries(ref.examples.filter((e) => e.hidden).map((e) => [e.id, e.expected]));

test('эталон: 10 примеров сверки, 3 скрыты, 4 варианта ответа', () => {
  assert.strictEqual(examples.length, 10);
  const ref = reference.buildReference(examples, { rng: seededRng() });
  assert.strictEqual(ref.examples.filter((e) => e.hidden).length, 3);
  assert.deepStrictEqual(ref.labels.sort(), ['лишняя позиция', 'недовоз', 'переплата', 'совпадает']);
  assert.strictEqual(ref.minAccuracy, 0.9);
});

test('эталон: проверка входных данных', () => {
  assert.throws(() => reference.buildReference(examples.slice(0, 3)), /не меньше 4/);
  assert.throws(() => reference.buildReference([...examples.slice(0, 4), { input: 'x', expected: '' }]), /правильный ответ/);
  // при 4 примерах хотя бы 2 остаются открытыми
  const small = reference.buildReference(examples.slice(0, 4), { hiddenShare: 0.5 });
  assert.ok(small.examples.filter((e) => !e.hidden).length >= 2);
});

test('эталон: до сдачи скрытые примеры не видны, после сдачи видны без ответов', () => {
  const ref = reference.buildReference(examples, { rng: seededRng() });
  const before = reference.publicReference(ref, { status: 'in_progress' });
  assert.strictEqual(before.open.length, 7);
  assert.strictEqual(before.hidden.length, 0);
  assert.strictEqual(before.hiddenCount, 3);
  const hiddenIds = ref.examples.filter((e) => e.hidden).map((e) => e.id);
  assert.ok(!before.open.some((e) => hiddenIds.includes(e.id)));

  const after = reference.publicReference(ref, { status: 'submitted' });
  assert.strictEqual(after.hidden.length, 3);
  assert.ok(after.hidden.every((e) => e.input && e.expected === undefined), 'ответы скрытых примеров не раскрыты');

  const checked = reference.publicReference(ref, { status: 'submitted', result: reference.evaluate(ref, correctAnswers(ref)) });
  assert.ok(checked.hidden.every((e) => e.expected));
});

test('эталон: точность считается по скрытым примерам, регистр и «ё» не важны', () => {
  const ref = reference.buildReference(examples, { rng: seededRng() });
  const answers = correctAnswers(ref);
  const first = Object.keys(answers)[0];
  answers[first] = answers[first].toUpperCase().replace('е', 'ё');
  const ok = reference.evaluate(ref, answers);
  assert.strictEqual(ok.correct, 3);
  assert.strictEqual(ok.passed, true);

  const wrong = { ...correctAnswers(ref), [first]: 'совпадает' === answers[first] ? 'недовоз' : 'совпадает' };
  const bad = reference.evaluate(ref, wrong);
  assert.strictEqual(bad.correct, 2);
  assert.strictEqual(bad.passed, false, '2 из 3 ниже порога 90%');
  assert.throws(() => reference.evaluate(ref, {}), /Нет ответа решения для 3/);
});

function pilotWithReference(db) {
  const ex = db.executors.find((e) => e.id === 'ex-docrobot');
  const p = pilots.createPilot(db, store.newId, {
    executor: ex,
    amount: 140000,
    durationDays: 45,
    kpis: [{ name: 'Время на сверку, ч/нед', baseline: 40, target: 8, unit: 'ч' }],
    examples,
    rng: seededRng(),
  });
  for (const a of ['pay', 'start']) pilots.transition(db, store.newId, p, a);
  return p;
}

test('пилот: без проверки на скрытых примерах деньги из эскроу не выпускаются', () => {
  const db = store.reset();
  const p = pilotWithReference(db);
  assert.throws(() => pilots.checkReference(p, correctAnswers(p.reference)), /после сдачи/);
  pilots.transition(db, store.newId, p, 'submit', { kpiActuals: [7] });
  assert.throws(() => pilots.transition(db, store.newId, p, 'accept'), /Сначала проверьте/);
  pilots.checkReference(p, correctAnswers(p.reference));
  assert.throws(() => pilots.checkReference(p, correctAnswers(p.reference)), /уже проведена/);
  pilots.transition(db, store.newId, p, 'accept', { stars: 5 });
  assert.strictEqual(p.status, 'accepted');
  const kase = db.cases.find((c) => c.pilotId === p.id);
  assert.deepStrictEqual({ correct: kase.reference.correct, total: kase.reference.total }, { correct: 3, total: 3 });
  assert.match(kase.verifiedBy, /скрытым эталонным примерам/);
  assert.strictEqual(reputation('ex-docrobot', db.pilots).hiddenPassed, 1);
});

test('пилот: не прошёл скрытые примеры — принять нельзя, можно спорить', () => {
  const db = store.reset();
  const p = pilotWithReference(db);
  pilots.transition(db, store.newId, p, 'submit', { kpiActuals: [7] });
  const answers = Object.fromEntries(Object.keys(correctAnswers(p.reference)).map((id) => [id, 'совпадает']));
  pilots.checkReference(p, answers);
  assert.strictEqual(p.referenceResult.passed, false);
  assert.throws(() => pilots.transition(db, store.newId, p, 'accept'), /не прошло проверку/);
  pilots.transition(db, store.newId, p, 'dispute', { reason: 'Ошибки на скрытых примерах' });
  assert.strictEqual(p.status, 'disputed');
  assert.strictEqual(pilots.escrowBalance(db, p.id), 140000);
});

test('репутация: считается по пилотам, звёзды и отзывы на неё не влияют', () => {
  const db = store.reset();
  const r = diagnostic.buildReportOffline({
    business: { company: 'Хлебный двор', city: 'Краснодар' },
    answers: diagnostic.DEMO_ANSWERS.map((a) => ({ answer: a })),
  });
  const before = match(r, db.executors, db.pilots).map((m) => [m.executor.id, m.score]);
  db.executors.forEach((e) => {
    e.rating = 1;
    e.reviews = 1000;
  });
  const after = match(r, db.executors, db.pilots).map((m) => [m.executor.id, m.score]);
  assert.deepStrictEqual(after, before);

  const kuban = reputation('ex-kuban-data', db.pilots);
  assert.deepStrictEqual([kuban.accepted, kuban.kpiDone, kuban.kpiTotal], [1, 2, 2]);
  const agro = reputation('ex-vision-agro', db.pilots);
  assert.ok(agro.score < kuban.score, 'невыполненный KPI снижает репутацию');

  // возврат денег по спору снижает репутацию
  const ex = db.executors.find((e) => e.id === 'ex-kuban-data');
  const p = pilots.createPilot(db, store.newId, { executor: ex, amount: 100000, durationDays: 30, kpis: [{ name: 'K', baseline: 10, target: 5, unit: '%' }] });
  for (const a of ['pay', 'start']) pilots.transition(db, store.newId, p, a);
  pilots.transition(db, store.newId, p, 'submit', { kpiActuals: [9] });
  pilots.transition(db, store.newId, p, 'dispute', { reason: 'KPI не достигнут' });
  pilots.transition(db, store.newId, p, 'resolve_refund');
  assert.ok(reputation('ex-kuban-data', db.pilots).score < kuban.score);
});

test('API: эталон в карточке пилота и проверка на скрытых примерах', async () => {
  store.reset();
  const server = createServer().listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = async (p, body) => {
    const res = await fetch(base + p, body !== undefined ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    const data = await res.json();
    if (!res.ok) throw Object.assign(new Error(`${p}: ${data.error}`), { status: res.status });
    return data;
  };
  try {
    const tpl = await call('/reference-templates/documents');
    assert.strictEqual(tpl.examples.length, 10);
    let p = await call('/pilots', {
      executorId: 'ex-docrobot',
      amount: 140000,
      durationDays: 45,
      kpis: [{ name: 'Время на сверку, ч/нед', baseline: 40, target: 8, unit: 'ч' }],
      examples: tpl.examples,
    });
    for (const a of ['pay', 'start']) p = await call(`/pilots/${p.id}/${a}`, {});
    assert.strictEqual(p.reference.open.length, 7);
    assert.strictEqual(p.reference.hidden.length, 0);
    assert.strictEqual(p.referenceResult, undefined, 'сырые данные эталона не уходят в API');
    const openIds = new Set(p.reference.open.map((e) => e.id));
    p = await call(`/pilots/${p.id}/submit`, { kpiActuals: [7] });
    assert.strictEqual(p.reference.hidden.length, 3);
    assert.ok(p.reference.hidden.every((e) => !openIds.has(e.id) && e.expected === undefined));
    await assert.rejects(call(`/pilots/${p.id}/accept`, {}), (e) => e.status === 409);
    // «решение» сверяет строки по правилам — так же работает кнопка демо в интерфейсе
    const solve = (input) => {
      if (/в заказе нет/.test(input)) return 'лишняя позиция';
      if (/в накладной нет/.test(input)) return 'недовоз';
      const [, oq, op, iq, ip] = input.match(/заказ (\d+) \S+ по (\d+) ₽; в накладной (\d+) \S+ по (\d+) ₽/).map(Number);
      if (iq < oq) return 'недовоз';
      if (ip > op) return 'переплата';
      return 'совпадает';
    };
    const answers = Object.fromEntries(p.reference.hidden.map((e) => [e.id, solve(e.input)]));
    p = await call(`/pilots/${p.id}/check`, { answers });
    assert.strictEqual(p.reference.result.passed, true);
    p = await call(`/pilots/${p.id}/accept`, { stars: 5 });
    assert.strictEqual(p.status, 'accepted');
  } finally {
    server.close();
  }
});
