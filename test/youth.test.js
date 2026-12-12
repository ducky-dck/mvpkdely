'use strict';
const test = require('node:test');
const assert = require('node:assert');
const youth = require('../lib/youth');
const auth = require('../lib/auth');

// 12 декабря 2026, полдень по Москве
const NOW = Date.parse('2026-12-12T09:00:00Z');

test('возраст: до и в день рождения, 29 февраля, московская дата', () => {
  assert.strictEqual(youth.ageOn('2001-12-12', NOW), 25, 'в день рождения уже 25');
  assert.strictEqual(youth.ageOn('2001-12-13', NOW), 24, 'за день до дня рождения ещё 24');
  // 29 февраля: в невисокосный 2027 год становится старше 1 марта
  assert.strictEqual(youth.ageOn('2004-02-29', Date.parse('2027-02-28T12:00:00Z')), 22);
  assert.strictEqual(youth.ageOn('2004-02-29', Date.parse('2027-03-01T12:00:00Z')), 23);
  // 11 декабря 22:30 UTC — в Москве уже 12 декабря
  assert.strictEqual(youth.ageOn('2001-12-12', Date.parse('2026-12-11T22:30:00Z')), 25);
  assert.strictEqual(youth.ageOn('2001-02-30', NOW), null, 'несуществующая дата');
  assert.strictEqual(youth.ageOn('12.12.2001', NOW), null, 'только формат YYYY-MM-DD');
});

test('молодой специалист: исполнитель младше 25', () => {
  assert.strictEqual(youth.isYoung({ role: 'executor', birthDate: '2001-12-13' }, NOW), true);
  assert.strictEqual(youth.isYoung({ role: 'executor', birthDate: '2001-12-12' }, NOW), false, 'ровно 25 — уже не молодой');
  assert.strictEqual(youth.isYoung({ role: 'business', birthDate: '2005-01-01' }, NOW), false, 'бизнес — не исполнитель');
  assert.strictEqual(youth.isYoung({ role: 'executor' }, NOW), false, 'без даты — не определяем');
});

test('проверка даты рождения при регистрации', () => {
  assert.deepStrictEqual(youth.checkBirthDate('2005-06-01', NOW), { value: '2005-06-01' });
  assert.match(youth.checkBirthDate('', NOW).error, /Укажите дату/);
  assert.match(youth.checkBirthDate('2027-01-01', NOW).error, /будущем/);
  assert.match(youth.checkBirthDate('2012-01-01', NOW).error, /с 16 лет/);
  assert.match(youth.checkBirthDate('1900-01-01', NOW).error, /год рождения/);
});

test('регистрация: дата рождения обязательна исполнителю и не сохраняется у бизнеса', () => {
  const base = { name: 'Анна', email: 'anna@example.com', password: 'abcdefgh1', consent: true, country: 'RU', region: 'Краснодарский край' };
  let n = 0;
  const newId = (p) => `${p}-${++n}`;
  const db = {};
  assert.throws(() => auth.register(db, newId, { ...base, role: 'executor' }, { now: NOW }), /дату рождения/);
  assert.throws(() => auth.register(db, newId, { ...base, role: 'executor', birthDate: '2013-01-01' }, { now: NOW }), /с 16 лет/);
  const ex = auth.register(db, newId, { ...base, role: 'executor', birthDate: '2004-05-20' }, { now: NOW });
  assert.strictEqual(ex.birthDate, '2004-05-20');
  const pu = auth.publicUser(ex);
  assert.strictEqual(typeof pu.age, 'number');
  assert.strictEqual(pu.young, youth.isYoung(ex));
  const biz = auth.register(db, newId, { ...base, email: 'biz@example.com', role: 'business', birthDate: '1990-01-01' }, { now: NOW });
  assert.strictEqual(biz.birthDate, undefined, 'у бизнеса дату не храним');
  assert.strictEqual(auth.publicUser(biz).young, false);
});
