'use strict';
// Чат-помощник: открывается пунктом «Помощник» в боковом меню, панель с перепиской справа.
// Действия, которые меняют данные, приходят карточкой «Подтвердить / Отмена».
// Использует общие утилиты app.js: esc, api, toast, state, router.

const AS = { open: false, data: null, busy: false, mounted: false };

const asFmt = (t) =>
  esc(t)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/\n/g, '<br>');

function asMount() {
  if (AS.mounted) return;
  AS.mounted = true;
  const root = document.createElement('div');
  root.id = 'assistant';
  root.innerHTML = `
    <section class="as-panel" id="asPanel" role="dialog" aria-label="Помощник «К делу»" hidden>
      <header class="as-head"><div><b>Помощник</b><small>Выполняю действия на сайте — с вашего подтверждения</small></div>
        <button type="button" class="as-icon" id="asReset" title="Новый разговор" aria-label="Новый разговор">↺</button>
        <button type="button" class="as-icon" id="asClose" title="Свернуть" aria-label="Свернуть">×</button></header>
      <div class="as-log" id="asLog" aria-live="polite"></div>
      <div class="as-sugg" id="asSugg"></div>
      <form class="as-form" id="asForm"><textarea id="asInput" rows="1" maxlength="2000" placeholder="Напишите, что сделать"></textarea><button class="btn" type="submit" aria-label="Отправить">→</button></form>
    </section>`;
  document.body.appendChild(root);
  document.getElementById('asClose').onclick = () => asToggle(false);
  document.getElementById('asReset').onclick = async () => {
    if (AS.busy) return;
    AS.data = await api('/assistant/reset', { method: 'POST' });
    asDraw();
  };
  const input = document.getElementById('asInput');
  input.addEventListener('input', () => {
    input.style.height = 'auto';
    input.style.height = `${Math.min(140, input.scrollHeight)}px`;
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      document.getElementById('asForm').requestSubmit();
    }
  });
  document.getElementById('asForm').onsubmit = (e) => {
    e.preventDefault();
    const t = input.value.trim();
    if (!t) return;
    input.value = '';
    input.style.height = 'auto';
    asSend(t);
  };
}

async function asToggle(open) {
  AS.open = open;
  document.getElementById('asPanel').hidden = !open;
  document.querySelectorAll('[data-action="assistant"]').forEach((a) => a.classList.toggle('active', open));
  document.body.classList.toggle('as-open', open);
  if (open) {
    if (!AS.data) {
      try {
        AS.data = await api('/assistant');
      } catch (e) {
        toast(e.message, true);
        return;
      }
    }
    asDraw();
    if (matchMedia('(hover: hover)').matches) document.getElementById('asInput').focus();
  }
}

function asDraw() {
  const d = AS.data || { log: [], suggestions: [] };
  const log = document.getElementById('asLog');
  const hello = state.user?.role === 'executor'
    ? 'Здравствуйте! Я помогу собрать резюме, найти стажировки и вакансии, откликнуться и ответить на приглашения. Просто напишите, что нужно.'
    : 'Здравствуйте! Я помогу с вашим бизнесом: описать задачу в диагностике, подобрать исполнителя и запустить пилот, составить вакансию или стажировку, найти и пригласить кандидатов. Просто напишите, что нужно.';
  log.innerHTML =
    `<div class="as-msg ai">${esc(hello)}</div>` +
    d.log.map((m) => `<div class="as-msg ${m.role === 'user' ? 'me' : m.role === 'action' ? 'act' : 'ai'}">${asFmt(m.text)}</div>`).join('') +
    (d.pending
      ? `<div class="as-confirm"><b>${esc(d.pending.title)}</b>${d.pending.details ? `<p>${asFmt(d.pending.details)}</p>` : ''}
          <div class="as-row"><button type="button" class="btn" id="asYes">Подтвердить</button><button type="button" class="btn secondary" id="asNo">Отмена</button></div></div>`
      : '') +
    (AS.busy ? '<div class="as-msg ai as-typing"><span class="loader"></span> Помощник думает…</div>' : '') +
    (d.enabled === false ? '<p class="as-note">Помощник сейчас недоступен — подскажу нужные разделы.</p>' : '');
  log.scrollTop = log.scrollHeight;
  const sugg = document.getElementById('asSugg');
  sugg.innerHTML = !d.log.length && !AS.busy ? d.suggestions.map((s) => `<button type="button" data-s="${esc(s)}">${esc(s)}</button>`).join('') : '';
  sugg.querySelectorAll('[data-s]').forEach((b) => (b.onclick = () => asSend(b.dataset.s)));
  const yes = document.getElementById('asYes');
  if (yes) {
    yes.onclick = () => asConfirm(true);
    document.getElementById('asNo').onclick = () => asConfirm(false);
  }
  document.querySelector('#asForm button').disabled = AS.busy;
}

async function asAfter(r) {
  AS.data = r;
  AS.busy = false;
  asDraw();
  if (r.navigate && location.hash !== r.navigate) location.hash = r.navigate;
  else if (r.refresh && typeof router === 'function') router();
}

async function asSend(text) {
  if (AS.busy) return;
  AS.busy = true;
  AS.data = { ...(AS.data || { log: [] }), pending: null, log: [...(AS.data?.log || []), { role: 'user', text }] };
  asDraw();
  try {
    await asAfter(await api('/assistant/message', { method: 'POST', body: { text } }));
  } catch (e) {
    AS.busy = false;
    toast(e.message, true);
    AS.data = await api('/assistant').catch(() => AS.data);
    asDraw();
  }
}

async function asConfirm(ok) {
  if (AS.busy || !AS.data?.pending) return;
  const id = AS.data.pending.id;
  AS.busy = true;
  AS.data = { ...AS.data, pending: null };
  asDraw();
  try {
    await asAfter(await api('/assistant/confirm', { method: 'POST', body: { id, ok } }));
  } catch (e) {
    AS.busy = false;
    toast(e.message, true);
    AS.data = await api('/assistant').catch(() => AS.data);
    asDraw();
  }
}

// Показываем помощника в кабинете бизнеса и исполнителя; на лендинге и страницах входа — нет.
function assistantSync() {
  const section = (location.hash.replace(/^#\/?/, '').split('/')[0] || '').trim();
  const show = Boolean(state.user) && ['executor', 'business'].includes(state.user.role) && !['', 'home', 'login', 'register', 'verify', 'forgot', 'reset'].includes(section);
  if (show) asMount();
  const root = document.getElementById('assistant');
  if (root) root.hidden = !show;
  if (!show && AS.open) asToggle(false);
  // другой пользователь вошёл — переписку не показываем
  if (AS.userId !== state.user?.id) {
    AS.userId = state.user?.id;
    AS.data = null;
    if (AS.open) asToggle(true);
  }
}
window.addEventListener('hashchange', () => setTimeout(assistantSync, 0));
