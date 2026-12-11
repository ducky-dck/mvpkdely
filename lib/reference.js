'use strict';
// Приёмка по эталону со скрытыми примерами.
// Бизнес при создании пилота даёт эталонные примеры «вход → правильный ответ».
// Платформа случайно скрывает часть из них: исполнитель до сдачи видит только открытые примеры.
// После сдачи бизнес прогоняет решение на скрытых примерах, платформа сравнивает ответы с эталоном,
// и деньги из эскроу можно выпустить только если точность на скрытых примерах не ниже порога.
const crypto = require('crypto');

const DEFAULTS = { hiddenShare: 0.3, minAccuracy: 0.9 };
const LIMITS = { minExamples: 4, maxExamples: 50, input: 300, answer: 60 };

class RefSetError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

// Эталон сверки накладных «Хлебного двора»: строка заказа против строки накладной.
const TEMPLATES = {
  documents: [
    ['Коробка для торта 30×30: заказ 100 шт. по 38 ₽; в накладной 100 шт. по 38 ₽', 'совпадает'],
    ['Плёнка пищевая 300 м: заказ 12 шт. по 420 ₽; в накладной 12 шт. по 460 ₽', 'переплата'],
    ['Пакет крафт, уп. 100 шт.: заказ 30 уп. по 85 ₽; в накладной 28 уп. по 85 ₽', 'недовоз'],
    ['Доставка: в заказе нет; в накладной 1 шт. по 1500 ₽', 'лишняя позиция'],
    ['Сахар 10 кг: заказ 8 меш. по 900 ₽; в накладной нет', 'недовоз'],
    ['Мука пшеничная в/с 50 кг: заказ 20 меш. по 1950 ₽; в накладной 20 меш. по 1950 ₽', 'совпадает'],
    ['Масло сливочное 82%: заказ 15 кг по 780 ₽; в накладной 15 кг по 815 ₽', 'переплата'],
    ['Дрожжи прессованные: заказ 10 кг по 160 ₽; в накладной 9 кг по 160 ₽', 'недовоз'],
    ['Яйцо С1: заказ 360 шт. по 11 ₽; в накладной 360 шт. по 11 ₽', 'совпадает'],
    ['Ванилин: в заказе нет; в накладной 2 уп. по 240 ₽', 'лишняя позиция'],
  ].map(([input, expected]) => ({ input, expected })),
};

const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ');

function shuffle(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const cryptoRng = () => crypto.randomInt(0, 1_000_000) / 1_000_000;

// examples: [{ input, expected }]. Возвращает эталон для хранения в пилоте (с правильными ответами).
function buildReference(examples, { hiddenShare = DEFAULTS.hiddenShare, minAccuracy = DEFAULTS.minAccuracy, rng = cryptoRng } = {}) {
  if (!Array.isArray(examples)) throw new RefSetError('Эталон — это список примеров');
  const clean = examples
    .map((e) => ({ input: String(e?.input ?? '').trim(), expected: String(e?.expected ?? '').trim() }))
    .filter((e) => e.input || e.expected);
  if (clean.length < LIMITS.minExamples) throw new RefSetError(`В эталоне нужно не меньше ${LIMITS.minExamples} примеров`);
  if (clean.length > LIMITS.maxExamples) throw new RefSetError(`В эталоне не больше ${LIMITS.maxExamples} примеров`);
  clean.forEach((e, i) => {
    if (!e.input || !e.expected) throw new RefSetError(`Пример ${i + 1}: нужны и входные данные, и правильный ответ`);
    if (e.input.length > LIMITS.input) throw new RefSetError(`Пример ${i + 1}: входные данные длиннее ${LIMITS.input} символов`);
    if (e.expected.length > LIMITS.answer) throw new RefSetError(`Пример ${i + 1}: ответ длиннее ${LIMITS.answer} символов`);
  });
  const share = Math.min(0.5, Math.max(0.1, Number(hiddenShare) || DEFAULTS.hiddenShare));
  const accuracy = Math.min(1, Math.max(0.5, Number(minAccuracy) || DEFAULTS.minAccuracy));
  const hiddenCount = Math.min(clean.length - 2, Math.max(1, Math.round(clean.length * share)));
  const hiddenIdx = new Set(shuffle(clean.map((_, i) => i), rng).slice(0, hiddenCount));
  const labels = [...new Set(clean.map((e) => e.expected))];
  return {
    minAccuracy: accuracy,
    labels,
    examples: clean.map((e, i) => ({ id: `ex${i + 1}`, input: e.input, expected: e.expected, hidden: hiddenIdx.has(i) })),
  };
}

// Что видно в карточке пилота. До сдачи скрытые примеры не раскрываются никому:
// исполнитель видит только их число. После сдачи бизнес видит входные данные скрытых примеров,
// чтобы прогнать на них решение, а правильные ответы — только после проверки.
function publicReference(ref, { status, result } = {}) {
  if (!ref) return null;
  const submitted = !['created', 'paid_escrow', 'in_progress', 'cancelled'].includes(status);
  const checked = Boolean(result);
  const open = ref.examples.filter((e) => !e.hidden);
  const hidden = ref.examples.filter((e) => e.hidden);
  return {
    minAccuracy: ref.minAccuracy,
    labels: ref.labels,
    total: ref.examples.length,
    hiddenCount: hidden.length,
    open: open.map(({ id, input, expected }) => ({ id, input, expected })),
    hidden: submitted ? hidden.map(({ id, input, expected }) => (checked ? { id, input, expected } : { id, input })) : [],
    result: result || null,
  };
}

// answers: { [exampleId]: ответ решения }. Считаем точность на скрытых примерах.
function evaluate(ref, answers) {
  if (!ref) throw new RefSetError('У пилота нет эталона');
  const hidden = ref.examples.filter((e) => e.hidden);
  const got = answers && typeof answers === 'object' ? answers : {};
  const missing = hidden.filter((e) => !String(got[e.id] ?? '').trim());
  if (missing.length) throw new RefSetError(`Нет ответа решения для ${missing.length} скрытых примеров`);
  const rows = hidden.map((e) => {
    const answer = String(got[e.id]).trim().slice(0, LIMITS.answer);
    return { id: e.id, answer, expected: e.expected, correct: norm(answer) === norm(e.expected) };
  });
  const correct = rows.filter((r) => r.correct).length;
  const accuracy = Math.round((correct / rows.length) * 1000) / 1000;
  return {
    correct,
    total: rows.length,
    accuracy,
    minAccuracy: ref.minAccuracy,
    passed: accuracy >= ref.minAccuracy,
    rows,
    checkedAt: new Date().toISOString(),
  };
}

function template(key) {
  return TEMPLATES[key] ? TEMPLATES[key].map((e) => ({ ...e })) : [];
}

module.exports = { buildReference, publicReference, evaluate, template, RefSetError, DEFAULTS, LIMITS };
