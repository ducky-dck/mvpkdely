'use strict';
// Калькулятор потерь (public/calc.js): чистый расчёт без браузера.
const test = require('node:test');
const assert = require('node:assert/strict');
const { calcLoss, calcNum } = require('../public/calc.js');
const { CONTRIB } = require('../lib/plans.js');
// toLocaleString('ru-RU') ставит неразрывные пробелы — в проверках текста приводим к обычным
const plain = (s) => s.replace(/\s/g, ' ');

test('calcNum: пробелы по разрядам, запятая, мусор и минус', () => {
  assert.equal(calcNum('45 000'), 45000);
  assert.equal(calcNum('45 000'), 45000); // неразрывный пробел из toLocaleString
  assert.equal(calcNum('10,5'), 10.5);
  assert.equal(calcNum(7), 7);
  assert.equal(calcNum(''), null);
  assert.equal(calcNum('abc'), null);
  assert.equal(calcNum('-3'), null);
  assert.equal(calcNum(undefined), null);
});

test('типичный случай: 2 сотрудника по 10 ч сверяют накладные, зарплата 45 000', () => {
  const r = calcLoss({ industry: 'horeca', work: 'invoices', people: '2', hours: '10', salary: '45 000', errors: '' });
  assert.equal(CONTRIB, 1.302); // формулы калькулятора совпадают с lib/plans.js
  const hourCost = (45000 * 1.302) / 164;
  const labor = Math.round(2 * 10 * 4.33 * hourCost);
  assert.equal(r.ready, true);
  assert.equal(r.hoursWeek, 20);
  assert.equal(r.laborMonth, labor);
  assert.equal(r.lossMonth, labor);
  assert.equal(r.lossYear, labor * 12);
  assert.equal(r.salaryAssumed, false);
  // экономия: диапазон по типовой доле, min ≤ max ≤ потерь, кратно 100
  assert.ok(r.saveMin > 0 && r.saveMin <= r.saveMax && r.saveMax <= r.lossMonth);
  assert.equal(r.saveMin % 100, 0);
  assert.equal(r.saveMin, Math.round((labor * r.shareMin) / 100) * 100);
  // пилот окупается за 3 месяца даже при минимальной экономии
  assert.ok(r.pilotMax > 0 && r.pilotMax <= r.saveMin * 3 && r.pilotMax % 1000 === 0);
  // KPI: часы сейчас → цель
  assert.equal(r.kpis[0].now, '20 ч');
  assert.match(r.kpis[0].target, /^≤ \d/);
  // текст задачи для помощника
  assert.match(plain(r.ask), /^2 сотрудника по 10 ч в неделю сверяют накладные, HoReCa, зарплата 45 000 ₽/);
  assert.match(r.ask, /Предложи варианты решения\.$/);
});

test('потери от ошибок прибавляются к стоимости и попадают в KPI', () => {
  const base = calcLoss({ work: 'messages', people: 1, hours: 20, salary: 50000 });
  const r = calcLoss({ work: 'messages', people: 1, hours: 20, salary: 50000, errors: '20 000' });
  assert.equal(r.lossMonth, base.lossMonth + 20000);
  assert.ok(r.kpis.some((k) => /ошибок/.test(k.name)));
  assert.match(plain(r.ask), /^1 сотрудник по 20 ч в неделю отвечает клиентам/);
  assert.match(plain(r.ask), /потери от ошибок ≈ 20 000 ₽/);
});

test('нули: ничего не считаем, без деления на ноль и NaN', () => {
  const r = calcLoss({ work: 'reports', people: '0', hours: '0', salary: '0', errors: '0' });
  assert.equal(r.ready, false);
  assert.equal(r.lossMonth, 0);
  assert.equal(r.saveMin, 0);
  assert.equal(r.saveMax, 0);
  assert.equal(r.pilotMax, 0);
  assert.equal(r.salaryAssumed, true); // нулевая зарплата → допущение
  for (const v of Object.values(r)) if (typeof v === 'number') assert.ok(Number.isFinite(v));
});

test('пустые поля и пустой ввод: допущение по зарплате, тип работы «другое»', () => {
  const r = calcLoss({ people: '', hours: '', salary: '', errors: '' });
  assert.equal(r.ready, false);
  assert.equal(r.salaryAssumed, true);
  assert.ok(r.salary > 0);
  assert.equal(r.work, 'other');
  assert.equal(r.industry, null);
  assert.match(r.ask, /^Хочу автоматизировать/);
  const r2 = calcLoss();
  assert.equal(r2.ready, false);
  assert.equal(r2.lossMonth, 0);
});

test('только ошибки без часов — уже есть что считать', () => {
  const r = calcLoss({ work: 'entry', people: '', hours: '', errors: '30000' });
  assert.equal(r.ready, true);
  assert.equal(r.lossMonth, 30000);
  assert.equal(r.kpis.length, 2); // ошибки + показатель по типу работы, без часов
});
