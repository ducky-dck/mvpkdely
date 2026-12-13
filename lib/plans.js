'use strict';
// Решение задачи бизнеса: экономика вариантов, календарный план, решения пользователя, контрольные точки.
// Всё считает код: деньги, даты, сроки, прогноз. Модель только предлагает варианты и формулирует выводы.

const CONTRIB = 1.302; // зарплата + страховые взносы (упрощённо 30,2 %)
const SEVERANCE_MONTHS = 2; // выходное пособие + сохранение заработка на время трудоустройства (ст. 178 ТК РФ), консервативно
const NOTICE_DAYS = 61;
const HOURS_MONTH = 164; // среднемесячная норма рабочих часов // предупреждение о сокращении — не менее чем за 2 месяца (ст. 180 ТК РФ)

const str = (v, max = 300) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const int = (v, min, max) => {
  if (v === null || v === undefined || String(v).trim() === '') return null; // «не указано» — не ноль
  const n = Math.round(Number(String(v ?? '').replace(/[^\d.,-]/g, '').replace(',', '.')));
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};
const list = (v, n, max = 160) => (Array.isArray(v) ? v : String(v ?? '').split(/\n|;/)).map((x) => str(x, max)).filter(Boolean).slice(0, n);
const url = (v) => (/^https?:\/\/[^\s"'<>]+$/i.test(String(v || '').trim()) ? String(v).trim().slice(0, 400) : '');

// ---------- даты (рабочие дни пн–пт, дата — строка YYYY-MM-DD) ----------
const parse = (d) => new Date(`${d}T12:00:00Z`);
const fmt = (dt) => dt.toISOString().slice(0, 10);
// нерабочие праздничные дни РФ (ст. 112 ТК РФ); переносы выходных по годам не учитываем
const HOLIDAYS = new Set(['01-01', '01-02', '01-03', '01-04', '01-05', '01-06', '01-07', '01-08', '02-23', '03-08', '05-01', '05-09', '06-12', '11-04']);
const isWork = (dt) => dt.getUTCDay() !== 0 && dt.getUTCDay() !== 6 && !HOLIDAYS.has(dt.toISOString().slice(5, 10));
function nextWork(d) {
  const dt = parse(d);
  while (!isWork(dt)) dt.setUTCDate(dt.getUTCDate() + 1);
  return fmt(dt);
}
function addWork(d, n) {
  // d — первый рабочий день этапа; результат — последний день этапа длиной n рабочих дней
  const dt = parse(nextWork(d));
  let left = Math.max(1, n) - 1;
  while (left > 0) {
    dt.setUTCDate(dt.getUTCDate() + 1);
    if (isWork(dt)) left--;
  }
  return fmt(dt);
}
function addDays(d, n) {
  const dt = parse(d);
  dt.setUTCDate(dt.getUTCDate() + n);
  return fmt(dt);
}
const dayAfter = (d) => nextWork(addDays(d, 1));
const daysBetween = (a, b) => Math.round((parse(b) - parse(a)) / 86_400_000);

// ---------- экономика варианта ----------
function normalizeService(s = {}) {
  return {
    name: str(s.name, 80),
    plan: str(s.plan, 80),
    monthly: int(s.monthly_rub ?? s.monthly, 0, 10_000_000) ?? 0,
    oneTime: int(s.one_time_rub ?? s.oneTime, 0, 100_000_000) ?? 0,
    source: url(s.source_url ?? s.source),
    priceNote: str(s.priceNote, 120),
  };
}

function normalizeStage(s = {}) {
  const role = str(s.specialist_role ?? s.specialist?.role, 80);
  return {
    title: str(s.title, 140),
    days: int(s.days, 1, 120) ?? 5,
    parallel: Boolean(s.parallel_test ?? s.parallel) || /параллел|тест|провер/i.test(String(s.title || '')),
    specialist: role ? { role, skills: list(s.specialist_skills ?? s.specialist?.skills, 6, 40) } : null,
  };
}

const KINDS = ['ready', 'hire', 'alternative'];
const KIND_LABEL = { ready: 'Готовое решение', hire: 'С исполнителем через «К делу»', alternative: 'Другой подход' };

function normalizeVariant(v = {}) {
  return {
    kind: KINDS.includes(String(v.kind || '').toLowerCase()) ? String(v.kind).toLowerCase() : '',
    title: str(v.title, 100),
    approach: str(v.approach, 600),
    aiTakes: list(v.ai_takes ?? v.aiTakes, 6),
    services: (Array.isArray(v.services) ? v.services : []).map(normalizeService).filter((s, i, all) => s.name && all.findIndex((x) => x.name.toLowerCase() === s.name.toLowerCase() && x.plan === s.plan) === i).slice(0, 6),
    setup: int(v.setup_rub ?? v.setup, 0, 100_000_000) ?? 0,
    stages: (Array.isArray(v.stages) ? v.stages : []).map(normalizeStage).filter((s) => s.title).slice(0, 10),
    risks: list(v.risks, 5),
    staffAfter: int(v.staff_after ?? v.staffAfter, 0, 100_000),
    freedHours: int(v.freed_hours_month ?? v.freedHours, 1, 100_000),
  };
}

// inputs: { staffBefore, staffAfter, salary, salaryAssumed }
function economics(v, inputs) {
  const before = inputs.staffBefore ?? null;
  // штат «после», который назвал пользователь, главнее числа из варианта (модель иногда ставит 0)
  const after = inputs.staffAfter ?? v.staffAfter ?? before;
  const salary = inputs.salary ?? null;
  const assumptions = [];
  if (inputs.salaryAssumed) assumptions.push(`Средняя зарплата ${rub(salary)} — допущение, уточните`);
  const servicesMonthly = v.services.reduce((a, s) => a + s.monthly, 0);
  const servicesOneTime = v.services.reduce((a, s) => a + s.oneTime, 0);
  const cut = before !== null && after !== null ? Math.max(0, before - after) : 0;
  const payrollBefore = before !== null && salary ? Math.round(before * salary * CONTRIB) : null;
  const payrollAfter = after !== null && salary ? Math.round(after * salary * CONTRIB) : null;
  const severance = cut && salary ? Math.round(cut * salary * SEVERANCE_MONTHS) : 0;
  const oneTime = v.setup + servicesOneTime + severance;
  // без сокращения: экономия — высвобожденное время (часы в месяц × стоимость часа с взносами)
  const freedHours = v.freedHours ?? inputs.freedHours ?? null;
  const hourCost = salary ? (salary * CONTRIB) / HOURS_MONTH : null;
  const freedMonthly = freedHours && hourCost ? Math.round(freedHours * hourCost) : 0;
  if (freedMonthly) assumptions.push(`Высвобождается ≈${freedHours} ч в месяц — оценка, ${rub(Math.round(hourCost))} за час с взносами`);
  const payrollPart = payrollBefore !== null && payrollAfter !== null ? payrollBefore - payrollAfter : null;
  const savingsMonthly = payrollPart !== null || freedMonthly ? (payrollPart || 0) + freedMonthly - servicesMonthly : null;
  const paybackMonths = savingsMonthly > 0 ? Math.round((oneTime / savingsMonthly) * 10) / 10 : null;
  if (cut) assumptions.push(`Выплаты при сокращении — ${SEVERANCE_MONTHS} средних заработка на человека (ст. 178 ТК РФ)`);
  if (v.services.some((s) => !s.source)) assumptions.push('Часть цен без ссылки на источник — проверьте у поставщика');
  return { freedHours, freedMonthly, staffBefore: before, staffAfter: after, cut, salary, payrollBefore, payrollAfter, servicesMonthly, servicesOneTime, setup: v.setup, severance, oneTime, savingsMonthly, savingsYear: savingsMonthly !== null ? savingsMonthly * 12 : null, paybackMonths, assumptions };
}

const rub = (n) => (n === null || n === undefined ? '—' : `${Math.round(n).toLocaleString('ru-RU')} ₽`);

// ---------- типы проектов ----------
const TYPES = {
  automation: 'Автоматизация',
  staff: 'Сокращение штата и автоматизация',
  launch: 'Запуск направления',
  process: 'Порядок в процессах',
  other: 'Проект',
};
const typeOf = (t, e) => (TYPES[t] ? (t === 'automation' && e?.cut > 0 ? 'staff' : t === 'staff' && !(e?.cut > 0) ? 'automation' : t) : e?.cut > 0 ? 'staff' : 'automation');

// ---------- метрики контрольных точек: у каждого типа проекта свои ----------
function defaultMetrics(e, type = typeOf(null, e)) {
  if (type === 'launch')
    return [
      { key: 'leads', name: 'Заявки за неделю', unit: 'шт.', target: 20, better: 'more' },
      { key: 'conversion', name: 'Доля заявок, ставших продажей', unit: '%', target: 10, better: 'more' },
      { key: 'cost', name: 'Расходы на сервисы и рекламу', unit: '₽/мес', target: e.servicesMonthly || 0, better: 'less' },
    ];
  if (type === 'process')
    return [
      { key: 'minutes', name: 'Время на одну операцию', unit: 'мин', target: 5, better: 'less' },
      { key: 'errors', name: 'Ошибки и расхождения', unit: '%', target: 2, better: 'less' },
      { key: 'cost', name: 'Расходы на сервисы', unit: '₽/мес', target: e.servicesMonthly || 0, better: 'less' },
    ];
  return [
    { key: 'aiShare', name: 'Доля задач, которые выполняет ИИ', unit: '%', target: e.staffBefore && e.staffAfter !== null && e.staffBefore > 0 ? Math.min(95, Math.round((e.cut / e.staffBefore) * 100)) || 50 : 50, better: 'more' },
    { key: 'errors', name: 'Ошибки и возвраты', unit: '%', target: 5, better: 'less' },
    { key: 'cost', name: 'Расходы на сервисы', unit: '₽/мес', target: e.servicesMonthly || 0, better: 'less' },
  ];
}

// ---------- календарный план ----------
let seq = 0;
const sid = (prefix) => `${prefix}${(++seq).toString(36)}${Date.now().toString(36).slice(-3)}`;

function buildPlan(v, e, { start }) {
  const items = [];
  const push = (it) => items.push({ id: sid('st'), status: 'todo', ...it });
  const stages = v.stages.length ? v.stages : [{ title: 'Подготовка: что делает каждая должность', days: 5 }, { title: 'Подключение и настройка сервиса', days: 10 }, { title: 'Проверка параллельно с людьми', days: 15, parallel: true }];
  let cpCount = 0;
  stages.forEach((s, i) => {
    push({ kind: 'work', title: s.title, days: s.days, specialist: s.specialist || null });
    const last = i === stages.length - 1;
    // контрольные точки: после подключения (второй этап) и после проверки параллельно с людьми
    if ((i === 1 && stages.length > 2) || s.parallel || (last && cpCount === 0)) {
      cpCount++;
      push({ kind: 'checkpoint', title: `Контрольная точка ${cpCount}: ${s.parallel ? 'замена работает?' : 'промежуточные результаты'}`, days: 1, gate: Boolean(s.parallel) });
    }
  });
  if (e.cut > 0) {
    push({ kind: 'legal', title: 'Предложить сокращаемым сотрудникам другие вакансии (ст. 180 ТК РФ)', days: 1, locked: true });
    push({ kind: 'legal', title: `Уведомить ${e.cut} сотр. о сокращении под подпись и службу занятости (не позднее чем за 2 месяца)`, days: 1, locked: true });
    push({ kind: 'wait', title: 'Срок предупреждения — 2 месяца: обучение оставшихся, передача дел', days: NOTICE_DAYS, locked: true });
    push({ kind: 'legal', title: 'Увольнение по сокращению и выплаты (ст. 178 ТК РФ)', days: 1, locked: true });
  }
  push({ kind: 'checkpoint', title: `Контрольная точка ${++cpCount}: итоги и эффект`, days: 1, final: true });
  return reflow(items, start);
}

// Даты по порядку: каждый этап начинается на следующий рабочий день после предыдущего.
// Выполненные этапы не двигаем; ожидание (wait) — в календарных днях.
function reflow(items, start) {
  let cursor = nextWork(start);
  for (const it of items) {
    if (it.status === 'done' && it.start && it.end) {
      cursor = dayAfter(it.end);
      continue;
    }
    if (it.pinStart && it.pinStart > cursor) cursor = nextWork(it.pinStart);
    it.start = cursor;
    it.end = it.kind === 'wait' ? addDays(cursor, it.days - 1) : addWork(cursor, it.days);
    cursor = dayAfter(it.end);
  }
  return items;
}

// ---------- решения пользователя (кто делает этап) ----------
// options: self / hire / executor. Найденные внутренним подбором кандидаты и исполнители — в detail.
function decisionFor(stage, found) {
  const c = found.candidates || [];
  const ex = found.executors || [];
  return {
    id: sid('dc'),
    stageId: stage.id,
    question: `Кто сделает этап «${stage.title}» — нужен ${stage.specialist.role}`,
    options: [
      { id: 'hire', label: 'Взять специалиста через подбор', detail: c.length ? `Нашлось ${c.length}: ${c.slice(0, 3).map((x) => x.position || 'кандидат').join(', ')}` : 'Подходящих резюме пока нет — опубликуем вакансию или стажировку', effect: '+10 рабочих дней на найм', addDays: 10, candidates: c.slice(0, 3).map((x) => ({ resumeId: x.resumeId, position: x.position, skills: (x.skills || []).slice(0, 4) })) },
      { id: 'executor', label: 'Отдать исполнителю из каталога', detail: ex.length ? `Подходят: ${ex.slice(0, 3).map((x) => x.name).join(', ')}` : 'Проверенных исполнителей под задачу пока нет', effect: 'быстрее, но платно', addDays: 0, executors: ex.slice(0, 3) },
      { id: 'self', label: 'Сделаю сам(а) или силами команды', detail: 'Помощник подскажет шаги', effect: 'срок этапа ×1,5', addDays: 0, mult: 1.5 },
    ],
    chosen: null,
    history: [],
  };
}

function applyDecision(project, d, optionId, note = '') {
  const opt = d.options.find((o) => o.id === optionId);
  if (!opt) throw Object.assign(new Error('Такого варианта нет'), { status: 400 });
  const stage = project.plan.find((s) => s.id === d.stageId);
  if (!stage) throw Object.assign(new Error('Этап не найден'), { status: 400 });
  if (stage.status === 'done') throw Object.assign(new Error('Этап уже выполнен — решение не меняется'), { status: 409 });
  if (d.chosen) d.history.push({ option: d.chosen, at: d.chosenAt, note: d.note || '' });
  d.chosen = opt.id;
  d.chosenAt = new Date().toISOString();
  d.note = str(note, 300);
  // этап найма: добавляем перед этапом или убираем, если решение поменялось
  project.plan = project.plan.filter((s) => s.hireFor !== stage.id);
  stage.baseDays = stage.baseDays || stage.days;
  stage.days = Math.max(1, Math.round(stage.baseDays * (opt.mult || 1)));
  if (opt.addDays) {
    const i = project.plan.indexOf(stage);
    project.plan.splice(i, 0, { id: sid('st'), kind: 'work', status: 'todo', title: `Найм: ${stage.specialist.role}`, days: opt.addDays, hireFor: stage.id });
  }
  reflow(project.plan, project.startedAt);
  return d;
}

// ---------- ход плана ----------
const gateOpen = (plan, i) => !plan.slice(0, i).some((s) => s.kind === 'checkpoint' && s.gate && s.status !== 'done');

function setStatus(project, stageId, status, today) {
  const i = project.plan.findIndex((s) => s.id === stageId);
  const s = project.plan[i];
  if (!s) throw Object.assign(new Error('Этап не найден'), { status: 404 });
  if (s.kind === 'checkpoint' && status === 'done') throw Object.assign(new Error('Контрольную точку закрывает внесённый факт'), { status: 400 });
  if (s.locked && !gateOpen(project.plan, i)) throw Object.assign(new Error('Этап откроется после контрольной точки, которая подтвердит, что замена работает'), { status: 409 });
  if (status === 'doing') {
    s.status = 'doing';
    s.pinStart = today > s.start ? null : s.pinStart;
    if (today > s.start) { s.start = today; s.end = s.kind === 'wait' ? addDays(today, s.days - 1) : addWork(today, s.days); }
  } else if (status === 'done') {
    s.status = 'done';
    s.end = today < s.start ? s.start : today;
  } else if (status === 'todo') {
    s.status = 'todo';
  }
  // следующие этапы выстраиваются от фактической даты
  const rest = project.plan.slice(i + 1);
  let cursor = dayAfter(s.end);
  for (const it of rest) {
    if (it.status === 'done') continue;
    it.start = cursor;
    it.end = it.kind === 'wait' ? addDays(cursor, it.days - 1) : addWork(cursor, it.days);
    cursor = dayAfter(it.end);
  }
  return s;
}

function shift(project, stageId, days) {
  const n = int(days, -60, 120);
  if (!n) throw Object.assign(new Error('Укажите сдвиг в днях'), { status: 400 });
  const s = project.plan.find((x) => x.id === stageId);
  if (!s) throw Object.assign(new Error('Этап не найден'), { status: 404 });
  if (s.status === 'done') throw Object.assign(new Error('Этап уже выполнен'), { status: 409 });
  s.pinStart = nextWork(addDays(s.start, n));
  // назад раньше предыдущего этапа не сдвинуть — reflow это учтёт
  reflow(project.plan, project.startedAt);
  return s;
}

// Факт на контрольной точке → сравнение с планом
function checkpoint(project, stageId, facts, today) {
  const s = project.plan.find((x) => x.id === stageId && x.kind === 'checkpoint');
  if (!s) throw Object.assign(new Error('Контрольная точка не найдена'), { status: 404 });
  const rows = project.metrics.map((m) => {
    const fact = facts[m.key] === '' || facts[m.key] === undefined ? null : Number(String(facts[m.key]).replace(',', '.').replace(/[^\d.-]/g, ''));
    const val = Number.isFinite(fact) ? fact : null;
    let ok = null;
    if (val !== null) ok = m.better === 'more' ? val >= m.target * 0.8 : m.target === 0 ? true : val <= m.target * 1.5;
    return { key: m.key, name: m.name, unit: m.unit, target: m.target, fact: val, ok };
  });
  if (!rows.some((r) => r.fact !== null)) throw Object.assign(new Error('Внесите хотя бы один показатель'), { status: 400 });
  const passed = rows.every((r) => r.ok !== false);
  const rec = { stageId, at: new Date().toISOString(), rows, passed };
  project.checkpoints = [...(project.checkpoints || []).filter((c) => c.stageId !== stageId), rec];
  if (passed || !s.gate) {
    s.status = 'done';
    s.end = today < s.start ? s.start : today;
    // следующие — от даты точки
    const i = project.plan.indexOf(s);
    let cursor = dayAfter(s.end);
    for (const it of project.plan.slice(i + 1)) {
      if (it.status === 'done') continue;
      it.start = cursor;
      it.end = it.kind === 'wait' ? addDays(cursor, it.days - 1) : addWork(cursor, it.days);
      cursor = dayAfter(it.end);
    }
  }
  return rec;
}

// Прогноз: срок, отставание, эффект с учётом последнего факта
function forecast(project, today) {
  const plan = project.plan || [];
  const end = plan.length ? plan[plan.length - 1].end : null;
  const current = plan.find((s) => s.status !== 'done') || null;
  const overdue = current && current.end < today ? daysBetween(current.end, today) : 0;
  const delay = project.plannedEnd && end ? Math.max(0, daysBetween(project.plannedEnd, end)) : 0;
  const e = project.economics || {};
  let savings = e.savingsMonthly ?? null;
  const last = (project.checkpoints || []).slice(-1)[0];
  const note = [];
  if (last && savings !== null) {
    const share = last.rows.find((r) => r.key === 'aiShare');
    const cost = last.rows.find((r) => r.key === 'cost');
    if (share?.fact !== null && share?.target) savings = Math.round((e.payrollBefore - e.payrollAfter) * Math.min(1, share.fact / share.target) - (cost?.fact ?? e.servicesMonthly));
    else if (cost?.fact !== null && cost) savings = Math.round(savings - (cost.fact - e.servicesMonthly));
    if (savings !== e.savingsMonthly) note.push('пересчитано по факту последней контрольной точки');
  }
  return { end, current: current ? { id: current.id, title: current.title, start: current.start, end: current.end, kind: current.kind } : null, overdue, delay, savingsMonthly: savings, note };
}

module.exports = { TYPES, typeOf, KINDS, KIND_LABEL, CONTRIB, HOURS_MONTH, SEVERANCE_MONTHS, normalizeVariant, economics, defaultMetrics, buildPlan, reflow, decisionFor, applyDecision, setStatus, shift, checkpoint, forecast, gateOpen, rub, nextWork, addWork, addDays, daysBetween };
