'use strict';
// Помощник — отдельная страница #/assistant (как ИИ-помощник у Шаттла): переписка, документы, голосовой ввод.
// Действия, которые меняют данные, приходят карточкой «Подтвердить / Отмена».
// Использует общие утилиты app.js: esc, api, toast, state, router.

const AS = { data: null, busy: false, say: '', seen: 0, seenPending: null, chatId: null };
const apChatQ = () => (AS.chatId ? `?chat=${encodeURIComponent(AS.chatId)}` : '');
const KD_SEEN_FILES = new Set(); // вложения, которые уже показаны (новые — с анимацией)

const asFmt = (t) =>
  esc(t)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/\n/g, '<br>');

// «Зачем это спрашиваем» под уточняющим вопросом помощника бизнесу (поле why приходит с сервера, lib/why.js)
const asWhyHtml = (m) => (m.why && m.why.text ? `<details class="as-why"><summary>Зачем это спрашиваем</summary><p>${esc(m.why.text)}</p></details>` : '');
// Запись переписки: текст, карточки вариантов решения, ссылка на созданный проект (общая для панели и страницы проекта)
const asRub = (n) => (n === null || n === undefined ? '—' : `${Math.round(n).toLocaleString('ru-RU')} ₽`);
// Варианты решения по финальному макету: карточка целиком выбирает вариант, «Подробнее» только раскрывает.
const asNum = (n) => (n === null || n === undefined ? null : n);
const asPayback = (v) => (asNum(v.e.paybackMonths) !== null ? `${String(v.e.paybackMonths).replace('.', ',')} мес` : null);
function asVariantHtml(v) {
  const svc = v.services || [];
  const need = [
    ...svc.map((x) => `${esc(x.name)}${x.plan ? `, ${esc(x.plan)}` : ''}${x.monthly ? ` — ${asRub(x.monthly)}/мес` : x.oneTime ? ` — ${asRub(x.oneTime)} разово` : ' — цена уточняется'}`),
    ...(v.specialists?.length ? [`Нужен человек: ${esc(v.specialists.join(', '))}${v.platform && (v.platform.candidates || v.platform.executors) ? ` — на «К делу» есть: резюме ${v.platform.candidates}, исполнителей ${v.platform.executors}` : ''}`] : []),
  ];
  const basis = [
    ...(v.e.staffBefore && v.e.cut ? [`Штат: ${v.e.staffBefore} → ${v.e.staffAfter ?? v.e.staffBefore}`] : []),
    ...(v.e.freedHours ? [`Высвобождается ≈${v.e.freedHours} ч в месяц`] : []),
    ...(v.e.assumptions || []).map(esc),
  ];
  const sources = svc.filter((x) => x.source);
  const col = (title, items) => (items.length ? `<div><b>${title}</b><ul>${items.map((x) => `<li>${x}</li>`).join('')}</ul></div>` : '');
  return `<article class="as-var" data-pick="${v.n}" tabindex="0" role="button" aria-label="Выбрать вариант ${v.n}: ${esc(v.title)}">
    <div class="as-var-top">
      <header><span class="as-var-n">${v.n}</span><div>${v.kindLabel ? `<small class="as-var-kind">${esc(v.kindLabel)}</small>` : ''}<b>${esc(v.title)}</b></div></header>
      ${v.approach ? `<p class="as-var-approach">${esc(v.approach)}</p>` : ''}
      <dl class="as-var-nums">
        <div><dt>Экономия</dt><dd>${asNum(v.e.savingsMonthly) !== null ? `${asRub(v.e.savingsMonthly)}/мес` : 'Уточнить'}</dd></div>
        <div><dt>Вложения</dt><dd>${asNum(v.e.oneTime) !== null ? asRub(v.e.oneTime) : 'Уточнить'}</dd></div>
        <div><dt>Окупаемость</dt><dd>${asPayback(v) || 'Уточнить'}</dd></div>
        <div><dt>Внедрение</dt><dd>~${v.weeks} нед.</dd></div>
      </dl>
    </div>
    <details class="as-var-more"><summary>Подробнее: подход, условия и источники</summary>
      <div class="as-var-cols">${col('Что делает ИИ', (v.aiTakes || []).map(esc))}${col('Что нужно для запуска', need)}${col('На чём основан расчёт', basis)}</div>
      ${sources.length ? `<p class="as-var-src">Источник цен: ${sources.map((x) => `<a href="${esc(x.source)}" target="_blank" rel="noopener nofollow">${esc(x.name)}</a>`).join(', ')}</p>` : ''}
    </details>
  </article>`;
}
// Сравнение: строки вариантов в одинаковых колонках; рекомендацию считает код — самая короткая окупаемость
function asCompareHtml(items) {
  const withPb = items.filter((v) => asNum(v.e.paybackMonths) !== null);
  const best = withPb.length ? withPb.reduce((x, y) => (y.e.paybackMonths < x.e.paybackMonths ? y : x)) : null;
  const cell = (x) => (x === null ? '<span class="as-cmp-q">Уточнить</span>' : x);
  const monthly = (v) => (v.e.servicesMonthly ? asRub(v.e.servicesMonthly) : (v.services || []).some((x) => !x.monthly && !x.oneTime) ? null : asRub(0));
  return `<section class="as-cmp"><h3>Сравнение вариантов</h3>
    <div class="as-cmp-table" role="table">
      <div class="as-cmp-row as-cmp-head" role="row"><span role="columnheader">Вариант</span><span role="columnheader">Разово</span><span role="columnheader">В месяц</span><span role="columnheader">Окупаемость</span><span role="columnheader">Внедрение</span></div>
      ${items
        .map(
          (v) => `<div class="as-cmp-row" role="row" data-pick="${v.n}" tabindex="0" aria-label="Выбрать вариант ${v.n}">
        <span class="as-cmp-name" role="cell"><i class="${best && best.n === v.n ? 'on' : ''}">${v.n}</i><span><b>${esc(v.title)}</b>${v.kindLabel ? `<small>${esc(v.kindLabel)}</small>` : ''}</span></span>
        <span role="cell"><b>${cell(asNum(v.e.oneTime) !== null ? asRub(v.e.oneTime) : null)}</b></span>
        <span role="cell">${cell(monthly(v))}</span>
        <span role="cell">${cell(asPayback(v))}</span>
        <span role="cell">~${v.weeks} нед.</span></div>`,
        )
        .join('')}
    </div>
    ${best ? `<p class="as-cmp-rec">Быстрее всего окупится вариант ${best.n} — за ${asPayback(best)}.</p>` : ''}
    <p class="as-cmp-note">Оценка по найденным ценам и вашим ответам — проверьте тарифы перед запуском.</p>
  </section>`;
}
function asEntryHtml(m, opts = {}) {
  if (m.role === 'variants')
    return `<p class="as-vars-label">Варианты:</p><div class="as-vars">${m.items.map(asVariantHtml).join('')}</div>${opts.compare && m.items.length > 1 ? asCompareHtml(m.items) : ''}`;
  if (m.role === 'project') return `<div class="as-msg act">${asFmt(m.text)} <a href="#/project/${esc(m.projectId)}">Открыть проект →</a></div>`;
  const files = m.files?.length ? `<div class="ap-att">${m.files.map((n) => `<span class="ap-chip">${AP_ICON.file}${esc(n)}</span>`).join('')}</div>` : '';
  return `<div class="as-msg ${m.role === 'user' ? 'me' : m.role === 'action' ? 'act' : 'ai'}">${asFmt(m.text)}${files}${m.role === 'assistant' ? asWhyHtml(m) : ''}</div>`;
}

// Индикатор «печатает»: анимированные точки и подпись, которая меняется, пока ждём ответ (поиск цен бывает до минуты)
const AS_TYPING = [
  [0, 'Помощник печатает'],
  [6, 'Думаю над ответом'],
  [14, 'Ищу цены и считаю варианты — это бывает до минуты'],
  [45, 'Почти готово, ещё немного'],
];
const asTypingText = () => AS_TYPING.filter(([s]) => (Date.now() - (AS.typingAt || Date.now())) / 1000 >= s).pop()[1];
const asTypingHtml = () => `<div class="as-msg ai as-typing" role="status"><span class="as-dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="as-typing-text">${asTypingText()}</span></div>`;
function asTypingOn() {
  AS.typingAt = Date.now();
  clearInterval(AS.typingTimer);
  AS.typingTimer = setInterval(() => document.querySelectorAll('.as-typing-text').forEach((el) => (el.textContent = asTypingText())), 1000);
}
function asTypingOff() {
  clearInterval(AS.typingTimer);
  AS.typingAt = 0;
}


// ---------- иконки (линейные, как в остальном интерфейсе) ----------
const apSvg = (d, size = 20) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const AP_ICON = {
  send: apSvg('<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>', 17),
  clip: apSvg('<path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/>'),
  mic: apSvg('<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/>'),
  stop: apSvg('<rect x="6" y="6" width="12" height="12" rx="2"/>'),
  file: apSvg('<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>', 14),
  user: apSvg('<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>', 15),
  reset: apSvg('<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>', 15),
  x: apSvg('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>', 13),
  chat: apSvg('<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>', 20),
};
const AP_ACCEPT = '.pdf,.docx,.xlsx,.pptx,.txt,.csv,.jpg,.jpeg,.png,.webp';
const apSize = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1).replace('.', ',')} МБ` : `${Math.max(1, Math.round(n / 1024))} КБ`);

// ---------- поле ввода: текст, документы, голос (общее для страницы помощника и чата проекта) ----------
function composerHtml({ id, placeholder = 'Чем помочь сегодня?', files = [], busy = false }) {
  const voice = state.config?.voice !== false && navigator.mediaDevices?.getUserMedia && (window.AudioContext || window.webkitAudioContext);
  return `<form class="ap-composer" id="${id}" novalidate>
    ${files.length ? `<div class="ap-att">${files.map((f) => `<span class="ap-chip${f.status === 'text' ? '' : ' warn'}${KD_SEEN_FILES.has(f.id) ? '' : (KD_SEEN_FILES.add(f.id), ' is-new')}" title="${esc(f.note || 'текст прочитан')}">${AP_ICON.file}${esc(f.name)} <small>${apSize(f.size)}</small><button type="button" data-unfile="${esc(f.id)}" aria-label="Убрать ${esc(f.name)}">${AP_ICON.x}</button></span>`).join('')}</div>` : ''}
    <textarea rows="1" maxlength="2000" placeholder="${esc(placeholder)}" ${busy ? 'disabled' : ''}></textarea>
    <div class="ap-row">
      <div class="ap-tools">
        <button type="button" class="ap-tool" data-attach title="Прикрепить документ: PDF, Word, Excel, PowerPoint, TXT, фото" aria-label="Прикрепить документ">${AP_ICON.clip}</button>
        <input type="file" hidden multiple accept="${AP_ACCEPT}">
        ${voice ? `<button type="button" class="ap-tool" data-mic title="Сказать голосом" aria-label="Голосовой ввод">${AP_ICON.mic}</button>` : ''}
        <span class="ap-hint">Enter — отправить, Shift+Enter — новая строка</span>
      </div>
      <button class="ap-send" type="submit" aria-label="Отправить" ${busy ? 'disabled' : ''}>${AP_ICON.send}</button>
    </div>
  </form>`;
}

// opts: { onSend(text), filesUrl, onFiles(response) }
function wireComposer(form, opts) {
  if (!form) return;
  const ta = form.querySelector('textarea');
  const hint = form.querySelector('.ap-hint');
  const send = form.querySelector('.ap-send');
  const grow = () => {
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight, 180)}px`;
    send.disabled = AS.busy || (!ta.value.trim() && !form.querySelector('.ap-chip'));
  };
  ta.addEventListener('input', grow);
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      form.requestSubmit();
    }
  });
  grow();
  form.onsubmit = (e) => {
    e.preventDefault();
    if (AP_REC.on) return;
    const t = ta.value.trim();
    if (!t && !form.querySelector('.ap-chip')) return;
    ta.value = '';
    grow();
    opts.onSend(t);
  };
  // документы
  const input = form.querySelector('input[type=file]');
  form.querySelector('[data-attach]').onclick = () => input.click();
  input.onchange = async () => {
    const list = [...input.files];
    input.value = '';
    for (const f of list) {
      if (f.size > 10 * 1024 * 1024) {
        toast(`«${f.name}» больше 10 МБ`, true);
        continue;
      }
      hint.textContent = `Загружаю «${f.name}»…`;
      try {
        const res = await fetch(`/api${opts.filesUrl}${opts.filesQuery || ''}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(f.name) }, body: f, credentials: 'same-origin' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Не удалось загрузить файл');
        opts.onFiles(data, ta.value);
      } catch (e) {
        toast(e.message, true);
        hint.textContent = 'Enter — отправить, Shift+Enter — новая строка';
      }
    }
  };
  form.querySelectorAll('[data-unfile]').forEach(
    (b) =>
      (b.onclick = async () => {
        try {
          const res = await fetch(`/api${opts.filesUrl}/${b.dataset.unfile}${opts.filesQuery || ''}`, { method: 'DELETE', credentials: 'same-origin' });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Не удалось убрать файл');
          opts.onFiles(data, ta.value);
        } catch (e) {
          toast(e.message, true);
        }
      }),
  );
  // голос
  const mic = form.querySelector('[data-mic]');
  if (mic) mic.onclick = () => (AP_REC.on ? apRecStop(form) : apRecStart(form));
}

// ---------- голосовой ввод: запись PCM 16 кГц в браузере → распознавание на сервере (SpeechKit) ----------
const AP_REC = { on: false, max: 28 };
async function apRecStart(form) {
  const mic = form.querySelector('[data-mic]');
  const hint = form.querySelector('.ap-hint');
  try {
    AP_REC.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  } catch {
    toast('Нет доступа к микрофону — разрешите его в настройках браузера', true);
    return;
  }
  const Ctx = window.AudioContext || window.webkitAudioContext;
  AP_REC.ctx = new Ctx();
  AP_REC.chunks = [];
  const src = AP_REC.ctx.createMediaStreamSource(AP_REC.stream);
  AP_REC.proc = AP_REC.ctx.createScriptProcessor(4096, 1, 1);
  AP_REC.proc.onaudioprocess = (e) => AP_REC.chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
  src.connect(AP_REC.proc);
  AP_REC.proc.connect(AP_REC.ctx.destination);
  AP_REC.on = true;
  AP_REC.started = Date.now();
  mic.classList.add('rec');
  mic.innerHTML = AP_ICON.stop;
  mic.title = 'Закончить запись';
  const tick = () => {
    const sec = Math.floor((Date.now() - AP_REC.started) / 1000);
    hint.innerHTML = `<span class="ap-rec-dot"></span> Запись ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')} — говорите, затем нажмите ■`;
    if (sec >= AP_REC.max) apRecStop(form);
  };
  tick();
  AP_REC.timer = setInterval(tick, 500);
}

async function apRecStop(form) {
  if (!AP_REC.on) return;
  AP_REC.on = false;
  clearInterval(AP_REC.timer);
  const mic = form.querySelector('[data-mic]');
  const hint = form.querySelector('.ap-hint');
  const ta = form.querySelector('textarea');
  AP_REC.proc.disconnect();
  AP_REC.stream.getTracks().forEach((t) => t.stop());
  const rate = AP_REC.ctx.sampleRate;
  AP_REC.ctx.close();
  mic.classList.remove('rec');
  mic.innerHTML = AP_ICON.mic;
  mic.title = 'Сказать голосом';
  mic.disabled = true;
  hint.textContent = 'Распознаю речь…';
  // склеиваем и пересэмплируем в 16 кГц, 16 бит
  const total = AP_REC.chunks.reduce((a, c) => a + c.length, 0);
  const all = new Float32Array(total);
  let off = 0;
  for (const c of AP_REC.chunks) {
    all.set(c, off);
    off += c.length;
  }
  const ratio = rate / 16000;
  const n = Math.floor(total / ratio);
  const pcm = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * ratio);
    const b = Math.min(total, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = a; j < b; j++) sum += all[j];
    const v = Math.max(-1, Math.min(1, sum / Math.max(1, b - a)));
    pcm[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  try {
    const res = await fetch('/api/assistant/stt', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: pcm.buffer, credentials: 'same-origin' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Не удалось распознать речь');
    if (!data.text) toast('Речь не распознана — попробуйте говорить ближе к микрофону', true);
    else {
      ta.value = `${ta.value.trim() ? `${ta.value.trim()} ` : ''}${data.text}`;
      ta.dispatchEvent(new Event('input'));
      ta.focus();
    }
  } catch (e) {
    toast(e.message, true);
  }
  mic.disabled = false;
  hint.textContent = 'Enter — отправить, Shift+Enter — новая строка';
}

// ---------- страница помощника ----------
const AP_LOGO = '<img src="/favicon.svg" alt="" width="15" height="15">';
const AP_PLUS = apSvg('<path d="M12 5v14"/><path d="M5 12h14"/>', 16);

function apMsgHtml(m, i) {
  const fresh = i >= AS.seen ? ' is-new' : '';
  if (m.role === 'variants' || m.role === 'project' || m.role === 'action') return `<div class="ap-wide${fresh}">${asEntryHtml(m, { compare: m.role === 'variants' })}</div>`;
  const me = m.role === 'user';
  const files = m.files?.length ? `<div class="ap-att">${m.files.map((n) => `<span class="ap-chip">${AP_ICON.file}${esc(n)}</span>`).join('')}</div>` : '';
  return `<div class="ap-msg${me ? ' me' : ''}${fresh}"><div class="ap-ava">${me ? AP_ICON.user : AP_LOGO}</div><div class="ap-bubble">${asFmt(m.text)}${files}${me ? '' : asWhyHtml(m)}</div></div>`;
}

async function viewAssistant(id) {
  document.title = 'Помощник — К делу';
  try {
    if (id === 'new') AS.data = await api('/assistant/chats', { method: 'POST' });
    else AS.data = await api(`/assistant${id ? `?chat=${encodeURIComponent(id)}` : ''}`);
  } catch (e) {
    if (id && e.status === 404) return location.replace('#/assistant');
    return render(`<div class="card empty"><h2>Помощник недоступен</h2><p>${esc(e.message)}</p></div>`);
  }
  AS.chatId = AS.data.id;
  // адрес — у каждого чата свой; без перерисовки страницы
  if (AS.chatId && location.hash !== `#/assistant/${AS.chatId}`) history.replaceState(null, '', `#/assistant/${AS.chatId}`);
  if (typeof shellChats === 'function') shellChats(AS.data.chats, AS.chatId);
  AS.seen = AS.data.log.length; // история при открытии страницы — без анимации
  AS.seenPending = AS.data.pending?.id || null;
  apDraw();
  const ask = sessionStorage.getItem('kdAsk'); // готовый текст задачи из калькулятора потерь (#/calc) — в поле ввода
  if (ask) { sessionStorage.removeItem('kdAsk'); const ta = document.querySelector('#apForm textarea'); if (ta && !ta.value) { ta.value = ask; ta.dispatchEvent(new Event('input')); ta.focus(); } }
  if (AS.say) {
    const t = AS.say;
    AS.say = '';
    apSend(t);
  }
}

function apDraw() {
  const d = AS.data || { log: [], suggestions: [], files: [] };
  const exec = state.user?.role === 'executor';
  const empty = !d.log.length && !AS.busy;
  const composer = composerHtml({ id: 'apForm', placeholder: exec ? 'Например: найди оплачиваемые стажировки по маркетингу' : 'Опишите задачу бизнеса — можно голосом или приложить документы', files: d.files || [], busy: AS.busy });
  if (empty) {
    render(`<div class="ap-page ap-empty">
      <div class="ap-hero">
        <h2 class="ap-title">Помощник</h2>
        <p class="ap-sub">${exec ? 'Соберу резюме, найду стажировки и вакансии, помогу откликнуться.' : 'Опишите задачу бизнеса. Я уточню детали и предложу варианты с планом.'}</p>
        ${composer}
        <div class="ap-chips">${(d.suggestions || []).map((x) => `<button type="button" class="ap-sugg" data-s="${esc(x)}">${esc(x)}</button>`).join('')}</div>
        ${d.enabled === false ? '<p class="ap-note">ИИ сейчас недоступен — подскажу нужные разделы.</p>' : ''}
      </div>
    </div>`);
  } else {
    render(`<div class="ap-page">
      <div class="ap-top"><h2 class="ap-title">Помощник</h2><button type="button" class="btn small secondary" id="apReset">${AP_PLUS} Новый разговор</button></div>
      <div class="ap-thread" id="apThread">
        ${d.log.map(apMsgHtml).join('')}
        ${d.pending ? `<div class="ap-wide"><div class="as-confirm${d.pending.id !== AS.seenPending ? ' is-new' : ''}"><b>${esc(d.pending.title)}</b>${d.pending.details ? `<p>${asFmt(d.pending.details)}</p>` : ''}<div class="as-row"><button type="button" class="btn" id="apYes">Подтвердить</button><button type="button" class="btn secondary" id="apNo">Отмена</button></div></div></div>` : ''}
        ${AS.busy ? `<div class="ap-msg"><div class="ap-ava">${AP_LOGO}</div>${asTypingHtml()}</div>` : ''}
      </div>
      <div class="ap-dock">${composer}</div>
    </div>`);
    AS.seen = d.log.length;
    AS.seenPending = d.pending?.id || null;
    const th = document.getElementById('apThread');
    th.lastElementChild?.scrollIntoView({ block: 'end' });
    document.getElementById('apReset').onclick = () => {
      if (AS.busy) return;
      location.hash = '#/assistant/new'; // текущий чат сохраняется в боковом меню
    };
    const yes = document.getElementById('apYes');
    if (yes) {
      yes.onclick = () => apConfirm(true);
      document.getElementById('apNo').onclick = () => apConfirm(false);
    }
    th.querySelectorAll('[data-pick]').forEach((b) => {
      const pick = (e) => {
        if (e.target.closest('summary, details, a')) return; // «Подробнее» и источники только раскрывают
        apSend(`Выбираю вариант ${b.dataset.pick}`);
      };
      b.onclick = pick;
      b.onkeydown = (e) => {
        if ((e.key === 'Enter' || e.key === ' ') && e.target === b) {
          e.preventDefault();
          pick(e);
        }
      };
    });
  }
  document.querySelectorAll('.ap-sugg').forEach((b) => (b.onclick = () => apSend(b.dataset.s)));
  wireComposer(document.getElementById('apForm'), {
    onSend: apSend,
    filesUrl: '/assistant/files',
    filesQuery: apChatQ(),
    onFiles: (data, draft) => {
      AS.data = data;
      apDraw();
      const ta = document.querySelector('#apForm textarea');
      ta.value = draft;
      ta.dispatchEvent(new Event('input'));
      ta.focus();
    },
  });
  if (matchMedia('(hover: hover)').matches) document.querySelector('#apForm textarea')?.focus();
}

async function apAfter(r) {
  AS.data = r;
  AS.busy = false;
  asTypingOff();
  if (typeof shellChats === 'function' && r.chats) shellChats(r.chats, AS.chatId); // название чата появляется после первого сообщения
  if (r.navigate && location.hash !== r.navigate) {
    location.hash = r.navigate;
    return;
  }
  apDraw();
}

async function apSend(text) {
  if (AS.busy) return;
  AS.busy = true;
  asTypingOn();
  const files = (AS.data?.files || []).map((f) => f.name);
  AS.data = { ...(AS.data || { log: [] }), files: [], pending: null, log: [...(AS.data?.log || []), { role: 'user', text: text || 'Прикрепил документы', ...(files.length ? { files } : {}) }] };
  apDraw();
  try {
    await apAfter(await api('/assistant/message', { method: 'POST', body: { text, chat: AS.chatId } }));
  } catch (e) {
    AS.busy = false;
    asTypingOff();
    toast(e.message, true);
    AS.data = await api(`/assistant${apChatQ()}`).catch(() => AS.data);
    apDraw();
  }
}

async function apConfirm(ok) {
  if (AS.busy || !AS.data?.pending) return;
  const id = AS.data.pending.id;
  AS.busy = true;
  asTypingOn();
  AS.data = { ...AS.data, pending: null };
  apDraw();
  try {
    await apAfter(await api('/assistant/confirm', { method: 'POST', body: { id, ok, chat: AS.chatId } }));
  } catch (e) {
    AS.busy = false;
    asTypingOff();
    toast(e.message, true);
    AS.data = await api(`/assistant${apChatQ()}`).catch(() => AS.data);
    apDraw();
  }
}

// Совместимость: кнопки «Описать задачу помощнику» на других страницах ведут на страницу помощника
function asToggle() {
  location.hash = '#/assistant/new';
  return Promise.resolve();
}
function asSend(text) {
  AS.say = text;
  location.hash = '#/assistant/new';
}
function assistantSync() {
  if (AS.userId !== state.user?.id) {
    AS.userId = state.user?.id;
    AS.data = null;
  }
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-open-assistant]');
  if (!b) return;
  e.preventDefault();
  if (b.dataset.say) asSend(b.dataset.say);
  else location.hash = '#/assistant/new';
});

routes.unshift([/^\/assistant(?:\/(new|ach-[\w]+))?$/, viewAssistant]);
