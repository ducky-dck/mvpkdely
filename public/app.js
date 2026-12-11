'use strict';
// «К делу» — клиент без фреймворков. Хеш-маршрутизация, рендер строками с экранированием.

const $app = document.getElementById('app');
const state = { config: null };

// ---------- утилиты ----------
const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rub = (n) => (n === null || n === undefined || n === '' ? '—' : `${Math.round(Number(n)).toLocaleString('ru-RU')} ₽`);
const num = (n) => (Number.isFinite(Number(n)) ? Number(n).toLocaleString('ru-RU') : esc(n));
const date = (s) => (s ? new Date(s).toLocaleString('ru-RU', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const stars = (n) => '★'.repeat(Math.round(n || 0)) + '☆'.repeat(5 - Math.round(n || 0));
const initials = (name) => name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Ошибка ${res.status}`);
  return data;
}

let toastTimer;
function toast(msg, isError = false) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = `toast show${isError ? ' error' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = 'toast'), 3500);
}

function render(html) {
  $app.innerHTML = html;
  window.scrollTo(0, 0);
}

function busy(btn, on, text) {
  if (!btn) return;
  if (on) {
    btn.dataset.label = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<span class="loader"></span> ${esc(text || 'Подождите…')}`;
  } else {
    btn.disabled = false;
    if (btn.dataset.label) btn.innerHTML = btn.dataset.label;
  }
}

// ---------- маршрутизация ----------
const routes = [
  [/^\/?$/, viewHome],
  [/^\/diagnostic$/, viewDiagnosticStart],
  [/^\/diagnostic\/([\w-]+)$/, viewDiagnosticChat],
  [/^\/report\/([\w-]+)$/, viewReport],
  [/^\/onepager\/([\w-]+)$/, viewOnePager],
  [/^\/match\/([\w-]+)$/, viewMatches],
  [/^\/executors$/, viewExecutors],
  [/^\/executor\/([\w-]+)$/, viewExecutor],
  [/^\/pilots$/, viewPilots],
  [/^\/pilot\/([\w-]+)$/, viewPilot],
];

async function router() {
  const path = location.hash.replace(/^#/, '') || '/';
  const section = path.split('/')[1] || '';
  document.querySelectorAll('[data-nav]').forEach((a) => {
    const map = { setup: 'diagnostic', compare: 'agents', report: 'diagnostic', onepager: 'diagnostic', match: 'executors', executor: 'executors', pilot: 'pilots', register: 'login' };
    a.classList.toggle('active', a.dataset.nav === (map[section] || section));
  });
  for (const [re, view] of routes) {
    const m = path.match(re);
    if (m) {
      try {
        await view(...m.slice(1));
      } catch (e) {
        render(`<div class="card empty"><h2>Что-то пошло не так</h2><p>${esc(e.message)}</p><a class="btn" href="#/">На главную</a></div>`);
      }
      $app.focus({ preventScroll: true });
      return;
    }
  }
  render(`<div class="card empty"><h2>Страница не найдена</h2><a class="btn" href="#/">На главную</a></div>`);
}

// ---------- главная ----------
async function viewHome() {
  const s = await api('/stats');
  const examples = [
    ['Сверить накладную', 'Загрузите две таблицы и получите список расхождений и письмо поставщику.', '#/compare'],
    ['Разобрать выписку', 'Посмотрите, как помощник распределяет операции на тестовой выписке.', '#/agents/accountant'],
    ['Заказать внедрение', 'Сформулируйте задачу с ИИ, выберите исполнителя и согласуйте измеримый результат пилота.', '#/diagnostic'],
  ];
  render(`
  <section class="hero">
    <div>
      <p class="eyebrow">Платформа для действующего бизнеса</p>
      <h1>Автоматизируйте рутинные задачи</h1>
      <p class="lead">Ответьте на 6–8 вопросов о работе компании. Подберём готовый инструмент или исполнителя для внедрения и покажем, какие данные понадобятся для проверки.</p>
      <div class="row">
        <a class="btn lg" href="#/diagnostic">Пройти опрос</a>
        <a class="btn ghost" href="#/compare">Сверить накладную →</a>
      </div>
    </div>
    <div class="how" id="how">
      <p class="eyebrow">Пример сверки поставки</p>
      <ol>
        <li><span class="n">1</span><b>Заказ и накладная</b><span>Вставьте строки из Excel или выберите CSV.</span></li>
        <li><span class="n">2</span><b>Цена плёнки выросла</b><span>За 12 рулонов выставили на 480 ₽ больше.</span></li>
        <li><span class="n">3</span><b>Письмо готово</b><span>Все спорные позиции собраны в одном документе.</span></li>
      </ol>
    </div>
  </section>

  <section class="examples">
    <p class="eyebrow">Инструменты и услуги</p>
    <div class="grid">
      ${examples.map(([t, d, link]) => `<div><a href="${link}">${esc(t)}</a><p>${esc(d)}</p></div>`).join('')}
    </div>
  </section>

  <section class="section grid grid-4">
    <div class="stat"><b>${s.executors}</b><span>исполнителей в каталоге</span></div>
    <div class="stat"><b>${s.cases}</b><span>кейсов, подтверждённых KPI</span></div>
    <div class="stat"><b>${s.pilotsAccepted}</b><span>принятых пилотов</span></div>
    <div class="stat"><b>${rub(s.inEscrow)}</b><span>сейчас в эскроу</span></div>
  </section>

  <section class="section">
    <h2>От задачи до результата</h2>
    <div class="steps">
      <div class="card"><h3>Короткий опрос</h3><p class="muted small">Выберите одну операцию. Оцените, сколько времени она занимает и как часто случаются ошибки.</p></div>
      <div class="card"><h3>Данные для проверки</h3><p class="muted small">Получите список примеров для своей задачи. Попробуйте готовый инструмент или выберите исполнителя.</p></div>
      <div class="card"><h3>Пилот с KPI</h3><p class="muted small">Срок, KPI и сумма в одной карточке. В демоверсии расчёты имитируются.</p></div>
      <div class="card"><h3>Приёмка → кейс</h3><p class="muted small">KPI достигнуты — исполнитель получает оплату, а результат становится его подтверждённым кейсом.</p></div>
    </div>
    <div class="card soft section" style="margin-top:1rem">
      <div class="row"><div><h3 style="margin:0">Агент на каждой стадии</h3>
        <p class="muted small" style="margin:.3rem 0 0">Диагност → куратор пилота → агент масштабирования. Плюс агенты-функции (помощник бухгалтера) и маркетплейс агентов исполнителей по подписке.</p></div>
        <span class="spacer"></span><a class="btn secondary" href="#/agents">Мои агенты</a></div>
    </div>
    <p class="small muted" style="margin-top:1rem">Для бизнеса бесплатно. Комиссия ${Math.round(state.config.commissionRate * 100)}% удерживается из эскроу только после приёмки пилота по KPI.</p>
  </section>`);
}

// ---------- диагностика ----------
function viewDiagnosticStart() {
  render(`
  <div class="card" style="max-width:640px;margin:0 auto">
    <p class="eyebrow">Шаг 1 из 2 · Опрос</p>
    <h1>Какую работу хотите упростить?</h1>
    <p>Сначала 6 вопросов о процессе и ещё 2 по желанию. Достаточно примерных цифр. Можно ответить «не знаю». Затем вы получите список данных для проверки решения.</p>
    <p class="muted small">Ответы сохраняются в общей демобазе. В режиме GigaChat их получает модель. Используйте условное название компании, не вводите пароли, данные клиентов и коммерческие тайны.</p>
    <form id="startForm">
      <div class="field"><label for="company">Как назвать проект (необязательно)</label><input id="company" name="company" placeholder="Например, «Хлебный двор»" maxlength="120"></div>
      <div class="grid grid-2">
        <div class="field"><label for="city">Город (необязательно)</label><input id="city" name="city" placeholder="Например, Краснодар" maxlength="80"></div>
        <div class="field"><label for="industry">Сфера (необязательно)</label>
          <select id="industry" name="industry">
            <option value="">— выберите —</option>
            <option>Общепит (HoReCa)</option><option>Розница</option><option>Услуги</option><option>Медицина</option>
            <option>Туризм и гостиницы</option><option>АПК</option><option>Логистика</option><option>Производство</option>
          </select>
        </div>
      </div>
      <div class="row">
        <button class="btn lg" type="submit">Начать диагностику</button>
        <button class="btn ghost" type="button" id="demoFill">Заполнить примером (демо)</button>
      </div>
    </form>
  </div>`);
  document.getElementById('demoFill').onclick = () => {
    document.getElementById('company').value = 'Хлебный двор';
    document.getElementById('city').value = 'Краснодар';
    document.getElementById('industry').value = 'Общепит (HoReCa)';
  };
  document.getElementById('startForm').onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.submitter;
    busy(btn, true, 'Готовим первый вопрос…');
    try {
      const f = new FormData(e.target);
      const s = await api('/diagnostics', { method: 'POST', body: Object.fromEntries(f) });
      location.hash = `#/diagnostic/${s.id}`;
    } catch (err) {
      toast(err.message, true);
      busy(btn, false);
    }
  };
}

async function viewDiagnosticChat(id) {
  let s = await api(`/diagnostics/${id}`);
  if (s.report) {
    location.hash = `#/report/${id}`;
    return;
  }
  const { minQuestions, maxQuestions } = state.config;

  const draw = (thinking = false) => {
    const answered = s.answers.length;
    const bubbles = s.answers
      .map((a) => `<div class="bubble ai">${esc(a.question)}</div><div class="bubble me">${esc(a.answer)}</div>`)
      .join('');
    const current = s.current
      ? `<div class="bubble ai"><b>${esc(s.current.question)}</b><span class="hint">${esc(s.current.hint || '')}</span></div>`
      : `<div class="bubble ai">Спасибо! Вопросы закончились — можно собирать результат.</div>`;
    const canFinish = answered >= minQuestions;
    render(`
    <div style="max-width:760px;margin:0 auto">
      <div class="row"><h2 style="margin:0">Диагностика: ${esc(s.business.company)}</h2><span class="spacer"></span>
        <span class="small muted">Вопрос ${Math.min(answered + 1, maxQuestions)} из ${maxQuestions}</span></div>
      <div class="progress" style="margin-top:.6rem" aria-hidden="true"><i style="width:${(answered / maxQuestions) * 100}%"></i></div>
      <div class="chat" aria-live="polite">
        <div class="bubble ai">Здравствуйте! Я AI-диагност платформы «К делу». Задам несколько вопросов, чтобы найти, где ваш бизнес теряет деньги и время. Отвечайте как удобно — цифры можно примерно.</div>
        ${bubbles}${current}
        ${thinking ? `<div class="bubble ai typing"><span class="loader"></span> ${esc(thinking)}</div>` : ''}
      </div>
      <div class="composer">
        ${s.current ? `
        <form id="answerForm">
          <label for="answer" class="small muted" style="font-weight:400">Ваш ответ без личных данных и паролей</label>
          <textarea id="answer" name="answer" required maxlength="2000" placeholder="${esc(s.current.hint || '')}" ${thinking ? 'disabled' : ''}></textarea>
          <div class="row" style="margin-top:.5rem">
            <button class="btn" type="submit" ${thinking ? 'disabled' : ''}>Ответить</button>
            <button class="btn ghost" type="button" id="demoAnswer" ${thinking ? 'disabled' : ''}>Подставить пример (демо)</button>
            <span class="spacer"></span>
            ${canFinish ? `<button class="btn sun" type="button" id="finishBtn" ${thinking ? 'disabled' : ''}>Сформировать результат</button>` : `<span class="small muted">Ещё ${minQuestions - answered} — и можно собрать результат</span>`}
          </div>
        </form>` : `<button class="btn sun lg" id="finishBtn" type="button" ${thinking ? 'disabled' : ''}>Сформировать результат</button>`}
      </div>
    </div>`);
    const ta = document.getElementById('answer');
    if (ta && !thinking) {
      ta.focus();
      ta.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) document.getElementById('answerForm').requestSubmit();
      });
    }
    const form = document.getElementById('answerForm');
    if (form)
      form.onsubmit = async (e) => {
        e.preventDefault();
        const answer = ta.value.trim();
        if (!answer) return;
        s.answers.push({ question: s.current.question, answer });
        s.current = null;
        draw(state.config.aiMode === 'gigachat' ? 'GigaChat формулирует следующий вопрос…' : 'Думаю…');
        try {
          s = await api(`/diagnostics/${id}/answer`, { method: 'POST', body: { answer } });
        } catch (err) {
          toast(err.message, true);
          try {
            s = await api(`/diagnostics/${id}`);
          } catch {
            // диагностику сбросили или удалили — предлагаем начать заново
            render(`<div class="card empty"><h2>Диагностика не найдена</h2><p>Возможно, демо-данные были сброшены.</p><a class="btn sun" href="#/diagnostic">Начать новую диагностику</a></div>`);
            return;
          }
        }
        draw();
      };
    const demo = document.getElementById('demoAnswer');
    if (demo)
      demo.onclick = async () => {
        try {
          const { answer } = await api(`/diagnostics/${id}/demo-answer`, { method: 'POST' });
          if (answer) ta.value = answer;
          else toast('Для этого вопроса примера нет — напишите свой ответ');
          ta.focus();
        } catch (err) {
          toast(err.message, true);
        }
      };
    const fin = document.getElementById('finishBtn');
    if (fin)
      fin.onclick = async () => {
        draw(state.config.aiMode === 'gigachat' ? 'GigaChat собирает боль, гипотезу, KPI и бриф…' : 'Собираю боль, гипотезу, KPI и бриф…');
        try {
          await api(`/diagnostics/${id}/finish`, { method: 'POST' });
          location.hash = `#/report/${id}`;
        } catch (err) {
          toast(err.message, true);
          draw();
        }
      };
  };
  draw();
}

function kpiTable(kpis, withActual = false) {
  return `<div class="table-wrap"><table>
    <thead><tr><th>KPI</th><th>Сейчас</th><th>Цель</th>${withActual ? '<th>Факт</th><th></th>' : ''}</tr></thead>
    <tbody>${kpis
      .map(
        (k) => `<tr><td>${esc(k.name)}</td><td>${num(k.baseline)} ${esc(k.unit)}</td><td><b>${num(k.target)} ${esc(k.unit)}</b></td>${
          withActual
            ? `<td>${k.actual !== undefined && k.actual !== null ? `${num(k.actual)} ${esc(k.unit)}` : '—'}</td><td>${
                k.met === true ? '<span class="badge ok" title="KPI достигнут">✓</span>' : k.met === false ? '<span class="badge bad" title="KPI не достигнут">✗</span>' : ''
              }</td>`
            : ''
        }</tr>`
      )
      .join('')}</tbody></table></div>`;
}

async function viewReport(id) {
  const s = await api(`/diagnostics/${id}`);
  if (!s.report) {
    location.hash = `#/diagnostic/${id}`;
    return;
  }
  const r = s.report;
  const list = (arr) => `<ul class="clean">${(arr || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
  render(`
  <div class="row"><h1 style="margin:0">Результат диагностики</h1><span class="spacer"></span>
    <span class="badge">${r.generatedBy === 'gigachat' ? 'Сформировано GigaChat' : 'Демо-режим AI'}</span></div>
  <p class="muted">${[s.business.company,s.business.city,r.industry].filter(Boolean).map(esc).join(" · ")}</p>

  <div class="card soft row no-print">
    <div><p class="eyebrow">Шаг 2 из 2</p><h3>Подготовьте примеры для проверки</h3>
      <p class="small muted">Уточните источник, правила работы и результат, который примет сотрудник.</p></div>
    <span class="spacer"></span><a class="btn" href="#/setup/report/${id}">Подготовить данные</a>
    ${Setup.detect(r,s.business,s.answers) === 'documents' ? `<a class="btn secondary" href="#/compare/${id}">Сверить заказ и накладную</a>` : ''}
  </div>
  <div class="hypothesis">${esc(r.hypothesis)}</div>

  <div class="grid grid-4 section" style="margin-top:1rem">
    <div class="stat"><b>${rub(r.pain.lossPerMonth)}</b><span>потери в месяц по ответам владельца</span></div>
    <div class="stat"><b>${rub(r.economics.monthlySaving)}</b><span>оценка эффекта в месяц с учётом времени</span></div>
    <div class="stat"><b>${rub(r.pilot.price)}</b><span>пилот на ${num(r.pilot.durationDays)} дней</span></div>
    <div class="stat"><b>${r.economics.paybackMonths != null ? esc(String(r.economics.paybackMonths).replace('.', ',')) : '—'} мес</b><span>окупаемость пилота</span></div>
  </div>

  <div class="grid grid-2 section" style="margin-top:1rem">
    <div class="card"><h3>Боль: ${esc(r.pain.title)}</h3><p>${esc(r.pain.description)}</p>
      <h3>Что внедряем</h3><p>${esc(r.solution)}</p>
      <p class="small muted">${esc(r.economics.assumptions || '')}</p></div>
    <div class="card"><h3>Предварительные KPI пилота</h3>${kpiTable(r.kpis)}
      <p class="small muted">Проверьте исходные значения на примерах. Цель можно уточнить с исполнителем до старта.</p></div>
  </div>

  <div class="card section">
    <details open><summary>Бриф для исполнителей: ${esc(r.brief.title)}</summary>
      <p><b>Контекст.</b> ${esc(r.brief.context)}</p>
      <p><b>Задача.</b> ${esc(r.brief.task)}</p>
      ${r.brief.integrations?.length ? `<p><b>Интеграции:</b> ${r.brief.integrations.map(esc).join(', ')}</p>` : ''}
      <b>Что сдаём</b>${list(r.brief.deliverables)}
      <b>Критерии приёмки</b>${list(r.brief.acceptance)}
      <b>Ограничения</b>${list(r.brief.constraints)}
      <div>${(r.brief.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>
    </details>
  </div>

  <div class="row section no-print">
    <a class="btn sun lg" href="#/match/${id}">Подобрать исполнителей</a>
    <a class="btn secondary lg" href="#/onepager/${id}">Одностраничник для собственника</a>
  </div>`);
}

async function viewOnePager(id) {
  const s = await api(`/diagnostics/${id}`);
  if (!s.report) {
    location.hash = `#/diagnostic/${id}`;
    return;
  }
  const r = s.report;
  const o = r.onePager;
  render(`
  <div class="row no-print" style="max-width:780px;margin:0 auto 1rem">
    <a class="btn ghost" href="#/report/${id}">← К результату</a><span class="spacer"></span>
    <button class="btn secondary" onclick="window.print()">Печать / сохранить PDF</button>
  </div>
  <article class="onepager">
    <p class="small muted">«К делу» · одностраничник для собственника · ${new Date(s.finishedAt || Date.now()).toLocaleDateString('ru-RU')}</p>
    <h1>${esc(o.headline)}</h1>
    <div class="hypothesis">${esc(r.hypothesis)}</div>
    <div class="block"><h3>Проблема</h3><p>${esc(o.problem)}</p></div>
    <div class="block"><h3>Что предлагаем</h3><p>${esc(o.offer)}</p></div>
    <div class="block"><h3>Как поймём, что сработало</h3>${kpiTable(r.kpis)}<p>${esc(o.result)}</p></div>
    <div class="block"><h3>Деньги</h3><p>${esc(o.money)}</p></div>
    <div class="block"><h3>Безопасность сделки</h3><p>${esc(o.safety)}</p></div>
    <div class="block"><h3>Следующие шаги</h3><ol>${(o.steps || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ol></div>
  </article>`);
}

// ---------- исполнители ----------
// Репутация — только по пилотам на платформе, без звёзд и отзывов
function repLine(r) {
  if (!r || !r.accepted) return '<span class="badge warn">пока нет принятых пилотов</span>';
  const parts = [`<b>${r.accepted}</b> принят(о) по KPI`, `KPI выполнено ${r.kpiDone} из ${r.kpiTotal}`];
  if (r.hiddenPassed) parts.push(`скрытые примеры пройдены: ${r.hiddenPassed}`);
  if (r.refunded) parts.push(`<span style="color:var(--danger)">возвратов: ${r.refunded}</span>`);
  return parts.join(' · ');
}

function execCard(e, extra = '') {
  return `<div class="card exec-card">
    <div class="exec-head"><div class="avatar">${esc(initials(e.name))}</div>
      <div><a href="#/executor/${e.id}"><b>${esc(e.name)}</b></a>
        <div class="small muted">${esc(e.type)} · ${esc(e.city)}${e.remote ? ' · удалённо' : ''}</div></div>
      <span class="spacer"></span>
      ${e.verified ? '<span class="badge ok" title="Профиль проверен">✓ проверен</span>' : '<span class="badge warn">новый</span>'}
    </div>
    <div class="small">${repLine(e.reputation)} <span class="muted">· от ${rub(e.priceFrom)}</span></div>
    <p class="small muted" style="margin:0">${esc(e.about)}</p>
    ${extra}
  </div>`;
}

async function viewExecutors() {
  const list = await api('/executors');
  const tags = [...new Set(list.flatMap((e) => e.tags))].sort();
  const draw = (filter = '') => {
    const f = filter.toLowerCase();
    const shown = list.filter((e) => !f || [e.name, e.city, e.about, ...e.tags].join(' ').toLowerCase().includes(f));
    document.getElementById('execList').innerHTML = shown.length
      ? shown.map((e) => execCard(e, `<div>${e.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>`)).join('')
      : '<div class="empty">Никого не нашли — попробуйте другой запрос</div>';
  };
  render(`
  <div class="row"><h1 style="margin:0">Исполнители</h1><span class="spacer"></span><a class="btn sun" href="#/diagnostic">Подобрать под мою задачу</a></div>
  <p class="muted">Студии, компании и самозанятые, которые внедряют ИИ в малом бизнесе. Репутация считается только по пилотам на платформе: сколько принято, какая доля KPI выполнена, были ли возвраты. Отзывы в неё не входят.</p>
  <div class="field"><input id="q" type="search" placeholder="Поиск: чат-бот, 1С, Сочи, прогноз спроса…" aria-label="Поиск исполнителей"></div>
  <div class="row" style="margin-bottom:1rem">${tags.map((t) => `<button class="tag link-btn" style="text-decoration:none" data-tag="${esc(t)}">${esc(t)}</button>`).join('')}</div>
  <div class="grid grid-2" id="execList"></div>`);
  const q = document.getElementById('q');
  q.oninput = () => draw(q.value);
  document.querySelectorAll('[data-tag]').forEach((b) => (b.onclick = () => ((q.value = b.dataset.tag), draw(q.value))));
  draw();
}

function caseCard(c) {
  return `<div class="case">
    <div class="row"><b>${esc(c.title)}</b><span class="spacer"></span><span class="badge ok">✓ подтверждён KPI</span></div>
    <div class="small muted">${esc(c.clientName)} · ${rub(c.amount)} · ${c.durationDays} дн.${c.executorName ? ` · ${esc(c.executorName)}` : ''}</div>
    <ul class="clean small">${(c.kpis || [])
      .map((k) => `<li>${esc(k.name)}: ${num(k.baseline)} → <b>${num(k.actual)}</b> ${esc(k.unit)} (цель ${num(k.target)})</li>`)
      .join('')}</ul>
    ${c.reference ? `<div class="small"><span class="badge ok">✓ скрытые примеры: ${c.reference.correct} из ${c.reference.total}</span></div>` : ''}
    ${c.review ? `<div class="small muted">Отзыв клиента: «${esc(c.review)}»</div>` : ''}
  </div>`;
}

async function viewExecutor(id) {
  const e = await api(`/executors/${id}`);
  render(`
  <a class="btn ghost" href="#/executors">← Все исполнители</a>
  ${execCard(e, `<div>${e.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>
    <div class="small muted">Команда: ${e.team} чел. · отвечает в среднем за ${e.responseHours} ч · отрасли: ${e.industries.map(esc).join(', ')}</div>
    <div id="publishAgent" class="no-print"></div>`)}
  <div class="section"><h2>Подтверждённые кейсы</h2>
    <p class="small muted">Кейс появляется автоматически, когда бизнес принимает пилот по KPI, а деньги выходят из эскроу.</p>
    <div class="grid grid-2">${e.cases.length ? e.cases.map(caseCard).join('') : '<div class="card empty">Пока нет принятых пилотов</div>'}</div>
  </div>`);
  if (window.renderPublishAgent) window.renderPublishAgent(e);
}

async function viewMatches(id) {
  const [s, matches] = await Promise.all([api(`/diagnostics/${id}`), api(`/diagnostics/${id}/matches`)]);
  const r = s.report;
  const tags = (r.brief.tags || []).map((t) => t.toLowerCase());
  render(`
  <a class="btn ghost" href="#/report/${id}">← К результату диагностики</a>
  <h1>Подходящие исполнители</h1>
  <p class="muted">Под задачу «${esc(r.brief.title)}». Учитываем компетенции, отрасль, пилоты, принятые по KPI, регион и бюджет пилота (${rub(r.pilot.price)}).</p>
  <div class="grid grid-2">
  ${matches
    .map(
      (m, i) =>
        execCard(
          m.executor,
          `<div class="score"><span>${i === 0 ? '🏆 ' : ''}Оценка ${m.score} из 100</span><span class="bar"><i style="width:${m.score}%"></i></span></div>
       <div>${m.executor.tags.map((t) => `<span class="tag ${tags.includes(t.toLowerCase()) ? 'hit' : ''}">${esc(t)}</span>`).join('')}</div>
       <ul class="clean small">${m.reasons.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
       <div class="row"><button class="btn" data-pick="${m.executor.id}">Создать пилот</button><a class="btn secondary" href="#/executor/${m.executor.id}">Профиль и кейсы</a></div>`
        )
    )
    .join('')}
  </div>
  <div id="pilotForm"></div>`);
  document.querySelectorAll('[data-pick]').forEach((b) => (b.onclick = () => pilotForm(s, matches.find((m) => m.executor.id === b.dataset.pick).executor)));
}

function pilotForm(s, executor) {
  const r = s.report;
  const box = document.getElementById('pilotForm');
  box.innerHTML = `
  <div class="card section" id="pf">
    <h2>Карточка пилота</h2>
    <p class="muted">Исполнитель: <b>${esc(executor.name)}</b>. Проверьте срок, сумму и KPI — их подтверждают обе стороны.</p>
    <form id="createPilot">
      <div class="field"><label for="ptitle">Название</label><input id="ptitle" name="title" value="${esc(r.brief.title)}" maxlength="200"></div>
      <div class="grid grid-2">
        <div class="field"><label for="amount">Сумма пилота, ₽</label><input id="amount" name="amount" type="number" min="10000" step="1000" value="${r.pilot.price}" required></div>
        <div class="field"><label for="days">Срок, дней</label><input id="days" name="durationDays" type="number" min="7" max="120" value="${r.pilot.durationDays}" required></div>
      </div>
      <div class="table-wrap"><table><thead><tr><th>KPI</th><th>Сейчас</th><th>Цель</th><th>Ед.</th></tr></thead><tbody>
      ${r.kpis
        .map(
          (k, i) => `<tr>
          <td><input aria-label="KPI ${i + 1}" name="k${i}name" value="${esc(k.name)}"></td>
          <td><input aria-label="Сейчас" name="k${i}base" type="number" step="any" value="${k.baseline}" style="min-width:80px"></td>
          <td><input aria-label="Цель" name="k${i}target" type="number" step="any" value="${k.target}" style="min-width:80px"></td>
          <td><input aria-label="Единица" name="k${i}unit" value="${esc(k.unit)}" style="min-width:60px"></td></tr>`
        )
        .join('')}
      </tbody></table></div>
      <div class="field section"><label for="examples">Эталонные примеры: по одному в строке, «входные данные => правильный ответ»</label>
        <textarea id="examples" name="examples" rows="6" placeholder="Например: Сахар 10 кг: заказ 8 меш. по 900 ₽; в накладной нет => недовоз"></textarea>
        <p class="small muted" style="margin:.3rem 0 0">Платформа случайно скроет 30% примеров от исполнителя. Деньги выйдут из эскроу, только если решение верно ответит не меньше чем на 90% скрытых примеров. Оставьте поле пустым, чтобы принимать только по KPI.</p></div>
      <p class="small muted" id="commissionNote"></p>
      <button class="btn sun lg" type="submit">Создать пилот</button>
    </form>
  </div>`;
  const amount = document.getElementById('amount');
  const note = () => {
    const a = Number(amount.value) || 0;
    const c = Math.round(a * state.config.commissionRate);
    document.getElementById('commissionNote').textContent = `После приёмки из эскроу: исполнителю ${rub(a - c)}, комиссия платформы ${Math.round(
      state.config.commissionRate * 100
    )}% — ${rub(c)}. Для бизнеса сумма не меняется.`;
  };
  amount.oninput = note;
  note();
  // для сверки накладных подставляем готовый эталон «Хлебного двора»
  if (r.scenarioKey === 'documents' || (r.brief.tags || []).includes('распознавание документов') || /свер|накладн/i.test(r.brief.title || '')) {
    api('/reference-templates/documents')
      .then((tpl) => {
        const ta = document.getElementById('examples');
        if (ta && !ta.value) ta.value = tpl.examples.map((x) => `${x.input} => ${x.expected}`).join('\n');
      })
      .catch(() => {});
  }
  document.getElementById('pf').scrollIntoView({ behavior: 'smooth' });
  document.getElementById('createPilot').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const kpis = r.kpis.map((_, i) => ({
      name: f.get(`k${i}name`),
      baseline: Number(f.get(`k${i}base`)),
      target: Number(f.get(`k${i}target`)),
      unit: f.get(`k${i}unit`),
    }));
    const examples = String(f.get('examples') || '')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const at = line.lastIndexOf('=>');
        return at < 0 ? { input: line, expected: '' } : { input: line.slice(0, at).trim(), expected: line.slice(at + 2).trim() };
      });
    busy(e.submitter, true, 'Создаём…');
    try {
      const p = await api('/pilots', {
        method: 'POST',
        body: { diagnosticId: s.id, executorId: executor.id, title: f.get('title'), amount: Number(f.get('amount')), durationDays: Number(f.get('durationDays')), kpis, examples },
      });
      toast('Пилот создан');
      location.hash = `#/pilot/${p.id}`;
    } catch (err) {
      toast(err.message, true);
      busy(e.submitter, false);
    }
  };
}

// ---------- пилоты ----------
const FLOW = ['created', 'paid_escrow', 'in_progress', 'submitted', 'accepted'];
const LABELS = { created: 'Создан', paid_escrow: 'Оплачен в эскроу', in_progress: 'В работе', submitted: 'Сдан', accepted: 'Принят', disputed: 'Спор', refunded: 'Возврат', cancelled: 'Отменён' };

function statusBadge(p) {
  const cls = { accepted: 'ok', disputed: 'bad', refunded: 'bad', cancelled: 'bad', submitted: 'warn' }[p.status] || '';
  return `<span class="badge ${cls}">${esc(p.statusLabel || LABELS[p.status])}</span>`;
}

async function viewPilots() {
  const list = await api('/pilots');
  render(`
  <div class="row"><h1 style="margin:0">Пилоты</h1><span class="spacer"></span><a class="btn sun" href="#/diagnostic">Новый пилот через диагностику</a></div>
  <div class="grid grid-2 section" style="margin-top:1rem">
  ${list
    .map(
      (p) => `<a class="card" href="#/pilot/${p.id}" style="text-decoration:none;color:inherit">
      <div class="row"><b>${esc(p.title)}</b><span class="spacer"></span>${statusBadge(p)}</div>
      <div class="small muted">${esc(p.clientName)} → ${esc(p.executor?.name || '')}</div>
      <div class="small">${rub(p.amount)} · ${p.durationDays} дн. · KPI ${p.kpiSummary.met}/${p.kpiSummary.total}</div>
    </a>`
    )
    .join('')}
  </div>`);
}

async function viewPilot(id) {
  const p = await api(`/pilots/${id}`);
  const isBad = ['disputed', 'refunded', 'cancelled'].includes(p.status);
  const idx = FLOW.indexOf(p.status);
  const steps = FLOW.map((st, i) => {
    let cls = '';
    if (isBad) cls = i <= 3 ? 'done' : '';
    else if (i < idx) cls = 'done';
    else if (i === idx) cls = p.status === 'accepted' ? 'done now' : 'now';
    return `<div class="st ${cls}">${LABELS[st]}</div>`;
  });
  if (isBad) steps[4] = `<div class="st bad">${LABELS[p.status]}</div>`;
  else steps.push('<div class="st">или спор</div>');

  const closedNoPay = ['refunded', 'cancelled'].includes(p.status);
  const commission = closedNoPay ? 0 : p.commission ?? Math.round(p.amount * p.commissionRate);
  const payoutLabel = closedNoPay
    ? (p.status === 'refunded' ? `возвращено бизнесу: ${rub(p.amount)}` : 'оплаты не было')
    : p.payout === null ? 'исполнитель получит' : 'выплачено исполнителю';
  render(`
  <a class="btn ghost" href="#/pilots">← Все пилоты</a>
  <div class="row"><h1 style="margin:0">${esc(p.title)}</h1><span class="spacer"></span>${statusBadge(p)}</div>
  <p class="muted">${esc(p.clientName)} → <a href="#/executor/${p.executorId}">${esc(p.executor?.name)}</a> · срок ${p.durationDays} дн.${
    p.deadline ? ` · дедлайн ${new Date(p.deadline).toLocaleDateString('ru-RU')}` : ''
  }</p>
  ${p.hypothesis ? `<div class="hypothesis" style="font-size:1.05rem">${esc(p.hypothesis)}</div>` : ''}
  <div class="stepper section" style="margin-top:1rem" aria-label="Статус пилота">${steps.join('')}</div>

  <div class="money section" style="margin-top:1rem">
    <div class="stat"><b>${rub(p.amount)}</b><span>сумма пилота</span></div>
    <div class="stat"><b>${rub(p.escrowBalance)}</b><span>удерживается в эскроу</span></div>
    <div class="stat"><b>${rub(commission)}</b><span>комиссия ${Math.round(p.commissionRate * 100)}%${closedNoPay ? ' (не удерживалась)' : p.commission === null ? ' (после приёмки)' : ''}</span></div>
    <div class="stat"><b>${rub(closedNoPay ? 0 : p.payout ?? p.amount - commission)}</b><span>${payoutLabel}</span></div>
  </div>

  ${['created','paid_escrow','in_progress'].includes(p.status) ? `<div class="card soft row section"><div><h3>Данные для пилота</h3>Согласуйте примеры, правила и способ проверки с исполнителем.</div>
  <span class="spacer"></span><a class="btn" href="#/setup/pilot/${id}">Подготовить данные</a></div>` : ''}
  <div id="actions" class="section"></div>
  ${referenceCard(p)}
  <div id="pilotAgents" class="section"></div>

  <div class="grid grid-2 section">
    <div class="card"><h3>KPI</h3>${kpiTable(p.kpiSummary.kpis, true)}
      ${p.report ? `<p class="small"><b>Отчёт исполнителя:</b> ${esc(p.report)}</p>` : ''}
      ${p.dispute ? `<p class="small"><b>Причина спора:</b> ${esc(p.dispute.reason)}</p>` : ''}
      ${p.review?.text ? `<p class="small"><span class="stars">${stars(p.review.stars)}</span> «${esc(p.review.text)}»</p>` : ''}
    </div>
    <div class="card"><h3>История</h3><ul class="timeline">${p.history
      .map((h) => `<li><b>${esc(LABELS[h.status])}</b> <span class="muted small">${date(h.at)}</span><br><span class="small">${esc(h.note)}</span></li>`)
      .join('')}</ul>
      ${p.ledger.length ? `<h3 style="margin-top:1rem">Движение денег (имитация)</h3><div class="table-wrap"><table><tbody>${p.ledger
        .map((l) => `<tr><td class="small">${esc(l.note)}</td><td style="white-space:nowrap"><b>${rub(l.amount)}</b></td></tr>`)
        .join('')}</tbody></table></div>` : ''}
    </div>
  </div>`);
  renderActions(p);
  const cur = document.querySelector('.stepper .now, .stepper .bad');
  if (cur) cur.parentElement.scrollLeft = cur.offsetLeft - 16; // текущий шаг виден и на телефоне
  if (window.renderPilotAgents) window.renderPilotAgents(p);
}

// Эталон: что видит исполнитель до сдачи и чем закончилась проверка на скрытых примерах
function referenceCard(p) {
  const ref = p.reference;
  if (!ref) return '';
  const res = ref.result;
  const head = res
    ? `<p>${res.passed ? '<span class="badge ok">Проверка пройдена</span>' : '<span class="badge bad">Проверка не пройдена</span>'} На скрытых примерах решение ответило верно на ${res.correct} из ${res.total} (порог ${Math.round(res.minAccuracy * 100)}%).</p>`
    : `<p class="small muted">Всего ${ref.total} примеров. ${ref.open.length} открыты исполнителю с ответами. ${ref.hiddenCount} скрыты: исполнитель их не видит, бизнес прогонит на них решение после сдачи. Порог — ${Math.round(ref.minAccuracy * 100)}% верных ответов.</p>`;
  const rows = res
    ? `<div class="table-wrap"><table><thead><tr><th>Скрытый пример</th><th>Ответ решения</th><th>Эталон</th></tr></thead><tbody>${res.rows
        .map((r) => {
          const ex = ref.hidden.find((x) => x.id === r.id);
          return `<tr><td class="small">${esc(ex ? ex.input : r.id)}</td><td>${r.correct ? '✓' : '✗'} ${esc(r.answer)}</td><td>${esc(r.expected)}</td></tr>`;
        })
        .join('')}</tbody></table></div>`
    : '';
  return `<div class="card section"><h3>Приёмка по эталону</h3>${head}${rows}
    <details><summary class="small">Открытые примеры (${ref.open.length})</summary><ul class="clean small">${ref.open
      .map((x) => `<li>${esc(x.input)} → <b>${esc(x.expected)}</b></li>`)
      .join('')}</ul></details></div>`;
}

// Демо-«решение» исполнителя для сверки накладных: сравнивает количество и цену в строке
function demoSolve(input) {
  if (/в заказе нет/i.test(input)) return 'лишняя позиция';
  if (/в накладной нет/i.test(input)) return 'недовоз';
  const m = String(input).match(/заказ (\d+) \S+ по (\d+) ₽; в накладной (\d+) \S+ по (\d+) ₽/);
  if (!m) return '';
  const [oq, op, iq, ip] = m.slice(1).map(Number);
  if (iq < oq) return 'недовоз';
  if (ip > op) return 'переплата';
  return 'совпадает';
}

function renderActions(p) {
  const box = document.getElementById('actions');
  const act = async (action, body, btn) => {
    busy(btn, true);
    try {
      await api(`/pilots/${p.id}/${action}`, { method: 'POST', body: body || {} });
      await viewPilot(p.id);
      const msg = {
        pay: 'Деньги зарезервированы в эскроу (имитация)',
        start: 'Исполнитель приступил к работе',
        submit: 'Результат сдан на приёмку',
        accept: 'Пилот принят! Кейс опубликован в профиле исполнителя',
        dispute: 'Спор открыт, деньги остаются в эскроу',
        resolve_accept: 'Спор решён в пользу исполнителя',
        resolve_refund: 'Деньги возвращены бизнесу',
        cancel: 'Пилот отменён',
      }[action];
      toast(msg);
    } catch (e) {
      toast(e.message, true);
      busy(btn, false);
    }
  };
  const html = {
    created: `<div class="card"><div class="role">Шаг бизнеса</div><h3>Внесите сумму в эскроу</h3>
      <p class="small muted">Деньги резервируются на эскроу-счёте банка-партнёра и не уходят исполнителю до приёмки по KPI. В прототипе оплата имитируется — реального списания нет.</p>
      <div class="row"><button class="btn sun lg" data-a="pay">Оплатить ${rub(p.amount)} в эскроу (имитация)</button><button class="btn danger" data-a="cancel">Отменить</button></div></div>`,
    paid_escrow: `<div class="card"><div class="role">Шаг исполнителя</div><h3>Деньги в эскроу — можно начинать</h3>
      <p class="small muted">Исполнитель видит, что оплата гарантирована, и стартует работу.</p>
      <button class="btn lg" data-a="start">Исполнитель: начать работу</button></div>`,
    in_progress: `<div class="card"><div class="role">Шаг исполнителя</div><h3>Сдать результат с фактическими KPI</h3>
      <form id="submitForm">
        <div class="grid grid-3">${p.kpis
          .map((k, i) => `<div class="field"><label for="a${i}">${esc(k.name)} (цель ${num(k.target)} ${esc(k.unit)})</label><input id="a${i}" name="a${i}" type="number" step="any" required></div>`)
          .join('')}</div>
        <div class="field"><label for="rep">Короткий отчёт</label><textarea id="rep" name="report" maxlength="2000" placeholder="Что сделано, как измеряли"></textarea></div>
        <div class="row"><button class="btn lg" type="submit">Сдать на приёмку</button><button class="btn ghost" type="button" id="fillDemo">Заполнить примером (демо)</button></div>
      </form></div>`,
    submitted: p.reference && !p.reference.result ? `<div class="card"><div class="role">Шаг бизнеса</div><h3>Проверьте решение на скрытых примерах</h3>
      <p class="small muted">Исполнитель не видел эти примеры (${p.reference.hidden.length} шт.). Прогоните на них сданное решение и внесите его ответы. Платформа сравнит их с вашим эталоном, проверка проводится один раз.</p>
      <form id="checkForm">${p.reference.hidden
        .map((x) => `<div class="field"><label for="h_${x.id}">${esc(x.input)}</label><select id="h_${x.id}" name="${x.id}" required><option value="">Ответ решения…</option>${p.reference.labels
          .map((l) => `<option>${esc(l)}</option>`)
          .join('')}</select></div>`)
        .join('')}
        <div class="row"><button class="btn sun lg" type="submit">Проверить</button><button class="btn ghost" type="button" id="runDemo">Прогнать решение исполнителя (демо)</button><button class="btn danger" type="button" id="disputeToggle">Открыть спор</button></div>
      </form>
      <div id="disputeBox" hidden class="section" style="margin-top:1rem"><div class="field"><label for="reason">Причина спора</label><textarea id="reason" maxlength="1000"></textarea></div>
      <button class="btn danger" id="disputeBtn">Отправить спор</button></div></div>`
    : p.reference && !p.reference.result.passed ? `<div class="card"><div class="role">Шаг бизнеса</div><h3>Решение не прошло проверку</h3>
      <p>Деньги остаются в эскроу. Откройте спор: арбитраж платформы сверит результат с эталоном.</p>
      <div class="row"><button class="btn danger" id="disputeToggle">Открыть спор</button></div>
      <div id="disputeBox" hidden class="section" style="margin-top:1rem"><div class="field"><label for="reason">Причина спора</label><textarea id="reason" maxlength="1000">Решение ошиблось на скрытых эталонных примерах</textarea></div>
      <button class="btn danger" id="disputeBtn">Отправить спор</button></div></div>`
    : `<div class="card"><div class="role">Шаг бизнеса</div><h3>Приёмка по KPI</h3>
      <p>${p.kpiSummary.allMet ? '<span class="badge ok">Все KPI достигнуты</span> Рекомендуем принять пилот.' : `<span class="badge warn">KPI выполнено ${p.kpiSummary.met} из ${p.kpiSummary.total}</span> Можно принять или открыть спор.`}</p>
      <div class="field"><label>Оценка исполнителя (видна в кейсе, в репутацию не входит)</label><div class="star-input" id="stars">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-s="${n}" class="on" aria-label="${n} из 5">★</button>`).join('')}</div></div>
      <div class="field"><label for="review">Отзыв (станет частью кейса)</label><textarea id="review" maxlength="500" placeholder="Что изменилось в бизнесе"></textarea></div>
      <div class="row"><button class="btn sun lg" id="acceptBtn">Принять и выпустить деньги из эскроу</button><button class="btn danger" id="disputeToggle">Открыть спор</button></div>
      <div id="disputeBox" hidden class="section" style="margin-top:1rem"><div class="field"><label for="reason">Причина спора</label><textarea id="reason" maxlength="1000" placeholder="Какой KPI не достигнут и почему вы не согласны"></textarea></div>
      <button class="btn danger" id="disputeBtn">Отправить спор</button></div></div>`,
    disputed: `<div class="card"><div class="role">Арбитраж платформы</div><h3>Спор: деньги заморожены в эскроу</h3>
      <p class="small muted">Модератор сверяет KPI с данными учётной системы и отчётом исполнителя. В демо решение принимается вручную.</p>
      <div class="row"><button class="btn" data-a="resolve_accept">Решить в пользу исполнителя</button><button class="btn danger" data-a="resolve_refund">Вернуть деньги бизнесу</button></div></div>`,
    accepted: `<div class="banner">✓ Пилот принят. Исполнитель получил ${rub(p.payout)}, платформа удержала комиссию ${rub(p.commission)}. Результат опубликован как <a href="#/executor/${p.executorId}">подтверждённый кейс</a>.</div>`,
    refunded: `<div class="banner" style="background:#f8e0db;color:var(--danger)">Деньги возвращены бизнесу из эскроу.</div>`,
    cancelled: `<div class="banner" style="background:#eee;color:var(--muted)">Пилот отменён до оплаты.</div>`,
  }[p.status];
  box.innerHTML = html || '';

  box.querySelectorAll('[data-a]').forEach((b) => (b.onclick = () => act(b.dataset.a, {}, b)));

  const sf = document.getElementById('submitForm');
  if (sf) {
    document.getElementById('fillDemo').onclick = () => {
      p.kpis.forEach((k, i) => {
        // демо: исполнитель чуть перевыполняет цель
        const better = k.target < k.baseline ? k.target - Math.abs(k.baseline - k.target) * 0.1 : k.target + Math.abs(k.target - k.baseline) * 0.1;
        document.getElementById(`a${i}`).value = Math.round(Math.max(0, better) * 10) / 10;
      });
      document.getElementById('rep').value = 'Модель запущена на всех точках, данные сверены с учётной системой за последние 2 недели пилота.';
    };
    sf.onsubmit = (e) => {
      e.preventDefault();
      const f = new FormData(sf);
      const kpiActuals = p.kpis.map((_, i) => f.get(`a${i}`));
      act('submit', { kpiActuals, report: f.get('report') }, e.submitter);
    };
  }
  const cf = document.getElementById('checkForm');
  if (cf) {
    document.getElementById('runDemo').onclick = () =>
      p.reference.hidden.forEach((x) => (document.getElementById(`h_${x.id}`).value = demoSolve(x.input)));
    cf.onsubmit = async (e) => {
      e.preventDefault();
      const answers = Object.fromEntries(p.reference.hidden.map((x) => [x.id, document.getElementById(`h_${x.id}`).value]));
      busy(e.submitter, true, 'Проверяем…');
      try {
        const res = await api(`/pilots/${p.id}/check`, { method: 'POST', body: { answers } });
        await viewPilot(p.id);
        toast(res.reference.result.passed ? 'Проверка пройдена: можно принимать пилот' : 'Решение не прошло проверку', !res.reference.result.passed);
      } catch (err) {
        toast(err.message, true);
        busy(e.submitter, false);
      }
    };
  }
  const dt = document.getElementById('disputeToggle');
  if (dt && !document.getElementById('stars')) {
    dt.onclick = () => (document.getElementById('disputeBox').hidden = false);
    document.getElementById('disputeBtn').onclick = (e) => {
      const reason = document.getElementById('reason').value.trim();
      if (!reason) return toast('Опишите причину спора', true);
      act('dispute', { reason }, e.currentTarget);
    };
  }
  const starsBox = document.getElementById('stars');
  if (starsBox) {
    let val = 5;
    starsBox.querySelectorAll('button').forEach(
      (b) =>
        (b.onclick = () => {
          val = Number(b.dataset.s);
          starsBox.querySelectorAll('button').forEach((x) => x.classList.toggle('on', Number(x.dataset.s) <= val));
        })
    );
    document.getElementById('acceptBtn').onclick = (e) => act('accept', { stars: val, review: document.getElementById('review').value }, e.currentTarget);
    document.getElementById('disputeToggle').onclick = () => (document.getElementById('disputeBox').hidden = false);
    document.getElementById('disputeBtn').onclick = (e) => {
      const reason = document.getElementById('reason').value.trim();
      if (!reason) return toast('Опишите причину спора', true);
      act('dispute', { reason }, e.currentTarget);
    };
  }
}

// ---------- запуск ----------
async function init() {
  try {
    state.config = await api('/config');
  } catch {
    state.config = { aiMode: 'demo', commissionRate: 0.12, minQuestions: 6, maxQuestions: 8 };
  }
  const badge = document.getElementById('aiBadge');
  badge.textContent = state.config.aiMode === 'gigachat' ? `GigaChat · ${state.config.model}` : 'AI: демо-режим';
  badge.classList.toggle('live', state.config.aiMode === 'gigachat');
  document.getElementById('resetBtn').onclick = async () => {
    if (!confirm('Сбросить все данные к исходным сидам?')) return;
    await api('/reset', { method: 'POST' });
    Setup.clear();
    toast('Демо-данные восстановлены');
    location.hash = '#/';
    router();
  };
  window.addEventListener('hashchange', router);
  router();
}
window.addEventListener('DOMContentLoaded', init, {once:true});
