'use strict';
// Агент-функция «Помощник бухгалтера» для ООО «Хлебный двор».
//
// ГЛАВНЫЙ ПРИНЦИП: агент только ГОТОВИТ ЧЕРНОВИКИ. Человек (бухгалтер/директор)
// проверяет и подписывает. В модуле намеренно нет ни одной функции отправки
// платежей, уведомлений или деклараций — ни в банк, ни в ФНС. У каждого черновика
// status: 'draft' и requiresHumanSignature: true.
//
// Интеграции с 1С, Контур.Бухгалтерией и «Моим делом» — заглушки. В MVP работаем
// на тестовой выписке seeds/bank-statement.csv (все контрагенты вымышленные,
// ИНН контрагентов выдуманы и намеренно не проходят контрольную сумму — это не
// реальные организации; исключение — реквизиты Казначейства для ЕНП).

const fs = require('fs');
const path = require('path');

const STATEMENT_PATH = path.join(__dirname, '..', 'seeds', 'bank-statement.csv');

const DISCLAIMER = 'Расчёт — черновик, проверьте с бухгалтером. Агент ничего не отправляет: платежи, уведомления и декларации подписывает и направляет человек.';

// Порог доходов для освобождения от НДС на УСН в 2026 году.
// Сверить с действующей редакцией НК РФ (ст. 145 НК РФ; порог снижается по годам).
const NDS_THRESHOLD_2026 = 20_000_000;

// Реквизиты для перечисления ЕНП. Реквизиты сверить на сайте ФНС (nalog.gov.ru) перед подписью.
const TREASURY = Object.freeze({
  name: 'Казначейство России (ФНС России)',
  inn: '7727406020',
  kpp: '770801001',
  bankName: 'ОКЦ № 7 ГУ Банка России по ЦФО // УФК по Тульской области, г. Тула',
  bik: '017003983',
  account: '03100643000000018500',
  corrAccount: '40102810445370000059',
  note: 'Реквизиты сверить на сайте ФНС',
});
const KBK_ENP = '18201061201010000510';
const KBK_USN_INCOME = '18210501011011000110';
const OKTMO_KRASNODAR = '03701000';

const CATEGORIES = Object.freeze([
  { id: 'revenue_acquiring', name: 'Выручка (эквайринг)', type: 'income' },
  { id: 'revenue_b2b', name: 'Выручка (юрлица)', type: 'income' },
  { id: 'raw_materials', name: 'Закупка сырья и упаковки', type: 'expense' },
  { id: 'rent', name: 'Аренда', type: 'expense' },
  { id: 'utilities', name: 'Коммунальные услуги', type: 'expense' },
  { id: 'payroll', name: 'Фонд оплаты труда', type: 'expense' },
  { id: 'taxes_enp', name: 'Налоги и взносы (ЕНП)', type: 'tax' },
  { id: 'bank_fees', name: 'Банковские комиссии', type: 'expense' },
  { id: 'it_telecom', name: 'ИТ и связь', type: 'expense' },
  { id: 'own_transfer', name: 'Перевод между своими счетами', type: 'transfer' },
  { id: 'loan', name: 'Займы (получение и возврат)', type: 'transfer' },
  { id: 'customer_refund', name: 'Возврат покупателю', type: 'expense' },
  { id: 'contractors_pilots', name: 'Оплата подрядчиков (пилоты)', type: 'expense' },
  { id: 'needs_review', name: 'Прочее — требует проверки', type: 'expense' },
]);
const CAT_BY_ID = new Map(CATEGORIES.map((c) => [c.id, c]));

const INTEGRATIONS = Object.freeze([
  { id: '1c', name: '1С:Бухгалтерия', status: 'stub', note: 'Не подключено. В MVP — тестовая выписка; в пилоте — выгрузка 1CClientBankExchange или обмен через 1С:Фреш.' },
  { id: 'kontur', name: 'Контур.Бухгалтерия', status: 'stub', note: 'Не подключено. В MVP — тестовая выписка; в пилоте — импорт выписки и черновиков через API Контура.' },
  { id: 'moedelo', name: '«Моё дело»', status: 'stub', note: 'Не подключено. В MVP — тестовая выписка; в пилоте — импорт операций через API «Моего дела».' },
]);

const COMPANY = Object.freeze({
  name: 'ООО «Хлебный двор»',
  inn: '2310478151', // вымышленный
  kpp: '231001001',
  oktmo: OKTMO_KRASNODAR,
  city: 'Краснодар',
  taxSystem: 'УСН доходы 6%',
  employer: true,
  employees: 38,
  points: 4,
});

const ACCOUNT = Object.freeze({
  number: '40702810930000012345', // вымышленный
  bank: 'ПАО «Кубаньрасчёт банк»', // вымышленный
  currency: 'RUB',
});

// ---------------------------------------------------------------- утилиты

const round = (x) => Math.round(Number(x) || 0);
const round2 = (x) => Math.round((Number(x) || 0) * 100) / 100;
const fmtRub = (x) => `${Math.round(x).toLocaleString('ru-RU')} ₽`;

function toIsoDate(s) {
  const t = String(s || '').trim();
  let y, m, d;
  let mm = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (mm) [, y, m, d] = mm;
  else if ((mm = t.match(/^(\d{2})\.(\d{2})\.(\d{4})$/))) [, d, m, y] = mm;
  else return null;
  const dt = new Date(Date.UTC(+y, +m - 1, +d));
  if (dt.getUTCFullYear() !== +y || dt.getUTCMonth() !== +m - 1 || dt.getUTCDate() !== +d) return null;
  return `${y}-${m}-${d}`;
}

function parseIso(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
const isoOf = (dt) => dt.toISOString().slice(0, 10);
const addDays = (dt, n) => new Date(dt.getTime() + n * 86_400_000);
const daysBetween = (a, b) => Math.round((b.getTime() - a.getTime()) / 86_400_000);

// ---------------------------------------------------------------- парсинг выписки

function parseStatement(csvText) {
  const warnings = [];
  const ops = [];
  const lines = String(csvText || '').replace(/^﻿/, '').split(/\r?\n/);
  let cols = ['date', 'amount', 'counterparty', 'inn', 'purpose'];
  let headerSeen = false;

  lines.forEach((raw, idx) => {
    const lineNo = idx + 1;
    const line = raw.trim();
    if (!line) return;
    const parts = line.split(';');
    const clean = (f) => f.trim().replace(/^"(.*)"$/, '$1');
    const fields = parts.map(clean);
    if (!headerSeen && /^date$/i.test(fields[0])) {
      cols = fields.map((f) => f.toLowerCase());
      headerSeen = true;
      return;
    }
    headerSeen = true;
    if (fields.length < 5) {
      warnings.push(`Строка ${lineNo}: ожидалось 5 полей, получено ${fields.length} — пропущена`);
      return;
    }
    // Если в назначении встретилась «;», склеиваем хвост обратно в purpose
    const purposeIdx = cols.indexOf('purpose');
    const row = {};
    cols.forEach((c, i) => {
      row[c] = c === 'purpose' && i === cols.length - 1 ? clean(parts.slice(i).join(';')) : fields[i];
    });
    if (purposeIdx < 0) row.purpose = clean(parts.slice(4).join(';'));

    const date = toIsoDate(row.date);
    if (!date) {
      warnings.push(`Строка ${lineNo}: некорректная дата «${row.date}» — пропущена`);
      return;
    }
    const amount = Number(String(row.amount || '').replace(/[\s ]/g, '').replace(',', '.'));
    if (!Number.isFinite(amount) || String(row.amount || '').trim() === '' || amount === 0) {
      warnings.push(`Строка ${lineNo}: некорректная сумма «${row.amount}» — пропущена`);
      return;
    }
    const inn = String(row.inn || '').trim();
    if (inn && !/^(\d{10}|\d{12})$/.test(inn)) {
      warnings.push(`Строка ${lineNo}: подозрительный ИНН «${inn}» — операция оставлена, проверьте контрагента`);
    }
    ops.push({
      id: `op-${String(ops.length + 1).padStart(3, '0')}`,
      date,
      amount: round2(amount),
      counterparty: String(row.counterparty || '').trim(),
      inn,
      purpose: String(row.purpose || '').trim(),
    });
  });
  return Object.assign(ops, { warnings });
}

function loadTestStatement() {
  const text = fs.readFileSync(STATEMENT_PATH, 'utf8');
  const parsed = parseStatement(text);
  const ops = [...parsed];
  const dates = ops.map((o) => o.date).sort();
  return {
    company: { ...COMPANY },
    account: { ...ACCOUNT },
    period: { from: '2026-10-01', to: dates.length && dates[dates.length - 1] > '2026-12-10' ? dates[dates.length - 1] : '2026-12-10' },
    ops,
    warnings: parsed.warnings,
  };
}

// ---------------------------------------------------------------- разнесение по статьям

// Правила по ключевым словам. Порядок важен: срабатывает первое подходящее.
// sign: '+' — только поступления, '-' — только списания, undefined — любые.
const RULES = [
  { category: 'own_transfer', confidence: 0.97, test: (o, ctx) => ctx.ownInn && o.inn === ctx.ownInn, reason: 'ИНН контрагента совпадает с ИНН компании' },
  { category: 'own_transfer', confidence: 0.95, re: /собственных средств|между своими счетами|перевод средств на (свой|собственный)/i, reason: 'в назначении — перевод собственных средств' },
  { category: 'loan', confidence: 0.9, re: /(^|[^а-яё])(займ|заём|заем)/i, reason: 'в назначении — договор займа' },
  { category: 'taxes_enp', confidence: 0.97, sign: '-', re: /единый налоговый платеж|единый налоговый платёж|(^|[^а-яё])ЕНП([^а-яё]|$)/i, reason: 'в назначении — единый налоговый платёж' },
  { category: 'customer_refund', confidence: 0.93, sign: '-', re: /возврат.*покупател|возврат по операции эквайринга/i, reason: 'списание с назначением «возврат покупателю»' },
  { category: 'revenue_acquiring', confidence: 0.96, sign: '+', re: /эквайринг/i, reason: 'поступление с назначением «эквайринг»' },
  { category: 'revenue_b2b', confidence: 0.9, sign: '+', re: /кейтеринг|фуршет|кофе-брейк|выездное обслуживание|поставк[аиу] (хлеба|выпечки|кондитерск)/i, reason: 'поступление от юрлица за кейтеринг/фуршет' },
  { category: 'payroll', confidence: 0.95, sign: '-', re: /заработн(ой|ая) плат|зарплат|по реестру/i, reason: 'перечисление зарплаты по реестру' },
  { category: 'bank_fees', confidence: 0.93, sign: '-', re: /комисси.*(обслуживан|рко|расч[её]тно-кассов|банк)/i, reason: 'списание банковской комиссии' },
  { category: 'contractors_pilots', confidence: 0.92, sign: '-', re: /iqarium|к делу|эскроу|пилот/i, reason: 'оплата пилота через эскроу платформы «К делу»' },
  { category: 'rent', confidence: 0.94, sign: '-', re: /аренд/i, reason: 'в назначении — аренда' },
  { category: 'utilities', confidence: 0.93, sign: '-', re: /электроэнерг|водоснабж|водоотвед|теплоснаб|теплов(ой|ая) энерг|газоснаб|коммунальн|вывоз ТКО/i, reason: 'в назначении — коммунальные услуги' },
  { category: 'it_telecom', confidence: 0.92, sign: '-', re: /iiko|айко|подписк|лицензи[ия] на|услуг[иа]? связи|интернет|телефони/i, reason: 'в назначении — ПО/подписка/связь' },
  { category: 'raw_materials', confidence: 0.9, sign: '-', re: /(^|[^а-яё])мук[аиуеоы]|масл[оа] сливочн|сливк|дрожж|сахар|яйц|упаковк|сырь[её]/i, reason: 'в назначении — сырьё или упаковка' },
];

function applyRules(op, ctx) {
  const text = `${op.purpose} ${op.counterparty}`;
  for (const r of RULES) {
    if (r.sign === '+' && !(op.amount > 0)) continue;
    if (r.sign === '-' && !(op.amount < 0)) continue;
    const hit = r.test ? r.test(op, ctx) : r.re.test(text);
    if (hit) return { category: r.category, confidence: r.confidence, reason: r.reason };
  }
  return null;
}

// Согласуется ли статья со знаком суммы (защита от «мусорных» ответов ИИ)
function signFits(categoryId, amount) {
  const cat = CAT_BY_ID.get(categoryId);
  if (!cat) return false;
  if (cat.type === 'income') return amount > 0;
  if (cat.type === 'expense' || cat.type === 'tax') return amount < 0;
  return true;
}

function withCategory(op, category, { confidence, source, reason }) {
  return {
    ...op,
    category,
    categoryName: CAT_BY_ID.get(category).name,
    confidence,
    source,
    reason,
  };
}

/**
 * Разнесение операций по статьям.
 * classify — необязательная async-функция (обычно GigaChat):
 *   (items: [{id, counterparty, purpose, amount}], categories) => [{id, category, reason}]
 * Если её нет, она упала или вернула мусор — операция остаётся 'needs_review' (офлайн-режим).
 */
async function categorize(ops, { classify, company } = {}) {
  const ctx = { ownInn: (company && company.inn) || COMPANY.inn };
  const result = [];
  const pending = [];
  for (const op of ops || []) {
    const hit = applyRules(op, ctx);
    if (hit) result.push(withCategory(op, hit.category, { confidence: hit.confidence, source: 'rules', reason: hit.reason }));
    else {
      const idx = result.push(withCategory(op, 'needs_review', { confidence: 0, source: 'needs_review', reason: 'правила не распознали назначение — нужна проверка человеком' })) - 1;
      pending.push(idx);
    }
  }

  if (pending.length && typeof classify === 'function') {
    const items = pending.map((i) => {
      const o = result[i];
      return { id: o.id, counterparty: o.counterparty, purpose: o.purpose, amount: o.amount };
    });
    const allowed = CATEGORIES.filter((c) => c.id !== 'needs_review').map((c) => ({ id: c.id, name: c.name, type: c.type }));
    let answer = null;
    try {
      answer = await classify(items, allowed);
    } catch (e) {
      answer = null; // ИИ недоступен — остаёмся в офлайн-режиме
    }
    if (Array.isArray(answer)) {
      const byId = new Map(pending.map((i) => [result[i].id, i]));
      const used = new Set();
      for (const a of answer) {
        if (!a || typeof a !== 'object') continue;
        const idx = byId.get(a.id);
        if (idx === undefined || used.has(a.id)) continue;
        if (typeof a.category !== 'string' || a.category === 'needs_review' || !CAT_BY_ID.has(a.category)) continue;
        if (!signFits(a.category, result[idx].amount)) continue;
        used.add(a.id);
        const reason = typeof a.reason === 'string' && a.reason.trim() ? a.reason.trim().slice(0, 200) : 'классификация ИИ';
        const conf = Number(a.confidence);
        result[idx] = withCategory(result[idx], a.category, {
          confidence: Number.isFinite(conf) && conf > 0 && conf <= 1 ? Math.min(conf, 0.8) : 0.7,
          source: 'ai',
          reason: `ИИ: ${reason}`,
        });
      }
    }
  }
  return result;
}

// ---------------------------------------------------------------- расчёт УСН

const INSURANCE_RE = /страхов\S*\s+взнос/i;

/**
 * Расчёт налога УСН «доходы» за период выписки.
 * Допущение MVP: период выписки рассматривается как отдельный период; налог по УСН
 * считается нарастающим итогом с начала года, поэтому авансы за 1–3 кварталы
 * передаются параметром previousAdvancesPaid (в пилоте — из 1С/учётной системы).
 */
function calcUsn(categorizedOps, opts = {}) {
  const { rate = 0.06, previousAdvancesPaid = 0, insurancePaidInPeriod, annualRevenueEstimate, employer = true } = opts;
  const ops = categorizedOps || [];
  const dates = ops.map((o) => o.date).sort();
  const period = opts.period || { from: dates[0] || null, to: dates[dates.length - 1] || null };

  const incomeOps = ops.filter((o) => CAT_BY_ID.get(o.category)?.type === 'income' && o.amount > 0);
  const incomeGross = round2(incomeOps.reduce((s, o) => s + o.amount, 0));
  const refunds = round2(ops.filter((o) => o.category === 'customer_refund').reduce((s, o) => s + Math.abs(o.amount), 0));
  const excludedTransfers = round2(ops.filter((o) => CAT_BY_ID.get(o.category)?.type === 'transfer' && o.amount > 0).reduce((s, o) => s + o.amount, 0));
  const unreviewedIncome = ops.filter((o) => o.category === 'needs_review' && o.amount > 0);
  // Эквайринг зачисляется за вычетом комиссии банка, но доход при УСН «доходы» — полная выручка:
  // удержанную комиссию добавляем к доходу (расходом она при этом объекте не признаётся).
  const withheldRe = /удержан[аоы]?\s*([\d\s]+(?:[.,]\d+)?)/i;
  const acquiringFees = round2(
    incomeOps.reduce((s, o) => {
      const m = String(o.purpose || '').match(withheldRe);
      return s + (m ? parseFloat(m[1].replace(/\s/g, '').replace(',', '.')) || 0 : 0);
    }, 0)
  );
  const income = round(incomeGross + acquiringFees - refunds);
  const taxBeforeReduction = round(income * rate);

  let insurancePaid;
  let insuranceSource;
  if (Number.isFinite(insurancePaidInPeriod)) {
    insurancePaid = round(insurancePaidInPeriod);
    insuranceSource = 'параметр';
  } else {
    insurancePaid = round(ops.filter((o) => o.category === 'taxes_enp' && o.amount < 0 && INSURANCE_RE.test(o.purpose)).reduce((s, o) => s + Math.abs(o.amount), 0));
    insuranceSource = 'операции ЕНП с пометкой «страховые взносы»';
  }
  const reductionCap = employer ? Math.floor(taxBeforeReduction * 0.5) : taxBeforeReduction; // вниз: не больше 50%
  const reduction = Math.min(insurancePaid, reductionCap);
  const taxAfterReduction = taxBeforeReduction - reduction;
  const advances = round(previousAdvancesPaid);
  const taxToPay = Math.max(0, taxAfterReduction - advances);

  let periodDays = null;
  if (period.from && period.to) periodDays = daysBetween(parseIso(period.from), parseIso(period.to)) + 1;
  const annualEstimate = Number.isFinite(annualRevenueEstimate)
    ? round(annualRevenueEstimate)
    : periodDays ? round((income / periodDays) * 365) : null;

  const explain = [
    `Период: ${period.from} — ${period.to}${periodDays ? ` (${periodDays} дн.)` : ''}.`,
    `Доходы: поступления по статьям выручки ${fmtRub(incomeGross)} (${incomeOps.length} опер.) плюс комиссия банка, удержанная при эквайринге, ${fmtRub(acquiringFees)} минус возвраты покупателям ${fmtRub(refunds)} = ${fmtRub(income)}.`,
    excludedTransfers ? `Не включено в доход: переводы между своими счетами и займы — ${fmtRub(excludedTransfers)}.` : 'Переводов между своими счетами и займов в поступлениях нет.',
    `Налог до уменьшения: ${fmtRub(income)} × ${round2(rate * 100)}% = ${fmtRub(taxBeforeReduction)}.`,
    `Страховые взносы, уплаченные в периоде: ${fmtRub(insurancePaid)} (источник: ${insuranceSource}).`,
    employer
      ? `Организация — работодатель, поэтому налог можно уменьшить на взносы не более чем на 50%: лимит ${fmtRub(reductionCap)}, уменьшаем на ${fmtRub(reduction)}.`
      : `Без работников налог уменьшается на взносы полностью: уменьшаем на ${fmtRub(reduction)}.`,
    `Налог после уменьшения: ${fmtRub(taxAfterReduction)}; ранее уплаченные авансы: ${fmtRub(advances)}.`,
    `К уплате за период: ${fmtRub(taxToPay)}.`,
  ];

  const warnings = [];
  if (annualEstimate !== null && annualEstimate > NDS_THRESHOLD_2026) {
    warnings.push(
      `Оценка годовой выручки ${fmtRub(annualEstimate)}${Number.isFinite(annualRevenueEstimate) ? '' : ' (экстраполяция по периоду выписки)'} превышает порог освобождения от НДС для УСН ${fmtRub(NDS_THRESHOLD_2026)}. ` +
        'Проверьте с бухгалтером: возможна обязанность платить НДС (5%/7% или общая ставка). Порог сверить с действующей редакцией НК РФ.'
    );
  }
  if (unreviewedIncome.length) {
    const sum = unreviewedIncome.reduce((s, o) => s + o.amount, 0);
    warnings.push(`${unreviewedIncome.length} поступл. на ${fmtRub(sum)} не разнесены (требуют проверки) и НЕ включены в доход. Если это выручка — налог увеличится.`);
  }
  if (!advances) {
    warnings.push('Авансы за предыдущие кварталы не переданы: расчёт сделан только по периоду выписки. Налог по УСН считается нарастающим итогом с начала года — сверьте с данными учёта.');
  }

  return {
    period: { ...period, days: periodDays },
    rate,
    incomeGross: round(incomeGross),
    refunds: round(refunds),
    excludedTransfers: round(excludedTransfers),
    income,
    acquiringFees,
    taxBeforeReduction,
    insurancePaid,
    insuranceSource,
    employer,
    reductionCap,
    reduction,
    taxAfterReduction,
    previousAdvancesPaid: advances,
    taxToPay,
    annualRevenueEstimate: annualEstimate,
    ndsThreshold: NDS_THRESHOLD_2026,
    explain,
    warnings,
    disclaimer: DISCLAIMER,
  };
}

// ---------------------------------------------------------------- налоговый календарь

// ВНИМАНИЕ: календарь справочный, его нужно сверять с налоговым календарём ФНС.
// Упрощения:
//  - перенос срока с субботы/воскресенья на следующий рабочий день; государственные
//    праздники и переносы рабочих дней НЕ учитываются (допустимое упрощение MVP);
//  - персонифицированные сведения, ЕФС-1 и прочая кадровая отчётность не включены;
//  - НДФЛ (с 2025 г.): удержанный с 1 по 22 число — уведомление до 25-го, уплата до 28-го;
//    с 23-го по последнее число — уведомление до 3-го, уплата до 5-го следующего месяца;
//    за 23–31 декабря — уведомление и уплата не позднее последнего рабочего дня года.

const MONTH_NOM = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const MONTH_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const QUARTER_NAME = { 4: '1 квартал', 7: 'полугодие', 10: '9 месяцев', 1: 'год' };
const KIND_ORDER = { notice: 0, report: 1, payment: 2 };

// Нерабочие праздничные дни (ст. 112 ТК РФ) и известные переносы. Список неполный — сверять с
// производственным календарём. 31.12.2026 — выходной по переносу (по нашим данным; если это не так,
// срок «последний рабочий день года» просто наступит на день раньше, без просрочки).
const NON_WORKING = new Set([
  '2026-12-31',
  '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08',
  '2027-02-23', '2027-03-08', '2027-05-01', '2027-05-09', '2027-06-12', '2027-11-04',
]);
const isDayOff = (d) => d.getUTCDay() === 6 || d.getUTCDay() === 0 || NON_WORKING.has(d.toISOString().slice(0, 10));

function shiftToWorkday(dt) {
  let d = dt;
  while (isDayOff(d)) d = addDays(d, 1);
  return d;
}
function lastWorkdayOfYear(year) {
  let d = new Date(Date.UTC(year, 11, 31));
  while (isDayOff(d)) d = addDays(d, -1);
  return d;
}

function deadlines(todayIso, { company = COMPANY, usn } = {}) {
  const today = parseIso(toIsoDate(todayIso) || todayIso);
  const horizon = addDays(today, 90);
  const isEmployer = !company || company.employer !== false;
  const raw = [];
  const add = (dt, title, kind, extra = {}) => raw.push({ dt, title, kind, ...extra });

  const startY = today.getUTCFullYear();
  const startM = today.getUTCMonth(); // 0-based
  for (let k = -1; k <= 4; k++) {
    const base = new Date(Date.UTC(startY, startM + k, 1));
    const y = base.getUTCFullYear();
    const m = base.getUTCMonth() + 1; // 1..12
    const prevIdx = (m + 10) % 12; // индекс предыдущего месяца (0-based)
    const prevYear = m === 1 ? y - 1 : y;
    const at = (day) => new Date(Date.UTC(y, m - 1, day));

    if (isEmployer) {
      if (m !== 1) {
        add(at(3), `Уведомление об исчисленных суммах НДФЛ, удержанного с 23 по последнее число ${MONTH_GEN[prevIdx]} ${prevYear}`, 'notice');
        add(at(5), `Уплата ЕНП: НДФЛ, удержанный с 23 по последнее число ${MONTH_GEN[prevIdx]} ${prevYear}`, 'payment');
      }
      const quarterStart = [1, 4, 7, 10].includes(m);
      add(
        at(25),
        quarterStart
          ? `Уведомление об исчисленных суммах НДФЛ (удержан с 1 по 22 ${MONTH_GEN[m - 1]}); взносы за ${MONTH_NOM[prevIdx]} отражаются в РСВ`
          : `Уведомление об исчисленных суммах: НДФЛ (удержан с 1 по 22 ${MONTH_GEN[m - 1]}) и страховые взносы за ${MONTH_NOM[prevIdx]}`,
        'notice'
      );
      add(at(28), `Уплата ЕНП: страховые взносы за ${MONTH_NOM[prevIdx]} ${prevYear} и НДФЛ, удержанный с 1 по 22 ${MONTH_GEN[m - 1]}`, 'payment');
      if (quarterStart) {
        add(at(25), m === 1 ? `Расчёт по страховым взносам (РСВ) за ${y - 1} год` : `Расчёт по страховым взносам (РСВ) за ${QUARTER_NAME[m]} ${y}`, 'report');
      }
      if ([4, 7, 10].includes(m)) add(at(25), `6-НДФЛ за ${QUARTER_NAME[m]} ${y}`, 'report');
      if (m === 2) add(at(25), `6-НДФЛ за ${y - 1} год`, 'report');
      if (m === 12) {
        const last = lastWorkdayOfYear(y);
        add(last, `Уведомление по НДФЛ, удержанному с 23 по 31 декабря ${y} (последний рабочий день года)`, 'notice', { noShift: true });
        add(last, `Уплата ЕНП: НДФЛ, удержанный с 23 по 31 декабря ${y} (последний рабочий день года)`, 'payment', { noShift: true });
      }
    }

    // УСН для организаций
    if ([4, 7, 10].includes(m)) {
      add(at(25), `Уведомление об исчисленном авансе по УСН за ${QUARTER_NAME[m]} ${y}`, 'notice');
      add(at(28), `Уплата аванса по УСН за ${QUARTER_NAME[m]} ${y} (через ЕНП)`, 'payment');
    }
    if (m === 3) {
      add(at(25), `Декларация по УСН за ${y - 1} год (организации)`, 'report');
      add(at(28), `Уплата налога по УСН за ${y - 1} год (организации, через ЕНП)`, 'payment', {
        amountHint: usn ? `${fmtRub(usn.taxToPay)} — по данным выписки за период, без учёта авансов, если не переданы` : undefined,
      });
    }
  }

  const out = [];
  for (const r of raw) {
    const dt = r.noShift ? r.dt : shiftToWorkday(r.dt);
    if (dt < today || dt > horizon) continue;
    const item = { date: isoOf(dt), title: r.title, kind: r.kind, daysLeft: daysBetween(today, dt) };
    if (!r.noShift && isoOf(dt) !== isoOf(r.dt)) item.shiftedFrom = isoOf(r.dt);
    if (r.amountHint) item.amountHint = r.amountHint;
    out.push(item);
  }
  out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : KIND_ORDER[a.kind] - KIND_ORDER[b.kind]));
  return out;
}

// ---------------------------------------------------------------- черновики

function buildDrafts({ company = COMPANY, usn, today = isoOf(new Date()) } = {}) {
  if (!usn) throw new Error('buildDrafts: нужен результат calcUsn (usn)');
  const periodYear = (usn.period && usn.period.to ? usn.period.to : today).slice(0, 4);
  const dueDate = isoOf(shiftToWorkday(new Date(Date.UTC(+periodYear + 1, 2, 28))));
  const purpose = `Единый налоговый платеж. Налог по УСН (доходы) за ${periodYear} год`;

  const payment = {
    id: 'draft-payment-enp',
    type: 'payment_order',
    title: 'Черновик платёжного поручения: ЕНП (налог по УСН)',
    status: 'draft',
    requiresHumanSignature: true,
    createdAt: today,
    suggestedPayBy: dueDate,
    payer: { name: company.name, inn: company.inn, kpp: company.kpp, account: ACCOUNT.number, bank: ACCOUNT.bank },
    recipient: { ...TREASURY },
    amount: usn.taxToPay,
    fields: {
      '101_status': '01',
      '104_kbk': KBK_ENP,
      '105_oktmo': '0',
      '106_basis': '0',
      '107_period': '0',
      '108_doc_number': '0',
      '109_doc_date': '0',
      '22_uin': '0',
      paymentPriority: '5',
    },
    purpose,
    note: 'Реквизиты сверить на сайте ФНС. По ЕНП сумма распределяется налоговой на основании декларации/уведомления.',
    checklist: [
      'Сверить реквизиты Казначейства и КБК ЕНП на сайте ФНС',
      `Сверить сумму ${fmtRub(usn.taxToPay)} с данными учёта за весь год (авансы за 1–3 кварталы, взносы)`,
      'Проверить сальдо ЕНП в личном кабинете налогоплательщика — возможно, переплата уже покрывает сумму',
      `Уплатить не позднее ${dueDate}; подписывает уполномоченное лицо в банк-клиенте`,
    ],
  };

  const notice = {
    id: 'draft-notice-usn',
    type: 'tax_notice',
    title: 'Черновик уведомления об исчисленных суммах налога (УСН)',
    status: 'draft',
    requiresHumanSignature: true,
    createdAt: today,
    taxpayer: { name: company.name, inn: company.inn },
    lines: [
      {
        kpp: company.kpp,
        kbk: KBK_USN_INCOME,
        oktmo: company.oktmo || OKTMO_KRASNODAR,
        amount: usn.taxToPay,
        reportPeriodCode: '—',
        monthOrQuarter: null,
        year: +periodYear,
        periodLabel: `Налог по УСН за ${periodYear} год (период выписки ${usn.period.from} — ${usn.period.to})`,
      },
    ],
    applicabilityNote:
      'За год (4 квартал) уведомление по УСН, как правило, не подаётся — сумма берётся из декларации. ' +
      'Уведомление нужно для авансов: код периода 34/01 (1 кв.), 34/02 (полугодие), 34/03 (9 мес.), срок — до 25 апреля/июля/октября.',
    checklist: [
      'Решить, нужно ли уведомление для этого периода (для годового налога обычно нет)',
      'Проверить КПП, КБК УСН и ОКТМО (Краснодар — 03701000)',
      'Проверить сумму и код отчётного периода',
      'Подписать УКЭП руководителя и направить через оператора ЭДО — делает человек',
    ],
  };

  const declaration = {
    id: 'draft-declaration-usn',
    type: 'usn_declaration_sketch',
    title: `Набросок ключевых строк декларации по УСН за ${periodYear} год (объект «доходы»)`,
    status: 'draft',
    requiresHumanSignature: true,
    createdAt: today,
    dueDate: isoOf(shiftToWorkday(new Date(Date.UTC(+periodYear + 1, 2, 25)))),
    lines: [
      { section: '2.1.1', line: '102', label: 'Признак налогоплательщика (1 — работодатель)', value: company.employer ? 1 : 2 },
      { section: '2.1.1', line: '113', label: 'Доходы за налоговый период (здесь — только период выписки)', value: usn.income },
      { section: '2.1.1', line: '123', label: 'Ставка налога, %', value: round2(usn.rate * 100) },
      { section: '2.1.1', line: '133', label: 'Сумма исчисленного налога', value: usn.taxBeforeReduction },
      { section: '2.1.1', line: '143', label: 'Страховые взносы, уменьшающие налог (с учётом лимита 50%)', value: usn.reduction },
      { section: '1.1', line: '010', label: 'ОКТМО', value: company.oktmo || OKTMO_KRASNODAR },
      { section: '1.1', line: '100', label: 'Налог к доплате за год', value: usn.taxToPay },
    ],
    note: 'Строки 110–112, 120–122, 130–132, 140–142 (данные 1–3 кварталов) нужно заполнить из учётной системы — в выписке их нет.',
    checklist: [
      'Заполнить данные за 1–3 кварталы нарастающим итогом',
      'Сверить доходы с книгой учёта доходов и расходов (КУДиР)',
      'Проверить операции «требует проверки» — не являются ли они доходом',
      'Проверить порог освобождения от НДС и необходимость декларации по НДС',
      'Подписать УКЭП руководителя; направляет декларацию человек',
    ],
  };

  return { payments: [payment], reports: [notice, declaration] };
}

// ---------------------------------------------------------------- сценарий целиком

function summarize(ops) {
  const map = new Map();
  for (const o of ops) {
    const cur = map.get(o.category) || { category: o.category, name: o.categoryName, total: 0, count: 0 };
    cur.total = round2(cur.total + o.amount);
    cur.count += 1;
    map.set(o.category, cur);
  }
  const order = new Map(CATEGORIES.map((c, i) => [c.id, i]));
  const byCategory = [...map.values()].sort((a, b) => order.get(a.category) - order.get(b.category));
  const income = round2(ops.filter((o) => CAT_BY_ID.get(o.category)?.type === 'income').reduce((s, o) => s + o.amount, 0));
  const expense = round2(
    ops
      .filter((o) => o.amount < 0 && ['expense', 'tax'].includes(CAT_BY_ID.get(o.category)?.type))
      .reduce((s, o) => s + Math.abs(o.amount), 0)
  );
  const needsReview = ops.filter((o) => o.source === 'needs_review').length;
  const autoShare = ops.length ? Math.round(((ops.length - needsReview) / ops.length) * 1000) / 1000 : 0;
  return { byCategory, income, expense, needsReview, autoShare };
}

async function run({ today = '2026-12-11', classify } = {}) {
  const st = loadTestStatement();
  const ops = await categorize(st.ops, { classify, company: st.company });
  const usn = calcUsn(ops, { period: st.period, employer: st.company.employer });
  return {
    company: st.company,
    integrations: INTEGRATIONS.map((i) => ({ ...i })),
    period: st.period,
    statementWarnings: st.warnings,
    ops,
    summary: summarize(ops),
    usn,
    deadlines: deadlines(today, { company: st.company, usn }),
    drafts: buildDrafts({ company: st.company, usn, today }),
    disclaimer: DISCLAIMER,
  };
}

module.exports = {
  CATEGORIES,
  INTEGRATIONS,
  NDS_THRESHOLD_2026,
  TREASURY,
  KBK_ENP,
  KBK_USN_INCOME,
  OKTMO_KRASNODAR,
  DISCLAIMER,
  parseStatement,
  loadTestStatement,
  categorize,
  calcUsn,
  deadlines,
  buildDrafts,
  run,
};
