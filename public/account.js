'use strict';
// Личный кабинет (меню пользователя): Мои проекты, Избранное, Настройки, Учебник кейсов.
// Использует общие утилиты app.js: esc, rub, api, render, toast, busy, state, routes.

// ---------- избранное: звёздочка на карточках ----------
const STAR = (on) =>
  `<svg width="18" height="18" viewBox="0 0 24 24" fill="${on ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/></svg>`;
const favBtn = (id, on) => `<button type="button" class="fav-btn${on ? ' on' : ''}" data-fav="${esc(id)}" aria-pressed="${Boolean(on)}" title="${on ? 'Убрать из избранного' : 'В избранное'}" aria-label="${on ? 'Убрать из избранного' : 'В избранное'}">${STAR(on)}</button>`;

document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-fav]');
  if (!b) return;
  e.preventDefault();
  e.stopPropagation();
  const on = b.getAttribute('aria-pressed') !== 'true';
  try {
    await api('/favorites', { method: 'POST', body: { id: b.dataset.fav, on } });
    b.outerHTML = favBtn(b.dataset.fav, on);
    toast(on ? 'Добавлено в избранное' : 'Убрано из избранного');
    if (!on && location.hash === '#/favorites') viewFavorites();
  } catch (err) {
    toast(err.message, true);
  }
});

async function viewFavorites() {
  const d = await api('/favorites');
  if (d.kind === 'opening') {
    render(`<div class="tl-page">
      <p class="muted">Стажировки и вакансии, которые вы отметили звёздочкой.</p>
      <div class="tl-ops">${d.openings.length ? d.openings.map((o) => `<article class="tl-card">
        <header>${o.closed ? '<span class="tl-match">—</span>' : matchBadge(o.score)}<div><h3>${esc(o.title)}</h3><p>${esc(o.company)}${o.region ? ` · ${esc(o.region)}` : ''}${o.closed ? ' · закрыта' : ''}</p></div>${favBtn(o.id, true)}</header>
        <div class="tl-chips">${openingMeta(o).map((x) => `<span>${esc(x)}</span>`).join('')}</div>
        ${o.closed ? '' : `<footer><a class="btn secondary" href="#/openings">Открыть в ленте</a></footer>`}
      </article>`).join('') : '<p class="muted">Пока пусто. Отмечайте звёздочкой интересные стажировки и вакансии в разделе <a href="#/openings">«Вакансии и стажировки»</a>.</p>'}</div>
    </div>`);
  } else {
    render(`<div class="tl-page">
      <p class="muted">Кандидаты, которых вы отметили звёздочкой.</p>
      <div class="tl-cands">${d.candidates.length ? d.candidates.map((c) => candidateHtml(c)).join('') : '<p class="muted">Пока пусто. Отмечайте звёздочкой подходящих кандидатов в разделе <a href="#/hire">«Подбор специалистов»</a>.</p>'}</div>
    </div>`);
    if (typeof wireHire === 'function') {
      document.querySelectorAll('[data-invite]').forEach(
        (b) =>
          (b.onclick = async () => {
            busy(b, true, 'Отправляю…');
            try {
              await api('/hire/invite', { method: 'POST', body: { resumeId: b.dataset.invite } });
              toast('Приглашение отправлено');
              viewFavorites();
            } catch (err) {
              toast(err.message, true);
              busy(b, false);
            }
          }),
      );
    }
  }
}

// ---------- мои проекты ----------
async function viewProjects() {
  return viewInvitations(); // у исполнителя «Мои проекты» — отклики и приглашения
}

// ---------- настройки ----------
// ---------- роль: «Я бизнес» ⇄ «Я исполнитель» в одном аккаунте ----------
const ROLE_INFO = {
  business: { label: 'Бизнес', to: 'бизнес', data: 'проекты, анкета компании, вакансии и пилоты' },
  executor: { label: 'Исполнитель', to: 'исполнителя', data: 'резюме, отклики и приглашения' },
};
const otherRole = (r) => (r === 'business' ? 'executor' : 'business');

// Переключает роль на сервере и перестраивает кабинет: меню, помощник и главная — новой роли.
async function kdSwitchRole(role, extra = {}) {
  const r = await api('/me/role', { method: 'POST', body: { role, confirm: true, ...extra } });
  state.user = r.user;
  if (typeof AS !== 'undefined') Object.assign(AS, { data: null, chatId: null }); // у каждой роли свои чаты помощника
  if (typeof shell !== 'undefined') shell.built = false;
  // пока грузится кабинет новой роли, не показываем страницу прежней роли под новым меню
  render(`<div class="card empty"><p class="muted">Переключаем на роль «${esc(r.user.roleLabel)}»…</p></div>`);
  drawAuthLink(); // оболочка (shell.js) перестраивает боковое меню под новую роль
  toast(`Теперь вы в роли «${r.user.roleLabel}»`);
  if (location.hash === '#/cabinet') router();
  else location.hash = '#/cabinet';
  return r;
}

function confirmSwitch(role) {
  const cur = ROLE_INFO[state.user?.role];
  return confirm(`Переключиться на роль «${ROLE_INFO[role].label}»?

Данные роли «${cur?.label || ''}» (${cur?.data || ''}) сохранятся — вернуться можно в любой момент в Настройках.`);
}

function roleSection(user) {
  const to = otherRole(user.role);
  const first = !(user.roles || []).includes(to);
  const now = new Date();
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const ask =
    first && to === 'executor'
      ? `<label>Дата рождения<input name="birthDate" type="date" required value="${esc(user.birthDate || '')}" max="${iso(new Date(now.getFullYear() - 16, now.getMonth(), now.getDate()))}" min="${iso(new Date(now.getFullYear() - 100, now.getMonth(), now.getDate()))}" autocomplete="bday"></label>
         <p class="muted small tl-wide">Нужна исполнителям — с 16 лет. До 25 лет вы — молодой специалист: подберём стажировки и вакансии для начала карьеры.</p>`
      : first && to === 'business'
        ? `<label>Компания <span class="muted small">(необязательно)</span><input name="company" maxlength="120" value="${esc(user.company || '')}" autocomplete="organization"></label>`
        : '';
  return `<section class="ov2-sec st2-sec st-role" id="stRole"><h2 class="ov2-h">Роль</h2>
      <p class="st-role-now">Сейчас вы — <b>${esc(ROLE_INFO[user.role]?.label || '')}</b>${(user.roles || []).length > 1 ? ' <span class="muted small">· в аккаунте открыты обе роли</span>' : ''}</p>
      <p class="muted small">Один аккаунт — две роли. Данные каждой роли хранятся отдельно и не пропадают: пока вы в роли «${esc(ROLE_INFO[to].label)}», ${esc(ROLE_INFO[user.role]?.data || '')} остаются на месте. Чаты помощника у каждой роли свои.</p>
      <form id="stRoleForm" class="tl-form" novalidate>
        ${ask ? `<div class="tl-grid">${ask}</div>` : ''}
        <div class="tl-row"><button class="btn secondary" type="submit">Переключиться на ${esc(ROLE_INFO[to].to)}</button></div>
      </form>
      ${user.roleSwitchedAt ? `<p class="muted small">Последнее переключение: ${esc(fmtDateTime(user.roleSwitchedAt))}</p>` : ''}
    </section>`;
}

function wireRoleSection(user) {
  const form = document.getElementById('stRoleForm');
  if (!form) return;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const to = otherRole(user.role);
    const f = Object.fromEntries(new FormData(form));
    if ('birthDate' in f && !f.birthDate) return toast('Укажите дату рождения', true);
    if (!confirmSwitch(to)) return;
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      await kdSwitchRole(to, f);
    } catch (err) {
      btn.disabled = false;
      toast(err.message, true);
    }
  };
}

async function viewSettings() {
  const { user } = await api('/auth/me');
  if (!user) return (location.hash = '#/login');
  const isExec = user.role === 'executor';
  const ico = (n) => (typeof icon === 'function' ? icon(n) : '');
  const docLink = (href, title) => `<a class="st2-doc" href="${href}" target="_blank" rel="noopener"><span>${title}</span>${ico('external')}</a>`;
  render(`<div class="ov2 st2 tl-page st-page">
    <section class="ov2-sec"><h2 class="ov2-h">Профиль</h2>
      <form id="stProfile" class="tl-form" novalidate>
        <div class="tl-grid">
          <label>Имя<input name="name" maxlength="80" value="${esc(user.name)}" autocomplete="name"></label>
          ${isExec ? `<label>Дата рождения<input name="birthDate" type="date" value="${esc(user.birthDate || '')}"></label>` : `<label>Компания<input name="company" maxlength="120" value="${esc(user.company || '')}" autocomplete="organization"></label>`}
          <label class="region-field">Регион
            <input id="stRegion" type="text" role="combobox" autocomplete="off" aria-autocomplete="list" aria-expanded="false" aria-controls="stRegionList" maxlength="80" value="${esc(user.region ? `${user.region}, ${user.country === 'KZ' ? 'Казахстан' : 'Россия'}` : '')}">
            <ul class="region-list" id="stRegionList" role="listbox" hidden></ul>
          </label>
          <label>Почта<span class="st2-ro"><input value="${esc(user.email)}" readonly aria-readonly="true">${ico('lock')}</span></label>
        </div>
        <div class="tl-row"><button class="btn" type="submit">Сохранить</button></div>
      </form>
    </section>

    <section class="ov2-sec st2-sec" id="st2fa"><h2 class="ov2-h">Безопасность</h2>
      <div class="st2-row"><div><b>Пароль</b><small>После смены пароля придётся войти заново на других устройствах.</small></div><button type="button" class="btn secondary" data-open="stPassBox" aria-expanded="false">Сменить пароль</button></div>
      <div id="stPassBox" class="st2-box" hidden>
        <form id="stPass" class="tl-form" novalidate>
          <div class="tl-grid">
            <label>Текущий пароль<input name="current" type="password" autocomplete="current-password"></label>
            <label>Новый пароль<input name="next" type="password" autocomplete="new-password" placeholder="Минимум 8 символов, буквы и цифра"></label>
          </div>
          <div class="tl-row"><button class="btn" type="submit">Сохранить пароль</button></div>
        </form>
      </div>
      <div class="st2-row"><div><b>Двухфакторная защита</b><small id="st2faCap">Дополнительный код из приложения при входе.</small></div><button type="button" class="btn secondary" data-open="st2faBody" id="st2faBtn" aria-expanded="false">Подключить</button></div>
      <div id="st2faBody" class="st2-box" hidden><p class="muted small">Загружаю…</p></div>
    </section>

    ${roleSection(user)}

    <section class="ov2-sec st2-sec"><h2 class="ov2-h">Оформление</h2>
      <div class="st-theme" role="radiogroup" aria-label="Тема">
        ${[['light', 'Светлая'], ['dark', 'Тёмная'], ['system', 'Как в системе']].map(([v, l]) => `<label class="st-theme-opt"><input type="radio" name="theme" value="${v}" ${kdTheme() === v ? 'checked' : ''}><span>${l}</span></label>`).join('')}
      </div>
      ${user.avatar ? `<div class="st-photo"><img src="${esc(user.avatar)}" alt="Фото профиля" width="48" height="48"><button type="button" class="btn small secondary" id="stPhotoDel">Удалить фото</button><span class="muted small">Новое фото — нажмите на фото внизу бокового меню.</span></div>` : '<p class="muted small">Фото профиля: нажмите на кружок с буквой внизу бокового меню.</p>'}
    </section>

    <section class="ov2-sec st2-sec"><h2 class="ov2-h">Документы и согласия</h2>
      <div class="st2-docs">${docLink('/offer.html', 'Оферта')}${docLink('/privacy.html', 'Политика обработки персональных данных')}${docLink('/consent.html', 'Согласие на обработку персональных данных')}</div>
      ${user.consentAt ? `<p class="muted small">Согласие дано ${esc(fmtDateTime(user.consentAt))}${user.offerAt ? `, оферта принята ${esc(fmtDateTime(user.offerAt))}` : ''}.</p>` : ''}
    </section>

    <section class="ov2-sec st2-sec st-danger">
      <div class="st2-row"><div><b>Удаление аккаунта</b><small>Данные${(user.roles || []).length > 1 ? ' обеих ролей' : ''} будут удалены без возможности восстановления.</small></div><button type="button" class="btn secondary" data-open="stDeleteBox" aria-expanded="false">Удалить аккаунт</button></div>
      <div id="stDeleteBox" class="st2-box" hidden>
        <p class="muted small">Удалим ${(user.roles || [user.role]).map((r) => (r === 'executor' ? 'резюме, загруженные документы, отклики и приглашения' : 'проекты, анкету компании, вакансии, приглашения')).join('; ')}, избранное и переписку с помощником. Отменить нельзя.</p>
        <form id="stDelete" class="tl-row" novalidate><input name="password" type="password" autocomplete="current-password" placeholder="Пароль для подтверждения" style="max-width:280px"><button class="btn danger" type="submit">Удалить навсегда</button></form>
      </div>
    </section>
  </div>`);
  // «Сменить пароль», «Подключить», «Удалить аккаунт» — раскрывают форму по запросу
  document.querySelectorAll('.st2 [data-open]').forEach(
    (b) =>
      (b.onclick = () => {
        const box = document.getElementById(b.dataset.open);
        box.hidden = !box.hidden;
        b.setAttribute('aria-expanded', String(!box.hidden));
        if (!box.hidden) box.querySelector('input, button')?.focus();
      }),
  );
  api('/me/2fa')
    .then((st) => {
      if (!st.enabled) return;
      document.getElementById('st2faBtn').textContent = 'Управлять';
      document.getElementById('st2faCap').textContent = 'Включена: при входе сайт спрашивает код из приложения.';
    })
    .catch(() => {});

  // регион — тот же выбор с подсказками, что при регистрации
  const R = window.KD_REGIONS;
  let place = user.region ? { country: user.country, region: user.region } : null;
  const inp = document.getElementById('stRegion');
  const list = document.getElementById('stRegionList');
  inp.addEventListener('input', () => {
    place = null;
    const items = R.search(inp.value, 8);
    list.innerHTML = items.map((r, i) => `<li role="option" data-i="${i}"><span>${esc(r.name)}</span><small>${esc(R.COUNTRIES[r.country])}</small></li>`).join('');
    list.hidden = !items.length;
    list.onmousedown = (e) => {
      const li = e.target.closest('li[data-i]');
      if (!li) return;
      e.preventDefault();
      const r = items[Number(li.dataset.i)];
      place = { country: r.country, region: r.name };
      inp.value = R.label(r);
      list.hidden = true;
    };
  });
  inp.addEventListener('blur', () => setTimeout(() => (list.hidden = true), 0));

  document.getElementById('stProfile').onsubmit = async (e) => {
    e.preventDefault();
    if (!place) return toast('Выберите регион из подсказок', true);
    const f = Object.fromEntries(new FormData(e.target));
    try {
      const r = await api('/me/profile', { method: 'PUT', body: { ...f, ...place } });
      state.user = r.user;
      if (typeof shellRefreshUser === 'function') shellRefreshUser();
      toast('Профиль сохранён');
    } catch (err) {
      toast(err.message, true);
    }
  };
  document.getElementById('stPass').onsubmit = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    try {
      await api('/me/password', { method: 'POST', body: f });
      e.target.reset();
      toast('Пароль изменён');
    } catch (err) {
      toast(err.message, true);
    }
  };
  drawTwoFactor();
  wireRoleSection(user);
  if (location.hash === '#/settings' && sessionStorage.getItem('kdRoleFocus')) {
    sessionStorage.removeItem('kdRoleFocus');
    // после отрисовки роутер фокусирует #app — переводим фокус к блоку «Роль» уже после него
    setTimeout(() => {
      const box = document.getElementById('stRole');
      if (!box) return;
      box.scrollIntoView({ block: 'start', behavior: 'smooth' });
      box.querySelector('input, button')?.focus({ preventScroll: true });
    }, 0);
  }
  document.querySelectorAll('input[name=theme]').forEach((r) => (r.onchange = () => kdSetTheme(r.value)));
  const del = document.getElementById('stPhotoDel');
  if (del)
    del.onclick = async () => {
      try {
        const r = await api('/me/avatar', { method: 'DELETE' });
        state.user = r.user;
        if (typeof shellRefreshUser === 'function') shellRefreshUser();
        viewSettings();
      } catch (e) {
        toast(e.message, true);
      }
    };
  document.getElementById('stDelete').onsubmit = async (e) => {
    e.preventDefault();
    const password = new FormData(e.target).get('password');
    if (!password) return toast('Введите пароль для подтверждения', true);
    if (!confirm('Удалить аккаунт и все данные без возможности восстановления?')) return;
    try {
      await api('/me/delete', { method: 'POST', body: { password } });
      location.href = '/';
    } catch (err) {
      toast(err.message, true);
    }
  };
}

const fmtDateTime = (iso) => new Date(iso).toLocaleString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });

// ---------- двухфакторная защита ----------
async function drawTwoFactor() {
  const box = document.getElementById('st2faBody');
  if (!box) return;
  const st = await api('/me/2fa');
  if (st.enabled) {
    box.innerHTML = `<p><b class="st-on">Двухфакторная защита включена</b>${st.setupAt ? ` <span class="muted small">с ${esc(new Date(st.setupAt).toLocaleDateString('ru-RU'))}</span>` : ''}</p>
      <p class="muted small">При входе после пароля сайт спрашивает код из приложения-аутентификатора.</p>
      <form id="st2faOff" class="tl-row" novalidate><input name="password" type="password" autocomplete="current-password" placeholder="Пароль для отключения" style="max-width:260px"><button class="btn secondary" type="submit">Отключить</button></form>`;
    document.getElementById('st2faOff').onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api('/me/2fa/disable', { method: 'POST', body: { password: new FormData(e.target).get('password') } });
        toast('Двухфакторная защита отключена');
        drawTwoFactor();
      } catch (err) {
        toast(err.message, true);
      }
    };
    return;
  }
  box.innerHTML = `<p class="muted small">Подключите приложение-аутентификатор (Яндекс Ключ, Google Authenticator, Microsoft Authenticator и др.): при входе после пароля нужно будет ввести одноразовый код из приложения. Так аккаунт не откроют, даже если узнают пароль.</p>
    <button class="btn" type="button" id="st2faStart">Подключить приложение</button>`;
  document.getElementById('st2faStart').onclick = async () => {
    try {
      const r = await api('/me/2fa/setup', { method: 'POST' });
      box.innerHTML = `<div class="st-2fa">
        <div class="st-qr">${window.KD_QR ? KD_QR.svg(r.otpauth, { ecl: 'M', px: 4 }) : ''}</div>
        <div><ol class="st-steps">
          <li>Откройте приложение-аутентификатор и отсканируйте QR-код.</li>
          <li>Если сканировать неудобно — добавьте аккаунт вручную по ключу:<br><code class="st-key">${esc(r.secret.replace(/(.{4})/g, '$1 ').trim())}</code><br><a href="${esc(r.otpauth)}">Открыть в приложении на этом устройстве</a></li>
          <li>Введите 6 цифр, которые показывает приложение.</li>
        </ol>
        <form id="st2faVerify" class="tl-row" novalidate><input name="code" class="st-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000"><button class="btn" type="submit">Включить защиту</button></form></div>
      </div>`;
      const form = document.getElementById('st2faVerify');
      form.code.focus();
      form.onsubmit = async (e) => {
        e.preventDefault();
        try {
          await api('/me/2fa/verify', { method: 'POST', body: { code: form.code.value } });
          toast('Двухфакторная защита включена');
          drawTwoFactor();
        } catch (err) {
          toast(err.message, true);
        }
      };
    } catch (err) {
      toast(err.message, true);
    }
  };
}

// ---------- учебник кейсов ----------
const CASE_GUIDE = [
  ['Что такое бизнес-кейс', [
    'Кейс — описание реальной ситуации в компании: есть цель, ограничения и данные, но нет готового ответа. Ваша задача — разобраться, что происходит, и предложить решение, которое можно проверить цифрами.',
    'В малом бизнесе кейсы обычно приземлённые: теряются заявки, растут списания, сотрудники тратят часы на ручные таблицы. Хорошее решение экономит деньги или время, и это можно посчитать.',
  ]],
  ['Шаг 1. Сформулируйте проблему', [
    'Перескажите ситуацию одной фразой: «что не так, у кого и сколько это стоит». Например: «Пекарня списывает 9% выпечки, это около 120 тыс. ₽ в месяц».',
    'Отделите симптомы от причины. Симптом — «много списаний», причина — «заказ делают на глаз, без учёта погоды и дня недели».',
  ]],
  ['Шаг 2. Разложите на части', [
    'Разбейте проблему на независимые части, чтобы ничего не упустить: выручка = клиенты × средний чек; затраты = закупки + люди + аренда. Каждая ветка — гипотеза, которую можно проверить.',
    'Выберите 2–3 самые вероятные гипотезы и решите, какими данными их проверить: выгрузка продаж, журнал заявок, разговор с сотрудниками.',
  ]],
  ['Шаг 3. Посчитайте эффект', [
    'Любое предложение переводите в деньги или часы: «сократим списания с 9% до 6% — это 40 тыс. ₽ в месяц». Пишите, из каких допущений получена цифра.',
    'Сравните эффект со стоимостью внедрения и посчитайте окупаемость: стоимость ÷ ежемесячный эффект = месяцы. Решение, которое окупается за 2–3 месяца, бизнесу легко принять.',
  ]],
  ['Шаг 4. Предложите план и пилот', [
    'Начинайте с небольшого пилота на 2–6 недель: что делаем, кто отвечает, по какому показателю поймём, что получилось. Показатель — измеримый: «доля списаний», «время обработки заявки».',
    'Назовите риски и как их снизить: нет данных — собираем вручную две недели; сотрудники против — показываем, что рутины станет меньше.',
  ]],
  ['Шаг 5. Презентуйте', [
    'Структура на 5–7 слайдов: проблема и её цена → причины → решение → эффект в цифрах → план пилота → риски. Главная мысль — в заголовке каждого слайда.',
    'Говорите языком владельца бизнеса: деньги, время, клиенты. Термины и модели — в приложение.',
  ]],
  ['Чек-лист перед сдачей', [
    'Проблема описана одной фразой и стоит денег. Есть 2–3 проверяемые гипотезы. Эффект посчитан, допущения названы. Есть пилот с измеримым показателем и сроком. Риски названы.',
  ]],
  ['Мини-кейс для тренировки', [
    'Автосервис получает заявки в WhatsApp, Telegram и по телефону. Часть заявок теряется, клиенты уходят к конкурентам. В месяц приходит около 300 заявок, средний чек — 6 000 ₽, теряется примерно каждая десятая.',
    'Посчитайте, сколько денег теряет сервис, предложите решение и пилот на месяц с одним показателем успеха. Подсказка: 300 × 10% × 6 000 ₽ — с этого начинается расчёт.',
  ]],
];

function viewCasesGuide() {
  render(`<div class="tl-page cg-page">
    <p class="muted">Короткий учебник: как разбирать бизнес-задачи и предлагать решения, которые принимают владельцы малого бизнеса. Пригодится на кейс-чемпионатах, стажировках и пилотах.</p>
    <nav class="cg-toc">${CASE_GUIDE.map(([t], i) => `<a href="#/cases" data-go="${i}">${esc(t)}</a>`).join('')}</nav>
    ${CASE_GUIDE.map(([t, ps], i) => `<section class="card cg-sec" id="cg-${i}"><h2>${esc(t)}</h2>${ps.map((p) => `<p>${esc(p)}</p>`).join('')}</section>`).join('')}
  </div>`);
  document.querySelectorAll('[data-go]').forEach(
    (a) =>
      (a.onclick = (e) => {
        e.preventDefault();
        document.getElementById(`cg-${a.dataset.go}`).scrollIntoView({ behavior: 'smooth', block: 'start' });
      }),
  );
}

routes.unshift([/^\/favorites$/, viewFavorites], [/^\/projects$/, viewProjects], [/^\/settings$/, viewSettings], [/^\/cases$/, viewCasesGuide]);
