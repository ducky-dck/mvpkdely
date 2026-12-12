'use strict';
// Диагностика в виде чата и раздел «Проекты».
// Чат: владелец описывает проект свободным текстом, может заполнить анкету или прикрепить документы;
// помощник уточняет и составляет карточку проекта, которая сама появляется в «Проектах».
// Использует общие утилиты app.js: esc, rub, api, render, toast, busy, routes.

const PC = { chat: null, busy: false, form: false, meta: null };
const SOURCE = { chat: 'составлен в диагностике', form: 'по анкете', manual: 'добавлен вручную' };

const pcFmt = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>');

// ---------- чат-диагностика ----------
async function viewDiagChat() {
  try {
    PC.chat = await api('/project-chat');
  } catch (e) {
    if (e.status === 403) return render(`<div class="card"><h2>Раздел для бизнеса</h2><p class="muted">${esc(e.message)}</p></div>`);
    throw e;
  }
  if (!PC.meta) PC.meta = await api('/projects').catch(() => null);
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
      if (m.role === 'project')
        return `<div class="pc-project"><span>${m.updated ? 'Проект дополнен' : 'Проект сохранён в разделе «Проекты»'}</span><b>${esc(m.title)}</b><a class="btn" href="#/project/${esc(m.projectId)}">Открыть проект</a></div>`;
      if (m.role === 'user') return `<div class="pc-msg me">${pcFmt(m.text)}${m.files?.length ? `<div class="pc-files-in">${m.files.map(fileChip).join('')}</div>` : ''}</div>`;
      return `<div class="pc-msg ai">${pcFmt(m.text)}</div>`;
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
      if (PC.chat.projectId) toast('Проект сохранён в разделе «Проекты»');
    } catch (err) {
      toast(err.message, true);
      PC.chat = await api('/project-chat').catch(() => PC.chat);
    }
    PC.busy = false;
    drawDiagChat();
  };
  const form = document.getElementById('pcAnketa');
  if (form) {
    document.getElementById('pcAnketaClose').onclick = () => ((PC.form = false), drawDiagChat());
    form.onsubmit = async (e) => {
      e.preventDefault();
      const btn = form.querySelector('button[type=submit]');
      busy(btn, true, 'Составляю проект…');
      try {
        const r = await api('/projects/form', { method: 'POST', body: Object.fromEntries(new FormData(form)) });
        PC.chat = r.chat;
        PC.form = false;
        toast('Проект сохранён в разделе «Проекты»');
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

// ---------- список проектов ----------
async function viewProjectsList() {
  const d = await api('/projects');
  PC.meta = d;
  render(`
  <div class="tl-page">
    <div class="pj-actions"><a class="btn" href="#/diagnostic">Новый проект с помощником</a><button type="button" class="btn secondary" id="pjAdd">Добавить вручную</button></div>
    <section class="card" id="pjFormBox" hidden><h2>Новый проект</h2>${projectForm({}, d)}</section>
    <div class="pj-grid">${d.projects.length ? d.projects.map((p) => `<a class="pj-card" href="#/project/${esc(p.id)}">
      <div class="pj-head"><h3>${esc(p.title)}</h3><span class="tl-st ${p.status === 'search' ? 'published' : p.status}">${esc(d.statuses[p.status] || '')}</span></div>
      <p class="muted small">${esc([p.company, p.industry].filter(Boolean).join(' · '))}</p>
      <p class="pj-sum">${esc((p.summary || p.problem || '').slice(0, 220))}</p>
      <p class="small muted">${p.budget ? `Бюджет ${rub(p.budget)} · ` : ''}${esc(SOURCE[p.source] || '')}</p>
    </a>`).join('') : '<p class="muted">Проектов пока нет. Опишите задачу помощнику — он составит проект — или добавьте его вручную.</p>'}</div>
  </div>`);
  document.getElementById('pjAdd').onclick = () => {
    const box = document.getElementById('pjFormBox');
    box.hidden = !box.hidden;
    if (!box.hidden) box.querySelector('input')?.focus();
  };
  wireProjectForm(null);
}

function projectForm(p, meta) {
  const kpis = [...(p.kpis || []), {}, {}, {}].slice(0, Math.max(3, (p.kpis || []).length));
  return `<form class="tl-form pj-form" id="pjForm" novalidate>
    <div class="tl-grid">
      <label class="tl-wide">Название<input name="title" maxlength="120" required value="${esc(p.title || '')}" placeholder="Например: Не терять заявки из мессенджеров"></label>
      <label>Компания<input name="company" maxlength="120" value="${esc(p.company ?? state.user?.company ?? '')}"></label>
      <label>Отрасль<select name="industry"><option value="">—</option>${(meta.industries || []).map((x) => `<option${x === p.industry ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></label>
      <label class="tl-wide">Коротко о проекте<textarea name="summary" rows="2" maxlength="1200">${esc(p.summary || '')}</textarea></label>
      <label class="tl-wide">Проблема и во что она обходится<textarea name="problem" rows="3" maxlength="1500">${esc(p.problem || '')}</textarea></label>
      <label class="tl-wide">Нужный результат<textarea name="goal" rows="2" maxlength="800">${esc(p.goal || '')}</textarea></label>
      <label class="tl-wide">Задачи — по одной в строке<textarea name="tasks" rows="3">${esc((p.tasks || []).join('\n'))}</textarea></label>
      <label class="tl-wide">Данные и системы — по одной в строке<textarea name="data" rows="2">${esc((p.data || []).join('\n'))}</textarea></label>
      <label>Бюджет, ₽<input name="budget" type="number" min="0" step="5000" value="${esc(p.budget ?? '')}"></label>
      <label>Срок пилота, дней<input name="durationDays" type="number" min="7" max="365" value="${esc(p.durationDays ?? '')}"></label>
    </div>
    <fieldset class="pj-kpis"><legend>KPI: показатель, единица, сейчас → цель</legend>
      ${kpis.map((k, i) => `<div class="pj-kpi" data-i="${i}"><input data-k="name" placeholder="Потерянные заявки" value="${esc(k.name || '')}"><input data-k="unit" placeholder="%" value="${esc(k.unit || '')}"><input data-k="baseline" type="number" step="any" placeholder="сейчас" value="${esc(k.baseline ?? '')}"><input data-k="target" type="number" step="any" placeholder="цель" value="${esc(k.target ?? '')}"></div>`).join('')}
    </fieldset>
    <fieldset class="pj-tags"><legend>Метки — по ним подбираем исполнителей</legend>
      ${(meta.tags || []).map((t) => `<label class="tl-check"><input type="checkbox" name="tag" value="${esc(t)}"${(p.tags || []).includes(t) ? ' checked' : ''}> ${esc(t)}</label>`).join('')}
    </fieldset>
    <div class="tl-row"><button class="btn" type="submit">${p.id ? 'Сохранить' : 'Добавить проект'}</button>${p.id ? '<button class="btn secondary" type="button" id="pjCancel">Отмена</button>' : ''}</div>
  </form>`;
}

function readProjectForm(form) {
  const f = new FormData(form);
  return {
    title: f.get('title'),
    company: f.get('company'),
    industry: f.get('industry'),
    summary: f.get('summary'),
    problem: f.get('problem'),
    goal: f.get('goal'),
    tasks: String(f.get('tasks') || '').split('\n'),
    data: String(f.get('data') || '').split('\n'),
    budget: f.get('budget') || null,
    durationDays: f.get('durationDays') || null,
    tags: f.getAll('tag'),
    kpis: [...form.querySelectorAll('.pj-kpi')]
      .map((row) => Object.fromEntries([...row.querySelectorAll('[data-k]')].map((i) => [i.dataset.k, i.value === '' ? null : i.value])))
      .filter((k) => k.name),
  };
}

function wireProjectForm(id) {
  const form = document.getElementById('pjForm');
  if (!form) return;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const body = readProjectForm(form);
    if (!String(body.title || '').trim()) return toast('Укажите название проекта', true);
    try {
      const r = id ? await api(`/projects/${id}`, { method: 'PUT', body }) : await api('/projects', { method: 'POST', body });
      toast(id ? 'Проект сохранён' : 'Проект добавлен');
      location.hash = `#/project/${r.project.id}`;
      if (id) viewProject(id);
    } catch (err) {
      toast(err.message, true);
    }
  };
  const cancel = document.getElementById('pjCancel');
  if (cancel) cancel.onclick = () => viewProject(id);
}

// ---------- страница проекта ----------
async function viewProject(id, edit = false) {
  const d = await api(`/projects/${id}`);
  const p = d.project;
  if (edit) {
    render(`<div class="tl-page"><section class="card"><h2>Редактирование</h2>${projectForm(p, d)}</section></div>`);
    wireProjectForm(p.id);
    return;
  }
  const kpiRows = p.kpis.map((k) => `<li><b>${esc(k.name)}</b>${k.unit ? `, ${esc(k.unit)}` : ''}: ${k.baseline ?? '—'} → ${k.target ?? '—'}</li>`).join('');
  render(`
  <div class="tl-page pj-page">
    <section class="card">
      <div class="pj-head"><div><h2>${esc(p.title)}</h2><p class="muted small">${esc([p.company, p.industry, SOURCE[p.source]].filter(Boolean).join(' · '))}</p></div>
        <select id="pjStatus" aria-label="Статус проекта">${Object.entries(d.statuses).map(([k, t]) => `<option value="${k}"${k === p.status ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></div>
      ${p.summary ? `<p>${esc(p.summary)}</p>` : ''}
      <div class="pj-cols">
        ${p.problem ? `<div><h4>Проблема</h4><p>${esc(p.problem)}</p></div>` : ''}
        ${p.goal ? `<div><h4>Нужный результат</h4><p>${esc(p.goal)}</p></div>` : ''}
        ${p.tasks.length ? `<div><h4>Задачи</h4><ul>${p.tasks.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>` : ''}
        ${p.data.length ? `<div><h4>Данные и системы</h4><ul>${p.data.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>` : ''}
        <div><h4>KPI</h4>${kpiRows ? `<ul>${kpiRows}</ul>` : '<p class="muted small">Не заданы — добавьте, чтобы запустить пилот.</p>'}</div>
        <div><h4>Бюджет и срок</h4><p>${p.budget ? rub(p.budget) : 'бюджет не указан'} · ${p.durationDays ? `${p.durationDays} дн.` : 'срок не указан'}</p></div>
      </div>
      ${p.tags.length ? `<div class="tl-chips">${p.tags.map((t) => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
      ${p.files?.length ? `<p class="small muted">Документы: ${p.files.map((f) => esc(f.name)).join(', ')}</p>` : ''}
      <div class="tl-row"><button class="btn secondary" id="pjEdit">Редактировать</button><button class="tl-link" id="pjDel">Удалить проект</button></div>
    </section>
    <section class="card" id="pjMatch">
      <h2>Исполнители</h2>
      ${d.pilot?.id ? `<p>По проекту идёт пилот: <a href="#/pilot/${esc(d.pilot.id)}"><b>${esc(d.pilot.title)}</b></a> · ${esc(d.pilot.statusLabel || '')}</p>` : '<p class="muted small">Подберём исполнителей по задачам, отрасли и бюджету проекта. Пилот запускается с выбранным исполнителем: сумма и KPI берутся из карточки.</p><button class="btn" id="pjFind">Подобрать исполнителей</button><div id="pjMatches"></div>'}
    </section>
  </div>`);
  document.getElementById('pjEdit').onclick = () => viewProject(p.id, true);
  document.getElementById('pjDel').onclick = async () => {
    if (!confirm(`Удалить проект «${p.title}»?`)) return;
    await api(`/projects/${p.id}`, { method: 'DELETE' });
    toast('Проект удалён');
    location.hash = '#/projects';
  };
  document.getElementById('pjStatus').onchange = async (e) => {
    try {
      await api(`/projects/${p.id}`, { method: 'PUT', body: { status: e.target.value } });
      toast('Статус обновлён');
    } catch (err) {
      toast(err.message, true);
    }
  };
  const find = document.getElementById('pjFind');
  if (find)
    find.onclick = async () => {
      busy(find, true, 'Подбираю…');
      try {
        const r = await api(`/projects/${p.id}/match`);
        document.getElementById('pjMatches').innerHTML = r.matches
          .map((m) => `<article class="tl-cand"><header>${matchBadge(m.score)}<div><h4><a href="#/executor/${esc(m.executor.id)}">${esc(m.executor.name)}</a></h4><p>${esc([m.executor.city, m.executor.priceFrom ? `от ${rub(m.executor.priceFrom)}` : ''].filter(Boolean).join(' · '))}</p></div></header>
            ${m.reasons.length ? `<ul class="tl-why">${m.reasons.map((x) => `<li class="${x.startsWith('⚠') ? 'gap' : 'ok'}">${esc(x.replace(/^⚠\s*/, ''))}</li>`).join('')}</ul>` : ''}
            <footer><a class="btn secondary" href="#/executor/${esc(m.executor.id)}">Профиль</a><button class="btn" data-pilot="${esc(m.executor.id)}">Запустить пилот</button></footer></article>`)
          .join('');
        busy(find, false);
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
        busy(find, false);
      }
    };
}

routes.unshift([/^\/diagnostic$/, viewDiagChat], [/^\/project\/([\w-]+)$/, (id) => viewProject(id)]);
