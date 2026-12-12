'use strict';
// Проекты бизнеса: список и страница проекта — ожидаемый результат, прогноз, решения пользователя,
// маршрут решения (календарный план) с контрольными точками и чат проекта с помощником.
// Использует общие утилиты app.js (esc, api, toast, render, state) и asEntryHtml из assistant.js.

const PJ = { id: null, data: null, busy: false, cp: null, chatOpen: false, anim: '', seen: 0, seenPending: null, newCp: null };
const pjRub = (n) => (n === null || n === undefined ? '—' : `${Math.round(n).toLocaleString('ru-RU')} ₽`);
const pjDate = (d, opts = { day: 'numeric', month: 'short' }) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('ru-RU', opts) : '—');
const pjMonth = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' });
const KIND = { checkpoint: 'Контрольная точка', legal: 'ТК РФ', wait: 'Ожидание' };

// ---------- список ----------
async function viewSolutions() {
  if (state.user?.role === 'executor' && typeof viewInvitations === 'function') return viewInvitations(); // у исполнителя «Мои проекты» — отклики и приглашения
  const { projects } = await api('/solutions');
  render(`<div class="tl-page">
    <section class="card pj-start">
      <div><h2>Новая задача</h2><p class="muted">Опишите задачу одной фразой — помощник задаст пару вопросов, найдёт цены, предложит варианты и составит календарный план.</p></div>
      <button type="button" class="btn" data-open-assistant>Описать задачу помощнику</button>
    </section>
    ${
      projects.length
        ? projects
            .map(
              (p) => `<a class="card pj-item" href="#/project/${esc(p.id)}">
          <div class="pj-item-main"><h3>${esc(p.title)}</h3><p class="muted small">${esc(p.variant || '')}</p>
            <div class="pj-bar"><span style="width:${Math.round((p.done / Math.max(1, p.total)) * 100)}%"></span></div>
            <p class="small">${p.forecast.current ? `Сейчас: ${esc(p.forecast.current.title)} · до ${pjDate(p.forecast.current.end)}` : 'Все этапы выполнены'}${p.forecast.overdue ? ` · <b class="pj-late">просрочено ${p.forecast.overdue} дн.</b>` : ''}${p.openDecisions ? ` · <b class="pj-dec">нужно решение: ${p.openDecisions}</b>` : ''}</p></div>
          <div class="pj-item-side"><b>${p.forecast.savingsMonthly !== null ? `${pjRub(p.forecast.savingsMonthly)}/мес` : '—'}</b><small>ожидаемая экономия</small><small>результат к ${pjDate(p.forecast.end, { day: 'numeric', month: 'long' })}</small></div>
        </a>`,
            )
            .join('')
        : '<div class="card empty"><p>Проектов пока нет. Когда вы выберете вариант решения в чате с помощником, проект с планом появится здесь.</p></div>'
    }
  </div>`);
}

// ---------- страница проекта ----------
async function viewSolution(id) {
  if (PJ.id !== id) PJ.chatOpen = false;
  PJ.id = id;
  PJ.cp = null;
  PJ.data = await api(`/solutions/${id}`);
  drawSolution();
}

function resultHtml(p) {
  const e = p.economics || {};
  const f = p.forecast;
  const diff = f.savingsMonthly !== null && e.savingsMonthly !== null ? f.savingsMonthly - e.savingsMonthly : 0;
  return `<section class="card pjv-head">
    <p class="muted small">Задача: «${esc(p.request || p.title)}»</p>
    <h2>${esc(p.title)}</h2>
    <p class="pj-variant"><b>${esc(p.variant?.title || '')}.</b> ${esc(p.variant?.approach || '')}</p>
    <div class="pj-nums">
      <div class="pj-num"><span>Ожидаемый результат</span>
        <b>${e.staffBefore ? `штат ${e.staffBefore} → ${e.staffAfter ?? e.staffBefore} · ` : ''}${e.savingsMonthly !== null ? `экономия ${pjRub(e.savingsMonthly)}/мес` : 'экономия — уточните зарплаты'}</b>
        <small>за год ${pjRub(e.savingsYear)} · вложения ${pjRub(e.oneTime)}${e.paybackMonths !== null ? ` · окупаемость ${String(e.paybackMonths).replace('.', ',')} мес после перехода` : ''} · результат к ${pjDate(p.plannedEnd, { day: 'numeric', month: 'long', year: 'numeric' })}</small></div>
      <div class="pj-num ${f.overdue || f.delay || diff < 0 ? 'warn' : 'ok'}"><span>Прогноз сейчас</span>
        <b>${f.savingsMonthly !== null ? `${pjRub(f.savingsMonthly)}/мес` : '—'} · к ${pjDate(f.end, { day: 'numeric', month: 'long' })}</b>
        <small>${[f.delay ? `сдвиг срока ${f.delay} дн.` : 'в срок', f.overdue ? `текущий этап просрочен на ${f.overdue} дн.` : '', ...(f.note || [])].filter(Boolean).join(' · ')}</small></div>
    </div>
    ${e.assumptions?.length ? `<p class="as-var-note">${esc(e.assumptions.join('. '))}</p>` : ''}
  </section>`;
}

function nowHtml(p) {
  const cur = p.plan.find((s) => s.status !== 'done');
  if (!cur) return '<section class="card pj-now done"><b>Все этапы выполнены.</b> Подведите итоги в чате проекта.</section>';
  const late = cur.end < p.today;
  return `<section class="card pj-now${late ? ' late' : ''}">
    <div><span class="muted small">${cur.status === 'doing' ? 'Сейчас идёт' : 'Следующий шаг'}${KIND[cur.kind] ? ` · ${KIND[cur.kind]}` : ''}</span>
      <h3>${esc(cur.title)}</h3><p class="small">${pjDate(cur.start)} — ${pjDate(cur.end)}${late ? ` · <b class="pj-late">просрочено</b>` : ''}</p>
      ${!cur.open ? '<p class="small pj-lock">Откроется после контрольной точки, которая подтвердит, что замена работает.</p>' : ''}</div>
    <div class="tl-row">${cur.open ? stageButtons(cur) : ''}</div>
  </section>`;
}

function stageButtons(s) {
  if (s.status === 'done') return '';
  if (s.kind === 'checkpoint') return `<button type="button" class="btn small" data-cp="${esc(s.id)}">Внести факт</button>`;
  return `${s.status === 'todo' ? `<button type="button" class="btn small secondary" data-st="${esc(s.id)}" data-a="doing">Начать</button>` : ''}<button type="button" class="btn small" data-st="${esc(s.id)}" data-a="done">Готово</button>`;
}

function decisionsHtml(p) {
  if (!p.decisions.length) return '';
  return `<section class="card"><h2>Решения</h2><p class="muted small">Где решению нужен человек, помощник проверил подбор на платформе. Ваш выбор записывается в проект — его можно поменять, план перестроится.</p>
    ${p.decisions
      .map(
        (d) => `<div class="pj-dec-box${d.chosen ? '' : ' open'}"><p><b>${esc(d.question)}</b></p>
      <div class="pj-opts">${d.options
        .map(
          (o) => `<button type="button" class="pj-opt${d.chosen === o.id ? ' on' : ''}" data-dec="${esc(d.id)}" data-opt="${esc(o.id)}">
          <b>${esc(o.label)}</b><small>${esc(o.detail)}</small><small class="muted">${esc(o.effect)}</small></button>`,
        )
        .join('')}</div>
      ${d.chosen ? `<p class="small muted">Выбрано ${pjDate(d.chosenAt.slice(0, 10), { day: 'numeric', month: 'long' })}${d.note ? ` — ${esc(d.note)}` : ''}${d.history.length ? ` · раньше: ${d.history.map((h) => esc(d.options.find((o) => o.id === h.option)?.label || h.option)).join(', ')}` : ''}</p>` : '<p class="small pj-dec">Решение не выбрано</p>'}
      ${d.chosen === 'hire' ? '<a class="tl-link small" href="#/hire">Открыть подбор специалистов →</a>' : d.chosen === 'executor' ? '<a class="tl-link small" href="#/executors">Каталог исполнителей →</a>' : ''}
    </div>`,
      )
      .join('')}</section>`;
}

function cpFormHtml(p, s) {
  const prev = p.checkpoints.find((c) => c.stageId === s.id);
  return `<form class="pj-cp" data-cpform="${esc(s.id)}">
    ${p.metrics.map((m) => `<label><span>${esc(m.name)}, ${esc(m.unit)} <small class="muted">цель ${m.better === 'more' ? '≥' : '≤'} ${m.unit === '₽/мес' ? pjRub(m.target) : m.target}</small></span><input name="${esc(m.key)}" inputmode="decimal" value="${prev ? esc(prev.rows.find((r) => r.key === m.key)?.fact ?? '') : ''}"></label>`).join('')}
    <div class="tl-row"><button class="btn small" type="submit">Сравнить с планом</button><button class="btn small secondary" type="button" data-cpclose>Отмена</button></div>
  </form>`;
}

function cpResultHtml(c) {
  return `<div class="pj-cpres ${c.passed ? 'ok' : 'warn'}${PJ.newCp === c.stageId ? ' is-new' : ''}"><b>${c.passed ? 'Идём по плану' : 'Отстаём от плана'}</b>
    <ul>${c.rows.filter((r) => r.fact !== null).map((r) => `<li class="${r.ok === false ? 'bad' : ''}">${esc(r.name)}: ${r.unit === '₽/мес' ? pjRub(r.fact) : `${r.fact} ${esc(r.unit)}`} (цель ${r.unit === '₽/мес' ? pjRub(r.target) : r.target})</li>`).join('')}</ul>
    ${c.analysis ? `<p>${esc(c.analysis.summary)}</p>${c.analysis.recommendations?.length ? `<ul>${c.analysis.recommendations.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}` : ''}</div>`;
}

function planHtml(p) {
  let month = '';
  const rows = p.plan
    .map((s) => {
      const m = pjMonth(s.start);
      const head = m !== month ? `<li class="pj-month">${esc(m)}</li>` : '';
      month = m;
      const cp = p.checkpoints.find((c) => c.stageId === s.id);
      const dec = s.decisionId ? p.decisions.find((d) => d.id === s.decisionId) : null;
      return `${head}<li class="pj-st ${s.kind} ${s.status}${s.open ? '' : ' locked'}${s.status !== 'done' && s.end < p.today ? ' late' : ''}">
        <span class="pj-dot" aria-hidden="true">${s.status === 'done' ? '✓' : s.kind === 'checkpoint' ? '◆' : s.open ? '' : '🔒'}</span>
        <div class="pj-st-body">
          <div class="pj-st-top"><span class="pj-dates">${pjDate(s.start)}${s.end !== s.start ? ` — ${pjDate(s.end)}` : ''}</span>${KIND[s.kind] ? `<span class="pj-kind">${KIND[s.kind]}</span>` : ''}${s.hireFor ? '<span class="pj-kind">Найм</span>' : ''}</div>
          <b>${esc(s.title)}</b>
          ${s.specialist ? `<small class="muted">Нужен: ${esc(s.specialist.role)}${dec ? ` · ${dec.chosen ? esc(dec.options.find((o) => o.id === dec.chosen)?.label || '') : '<span class="pj-dec">решение не выбрано</span>'}` : ''}</small>` : ''}
          ${cp ? cpResultHtml(cp) : ''}
          ${PJ.cp === s.id ? cpFormHtml(p, s) : ''}
        </div>
        <div class="pj-st-act">${s.open && s.status !== 'done' ? `${stageButtons(s)}${s.kind !== 'checkpoint' ? `<button type="button" class="pj-shift" data-shift="${esc(s.id)}" title="Сдвинуть срок">⇢</button>` : ''}` : ''}</div>
      </li>`;
    })
    .join('');
  return `<section class="card"><h2>Маршрут решения</h2><p class="muted small">Даты — по рабочим дням с учётом праздников. Когда этап закрыт раньше или позже срока, следующие этапы сдвигаются сами.</p><ol class="pj-plan">${rows}</ol></section>`;
}

function sideHtml(p) {
  const v = p.variant || {};
  return `${v.services?.length ? `<section class="card"><h2>Сервисы и цены</h2><ul class="bz-list">${v.services.map((x) => `<li>${esc(x.name)}${x.plan ? `, ${esc(x.plan)}` : ''} — ${x.monthly ? `${pjRub(x.monthly)}/мес` : 'цена уточняется'}${x.source ? ` · <a href="${esc(x.source)}" target="_blank" rel="noopener nofollow">источник</a>` : ''}</li>`).join('')}</ul></section>` : ''}
    ${v.risks?.length ? `<section class="card"><h2>Риски</h2><ul class="bz-list">${v.risks.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></section>` : ''}
    ${p.alternatives?.length ? `<section class="card"><h2>Другие варианты</h2><ul class="bz-list">${p.alternatives.map((a) => `<li>${esc(a.title)} — ${a.savingsMonthly !== null ? `${pjRub(a.savingsMonthly)}/мес` : '—'}, вложения ${pjRub(a.oneTime)}</li>`).join('')}</ul></section>` : ''}`;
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
    <div class="as-sugg">${!PJ.busy ? ['Что делать на текущем этапе?', 'Составь уведомление сотрудникам', 'Найди специалиста под этап'].map((x) => `<button type="button" data-pjs="${esc(x)}">${esc(x)}</button>`).join('') : ''}</div>
    ${composerHtml({ id: 'pjForm', placeholder: 'Спросите про проект, попросите что-то сделать или приложите документ', files: c.files || [], busy: PJ.busy })}
  </section>`;
}

function drawSolution() {
  const p = PJ.data.project;
  document.title = `${p.title} — К делу`;
  render(`<div class="pj-page">
    <a class="tl-link small" href="#/projects">← Все проекты</a>
    ${resultHtml(p)}
    <div class="pjv-cols">
      <div class="pj-main">${nowHtml(p)}${decisionsHtml(p)}${planHtml(p)}</div>
      <aside class="pj-side">${sideHtml(p)}</aside>
    </div>
    ${chatHtml(p)}
  </div>`);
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

function wireSolution() {
  const root = document.querySelector('.pj-page');
  const openBtn = document.getElementById('pjcOpen');
  if (openBtn)
    openBtn.onclick = () => {
      PJ.chatOpen = true;
      PJ.anim = 'open';
      PJ.seen = PJ.data.project.chat?.log.length || 0; // история не «всплывает» при открытии
      PJ.seenPending = PJ.data.project.chat?.pending?.id || null;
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
      };
      if (!panel || (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) return done();
      panel.classList.add('is-closing');
      setTimeout(done, 230);
    };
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
          toast(r.checkpoint.passed ? 'Контрольная точка пройдена' : 'Есть отставание — смотрите рекомендации');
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
