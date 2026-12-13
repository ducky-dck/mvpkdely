'use strict';
// «К делу» — оболочка кабинета после входа: боковое меню (расположение как в Шаттле),
// шапка с заголовком и уведомлениями. Только светлая тема.
// Гостям оболочка не показывается — у них шапка лендинга (index.html .topbar).

const ICONS = {
  plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  arrow: '<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>',
  check: '<path d="m5 12 5 5 9-10"/>',
  clip: '<path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  external: '<path d="M7 17 17 7"/><path d="M8 7h9v9"/>',
  filters: '<path d="M4 6h16"/><path d="M7 12h10"/><path d="M10 18h4"/>',
  briefcase: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2"/><path d="M3 13h18"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z"/><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  chat: '<path d="M21 11.5a8.4 8.4 0 0 1-12.1 7.6L3 21l1.9-5.7A8.4 8.4 0 1 1 21 11.5z"/><path d="M8.5 11.5h.01M12 11.5h.01M15.5 11.5h.01"/>',
  rocket: '<path d="M4.5 16.5c-1.5 1.3-2 5-2 5s3.7-.5 5-2c.7-.8.7-2.1-.1-2.9a2.2 2.2 0 0 0-2.9-.1z"/><path d="M12 15l-3-3a22 22 0 0 1 2-3.9A12.9 12.9 0 0 1 22 2c0 2.7-.8 7.5-6 11a22.4 22.4 0 0 1-4 2z"/><path d="M9 12H4s.6-3 2-4c1.6-1.1 5 0 5 0"/><path d="M12 15v5s3-.6 4-2c1.1-1.6 0-5 0-5"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.9"/><path d="M16 3.1a4 4 0 0 1 0 7.8"/>',
  sparkles: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 3v4M21 5h-4"/>',
  calc: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 6h8M8 10h.01M12 10h.01M16 10h.01M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01M16 18h.01"/>',
  filecheck: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="m9 15 2 2 4-4"/>',
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/>',
  compose: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  chev: '<path d="m6 9 6 6 6-6"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  compare: '<path d="M8 3 4 7l4 4"/><path d="M4 7h16"/><path d="m16 21 4-4-4-4"/><path d="M20 17H4"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M3 21v-5h5"/>',
};
const icon = (name, size = 20) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

// Разделы меню. Первая группа — без заголовка, как «Обзор…Хранилище» у Шаттла.
const NAV = [
  {
    items: [
      { id: 'cabinet', label: 'Обзор', href: '#/cabinet', icon: 'grid' },
      { id: 'assistant', label: 'Помощник', href: '#/assistant', icon: 'sparkles' },
      { id: 'projects', label: 'Проекты', href: '#/projects', icon: 'folder', only: 'business' },
      { id: 'business', label: 'Мой бизнес', href: '#/business', icon: 'briefcase', only: 'business' },
      { id: 'executors', label: 'Исполнители', href: '#/executors', icon: 'users', only: 'business' },
    ],
  },
  {
    id: 'career',
    title: 'Карьера',
    only: 'executor',
    items: [
      { id: 'resume', label: 'Моё резюме', href: '#/resume', icon: 'filecheck' },
      { id: 'openings', label: 'Вакансии и стажировки', href: '#/openings', icon: 'search' },
      { id: 'invitations', label: 'Приглашения', href: '#/invitations', icon: 'chat' },
      { id: 'contests', label: 'Конкурсы', href: '#/contests', icon: 'star' },
    ],
  },
  {
    // отдельной строкой ниже основных разделов, без заголовка группы (финальный макет)
    only: 'business',
    items: [{ id: 'hire', label: 'Подбор специалистов', href: '#/hire', icon: 'users' }],
  },
];

const TITLES = {
  cabinet: 'Обзор',
  projects: 'Проекты',
  assistant: 'Помощник',
  project: 'Проект',
  report: 'Результат диагностики',
  onepager: 'Одностраничник',
  match: 'Подбор исполнителей',
  executors: 'Исполнители',
  executor: 'Исполнитель',
  pilots: 'Пилоты',
  business: 'Мой бизнес',
  pilot: 'Пилот',
  resume: 'Моё резюме',
  openings: 'Вакансии и стажировки',
  invitations: 'Приглашения',
  hire: 'Подбор специалистов',
  favorites: 'Избранное',
  settings: 'Настройки',
  cases: 'Учебник кейсов',
  home: 'Главная страница',
  setup: 'Подготовка данных',
  contests: 'Конкурсы прототипов',
  contest: 'Конкурс прототипов',
};

const shell = { built: false, userId: null, overview: null, path: '' };
const $sidebar = document.getElementById('sidebar');
const $head = document.getElementById('apphead');
const $overlay = document.getElementById('sidebarOverlay');

function activeNavId(path) {
  const parts = path.split('/').filter(Boolean);
  const [a, b] = parts;
  if (!a) return 'cabinet';
  return { project: 'projects', match: 'executors', executor: 'executors', pilot: 'business', pilots: 'business', contest: 'contests' }[a] || a;
}

function firstName(u) {
  return (u?.name || '').trim().split(/\s+/)[0] || 'коллега';
}

function folded(id) {
  try {
    return localStorage.getItem(`kd-sec-${id}`) === '1';
  } catch {
    return false;
  }
}

// после смены имени в настройках — перерисовать боковое меню
// Фото профиля: обрезаем по центру до квадрата 256×256 и сжимаем в JPEG прямо в браузере
function wireAvatar() {
  const btn = document.getElementById('sbAvatar');
  const input = document.getElementById('sbAvatarFile');
  if (!btn || !input) return;
  btn.onclick = () => input.click();
  input.onchange = async () => {
    const f = input.files[0];
    input.value = '';
    if (!f) return;
    if (!/^image\/(jpeg|png|webp)$/.test(f.type)) return toast('Нужна картинка JPG, PNG или WebP', true);
    if (f.size > 15 * 1024 * 1024) return toast('Фото больше 15 МБ', true);
    try {
      const img = await new Promise((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = () => reject(new Error('Не удалось открыть фото'));
        i.src = URL.createObjectURL(f);
      });
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 256;
      canvas.getContext('2d').drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 256, 256);
      URL.revokeObjectURL(img.src);
      const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.88));
      const res = await fetch('/api/me/avatar', { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: blob, credentials: 'same-origin' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Не удалось загрузить фото');
      state.user = data.user;
      shellRefreshUser();
      toast('Фото профиля обновлено');
    } catch (e) {
      toast(e.message, true);
    }
  };
}

// Список чатов помощника в боковом меню
const SB_CHATS = { list: [], active: null };
function shellChats(list, active) {
  if (Array.isArray(list)) SB_CHATS.list = list;
  if (active !== undefined) SB_CHATS.active = active;
  const box = document.getElementById('sbChats');
  if (!box) return;
  const cur = (location.hash.match(/^#\/assistant\/(ach-[\w]+)/) || [])[1] || (location.hash.startsWith('#/assistant') ? SB_CHATS.active : null);
  const items = SB_CHATS.list.filter((c) => c.title && c.title !== 'Новый чат');
  // отметка о новом сообщении помощника (он сам написал, например, про подтверждённый кейс)
  const unread = items.filter((c) => c.unread && c.id !== cur).length;
  const asLink = document.querySelector('.sb-link[data-id="assistant"]');
  if (asLink) {
    asLink.querySelector('.sb-unread')?.remove();
    if (unread) asLink.insertAdjacentHTML('beforeend', `<span class="sb-unread" title="Новое сообщение помощника" aria-label="Новых сообщений: ${unread}"></span>`);
  }
  box.innerHTML = items
    .map(
      (c) => `<div class="sb-chat${c.id === cur ? ' active' : ''}${c.unread && c.id !== cur ? ' is-unread' : ''}"><a href="#/assistant/${esc(c.id)}" title="${esc(c.title)}">${esc(c.title)}</a><button type="button" data-del-chat="${esc(c.id)}" title="Удалить чат" aria-label="Удалить чат «${esc(c.title)}»">${icon('x', 13)}</button></div>`,
    )
    .join('');
  box.querySelectorAll('[data-del-chat]').forEach(
    (b) =>
      (b.onclick = async (e) => {
        e.preventDefault();
        const id = b.dataset.delChat;
        const title = SB_CHATS.list.find((c) => c.id === id)?.title || 'чат';
        if (!confirm(`Удалить чат «${title}»? Переписку нельзя будет восстановить.`)) return;
        try {
          const r = await api(`/assistant/chats/${id}`, { method: 'DELETE' });
          shellChats(r.chats);
          if (cur === id) location.hash = '#/assistant';
        } catch (err) {
          toast(err.message, true);
        }
      }),
  );
}
async function shellLoadChats() {
  if (!state.user || !['business', 'executor'].includes(state.user.role)) return;
  try {
    shellChats((await api('/assistant/chats')).chats);
  } catch {
    /* список чатов не критичен */
  }
}

// Проекты в боковой панели: раскрываются в разделе «Проекты», название открывает проект
const SB_PROJECTS = { list: null, loading: null };
async function shellLoadProjects(force) {
  if (state.user?.role !== 'business') return;
  if (SB_PROJECTS.loading && !force) return SB_PROJECTS.loading;
  SB_PROJECTS.loading = api('/solutions')
    .then((r) => (SB_PROJECTS.list = r.projects || []))
    .catch(() => (SB_PROJECTS.list = SB_PROJECTS.list || []))
    .finally(() => (SB_PROJECTS.loading = null));
  await SB_PROJECTS.loading;
  shellProjects();
}
function shellProjects() {
  const box = document.getElementById('sbProjects');
  if (!box) return;
  const path = location.hash.replace(/^#/, '');
  const inProjects = /^\/(projects|project)(\/|$)/.test(path);
  const cur = (path.match(/^\/project\/([\w-]+)/) || [])[1];
  const list = SB_PROJECTS.list || [];
  box.hidden = !inProjects || !list.length;
  box.innerHTML = list
    .map((p) => `<a class="sb-sub${p.id === cur ? ' active' : ''}" href="#/project/${esc(p.id)}" title="${esc(p.title)}">${esc(p.title)}</a>`)
    .join('');
  if (inProjects && SB_PROJECTS.list === null) shellLoadProjects();
}

function shellRefreshUser() {
  buildSidebar();
}

function buildSidebar() {
  const u = state.user;
  const forRole = (x) => !x.only || x.only === u?.role;
  const groups = NAV.filter(forRole).map((g) => {
    const items = g.items
      .filter(forRole)
      .map((it) => {
        const link = `<a class="sb-link" href="${it.href}" data-id="${it.id}"${it.action ? ` data-action="${it.action}" role="button"` : ''} data-label="${esc(it.label.toLowerCase())}" title="${esc(it.label)}">
          <span class="sb-ico">${icon(it.icon)}</span><span class="sb-text">${esc(it.label)}</span></a>`;
        // у «Помощника» — кнопка нового чата и список сохранённых чатов
        if (it.id === 'assistant')
          return u.role === 'executor'
            ? `${link}<a class="sb-link sb-sublink" href="#/assistant/new" data-id="assistant-new" data-label="новый чат"><span class="sb-ico">${icon('plus', 18)}</span><span class="sb-text">Новый чат</span></a><div class="sb-chats" id="sbChats"></div>`
            : `${link}<div class="sb-chats" id="sbChats"></div>`;
        if (it.id === 'projects') return `${link}<div class="sb-projects" id="sbProjects" hidden></div>`;
        return link;
      })
      .join('');
    if (!g.title) return `<div class="sb-group">${items}</div>`;
    const isFolded = folded(g.id);
    return `<div class="sb-group${isFolded ? ' is-folded' : ''}" data-group="${g.id}">
      <button type="button" class="sb-section" aria-expanded="${!isFolded}"><span>${esc(g.title)}</span>${icon('chev', 13)}</button>
      <div class="sb-items"><div class="sb-items-inner">${items}</div></div>
    </div>`;
  }).join('');

  $sidebar.innerHTML = `
    <div class="sb-top">
      <a class="sb-logo" href="#/cabinet" aria-label="К делу — обзор">
        <img class="sb-logo-full" src="/logo.svg" alt="К делу" width="78" height="35">
        <img class="sb-logo-mark" src="/favicon.svg" alt="К делу" width="26" height="26">
      </a>
    </div>
    <label class="sb-search">
      ${icon('search', 16)}
      <input id="sbSearch" type="search" placeholder="Поиск по разделам" autocomplete="off" aria-label="Поиск по разделам">
      <kbd>Ctrl K</kbd>
    </label>
    <nav class="sb-nav" id="sbNav">${groups}<p class="sb-empty" hidden>Ничего не нашлось</p></nav>
    <div class="sb-foot">
      <p class="sb-legal"><a href="/offer.html" target="_blank" rel="noopener">Оферта</a> · <a href="/privacy.html" target="_blank" rel="noopener">Политика ПД</a> · <a href="/consent.html" target="_blank" rel="noopener">Согласие</a></p>
      <div class="sb-menu" id="sbMenu" role="menu" hidden>
        ${u.role === 'executor' ? `<a role="menuitem" class="sb-menu-item" href="#/projects">${icon('folder', 16)}Мои проекты</a>` : ''}
        ${u.role === 'executor'
          ? `<a role="menuitem" class="sb-menu-item" href="#/resume">${icon('filecheck', 16)}Резюме</a>`
          : `<a role="menuitem" class="sb-menu-item" href="#/hire">${icon('filecheck', 16)}Анкета компании</a>`}
        <button role="menuitem" type="button" class="sb-menu-item" id="sbRole">${icon('compare', 16)}${u.role === 'executor' ? 'Перейти в роль бизнеса' : 'Перейти в роль исполнителя'}</button>
        <a role="menuitem" class="sb-menu-item" href="#/settings">${icon('settings', 16)}Настройки</a>
        <a role="menuitem" class="sb-menu-item" href="#/cases">${icon('book', 16)}Учебник кейсов</a>
        <div class="sb-menu-sep"></div>
        <button role="menuitem" type="button" class="sb-menu-item danger" id="sbLogout">${icon('logout', 16)}Выйти</button>
      </div>
      <div class="sb-userbar">
      <button type="button" class="sb-avatar sb-avatar-btn" id="sbAvatar" title="Загрузить фото" aria-label="Загрузить фото профиля">${u.avatar ? `<img src="${esc(u.avatar)}" alt="">` : esc((u.name || '?').trim()[0] || '?').toUpperCase()}<span class="sb-avatar-cam" aria-hidden="true">${icon('camera', 16)}</span></button>
      <input type="file" id="sbAvatarFile" accept="image/jpeg,image/png,image/webp" hidden>
      <button type="button" class="sb-user" id="sbUser" aria-haspopup="menu" aria-expanded="false" title="${esc(u.email)}">
        <span class="sb-user-info"><b>${esc(u.name)}</b><small>${esc(u.roleLabel || '')}</small></span>
        <span class="sb-user-chev">${icon('chev', 15)}</span>
      </button>
      </div>
    </div>`;
  wireAvatar();
  shellChats();
  shellLoadChats();
  SB_PROJECTS.list = null;
  shellProjects();

  // сворачивание групп
  $sidebar.querySelectorAll('.sb-section').forEach((btn) => {
    btn.onclick = () => {
      const g = btn.closest('.sb-group');
      const now = !g.classList.contains('is-folded');
      g.classList.toggle('is-folded', now);
      btn.setAttribute('aria-expanded', String(!now));
      try {
        localStorage.setItem(`kd-sec-${g.dataset.group}`, now ? '1' : '0');
      } catch {}
    };
  });


  // поиск по разделам
  const search = document.getElementById('sbSearch');
  search.oninput = () => filterNav(search.value);
  search.onkeydown = (e) => {
    if (e.key === 'Enter') {
      const first = $sidebar.querySelector('.sb-link:not([hidden])');
      if (first) {
        first.click();
        search.value = '';
        filterNav('');
        search.blur();
      }
    }
    if (e.key === 'Escape') {
      search.value = '';
      filterNav('');
      search.blur();
    }
  };

  // меню профиля
  const menu = document.getElementById('sbMenu');
  const userBtn = document.getElementById('sbUser');
  userBtn.onclick = (e) => {
    e.stopPropagation();
    const open = menu.hidden;
    if (open) menu.hidden = false;
    else kdHide(menu);
    userBtn.setAttribute('aria-expanded', String(open));
    userBtn.classList.toggle('open', open);
  };
  menu.onclick = (e) => e.stopPropagation();
  menu.querySelectorAll('a').forEach((a) => (a.onclick = () => closeMenus()));
  // быстрое переключение роли (account.js: kdSwitchRole); первый вход в роль — через Настройки,
  // там спросим недостающее (дату рождения исполнителю, компанию бизнесу)
  document.getElementById('sbRole').onclick = async () => {
    closeMenus();
    const to = u.role === 'executor' ? 'business' : 'executor';
    if (!(u.roles || []).includes(to)) {
      sessionStorage.setItem('kdRoleFocus', '1');
      if (location.hash === '#/settings') router();
      else location.hash = '#/settings';
      return;
    }
    if (!confirmSwitch(to)) return;
    try {
      await kdSwitchRole(to);
    } catch (err) {
      toast(err.message, true);
    }
  };
  document.getElementById('sbLogout').onclick = () => {
    closeMenus();
    logout();
  };

  // на телефоне меню закрывается после перехода
  $sidebar.querySelectorAll('.sb-link').forEach((a) => a.addEventListener('click', closeMobileMenu));
}

function filterNav(q) {
  const query = q.trim().toLowerCase();
  let any = false;
  $sidebar.querySelectorAll('.sb-group').forEach((g) => {
    let groupAny = false;
    g.querySelectorAll('.sb-link').forEach((a) => {
      const hit = !query || a.dataset.label.includes(query);
      a.hidden = !hit;
      groupAny = groupAny || hit;
    });
    g.hidden = !groupAny;
    if (query) g.classList.add('is-searching');
    else g.classList.remove('is-searching');
    any = any || groupAny;
  });
  $sidebar.querySelector('.sb-empty').hidden = any;
}

function buildHead() {
  $head.innerHTML = `
    <button type="button" class="ah-btn ah-menu" id="ahMenu" aria-label="Открыть меню">${icon('menu', 20)}</button>
    <div class="ah-title"><h1 id="ahTitle"></h1></div>
    <div class="ah-right">
      <span class="ah-chip" id="ahAi"></span>
      <div class="ah-notif">
        <button type="button" class="ah-btn" id="ahBell" aria-haspopup="true" aria-expanded="false" title="Уведомления" aria-label="Уведомления">${icon('bell', 19)}<span class="ah-badge" id="ahBadge" hidden></span></button>
        <div class="ah-panel" id="ahPanel" hidden></div>
      </div>
    </div>`;
  document.getElementById('ahMenu').onclick = openMobileMenu;
  const ai = document.getElementById('ahAi');
  if (ai) ai.hidden = true; // меток ИИ в интерфейсе нет
  const bell = document.getElementById('ahBell');
  const panel = document.getElementById('ahPanel');
  bell.onclick = async (e) => {
    e.stopPropagation();
    const open = panel.hidden;
    closeMenus();
    if (!open) return;
    panel.hidden = false;
    bell.setAttribute('aria-expanded', 'true');
    panel.innerHTML = '<p class="ah-panel-empty"><span class="loader"></span></p>';
    await refreshOverview();
    drawNotifications();
  };
  panel.onclick = (e) => e.stopPropagation();
}

// что требует внимания: по статусам пилотов
function notifications() {
  const pilots = shell.overview?.pilots || [];
  const need = {
    created: 'внесите сумму в эскроу',
    submitted: 'результат сдан — проверьте KPI и примите',
    disputed: 'открыт спор — нужен арбитраж',
    paid_escrow: 'ждём, когда исполнитель начнёт работу',
    in_progress: 'исполнитель в работе',
  };
  return pilots
    .filter((p) => need[p.status])
    .map((p) => ({ p, text: need[p.status], urgent: ['created', 'submitted', 'disputed'].includes(p.status) }));
}

function drawNotifications() {
  const panel = document.getElementById('ahPanel');
  if (!panel || panel.hidden) return;
  const list = notifications();
  panel.innerHTML = `<p class="ah-panel-title">Уведомления</p>${
    list.length
      ? list
          .map(
            ({ p, text, urgent }) => `<a class="ah-note${urgent ? ' urgent' : ''}" href="#/pilot/${esc(p.id)}">
          <i></i><span><b>${esc(p.title)}</b><small>${esc(text)}</small></span></a>`,
          )
          .join('')
      : '<p class="ah-panel-empty">Всё спокойно: действий по пилотам не требуется.</p>'
  }`;
  panel.querySelectorAll('a').forEach((a) => (a.onclick = () => closeMenus()));
}

async function refreshOverview() {
  if (!state.user) return;
  try {
    shell.overview = await api('/me/overview');
  } catch {
    return;
  }
  const n = notifications().filter((x) => x.urgent).length;
  const badge = document.getElementById('ahBadge');
  if (badge) {
    badge.hidden = n === 0;
    badge.textContent = String(n);
  }
}

// Скрыть элемент с анимацией сворачивания (motion.css: .is-closing), затем выставить hidden
const kdReduced = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
function kdHide(el, ms = 150) {
  if (!el || el.hidden || el.classList.contains('is-closing')) return;
  if (kdReduced()) {
    el.hidden = true;
    return;
  }
  el.classList.add('is-closing');
  setTimeout(() => {
    el.hidden = true;
    el.classList.remove('is-closing');
  }, ms);
}

function closeMenus() {
  const menu = document.getElementById('sbMenu');
  if (menu && !menu.hidden) {
    kdHide(menu);
    document.getElementById('sbUser').setAttribute('aria-expanded', 'false');
    document.getElementById('sbUser').classList.remove('open');
  }
  const panel = document.getElementById('ahPanel');
  if (panel && !panel.hidden) {
    kdHide(panel);
    document.getElementById('ahBell').setAttribute('aria-expanded', 'false');
  }
}

function openMobileMenu() {
  document.body.classList.add('sb-open');
  $overlay.hidden = false;
}
function closeMobileMenu() {
  document.body.classList.remove('sb-open');
  $overlay.hidden = true;
}

function setTitle(path) {
  const t = document.getElementById('ahTitle');
  if (!t) return;
  const sec = path.split('/').filter(Boolean)[0] || 'cabinet';
  // в шапке только название страницы — без «Кабинет · роль» и без подзаголовка (финальный макет)
  t.textContent = TITLES[sec] || 'К делу';
  document.body.dataset.section = sec;
  document.title = `${t.textContent} — К делу`;
  // Заголовок страницы уже в шапке кабинета — такой же h1 в самой странице не дублируем.
  const h1 = document.querySelector('#app h1');
  if (h1 && h1.textContent.trim() === t.textContent.trim()) h1.classList.add('dup-title');
}

// Вызывается из drawAuthLink (вход/выход) и при загрузке.
// Главная (лендинг) показывается целиком, как гостю: без бокового меню и шапки кабинета.
function onLanding() {
  return document.body.classList.contains('is-landing');
}
function syncShellVisibility() {
  const on = Boolean(state.user) && !onLanding();
  document.body.classList.toggle('is-auth', on);
  $sidebar.hidden = !on;
  $head.hidden = !on;
  if (!on) closeMobileMenu();
}

function applyShell() {
  const u = state.user;
  syncShellVisibility();
  if (!u) {
    shell.built = false;
    shell.userId = null;
    shell.overview = null;
    $sidebar.innerHTML = '';
    $head.innerHTML = '';
    closeMobileMenu();
    document.title = 'К делу — готовые инструменты и внедрение под ключ';
    return;
  }
  const path = location.hash.replace(/^#/, '') || '/';
  if (path === '/' || path === '') {
    location.replace('#/cabinet');
  }
  if (!shell.built || shell.userId !== u.id) {
    buildSidebar();
    buildHead();
    shell.built = true;
    shell.userId = u.id;
    shellAfterRoute(path);
  }
}

// Хук роутера app.js: вошедшего с главной ведём в кабинет (лендинг — по «Главная страница»).
// Разделы по ролям: бизнес-инструменты исполнителю не нужны, а резюме и отклики — бизнесу.
const BUSINESS_ONLY = new Set(['business', 'project', 'diagnostic', 'report', 'onepager', 'match', 'setup', 'pilots', 'pilot', 'executors', 'executor', 'agents', 'hire']);
const EXECUTOR_ONLY = new Set(['resume', 'openings', 'invitations']);

function shellBeforeRoute(path) {
  if (state.user && (path === '/' || path === '')) {
    location.replace('#/cabinet');
    return true;
  }
  const section = path.split('/')[1] || '';
  const role = state.user?.role;
  // диагностики больше нет: задачу описывают помощнику, результат — в «Проектах»
  if (role === 'business' && ['diagnostic', 'report', 'onepager', 'setup'].includes(section)) {
    location.replace('#/projects');
    return true;
  }
  if ((role === 'executor' && BUSINESS_ONLY.has(section)) || (role === 'business' && EXECUTOR_ONLY.has(section))) {
    location.replace('#/cabinet');
    return true;
  }
  syncShellVisibility();
  return false;
}

function shellAfterRoute(path) {
  shell.path = path;
  syncShellVisibility();
  if (typeof assistantSync === 'function') assistantSync();
  if (!state.user) return;
  shellChats(); // подсветка открытого чата
  if (onLanding()) {
    document.title = 'К делу — готовые инструменты и внедрение под ключ';
    return;
  }
  const id = activeNavId(path);
  // на странице помощника заголовок не дублируем — раздел и так виден в боковом меню
  document.body.classList.toggle('no-ah-title', id === 'assistant');
  $sidebar.querySelectorAll('.sb-link').forEach((a) => {
    const on = a.dataset.id === id;
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  setTitle(path);
  shellProjects(); // список проектов раскрыт в разделе «Проекты», текущий — белой плашкой
  closeMenus();
  closeMobileMenu();
  refreshOverview();
  if (id !== 'assistant') shellLoadChats(); // новое сообщение помощника видно и без перезагрузки
}

// Встраиваемся в auth.js: после входа/выхода перестраиваем оболочку.
const drawAuthLinkBase = drawAuthLink;
// eslint-disable-next-line no-global-assign
drawAuthLink = function () {
  drawAuthLinkBase();
  applyShell();
};

document.addEventListener('click', closeMenus);
$overlay.addEventListener('click', closeMobileMenu);
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && state.user) {
    e.preventDefault();
    if (window.matchMedia('(max-width: 900px)').matches) openMobileMenu();
    document.documentElement.classList.remove('sb-collapsed');
    document.getElementById('sbSearch')?.focus();
  }
  if (e.key === 'Escape') {
    closeMenus();
    closeMobileMenu();
  }
});

// auth.js мог уже узнать пользователя до загрузки этого файла
if (state.user) applyShell();
