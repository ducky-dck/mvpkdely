'use strict';
// Конструктор резюме исполнителя: 11 блоков-аккордеонов, полнота (рейтинг резюме — только для системы, на экран не выводится),
// «О себе» в диалоге с помощником, подсказки навыков, видимость резюме для бизнеса.
// Использует общие утилиты app.js: esc, api, render, toast, busy, routes.

const RS = { data: null, open: null, chat: [] };

// 21 год, 22 года, 25 лет
const yearsWord = (n) => {
  const d = n % 10, h = n % 100;
  return `${n} ${d === 1 && h !== 11 ? 'год' : d >= 2 && d <= 4 && (h < 12 || h > 14) ? 'года' : 'лет'}`;
};

const OPTS = {
  workplace: [['office', 'Офис'], ['remote', 'Удалённо'], ['hybrid', 'Гибрид'], ['any', 'Неважно']],
  employment: [['internship', 'Стажировка'], ['part', 'Частичная занятость'], ['full', 'Полная занятость'], ['project', 'Проектная работа']],
  degree: [['student', 'Студент'], ['school', 'Школа'], ['college', 'Колледж'], ['bachelor', 'Бакалавриат'], ['specialist', 'Специалитет'], ['master', 'Магистратура'], ['phd', 'Аспирантура']],
  level: [['A1', 'A1 — начальный'], ['A2', 'A2 — элементарный'], ['B1', 'B1 — средний'], ['B2', 'B2 — выше среднего'], ['C1', 'C1 — продвинутый'], ['C2', 'C2 — свободный'], ['native', 'Родной']],
  achType: [['diploma', 'Диплом'], ['certificate', 'Сертификат'], ['internship', 'Стажировка или практика'], ['award', 'Награда'], ['olympiad', 'Олимпиада'], ['other', 'Другое']],
};

// Поля списковых блоков: [ключ, подпись, тип, плейсхолдер/опции]
const LIST_FIELDS = {
  experience: [['role', 'Должность', 'text', 'Бариста, стажёр-аналитик'], ['company', 'Компания', 'text', '«Хлебный двор»'], ['from', 'Начало', 'month'], ['to', 'Окончание', 'month', 'пусто — по сей день'], ['text', 'Что делали и чего добились', 'area', 'Вела учёт остатков, сократила списания на 10%']],
  cases: [['title', 'Название', 'text', 'Changellenge Cup, хакатон «Цифровой прорыв»'], ['year', 'Год', 'year'], ['place', 'Результат', 'text', 'Финалист, 2 место, участник'], ['result', 'Что сделали', 'area', 'Модель прогноза спроса для сети кофеен']],
  education: [['institution', 'Учебное заведение', 'text', 'КубГУ'], ['faculty', 'Факультет, специальность', 'text', 'Прикладная информатика'], ['degree', 'Уровень', 'select', 'degree'], ['yearEnd', 'Год окончания', 'year']],
  courses: [['title', 'Курс', 'text', 'Аналитик данных'], ['org', 'Организатор', 'text', 'Яндекс Практикум'], ['year', 'Год', 'year']],
  languages: [['name', 'Язык', 'text', 'Английский'], ['level', 'Уровень', 'select', 'level']],
  achievements: [['title', 'Достижение', 'text', 'Диплом победителя олимпиады по экономике'], ['type', 'Тип', 'select', 'achType'], ['issuer', 'Кем выдано', 'text', 'Финансовый университет'], ['year', 'Год', 'year'], ['fileId', 'Подтверждающий документ', 'file']],
};
const LIST_ADD = { experience: 'Добавить место работы', cases: 'Добавить чемпионат', education: 'Добавить учёбу', courses: 'Добавить курс', languages: 'Добавить язык', achievements: 'Добавить достижение' };
const BLOCK_HINT = {
  personal: 'Имя и желаемая должность — с них бизнес начинает читать резюме.',
  contacts: 'Контакты видит только бизнес, чьё приглашение вы приняли, — или все, если вы сами это разрешите ниже.',
  format: 'Укажите, как хотите работать. До 25 лет мы в первую очередь предлагаем оплачиваемые стажировки.',
  experience: 'Подработка, практика, стажировка, волонтёрство — всё считается опытом.',
  cases: 'Кейс-чемпионаты и хакатоны хорошо показывают, как вы решаете задачи.',
  achievements: 'Дипломы, сертификаты, награды. Приложите документ или фото — подтверждённые достижения заметнее для бизнеса. Файлы загружаются в разделе «Документы» вверху.',
  languages: 'Укажите хотя бы родной язык.',
};

const opt = (list, v) => OPTS[list].map(([k, t]) => `<option value="${k}"${k === v ? ' selected' : ''}>${esc(t)}</option>`).join('');
const statusIco = (ok) =>
  ok
    ? '<svg class="rs-ok" width="20" height="20" viewBox="0 0 20 20" aria-label="заполнено"><circle cx="10" cy="10" r="9" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m6 10.2 2.7 2.6L14 7.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>'
    : '<svg class="rs-todo" width="20" height="20" viewBox="0 0 20 20" aria-label="не заполнено"><circle cx="10" cy="10" r="9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-dasharray="3 3"/></svg>';

function ring(percent) {
  const c = 2 * Math.PI * 26;
  return `<svg class="rs-ring" width="68" height="68" viewBox="0 0 68 68" aria-hidden="true">
    <circle cx="34" cy="34" r="26" fill="none" stroke="#e7f3ff" stroke-width="7"/>
    <circle cx="34" cy="34" r="26" fill="none" stroke="var(--accent)" stroke-width="7" stroke-linecap="round" stroke-dasharray="${(c * percent) / 100} ${c}" transform="rotate(-90 34 34)"/>
    <text x="34" y="39" text-anchor="middle" font-size="15" font-weight="800" fill="var(--ink)">${percent}%</text></svg>`;
}

// ---------- формы блоков ----------
function listEntry(blockId, e = {}, i) {
  const fields = LIST_FIELDS[blockId]
    .map(([k, label, type, ph]) => {
      const id = `${blockId}-${i}-${k}`;
      const v = e[k] ?? '';
      let input;
      if (type === 'area') input = `<textarea id="${id}" data-k="${k}" rows="2" maxlength="600" placeholder="${esc(ph || '')}">${esc(v)}</textarea>`;
      else if (type === 'select') input = `<select id="${id}" data-k="${k}"><option value="">—</option>${opt(ph, v)}</select>`;
      else if (type === 'month') input = `<input id="${id}" data-k="${k}" type="month" value="${esc(v)}" ${ph ? `title="${esc(ph)}"` : ''}>`;
      else if (type === 'year') input = `<input id="${id}" data-k="${k}" type="number" inputmode="numeric" min="1950" max="2100" placeholder="2025" value="${esc(v)}">`;
      else if (type === 'file') {
        const files = RS.data?.resume?.files || [];
        input = files.length
          ? `<select id="${id}" data-k="${k}"><option value="">Без документа</option>${files.map((f) => `<option value="${f.id}"${f.id === v ? ' selected' : ''}>${esc(f.name)}</option>`).join('')}</select>`
          : `<div class="rs-static">Сначала загрузите файл в «Документы»</div>`;
      } else input = `<input id="${id}" data-k="${k}" type="text" maxlength="150" placeholder="${esc(ph || '')}" value="${esc(v)}">`;
      return `<div class="rs-f${type === 'area' ? ' rs-wide' : ''}"><label for="${id}">${esc(label)}</label>${input}</div>`;
    })
    .join('');
  // id достижения сохраняем: по нему сервер оставляет пометку «Подтверждено платформой» после правки
  const keep = blockId === 'achievements' && e.id ? `<input type="hidden" data-k="id" value="${esc(e.id)}">` : '';
  const badge = blockId === 'achievements' && e.verified === 'platform' ? `<div class="rs-f rs-wide">${verifiedBadge(e)}</div>` : '';
  return `<div class="rs-entry" data-i="${i}">${badge}${fields}${keep}<button type="button" class="rs-del" data-del aria-label="Удалить запись">Удалить</button></div>`;
}

// «Подтверждено платформой»: результат принят заказчиком по KPI (lib/verified-case.js)
const vcNum = (n) => String(n).replace('.', ',');
function verifiedBadge(a) {
  const kpis = (a.kpis || []).map((k) => `${esc(k.name)}: ${vcNum(k.baseline)} → ${vcNum(k.actual)}${k.unit ? ` ${esc(k.unit)}` : ''} (цель ${vcNum(k.target)})`).join('; ');
  return `<span class="vc-badge" title="Результат принят заказчиком по KPI на платформе">✓ Подтверждено платформой</span>${kpis ? ` <span class="vc-kpi">${kpis}</span>` : ''}${a.link ? ` <a class="vc-link" href="${esc(a.link)}">кейс на платформе</a>` : ''}`;
}

function blockForm(id, r, profile) {
  const hint = BLOCK_HINT[id] ? `<p class="rs-hint">${esc(BLOCK_HINT[id])}</p>` : '';
  switch (id) {
    case 'personal':
      return `${hint}<div class="rs-grid">
        <div class="rs-f"><label for="p-first">Имя</label><input id="p-first" data-k="firstName" maxlength="60" value="${esc(r.personal.firstName)}"></div>
        <div class="rs-f"><label for="p-last">Фамилия</label><input id="p-last" data-k="lastName" maxlength="60" value="${esc(r.personal.lastName)}"></div>
        <div class="rs-f rs-wide"><label for="p-pos">Желаемая должность</label><input id="p-pos" data-k="position" maxlength="100" placeholder="Стажёр-аналитик, SMM-специалист, бариста" value="${esc(r.personal.position)}"></div>
        <div class="rs-f"><label>Дата рождения</label><div class="rs-static">${profile.birthDate ? esc(new Date(profile.birthDate).toLocaleDateString('ru-RU')) + ` · ${yearsWord(profile.age)}` : '—'}</div></div>
        <div class="rs-f"><label>Регион</label><div class="rs-static">${esc(profile.region || '—')}</div></div>
        <label class="rs-check rs-wide"><input type="checkbox" data-k="relocate"${r.personal.relocate ? ' checked' : ''}> Готов(а) к переезду</label>
      </div>`;
    case 'about':
      return `<div class="rs-f"><label for="aboutText">О себе <span class="rs-count" id="aboutCount">${r.about.length} / 1200</span></label>
        <textarea id="aboutText" rows="6" maxlength="1200" placeholder="Пока пусто. Ответьте помощнику — или напишите сами.">${esc(r.about)}</textarea></div>
        <div class="rs-chat" id="aboutChat" aria-live="polite"></div>
        <form class="rs-ask" id="aboutAsk"><input id="aboutInput" maxlength="600" placeholder="Ответьте помощнику" autocomplete="off"><button class="btn" type="submit">Отправить</button></form>`;
    case 'contacts':
      return `${hint}<div class="rs-grid">
        <div class="rs-f"><label for="c-phone">Телефон</label><input id="c-phone" data-k="phone" type="tel" inputmode="tel" maxlength="30" placeholder="+7 900 000-00-00" value="${esc(r.contacts.phone)}"></div>
        <div class="rs-f"><label for="c-tg">Telegram</label><input id="c-tg" data-k="telegram" maxlength="40" placeholder="@username" value="${esc(r.contacts.telegram)}"></div>
        <div class="rs-f rs-wide"><label for="c-email">Почта</label><input id="c-email" data-k="email" type="email" maxlength="254" value="${esc(r.contacts.email)}"></div>
      </div>`;
    case 'format':
      return `${hint}<div class="rs-grid">
        <div class="rs-f"><label for="f-wp">Где работать</label><select id="f-wp" data-k="workplace"><option value="">—</option>${opt('workplace', r.format.workplace)}</select></div>
        <div class="rs-f"><label for="f-em">Занятость</label><select id="f-em" data-k="employment"><option value="">—</option>${opt('employment', r.format.employment)}</select></div>
        <div class="rs-f rs-wide"><label for="f-sal">Ожидания по оплате, ₽/мес</label><input id="f-sal" data-k="salaryFrom" type="number" inputmode="numeric" min="0" step="1000" placeholder="Например, 40000" value="${esc(r.format.salaryFrom ?? '')}"></div>
      </div>`;
    case 'skills':
      return `<div class="rs-skills" id="skillsBox">${skillsHtml(r.skills)}</div>
        <div class="rs-suggest" id="skillsSuggest"><button type="button" class="btn secondary" id="skillsAi">Подобрать навыки по резюме</button></div>`;
    default:
      return `${hint}<div class="rs-list" data-list="${id}">${(r[id] || []).map((e, i) => listEntry(id, e, i)).join('')}</div>
        <button type="button" class="rs-add" data-add="${id}">+ ${esc(LIST_ADD[id])}</button>`;
  }
}

function skillsHtml(s) {
  const chips = (kind) =>
    (s[kind] || []).map((x, i) => `<span class="rs-chip">${esc(x)}<button type="button" data-rm="${kind}:${i}" aria-label="Убрать ${esc(x)}">×</button></span>`).join('');
  return ['hard', 'soft']
    .map(
      (kind) => `<div class="rs-skillset" data-kind="${kind}">
      <div class="rs-skillhead"><b>${kind === 'hard' ? 'Hard skills' : 'Soft skills'}</b><small>${kind === 'hard' ? 'инструменты и методы' : 'как вы работаете с людьми и задачами'}</small><span>${(s[kind] || []).length} из 10</span></div>
      <div class="rs-chips">${chips(kind)}</div>
      <input class="rs-skillinput" data-add-skill="${kind}" maxlength="50" placeholder="Добавить свой навык и нажать Enter">
    </div>`,
    )
    .join('');
}

// ---------- сбор значения блока из формы ----------
function readBlock(id, el) {
  const val = (sel) => el.querySelector(sel);
  if (id === 'about') return val('#aboutText').value;
  if (id === 'skills') return RS.data.resume.skills;
  if (LIST_FIELDS[id]) {
    return [...el.querySelectorAll('.rs-entry')].map((row) => {
      const o = {};
      row.querySelectorAll('[data-k]').forEach((f) => (o[f.dataset.k] = f.value));
      return o;
    });
  }
  const o = {};
  el.querySelectorAll('[data-k]').forEach((f) => (o[f.dataset.k] = f.type === 'checkbox' ? f.checked : f.value));
  return o;
}

async function saveBlock(id, value, { quiet = false, source } = {}) {
  RS.data = await api(`/resume/blocks/${id}`, { method: 'PUT', body: { value, source } });
  if (!quiet) toast('Сохранено');
}

// ---------- экран ----------
async function viewResume() {
  try {
    RS.data = await api('/resume');
  } catch (e) {
    if (e.status === 403) {
      render(`<div class="card"><h2>Резюме — для исполнителей</h2><p class="muted">${esc(e.message)}</p><a class="btn" href="#/cabinet">В кабинет</a></div>`);
      return;
    }
    throw e;
  }
  drawResume();
}

function drawResume() {
  const { resume: r, blocks, completeness: c, profile } = RS.data;
  const nextId = blocks.find((b) => !c.filled.includes(b.id))?.id || blocks[0].id;
  render(`
  <div class="rs-page rs2">
    <section class="rs2-head">
      <div class="rs2-progress"><span>Заполнено ${c.count} из ${c.total} блоков${profile.young ? ' · молодой специалист' : ''}</span><b>${c.percent}%</b></div>
      <div class="rs2-bar" role="progressbar" aria-valuenow="${c.percent}" aria-valuemin="0" aria-valuemax="100"><i style="width:${c.percent}%"></i></div>
      <div class="rs2-links"><button type="button" class="rs2-link" id="rsDocs">Документы${(r.files || []).length ? ` · ${r.files.length}` : ''}</button><a class="rs2-link" href="#/resume/preview">Предпросмотр</a></div>
    </section>

    ${RS.importOpen ? importPanel(r) : ''}

    <section class="ov2-sec"><div><h2 class="ov2-h">Как хотите начать?</h2><p class="hr2-cap">Добавьте готовое резюме или заполните только нужные блоки вручную.</p></div>
      <div class="rs2-opts">
        <button type="button" class="rs-opt" data-import="files"><b>${typeof icon === 'function' ? icon('clip') : ''}Загрузить документы</b><small>PDF, Word или фото</small></button>
        <button type="button" class="rs-opt" data-import="text"><b>${typeof icon === 'function' ? icon('folder') : ''}Вставить текстом</b><small>Например, из готового резюме</small></button>
        <button type="button" class="rs-opt" data-open="${nextId}"><b>${typeof icon === 'function' ? icon('plus') : ''}Заполнить самому</b><small>По блокам, с подсказками</small></button>
      </div>
    </section>

    <section class="ov2-sec"><h2 class="ov2-h">Разделы резюме</h2>
      <ol class="rs-blocks rs2-blocks">
        ${blocks
          .map((b, i) => {
            const ok = c.filled.includes(b.id);
            const open = RS.open === b.id;
            return `<li class="rs-block${open ? ' is-open' : ''}${ok ? ' is-done' : ''}" id="blk-${b.id}">
            <button type="button" class="rs-block-head" data-toggle="${b.id}" aria-expanded="${open}">
              <span class="rs-num">${String(i + 1).padStart(2, '0')}</span><span class="rs-title">${esc(b.title)}</span>${ok ? statusIco(ok) : ''}<span class="rs2-chev">${typeof icon === 'function' ? icon('chev') : ''}</span>
            </button>
            ${open ? `<div class="rs-block-body" data-block="${b.id}">${blockForm(b.id, r, profile)}
              <div class="rs-block-foot"><button type="button" class="btn" data-save="${b.id}">Сохранить и дальше</button></div></div>` : ''}
          </li>`;
          })
          .join('')}
      </ol>
    </section>

    <section class="ov2-sec rs-vis rs2-vis"><h2 class="ov2-h">Кто видит резюме</h2>
      <label class="rs-switch"><input type="checkbox" id="visPublic"${r.visibility.public ? ' checked' : ''}><span>Показывать резюме всем бизнесам</span></label>
      <label class="rs-switch"><input type="checkbox" id="visContacts"${r.visibility.showContacts ? ' checked' : ''}${r.visibility.public ? '' : ' disabled'}><span>Показывать контакты сразу</span></label>
      <p class="muted small">По умолчанию бизнес видит резюме без контактов только в подборке и присылает приглашение. Контакты откроются, когда вы его примете.</p>
    </section>
  </div>`);

  document.querySelectorAll('[data-open]').forEach((b) => (b.onclick = () => openBlock(b.dataset.open)));
  document.querySelectorAll('[data-toggle]').forEach((b) => (b.onclick = () => openBlock(RS.open === b.dataset.toggle ? null : b.dataset.toggle)));
  wireVisibility();
  const openImport = (focus) => {
    RS.importOpen = true;
    drawResume();
    document.getElementById('rsImport')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (focus === 'text') document.getElementById('impText')?.focus();
    if (focus === 'files') document.getElementById('impFiles')?.click();
  };
  document.getElementById('rsDocs').onclick = () => (RS.importOpen ? ((RS.importOpen = false), drawResume()) : openImport());
  document.querySelectorAll('[data-import]').forEach((b) => (b.onclick = () => openImport(b.dataset.import)));
  wireImport();
  const body = document.querySelector('.rs-block-body');
  if (body) wireBlock(body.dataset.block, body);
}

function openBlock(id) {
  RS.open = id;
  drawResume();
  if (id) document.getElementById(`blk-${id}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

function wireVisibility() {
  const pub = document.getElementById('visPublic');
  const con = document.getElementById('visContacts');
  const send = async () => {
    try {
      RS.data = await api('/resume/visibility', { method: 'PUT', body: { public: pub.checked, showContacts: pub.checked && con.checked } });
      drawResume();
      toast(pub.checked ? 'Резюме видно всем бизнесам' : 'Резюме видно только в подборках');
    } catch (e) {
      toast(e.message, true);
    }
  };
  pub.onchange = send;
  con.onchange = send;
}

function wireBlock(id, el) {
  const saveBtn = el.querySelector(`[data-save="${id}"]`);
  saveBtn.onclick = async () => {
    busy(saveBtn, true, 'Сохраняю…');
    try {
      await saveBlock(id, readBlock(id, el), { quiet: true });
      const { blocks } = RS.data;
      const idx = blocks.findIndex((b) => b.id === id);
      const next = blocks.slice(idx + 1).find((b) => !RS.data.completeness.filled.includes(b.id)) || blocks[idx + 1];
      toast('Сохранено');
      openBlock(next ? next.id : null);
    } catch (e) {
      toast(e.message, true);
      busy(saveBtn, false);
    }
  };

  if (LIST_FIELDS[id]) {
    const box = el.querySelector(`[data-list="${id}"]`);
    el.querySelector(`[data-add="${id}"]`).onclick = () => {
      box.insertAdjacentHTML('beforeend', listEntry(id, {}, box.children.length));
      box.lastElementChild.querySelector('input,select,textarea')?.focus();
    };
    box.addEventListener('click', (e) => {
      if (e.target.closest('[data-del]')) e.target.closest('.rs-entry').remove();
    });
    if (!box.children.length) el.querySelector(`[data-add="${id}"]`).click();
  }
  if (id === 'about') wireAbout(el);
  if (id === 'skills') wireSkills(el);
}

// ---------- «О себе»: диалог с помощником ----------
function drawChat() {
  const box = document.getElementById('aboutChat');
  if (!box) return;
  box.innerHTML = RS.chat
    .map((m) => `<div class="rs-msg ${m.role === 'user' ? 'me' : 'ai'}">${esc(m.text)}</div>`)
    .join('');
  box.scrollTop = box.scrollHeight;
}

async function askAbout(el) {
  const box = document.getElementById('aboutChat');
  box.insertAdjacentHTML('beforeend', '<div class="rs-msg ai rs-typing"><span class="loader"></span> Помощник пишет…</div>');
  try {
    const r = await api('/resume/ai/about', { method: 'POST', body: { history: RS.chat } });
    if (r.question) {
      RS.chat.push({ role: 'assistant', text: r.question });
      drawChat();
    } else if (r.text) {
      const ta = el.querySelector('#aboutText');
      ta.value = r.text;
      ta.dispatchEvent(new Event('input'));
      RS.chat.push({ role: 'assistant', text: 'Готово — текст в поле выше. Поправьте, если нужно, и сохраните.' });
      drawChat();
    }
  } catch (e) {
    drawChat();
    toast(e.message, true);
  }
}

function wireAbout(el) {
  const ta = el.querySelector('#aboutText');
  const cnt = el.querySelector('#aboutCount');
  ta.addEventListener('input', () => (cnt.textContent = `${ta.value.length} / 1200`));
  drawChat();
  if (!RS.chat.length) askAbout(el);
  el.querySelector('#aboutAsk').onsubmit = (e) => {
    e.preventDefault();
    const inp = el.querySelector('#aboutInput');
    const t = inp.value.trim();
    if (!t) return;
    RS.chat.push({ role: 'user', text: t });
    inp.value = '';
    drawChat();
    askAbout(el);
  };
}

// ---------- навыки ----------
function wireSkills(el) {
  const s = RS.data.resume.skills;
  const redraw = () => {
    el.querySelector('#skillsBox').innerHTML = skillsHtml(s);
    bind();
  };
  const add = (kind, name) => {
    name = String(name).trim().slice(0, 50);
    if (!name) return;
    if ((s[kind] || []).length >= 10) return toast('Не больше 10 навыков в группе', true);
    if ((s[kind] || []).some((x) => x.toLowerCase() === name.toLowerCase())) return;
    s[kind] = [...(s[kind] || []), name];
    redraw();
  };
  function bind() {
    el.querySelectorAll('[data-rm]').forEach(
      (b) =>
        (b.onclick = () => {
          const [kind, i] = b.dataset.rm.split(':');
          s[kind].splice(Number(i), 1);
          redraw();
        }),
    );
    el.querySelectorAll('[data-add-skill]').forEach(
      (inp) =>
        (inp.onkeydown = (e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          add(inp.dataset.addSkill, inp.value);
          el.querySelector(`[data-add-skill="${inp.dataset.addSkill}"]`)?.focus();
        }),
    );
  }
  bind();
  const box = el.querySelector('#skillsSuggest');
  const showSuggest = (r) => {
    const group = (kind, arr, title) =>
      arr.length ? `<div class="rs-sugg"><small>${title}</small>${arr.map((x) => `<button type="button" class="rs-pill" data-pick="${kind}" data-name="${esc(x)}">+ ${esc(x)}</button>`).join('')}</div>` : '';
    box.innerHTML =
      group('hard', r.hard, 'Помощник предлагает — hard skills') +
      group('soft', r.soft, 'Помощник предлагает — soft skills') +
      group('hard', r.popular.hard.slice(0, 14), 'Популярные hard skills — нажмите, чтобы добавить') +
      group('soft', r.popular.soft.slice(0, 10), 'Популярные soft skills');
    box.querySelectorAll('[data-pick]').forEach(
      (b) =>
        (b.onclick = () => {
          add(b.dataset.pick, b.dataset.name);
          b.remove();
        }),
    );
  };
  el.querySelector('#skillsAi').onclick = async (e) => {
    busy(e.currentTarget, true, 'Подбираю…');
    try {
      showSuggest(await api('/resume/ai/skills', { method: 'POST' }));
    } catch (err) {
      toast(err.message, true);
      busy(e.currentTarget, false);
    }
  };
}


// ---------- документы: загрузка и разбор ----------
const FILE_KIND = { pdf: 'PDF', docx: 'Word', txt: 'Текст', jpeg: 'Фото', png: 'Фото', webp: 'Фото' };
const kb = (n) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} МБ` : `${Math.max(1, Math.round(n / 1024))} КБ`);

function importPanel(r) {
  const files = r.files || [];
  const res = RS.importResult;
  const titles = Object.fromEntries(RS.data.blocks.map((b) => [b.id, b.title]));
  return `<section class="rs-import card" id="rsImport">
    <div class="rs-import-head"><h3>Документы и готовое резюме</h3><button type="button" class="tl-link" id="impClose">Свернуть</button></div>
    <p class="muted small">Загрузите старое резюме, дипломы, сертификаты, справки о стажировках — или вставьте текст. Помощник разложит факты по блокам и дополнит только то, чего не хватает. Контакты помощник не читает — их находит сам сайт.</p>
    <label class="rs-drop" id="impDrop">
      <input type="file" id="impFiles" multiple accept=".pdf,.docx,.txt,.jpg,.jpeg,.png,.webp,application/pdf,image/*">
      <b>Перетащите файлы сюда или нажмите, чтобы выбрать</b>
      <small>PDF, Word (.docx), TXT, фото — до 10 МБ, не больше 10 файлов</small>
    </label>
    <p class="rs-upl" id="impProgress" hidden></p>
    ${files.length ? `<ul class="rs-files">${files.map((f) => `<li class="${f.status}">
      <span class="rs-fkind">${esc(FILE_KIND[f.kind] || f.kind)}</span>
      <a href="/api/resume/files/${f.id}" target="_blank" rel="noopener">${esc(f.name)}</a>
      <small>${kb(f.size)}${f.status === 'text' ? (f.ocr ? ' · текст распознан на устройстве' : ' · текст прочитан') : ''}${f.note ? ` · ${esc(f.note)}` : ''}</small>
      ${typeof kdOcr !== 'undefined' && kdOcr.needsOcr(f) && kdOcr.supported() ? `<button type="button" class="btn small secondary rs-ocr" data-focr="${f.id}">Распознать текст</button>` : ''}
      <button type="button" data-fdel="${f.id}" aria-label="Удалить ${esc(f.name)}">×</button></li>`).join('')}</ul>` : ''}
    <div class="rs-f"><label for="impText">Или вставьте текст резюме</label><textarea id="impText" rows="4" maxlength="30000" placeholder="Например, скопируйте резюме с hh.ru или из старого документа">${esc(RS.importText || '')}</textarea></div>
    <div class="tl-row"><button type="button" class="btn" id="impRun"${files.some((f) => f.status === 'text') || (RS.importText || '').length >= 30 ? '' : ' disabled'}>Разобрать и заполнить резюме</button></div>
    ${res ? `<div class="rs-imp-result"><b>${Object.keys(res.added).length ? 'Добавлено:' : 'Ничего нового не нашлось — всё уже есть в резюме.'}</b>
      ${Object.entries(res.added).map(([b, n]) => `<span>${esc(titles[b] || b)}${n > 1 ? ` · ${n}` : ''}</span>`).join('')}
      <small>Документов разобрано: ${res.docs}</small>
      ${r.importUndo ? '<button type="button" class="tl-link" id="impUndo">Отменить импорт</button>' : ''}</div>` : ''}
  </section>`;
}

async function uploadFiles(list) {
  const prog = document.getElementById('impProgress');
  const files = [...list];
  const toOcr = [];
  let ok = 0;
  for (const [i, f] of files.entries()) {
    if (f.size > 10 * 1024 * 1024) {
      toast(`«${f.name}» больше 10 МБ`, true);
      continue;
    }
    prog.hidden = false;
    prog.innerHTML = `<span class="loader"></span> Загружаю ${i + 1} из ${files.length}: ${esc(f.name)}`;
    try {
      const res = await fetch('/api/resume/files', { method: 'POST', headers: { 'X-File-Name': encodeURIComponent(f.name), 'Content-Type': 'application/octet-stream' }, body: f });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Ошибка ${res.status}`);
      RS.data = data;
      ok++;
      // фото или скан PDF: текст распознаём здесь же, на устройстве
      if (data.file && typeof kdOcr !== 'undefined' && kdOcr.needsOcr(data.file) && kdOcr.supported()) toOcr.push({ id: data.file.id, name: f.name, kind: data.file.kind, blob: f });
    } catch (e) {
      toast(`«${f.name}»: ${e.message}`, true);
    }
  }
  if (ok) toast(ok === 1 ? 'Файл загружен' : `Загружено файлов: ${ok}`);
  for (const x of toOcr) await ocrResumeFile(x, prog);
  prog.hidden = true;
  drawResume();
}

// Распознать текст фото или скана в браузере и отдать сайту только текст
async function ocrResumeFile({ id, name, kind, blob }, prog) {
  const show = (html) => {
    if (!prog) return;
    prog.hidden = false;
    prog.innerHTML = html;
  };
  show(`<span class="loader"></span> Готовлю распознавание «${esc(name)}»…`);
  try {
    const r = await kdOcr.recognize(blob, kind, (p) =>
      show(`<span class="loader"></span> ${esc(p.stage)}${p.pages > 1 ? `: стр. ${p.page} из ${p.pages}` : ''}${p.percent ? `, ${p.percent}%` : ''} — «${esc(name)}». Файл не покидает устройство.`),
    );
    RS.data = await api(`/resume/files/${id}/text`, { method: 'PUT', body: { text: r.text } });
    const f = (RS.data.resume.files || []).find((x) => x.id === id);
    if (f && f.status === 'text') toast(`Текст «${name}» распознан${r.total > r.pages ? ` (первые ${r.pages} стр. из ${r.total})` : ''}. Нажмите «Разобрать и заполнить резюме»`);
    else toast(`В «${name}» не нашлось текста — сфотографируйте ровнее или вставьте текст вручную`, true);
  } catch (e) {
    toast(`«${name}»: ${e.message}`, true);
  }
}

function wireImport() {
  const panel = document.getElementById('rsImport');
  if (!panel) return;
  document.getElementById('impClose').onclick = () => ((RS.importOpen = false), drawResume());
  const input = document.getElementById('impFiles');
  input.onchange = () => input.files.length && uploadFiles(input.files);
  const drop = document.getElementById('impDrop');
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => (e.preventDefault(), drop.classList.add('is-over'))));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove('is-over')));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    if (e.dataTransfer?.files?.length) uploadFiles(e.dataTransfer.files);
  });
  const ta = document.getElementById('impText');
  const run = document.getElementById('impRun');
  ta.addEventListener('input', () => {
    RS.importText = ta.value;
    run.disabled = !((RS.data.resume.files || []).some((f) => f.status === 'text') || ta.value.trim().length >= 30);
  });
  run.onclick = async () => {
    busy(run, true, 'Разбираю документы… до минуты');
    try {
      const r = await api('/resume/import', { method: 'POST', body: { text: ta.value } });
      RS.data = r;
      RS.importResult = { added: r.added, source: r.source, docs: r.docs };
      RS.importText = '';
      toast('Резюме дополнено — проверьте блоки');
      drawResume();
    } catch (e) {
      toast(e.message, true);
      busy(run, false);
    }
  };
  panel.querySelectorAll('[data-focr]').forEach(
    (b) =>
      (b.onclick = async () => {
        const f = (RS.data.resume.files || []).find((x) => x.id === b.dataset.focr);
        if (!f) return;
        busy(b, true, 'Распознаю…');
        try {
          const res = await fetch(`/api/resume/files/${f.id}`, { credentials: 'same-origin' });
          if (!res.ok) throw new Error('Не удалось открыть файл');
          await ocrResumeFile({ id: f.id, name: f.name, kind: f.kind, blob: await res.blob() }, document.getElementById('impProgress'));
        } catch (e) {
          toast(e.message, true);
        }
        drawResume();
      }),
  );
  panel.querySelectorAll('[data-fdel]').forEach(
    (b) =>
      (b.onclick = async () => {
        try {
          RS.data = await api(`/resume/files/${b.dataset.fdel}`, { method: 'DELETE' });
          drawResume();
        } catch (e) {
          toast(e.message, true);
        }
      }),
  );
  const undo = document.getElementById('impUndo');
  if (undo)
    undo.onclick = async () => {
      try {
        RS.data = await api('/resume/import/undo', { method: 'POST' });
        RS.importResult = null;
        toast('Импорт отменён');
        drawResume();
      } catch (e) {
        toast(e.message, true);
      }
    };
}

// ---------- предпросмотр и печать ----------
async function viewResumePreview() {
  RS.data = await api('/resume');
  const { resume: r, profile } = RS.data;
  const label = (list, v) => OPTS[list].find(([k]) => k === v)?.[1] || '';
  const mon = (m) => (m ? new Date(m + '-01T00:00:00').toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' }).replace(' г.', '') : '');
  const per = (e) => [mon(e.from), e.to ? mon(e.to) : e.from ? 'по сей день' : ''].filter(Boolean).join(' — ');
  const sec = (title, html) => (html ? `<section class="cv-sec"><h3>${title}</h3>${html}</section>` : '');
  const items = (arr, fn) => (arr || []).map(fn).join('');
  const p = r.personal;
  render(`
  <div class="cv-actions no-print"><a class="btn ghost" href="#/resume">← К конструктору</a><button class="btn" onclick="window.print()">Сохранить в PDF / печать</button></div>
  <article class="cv">
    <header class="cv-head">
      <h1>${esc([p.firstName, p.lastName].filter(Boolean).join(' ') || 'Имя не указано')}</h1>
      <p class="cv-pos">${esc(p.position || '')}</p>
      <p class="cv-meta">${[profile.age ? yearsWord(profile.age) : '', profile.region, p.relocate ? 'готов(а) к переезду' : ''].filter(Boolean).map(esc).join(' · ')}</p>
      <p class="cv-meta">${[r.contacts.phone, r.contacts.email, r.contacts.telegram].filter(Boolean).map(esc).join(' · ')}</p>
      <p class="cv-meta">${[label('employment', r.format.employment), label('workplace', r.format.workplace), r.format.salaryFrom ? `от ${rub(r.format.salaryFrom)}` : ''].filter(Boolean).map(esc).join(' · ')}</p>
    </header>
    ${sec('О себе', r.about ? `<p>${esc(r.about).replace(/\n/g, '<br>')}</p>` : '')}
    ${sec('Опыт', items(r.experience, (e) => `<div class="cv-item"><b>${esc(e.role)}</b>${e.company ? `, ${esc(e.company)}` : ''}<span>${esc(per(e))}</span>${e.text ? `<p>${esc(e.text)}</p>` : ''}</div>`))}
    ${sec('Достижения', items(r.achievements, (a) => `<div class="cv-item"><b>${esc(a.title)}</b>${a.issuer ? `, ${esc(a.issuer)}` : ''}${a.verified === 'platform' ? '' : a.fileId ? ' <em class="cv-ok">подтверждено документом</em>' : ''}<span>${esc(a.year || '')}</span>${a.verified === 'platform' ? `<p>${verifiedBadge(a)}</p>` : ''}</div>`))}
    ${sec('Кейс-чемпионаты и хакатоны', items(r.cases, (c) => `<div class="cv-item"><b>${esc(c.title)}</b>${c.place ? ` — ${esc(c.place)}` : ''}<span>${esc(c.year || '')}</span>${c.result ? `<p>${esc(c.result)}</p>` : ''}</div>`))}
    ${sec('Образование', items(r.education, (e) => `<div class="cv-item"><b>${esc(e.institution)}</b>${e.faculty ? `, ${esc(e.faculty)}` : ''}<span>${esc([label('degree', e.degree), e.yearEnd].filter(Boolean).join(', '))}</span></div>`))}
    ${sec('Курсы', items(r.courses, (e) => `<div class="cv-item"><b>${esc(e.title)}</b>${e.org ? `, ${esc(e.org)}` : ''}<span>${esc(e.year || '')}</span></div>`))}
    ${sec('Навыки', [...r.skills.hard, ...r.skills.soft].length ? `<p>${[...r.skills.hard, ...r.skills.soft].map(esc).join(' · ')}</p>` : '')}
    ${sec('Языки', items(r.languages, (l) => `<div class="cv-item"><b>${esc(l.name)}</b><span>${esc(label('level', l.level))}</span></div>`))}
  </article>`);
}

routes.unshift([/^\/resume$/, viewResume], [/^\/resume\/preview$/, viewResumePreview]);
