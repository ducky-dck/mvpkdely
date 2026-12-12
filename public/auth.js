'use strict';
// «К делу» — вход, регистрация и кабинет. Сессия — HttpOnly-cookie, ставит сервер.
// Без входа открыты только лендинг, вход и регистрация (см. router в app.js);
// после входа пользователь попадает в раздел, куда шёл.

state.user = null;

function drawAuthLink() {
  const a = document.getElementById('authLink');
  if (!a) return;
  if (state.user) {
    a.href = '#/cabinet';
    a.textContent = 'В кабинет';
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

// Общая рамка экранов входа (макет «регистр.svg»): синий фон, белая карточка по центру.
function authShell(title, inner) {
  return `
  <div class="authx">
    <div class="authx-bg" aria-hidden="true"><span class="shine-glow"></span></div>
    <header class="authx-top">
      <a href="#/" class="authx-logo" aria-label="К делу, на главную"><img src="/logo.svg" alt="К делу" width="103" height="46"></a>
      <a href="#/" class="authx-link">На главную</a>
    </header>
    <section class="authx-card" aria-labelledby="authTitle">
      <h1 id="authTitle">${title}</h1>
      ${inner}
    </section>
    <footer class="authx-foot">
      <span>© К делу, 2026</span>
      <a href="/about.html">О проекте</a>
    </footer>
  </div>`;
}

const passField = (id, autocomplete, placeholder, hint) => `
        <div class="field">
          <div class="authx-label-row"><label for="${id}">${id === 'password' && autocomplete === 'current-password' ? 'Пароль' : 'Новый пароль'}</label>${hint === 'forgot' ? '<a href="#/forgot" class="authx-forgot" id="forgotLink">Забыли пароль?</a>' : ''}</div>
          <div class="pass">
            <input id="${id}" name="password" type="password" autocomplete="${autocomplete}" required maxlength="200" placeholder="${placeholder}" ${hint === 'rules' ? 'aria-describedby="passHint"' : ''}>
            <button type="button" class="pass-toggle" aria-label="Показать пароль" aria-pressed="false">Показать</button>
          </div>
          ${hint === 'rules' ? '<p class="authx-hint" id="passHint">Минимум 8 символов, буквы и цифра.</p>' : ''}
        </div>`;

const codeField = () => `
        <div class="field">
          <label for="code">Код из письма</label>
          <input id="code" name="code" class="authx-code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]*" maxlength="7" required placeholder="000000" aria-describedby="codeHint">
          <p class="authx-hint" id="codeHint">Письмо приходит за минуту. Если его нет — проверьте «Спам».</p>
        </div>`;

function wirePassToggles() {
  document.querySelectorAll('.pass-toggle').forEach((b) => {
    b.onclick = () => {
      const input = b.previousElementSibling;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      b.textContent = show ? 'Скрыть' : 'Показать';
      b.setAttribute('aria-pressed', String(show));
      b.setAttribute('aria-label', show ? 'Скрыть пароль' : 'Показать пароль');
    };
  });
}

function formErrors(form) {
  const errBox = form.querySelector('.form-error');
  return {
    clear: () => (errBox.hidden = true),
    fail: (msg, field) => {
      errBox.textContent = msg;
      errBox.hidden = false;
      if (field) document.getElementById(field)?.focus();
    },
  };
}

// После входа — туда, куда человек шёл до входа, иначе в кабинет.
function afterSignIn(user, message) {
  state.user = user;
  drawAuthLink();
  toast(message);
  const next = sessionStorage.getItem('kdNext');
  sessionStorage.removeItem('kdNext');
  sessionStorage.removeItem('kdVerifyEmail');
  sessionStorage.removeItem('kdResetEmail');
  location.hash = next ? `#${next}` : '#/cabinet';
}

function goVerify(email) {
  sessionStorage.setItem('kdVerifyEmail', email);
  location.hash = '#/verify';
}

// Кнопка «Отправить код ещё раз» с обратным отсчётом.
function wireResend(btn, send, wait = 60) {
  let timer;
  const tick = (left) => {
    clearInterval(timer);
    btn.disabled = left > 0;
    btn.textContent = left > 0 ? `Отправить код ещё раз через ${left} с` : 'Отправить код ещё раз';
    if (left > 0) {
      timer = setInterval(() => {
        if (!document.body.contains(btn)) return clearInterval(timer);
        left -= 1;
        btn.disabled = left > 0;
        btn.textContent = left > 0 ? `Отправить код ещё раз через ${left} с` : 'Отправить код ещё раз';
        if (left <= 0) clearInterval(timer);
      }, 1000);
    }
  };
  tick(wait);
  btn.onclick = async () => {
    btn.disabled = true;
    try {
      const r = await send();
      toast('Новый код отправлен');
      tick(r?.retryIn || 60);
    } catch (e) {
      toast(e.message, true);
      tick(e.data?.retryIn || 0);
    }
  };
}

// Код: только цифры; как только набрано 6 — отправляем форму сами.
function wireCodeInput(form) {
  const input = document.getElementById('code');
  input.addEventListener('input', () => {
    const digits = input.value.replace(/\D/g, '').slice(0, 6);
    if (input.value !== digits) input.value = digits;
    if (digits.length === 6 && !form.dataset.busy && !document.getElementById('password')) form.requestSubmit();
  });
}

// Поле «Регион»: ввод с подсказками (не длинный список). Стрелки — выбор, Enter — подтвердить,
// Esc — закрыть. Значение засчитывается, только если выбрано из подсказок.
function wireRegion(input, list) {
  const R = window.KD_REGIONS;
  let items = [];
  let active = -1;
  let chosen = null;
  const close = () => {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    active = -1;
  };
  const highlight = (i) => {
    active = i;
    [...list.children].forEach((li, k) => li.setAttribute('aria-selected', String(k === i)));
    if (i >= 0) {
      input.setAttribute('aria-activedescendant', `region-opt-${i}`);
      list.children[i]?.scrollIntoView({ block: 'nearest' });
    }
  };
  const pick = (r) => {
    chosen = r;
    input.value = R.label(r);
    close();
  };
  const show = () => {
    items = R.search(input.value, 8);
    if (!items.length) {
      list.innerHTML = input.value.trim() ? '<li class="region-empty" role="presentation">Ничего не нашлось — пока доступны регионы России и Казахстана</li>' : '';
      list.hidden = !input.value.trim();
      input.setAttribute('aria-expanded', String(!list.hidden));
      return;
    }
    list.innerHTML = items
      .map((r, i) => `<li id="region-opt-${i}" role="option" aria-selected="false" data-i="${i}"><span>${esc(r.name)}</span><small>${esc(R.COUNTRIES[r.country])}</small></li>`)
      .join('');
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    highlight(0);
  };
  input.addEventListener('input', () => {
    chosen = null;
    show();
  });
  input.addEventListener('focus', () => {
    if (!chosen && input.value.trim()) show();
  });
  input.addEventListener('keydown', (e) => {
    if (list.hidden || !items.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      highlight((active + 1) % items.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      highlight((active - 1 + items.length) % items.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (active >= 0) pick(items[active]);
    } else if (e.key === 'Escape') {
      close();
    }
  });
  // mousedown, а не click: срабатывает раньше, чем поле теряет фокус
  list.addEventListener('mousedown', (e) => {
    const li = e.target.closest('li[data-i]');
    if (!li) return;
    e.preventDefault();
    pick(items[Number(li.dataset.i)]);
  });
  input.addEventListener('blur', () => {
    // точное совпадение, набранное вручную, тоже засчитываем
    if (!chosen) {
      const exact = R.search(input.value, 50).find((r) => [r.name, R.label(r)].some((t) => t.toLowerCase() === input.value.trim().toLowerCase()));
      if (exact) pick(exact);
    }
    setTimeout(close, 0);
  });
  return { value: () => (chosen ? { country: chosen.country, region: chosen.name } : null) };
}

const form0 = () => document.getElementById('authForm');

// Дата рождения — только для исполнителя: по ней определяем молодых специалистов (до 25 лет).
// Поле показывается при выборе роли «Исполнитель»; у бизнеса дату не спрашиваем.
function wireBirthDate(form) {
  const field = document.getElementById('birthField');
  const input = document.getElementById('birthDate');
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const now = new Date();
  input.max = iso(new Date(now.getFullYear() - 16, now.getMonth(), now.getDate()));
  input.min = iso(new Date(now.getFullYear() - 100, now.getMonth(), now.getDate()));
  const sync = () => {
    const isExec = form.querySelector('input[name="role"]:checked')?.value === 'executor';
    field.hidden = !isExec;
    input.disabled = !isExec;
  };
  form.querySelectorAll('input[name="role"]').forEach((r) => r.addEventListener('change', sync));
  sync();
}

function viewAuth(mode) {
  if (state.user) {
    location.hash = '#/cabinet';
    return;
  }
  const isLogin = mode === 'login';
  const canReset = Boolean(state.config?.mail);
  render(authShell(isLogin ? 'Вход в кабинет' : 'Регистрация', `
      ${sessionStorage.getItem('kdNext') ? `<p class="authx-lead">${isLogin ? 'Войдите' : 'Создайте кабинет'}, чтобы продолжить — нужный раздел откроется сразу после этого.</p>` : ''}
      <form id="authForm" class="auth-form" novalidate>
        ${isLogin ? '' : `
        <fieldset class="authx-roles">
          <legend>Кто вы</legend>
          <label><input type="radio" name="role" value="business" checked><span>Бизнес</span></label>
          <label><input type="radio" name="role" value="executor"><span>Исполнитель</span></label>
        </fieldset>
        <div class="field"><label for="name">Имя</label><input id="name" name="name" autocomplete="name" required maxlength="80" placeholder="Анна Иванова"></div>
        <div class="field" id="birthField" hidden>
          <label for="birthDate">Дата рождения</label>
          <input id="birthDate" name="birthDate" type="date" autocomplete="bday" required disabled aria-describedby="birthHint">
          <p class="authx-hint" id="birthHint">Исполнителям до 25 лет подбираем оплачиваемые стажировки и задачи для начинающих.</p>
        </div>
        <div class="field"><label for="company">Компания <span class="opt">необязательно</span></label><input id="company" name="company" autocomplete="organization" maxlength="120" placeholder="«Хлебный двор»"></div>
        <div class="field region-field">
          <label for="region">Регион</label>
          <input id="region" type="text" role="combobox" autocomplete="off" aria-autocomplete="list" aria-expanded="false" aria-controls="regionList" aria-describedby="regionHint" maxlength="80" placeholder="Начните вводить: Краснодарский край">
          <ul class="region-list" id="regionList" role="listbox" hidden></ul>
          <p class="authx-hint" id="regionHint">Россия или Казахстан — выберите из подсказок.</p>
        </div>`}
        <div class="field"><label for="email">Почта</label><input id="email" name="email" type="email" autocomplete="email" inputmode="email" required maxlength="254" placeholder="name@example.com"></div>
        ${isLogin ? passField('password', 'current-password', 'Введите пароль', canReset ? 'forgot' : '') : passField('password', 'new-password', 'Придумайте пароль', 'rules').replace('>Новый пароль<', '>Пароль<')}
        ${isLogin ? '' : `
        <label class="check"><input type="checkbox" id="consent" name="consent">
          <span>Согласен на обработку персональных данных (152-ФЗ): имя, почта и компания нужны для кабинета, хранятся на сервере платформы и не передаются третьим лицам.</span></label>`}
        <p class="form-error" id="authError" role="alert" hidden></p>
        <button class="btn authx-submit auth-submit" type="submit">${isLogin ? 'Войти' : 'Зарегистрироваться'}</button>
      </form>
      <p class="authx-alt">${isLogin
        ? 'Нет аккаунта? <a href="#/register">Зарегистрироваться</a>'
        : 'Уже есть аккаунт? <a href="#/login">Войти</a>'}</p>`));
  wirePassToggles();
  const region = isLogin ? null : wireRegion(document.getElementById('region'), document.getElementById('regionList'));
  if (!isLogin) wireBirthDate(form0());
  if (matchMedia('(hover: hover)').matches) document.getElementById(isLogin ? 'email' : 'name').focus();
  const forgot = document.getElementById('forgotLink');
  if (forgot) forgot.onclick = () => sessionStorage.setItem('kdResetEmail', document.getElementById('email').value.trim());

  const form = document.getElementById('authForm');
  const { clear, fail } = formErrors(form);
  form.onsubmit = async (e) => {
    e.preventDefault();
    clear();
    const f = Object.fromEntries(new FormData(form));
    // быстрые проверки на клиенте; окончательные — на сервере
    if (!isLogin && String(f.name || '').trim().length < 2) return fail('Укажите имя', 'name');
    if (!isLogin && f.role === 'executor' && !f.birthDate) return fail('Укажите дату рождения', 'birthDate');
    if (!isLogin && !region.value()) return fail('Выберите регион из подсказок', 'region');
    if (!/^\S+@\S+\.\S{2,}$/.test(String(f.email || '').trim())) return fail('Проверьте адрес почты', 'email');
    if (!f.password) return fail('Введите пароль', 'password');
    if (!isLogin && !document.getElementById('consent').checked) return fail('Нужно согласие на обработку персональных данных', 'consent');
    const btn = form.querySelector('.auth-submit');
    busy(btn, true, isLogin ? 'Входим…' : 'Создаём кабинет…');
    try {
      const body = isLogin
        ? { email: f.email, password: f.password }
        : { name: f.name, company: f.company, ...region.value(), email: f.email, password: f.password, role: f.role, ...(f.role === 'executor' ? { birthDate: f.birthDate } : {}), consent: true };
      const r = await api(isLogin ? '/auth/login' : '/auth/register', { method: 'POST', body });
      if (r.needVerify) return goVerify(r.email);
      afterSignIn(r.user, isLogin ? `Здравствуйте, ${r.user.name}!` : 'Кабинет создан');
    } catch (err) {
      busy(btn, false);
      if (err.data?.needVerify) return goVerify(err.data.email);
      fail(err.message);
    }
  };
}

// Подтверждение почты кодом из письма (после регистрации или при входе в неподтверждённый аккаунт).
function viewVerify() {
  if (state.user) return (location.hash = '#/cabinet');
  const email = sessionStorage.getItem('kdVerifyEmail');
  if (!email) return location.replace('#/register');
  render(authShell('Подтвердите почту', `
      <p class="authx-lead">Мы отправили 6-значный код на <b>${esc(email)}</b>. Введите его, и кабинет откроется.</p>
      <form id="authForm" class="auth-form" novalidate>
        ${codeField()}
        <p class="form-error" role="alert" hidden></p>
        <button class="btn authx-submit auth-submit" type="submit">Подтвердить</button>
        <button class="authx-resend" type="button" id="resendBtn"></button>
      </form>
      <p class="authx-alt">Ошиблись в адресе? <a href="#/register">Изменить почту</a></p>`));
  const form = document.getElementById('authForm');
  const { clear, fail } = formErrors(form);
  wireCodeInput(form);
  wireResend(document.getElementById('resendBtn'), () => api('/auth/resend', { method: 'POST', body: { email, purpose: 'verify' } }));
  if (matchMedia('(hover: hover)').matches) document.getElementById('code').focus();
  form.onsubmit = async (e) => {
    e.preventDefault();
    clear();
    const code = document.getElementById('code').value.replace(/\D/g, '');
    if (code.length !== 6) return fail('Введите 6 цифр из письма', 'code');
    const btn = form.querySelector('.auth-submit');
    form.dataset.busy = '1';
    busy(btn, true, 'Проверяем…');
    try {
      const { user } = await api('/auth/verify', { method: 'POST', body: { email, code } });
      afterSignIn(user, 'Почта подтверждена — добро пожаловать!');
    } catch (err) {
      busy(btn, false);
      delete form.dataset.busy;
      if (err.status === 409) return (location.hash = '#/login');
      document.getElementById('code').select();
      fail(err.message);
    }
  };
}

// «Забыли пароль?» — шаг 1: почта.
function viewForgot() {
  if (state.user) return (location.hash = '#/cabinet');
  if (!state.config?.mail) {
    render(authShell('Восстановление пароля', `
      <p class="authx-lead">Восстановление пароля по почте скоро заработает. Пока напишите организаторам — поможем войти.</p>
      <p class="authx-alt"><a href="#/login">Вернуться ко входу</a></p>`));
    return;
  }
  render(authShell('Восстановление пароля', `
      <p class="authx-lead">Укажите почту, на которую зарегистрирован кабинет, — пришлём код для смены пароля.</p>
      <form id="authForm" class="auth-form" novalidate>
        <div class="field"><label for="email">Почта</label><input id="email" name="email" type="email" autocomplete="email" inputmode="email" required maxlength="254" placeholder="name@example.com" value="${esc(sessionStorage.getItem('kdResetEmail') || '')}"></div>
        <p class="form-error" role="alert" hidden></p>
        <button class="btn authx-submit auth-submit" type="submit">Получить код</button>
      </form>
      <p class="authx-alt">Вспомнили пароль? <a href="#/login">Войти</a></p>`));
  const form = document.getElementById('authForm');
  const { clear, fail } = formErrors(form);
  if (matchMedia('(hover: hover)').matches) document.getElementById('email').focus();
  form.onsubmit = async (e) => {
    e.preventDefault();
    clear();
    const email = document.getElementById('email').value.trim();
    if (!/^\S+@\S+\.\S{2,}$/.test(email)) return fail('Проверьте адрес почты', 'email');
    const btn = form.querySelector('.auth-submit');
    busy(btn, true, 'Отправляем…');
    try {
      await api('/auth/forgot', { method: 'POST', body: { email } });
      sessionStorage.setItem('kdResetEmail', email);
      location.hash = '#/reset';
    } catch (err) {
      busy(btn, false);
      fail(err.message);
    }
  };
}

// Шаг 2: код из письма + новый пароль.
function viewReset() {
  if (state.user) return (location.hash = '#/cabinet');
  const email = sessionStorage.getItem('kdResetEmail');
  if (!email) return location.replace('#/forgot');
  render(authShell('Новый пароль', `
      <p class="authx-lead">Если кабинет с почтой <b>${esc(email)}</b> есть, мы отправили на неё код. Введите код и придумайте новый пароль.</p>
      <form id="authForm" class="auth-form" novalidate>
        <input type="email" name="email" autocomplete="username" value="${esc(email)}" hidden>
        ${codeField()}
        ${passField('password', 'new-password', 'Придумайте новый пароль', 'rules')}
        <p class="form-error" role="alert" hidden></p>
        <button class="btn authx-submit auth-submit" type="submit">Сохранить и войти</button>
        <button class="authx-resend" type="button" id="resendBtn"></button>
      </form>
      <p class="authx-alt">Другая почта? <a href="#/forgot">Изменить</a></p>`));
  const form = document.getElementById('authForm');
  const { clear, fail } = formErrors(form);
  wirePassToggles();
  wireCodeInput(form);
  wireResend(document.getElementById('resendBtn'), () => api('/auth/forgot', { method: 'POST', body: { email } }));
  if (matchMedia('(hover: hover)').matches) document.getElementById('code').focus();
  form.onsubmit = async (e) => {
    e.preventDefault();
    clear();
    const code = document.getElementById('code').value.replace(/\D/g, '');
    const password = document.getElementById('password').value;
    if (code.length !== 6) return fail('Введите 6 цифр из письма', 'code');
    if (password.length < 8) return fail('Пароль — минимум 8 символов', 'password');
    const btn = form.querySelector('.auth-submit');
    busy(btn, true, 'Сохраняем…');
    try {
      const { user } = await api('/auth/reset', { method: 'POST', body: { email, code, password } });
      afterSignIn(user, 'Пароль изменён');
    } catch (err) {
      busy(btn, false);
      fail(err.message);
    }
  };
}

async function viewCabinet() {
  // у исполнителя свой кабинет: резюме, вакансии и стажировки, приглашения
  if (state.user?.role === 'executor' && typeof viewExecutorHome === 'function') return viewExecutorHome();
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
        <span class="spacer"></span><a class="btn secondary" href="#/agents">Агенты</a></div>
    </div>` : `
    <div class="how section">
      <p class="eyebrow">Как начать получать пилоты</p>
      <ol>
        <li><span class="n">1</span><b>Заполните профиль</b><span>Компетенции, отрасли, регион и бюджет пилотов.</span></li>
        <li><span class="n">2</span><b>Пройдите проверку</b><span>Подтверждаем компанию и прошлые кейсы.</span></li>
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

routes.unshift(
  [/^\/login$/, () => viewAuth('login')],
  [/^\/register$/, () => viewAuth('register')],
  [/^\/verify$/, viewVerify],
  [/^\/forgot$/, viewForgot],
  [/^\/reset$/, viewReset],
  [/^\/cabinet$/, viewCabinet]
);
const authReady = loadMe();
