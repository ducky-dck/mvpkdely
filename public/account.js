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
  if (state.user?.role === 'executor') return viewInvitations(); // отклики и приглашения
  const [hire, ov] = await Promise.all([api('/hire'), api('/me/overview')]);
  const count = (o) => hire.inbox.filter((i) => i.openingId === o.id).length;
  render(`<div class="tl-page">
    <section class="card"><h2>Вакансии и стажировки</h2>
      ${hire.openings.length ? `<div class="tl-list">${hire.openings.map((o) => `<div class="tl-op">
        <div><h4>${esc(o.title)}</h4><p class="muted small">${esc(openingMeta(o).join(' · '))} · откликов и приглашений: ${count(o)}</p></div>
        <span class="tl-st ${o.status}">${o.status === 'published' ? 'Опубликована' : o.status === 'draft' ? 'Черновик' : 'Закрыта'}</span>
      </div>`).join('')}</div>` : '<p class="muted">Пока нет. Опишите, кто вам нужен, в разделе <a href="#/hire">«Подбор специалистов»</a>.</p>'}
    </section>
    <section class="card"><h2>Пилоты</h2>
      ${ov.pilots.length ? `<ul class="list">${ov.pilots.map((p) => `<li><a href="#/pilot/${esc(p.id)}"><b>${esc(p.title)}</b></a> <span class="small muted">${esc(p.executor?.name || '')} · ${rub(p.amount)} · ${esc(p.statusLabel || '')}</span></li>`).join('')}</ul>` : '<p class="muted">Пилотов пока нет. Начните с <a href="#/diagnostic">диагностики</a>.</p>'}
    </section>
    <section class="card"><h2>Диагностики</h2>
      ${ov.diagnostics.length ? `<ul class="list">${ov.diagnostics.map((d) => `<li><a href="#/${d.hypothesis ? 'report' : 'diagnostic'}/${esc(d.id)}"><b>${esc(d.company)}</b></a> <span class="small muted">${esc(d.hypothesis || 'не завершена')}</span></li>`).join('')}</ul>` : '<p class="muted">Диагностик пока нет.</p>'}
    </section>
  </div>`);
}

// ---------- настройки ----------
async function viewSettings() {
  const { user } = await api('/auth/me');
  if (!user) return (location.hash = '#/login');
  const isExec = user.role === 'executor';
  render(`<div class="tl-page st-page">
    <section class="card"><h2>Профиль</h2>
      <form id="stProfile" class="tl-form" novalidate>
        <div class="tl-grid">
          <label>Имя<input name="name" maxlength="80" value="${esc(user.name)}" autocomplete="name"></label>
          ${isExec ? `<label>Дата рождения<input name="birthDate" type="date" value="${esc(user.birthDate || '')}"></label>` : `<label>Компания<input name="company" maxlength="120" value="${esc(user.company || '')}" autocomplete="organization"></label>`}
          <label class="tl-wide region-field">Регион
            <input id="stRegion" type="text" role="combobox" autocomplete="off" aria-autocomplete="list" aria-expanded="false" aria-controls="stRegionList" maxlength="80" value="${esc(user.region ? `${user.region}, ${user.country === 'KZ' ? 'Казахстан' : 'Россия'}` : '')}">
            <ul class="region-list" id="stRegionList" role="listbox" hidden></ul>
          </label>
          <label class="tl-wide">Почта<input value="${esc(user.email)}" disabled></label>
        </div>
        <div class="tl-row"><button class="btn" type="submit">Сохранить</button></div>
      </form>
    </section>
    <section class="card"><h2>Пароль</h2>
      <form id="stPass" class="tl-form" novalidate>
        <div class="tl-grid">
          <label>Текущий пароль<input name="current" type="password" autocomplete="current-password"></label>
          <label>Новый пароль<input name="next" type="password" autocomplete="new-password" placeholder="Минимум 8 символов, буквы и цифра"></label>
        </div>
        <div class="tl-row"><button class="btn secondary" type="submit">Сменить пароль</button></div>
        <p class="muted small">После смены пароля вход на других устройствах сбросится.</p>
      </form>
    </section>
    <section class="card st-danger"><h2>Удалить аккаунт</h2>
      <p class="muted small">Удалим аккаунт и все ваши данные: ${isExec ? 'резюме, загруженные документы, отклики и приглашения' : 'анкету компании, вакансии, приглашения'}, избранное и переписку с помощником. Отменить нельзя.</p>
      <form id="stDelete" class="tl-row" novalidate><input name="password" type="password" autocomplete="current-password" placeholder="Пароль для подтверждения" style="max-width:280px"><button class="btn danger-btn" type="submit">Удалить аккаунт</button></form>
    </section>
  </div>`);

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
