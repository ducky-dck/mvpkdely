'use strict';
// Проекты бизнеса: список и страница проекта.
// Страница проекта по порядку важности: что это за проект → ожидаемый результат и прогноз → что сделать сейчас
// (текущий шаг и решения) → маршрут (календарный план по месяцам) → справка (сервисы, риски, другие варианты).
// Чат проекта — плавающая панель в правом нижнем углу.
// Использует общие утилиты app.js (esc, api, toast, render, state) и asEntryHtml/composerHtml из assistant.js.
// Стили — public/projects.css.

const PJ = { id: null, data: null, busy: false, cp: null, chatOpen: false, anim: '', seen: 0, seenPending: null, newCp: null, drawn: null };
const pjRub = (n) => (n === null || n === undefined ? '—' : `${Math.round(n).toLocaleString('ru-RU')} ₽`);
const pjDate = (d, opts = { day: 'numeric', month: 'short' }) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('ru-RU', opts) : '—');
const pjLong = (d) => pjDate(d, { day: 'numeric', month: 'long' });
const pjFull = (d) => pjDate(d, { day: 'numeric', month: 'long', year: 'numeric' }).replace(/\s*г\.?$/, '');
const pjMonth = (d) => {
  const m = new Date(`${d}T12:00:00`).toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' }).replace(/\s*г\.?$/, '');
  return m.charAt(0).toUpperCase() + m.slice(1);
};
const pjDays = (a, b) => Math.round((new Date(`${b}T12:00:00Z`) - new Date(`${a}T12:00:00Z`)) / 86_400_000);
const pjNum = (v) => String(v).replace('.', ',');
const pjMetric = (v, unit = '') => (v === null || v === undefined || v === '' ? '—' : /₽/.test(unit) ? `${Math.round(v).toLocaleString('ru-RU')} ${unit}` : `${pjNum(v)}${unit ? ` ${unit}` : ''}`);
// период этапа: «12–19 дек.» или «28 дек. — 9 янв.»
function pjRange(a, b) {
  if (!a) return '—';
  if (!b || a === b) return pjDate(a);
  if (a.slice(0, 7) === b.slice(0, 7)) return `${Number(a.slice(8, 10))}–${pjDate(b)}`;
  return `${pjDate(a)} — ${pjDate(b)}`;
}
const KIND = { legal: 'ТК РФ', wait: 'Ожидание' };
const PJ_TYPE = { automation: 'Автоматизация', staff: 'Сокращение штата и автоматизация', launch: 'Запуск направления', process: 'Порядок в процессах' };
const pjType = (p) => p.typeLabel || PJ_TYPE[p.type] || '';
const PJ_SVG = {
  check: '<svg viewBox="0 0 16 16" width="10" height="10" aria-hidden="true"><path d="M3.5 8.5 6.5 11.5 12.5 4.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  lock: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
};

// ---------- список ----------
function pjListRow(p) {
  const f = p.forecast || {};
  const total = Math.max(1, p.total || 0);
  const pct = Math.round(((p.done || 0) / total) * 100);
  const e = p.economics || {};
  const money = f.savingsMonthly ?? e.savingsMonthly ?? null;
  const type = pjType(p);
  const flags = [
    f.overdue ? `<span class="pjp-flag is-late">Просрочено на ${f.overdue} дн.</span>` : '',
    p.openDecisions ? `<span class="pjp-flag is-dec">${p.openDecisions > 1 ? `Нужны решения: ${p.openDecisions}` : 'Нужно ваше решение'}</span>` : '',
  ].join('');
  return `<li><a class="pjl-row" href="#/project/${esc(p.id)}">
    <div class="pjl-main">
      ${type ? `<span class="pjl-type">${esc(type)}</span>` : ''}
      <h3>${esc(p.title)}</h3>
      ${p.variant ? `<p class="pjl-var">${esc(p.variant)}</p>` : ''}
    </div>
    <div class="pjl-now">
      ${f.current ? `<span class="pjl-cur"><b>${esc(f.current.title)}</b><small>до ${pjDate(f.current.end)}</small></span>` : '<span class="pjl-cur is-done"><b>Все этапы выполнены</b></span>'}
      ${flags ? `<span class="pjl-flags">${flags}</span>` : ''}
    </div>
    <div class="pjl-prog" aria-label="Выполнено ${p.done || 0} из ${p.total || 0} этапов">
      <span class="pjl-bar"><i style="width:${pct}%"></i></span><small>${p.done || 0} из ${p.total || 0}</small>
    </div>
    <div class="pjl-money">
      ${money !== null ? `<b>${pjRub(money)}</b><small>в месяц, к ${pjDate(f.end)}</small>` : e.freedHours ? `<b>≈${e.freedHours} ч</b><small>в месяц освободится</small>` : `<b class="muted">—</b><small>к ${pjDate(f.end)}</small>`}
    </div>
  </a></li>`;
}

async function viewSolutions() {
  if (state.user?.role === 'executor' && typeof viewInvitations === 'function') return viewInvitations(); // у исполнителя «Мои проекты» — отклики и приглашения
  const { projects } = await api('/solutions');
  if (typeof shellLoadProjects === 'function') shellLoadProjects(true);
  render(`<div class="tl-page pjl-page">
    <section class="pjl-new">
      <p>Опишите задачу одной фразой — помощник задаст пару вопросов, найдёт цены, предложит варианты и составит календарный план.</p>
      <button type="button" class="btn" data-open-assistant>Описать задачу помощнику</button>
    </section>
    ${
      projects.length
        ? `<ul class="pjl" role="list">${projects.map(pjListRow).join('')}</ul>`
        : '<p class="pjl-empty">Проектов пока нет. Когда вы выберете вариант решения в чате с помощником, проект с планом появится здесь.</p>'
    }
  </div>`);
}

// ---------- страница проекта ----------
async function viewSolution(id) {
  if (PJ.id !== id) PJ.chatOpen = false;
  PJ.id = id;
  PJ.cp = null;
  PJ.drawn = null; // новая страница — начинаем сверху
  PJ.data = await api(`/solutions/${id}`);
  drawSolution();
}

// (а) что это за проект
function headHtml(p) {
  const type = pjType(p);
  const v = p.variant || {};
  return `<header class="pjp-head">
    ${type ? `<p class="pjp-type">${esc(type)}</p>` : ''}
    <h2 class="pjp-title">${esc(p.title)}</h2>
    ${v.title || v.approach ? `<p class="pjp-lead">${v.title ? `<b>${esc(v.title)}.</b> ` : ''}${esc(v.approach || '')}</p>` : ''}
    ${p.request && p.request !== p.title ? `<p class="pjp-req">Задача: «${esc(p.request)}»</p>` : ''}
  </header>`;
}

// (б) ожидаемый результат и прогноз
function resultHtml(p) {
  const e = p.economics || {};
  const f = p.forecast || {};
  const facts = [
    e.cut > 0 && e.staffBefore ? ['Штат', `${e.staffBefore} → ${e.staffAfter ?? e.staffBefore}`] : null,
    e.freedHours ? ['Освободится', `≈${e.freedHours} ч в месяц`] : null,
    ['Вложения', e.oneTime ? pjRub(e.oneTime) : 'нет'],
    e.oneTime && e.paybackMonths !== null && e.paybackMonths !== undefined ? ['Окупится', `за ${pjNum(e.paybackMonths)} мес`] : null,
    e.savingsYear ? ['За год', pjRub(e.savingsYear)] : null,
    ['Результат к', pjFull(p.plannedEnd)],
  ].filter(Boolean);
  const big = (n) =>
    n !== null && n !== undefined ? `<p class="pjp-big">${pjRub(n)}<small> в месяц</small></p>` : e.freedHours ? `<p class="pjp-big">≈${e.freedHours} ч<small> в месяц</small></p>` : '<p class="pjp-big is-empty">Экономию посчитаем, когда уточните зарплаты</p>';
  const lessMoney = f.savingsMonthly !== null && f.savingsMonthly !== undefined && e.savingsMonthly !== null && e.savingsMonthly !== undefined && f.savingsMonthly < e.savingsMonthly;
  const warn = f.overdue || f.delay || lessMoney;
  const status = f.overdue ? `Этап просрочен на ${f.overdue} дн.` : f.delay ? `Сдвиг на ${f.delay} дн.` : lessMoney ? 'Ниже плана' : 'По плану';
  const lines = [
    f.end ? `Завершение ${pjFull(f.end)}${f.delay ? `, на ${f.delay} дн. позже плана` : ''}.` : '',
    !warn ? 'Срок и экономия совпадают с расчётом.' : '',
    lessMoney ? `Экономия меньше расчётной на ${pjRub(e.savingsMonthly - f.savingsMonthly)} в месяц.` : '',
    ...(f.note || []).map((x) => `${x.charAt(0).toUpperCase()}${x.slice(1)}.`),
  ].filter(Boolean);
  return `<section class="pjp-outcome" aria-label="Результат проекта">
    <div class="pjp-oc">
      <h3>Ожидаемый результат</h3>
      ${big(e.savingsMonthly)}
      <dl class="pjp-facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
    </div>
    <div class="pjp-oc pjp-fc ${warn ? 'is-warn' : 'is-ok'}">
      <h3>Прогноз сейчас <span class="pjp-flag ${warn ? 'is-dec' : 'is-ok'}">${status}</span></h3>
      ${big(f.savingsMonthly ?? null)}
      ${lines.length ? `<p class="pjp-fc-note">${lines.map(esc).join(' ')}</p>` : ''}
    </div>
  </section>`;
}

function stageButtons(s, quiet = false) {
  if (s.status === 'done') return '';
  const b = quiet ? 'pjp-qbtn' : 'btn small';
  const b2 = quiet ? 'pjp-qbtn' : 'btn small secondary';
  if (s.kind === 'checkpoint') return PJ.cp === s.id ? '' : `<button type="button" class="${b}" data-cp="${esc(s.id)}">${(PJ.data?.project?.checkpoints || []).some((c) => c.stageId === s.id) ? 'Внести новый замер' : 'Внести факт'}</button>`;
  return `${s.status === 'todo' ? `<button type="button" class="${b2}" data-st="${esc(s.id)}" data-a="doing">Начать</button>` : ''}<button type="button" class="${b}" data-st="${esc(s.id)}" data-a="done">Готово</button>`;
}
const shiftButton = (s, quiet = false) => (s.kind !== 'checkpoint' && s.status !== 'done' ? `<button type="button" class="${quiet ? 'pjp-qbtn' : 'pjp-qbtn is-muted'}" data-shift="${esc(s.id)}">Сдвинуть срок</button>` : '');

// контрольная точка, которая держит закрытые этапы
const pjGateFor = (p, i) => p.plan.slice(0, i).filter((s) => s.kind === 'checkpoint' && s.gate && s.status !== 'done').pop() || null;

// (в) что сделать сейчас
function nowHtml(p) {
  const i = p.plan.findIndex((s) => s.status !== 'done');
  const cur = p.plan[i];
  if (!cur)
    return `<section class="pjp-now is-done" aria-label="Текущий шаг"><p class="pjp-now-k">Все этапы выполнены</p><h3>Проект завершён</h3><p class="pjp-now-when">Подведите итоги в чате проекта: помощник сравнит результат с расчётом.</p></section>`;
  const late = cur.end < p.today;
  const when = late
    ? `<b class="pjp-late-t">Просрочено на ${pjDays(cur.end, p.today)} дн.</b> Срок был ${pjLong(cur.end)}.`
    : cur.start > p.today
      ? cur.start === cur.end
        ? `Запланировано на ${pjLong(cur.start)}.`
        : `Начнётся ${pjLong(cur.start)}, срок ${pjLong(cur.end)}.`
      : `Срок ${pjLong(cur.end)}${pjDays(p.today, cur.end) > 0 ? `, осталось ${pjDays(p.today, cur.end)} дн.` : ', это сегодня'}.`;
  const dec = cur.decisionId ? p.decisions.find((d) => d.id === cur.decisionId) : null;
  const cp = cur.kind === 'checkpoint' ? p.checkpoints.find((c) => c.stageId === cur.id) : null;
  const gate = !cur.open ? pjGateFor(p, i) : null;
  const tag = cur.kind === 'checkpoint' ? 'Контрольная точка' : KIND[cur.kind] || (cur.hireFor ? 'Найм' : '');
  return `<section class="pjp-now${late ? ' is-late' : ''}" aria-labelledby="pjpNowT">
    <p class="pjp-now-k">${cur.status === 'doing' ? 'Сейчас идёт' : 'Следующий шаг'}${tag ? ` <span class="pjp-tag">${tag}</span>` : ''}</p>
    <h3 id="pjpNowT" tabindex="-1">${esc(cur.title)}</h3>
    <p class="pjp-now-when">${when}</p>
    ${cur.kind === 'checkpoint' && PJ.cp !== cur.id && !cp ? `<p class="pjp-now-hint">Внесите фактические показатели — сайт сравнит их с планом и подскажет, что поправить.</p>` : ''}
    ${cur.specialist ? `<p class="pjp-now-hint">Нужен специалист: ${esc(cur.specialist.role)}.${dec && !dec.chosen ? ' <b class="pjp-dec-t">Выберите ниже, кто сделает этап.</b>' : ''}</p>` : ''}
    ${!cur.open ? `<p class="pjp-now-hint pjp-lock-t">${PJ_SVG.lock}<span>Откроется после ${gate ? `«${esc(gate.title)}»` : 'контрольной точки'} — она подтвердит, что замена работает.</span></p>` : ''}
    ${cp ? cpResultHtml(cp) : ''}
    ${PJ.cp === cur.id ? cpFormHtml(p, cur) : ''}
    ${
      cur.open && PJ.cp !== cur.id
        ? `<div class="pjp-now-act">${stageButtons(cur)}${shiftButton(cur)}<button type="button" class="pjp-qbtn is-muted" data-pjask>Спросить помощника</button></div>`
        : ''
    }
  </section>`;
}

function decOptionsHtml(d) {
  return `<div class="pjp-opts" role="group" aria-label="${esc(d.question)}">${d.options
    .map(
      (o) => `<button type="button" class="pj-opt pjp-opt${d.chosen === o.id ? ' on' : ''}" data-dec="${esc(d.id)}" data-opt="${esc(o.id)}" aria-pressed="${d.chosen === o.id}">
      <span class="pjp-radio" aria-hidden="true"></span>
      <span class="pjp-opt-text"><b>${esc(o.label)}</b>${o.detail ? `<small>${esc(o.detail)}</small>` : ''}</span>
      ${o.effect ? `<span class="pjp-opt-eff">${esc(o.effect)}</span>` : ''}
    </button>`,
    )
    .join('')}</div>`;
}

// решения, которые ждут выбора, — один блок сразу под текущим шагом
function decisionsHtml(p) {
  const open = (p.decisions || []).filter((d) => !d.chosen);
  if (!open.length) return '';
  return `<section class="pjp-decide" aria-labelledby="pjpDecT">
    <h3 id="pjpDecT">${open.length > 1 ? 'Нужны ваши решения' : 'Нужно ваше решение'}</h3>
    <p class="pjp-hint">Помощник уже проверил подбор на платформе. Выбор записывается в проект, его можно поменять — план перестроится.</p>
    ${open.map((d) => `<div class="pjp-dec"><p class="pjp-q">${esc(d.question)}</p>${decOptionsHtml(d)}</div>`).join('')}
  </section>`;
}

// выбранное решение — в строке этапа, свёрнуто
function decisionDoneHtml(p, s, d) {
  const label = d.options.find((o) => o.id === d.chosen)?.label || '';
  const link = d.chosen === 'hire' ? '<a class="pjp-a" href="#/hire">Открыть подбор специалистов</a>' : d.chosen === 'executor' ? '<a class="pjp-a" href="#/executors">Каталог исполнителей</a>' : '';
  if (s.status === 'done') return `<p class="pjp-st-note">Делал: ${esc(label)}</p>`;
  const hist = d.history?.length ? ` Раньше: ${d.history.map((h) => esc(d.options.find((o) => o.id === h.option)?.label || h.option)).join(', ')}.` : '';
  return `<details class="pjp-dec-done">
      <summary><span>Кто делает: <b>${esc(label)}</b></span><span class="pjp-a">Изменить</span></summary>
      ${decOptionsHtml(d)}
      <p class="pjp-st-note">Выбрано ${d.chosenAt ? pjLong(d.chosenAt.slice(0, 10)) : ''}${d.note ? ` — ${esc(d.note)}` : ''}.${hist}</p>
    </details>${link ? `<p class="pjp-st-note">${link}</p>` : ''}`;
}

function cpFormHtml(p, s) {
  const prev = p.checkpoints.find((c) => c.stageId === s.id);
  const metrics = p.metrics || [];
  return `<form class="pj-cp pjp-cpform" data-cpform="${esc(s.id)}">
    <p class="pjp-cpform-t">Факт на ${pjLong(p.today)}</p>
    <div class="pjp-cpfields">${metrics
      .map(
        (m) => `<label class="pjp-cpf"><span class="pjp-cpf-name">${esc(m.name)}</span>
        <span class="pjp-cpf-in"><input name="${esc(m.key)}" inputmode="decimal" autocomplete="off" value="${prev ? esc(prev.rows.find((r) => r.key === m.key)?.fact ?? '') : ''}"><span>${esc(m.unit || '')}</span></span>
        <small>Цель: ${m.better === 'more' ? 'не меньше' : 'не больше'} ${esc(pjMetric(m.target, m.unit))}</small></label>`,
      )
      .join('')}</div>
    <div class="pjp-now-act"><button class="btn small" type="submit">Сравнить с планом</button><button class="btn small secondary" type="button" data-cpclose>Отмена</button></div>
  </form>`;
}

function cpResultHtml(c, compact = false) {
  const rows = c.rows.filter((r) => r.fact !== null);
  const head = `${c.passed ? 'Идём по плану' : 'Отстаём от плана'}<small>замер ${c.at ? pjLong(c.at.slice(0, 10)) : ''}</small>`;
  const body = `<ul class="pjp-cprows">${rows
    .map(
      (r) => `<li class="${r.ok === false ? 'bad' : 'good'}"><span>${esc(r.name)}</span><b>${esc(pjMetric(r.fact, r.unit))}</b><small>цель ${esc(pjMetric(r.target, r.unit))}</small></li>`,
    )
    .join('')}</ul>
    ${c.analysis?.summary ? `<p>${esc(c.analysis.summary)}</p>` : ''}
    ${c.analysis?.recommendations?.length ? `<ul class="pjp-recs">${c.analysis.recommendations.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`;
  const cls = `pj-cpres pjp-cpres ${c.passed ? 'ok' : 'warn'}${PJ.newCp === c.stageId ? ' is-new' : ''}`;
  // пройденная точка в маршруте — одной строкой, показатели по нажатию
  if (compact) return `<details class="${cls} is-compact"><summary class="pjp-cpres-t">${head}<span class="pjp-a">Показатели</span></summary>${body}</details>`;
  return `<div class="${cls}"><p class="pjp-cpres-t">${head}</p>${body}</div>`;
}

// (г) маршрут: вертикальная линия по месяцам, отметка «сегодня», контрольные точки ромбом
function planHtml(p) {
  const plan = p.plan || [];
  const curIdx = plan.findIndex((s) => s.status !== 'done');
  const done = plan.filter((s) => s.status === 'done').length;
  const todayLi = `<li class="pjp-today"><span>Сегодня, ${pjLong(p.today)}</span></li>`;
  let month = '';
  let todayPut = false;
  let lockNote = false;
  const out = [];
  plan.forEach((s, i) => {
    const m = pjMonth(s.start);
    const past = i > 0 && plan[i - 1].status === 'done';
    if (!todayPut && s.start > p.today && s.status !== 'done') {
      // «сегодня» — перед первым этапом, который ещё не начался по календарю
      if (m !== month && pjMonth(p.today) !== m) out.push(todayLi), (todayPut = true);
    }
    if (m !== month) out.push(`<li class="pjp-mo${past ? ' is-past' : ''}"><h4>${esc(m)}</h4></li>`);
    month = m;
    if (!todayPut && s.start > p.today && s.status !== 'done') out.push(todayLi), (todayPut = true);
    if (!s.open && !lockNote) {
      lockNote = true;
      const gate = pjGateFor(p, i);
      const legal = plan.slice(i).some((x) => x.kind === 'legal');
      out.push(`<li class="pjp-locknote">${PJ_SVG.lock}<p>${legal ? 'Шаги по сокращению по ТК РФ' : 'Следующие шаги'} откроются после ${gate ? `«${esc(gate.title)}»` : 'контрольной точки'}. Сначала убедимся, что замена работает, — только потом уведомляем сотрудников.</p></li>`);
    }
    const cp = s.kind === 'checkpoint' ? p.checkpoints.find((c) => c.stageId === s.id) : null;
    const dec = s.decisionId ? p.decisions.find((d) => d.id === s.decisionId) : null;
    const isCur = i === curIdx;
    const late = s.status !== 'done' && s.end < p.today;
    const tag = KIND[s.kind] || (s.hireFor ? 'Найм' : '');
    const st = s.status === 'done' ? 'выполнено' : s.status === 'doing' ? 'идёт' : !s.open ? 'закрыто до контрольной точки' : 'впереди';
    const cls = ['pjp-st', `is-${s.status}`, s.kind === 'checkpoint' ? 'is-cp' : '', cp && !cp.passed && s.status !== 'done' ? 'is-behind' : '', s.open ? '' : 'is-locked', late ? 'is-late' : '', isCur ? 'is-current' : ''].filter(Boolean).join(' ');
    const act = s.open && s.status !== 'done' && !isCur ? `${stageButtons(s, true)}${shiftButton(s, true)}` : '';
    out.push(`<li class="${cls}">
      <span class="pjp-node" aria-hidden="true">${s.status === 'done' ? PJ_SVG.check : ''}</span>
      <div class="pjp-st-body">
        <p class="pjp-st-title">${esc(s.title)}<span class="pjp-sr">, ${st}</span></p>
        <p class="pjp-st-meta"><span class="pjp-dates">${pjRange(s.start, s.end)}</span>${tag ? `<span class="pjp-tag">${tag}</span>` : ''}${isCur ? '<span class="pjp-tag is-now">Сейчас</span>' : ''}${late ? `<span class="pjp-late-t">просрочено на ${pjDays(s.end, p.today)} дн.</span>` : ''}</p>
        ${s.specialist && !(dec && dec.chosen) ? `<p class="pjp-st-note">Нужен: ${esc(s.specialist.role)}${dec ? '. <b class="pjp-dec-t">Решение не выбрано</b>' : ''}</p>` : ''}
        ${dec && dec.chosen ? decisionDoneHtml(p, s, dec) : ''}
        ${cp && !isCur ? cpResultHtml(cp, cp.passed && s.status === 'done' && PJ.newCp !== cp.stageId) : ''}
        ${PJ.cp === s.id && !isCur ? cpFormHtml(p, s) : ''}
      </div>
      ${act ? `<div class="pjp-st-act">${act}</div>` : ''}
    </li>`);
  });
  if (!todayPut && curIdx !== -1) out.push(todayLi);
  return `<section class="pjp-route" aria-labelledby="pjpRouteT">
    <div class="pjp-sec-head"><h3 id="pjpRouteT">Маршрут</h3><span>Выполнено ${done} из ${plan.length}</span></div>
    <p class="pjp-hint">Даты — по рабочим дням с учётом праздников. Если этап закрыт раньше или позже срока, следующие сдвигаются сами.</p>
    <ol class="pjp-tl">${out.join('')}</ol>
  </section>`;
}

// (д) справка
function sideHtml(p) {
  const v = p.variant || {};
  const e = p.economics || {};
  const sec = (title, body) => `<section class="pjp-aside-sec"><h3>${title}</h3>${body}</section>`;
  return [
    v.services?.length
      ? sec(
          'Сервисы и цены',
          `<ul class="pjp-svc">${v.services
            .map(
              (x) => `<li><span>${esc(x.name)}${x.plan ? `<small>${esc(x.plan)}</small>` : ''}</span><b>${x.monthly ? `${pjRub(x.monthly)}<small>/мес</small>` : x.oneTime ? `${pjRub(x.oneTime)}<small> разово</small>` : '<small>цена уточняется</small>'}</b>${x.source ? `<a class="pjp-a" href="${esc(x.source)}" target="_blank" rel="noopener nofollow">Источник цены</a>` : ''}</li>`,
            )
            .join('')}</ul>`,
        )
      : '',
    v.aiTakes?.length ? sec('Что возьмёт на себя ИИ', `<ul class="pjp-ul">${v.aiTakes.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`) : '',
    v.risks?.length ? sec('Риски', `<ul class="pjp-ul">${v.risks.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>`) : '',
    p.alternatives?.length
      ? sec(
          'Другие варианты',
          `<ul class="pjp-alt">${p.alternatives.map((a) => `<li><span>${esc(a.title)}</span><small>${a.savingsMonthly !== null && a.savingsMonthly !== undefined ? `экономия ${pjRub(a.savingsMonthly)} в месяц, ` : ''}${a.oneTime ? `вложения ${pjRub(a.oneTime)}` : 'без вложений'}</small></li>`).join('')}</ul>`,
        )
      : '',
    e.assumptions?.length ? sec('Из чего посчитано', `<ul class="pjp-ul is-quiet">${e.assumptions.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`) : '',
  ].join('');
}

function chatHtml(p) {
  const c = p.chat || { log: [] };
  // чат проекта — кнопка в правом нижнем углу, по нажатию открывается панель
  if (!PJ.chatOpen)
    return `<button type="button" class="pjc-fab${PJ.anim === 'back' ? ' is-back' : ''}" id="pjcOpen" aria-label="Открыть чат проекта">${AP_ICON.chat}<span>Чат проекта</span></button>`;
  const fresh = (i) => (i >= PJ.seen ? ' is-new' : '');
  return `<section class="pjc-panel pj-chat${PJ.anim === 'open' ? ' is-opening' : ''}" role="dialog" aria-label="Чат проекта">
    <header class="pjc-head"><div><b>Чат проекта</b><small>Помощник знает план и ведёт по этапам</small></div><button type="button" class="pjc-close" id="pjcClose" aria-label="Свернуть чат">${AP_ICON.x}</button></header>
    <div class="pj-log" id="pjLog">${c.log.map((m, i) => asEntryHtml(m).replace(/^<div class="/, `<div class="${fresh(i).trim()} `)).join('')}
      ${c.pending ? `<div class="as-confirm${c.pending.id !== PJ.seenPending ? ' is-new' : ''}"><b>${esc(c.pending.title)}</b>${c.pending.details ? `<p>${asFmt(c.pending.details)}</p>` : ''}<div class="as-row"><button type="button" class="btn" data-pjok="1">Подтвердить</button><button type="button" class="btn secondary" data-pjok="0">Отмена</button></div></div>` : ''}
      ${PJ.busy ? asTypingHtml() : ''}</div>
    <div class="as-sugg">${!PJ.busy ? ['Что делать на текущем этапе?', ...(p.plan.some((s) => s.kind === 'legal') ? ['Составь уведомление сотрудникам'] : []), 'Найди специалиста под этап'].map((x) => `<button type="button" data-pjs="${esc(x)}">${esc(x)}</button>`).join('') : ''}</div>
    ${composerHtml({ id: 'pjForm', placeholder: 'Спросите про проект, попросите что-то сделать или приложите документ', files: c.files || [], busy: PJ.busy })}
  </section>`;
}

// ключ элемента в фокусе — чтобы вернуть фокус после перерисовки
function pjFocusKey() {
  const a = document.activeElement;
  if (!a || !a.closest || !a.closest('.pjp')) return '';
  const keys = ['st', 'a', 'dec', 'opt', 'shift', 'cp'].filter((k) => a.dataset[k] !== undefined);
  return keys.length ? keys.map((k) => `[data-${k}="${CSS.escape(a.dataset[k])}"]`).join('') : '';
}

// ---------- страница проекта по финальному макету («ПРОЕКТ 2» и состояния контрольной точки) ----------
// «Контрольная точка 2: замена работает?» → «Замена работает?» (подпись «Контрольная точка» — над названием)
const pj2CpTitle = (t) => {
  const x = String(t).replace(/^Контрольная точка \d+:\s*/, '');
  return x.charAt(0).toUpperCase() + x.slice(1);
};
const PJ2_KADR = new Set(['legal', 'wait']);
// сводка: описание, четыре показателя прогноза, «Подробнее» раскрывает подход, условия и источники
function pj2SummaryHtml(p) {
  const v = p.variant || {};
  const e = p.economics || {};
  const f = p.forecast || {};
  const savings = e.savingsMonthly !== null && e.savingsMonthly !== undefined ? `${pjRub(e.savingsMonthly)}/мес` : e.freedHours ? `≈${e.freedHours} ч/мес` : 'Уточнить';
  const staff = e.staffBefore ? `${e.staffAfter ?? e.staffBefore} из ${e.staffBefore}` : 'Без сокращения';
  const metric = (k, val) => `<div class="pj2-m"><small>${k}</small><b>${esc(val)}</b></div>`;
  const lessMoney = f.savingsMonthly !== null && f.savingsMonthly !== undefined && e.savingsMonthly !== null && e.savingsMonthly !== undefined && f.savingsMonthly < e.savingsMonthly;
  const status = f.overdue ? `Этап отстаёт на ${f.overdue} дн.` : f.delay ? `Срок сдвинулся на ${f.delay} дн.` : lessMoney ? `Сейчас экономия ниже плана: ${pjRub(f.savingsMonthly)}/мес` : '';
  const more = [
    v.approach ? `<p><b>Подход.</b> ${esc(v.approach)}</p>` : '',
    v.aiTakes?.length ? `<p><b>Что возьмёт на себя ИИ:</b> ${esc(v.aiTakes.join(', '))}</p>` : '',
    p.request && p.request !== p.title ? `<p><b>Задача:</b> «${esc(p.request)}»</p>` : '',
    e.assumptions?.length ? `<p><b>Из чего посчитано:</b> ${esc(e.assumptions.join('. '))}</p>` : '',
    (v.services || []).some((x) => x.source) ? `<p><b>Источники цен:</b> ${(v.services || []).filter((x) => x.source).map((x) => `<a href="${esc(x.source)}" target="_blank" rel="noopener nofollow">${esc(x.name)}</a>`).join(', ')}</p>` : '',
    p.plannedEnd ? `<p><b>Результат к</b> ${esc(pjFull(p.plannedEnd))}</p>` : '',
  ].join('');
  return `<section class="pj2-sum" aria-labelledby="pj2T">
    <h2 id="pj2T">${esc(p.title)}</h2>
    ${v.title || v.approach ? `<p class="pj2-lead">${esc(v.title ? `${v.title}${v.approach ? `. ${v.approach}` : ''}` : v.approach)}</p>` : ''}
    <div class="pj2-ms">${metric('Ожидаемая экономия', savings)}${metric('Вложения', e.oneTime ? pjRub(e.oneTime) : 'Без вложений')}${metric('Окупаемость', e.paybackMonths !== null && e.paybackMonths !== undefined ? `${pjNum(e.paybackMonths)} мес` : 'Уточнить')}${metric('Целевой штат', staff)}</div>
    <div class="pj2-sum-foot">
      ${more ? `<details class="pj2-more"><summary>Подробнее: подход, условия и источники</summary><div class="pj2-more-body">${more}</div></details>` : '<span></span>'}
      <p class="pj2-note">Прогноз проекта. Показатели проверим на контрольной точке.${status ? ` <b>${esc(status)}.</b>` : ''}</p>
    </div>
  </section>`;
}

// контрольная точка: форма «Внести факт» под строкой и результат «Цель / Факт / Статус»
function pj2CpFormHtml(p, s) {
  const prev = p.checkpoints.find((c) => c.stageId === s.id);
  return `<form class="pj2-in" data-cpform="${esc(s.id)}">
    <h4>Фактические показатели</h4>
    <p class="pj2-cap">Внесите результаты проверки — сайт сравнит их с целями проекта.</p>
    <div class="pj2-fields">${(p.metrics || [])
      .map(
        (m) => `<label><span>${esc(m.name)}</span><span class="pj2-input"><input name="${esc(m.key)}" inputmode="decimal" autocomplete="off" placeholder="Значение" value="${prev ? esc(prev.rows.find((r) => r.key === m.key)?.fact ?? '') : ''}"><i>${esc(m.unit || '')}</i></span><small>Цель: ${m.better === 'more' ? 'не меньше' : 'не больше'} ${esc(pjMetric(m.target, m.unit))}</small></label>`,
      )
      .join('')}</div>
    <div class="pj2-actions"><button class="btn ghost" type="button" data-cpclose>Отмена</button><button class="btn" type="submit">Сравнить с планом</button></div>
  </form>`;
}
function pj2CpResultHtml(c) {
  const rows = c.rows.filter((r) => r.fact !== null);
  const ok = rows.filter((r) => r.ok !== false).length;
  const next = [c.analysis?.summary, ...(c.analysis?.recommendations || []).slice(0, 1)].filter(Boolean).join(' ');
  return `<div class="pj2-in${PJ.newCp === c.stageId ? ' is-new' : ''}">
    <div class="pj2-in-head"><h4>Достигнуты ${ok} из ${rows.length} целей</h4><small>замер ${c.at ? esc(pjLong(c.at.slice(0, 10))) : ''}</small></div>
    <div class="pj2-table" role="table">
      <div class="pj2-tr pj2-th" role="row"><span role="columnheader">Показатель</span><span role="columnheader">Цель</span><span role="columnheader">Факт</span><span role="columnheader">Статус</span></div>
      ${rows.map((r) => `<div class="pj2-tr" role="row"><span role="cell">${esc(r.name)}</span><span role="cell">${esc(pjMetric(r.target, r.unit))}</span><span role="cell"><b>${esc(pjMetric(r.fact, r.unit))}</b></span><span role="cell" class="${r.ok === false ? 'is-bad' : ''}">${r.ok === false ? 'Не достигнута' : 'Достигнута'}</span></div>`).join('')}
    </div>
    ${next ? `<div class="pj2-next"><b>Что дальше</b><p>${esc(next)}</p></div>` : ''}
    <div class="pj2-actions"><button class="btn ghost" type="button" data-cp="${esc(c.stageId)}">Обновить показатели</button></div>
  </div>`;
}

// маршрут: одна активная «Готово», без дат и кнопок «Начать»; кадровые этапы — отдельным блоком
function pj2RouteHtml(p) {
  const plan = p.plan || [];
  const cur = plan.find((s) => s.status !== 'done' && s.open && !PJ2_KADR.has(s.kind)) || null;
  const curIdx = cur ? plan.indexOf(cur) : -1;
  const nextWork = plan.find((s, i) => i > curIdx && s.status !== 'done' && !PJ2_KADR.has(s.kind)) || null;
  const out = [];
  let kadrPut = false;
  plan.forEach((s) => {
    if (PJ2_KADR.has(s.kind)) {
      if (kadrPut) return;
      kadrPut = true;
      const k = plan.filter((x) => PJ2_KADR.has(x.kind));
      const locked = k.some((x) => !x.open);
      out.push(`<section class="pj2-kadr" aria-label="Кадровые этапы"><h3>Кадровые этапы</h3>
        ${locked ? '<p class="pj2-cap">Откроются после контрольной точки, которая подтвердит, что замена работает. Отметки технических шагов их не запускают.</p>' : ''}
        <ul>${k.map((x) => `<li${x.status === 'done' ? ' class="is-done"' : ''}>${esc(x.title)}${x.status === 'done' ? ' <small>выполнено</small>' : ''}</li>`).join('')}</ul></section>`);
      return;
    }
    const isCur = cur && s.id === cur.id;
    if (s.kind === 'checkpoint') {
      const cp = p.checkpoints.find((c) => c.stageId === s.id);
      const open = PJ.cp === s.id;
      const btn = open ? `<button type="button" class="btn ghost small" data-cpclose>Свернуть</button>` : cp ? '' : `<button type="button" class="btn${isCur ? '' : ' pj2-white'}" data-cp="${esc(s.id)}"${isCur ? '' : ' disabled title="Станет доступно после предыдущих этапов"'}>Внести факт</button>`;
      out.push(`<article class="pj2-row is-cp${isCur ? ' is-cur' : ''}" id="st-${esc(s.id)}">
        <div class="pj2-row-main"><div><small class="pj2-k">Контрольная точка</small><h4>${esc(pj2CpTitle(s.title))}</h4></div><div class="pj2-btns">${btn}</div></div>
        ${open ? pj2CpFormHtml(p, s) : cp ? pj2CpResultHtml(cp) : ''}
      </article>`);
      return;
    }
    const done = s.status === 'done';
    const sub = done ? 'Выполнено' : isCur ? 'Сейчас идёт' : nextWork && s.id === nextWork.id ? 'Следующий этап' : s.specialist ? `Нужен ${s.specialist.role}` : !s.open ? 'Откроется после контрольной точки' : 'Впереди';
    const ready = done
      ? `<button type="button" class="btn pj2-done" disabled aria-pressed="true">Готово</button>`
      : isCur
        ? `<button type="button" class="btn" data-st="${esc(s.id)}" data-a="done">Готово</button>`
        : `<button type="button" class="btn pj2-white" disabled title="Станет доступно, когда до этапа дойдёт очередь">Готово</button>`;
    const find = s.specialist && !done ? `<a class="btn pj2-white" href="#/hire/stage/${esc(p.id)}/${esc(s.id)}">Найти специалиста</a>` : '';
    out.push(`<article class="pj2-row${isCur ? ' is-cur' : ''}${done ? ' is-done' : ''}" id="st-${esc(s.id)}">
      <div class="pj2-row-main"><div><h4>${esc(s.title)}</h4><small class="pj2-k">${esc(sub)}${s.specialist && (isCur || (nextWork && s.id === nextWork.id)) ? ` · нужен ${esc(s.specialist.role)}` : ''}</small></div><div class="pj2-btns">${find}${ready}</div></div>
    </article>`);
  });
  return `<section class="pj2-route" aria-labelledby="pj2RouteT"><h3 id="pj2RouteT" class="pj2-h">Маршрут решения</h3>${out.join('')}</section>`;
}

// справа: сервисы и цены, риски, другие варианты (каждый открывает свой проект)
function pj2SideHtml(p) {
  const v = p.variant || {};
  const sec = (title, body) => `<section class="pj2-side-sec"><h3>${title}</h3>${body}</section>`;
  return [
    v.services?.length
      ? sec('Сервисы и цены', `<ul>${v.services.map((x) => `<li><span>${esc(x.name)}${x.plan ? ` · ${esc(x.plan)}` : ''}</span><small>${x.monthly ? `${pjRub(x.monthly)}/мес` : x.oneTime ? `${pjRub(x.oneTime)} разово` : 'цена уточняется'}${x.source ? ` · <a href="${esc(x.source)}" target="_blank" rel="noopener nofollow">источник</a>` : ''}</small></li>`).join('')}</ul>`)
      : '',
    v.risks?.length ? sec('Риски', `<ul>${v.risks.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>`) : '',
    p.alternatives?.length
      ? sec(
          'Другие варианты',
          `<ul>${p.alternatives
            .map(
              (a, i) => `<li>${a.canOpen ? `<button type="button" class="pj2-alt" data-alt="${i}">${esc(a.title)}</button>` : `<span>${esc(a.title)}</span>`}<small>${a.oneTime ? `Вложения: ${pjRub(a.oneTime)}` : 'Без вложений'}${a.savingsMonthly !== null && a.savingsMonthly !== undefined ? ` · экономия ${pjRub(a.savingsMonthly)}/мес` : ''}${a.projectId ? ' · проект открыт' : ''}</small></li>`,
            )
            .join('')}</ul>`,
        )
      : '',
  ].join('');
}

function drawSolution() {
  const p = PJ.data.project;
  document.title = `${p.title} — К делу`;
  const keepY = PJ.drawn === PJ.id ? window.scrollY : 0; // действия на странице не отбрасывают её наверх
  const focusKey = pjFocusKey();
  render(`<div class="pj-page pjp pj2">
    <a class="pj2-back" href="#/projects">Все проекты</a>
    ${pj2SummaryHtml(p)}
    <div class="pj2-cols">
      <div class="pj2-main">${pj2RouteHtml(p)}</div>
      <aside class="pj2-side" aria-label="Подробности">${pj2SideHtml(p)}</aside>
    </div>
    ${chatHtml(p)}
  </div>`);
  PJ.drawn = PJ.id;
  if (keepY) window.scrollTo(0, keepY);
  const backStage = sessionStorage.getItem('kdStage');
  if (backStage) {
    sessionStorage.removeItem('kdStage');
    document.getElementById(`st-${backStage}`)?.scrollIntoView({ block: 'center' });
  }
  if (focusKey) (document.querySelector(`.pjp ${focusKey}`) || document.getElementById('pjpNowT'))?.focus({ preventScroll: true });
  const log = document.getElementById('pjLog');
  if (log) log.scrollTop = log.scrollHeight;
  // что уже показано — больше не анимируем
  PJ.anim = '';
  PJ.newCp = null;
  if (p.chat && PJ.chatOpen) {
    PJ.seen = p.chat.log.length;
    PJ.seenPending = p.chat.pending?.id || null;
  }
  wireSolution();
}

async function pjAct(fn) {
  if (PJ.busy) return;
  try {
    const r = await fn();
    PJ.data = { ...PJ.data, ...r };
    if (r.navigate && r.navigate !== location.hash) location.hash = r.navigate;
    drawSolution();
    return r;
  } catch (e) {
    toast(e.message, true);
  }
}

async function pjChat(text) {
  if (PJ.busy || (!text && !PJ.data.project.chat.files?.length)) return;
  PJ.busy = true;
  asTypingOn();
  const files = (PJ.data.project.chat.files || []).map((f) => f.name);
  PJ.data.project.chat = { ...PJ.data.project.chat, files: [], pending: null, log: [...PJ.data.project.chat.log, { role: 'user', text: text || 'Прикрепил документы', ...(files.length ? { files } : {}) }] };
  drawSolution();
  try {
    const r = await api(`/solutions/${PJ.id}/chat`, { method: 'POST', body: { text } });
    PJ.busy = false;
    asTypingOff();
    PJ.data = r;
  } catch (e) {
    PJ.busy = false;
    asTypingOff();
    toast(e.message, true);
    PJ.data = await api(`/solutions/${PJ.id}`).catch(() => PJ.data);
  }
  drawSolution();
}

function pjOpenChat() {
  PJ.chatOpen = true;
  PJ.anim = 'open';
  PJ.seen = PJ.data.project.chat?.log.length || 0; // история не «всплывает» при открытии
  PJ.seenPending = PJ.data.project.chat?.pending?.id || null;
}

function wireSolution() {
  const root = document.querySelector('.pj-page');
  const openBtn = document.getElementById('pjcOpen');
  if (openBtn)
    openBtn.onclick = () => {
      pjOpenChat();
      drawSolution();
      document.querySelector('#pjForm textarea')?.focus();
    };
  const closeBtn = document.getElementById('pjcClose');
  if (closeBtn)
    closeBtn.onclick = () => {
      const panel = document.querySelector('.pjc-panel');
      const done = () => {
        PJ.chatOpen = false;
        PJ.anim = 'back';
        drawSolution();
        document.getElementById('pjcOpen')?.focus({ preventScroll: true });
      };
      if (!panel || (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) return done();
      panel.classList.add('is-closing');
      setTimeout(done, 230);
    };
  root.querySelectorAll('[data-pjask]').forEach(
    (b) =>
      (b.onclick = () => {
        if (!PJ.chatOpen) pjOpenChat();
        pjChat('Что делать на текущем этапе?');
      }),
  );
  root.querySelectorAll('[data-st]').forEach((b) => (b.onclick = () => pjAct(() => api(`/solutions/${PJ.id}/stage`, { method: 'POST', body: { stageId: b.dataset.st, action: b.dataset.a } }))));
  root.querySelectorAll('[data-shift]').forEach(
    (b) =>
      (b.onclick = () => {
        const v = prompt('На сколько дней сдвинуть этап? Плюс — позже, минус — раньше', '5');
        if (v === null) return;
        pjAct(() => api(`/solutions/${PJ.id}/stage`, { method: 'POST', body: { stageId: b.dataset.shift, action: 'shift', days: Number(v) } }));
      }),
  );
  root.querySelectorAll('[data-cp]').forEach(
    (b) =>
      (b.onclick = () => {
        PJ.cp = b.dataset.cp;
        drawSolution();
        document.querySelector(`[data-cpform="${PJ.cp}"] input`)?.focus();
      }),
  );
  root.querySelectorAll('[data-cpclose]').forEach((b) => (b.onclick = () => ((PJ.cp = null), drawSolution())));
  root.querySelectorAll('[data-cpform]').forEach(
    (f) =>
      (f.onsubmit = async (e) => {
        e.preventDefault();
        const facts = Object.fromEntries(new FormData(f));
        const btn = f.querySelector('[type=submit]');
        btn.disabled = true;
        btn.textContent = 'Анализирую…';
        const r = await pjAct(() => api(`/solutions/${PJ.id}/checkpoint`, { method: 'POST', body: { stageId: f.dataset.cpform, facts } }));
        if (r) {
          PJ.cp = null;
          PJ.newCp = f.dataset.cpform;
          drawSolution();
          toast(r.checkpoint?.passed ? 'Контрольная точка пройдена' : 'Есть отставание — смотрите рекомендации');
        } else btn.disabled = false;
      }),
  );
  root.querySelectorAll('[data-dec]').forEach(
    (b) =>
      (b.onclick = () => {
        const d = PJ.data.project.decisions.find((x) => x.id === b.dataset.dec);
        if (d.chosen === b.dataset.opt) return;
        const note = d.chosen ? prompt('Почему меняете решение? (необязательно)', '') : '';
        if (note === null) return;
        pjAct(() => api(`/solutions/${PJ.id}/decision`, { method: 'POST', body: { decisionId: b.dataset.dec, option: b.dataset.opt, note } }));
      }),
  );
  root.querySelectorAll('[data-pjok]').forEach(
    (b) =>
      (b.onclick = async () => {
        const id = PJ.data.project.chat.pending?.id;
        if (!id) return;
        PJ.busy = true;
        asTypingOn();
        PJ.data.project.chat.pending = null;
        drawSolution();
        try {
          PJ.data = await api(`/solutions/${PJ.id}/chat/confirm`, { method: 'POST', body: { id, ok: b.dataset.pjok === '1' } });
        } catch (e) {
          toast(e.message, true);
        }
        PJ.busy = false;
        asTypingOff();
        drawSolution();
      }),
  );
  root.querySelectorAll('[data-pjs]').forEach((b) => (b.onclick = () => pjChat(b.dataset.pjs)));
  root.querySelectorAll('[data-alt]').forEach(
    (b) =>
      (b.onclick = async () => {
        b.disabled = true;
        try {
          const r = await api(`/solutions/${PJ.id}/alternative`, { method: 'POST', body: { index: Number(b.dataset.alt) } });
          if (typeof shellLoadProjects === 'function') await shellLoadProjects(true);
          if (r.created) toast('Открыт отдельный проект по этому варианту — исходный не изменился');
          location.hash = `#/project/${r.projectId}`;
        } catch (e) {
          toast(e.message, true);
          b.disabled = false;
        }
      }),
  );
  root.querySelectorAll('[data-pick]').forEach((b) => (b.disabled = true)); // варианты в истории — только для чтения
  wireComposer(document.getElementById('pjForm'), {
    onSend: pjChat,
    filesUrl: `/solutions/${PJ.id}/files`,
    onFiles: (data, draft) => {
      PJ.data = data;
      drawSolution();
      const ta = document.querySelector('#pjForm textarea');
      ta.value = draft;
      ta.dispatchEvent(new Event('input'));
      ta.focus();
    },
  });
}

routes.unshift([/^\/projects$/, viewSolutions], [/^\/project\/([\w-]+)$/, viewSolution]);
