'use strict';
// «К делу» — вход, регистрация и кабинет. Сессия — HttpOnly-cookie, ставит сервер.
// Демо-сценарий работает и без входа; вошедшему пользователю диагностики и пилоты
// записываются в кабинет.

state.user = null;

function drawAuthLink() {
  const a = document.getElementById('authLink');
  if (!a) return;
  if (state.user) {
    a.href = '#/cabinet';
    a.textContent = state.user.name.split(' ')[0] || 'Кабинет';
    a.title = `Кабинет · ${state.user.email}`;
  } else {
    a.href = '#/login';
    a.textContent = 'Войти в кабинет';
    a.title = '';
  }
  a.dataset.nav = state.user ? 'cabinet' : 'login';
}

async function loadMe() {
  try {
    state.user = (await api('/auth/me')).user;
  } catch {
    state.user = null;
  }
  drawAuthLink();
}

const AUTH_ASIDE = `
  <aside class="how auth-aside">
    <p class="eyebrow">Зачем кабинет</p>
    <ol>
      <li><span class="n">1</span><b>Все диагностики в одном месте</b><span>Вернитесь к отчёту и одностраничнику в любой момент.</span></li>
      <li><span class="n">2</span><b>Пилоты под контролем</b><span>Статус, KPI и деньги в эскроу — без переписки в мессенджерах.</span></li>
      <li><span class="n">3</span><b>Агенты на каждой стадии</b><span>Куратор напомнит о сроках, агент масштабирования подскажет следующий шаг.</span></li>
    </ol>
  </aside>`;

function viewAuth(mode) {
  if (state.user) {
    location.hash = '#/cabinet';
    return;
  }
  const isLogin = mode === 'login';
  render(`
  <section class="auth">
    <div class="auth-main">
      <p class="eyebrow">${isLogin ? 'С возвращением' : 'Регистрация — 1 минута'}</p>
      <h1>${isLogin ? 'Войдите в кабинет' : 'Создайте кабинет'}</h1>
      <div class="tabs" role="tablist" aria-label="Вход или регистрация">
        <a role="tab" href="#/login" aria-selected="${isLogin}" class="${isLogin ? 'on' : ''}">Вход</a>
        <a role="tab" href="#/register" aria-selected="${!isLogin}" class="${!isLogin ? 'on' : ''}">Регистрация</a>
      </div>
      <form id="authForm" class="auth-form" novalidate>
        ${isLogin ? '' : `
        <fieldset class="roles">
          <legend>Кто вы</legend>
          <label class="role-opt"><input type="radio" name="role" value="business" checked>
            <span><b>Бизнес</b><small>Хочу найти, где ИИ сэкономит деньги и время</small></span></label>
          <label class="role-opt"><input type="radio" name="role" value="executor">
            <span><b>Исполнитель</b><small>Делаю ИИ-решения и хочу получать пилоты</small></span></label>
        </fieldset>
        <div class="field"><label for="name">Имя</label><input id="name" name="name" autocomplete="name" required maxlength="80" placeholder="Анна Иванова"></div>
        <div class="field"><label for="company">Компания <span class="muted small">(необязательно)</span></label><input id="company" name="company" autocomplete="organization" maxlength="120" placeholder="«Хлебный двор»"></div>`}
        <div class="field"><label for="email">Почта</label><input id="email" name="email" type="email" autocomplete="email" inputmode="email" required maxlength="254" placeholder="you@company.ru"></div>
        <div class="field">
          <label for="password">Пароль</label>
          <div class="pass">
            <input id="password" name="password" type="password" autocomplete="${isLogin ? 'current-password' : 'new-password'}" required minlength="${isLogin ? 1 : 8}" maxlength="200" ${isLogin ? '' : 'aria-describedby="passHint"'}>
            <button type="button" class="btn ghost" id="togglePass" aria-label="Показать пароль" aria-pressed="false">Показать</button>
          </div>
          ${isLogin ? '' : '<p class="small muted" id="passHint" style="margin:.35rem 0 0">Минимум 8 символов, буквы и цифра.</p>'}
        </div>
        ${isLogin ? '' : `
        <label class="check"><input type="checkbox" id="consent" name="consent">
          <span>Согласен на обработку персональных данных (152-ФЗ): имя, почта и компания нужны для кабинета, хранятся на сервере платформы и не передаются третьим лицам.</span></label>`}
        <p class="form-error" id="authError" role="alert" hidden></p>
        <button class="btn lg auth-submit" type="submit">${isLogin ? 'Войти' : 'Зарегистрироваться'}</button>
        <p class="small muted auth-alt">${isLogin
          ? 'Нет кабинета? <a href="#/register">Зарегистрируйтесь</a> — это бесплатно для бизнеса.'
          : 'Уже есть кабинет? <a href="#/login">Войдите</a>.'}</p>
        <p class="small muted">Можно и без входа: <a href="#/diagnostic">пройти диагностику</a> сразу.</p>
      </form>
    </div>
    ${AUTH_ASIDE}
  </section>`);

  const pass = document.getElementById('password');
  document.getElementById('togglePass').onclick = (e) => {
    const show = pass.type === 'password';
    pass.type = show ? 'text' : 'password';
    e.currentTarget.textContent = show ? 'Скрыть' : 'Показать';
    e.currentTarget.setAttribute('aria-pressed', String(show));
    e.currentTarget.setAttribute('aria-label', show ? 'Скрыть пароль' : 'Показать пароль');
  };
  document.getElementById(isLogin ? 'email' : 'name').focus();

  const form = document.getElementById('authForm');
  const errBox = document.getElementById('authError');
  form.onsubmit = async (e) => {
    e.preventDefault();
    errBox.hidden = true;
    const f = Object.fromEntries(new FormData(form));
    const fail = (msg, field) => {
      errBox.textContent = msg;
      errBox.hidden = false;
      if (field) document.getElementById(field)?.focus();
    };
    // быстрые проверки на клиенте; окончательные — на сервере
    if (!isLogin && String(f.name || '').trim().length < 2) return fail('Укажите имя', 'name');
    if (!/^\S+@\S+\.\S{2,}$/.test(String(f.email || '').trim())) return fail('Проверьте адрес почты', 'email');
    if (!f.password) return fail('Введите пароль', 'password');
    if (!isLogin && !document.getElementById('consent').checked) return fail('Нужно согласие на обработку персональных данных', 'consent');
    const btn = form.querySelector('.auth-submit');
    busy(btn, true, isLogin ? 'Входим…' : 'Создаём кабинет…');
    try {
      const body = isLogin
        ? { email: f.email, password: f.password }
        : { name: f.name, company: f.company, email: f.email, password: f.password, role: f.role, consent: true };
      const { user } = await api(isLogin ? '/auth/login' : '/auth/register', { method: 'POST', body });
      state.user = user;
      drawAuthLink();
      toast(isLogin ? `Здравствуйте, ${user.name}!` : 'Кабинет создан');
      location.hash = '#/cabinet';
    } catch (err) {
      busy(btn, false);
      fail(err.message);
    }
  };
}

async function viewCabinet() {
  let data;
  try {
    data = await api('/me/overview');
  } catch {
    state.user = null;
    drawAuthLink();
    location.hash = '#/login';
    return;
  }
  const { user, diagnostics, pilots } = data;
  state.user = user;
  drawAuthLink();
  const isBiz = user.role === 'business';
  const diagList = diagnostics.length
    ? `<ul class="list">${diagnostics
        .map((d) => `<li><a href="#/${d.hypothesis ? 'report' : 'diagnostic'}/${esc(d.id)}"><b>${esc(d.company)}</b></a>
          <span class="small muted">${esc(date(d.createdAt))} · ${d.hypothesis ? esc(d.hypothesis) : `в процессе: ${d.answered} ответов`}</span></li>`)
        .join('')}</ul>`
    : `<p class="muted">Пока нет диагностик. Первая займёт около 5 минут.</p>`;
  const pilotList = pilots.length
    ? `<ul class="list">${pilots
        .map((p) => `<li><a href="#/pilot/${esc(p.id)}"><b>${esc(p.title)}</b></a>
          <span class="small muted">${esc(p.executor?.name || '')} · ${rub(p.amount)} · <span class="badge st-${esc(p.status)}">${esc(p.statusLabel)}</span></span></li>`)
        .join('')}</ul>`
    : `<p class="muted">Пилотов пока нет — они появятся после диагностики и выбора исполнителя.</p>`;

  const active = pilots.filter((p) => ['created', 'paid_escrow', 'in_progress', 'submitted', 'disputed'].includes(p.status));
  const escrow = pilots.reduce((sum, p) => sum + (Number(p.escrowBalance) || 0), 0);
  const accepted = pilots.filter((p) => p.status === 'accepted').length;
  const h = new Date().getHours();
  const hello = h < 5 ? 'Доброй ночи' : h < 12 ? 'Доброе утро' : h < 18 ? 'Добрый день' : 'Добрый вечер';
  const plural = (n, a, b, c) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? b : c}`;
  const waiting = pilots.filter((p) => ['created', 'submitted', 'disputed'].includes(p.status)).length;
  const chips = [
    active.length ? `<a class="chip blue" href="#/pilots">${plural(active.length, 'пилот', 'пилота', 'пилотов')} в работе</a>` : '',
    waiting ? `<a class="chip red" href="#/pilots">${plural(waiting, 'пилот ждёт', 'пилота ждут', 'пилотов ждут')} вашего действия</a>` : '',
    diagnostics.length ? `<a class="chip amber" href="#/diagnostic">${plural(diagnostics.length, 'диагностика', 'диагностики', 'диагностик')}</a>` : '',
  ].filter(Boolean);
  render(`
  <section class="cabinet">
    <p class="greet">${hello}${chips.length ? ', у вас ' + chips.join(' ') : user.role === 'executor'
      ? ' — заполните профиль, и платформа будет предлагать вам пилоты. <a class="chip blue" href="#/executors">Каталог исполнителей</a>'
      : ' — пройдите опрос или сверьте накладную на примере. <a class="chip blue" href="#/diagnostic">Пройти опрос</a> <a class="chip amber" href="#/compare">Сверка поставки</a>'}</p>
    <div class="ov-stats">
      <a class="ov-card" href="#/diagnostic"><span>Диагностики</span><b>${diagnostics.length}</b><small>${diagnostics.filter((d) => d.hypothesis).length} с результатом</small></a>
      <a class="ov-card" href="#/pilots"><span>Пилоты в работе</span><b>${active.length}</b><small>всего ${pilots.length}</small></a>
      <a class="ov-card" href="#/pilots"><span>В эскроу</span><b>${rub(escrow)}</b><small>до приёмки по KPI</small></a>
      <a class="ov-card" href="#/pilots"><span>Принято пилотов</span><b>${accepted}</b><small>${user.company ? esc(user.company) : esc(user.roleLabel)}</small></a>
    </div>

    ${isBiz ? `
    <div class="grid grid-2 section">
      <div class="card">
        <div class="row"><h2 style="margin:0">Мои диагностики</h2><span class="spacer"></span><a class="btn" href="#/diagnostic">Новая диагностика</a></div>
        ${diagList}
      </div>
      <div class="card">
        <h2>Мои пилоты</h2>
        ${pilotList}
      </div>
    </div>
    <div class="card soft section">
      <div class="row"><div><h3 style="margin:0">Агенты</h3>
        <p class="muted small" style="margin:.3rem 0 0">Куратор пилота, агент масштабирования и помощник бухгалтера работают с данными вашего кабинета.</p></div>
        <span class="spacer"></span><a class="btn secondary" href="#/agents">Мои агенты</a></div>
    </div>` : `
    <div class="how section">
      <p class="eyebrow">Как начать получать пилоты</p>
      <ol>
        <li><span class="n">1</span><b>Заполните профиль</b><span>Компетенции, отрасли, регион и бюджет пилотов. В прототипе каталог исполнителей собран из демо-профилей.</span></li>
        <li><span class="n">2</span><b>Пройдите проверку</b><span>Подтверждаем компанию и прошлые кейсы — в MVP шаг имитируется.</span></li>
        <li><span class="n">3</span><b>Берите пилоты с оплатой через эскроу</b><span>Деньги ждут в эскроу и уходят вам после приёмки по KPI. Принятый пилот становится кейсом в профиле.</span></li>
      </ol>
      <div class="row" style="margin-top:2rem">
        <a class="btn" href="#/executors">Каталог исполнителей</a>
        <a class="btn secondary" href="#/agents">Маркетплейс агентов</a>
      </div>
    </div>`}
  </section>`);

}

// Выход — из меню профиля в боковой панели (shell.js)
async function logout() {
  {
    try {
      await api('/auth/logout', { method: 'POST' });
    } catch {
      /* сессия могла уже истечь — всё равно выходим на клиенте */
    }
    state.user = null;
    drawAuthLink();
    toast('Вы вышли из кабинета');
    location.hash = '#/';
  }
}

routes.unshift([/^\/login$/, () => viewAuth('login')], [/^\/register$/, () => viewAuth('register')], [/^\/cabinet$/, viewCabinet]);
const authReady = loadMe();
