'use strict';
// Агенты: экран «Агенты» (этапы, подписки, инструменты), куратор пилота, агент масштабирования, помощник бухгалтера.
// Использует общие утилиты из app.js (esc, rub, api, render, toast, busy, routes).

const sourceBadge = (src) =>
  src === 'gigachat'
    ? '<span class="badge ok" title="Текст сформулирован GigaChat">GigaChat</span>'
    : '<span class="badge warn" title="GigaChat недоступен или не настроен — агент ответил по правилам">офлайн-режим</span>';

// Страница «Агенты» по макету «ЛИСТ АГЕНТЫ.svg»: этапы списком, агенты по подписке, инструменты.
const ARROW = '<svg class="ag-arrow" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M2.5 8h11M9 3.5 13.5 8 9 12.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const STAGE_TEXT = {
  diagnostic: ['Помогает найти, что стоит автоматизировать, и описать задачу.', 'Пройти диагностику', '#/diagnostic'],
  pilot: ['Следит за сроками и метриками тестового запуска.', 'Открыть пилоты', '#/pilots'],
  scaling: ['Считает эффект пилота и предлагает, что внедрить дальше.', 'Принятые пилоты', '#/pilots'],
};

// Короткие описания агентов исполнителей для карточек; для новых агентов — их собственное описание.
const MARKET_BLURB = {
  'mkt-autoorder': 'Готовит заказ по прогнозу спроса. Управляющий подтверждает.',
  'mkt-invoice': 'Сверяет накладные с заказом и готовит претензии. Управляющий подтверждает.',
  'mkt-admin': 'Отвечает в WhatsApp и Telegram, записывает клиентов в CRM.',
  'mkt-reviews': 'Готовит ответы для карт и соцсетей. Публикация после подтверждения.',
};

async function viewAgents() {
  const data = await api('/agents');
  const stages = ['diagnostic', 'pilot', 'scaling'].map((id, i) => {
    const [text, link, href] = STAGE_TEXT[id];
    const name = data.stages.find((x) => x.id === id)?.name || '';
    return `<li class="ag-stage${i === 0 ? ' is-first' : ''}">
      <span class="ag-num" aria-hidden="true">${i + 1}</span>
      <div class="ag-stage-body"><h3>${esc(name)}</h3><p>${esc(text)}</p></div>
      <a class="ag-link" href="${href}">${esc(link)}${ARROW}</a>
    </li>`;
  });

  const market = data.market
    .map(
      (a) => `<article class="ag-card">
      <h3>${esc(a.name)}</h3>
      <div class="ag-author">${esc(a.executorName || '')}</div>
      <p class="ag-text">${esc(MARKET_BLURB[a.id] || a.role || '')}</p>
      <div class="ag-foot">
        ${
          a.connected
            ? `<span class="ag-on">Подключён</span><button type="button" class="ag-link ag-btn" data-disconnect="${a.id}">Отключить</button>`
            : `<button type="button" class="ag-link ag-btn" data-connect="${a.id}">Подключить${ARROW}</button>`
        }
        <span class="ag-price">${rub(a.priceMonth)}/мес</span>
      </div>
    </article>`
    )
    .join('');

  render(`
  <div class="ag-page">
    <h1 class="ag-title">Агенты</h1>
    <ol class="ag-stages" aria-label="Этапы">${stages.join('')}</ol>

    <section class="ag-section" aria-labelledby="agSub">
      <h2 id="agSub">По подписке</h2>
      <div class="ag-grid ag-grid-3">${market || '<p class="muted">Исполнители ещё не опубликовали агентов.</p>'}</div>
    </section>

    <section class="ag-section" aria-labelledby="agTools">
      <h2 id="agTools">Инструменты</h2>
      <div class="ag-grid ag-grid-2">
        <article class="ag-card ag-tool">
          <h3>Сверка поставки</h3>
          <p class="ag-text">Сравнивает заказ с накладной и находит расхождения.</p>
          <a class="ag-link" href="#/compare">Открыть сверку${ARROW}</a>
        </article>
        <article class="ag-card ag-tool">
          <h3>Помощник бухгалтера</h3>
          <p class="ag-text">Разбирает выписки и готовит черновики отчётов.</p>
          <a class="ag-link" href="#/agents/accountant">Открыть помощника${ARROW}</a>
        </article>
      </div>
    </section>
  </div>`);
  document.querySelectorAll('[data-connect],[data-disconnect]').forEach(
    (b) =>
      (b.onclick = async () => {
        const id = b.dataset.connect || b.dataset.disconnect;
        busy(b, true);
        try {
          await api(`/agents/${id}/${b.dataset.connect ? 'connect' : 'disconnect'}`, { method: 'POST' });
          toast(b.dataset.connect ? 'Агент подключён' : 'Агент отключён');
          viewAgents();
        } catch (e) {
          toast(e.message, true);
          busy(b, false);
        }
      })
  );
}

// ---------- Помощник бухгалтера ----------

async function viewAccountant() {
  render(`
  <a class="btn ghost" href="#/agents">← Агенты</a>
  <div class="row"><h1 style="margin:0">Помощник бухгалтера</h1></div>
  <p class="muted">Разносит банковскую выписку по статьям, считает налог УСН, напоминает о сроках и готовит черновики платёжек и отчётов.</p>
  <div class="banner warn-banner">Черновик. Проверьте и подпишите — агент ничего не отправляет ни в банк, ни в налоговую.</div>
  <div class="card section" style="margin-top:1rem">
    <div class="row"><b>Источник данных</b><span class="spacer"></span><span class="small muted">тестовая выписка ООО «Хлебный двор» за 4 квартал 2026</span></div>
    <div class="row" style="margin-top:.6rem" id="integrations"></div>
    <div class="row" style="margin-top:.8rem"><button class="btn sun lg" id="runAcc">Разнести тестовую выписку</button></div>
  </div>
  <div id="accResult"></div>`);
  const integ = ['1С:Бухгалтерия', 'Контур.Бухгалтерия', '«Моё дело»'];
  document.getElementById('integrations').innerHTML = integ.map((n) => `<span class="tag" title="Интеграция пока не подключена">${esc(n)}: не подключено</span>`).join('');
  const runBtn = document.getElementById('runAcc');
  runBtn.onclick = async () => {
    busy(runBtn, true, 'Разношу операции…');
    try {
      drawAccountant(await api('/accountant/run', { method: 'POST', body: {} }));
    } catch (err) {
      toast(err.message, true);
    }
    busy(runBtn, false);
  };
}

function drawAccountant(r) {
  if (r.integrations?.length) {
    document.getElementById('integrations').innerHTML = r.integrations
      .map((i) => `<span class="tag" title="${esc(i.note || '')}">${esc(i.name)}: не подключено</span>`)
      .join('');
  }
  const src = (o) =>
    o.source === 'rules' ? '<span class="tag">правила</span>' : o.source === 'ai' ? '<span class="tag hit">GigaChat</span>' : '<span class="badge warn">требует проверки</span>';
  const s = r.summary || {};
  const u = r.usn || {};
  const pct = (x) => `${Math.round((x || 0) * 100)}%`;
  const rows = (r.ops || [])
    .map(
      (o) => `<tr class="${o.source === 'needs_review' ? 'review' : ''}"><td class="nowrap">${esc(new Date(o.date).toLocaleDateString('ru-RU'))}</td>
      <td><div>${esc(o.counterparty)}</div><div class="small muted">${esc(o.purpose)}</div></td>
      <td class="nowrap amount" style="text-align:right;color:${o.amount < 0 ? 'var(--danger)' : 'var(--ok)'}">${o.amount < 0 ? '−' : '+'}${rub(Math.abs(o.amount))}</td>
      <td>${esc(o.categoryName || '')}<div>${src(o)}</div></td></tr>`
    )
    .join('');
  const usnRows = (u.explain || []).map((x) => `<li>${esc(x)}</li>`).join('');
  const warn = [...(u.warnings || []), ...(r.warnings || [])].map((x) => `<li>${esc(x)}</li>`).join('');
  const deadlines = (r.deadlines || [])
    .slice(0, 8)
    .map(
      (d) => `<li><b>${esc(new Date(d.date).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }))}</b>
      <span class="badge ${d.daysLeft <= 7 ? 'bad' : d.daysLeft <= 21 ? 'warn' : ''}">через ${d.daysLeft} дн.</span><br><span class="small">${esc(d.title)}</span></li>`
    )
    .join('');
  const draft = (d) => `<div class="card draft">
      <div class="row"><b>${esc(d.title || d.name || 'Черновик')}</b><span class="spacer"></span><span class="badge warn">черновик · нужна подпись человека</span></div>
      ${d.amount !== undefined ? `<p>Сумма: <b>${rub(d.amount)}</b></p>` : ''}
      <details><summary class="small">Поля документа</summary><pre class="doc">${esc(formatFields(d.fields || d.lines || d.requisites || d))}</pre></details>
      ${d.checklist?.length ? `<b class="small">Проверьте перед подписью</b><ul class="clean small">${d.checklist.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}
    </div>`;
  const drafts = [...(r.drafts?.payments || []), ...(r.drafts?.reports || [])].map(draft).join('');

  document.getElementById('accResult').innerHTML = `
  <div class="row section" style="margin-top:1rem"><h2 style="margin:0">Результат</h2><span class="spacer"></span>${sourceBadge(r.aiMode === 'gigachat' && (r.ops || []).some((o) => o.source === 'ai') ? 'gigachat' : 'offline')}</div>
  <div class="grid grid-4" style="margin-top:.6rem">
    <div class="stat"><b>${(r.ops || []).length}</b><span>операций в выписке</span></div>
    <div class="stat"><b>${pct(s.autoShare)}</b><span>разнесено без ручной правки (цель ≥ 85%)</span></div>
    <div class="stat"><b>${s.needsReview ?? 0}</b><span>требуют проверки человеком</span></div>
    <div class="stat"><b>${rub(u.taxToPay ?? u.payable ?? u.toPay ?? 0)}</b><span>УСН к уплате за период (черновик)</span></div>
  </div>
  <div class="grid grid-2 section" style="margin-top:1rem">
    <div class="card"><h3>Расчёт УСН 6%</h3><ul class="clean small">${usnRows}</ul>
      ${warn ? `<div class="small"><b>Обратите внимание</b><ul class="clean">${warn}</ul></div>` : ''}
      <p class="small muted">${esc(u.disclaimer || r.disclaimer || 'Расчёт — черновик, проверьте с бухгалтером.')}</p></div>
    <div class="card"><h3>Ближайшие сроки</h3><ul class="timeline">${deadlines}</ul>
      <p class="small muted">Календарь справочный, сверяйте с календарём ФНС.</p></div>
  </div>
  <section class="section"><h2>Черновики документов</h2><div class="grid grid-2">${drafts}</div></section>
  <section class="section"><h2>Операции по статьям</h2>
    <div class="card"><div class="table-wrap"><table class="ops"><thead><tr><th>Дата</th><th>Контрагент и назначение</th><th style="text-align:right">Сумма</th><th>Статья</th></tr></thead><tbody>${rows}</tbody></table></div></div>
  </section>`;
}

function formatFields(obj) {
  if (typeof obj === 'string') return obj;
  const skip = new Set(['checklist', 'status', 'requiresHumanSignature', 'title', 'name']);
  const lines = [];
  const walk = (o, prefix = '') => {
    for (const [k, v] of Object.entries(o || {})) {
      if (skip.has(k)) continue;
      if (v && typeof v === 'object' && !Array.isArray(v)) walk(v, `${prefix}${k}.`);
      else lines.push(`${prefix}${k}: ${Array.isArray(v) ? v.map((x) => (typeof x === 'object' ? JSON.stringify(x) : x)).join('; ') : v}`);
    }
  };
  walk(obj);
  return lines.join('\n');
}

// ---------- Агенты на странице пилота ----------

window.renderPilotAgents = async function renderPilotAgents(p) {
  const box = document.getElementById('pilotAgents');
  if (!box) return;
  const curator = `
  <div class="card agent-panel">
    <div class="row"><span class="role">Агент · стадия «Пилот»</span></div>
    <div class="row"><h3 style="margin:0">Куратор пилота</h3><span class="spacer"></span><span id="curSrc"></span></div>
    <div class="row" style="margin-top:.6rem">
      <span ${['in_progress', 'submitted'].includes(p.status) ? '' : 'hidden'} class="row" style="gap:.4rem">
      <label for="asOf" class="small" style="margin:0">Посмотреть на дату:</label>
      <select id="asOf" style="width:auto;min-height:40px">
        <option value="today">сегодня</option><option value="mid">середина срока</option><option value="pre_deadline">за 3 дня до дедлайна</option>
      </select></span>
      <button class="btn" id="askCurator">Спросить куратора</button>
      ${['submitted', 'disputed', 'accepted'].includes(p.status) ? '<button class="btn secondary" id="actBtn">Черновик акта приёмки</button>' : ''}
    </div>
    <div id="curOut" class="small muted" style="margin-top:.6rem">Куратор следит за сроками и KPI, напоминает сторонам и готовит акт приёмки.</div>
  </div>`;
  const scaling = p.status === 'accepted' ? `<div class="card agent-panel" id="scalingPanel"><div class="row"><span class="role">Агент · стадия «Масштабирование»</span></div><h3>Агент масштабирования</h3><div id="scOut"><span class="loader"></span> Считаю эффект пилота…</div></div>` : '';
  box.innerHTML = `<div class="grid grid-2">${curator}${scaling}</div>`;

  const ask = async (btn) => {
    busy(btn, true, 'Куратор думает…');
    try {
      const c = await api(`/pilots/${p.id}/curator`, { method: 'POST', body: { asOf: document.getElementById('asOf').value } });
      document.getElementById('curSrc').innerHTML = sourceBadge(c.source);
      const lvl = { low: 'ok', medium: 'warn', high: 'bad' }[c.risk.level];
      document.getElementById('curOut').className = '';
      document.getElementById('curOut').innerHTML = `
        ${c.timeless ? '' : `<div class="row small"><span class="muted">${esc(c.asOfLabel)} · день ${c.day} из ${c.totalDays} · до дедлайна ${Math.max(0, c.daysLeft)} дн.</span></div>
        <div class="progress" style="margin:.4rem 0"><i style="width:${c.progressPct}%"></i></div>`}
        <p>${esc(c.summary)}</p>
        <p class="small">Риск срыва: <span class="badge ${lvl}">${esc(c.risk.label)}</span> ${c.risk.reasons.map(esc).join('; ')}</p>
        ${c.reminders.length ? `<b class="small">Напоминания</b><ul class="clean small">${c.reminders.map((r) => `<li><b>${esc(r.to)}</b>${r.when ? ` · ${esc(r.when)}` : ''}: ${esc(r.text)}</li>`).join('')}</ul>` : ''}
        <p class="small"><b>Следующий шаг:</b> ${esc(c.nextAction)}</p>`;
    } catch (e) {
      toast(e.message, true);
    }
    busy(btn, false);
  };
  document.getElementById('askCurator').onclick = (e) => ask(e.currentTarget);
  const actBtn = document.getElementById('actBtn');
  if (actBtn)
    actBtn.onclick = async () => {
      try {
        const a = await api(`/pilots/${p.id}/act`);
        openDoc(a);
      } catch (e) {
        toast(e.message, true);
      }
    };

  if (p.status === 'accepted') {
    try {
      const s = await api(`/pilots/${p.id}/scaling`);
      const out = document.getElementById('scOut');
      if (!out) return;
      out.innerHTML = `
        <div class="row">${sourceBadge(s.source)}</div>
        ${s.hasDiagnostic ? `<div class="grid grid-3" style="margin:.6rem 0">
          <div class="stat"><b>${rub(s.annual)}</b><span>эффект пилота в год</span></div>
          <div class="stat"><b>${s.achievementPct}%</b><span>выполнение плана KPI</span></div>
          <div class="stat"><b>${s.paybackMonths ? String(s.paybackMonths).replace('.', ',') : '—'} мес</b><span>окупаемость пилота</span></div></div>` : `<p class="small muted">Выполнение плана KPI: ${s.achievementPct}%</p>`}
        <p>${esc(s.recommendation)}</p>
        <ol class="small">${s.proposals.map((x) => `<li><b>${esc(x.title)}</b><br>${esc(x.text)}</li>`).join('')}</ol>
        <div class="row">
          ${s.next ? `<button class="btn sun" id="nextPilot">Создать следующий пилот</button>` : ''}
          ${s.proposals.some((x) => x.agentId) ? `<a class="btn secondary" href="#/agents">Подключить агента</a>` : ''}
          <a class="btn ghost" href="#/agents/accountant">Помощник бухгалтера</a>
        </div>`;
      const nb = document.getElementById('nextPilot');
      if (nb)
        nb.onclick = async () => {
          busy(nb, true, 'Создаю карточку…');
          try {
            const np = await api(`/pilots/${p.id}/scaling/next`, { method: 'POST' });
            toast('Карточка следующего пилота создана агентом масштабирования');
            location.hash = `#/pilot/${np.id}`;
          } catch (e) {
            toast(e.message, true);
            busy(nb, false);
          }
        };
    } catch (e) {
      const out = document.getElementById('scOut');
      if (out) out.textContent = e.message;
    }
  }
};

function openDoc(a) {
  let dlg = document.getElementById('docDialog');
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = 'docDialog';
    dlg.className = 'doc-dialog';
    document.body.appendChild(dlg);
  }
  dlg.innerHTML = `
    <div class="row"><h3 style="margin:0">${esc(a.title)}</h3><span class="spacer"></span><span class="badge warn">черновик · подписывают стороны</span></div>
    <pre class="doc">${esc(a.text)}</pre>
    ${a.checklist?.length ? `<b class="small">Проверьте перед подписью</b><ul class="clean small">${a.checklist.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}
    <div class="row no-print"><button class="btn secondary" id="docPrint">Печать</button><button class="btn" id="docClose">Закрыть</button></div>`;
  dlg.querySelector('#docClose').onclick = () => dlg.close();
  dlg.querySelector('#docPrint').onclick = () => {
    const w = window.open('', '_blank');
    if (!w) return toast('Разрешите всплывающие окна для печати', true);
    w.document.write(`<pre style="font:14px/1.5 monospace;white-space:pre-wrap">${esc(a.text)}</pre>`);
    w.document.close();
    w.print();
  };
  dlg.showModal();
}

// ---------- Публикация агента исполнителем ----------

window.renderPublishAgent = function renderPublishAgent(executor) {
  const box = document.getElementById('publishAgent');
  if (!box) return;
  box.innerHTML = `<button class="btn secondary" id="pubToggle">Опубликовать агента</button>
    <form id="pubForm" class="card section" hidden>
      <h3>Новый агент в маркетплейсе</h3>
      <p class="small muted">Агент — шаблон: что делает, какие данные видит, что умеет и по какому KPI его оценивают. Бизнес подключает его по подписке.</p>
      <div class="field"><label for="agName">Название</label><input id="agName" name="name" required maxlength="80" placeholder="Например, «Агент автозаказа»"></div>
      <div class="field"><label for="agRole">Что делает</label><textarea id="agRole" name="role" required maxlength="400"></textarea></div>
      <div class="grid grid-2">
        <div class="field"><label for="agSees">Какие данные видит (через запятую)</label><input id="agSees" name="sees" maxlength="400"></div>
        <div class="field"><label for="agCan">Что умеет (через запятую)</label><input id="agCan" name="can" maxlength="400"></div>
        <div class="field"><label for="agKpi">KPI агента</label><input id="agKpi" name="kpi" maxlength="200"></div>
        <div class="field"><label for="agPrice">Цена подписки, ₽/мес</label><input id="agPrice" name="priceMonth" type="number" min="0" max="500000" step="100" value="2900" required></div>
      </div>
      <div class="row"><button class="btn" type="submit">Опубликовать</button><button class="btn ghost" type="button" id="pubDemo">Заполнить примером</button></div>
    </form>`;
  const form = document.getElementById('pubForm');
  document.getElementById('pubToggle').onclick = () => (form.hidden = !form.hidden);
  document.getElementById('pubDemo').onclick = () => {
    form.name.value = 'Агент контроля списаний';
    form.role.value = 'Ежедневно сверяет продажи и списания по точкам, присылает управляющему топ-5 позиций с перепроизводством';
    form.sees.value = 'Продажи из iiko, акты списания';
    form.can.value = 'Отчёт по списаниям, рекомендации по объёму выпечки';
    form.kpi.value = 'Списания ≤ 6% выручки';
    form.priceMonth.value = 2900;
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(form));
    body.executorId = executor.id;
    busy(e.submitter, true, 'Публикую…');
    try {
      await api('/agents', { method: 'POST', body });
      toast('Агент опубликован в маркетплейсе');
      location.hash = '#/agents';
    } catch (err) {
      toast(err.message, true);
      busy(e.submitter, false);
    }
  };
};

routes.unshift([/^\/agents$/, viewAgents], [/^\/agents\/accountant$/, viewAccountant]);
