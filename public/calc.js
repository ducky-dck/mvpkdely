'use strict';
// Калькулятор потерь (#/calc): открыт без входа, считает без ИИ — «первая ценность» до регистрации.
// Формулы — как в lib/plans.js: зарплата × 1,302 (взносы) / 164 ч в месяц, 4,33 недели в месяце.
// Все имена верхнего уровня с префиксом calc/CALC_: классические скрипты делят одну глобальную область.

const CALC_CONTRIB = 1.302; // зарплата + страховые взносы (как CONTRIB в lib/plans.js)
const CALC_HOURS_MONTH = 164; // среднемесячная норма рабочих часов
const CALC_WEEKS_MONTH = 4.33;
const CALC_DEFAULT_SALARY = 55000; // допущение: средняя зарплата линейного сотрудника малого бизнеса, ₽ на руки до НДФЛ
const CALC_PAYBACK_MONTHS = 3;

const CALC_INDUSTRIES = [
  ['horeca', 'HoReCa'],
  ['retail', 'Ритейл'],
  ['services', 'Услуги'],
  ['production', 'Производство'],
  ['logistics', 'Логистика'],
  ['other', 'Другое'],
];

// share — типовая доля рутины, которую снимает автоматизация (оценка платформы, допущение);
// one/many — как работа звучит в тексте задачи для помощника; kpi — второй показатель пилота.
const CALC_WORKS = [
  { id: 'invoices', label: 'Сверка накладных', share: [0.6, 0.85], one: 'сверяет накладные', many: 'сверяют накладные', kpi: 'Расхождения в накладных найдены до оплаты поставщику' },
  { id: 'messages', label: 'Ответы клиентам в мессенджерах', share: [0.4, 0.7], one: 'отвечает клиентам в мессенджерах', many: 'отвечают клиентам в мессенджерах', kpi: 'Время первого ответа клиенту' },
  { id: 'orders', label: 'Приём заказов и броней', share: [0.5, 0.8], one: 'принимает заказы и брони', many: 'принимают заказы и брони', kpi: 'Доля заказов и броней без ручного ввода' },
  { id: 'reviews', label: 'Ответы на отзывы', share: [0.6, 0.85], one: 'отвечает на отзывы', many: 'отвечают на отзывы', kpi: 'Доля отзывов с ответом за сутки' },
  { id: 'reports', label: 'Отчёты и сводки', share: [0.5, 0.8], one: 'собирает отчёты и сводки', many: 'собирают отчёты и сводки', kpi: 'Время до готового отчёта' },
  { id: 'entry', label: 'Ввод данных в 1С / учёт', share: [0.5, 0.8], one: 'вводит данные в 1С и учёт', many: 'вводят данные в 1С и учёт', kpi: 'Ошибки ввода в учётной системе' },
  { id: 'other', label: 'Другое', share: [0.3, 0.6], one: 'делает рутинную работу вручную', many: 'делают рутинную работу вручную', kpi: 'Время на одну операцию' },
];

// '12 500', '10,5', 7 → число ≥ 0; пусто, мусор, минус → null
function calcNum(v) {
  if (v === null || v === undefined) return null;
  const n = parseFloat(String(v).replace(/[\s ]/g, '').replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

const calcR100 = (n) => Math.round(n / 100) * 100;
const calcR1000Down = (n) => Math.floor(n / 1000) * 1000;
const calcHalf = (n) => Math.round(n * 2) / 2;

function calcPlural(n, one, few, many) {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b > 1 && b < 5) return few;
  if (b === 1) return one;
  return many;
}

const calcFmtNum = (n) => Number(n).toLocaleString('ru-RU');
const calcRub = (n) => `${Math.round(n).toLocaleString('ru-RU')} ₽`;

// Чистый расчёт. input: { industry, work, people, hours, salary, errors } — строки из полей или числа.
function calcLoss(input) {
  const inp = input || {};
  const work = CALC_WORKS.find((w) => w.id === inp.work) || CALC_WORKS[CALC_WORKS.length - 1];
  const industry = CALC_INDUSTRIES.find(([id]) => id === inp.industry) || null;
  const people = calcNum(inp.people) || 0;
  const hours = calcNum(inp.hours) || 0;
  const salaryIn = calcNum(inp.salary);
  const salaryAssumed = !salaryIn; // пусто или 0 — берём допущение
  const salary = salaryAssumed ? CALC_DEFAULT_SALARY : salaryIn;
  const errors = calcNum(inp.errors) || 0;

  const hoursWeek = people * hours;
  const hoursMonth = hoursWeek * CALC_WEEKS_MONTH;
  const hourCost = (salary * CALC_CONTRIB) / CALC_HOURS_MONTH;
  const laborMonth = Math.round(hoursMonth * hourCost);
  const lossMonth = laborMonth + Math.round(errors);
  const [shareMin, shareMax] = work.share;
  const saveMin = calcR100(lossMonth * shareMin);
  const saveMax = calcR100(lossMonth * shareMax);

  const kpis = [];
  if (hoursWeek > 0) kpis.push({ name: 'Часы ручной работы в неделю', now: `${calcFmtNum(calcHalf(hoursWeek))} ч`, target: `≤ ${calcFmtNum(calcHalf(hoursWeek * (1 - shareMin)))} ч` });
  if (errors > 0) kpis.push({ name: 'Потери от ошибок в месяц', now: calcRub(errors), target: `≤ ${calcRub(calcR100(errors * (1 - shareMin)))}` });
  kpis.push({ name: work.kpi, now: 'замерим в 1-ю неделю', target: 'зафиксируем в KPI пилота' });

  return {
    ready: lossMonth > 0,
    work: work.id,
    industry: industry ? industry[0] : null,
    people,
    hours,
    salary,
    salaryAssumed,
    errors,
    hoursWeek,
    hoursMonth: Math.round(hoursMonth),
    hourCost: Math.round(hourCost),
    laborMonth,
    lossMonth,
    lossYear: lossMonth * 12,
    shareMin,
    shareMax,
    saveMin,
    saveMax,
    saveYearMin: saveMin * 12,
    saveYearMax: saveMax * 12,
    pilotMax: calcR1000Down(saveMin * CALC_PAYBACK_MONTHS),
    kpis,
    ask: calcAskText(work, industry, people, hours, salary, salaryAssumed, errors, lossMonth),
  };
}

// Текст задачи для помощника: «2 сотрудника по 10 ч в неделю сверяют накладные, HoReCa, зарплата 45 000 ₽»
function calcAskText(work, industry, people, hours, salary, salaryAssumed, errors, lossMonth) {
  const parts = [];
  if (people > 0 && hours > 0) {
    parts.push(`${calcFmtNum(people)} ${calcPlural(people, 'сотрудник', 'сотрудника', 'сотрудников')} по ${calcFmtNum(hours)} ч в неделю ${people === 1 ? work.one : work.many}`);
  } else {
    parts.push(`Хочу автоматизировать: ${work.label.toLowerCase()}`);
  }
  if (industry) parts.push(industry[1]);
  parts.push(`зарплата ${salaryAssumed ? '≈ ' : ''}${calcRub(salary)}`);
  if (errors > 0) parts.push(`потери от ошибок ≈ ${calcRub(errors)} в месяц`);
  let text = parts.join(', ');
  if (lossMonth > 0) text += `. По калькулятору ручная работа обходится в ≈ ${calcRub(calcR100(lossMonth))} в месяц`;
  return `${text}. Предложи варианты решения.`;
}

// ---------- страница ----------
function calcSaved() {
  try {
    return JSON.parse(sessionStorage.getItem('kdCalc') || 'null') || {};
  } catch (e) {
    return {};
  }
}

function calcChips(name, items, current) {
  return items
    .map(([id, label]) => `<label class="calc-chip"><input type="radio" name="${name}" value="${id}"${id === current ? ' checked' : ''}><span>${esc(label)}</span></label>`)
    .join('');
}

async function viewCalc() {
  document.title = 'Калькулятор потерь — К делу';
  const s = Object.assign({ industry: 'horeca', work: 'invoices', people: '2', hours: '10', salary: calcFmtNum(CALC_DEFAULT_SALARY), errors: '' }, calcSaved());
  render(`<div class="calc-page">
    <header class="calc-head">
      <p class="eyebrow">Калькулятор потерь · без регистрации</p>
      <h1>Сколько стоит ручная рутина</h1>
      <p class="muted">Посчитаем по вашим цифрам за минуту, без ИИ. Результат меняется сразу при вводе.</p>
    </header>
    <div class="calc-layout">
      <form class="card calc-form" id="calcForm" autocomplete="off" novalidate>
        <fieldset class="calc-set">
          <legend>Отрасль</legend>
          <div class="calc-chips">${calcChips('industry', CALC_INDUSTRIES, s.industry)}</div>
        </fieldset>
        <fieldset class="calc-set">
          <legend>Какую работу делают вручную</legend>
          <div class="calc-chips">${calcChips('work', CALC_WORKS.map((w) => [w.id, w.label]), s.work)}</div>
        </fieldset>
        <div class="calc-fields">
          <div class="field"><label for="calcPeople">Сколько сотрудников заняты</label>
            <input id="calcPeople" name="people" inputmode="decimal" value="${esc(s.people)}" placeholder="2"></div>
          <div class="field"><label for="calcHours">Часов в неделю у каждого</label>
            <input id="calcHours" name="hours" inputmode="decimal" value="${esc(s.hours)}" placeholder="10"></div>
          <div class="field"><label for="calcSalary">Средняя зарплата, ₽ в месяц</label>
            <input id="calcSalary" name="salary" inputmode="numeric" value="${esc(s.salary)}" placeholder="${calcFmtNum(CALC_DEFAULT_SALARY)}">
            <p class="calc-hint" id="calcSalaryHint"></p></div>
          <div class="field"><label for="calcErrors">Потери от ошибок, ₽ в месяц <span class="calc-opt">необязательно</span></label>
            <input id="calcErrors" name="errors" inputmode="numeric" value="${esc(s.errors)}" placeholder="например, 20 000">
            <p class="calc-hint">Штрафы, списания, переплаты поставщикам, потерянные заказы.</p></div>
        </div>
      </form>
      <section class="card calc-result" id="calcResult" aria-live="polite" aria-label="Результат расчёта"></section>
    </div>
  </div>`);

  const form = document.getElementById('calcForm');
  const read = () => {
    const fd = new FormData(form);
    return { industry: fd.get('industry'), work: fd.get('work'), people: fd.get('people'), hours: fd.get('hours'), salary: fd.get('salary'), errors: fd.get('errors') };
  };
  const update = () => {
    const v = read();
    try {
      sessionStorage.setItem('kdCalc', JSON.stringify(v));
    } catch (e) {}
    calcDraw(calcLoss(v));
  };
  form.addEventListener('input', update);
  form.addEventListener('change', update);
  form.addEventListener('submit', (e) => e.preventDefault());
  // деньги — с пробелами по разрядам, когда поле теряет фокус
  ['calcSalary', 'calcErrors'].forEach((id) => {
    const el = document.getElementById(id);
    el.addEventListener('blur', () => {
      const n = calcNum(el.value);
      if (n !== null && el.value.trim()) el.value = calcFmtNum(Math.round(n));
    });
  });
  update();
}

function calcDraw(r) {
  const box = document.getElementById('calcResult');
  if (!box) return;
  document.getElementById('calcSalaryHint').innerHTML = r.salaryAssumed
    ? `<span class="calc-tag">допущение</span> Не указана — считаем ${calcRub(r.salary)}. Взносы +30,2 % учтены.`
    : r.salary === CALC_DEFAULT_SALARY
      ? '<span class="calc-tag">допущение</span> Типовая зарплата линейного сотрудника — поставьте свою. Взносы +30,2 % учтены.'
      : 'Взносы +30,2 % к зарплате учтены.';
  if (!r.ready) {
    box.innerHTML = `<p class="eyebrow">Результат</p>
      <p class="calc-empty">Укажите, сколько сотрудников заняты и сколько часов в неделю, — посчитаем стоимость ручной работы.</p>`;
    return;
  }
  const pct = (x) => `${Math.round(x * 100)}%`;
  box.innerHTML = `<p class="eyebrow">Ручная работа обходится вам</p>
    <div class="calc-big"><b>${calcRub(r.lossMonth)}</b><span>в месяц</span></div>
    <p class="calc-year">${calcRub(r.lossYear)} в год${r.errors ? ` · из них ошибки ${calcRub(r.errors * 12)}` : ''}</p>
    <p class="calc-basis muted">${calcFmtNum(r.hoursMonth)} ч в месяц × ${calcRub(r.hourCost)} за час с учётом взносов${r.errors ? ` + ${calcRub(r.errors)} потерь от ошибок` : ''}</p>

    <div class="calc-save">
      <span>Можно сэкономить</span>
      <b>${calcRub(r.saveMin)} – ${calcRub(r.saveMax)} в месяц</b>
      <span class="muted">${calcRub(r.saveYearMin)} – ${calcRub(r.saveYearMax)} в год</span>
      <p class="calc-hint"><span class="calc-tag">допущение</span> Оценка платформы: автоматизация обычно снимает ${pct(r.shareMin)}–${pct(r.shareMax)} такой работы. Точную цифру покажет пилот.</p>
    </div>

    ${r.pilotMax > 0 ? `<p class="calc-payback">Пилот стоимостью до <b>${calcRub(r.pilotMax)}</b> окупится за ${CALC_PAYBACK_MONTHS} месяца даже при минимальной экономии.</p>` : ''}

    <p class="calc-sub">Что измерим в пилоте</p>
    <div class="calc-kpi" role="table" aria-label="KPI пилота">
      <div class="k head" role="row"><span role="columnheader">KPI</span><span role="columnheader">сейчас</span><span role="columnheader">цель</span></div>
      ${r.kpis.map((k) => `<div class="k" role="row"><span role="cell">${esc(k.name)}</span><span role="cell">${esc(k.now)}</span><span role="cell" class="ok">${esc(k.target)}</span></div>`).join('')}
    </div>

    <p class="calc-risk">Оплата — за результат: деньги лежат в эскроу, а работу принимают по KPI из описания проекта. До приёмки исполнитель денег не получает.</p>

    <a class="btn lg calc-go" href="#/assistant/new" id="calcGo">Получить варианты решения</a>
    <p class="calc-hint">Помощник предложит три варианта с ценой и планом. ${typeof state !== 'undefined' && state.user ? '' : 'Попросим зарегистрироваться — расчёт сохранится.'}</p>`;
  document.getElementById('calcGo').onclick = () => {
    try {
      sessionStorage.setItem('kdAsk', r.ask);
    } catch (e) {}
  };
}

if (typeof routes !== 'undefined') {
  routes.unshift([/^\/calc$/, viewCalc]);
  PUBLIC_SECTIONS.add('calc');
}

if (typeof module !== 'undefined') module.exports = { calcLoss, calcNum };
