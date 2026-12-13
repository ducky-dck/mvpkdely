'use strict';
// Типы задач кейс-чемпионата: поля ответа, сравнение с эталоном (код, не модель),
// обезличивание, разбор по правилам (когда ИИ не подключён) и демо-примеры.
const hiring = require('./hiring');

const low = (s) => String(s ?? '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();

// ---------- обезличивание ----------
// hiring.mask считает «телефоном» любую строку из 10+ цифр — для накладных это ломает ИНН и суммы.
// Здесь телефон — только номер в телефонном виде (+7 / 8 и группы цифр), плюс почта и ФИО с инициалами.
const PHONE = /(?:\+7|\b8)[\s(-]*\d{3}[\s)-]*\d{3}[\s-]*\d{2}[\s-]*\d{2}\b/g;
const FIO = /[А-ЯЁ][а-яё]+\s+[А-ЯЁ]\.\s?[А-ЯЁ]\./g;
function anonymize(text) {
  return String(text ?? '')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[почта]')
    .replace(PHONE, '[телефон]')
    .replace(FIO, '[ФИО]');
}

// ---------- нормализация значений ----------
const MONTHS = ['январ', 'феврал', 'март', 'апрел', 'ма', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр'];
const pad = (n) => String(n).padStart(2, '0');
function normDate(v) {
  const s = low(v);
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  m = s.match(/^(\d{1,2})[./](\d{1,2})[./](\d{2,4})/);
  if (m) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${pad(m[2])}-${pad(m[1])}`;
  m = s.match(/^(\d{1,2})\s+([а-я]+)\s+(\d{4})/);
  if (m) {
    const idx = MONTHS.findIndex((x) => m[2].startsWith(x) && (x !== 'ма' || /^ма[йя]/.test(m[2])));
    if (idx >= 0) return `${m[3]}-${pad(idx + 1)}-${pad(m[1])}`;
  }
  return s;
}
function parseNum(v) {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').replace(/[\s ]/g, '').replace(/[₽руб.]+$/i, '').replace(',', '.');
  const m = s.match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : NaN;
}
const normText = (v) => low(v).replace(/[«»"'`“”]/g, '').replace(/\.$/, '').replace(/\s+/g, ' ').trim();
const normBool = (v) => (typeof v === 'boolean' ? v : /^(да|true|1|yes|срочно)$/i.test(String(v ?? '').trim()));

// ---------- распознавание накладных ----------
const invoice = {
  key: 'invoice_extract',
  label: 'Распознавание накладных',
  hint: 'Накладная, УПД или счёт-фактура → номер, дата, поставщик, ИНН, сумма, НДС',
  fields: [
    { key: 'number', label: 'Номер документа' },
    { key: 'date', label: 'Дата' },
    { key: 'supplier', label: 'Поставщик' },
    { key: 'inn', label: 'ИНН поставщика' },
    { key: 'total', label: 'Сумма с НДС, ₽' },
    { key: 'vat', label: 'НДС, ₽' },
  ],
  skills: ['Excel', '1С', 'Python', 'Нейросети', 'Распознавание документов', 'Автоматизация'],
  tags: ['документы', 'распознавание', '1С', 'автоматизация', 'ИИ'],
  mask: anonymize, // ИНН и суммы должны дойти до модели целиком
  same(key, a, b) {
    if (a === undefined || a === null || a === '') return false;
    if (key === 'date') return normDate(a) === normDate(b);
    if (key === 'total' || key === 'vat') {
      const x = parseNum(a);
      const y = parseNum(b);
      return Number.isFinite(x) && Number.isFinite(y) && Math.abs(x - y) < 0.011;
    }
    if (key === 'inn') return String(a).replace(/\D/g, '') === String(b).replace(/\D/g, '') && String(b).replace(/\D/g, '').length >= 10;
    if (key === 'number') return normText(a).replace(/^№\s*/, '') === normText(b).replace(/^№\s*/, '');
    return normText(a) === normText(b);
  },
  // разбор по правилам: предразметка эталона без ИИ и «модель» офлайн-режима
  rules(text) {
    const t = String(text || '');
    const out = {};
    const head = t.match(/(?:накладная|упд|сч[её]т-фактура|документ)[^\n№]*№\s*([^\s,]+)\s+от\s+([^\n]+?)(?:\s*г\.)?\s*$/im);
    if (head) {
      out.number = head[1];
      out.date = normDate(head[2]);
    }
    const sup = t.match(/^(?:поставщик|продавец)\s*:\s*(.+)$/im);
    if (sup) {
      out.supplier = sup[1].split(/,\s*ИНН/i)[0].trim();
      const inn = sup[1].match(/ИНН\s*:?\s*(\d{10}|\d{12})\b/);
      if (inn) out.inn = inn[1];
    }
    const tot = t.match(/^(?:итого|всего к оплате|сумма к оплате)[^\d\n]*([\d\s ]+(?:[.,]\d{1,2})?)/im);
    if (tot) out.total = parseNum(tot[1]);
    const vatLine = t.split('\n').find((l) => /ндс/i.test(l) && !/^(?:поставщик|продавец|покупатель)/i.test(l.trim()));
    if (vatLine) {
      if (/без\s+ндс|не\s+облагается/i.test(vatLine)) out.vat = 0;
      else {
        const nums = vatLine.replace(/\d+\s*%/g, ' ').match(/\d[\d\s ]*(?:[.,]\d{1,2})?/g);
        if (nums) out.vat = parseNum(nums[nums.length - 1]);
      }
    }
    return out;
  },
  labelPrompt:
    'Ты разбираешь первичные документы (накладная, УПД, счёт-фактура). Найди поля: number — номер документа, date — дата в формате ГГГГ-ММ-ДД, ' +
    'supplier — поставщик (продавец), inn — ИНН поставщика (не покупателя), total — итоговая сумма с НДС числом, vat — сумма НДС числом (0, если без НДС). ' +
    'Ответ строго JSON: {"number":"","date":"","supplier":"","inn":"","total":0,"vat":0}',
  starter: {
    instruction: 'Ты бухгалтер. Найди в документе номер, дату, поставщика (продавца, не покупателя), его ИНН, итоговую сумму с НДС и сумму НДС. Если документ без НДС — НДС = 0.',
    format: '{"number": "строка", "date": "ГГГГ-ММ-ДД", "supplier": "строка", "inn": "10 или 12 цифр", "total": число, "vat": число}',
  },
  // сценарий демо-участника: забывает про ИНН и НДС — его можно обойти
  demoScenario: {
    instruction: 'Извлеки из документа номер, дату, поставщика и итоговую сумму.',
    format: '{"number": "", "date": "", "supplier": "", "total": 0}',
  },
};

// ---------- разбор заявок ----------
const DEFAULT_CATEGORIES = ['Запись', 'Цена', 'Жалоба', 'Статус заказа', 'Другое'];
const CAT_RULES = [
  [/жалоб|недовол|ужасн|плох|обман|верните|возврат/i, 'Жалоба'],
  [/сколько стоит|цена|стоимост|прайс|почём|почем/i, 'Цена'],
  [/готов|статус|когда заберу|как там|на каком этапе/i, 'Статус заказа'],
  [/запис|свободн.* врем|окошк|можно приехать|приехать/i, 'Запись'],
];
const requests = {
  key: 'requests_classify',
  label: 'Разбор заявок',
  hint: 'Сообщение клиента → категория и срочность',
  fields: [
    { key: 'category', label: 'Категория' },
    { key: 'urgent', label: 'Срочно (да/нет)' },
  ],
  skills: ['Работа с CRM', 'Нейросети', 'Аналитика данных', 'Автоматизация', 'Excel'],
  tags: ['заявки', 'CRM', 'чат-боты', 'автоматизация', 'ИИ'],
  mask: (s) => hiring.mask(anonymize(s)), // в заявках цифры — телефоны и номера заказов, их скрываем
  same(key, a, b) {
    if (key === 'urgent') return normBool(a) === normBool(b);
    return normText(a) === normText(b);
  },
  rules(text, categories = DEFAULT_CATEGORIES) {
    const t = String(text || '');
    let category = 'Другое';
    for (const [re, cat] of CAT_RULES) if (re.test(t)) { category = cat; break; }
    if (!categories.includes(category)) category = categories[categories.length - 1];
    return { category, urgent: /срочно|сегодня|не заводится|сломал|авари|горит|немедленно/i.test(t) ? 'да' : 'нет' };
  },
  labelPrompt: (categories) =>
    `Ты разбираешь заявки клиентов. Определи category — одна из: ${categories.join(', ')}; urgent — "да", если клиенту нужно помочь сегодня, иначе "нет". ` +
    'Ответ строго JSON: {"category":"","urgent":"да|нет"}',
  starter: {
    instruction: 'Ты администратор автосервиса. Определи, о чём сообщение клиента, и срочно ли ему нужна помощь (сегодня).',
    format: '{"category": "одна из категорий конкурса", "urgent": "да или нет"}',
  },
  demoScenario: {
    instruction: 'Определи категорию сообщения клиента.',
    format: '{"category": ""}',
  },
};

const TYPES = { invoice_extract: invoice, requests_classify: requests };

// ---------- демо-примеры (детерминированно по номеру) ----------
function rnd(seed) {
  let x = seed % 2147483647 || 1;
  return () => (x = (x * 48271) % 2147483647) / 2147483647;
}
const pick = (r, a) => a[Math.floor(r() * a.length)];
const money = (n, r) => {
  const fixed = n.toFixed(2);
  const [i, f] = fixed.split('.');
  const spaced = i.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return r() < 0.5 ? `${spaced},${f}` : `${i}.${f}`;
};
const innOf = (r, len) => {
  let s = String(1 + Math.floor(r() * 7)); // ИНН не с 8 — не путается с телефоном
  while (s.length < len) s += Math.floor(r() * 10);
  return s;
};
const SUPPLIERS = ['ООО «Мука Юга»', 'ООО «Кубань-Молоко»', 'АО «Сахарный завод Тихорецкий»', 'ООО «Тара и упаковка»', 'ООО «Фермер Плюс»', 'ИП Петров А. В.', 'ИП Сидоренко О. Н.', 'ООО «Дрожжи Дон»'];
const GOODS = [['Мука пшеничная в/с, 50 кг', 2100], ['Молоко 3,2%, 1 л', 78], ['Сахар-песок, 50 кг', 3450], ['Пакеты бумажные, 1000 шт.', 1890], ['Масло сливочное 82%, 5 кг', 4200], ['Дрожжи прессованные, 1 кг', 310], ['Яйцо С1, 360 шт.', 3240]];
const MONTH_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

function demoInvoice(i) {
  const r = rnd(7919 * (i + 11));
  const supplier = pick(r, SUPPLIERS);
  const ip = supplier.startsWith('ИП');
  const inn = innOf(r, ip ? 12 : 10);
  const d = 1 + Math.floor(r() * 28);
  const mo = Math.floor(r() * 12);
  const iso = `2026-${pad(mo + 1)}-${pad(d)}`;
  const dateStr = pick(r, [`${pad(d)}.${pad(mo + 1)}.2026`, `${d} ${MONTH_GEN[mo]} 2026 г.`, iso]);
  const number = `${pick(r, ['ТН', 'УПД', 'СФ', ''])}${pick(r, ['-', ''])}${100 + Math.floor(r() * 900)}`.replace(/^-/, '');
  const kind = pick(r, ['ТОВАРНАЯ НАКЛАДНАЯ', 'УПД', 'Счёт-фактура']);
  const lines = [];
  let total = 0;
  const n = 1 + Math.floor(r() * 3);
  for (let k = 0; k < n; k++) {
    const [name, price] = pick(r, GOODS);
    const qty = 1 + Math.floor(r() * 20);
    total += price * qty;
    lines.push(`${k + 1}. ${name} × ${qty} = ${money(price * qty, r)}`);
  }
  const vat = ip ? 0 : Math.round((total * 20) / 120 * 100) / 100;
  const buyerFirst = r() < 0.3;
  const supLine = `${pick(r, ['Поставщик', 'Продавец'])}: ${supplier}, ИНН ${inn}, г. Краснодар, тел. +7 (861) ${200 + Math.floor(r() * 700)}-${10 + Math.floor(r() * 89)}-${10 + Math.floor(r() * 89)}`;
  const buyLine = `Покупатель: ООО «Хлебный двор», ИНН ${innOf(r, 10)}`;
  const text = [
    `${kind} № ${number} от ${dateStr}`,
    ...(buyerFirst ? [buyLine, supLine] : [supLine, buyLine]),
    ...lines,
    `${pick(r, ['Итого', 'Всего к оплате'])}: ${money(total, r)} руб.`,
    ip ? pick(r, ['Без НДС', 'НДС не облагается']) : pick(r, [`В том числе НДС 20%: ${money(vat, r)}`, `НДС (20%) — ${money(vat, r)}`]),
    `Отпустил: ${pick(r, ['Кузнецов', 'Морозова', 'Ткаченко'])} ${pick(r, ['И.', 'Е.', 'Д.'])}${pick(r, ['С.', 'А.', 'П.'])}, ${pick(r, ['sklad', 'buh', 'opt'])}@${pick(r, ['mukayuga', 'fermer', 'tara'])}.ru`,
  ].join('\n');
  return { text, answer: { number, date: iso, supplier: ip ? 'ИП [ФИО]' : supplier, inn, total: Math.round(total * 100) / 100, vat } };
}

const REQ = [
  ['Здравствуйте! Можно записаться на замену масла в субботу утром?', 'Запись', false],
  ['Сколько стоит развал-схождение для Киа Рио?', 'Цена', false],
  ['Машина не заводится, стоит у дома, можете сегодня забрать эвакуатором?', 'Запись', true],
  ['Забрал машину вчера — опять стучит подвеска. Очень недоволен ремонтом!', 'Жалоба', false],
  ['Как там моя Гранта, на каком этапе ремонт?', 'Статус заказа', false],
  ['Добрый день, у вас есть шиномонтаж? Нужно срочно, пробил колесо, еду к вам сегодня', 'Запись', true],
  ['Прайс на ТО-2 для Соляриса скиньте пожалуйста', 'Цена', false],
  ['Вы поцарапали бампер при ремонте, верните деньги за покраску', 'Жалоба', true],
  ['Когда заберу машину? Обещали к пятнице', 'Статус заказа', false],
  ['Спасибо за работу, всё отлично!', 'Другое', false],
  ['Можно приехать завтра в 10 на диагностику?', 'Запись', false],
  ['Почём замена тормозных колодок?', 'Цена', false],
  ['Горит чек двигателя, машина дёргается, нужна помощь сегодня', 'Запись', true],
  ['Вы работаете в праздники?', 'Другое', false],
  ['Ужасное обслуживание, ждал мастера 2 часа', 'Жалоба', false],
  ['Машина готова? Мне нужно уехать сегодня вечером', 'Статус заказа', true],
];
function demoRequest(i) {
  const r = rnd(104729 * (i + 3));
  const [base, category, urgent] = REQ[i % REQ.length];
  const tail = pick(r, ['', ' Мой номер +7 918 123-45-67.', ' Андрей.', ' Заказ 4521.', '']);
  return { text: base + tail, answer: { category, urgent: urgent ? 'да' : 'нет' } };
}

function demoExamples(type, n = 36) {
  const gen = type === 'requests_classify' ? demoRequest : demoInvoice;
  return Array.from({ length: n }, (_, i) => gen(i));
}

module.exports = { TYPES, DEFAULT_CATEGORIES, anonymize, normDate, parseNum, demoExamples };
