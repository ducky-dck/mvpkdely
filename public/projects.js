'use strict';
// Диагностика в виде чата: описание проекта составляется и показывается прямо в переписке.
// Чат: владелец описывает проект свободным текстом, может заполнить анкету или прикрепить документы;
// помощник уточняет и составляет карточку проекта — она в этом же чате, с подбором исполнителей.
// Использует общие утилиты app.js: esc, rub, api, render, toast, busy, routes.

const PC = { chat: null, busy: false, form: false, meta: null };
const SOURCE = { chat: 'составлен в диагностике', form: 'по анкете', manual: 'добавлен вручную' };

function projectCardHtml(m) {
  const p = PC.chat.project;
  const last = PC.chat.log.filter((x) => x.role === 'project').pop() === m; // полная карточка — у последнего упоминания
  if (!p || p.id !== m.projectId || !last) return `<div class="pc-note">${m.updated ? 'Описание проекта дополнено' : 'Описание проекта составлено'} — смотрите ниже</div>`;
  const kpis = p.kpis.map((k) => `<li><b>${esc(k.name)}</b>${k.unit ? `, ${esc(k.unit)}` : ''}: ${k.baseline ?? '—'} → ${k.target ?? '—'}</li>`).join('');
  return `<article class="pc-project">
    <span>${m.updated ? 'Описание проекта дополнено' : 'Описание проекта'}</span>
    <h3>${esc(p.title)}</h3>
    <p class="muted small">${esc([p.company, p.industry, p.budget ? `бюджет ${rub(p.budget)}` : '', p.durationDays ? `${p.durationDays} дн.` : ''].filter(Boolean).join(' · '))}</p>
    ${okvedLine(p.okved)}
    ${p.summary ? `<p>${esc(p.summary)}</p>` : ''}
    <div class="pj-cols">
      ${p.problem ? `<div><h4>Проблема</h4><p>${esc(p.problem)}</p></div>` : ''}
      ${p.goal ? `<div><h4>Нужный результат</h4><p>${esc(p.goal)}</p></div>` : ''}
      ${p.tasks.length ? `<div><h4>Задачи</h4><ul>${p.tasks.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>` : ''}
      ${p.data.length ? `<div><h4>Данные и системы</h4><ul>${p.data.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>` : ''}
      <div><h4>KPI</h4>${kpis ? `<ul>${kpis}</ul>` : '<p class="muted small">Не заданы — напишите в чат, как измерить результат.</p>'}</div>
    </div>
    ${p.tags.length ? `<div class="tl-chips">${p.tags.map((t) => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
    <p class="muted small">Чтобы дополнить описание, просто напишите в чат — помощник обновит его.</p>
    ${p.pilotId ? `<p>По проекту запущен пилот: <a href="#/pilot/${esc(p.pilotId)}"><b>открыть пилот</b></a></p>` : `<div class="tl-row"><button type="button" class="btn" id="pcMatch">Подобрать исполнителей</button></div><div id="pcMatches"></div>`}
  </article>`;
}

function wireProjectCard() {
  const btn = document.getElementById('pcMatch');
  const p = PC.chat.project;
  if (!btn || !p) return;
  btn.onclick = async () => {
    busy(btn, true, 'Подбираю…');
    try {
      const r = await api(`/projects/${p.id}/match`);
      document.getElementById('pcMatches').innerHTML = !r.matches.length
        ? '<p class="muted small">Подходящих исполнителей в каталоге пока нет. Проект сохранён — подберём, как только они появятся.</p>'
        : r.matches
        .map((m) => `<article class="tl-cand"><header>${matchBadge(m.score)}<div><h4><a href="#/executor/${esc(m.executor.id)}">${esc(m.executor.name)}</a></h4><p>${esc([m.executor.city, m.executor.priceFrom ? `от ${rub(m.executor.priceFrom)}` : ''].filter(Boolean).join(' · '))}</p></div></header>
          ${m.reasons.length ? `<ul class="tl-why">${m.reasons.map((x) => `<li class="${x.startsWith('⚠') ? 'gap' : 'ok'}">${esc(x.replace(/^⚠\s*/, ''))}</li>`).join('')}</ul>` : ''}
          <footer><a class="btn secondary" href="#/executor/${esc(m.executor.id)}">Профиль</a><button class="btn" data-pilot="${esc(m.executor.id)}">Запустить пилот</button></footer></article>`)
        .join('');
      busy(btn, false);
      document.querySelectorAll('[data-pilot]').forEach(
        (b) =>
          (b.onclick = async () => {
            busy(b, true, 'Создаю пилот…');
            try {
              const r2 = await api(`/projects/${p.id}/pilot`, { method: 'POST', body: { executorId: b.dataset.pilot } });
              toast('Пилот создан');
              location.hash = `#/pilot/${r2.pilot.id}`;
            } catch (err) {
              toast(err.message, true);
              busy(b, false);
            }
          }),
      );
    } catch (err) {
      toast(err.message, true);
      busy(btn, false);
    }
  };
}

// Поле «Коды ОКВЭД»: расшифровка по справочнику прямо под полем
function wireOkvedHint(input, hint) {
  if (!input || !hint) return;
  let timer;
  const show = async () => {
    const q = input.value.trim();
    if (!q) return (hint.innerHTML = '');
    try {
      const r = await api(`/okved?codes=${encodeURIComponent(q)}`);
      hint.innerHTML = r.codes.length
        ? r.codes.map((d) => `<span class="okv${d.exact ? '' : ' approx'}" title="${esc(d.note || '')}"><b>${esc(d.code)}</b> ${esc(d.name)}</span>`).join('')
        : '<span class="okv bad">Такого кода нет в ОКВЭД2 — проверьте</span>';
    } catch {
      hint.innerHTML = '';
    }
  };
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(show, 350);
  });
  show();
}

const okvedLine = (list) => (list?.length ? `<div class="okv-list">${list.map((d) => `<span class="okv"><b>${esc(d.code)}</b> ${esc(d.name)}</span>`).join('')}</div>` : '');

const pcFmt = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>');

// ---------- чат-диагностика ----------
async function viewDiagChat() {
  try {
    PC.chat = await api('/project-chat');
  } catch (e) {
    if (e.status === 403) return render(`<div class="card"><h2>Раздел для бизнеса</h2><p class="muted">${esc(e.message)}</p></div>`);
    throw e;
  }
  if (!PC.meta) PC.meta = { industries: ['HoReCa', 'ритейл', 'услуги', 'медицина', 'агро', 'производство', 'логистика', 'туризм', 'образование', 'другое'] };
  PC.form = false;
  drawDiagChat();
}

function anketaHtml() {
  const ind = (PC.meta?.industries || []).map((x) => `<option>${esc(x)}</option>`).join('');
  return `<form class="pc-anketa" id="pcAnketa" novalidate>
    <b>Анкета проекта</b>
    <div class="tl-grid">
      <label>Компания<input name="company" maxlength="120" value="${esc(state.user?.company || '')}"></label>
      <label>Отрасль<select name="industry"><option value="">—</option>${ind}</select></label>
      <label class="tl-wide">Коды ОКВЭД, если знаете<input name="okved" id="pcOkved" maxlength="200" placeholder="56.10, 47.24"><div class="okv-list" id="pcOkvedHint"></div></label>
      <label class="tl-wide">Какую задачу нужно решить<textarea name="problem" rows="3" maxlength="1500" placeholder="Например: теряем заявки из мессенджеров, клиенты уходят к конкурентам"></textarea></label>
      <label class="tl-wide">Как это устроено сейчас<textarea name="current" rows="2" maxlength="800" placeholder="Кто и как это делает, сколько времени уходит"></textarea></label>
      <label class="tl-wide">Какой нужен результат<textarea name="goal" rows="2" maxlength="800" placeholder="Например: ни одной потерянной заявки, ответ клиенту за 5 минут"></textarea></label>
      <label>Бюджет, ₽<input name="budget" type="number" min="0" step="5000" placeholder="150000"></label>
      <label>Срок<input name="deadline" maxlength="80" placeholder="Например: за месяц"></label>
    </div>
    <div class="tl-row"><button class="btn" type="submit">Составить проект</button><button class="btn secondary" type="button" id="pcAnketaClose">Отмена</button></div>
  </form>`;
}

function drawDiagChat() {
  const c = PC.chat;
  const pending = c.files.filter((f) => !f.sent);
  const fileChip = (name) => `<span class="pc-file">${esc(name)}</span>`;
  const items = c.log
    .map((m) => {
      if (m.role === 'project') return projectCardHtml(m);
      if (m.role === 'user') return `<div class="pc-msg me">${pcFmt(m.text)}${m.files?.length ? `<div class="pc-files-in">${m.files.map(fileChip).join('')}</div>` : ''}</div>`;
      return `<div class="pc-msg ai">${pcFmt(m.text)}${m.okved?.length ? `<div class="pc-okv">${m.okved.map((d) => `<button type="button" data-okv="${esc(d.code)}"><b>${esc(d.code)}</b> ${esc(d.name)}</button>`).join('')}</div>` : ''}</div>`;
    })
    .join('');
  render(`
  <div class="pc-page">
    <div class="pc-top"><p class="muted">Опишите проект своими словами — помощник задаст пару вопросов и составит его описание.</p>
      <button type="button" class="btn secondary" id="pcNew">Новый разговор</button></div>
    <section class="pc-chat">
      <div class="pc-log" id="pcLog" aria-live="polite">
        <div class="pc-msg ai">Здравствуйте! Опишите в свободной форме ваш проект или задачу: что за бизнес, что хотите улучшить или автоматизировать и как это устроено сейчас. Можно приложить документы — таблицы, презентации, регламенты.</div>
        ${c.log.length ? '' : `<div class="pc-start"><button type="button" class="btn secondary" id="pcAnketaBtn">Заполнить анкету</button><button type="button" class="btn secondary" id="pcAttachBtn">Прикрепить документы</button></div>`}
        ${PC.form ? anketaHtml() : ''}
        ${items}
        ${PC.busy ? '<div class="pc-msg ai"><span class="loader"></span> Помощник разбирает ваше описание…</div>' : ''}
      </div>
      ${pending.length ? `<div class="pc-pending">${pending.map((f) => `<span class="pc-file${f.status === 'text' ? '' : ' warn'}" title="${esc(f.note || 'текст прочитан')}">${esc(f.name)}<button type="button" data-fdel="${f.id}" aria-label="Убрать файл">×</button></span>`).join('')}</div>` : ''}
      <form class="pc-form" id="pcForm">
        <button type="button" class="pc-clip" id="pcClip" title="Прикрепить документы" aria-label="Прикрепить документы"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.4 11-8.5 8.5a5.5 5.5 0 0 1-7.8-7.8l8.5-8.5a3.7 3.7 0 0 1 5.2 5.2l-8.5 8.5a1.8 1.8 0 0 1-2.6-2.6l7.8-7.8"/></svg></button>
        <input type="file" id="pcFiles" multiple hidden>
        <textarea id="pcInput" rows="1" maxlength="4000" placeholder="Опишите проект или ответьте на вопрос"></textarea>
        <button class="btn" type="submit"${PC.busy ? ' disabled' : ''}>Отправить</button>
      </form>
    </section>
  </div>`);
  const log = document.getElementById('pcLog');
  log.scrollTop = log.scrollHeight;
  wireProjectCard();
  document.querySelectorAll('[data-okv]').forEach(
    (b) =>
      (b.onclick = () => {
        const inp = document.getElementById('pcInput');
        inp.value = `Наш ОКВЭД: ${b.dataset.okv}`;
        document.getElementById('pcForm').requestSubmit();
      }),
  );
  const files = document.getElementById('pcFiles');
  const attach = () => files.click();
  document.getElementById('pcClip').onclick = attach;
  const ab = document.getElementById('pcAttachBtn');
  if (ab) ab.onclick = attach;
  files.onchange = () => files.files.length && pcUpload([...files.files]);
  const an = document.getElementById('pcAnketaBtn');
  if (an) an.onclick = () => ((PC.form = true), drawDiagChat());
  document.getElementById('pcNew').onclick = async () => {
    PC.chat = await api('/project-chat/new', { method: 'POST' });
    PC.form = false;
    drawDiagChat();
  };
  document.querySelectorAll('[data-fdel]').forEach(
    (b) =>
      (b.onclick = async () => {
        PC.chat = await api(`/project-chat/files/${b.dataset.fdel}`, { method: 'DELETE' });
        drawDiagChat();
      }),
  );
  const input = document.getElementById('pcInput');
  input.addEventListener('input', () => {
    input.style.height = 'auto';
    input.style.height = `${Math.min(180, input.scrollHeight)}px`;
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      document.getElementById('pcForm').requestSubmit();
    }
  });
  document.getElementById('pcForm').onsubmit = async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text && !PC.chat.files.some((f) => !f.sent)) return;
    PC.busy = true;
    PC.chat = { ...PC.chat, log: [...PC.chat.log, { role: 'user', text: text || 'Прикрепил документы', files: PC.chat.files.filter((f) => !f.sent).map((f) => f.name) }], files: PC.chat.files.map((f) => ({ ...f, sent: true })) };
    drawDiagChat();
    try {
      PC.chat = await api('/project-chat/message', { method: 'POST', body: { text } });
      if (PC.chat.projectId) toast('Описание проекта готово');
    } catch (err) {
      toast(err.message, true);
      PC.chat = await api('/project-chat').catch(() => PC.chat);
    }
    PC.busy = false;
    drawDiagChat();
  };
  const form = document.getElementById('pcAnketa');
  if (form) {
    wireOkvedHint(document.getElementById('pcOkved'), document.getElementById('pcOkvedHint'));
    document.getElementById('pcAnketaClose').onclick = () => ((PC.form = false), drawDiagChat());
    form.onsubmit = async (e) => {
      e.preventDefault();
      const btn = form.querySelector('button[type=submit]');
      busy(btn, true, 'Составляю проект…');
      try {
        const r = await api('/projects/form', { method: 'POST', body: Object.fromEntries(new FormData(form)) });
        PC.chat = r.chat;
        PC.form = false;
        toast('Описание проекта готово');
        drawDiagChat();
      } catch (err) {
        toast(err.message, true);
        busy(btn, false);
      }
    };
  }
}

async function pcUpload(list) {
  for (const f of list) {
    if (f.size > 10 * 1024 * 1024) {
      toast(`«${f.name}» больше 10 МБ`, true);
      continue;
    }
    try {
      const res = await fetch('/api/project-chat/files', { method: 'POST', headers: { 'X-File-Name': encodeURIComponent(f.name), 'Content-Type': 'application/octet-stream' }, body: f });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Ошибка ${res.status}`);
      PC.chat = data;
    } catch (e) {
      toast(`«${f.name}»: ${e.message}`, true);
    }
  }
  drawDiagChat();
  document.getElementById('pcInput')?.focus();
}


// ---------- кабинет бизнеса: «Обзор» и «Мой бизнес» ----------
async function businessData() {
  const [chat, hire, ov, executors] = await Promise.all([
    api('/solutions').catch(() => ({ projects: [] })),
    api('/hire').catch(() => ({ profile: null, openings: [], inbox: [], levels: {} })),
    api('/me/overview').catch(() => ({ pilots: [] })),
    api('/executors').catch(() => []),
  ]);
  return { projects: chat.projects || [], hire, pilots: ov.pilots || [], executors };
}

function projectsSummaryHtml(list) {
  if (!list.length)
    return `<p class="muted">Проектов пока нет. Опишите задачу помощнику одной фразой — он задаст пару вопросов, найдёт цены, предложит варианты решения и составит календарный план.</p>
      <div class="tl-row"><button type="button" class="btn" data-open-assistant>Описать задачу помощнику</button></div>`;
  return `<ul class="bz-list">${list
    .slice(0, 5)
    .map((p) => `<li><a href="#/project/${esc(p.id)}"><b>${esc(p.title)}</b></a> · ${p.forecast.current ? `сейчас: ${esc(p.forecast.current.title)}` : 'все этапы выполнены'}${p.forecast.overdue ? ` · <b class="pj-late">просрочено ${p.forecast.overdue} дн.</b>` : ''}${p.openDecisions ? ` · <b class="pj-dec">нужно решение</b>` : ''}</li>`)
    .join('')}</ul>
    <div class="tl-row"><a class="btn secondary" href="#/projects">Все проекты</a><button type="button" class="btn secondary" data-open-assistant>Новая задача</button></div>`;
}

async function viewBusinessHome() {
  const d = await businessData();
  const name = state.user?.name?.split(/\s+/)[0] || '';
  const published = d.hire.openings.filter((o) => o.status === 'published').length;
  const fresh = d.hire.inbox.filter((i) => i.from === 'specialist' && i.status === 'sent').length;
  const cur = d.projects.find((p) => p.forecast.current);
  render(`
  <div class="tl-page">
    <p class="tl-hello">Здравствуйте${name ? `, ${esc(name)}` : ''}! ${cur ? `Сейчас по проекту «${esc(cur.title)}»: ${esc(cur.forecast.current.title)} — до ${esc(new Date(`${cur.forecast.current.end}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }))}.` : 'Опишите задачу бизнеса помощнику одной фразой — он предложит варианты решения и составит план.'}</p>
    <div class="tl-home">
      <a class="tl-stat${d.projects.some((p) => p.forecast.overdue || p.openDecisions) ? ' hot' : ''}" href="#/projects"><span>Проекты</span><b>${d.projects.length}</b><small>${cur ? esc(cur.forecast.current.title.slice(0, 40)) : 'опишите задачу'}</small></a>
      <a class="tl-stat${fresh ? ' hot' : ''}" href="#/hire"><span>Подбор специалистов</span><b>${published}</b><small>${fresh ? `новых откликов: ${fresh}` : 'опубликовано вакансий'}</small></a>
      <a class="tl-stat" href="#/executors"><span>Исполнители</span><b>${d.executors.length}</b><small>${d.executors.length ? 'в каталоге' : 'скоро появятся'}</small></a>
    </div>
    <section class="card"><h2>Проекты</h2>${projectsSummaryHtml(d.projects)}</section>
    ${d.hire.inbox.length ? `<section class="card"><h2>Последние отклики и приглашения</h2><ul class="bz-list">${d.hire.inbox.slice(0, 4).map((i) => `<li>${esc(i.candidate?.name || 'Кандидат')} — ${esc(i.candidate?.position || '')}${i.openingTitle ? ` · ${esc(i.openingTitle)}` : ''} · <span class="muted">${i.from === 'specialist' ? 'отклик' : 'приглашение'}</span></li>`).join('')}</ul><a class="tl-link" href="#/hire">Все отклики →</a></section>` : ''}
  </div>`);
}

async function viewMyBusiness() {
  const d = await businessData();
  const p = d.hire.profile;
  render(`
  <div class="tl-page">
    <section class="card"><h2>Компания</h2>
      ${p ? `<h3 class="bz-title">${esc(p.company || state.user?.company || '')}</h3>${okvedLine(p.okved)}<p>${esc(p.summary || '')}</p>
        <div class="tl-chips">${[p.industry, p.size ? `${p.size} сотрудников` : '', p.region, ...(p.flags || [])].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join('')}</div>
        <p class="muted small">Уровень цифровизации: ${p.level} из 5 — ${esc(d.hire.levels?.[p.level] || '')}</p>
        <a class="btn secondary" href="#/hire">Изменить анкету компании</a>`
      : `<p class="muted">Анкета компании не заполнена: пять коротких вопросов и коды ОКВЭД помогут точнее подбирать исполнителей и специалистов.</p><a class="btn" href="#/hire">Заполнить анкету</a>`}
    </section>
    <section class="card"><h2>Проекты</h2>${projectsSummaryHtml(d.projects)}</section>
    <section class="card"><h2>Вакансии и стажировки</h2>
      ${d.hire.openings.length ? `<ul class="bz-list">${d.hire.openings.map((o) => `<li><b>${esc(o.title)}</b> · ${o.status === 'published' ? 'опубликована' : o.status === 'draft' ? 'черновик' : 'закрыта'}</li>`).join('')}</ul>` : '<p class="muted">Пока нет. Опишите, кто нужен, в «Подборе специалистов».</p>'}
      <a class="tl-link" href="#/hire">Подбор специалистов →</a>
    </section>
    ${d.pilots.length ? `<section class="card"><h2>Пилоты</h2><ul class="bz-list">${d.pilots.map((x) => `<li><a href="#/pilot/${esc(x.id)}"><b>${esc(x.title)}</b></a> · ${esc(x.executor?.name || '')} · ${rub(x.amount)} · ${esc(x.statusLabel || '')}</li>`).join('')}</ul></section>` : ''}
  </div>`);
}

routes.unshift([/^\/business$/, viewMyBusiness]);
