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
  // сайт обновился, пока вкладка была открыта, — при следующем переходе перезагрузим страницу
  const ver = res.headers.get('x-app-version');
  if (ver) {
    if (!state.appVersion) state.appVersion = ver;
    else if (ver !== state.appVersion) state.staleVersion = true;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Ошибка ${res.status}`);
    err.status = res.status;
    err.data = data; // например { needVerify: true, email } или { retryIn: 42 }
    throw err;
  }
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
  [/^\/home$/, viewHome],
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

const AUTH_SECTIONS = new Set(['login', 'register', 'verify', 'forgot', 'reset']);
const PUBLIC_SECTIONS = new Set(['', 'home', ...AUTH_SECTIONS]);

async function router() {
  if (state.staleVersion) {
    location.reload();
    return;
  }
  const path = location.hash.replace(/^#/, '') || '/';
  const section = path.split('/')[1] || '';
  document.body.classList.toggle('is-landing', section === '' || section === 'home');
  document.body.classList.toggle('is-authpage', AUTH_SECTIONS.has(section));
  // без входа открыты только лендинг, вход и регистрация; остальное — после входа
  if (!state.user && !PUBLIC_SECTIONS.has(section)) {
    sessionStorage.setItem('kdNext', path);
    location.replace('#/register');
    return;
  }
  if (section === '' || section === 'home') sessionStorage.removeItem('kdNext'); // ушёл на главную — цель забыта
  if (typeof shellBeforeRoute === 'function' && shellBeforeRoute(path)) return; // кабинет перенаправил
  document.querySelectorAll('[data-nav]').forEach((a) => {
    const map = { setup: 'diagnostic', report: 'diagnostic', onepager: 'diagnostic', match: 'executors', executor: 'executors', pilot: 'pilots', register: 'login' };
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
      if (typeof shellAfterRoute === 'function') shellAfterRoute(path);
      return;
    }
  }
  render(`<div class="card empty"><h2>Страница не найдена</h2><a class="btn" href="#/">На главную</a></div>`);
}

// ---------- главная (лендинг по макету) ----------
const HOW_STEPS = [
  {
    title: 'Опишите задачу',
    sub: 'Обычный чат вместо технического задания.',
    text: 'Расскажите своими словами, что хотите упростить, или заполните короткую анкету и приложите документы. Помощник задаст пару вопросов и составит описание проекта: проблему, задачи, KPI, бюджет и срок.',
    cta: ['Описать задачу', '#/assistant/new'],
    art: `<div class="slide-art chat-art" aria-hidden="true">
      <p class="b ai">Какую работу хотите упростить?</p>
      <p class="b me">Заявки из мессенджеров теряются</p>
      <p class="b ai">Сколько заявок в месяц и сколько теряется?</p>
      <p class="b me">≈40, теряем 5</p>
    </div>`,
  },
  {
    title: 'Найдите специалиста',
    sub: 'Стажёры и сотрудники под вашу задачу.',
    text: 'Опишите, кто нужен, — помощник составит стажировку или вакансию и сразу покажет подходящие резюме с процентом совпадения. Контакты кандидата откроются, когда он примет приглашение.',
    cta: ['Найти стажёра', '#/hire'],
    art: `<div class="slide-art chat-art" aria-hidden="true">
      <p class="b me">Нужен студент на соцсети и отзывы</p>
      <p class="b ai">Стажёр по SMM · 8 недель · оплачиваемая</p>
      <p class="b ai">Подходят 4 кандидата, лучший — 92%</p>
    </div>`,
  },
  {
    title: 'Внедрите под ключ',
    sub: 'Пилот с KPI и приёмкой результата.',
    text: 'Если нужна регулярная работа в ваших системах, платформа подберёт исполнителя под проект. Деньги лежат в эскроу, а работу принимают по KPI из описания проекта.',
    cta: ['Описать задачу', '#/assistant/new'],
    art: `<div class="slide-art kpi-art k3" aria-hidden="true">
      <div class="k head"><span>KPI пилота</span><span>было</span><span>цель</span></div>
      <div class="k"><span>Потерянные заявки</span><span>5</span><span class="ok">0</span></div>
      <div class="k"><span>Ответ клиенту</span><span>2 ч</span><span class="ok">5 мин</span></div>
      <div class="k"><span>Заявки в CRM</span><span>—</span><span class="ok">100%</span></div>
    </div>`,
  },
];

const HOME_FLOW = [
  ['Помощник', '#/assistant/new'],
  ['Подбор исполнителя', '#/executors'],
  ['Пилот с KPI', ''],
  ['Приёмка результата', ''],
];

// Лендинг по финальным макетам: первый экран + примеры задач и четыре шага; голубое стекло завершает страницу
const HOME_EXAMPLES = ['Сверять накладные с заказами', 'Разбирать заявки из мессенджеров', 'Отвечать на типовые вопросы клиентов'];
const HOME_FLOW_TEXT = [
  'Опишите задачу своими словами — помощник задаст пару вопросов, найдёт цены и предложит варианты с расчётом.',
  'Для этапа, где нужен человек, платформа подберёт исполнителя или специалиста и объяснит выбор.',
  'Небольшой запуск на ваших данных с измеримыми целями — до того, как внедрять целиком.',
  'Результат сверяют с целями пилота; подтверждённый результат виден в проекте.',
];
async function viewHome() {
  render(`
  <section class="hero2">
    <video class="bgv" data-bgv="/video/hero.mp4" muted loop playsinline preload="none" aria-hidden="true" tabindex="-1"></video>
    <div class="hero2-text">
      <p class="eyebrow">Платформа для действующего бизнеса</p>
      <h1>Автоматизируйте рутинные задачи</h1>
      <p class="lead">Опишите задачу в чате — помощник предложит варианты решения с расчётом и составит план.</p>
      <div class="row">
        <a class="btn lg" href="#/assistant/new">Описать задачу</a>
        <a class="btn ghost" href="#/calc">Посчитать потери →</a>
      </div>
    </div>
    <div class="how2" id="how">
      <p class="eyebrow">Как это работает</p>
      <ol>
        ${HOW_STEPS.map((st, i) => `<li><button type="button" class="how-step${i === 0 ? ' on' : ''}" data-step="${i}" aria-controls="howSlides">
          <span class="n">${i + 1}</span><b>${esc(st.title)}</b><span class="sub">${esc(st.sub)}</span></button></li>`).join('')}
      </ol>
    </div>
  </section>

  <section class="lp2-ex" aria-labelledby="exTitle">
    <p class="eyebrow">Примеры задач</p>
    <h2 id="exTitle">Что можно автоматизировать</h2>
    <div class="lp2-ex-row">${HOME_EXAMPLES.map((t) => `<a href="#/assistant/new" data-ask="${esc(t)}">${esc(t)}</a>`).join('')}</div>
  </section>

  <section class="lp2-flow" id="howSlides" aria-labelledby="flowTitle">
    <h2 id="flowTitle">От задачи до результата</h2>
    <ol class="lp2-steps">
      ${HOME_FLOW.map(([t, href], i) => `<li><details><summary><span class="n">${i + 1}</span>${esc(t)}</summary><p>${esc(HOME_FLOW_TEXT[i] || '')}${href ? ` <a href="${href}">Перейти →</a>` : ''}</p></details></li>`).join('')}
    </ol>
  </section>

  <section class="cta-band" aria-labelledby="ctaTitle">
    <video class="bgv" data-bgv="/video/band.mp4" muted loop playsinline preload="none" aria-hidden="true" tabindex="-1"></video>
    <span class="shine-glow" aria-hidden="true"></span>
    <h2 id="ctaTitle">Начните с одной задачи</h2>
    <p>Разберём, где ИИ может помочь, и предложим первый шаг.</p>
    <a class="cta-btn" href="#/assistant/new">Описать задачу помощнику
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></svg></a>
  </section>`);
  // пример задачи — сразу в поле Помощника (после входа, если он нужен)
  document.querySelectorAll('[data-ask]').forEach((a) => (a.onclick = () => sessionStorage.setItem('kdAsk', a.dataset.ask)));
  // шаги «Как это работает» ведут к четырём шагам ниже
  document.querySelectorAll('.how-step').forEach((b) => (b.onclick = () => document.getElementById('howSlides')?.scrollIntoView({ behavior: 'smooth', block: 'center' })));
  initReveal();
}



// Блоки с классом .reveal получают .in-view, когда появляются на экране (анимация плашек).
function initReveal() {
  const els = document.querySelectorAll('#app .reveal');
  if (!('IntersectionObserver' in window)) return els.forEach((el) => el.classList.add('in-view'));
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      if (e.isIntersecting) {
        e.target.classList.add('in-view');
        io.unobserve(e.target);
      }
    });
  }, { threshold: 0.25 });
  els.forEach((el) => io.observe(el));
}

// Шаги в карточке первого экрана и вкладки над слайдами переключают одну карусель.
function initHowSlides() {
  const track = document.getElementById('slidesTrack');
  if (!track) return;
  const total = HOW_STEPS.length;
  let current = 0;
  const mark = (i) => {
    current = i;
    document.querySelectorAll('.how-step, .slides-tab').forEach((b) => {
      const on = Number(b.dataset.step) === i;
      b.classList.toggle('on', on);
      if (b.classList.contains('slides-tab')) b.setAttribute('aria-selected', String(on));
    });
  };
  const go = (i, smooth = true) => {
    const n = (i + total) % total;
    track.scrollTo({ left: n * track.clientWidth, behavior: smooth ? 'smooth' : 'auto' });
    mark(n);
  };
  document.querySelectorAll('.how-step').forEach((b) => {
    b.onclick = () => {
      // слайд переключаем сразу, плавно прокручиваем только страницу:
      // две плавные прокрутки одновременно Chrome не выполняет
      go(Number(b.dataset.step), false);
      scrollToHow();
    };
  });
  document.querySelectorAll('.slides-tab').forEach((b) => (b.onclick = () => go(Number(b.dataset.step))));
  document.querySelectorAll('.slides-arrow').forEach((b) => (b.onclick = () => go(current + Number(b.dataset.dir))));
  // свайп пальцем — подсвечиваем шаг, на котором остановились
  let t;
  track.addEventListener(
    'scroll',
    () => {
      clearTimeout(t);
      t = setTimeout(() => mark(Math.round(track.scrollLeft / Math.max(1, track.clientWidth))), 80);
    },
    { passive: true },
  );
  track.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') go(current + 1);
    if (e.key === 'ArrowLeft') go(current - 1);
  });
}

function scrollToHow() {
  const el = document.getElementById('howSlides');
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ---------- диагностика ----------
function viewDiagnosticStart() {
  render(`
  <div class="card" style="max-width:640px;margin:0 auto">
    <p class="eyebrow">Шаг 1 из 2 · Опрос</p>
    <h1>Какую работу хотите упростить?</h1>
    <p>Сначала 6 вопросов о процессе и ещё 2 по желанию. Достаточно примерных цифр. Можно ответить «не знаю». Затем вы получите список данных для проверки решения.</p>
    <p class="muted small">Ответы сохраняются на сервере платформы. Используйте условное название компании, не вводите пароли, данные клиентов и коммерческие тайны.</p>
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
        <button class="btn ghost" type="button" id="demoFill">Заполнить примером</button>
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
        <div class="bubble ai">Здравствуйте! Я диагност платформы «К делу». Задам несколько вопросов, чтобы найти, где ваш бизнес теряет деньги и время. Отвечайте как удобно — цифры можно примерно.</div>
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
            <button class="btn ghost" type="button" id="demoAnswer" ${thinking ? 'disabled' : ''}>Подставить пример</button>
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
        draw(state.config.aiMode !== 'demo' ? 'Формулирую следующий вопрос…' : 'Думаю…');
        try {
          s = await api(`/diagnostics/${id}/answer`, { method: 'POST', body: { answer } });
        } catch (err) {
          toast(err.message, true);
          try {
            s = await api(`/diagnostics/${id}`);
          } catch {
            // диагностику сбросили или удалили — предлагаем начать заново
            render(`<div class="card empty"><h2>Диагностика не найдена</h2><p>Возможно, данные были сброшены.</p><a class="btn sun" href="#/assistant/new">Начать новую диагностику</a></div>`);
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
        draw(state.config.aiMode !== 'demo' ? 'Собираю боль, гипотезу, KPI и бриф…' : 'Собираю боль, гипотезу, KPI и бриф…');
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
  <div class="row"><h1 style="margin:0">Результат диагностики</h1></div>
  <p class="muted">${[s.business.company,s.business.city,r.industry].filter(Boolean).map(esc).join(" · ")}</p>

  <div class="card soft row no-print">
    <div><p class="eyebrow">Шаг 2 из 2</p><h3>Подготовьте примеры для проверки</h3>
      <p class="small muted">Уточните источник, правила работы и результат, который примет сотрудник.</p></div>
    <span class="spacer"></span><a class="btn" href="#/setup/report/${id}">Подготовить данные</a>
    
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
function execCard(e, extra = '') {
  return `<div class="card exec-card">
    <div class="exec-head"><div class="avatar">${esc(initials(e.name))}</div>
      <div><a href="#/executor/${e.id}"><b>${esc(e.name)}</b></a>
        <div class="small muted">${esc(e.type)} · ${esc(e.city)}${e.remote ? ' · удалённо' : ''}</div></div>
      <span class="spacer"></span>
      ${e.verified ? '<span class="badge ok" title="Профиль проверен">✓ проверен</span>' : '<span class="badge warn">новый</span>'}
    </div>
    <div class="small"><span class="stars" aria-label="Рейтинг ${e.rating}">${stars(e.rating)}</span> <b>${Number(e.rating).toFixed(1)}</b>
      <span class="muted">· ${e.reviews} отзывов · ${e.casesCount} кейс(ов) · от ${rub(e.priceFrom)}</span></div>
    <p class="small muted" style="margin:0">${esc(e.about)}</p>
    ${extra}
  </div>`;
}

async function viewExecutors() {
  const list = await api('/executors');
  const tags = [...new Set(list.flatMap((e) => e.tags))].sort();
  const ico = (n) => (typeof icon === 'function' ? icon(n) : '');
  const rubFrom = (n) => (n ? `от ${Math.round(n).toLocaleString('ru-RU')} ₽` : '');
  const reviews = (n) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'отзыв' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'отзыва' : 'отзывов'}`;
  // компактная карточка каталога: имя, город, рейтинг с отзывами, цена, описание — без аватаров, тегов и счётчиков кейсов
  const card = (e) => `<a class="ex2" href="#/executor/${esc(e.id)}">
    <span class="ex2-top">
      <span class="ex2-name"><b>${esc(e.name)}</b>${e.verified ? `<span class="ex2-ok" title="Профиль проверен платформой" aria-label="Проверен">${ico('check')}</span>` : ''}</span>
      <small>${esc(e.city || e.region || '')}</small>
      <span class="ex2-meta"><small>${e.reviews ? `${String(e.rating).replace('.', ',')} · ${reviews(e.reviews)}` : 'Пока без отзывов'}</small><b>${esc(rubFrom(e.priceFrom))}</b></span>
    </span>
    <span class="ex2-about">${esc(e.about || '')}</span>
  </a>`;
  const draw = (filter = '') => {
    const f = filter.toLowerCase();
    const shown = list.filter((e) => !f || [e.name, e.city, e.about, ...e.tags].join(' ').toLowerCase().includes(f));
    document.getElementById('execList').innerHTML = shown.length
      ? shown.map(card).join('')
      : list.length
        ? '<p class="hr2-empty">Никого не нашли — попробуйте другой запрос.</p>'
        : '<p class="hr2-empty">Исполнители появятся в каталоге после регистрации и проверки платформой.</p>';
  };
  render(`<div class="ex2-page">
    <p class="ex2-cap">Помогают внедрять ИИ. Рейтинг основан на принятых пилотах.</p>
    <div class="ex2-bar">
      <label class="ex2-search">${ico('search')}<input id="q" type="search" placeholder="Поиск по задаче, имени или городу" aria-label="Поиск исполнителей"></label>
      ${tags.length ? `<button type="button" class="btn secondary ex2-fbtn" id="exFilters" aria-expanded="false">${ico('filters')}Фильтры</button>` : ''}
      <a class="btn" href="#/assistant/new">Подобрать под мою задачу</a>
    </div>
    <div class="ex2-tags" id="exTags" hidden>${tags.map((t) => `<button type="button" class="tag" data-tag="${esc(t)}">${esc(t)}</button>`).join('')}</div>
    <div class="ex2-grid" id="execList"></div>
  </div>`);
  const q = document.getElementById('q');
  q.oninput = () => draw(q.value);
  const fb = document.getElementById('exFilters');
  if (fb)
    fb.onclick = () => {
      const box = document.getElementById('exTags');
      box.hidden = !box.hidden;
      fb.setAttribute('aria-expanded', String(!box.hidden));
    };
  document.querySelectorAll('[data-tag]').forEach((b) => (b.onclick = () => ((q.value = q.value === b.dataset.tag ? '' : b.dataset.tag), draw(q.value))));
  draw();
}

function caseCard(c) {
  return `<div class="case">
    <div class="row"><b>${esc(c.title)}</b><span class="spacer"></span><span class="badge ok">✓ подтверждён KPI</span></div>
    <div class="small muted">${esc(c.clientName)} · ${rub(c.amount)} · ${c.durationDays} дн.${c.executorName ? ` · ${esc(c.executorName)}` : ''}</div>
    <ul class="clean small">${(c.kpis || [])
      .map((k) => `<li>${esc(k.name)}: ${num(k.baseline)} → <b>${num(k.actual)}</b> ${esc(k.unit)} (цель ${num(k.target)})</li>`)
      .join('')}</ul>
    ${c.review ? `<div class="small"><span class="stars">${stars(c.stars)}</span> «${esc(c.review)}»</div>` : ''}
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
  <p class="muted">Под задачу «${esc(r.brief.title)}». Учитываем компетенции, отрасль, подтверждённые кейсы, рейтинг, регион и бюджет пилота (${rub(r.pilot.price)}).</p>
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
    busy(e.submitter, true, 'Создаём…');
    try {
      const p = await api('/pilots', {
        method: 'POST',
        body: { diagnosticId: s.id, executorId: executor.id, title: f.get('title'), amount: Number(f.get('amount')), durationDays: Number(f.get('durationDays')), kpis },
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
  <div class="row"><h1 style="margin:0">Пилоты</h1><span class="spacer"></span><a class="btn sun" href="#/assistant/new">Описать задачу помощнику</a></div>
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
      <p class="small muted">Деньги резервируются на эскроу-счёте банка-партнёра и не уходят исполнителю до приёмки по KPI. Реального списания на этом шаге нет.</p>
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
        <div class="row"><button class="btn lg" type="submit">Сдать на приёмку</button><button class="btn ghost" type="button" id="fillDemo">Заполнить примером</button></div>
      </form></div>`,
    submitted: `<div class="card"><div class="role">Шаг бизнеса</div><h3>Приёмка по KPI</h3>
      <p>${p.kpiSummary.allMet ? '<span class="badge ok">Все KPI достигнуты</span> Рекомендуем принять пилот.' : `<span class="badge warn">KPI выполнено ${p.kpiSummary.met} из ${p.kpiSummary.total}</span> Можно принять или открыть спор.`}</p>
      <div class="field"><label>Оценка исполнителя</label><div class="star-input" id="stars">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-s="${n}" class="on" aria-label="${n} из 5">★</button>`).join('')}</div></div>
      <div class="field"><label for="review">Отзыв (станет частью кейса)</label><textarea id="review" maxlength="500" placeholder="Что изменилось в бизнесе"></textarea></div>
      <div class="row"><button class="btn sun lg" id="acceptBtn">Принять и выпустить деньги из эскроу</button><button class="btn danger" id="disputeToggle">Открыть спор</button></div>
      <div id="disputeBox" hidden class="section" style="margin-top:1rem"><div class="field"><label for="reason">Причина спора</label><textarea id="reason" maxlength="1000" placeholder="Какой KPI не достигнут и почему вы не согласны"></textarea></div>
      <button class="btn danger" id="disputeBtn">Отправить спор</button></div></div>`,
    disputed: `<div class="card"><div class="role">Арбитраж платформы</div><h3>Спор: деньги заморожены в эскроу</h3>
      <p class="small muted">Модератор сверяет KPI с данными учётной системы и отчётом исполнителя. Решение о приёмке принимает владелец бизнеса.</p>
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
  const resetBtn = document.getElementById('resetBtn'); // в рабочей версии кнопки сброса нет
  if (resetBtn) resetBtn.onclick = async () => {
    if (!confirm('Сбросить все данные к исходным сидам?')) return;
    await api('/reset', { method: 'POST' });
    Setup.clear();
    toast('Данные восстановлены');
    location.hash = '#/';
    router();
  };
  // «Как это работает» в шапке лендинга — прокрутка к слайдам, с других страниц — переход на главную
  document.getElementById('howLink').onclick = (e) => {
    e.preventDefault();
    if (document.getElementById('howSlides')) return scrollToHow();
    location.hash = '#/';
    setTimeout(scrollToHow, 350);
  };
  window.addEventListener('hashchange', router);
  const onScroll = () => document.body.classList.toggle('scrolled', window.scrollY > 24);
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
  // ждём, пока станет ясно, вошёл ли пользователь (auth.js): от этого зависит шапка
  if (typeof authReady !== 'undefined') await authReady.catch(() => {});
  router();
}
window.addEventListener('DOMContentLoaded', init, {once:true});
