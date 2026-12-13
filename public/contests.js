'use strict';
// Кейс-чемпионат: конкурс прототипов на данных бизнеса (docs/contest.md).
// Бизнес: #/contests, #/contests/new, #/contest/:id. Исполнитель: #/contests, #/contest/:id.
// Цифры, места и деньги считает сервер; здесь — только показ и формы.

const CT = { settings: null, timer: null, data: null, cands: null, picked: [], offset: 0, editSettings: false, replaceExamples: false, editGold: false };

async function ctSettings() {
  if (!CT.settings) CT.settings = await api('/contests/settings');
  return CT.settings;
}

// ---------- форматирование ----------
const ctPad = (n) => String(n).padStart(2, '0');
const ctPct = (x) => (x === null || x === undefined ? '—' : `${(x * 100).toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%`);
const ctNum = (x, d = 2) => (x === null || x === undefined ? '—' : Number(x).toLocaleString('ru-RU', { maximumFractionDigits: d }));
function ctHours(h) {
  if (h % 24 === 0) {
    const d = h / 24;
    return d === 1 ? '24 ч' : d === 7 ? '7 дней' : `${d} ${d < 5 ? 'дня' : 'дней'}`;
  }
  return `${h} ч`;
}
const ctNow = () => Date.now() + CT.offset;
function ctLeft(ms) {
  if (ms <= 0) return 'время вышло';
  const d = Math.floor(ms / 86400000);
  const h = Math.floor((ms % 86400000) / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return d ? `${d} д ${h} ч ${ctPad(m)} мин` : `${ctPad(h)}:${ctPad(m)}:${ctPad(s)}`;
}
const ctDate = (s) => (s ? new Date(s).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : '');

function ctStopTimer() {
  clearInterval(CT.timer);
  CT.timer = null;
}
// обратный отсчёт: элементы [data-until]; когда время вышло — один раз перезагружаем конкурс
function ctStartTimer(onZero) {
  ctStopTimer();
  let fired = false;
  const step = () => {
    const els = document.querySelectorAll('[data-until]');
    if (!els.length) return ctStopTimer();
    els.forEach((el) => {
      const left = Date.parse(el.dataset.until) - ctNow();
      el.textContent = ctLeft(left);
      if (left <= 0 && !fired && onZero) {
        fired = true;
        setTimeout(onZero, 1500);
      }
    });
  };
  step();
  CT.timer = setInterval(step, 1000);
}

const CT_ST = { draft: 'new', inviting: 'wait', open: 'live', judging: 'wait', closed: 'done', fallback: 'off' };
const ctStatus = (c) => `<span class="ct-st ${CT_ST[c.status] || ''}">${esc(c.statusLabel)}</span>`;
const CT_PST = { invited: 'Приглашён', accepted: 'Принял', declined: 'Отказался' };

function ctHead(c) {
  const share = c.weightsShare;
  return `<header class="ct-head">
    <p class="ct-kicker">${esc(c.typeLabel)} · ${esc(c.company)}</p>
    <h2>${esc(c.title)}</h2>
    ${c.task ? `<p class="ct-task">${esc(c.task)}</p>` : ''}
    <div class="tl-chips">${ctStatus(c)}<span>Таймер: ${ctHours(c.durationHours)}</span><span title="точность / скорость / цена">${esc(c.weightsLabel)}: ${Math.round(share.a * 100)}/${Math.round(share.s * 100)}/${Math.round(share.c * 100)}</span><span class="pay">Участие: ${rub(c.fee)}</span></div>
  </header>`;
}

function ctCountdown(label, until) {
  return `<div class="ct-timer"><span>${esc(label)}</span><b data-until="${esc(until)}">${ctLeft(Date.parse(until) - ctNow())}</b><small>до ${esc(ctDate(until))}</small></div>`;
}

// таблица результатов: только псевдонимы и цифры, без решений
function ctBoard(c, { owner } = {}) {
  const b = c.board;
  if (!b) return '';
  const cap = b.set === 'final' ? 'Итог по финальным данным — их не видел никто из участников' : 'Промежуточная таблица по скрытым данным. Итоговые места — по финальным данным после таймера';
  const min = c.limits?.minAccuracy;
  const gate = min ? ` Место и оплату участия получает решение с точностью от ${ctPct(min)}: скорость и цена добавляют баллы только к верным ответам.` : '';
  return `<section class="ct-sec"><h3>Таблица результатов</h3><p class="muted small">${esc(cap)}. При равном балле выше тот, кто отправил раньше.${gate}</p>
    <div class="ct-scroll"><table class="ct-board">
      <thead><tr><th>#</th><th>Участник</th><th>Точность</th><th>с / док.</th><th>₽ / 100 док.</th><th>Балл</th><th>Попыток</th></tr></thead>
      <tbody>${b.rows
        .map(
          (r) => `<tr class="${r.me ? 'me' : ''}"><td>${r.place ?? '—'}</td><td><b>${esc(r.alias)}</b>${r.me ? ' <small>(вы)</small>' : ''}${r.at && r.qualified === false ? ' <small class="ct-below">ниже порога</small>' : ''}${owner && r.name ? `<br><small class="muted">${esc(r.name)}${r.young ? ' · молодой специалист' : ''}</small>` : ''}</td>
          <td>${ctPct(r.accuracy)}</td><td>${ctNum(r.secPerDoc)}</td><td>${ctNum(r.rubPer100)}</td><td><b>${ctNum(r.score, 1)}</b></td><td>${r.attempts}</td></tr>`,
        )
        .join('')}</tbody></table></div></section>`;
}

function ctDocs(list, title, fields) {
  if (!list?.length) return '';
  return `<details class="ct-docs"><summary>${esc(title)} — ${list.length}</summary>${list
    .map(
      (d, i) => `<div class="ct-doc"><p class="ct-doc-n">Пример ${i + 1}</p><pre>${esc(d.text)}</pre>
      <dl>${fields.map((f) => `<dt>${esc(f.label)}</dt><dd>${esc(d.gold?.[f.key] ?? '')}</dd>`).join('')}</dl></div>`,
    )
    .join('')}</details>`;
}

// ---------- список ----------
async function viewContests() {
  ctStopTimer();
  const d = await api('/contests');
  const biz = state.user?.role === 'business';
  const card = (c) => `<article class="tl-card ct-card">
    <header><div><h3><a href="#/contest/${esc(c.id)}">${esc(c.title)}</a></h3><p>${esc(c.typeLabel)}${biz ? '' : ` · ${esc(c.company)}`}</p></div>${ctStatus(c)}</header>
    <div class="tl-chips">${biz ? `<span>Участников: ${c.accepted} из ${c.participants}</span><span>Отправок: ${c.submissions}</span>` : `<span>${esc(c.alias)} · ${esc(CT_PST[c.myStatus] || '')}</span><span>Попыток: ${c.attempts}</span>`}<span class="pay">Участие: ${rub(c.fee)}</span>${c.winner ? `<span>Победитель: ${esc(c.winner)}</span>` : ''}</div>
    ${c.status === 'open' && c.deadlineAt ? `<p class="small">До конца: <b data-until="${esc(c.deadlineAt)}"></b></p>` : ''}
    <footer><a class="btn secondary" href="#/contest/${esc(c.id)}">${!biz && c.myStatus === 'invited' && c.status === 'inviting' ? 'Посмотреть приглашение' : 'Открыть'}</a></footer>
  </article>`;
  // четыре плашки: кого приглашают, что сдать, как проверяют, как оплачивают
  const how = `<section class="ov2-sec"><h2 class="ov2-h">Как это работает</h2><div class="ct2-tiles">
    <div><b>Кого приглашают</b><small>Платформа подбирает 2–3 исполнителей по навыкам и опыту и объясняет выбор.</small></div>
    <div><b>Что нужно сдать</b><small>Прототип на документах бизнеса. До конца таймера решения других участников скрыты.</small></div>
    <div><b>Как проверяют</b><small>Точность, скорость и стоимость сравниваются на документах, которых участники не видели.</small></div>
    <div><b>Как оплачивают</b><small>За сданный прототип — фиксированная оплата из эскроу. Победителю предлагают оплачиваемый пилот.</small></div>
  </div></section>`;
  if (biz) {
    render(`<div class="ov2 ct2 tl-page ct-page">
      <p class="ct2-lead">Загрузите 30–50 настоящих документов из своей работы — например, накладных от поставщиков или заявок от клиентов. 2–3 исполнителя сделают решение, а платформа проверит каждое на документах, которых участники не видели, и покажет, кто ошибается меньше.</p>
      <div><a class="btn" href="#/contests/new">Устроить конкурс прототипов</a></div>
      <section class="ov2-sec"><h2 class="ov2-h">Мои конкурсы</h2><div class="tl-ops">${d.contests.length ? d.contests.map(card).join('') : '<p class="hr2-empty">Конкурсов пока нет.</p>'}</div></section>
    </div>`);
  } else {
    const badge = (b) => `<li><b>${b.kind === 'winner' ? 'Победитель' : 'Финалист'}</b> · ${esc(b.title)} (${esc(b.company)}) — ${b.place} место из ${b.of}, точность ${ctPct(b.accuracy)}, балл ${ctNum(b.score, 1)}</li>`;
    render(`<div class="ov2 ct2 tl-page ct-page">
      <p class="ct2-lead">Покажите, как ваше решение работает на задаче бизнеса, до заключения договора.</p>
      ${how}
      <section class="ov2-sec"><h2 class="ov2-h">Приглашения и участие</h2>${d.contests.length
        ? `<div class="tl-ops">${d.contests.map(card).join('')}</div>`
        : `<article class="ct2-empty"><div><b>Пока нет приглашений</b><small>Добавьте навыки и опыт в резюме, чтобы вас могли подобрать на конкурс.</small></div><a class="btn" href="#/resume">Дополнить резюме</a></article>`}</section>
      ${d.badges?.length ? `<section class="ov2-sec"><h2 class="ov2-h">Мои результаты</h2><ul class="ct-badges">${d.badges.map(badge).join('')}</ul></section>` : ''}
    </div>`);
  }
  ctStartTimer(() => location.hash.startsWith('#/contests') && viewContests());
}

// ---------- параметры (создание и правка черновика) ----------
function ctSettingsForm(s, v = {}) {
  const type = v.type || 'invoice_extract';
  const hours = v.durationHours || 48;
  const preset = s.presets.some((p) => p.hours === hours);
  const asDays = !preset && hours % 24 === 0;
  return `<form id="ctForm" class="tl-form" novalidate>
    <div class="tl-grid">
      <label class="tl-wide">Название задачи<input name="title" maxlength="120" required value="${esc(v.title || '')}" placeholder="Например: накладные поставщиков — в 1С без ручного набора"></label>
      <label class="tl-wide">Что нужно сделать<textarea name="task" rows="3" maxlength="2000" placeholder="Что сейчас делается вручную и какой результат нужен">${esc(v.task || '')}</textarea></label>
    </div>
    <fieldset class="ct-fs"><legend>Тип задачи — её можно проверить на данных</legend>
      ${s.types.map((t) => `<label class="ct-opt"><input type="radio" name="type" value="${t.key}"${t.key === type ? ' checked' : ''}${v.locked ? ' disabled' : ''}><span><b>${esc(t.label)}</b><small>${esc(t.hint)}</small></span></label>`).join('')}
      <label class="ct-opt ct-off"><input type="radio" disabled><span><b>Ответы на отзывы</b><small>Скоро</small></span></label>
    </fieldset>
    <div class="tl-grid" id="ctCats"${type === 'requests_classify' ? '' : ' hidden'}><label class="tl-wide">Категории заявок (через запятую)<input name="categories" value="${esc((v.categories || s.defaultCategories).join(', '))}"></label></div>
    <fieldset class="ct-fs"><legend>Время на прототип — выбираете вы, от ${s.minHours} часов до ${s.maxHours / 24} дней</legend>
      <div class="tl-filter ct-presets">${s.presets.map((p) => `<button type="button" data-hours="${p.hours}" aria-pressed="${preset && p.hours === hours}">${esc(p.label)}</button>`).join('')}<button type="button" data-hours="custom" aria-pressed="${!preset}">Своё</button></div>
      <div class="ct-custom"${preset ? ' hidden' : ''}><input name="customValue" type="number" min="1" step="1" inputmode="numeric" value="${asDays ? hours / 24 : hours}" aria-label="Время конкурса">
        <select name="customUnit" aria-label="Единица"><option value="h"${asDays ? '' : ' selected'}>часов</option><option value="d"${asDays ? ' selected' : ''}>дней</option></select></div>
      <input type="hidden" name="durationHours" value="${hours}">
      <p class="ct-err small" id="ctDurErr" hidden></p>
    </fieldset>
    <fieldset class="ct-fs"><legend>Что важнее в решении</legend>
      ${s.weights.map((w) => `<label class="ct-opt"><input type="radio" name="weights" value="${w.key}"${w.key === (v.weights || 'balanced') ? ' checked' : ''}><span><b>${esc(w.label)}</b><small>точность ${Math.round(w.a * 100)} · скорость ${Math.round(w.s * 100)} · цена ${Math.round(w.c * 100)}</small></span></label>`).join('')}
    </fieldset>
    <div class="tl-grid"><label>Оплата участия каждому, кто сдал прототип, ₽<input name="fee" type="number" min="${s.feeMin}" max="${s.feeMax}" step="500" value="${v.fee || s.feeMin}" inputmode="numeric"></label>
      <p class="muted small ct-feehint">От ${s.feeMin.toLocaleString('ru-RU')} до ${s.feeMax.toLocaleString('ru-RU')} ₽. Деньги резервируются в эскроу при старте; не сдавшим — возврат вам.</p></div>
    <div class="tl-row"><button class="btn" type="submit">${v.id ? 'Сохранить' : 'Создать черновик'}</button>${v.id ? '<button class="btn secondary" type="button" data-cancel>Отмена</button>' : ''}</div>
  </form>`;
}

function ctWireSettings(s, onSubmit) {
  const form = document.getElementById('ctForm');
  const err = document.getElementById('ctDurErr');
  const custom = form.querySelector('.ct-custom');
  const setHours = () => {
    const pressed = form.querySelector('[data-hours][aria-pressed="true"]');
    let h = pressed && pressed.dataset.hours !== 'custom' ? Number(pressed.dataset.hours) : Number(form.customValue.value) * (form.customUnit.value === 'd' ? 24 : 1);
    form.durationHours.value = h;
    const bad = !Number.isInteger(h) || h < s.minHours || h > s.maxHours;
    err.hidden = !bad;
    err.textContent = bad ? `Нужно от ${s.minHours} часов до ${s.maxHours / 24} дней — за меньший срок прототип на реальных данных не сделать` : '';
    return !bad;
  };
  form.querySelectorAll('[data-hours]').forEach(
    (b) =>
      (b.onclick = () => {
        form.querySelectorAll('[data-hours]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        custom.hidden = b.dataset.hours !== 'custom';
        setHours();
      }),
  );
  form.customValue.oninput = setHours;
  form.customUnit.onchange = setHours;
  form.querySelectorAll('input[name="type"]').forEach((r) => (r.onchange = () => (document.getElementById('ctCats').hidden = form.type.value !== 'requests_classify')));
  const cancel = form.querySelector('[data-cancel]');
  if (cancel) cancel.onclick = () => ((CT.editSettings = false), ctDraw());
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (!setHours()) return;
    const f = new FormData(form);
    const body = { title: f.get('title'), task: f.get('task'), weights: f.get('weights'), durationHours: Number(f.get('durationHours')), fee: Number(f.get('fee')) };
    if (f.get('type')) body.type = f.get('type');
    if ((f.get('type') || CT.data?.type) === 'requests_classify') body.categories = String(f.get('categories') || '');
    const btn = form.querySelector('[type="submit"]');
    busy(btn, true, 'Сохраняю…');
    try {
      await onSubmit(body);
    } catch (err2) {
      toast(err2.message, true);
      busy(btn, false);
    }
  };
}

async function viewContestNew(projectId) {
  ctStopTimer();
  if (state.user?.role !== 'business') return render('<div class="card"><h2>Конкурс устраивает бизнес</h2><p class="muted">Исполнителям — раздел <a href="#/contests">«Конкурсы»</a>.</p></div>');
  const s = await ctSettings();
  const v = { projectId };
  if (projectId) {
    try {
      const { project } = await api(`/solutions/${projectId}`);
      v.title = project.title;
      v.task = project.request && project.request !== project.title ? project.request : project.variant?.approach || '';
    } catch {
      /* проект не нашёлся — просто пустая форма */
    }
  }
  render(`<div class="tl-page ct-page"><section class="card"><h2>Новый конкурс прототипов</h2>
    <p class="muted">Шаг 1 из 4: параметры. Дальше — ваши примеры, подтверждение эталона и короткий список участников.</p>${ctSettingsForm(s, v)}</section></div>`);
  ctWireSettings(s, async (body) => {
    const { contest } = await api('/contests', { method: 'POST', body: { ...body, projectId } });
    location.hash = `#/contest/${contest.id}`;
  });
}

// ---------- страница конкурса ----------
async function viewContest(id) {
  ctStopTimer();
  if (!CT.data || CT.data.id !== id) Object.assign(CT, { cands: null, picked: [], editSettings: false, replaceExamples: false, editGold: false });
  const { contest } = await api(`/contests/${id}`);
  CT.data = contest;
  CT.offset = Date.parse(contest.now) - Date.now();
  if (contest.role === 'owner') await ctSettings();
  ctDraw();
}
function ctSet(contest) {
  CT.data = contest;
  CT.offset = Date.parse(contest.now) - Date.now();
  ctDraw();
}
const ctReload = () => location.hash === `#/contest/${CT.data?.id}` && viewContest(CT.data.id);

function ctDraw() {
  const c = CT.data;
  const html = c.role === 'owner' ? ctOwnerHtml(c) : ctParticipantHtml(c);
  const y = window.scrollY;
  render(`<div class="tl-page ct-page"><p><a class="tl-link" href="#/contests">← Все конкурсы</a></p>${ctHead(c)}${html}</div>`);
  if (CT.keepScroll) window.scrollTo(0, y);
  CT.keepScroll = false;
  if (c.role === 'owner') ctWireOwner(c);
  else ctWireParticipant(c);
  ctStartTimer(ctReload);
}

async function ctAct(btn, text, fn) {
  busy(btn, true, text);
  try {
    await fn();
  } catch (e) {
    toast(e.message, true);
    busy(btn, false);
  }
}

// ---------- бизнес ----------
function ctStep(n, title, state2, body) {
  return `<section class="ct-sec ct-step ${state2}"><h3><span class="ct-n">${state2 === 'done' ? '✓' : n}</span>${esc(title)}</h3>${body}</section>`;
}

function ctGoldEditor(c) {
  return `<p class="muted small">Предразметка: ${c.labelSource === 'ai' ? 'нейросеть' : 'правила платформы'}. Проверьте поля — это эталон, по которому код считает точность участников. Данные уже обезличены: телефоны, почта и ФИО скрыты.</p>
  <form id="ctGold" class="ct-gold">${c.examples
    .map(
      (x, i) => `<details${i < 2 ? ' open' : ''}><summary><b>${i + 1}.</b> ${esc(x.text.split('\n')[0].slice(0, 80))}</summary>
      <pre>${esc(x.text)}</pre>
      <div class="ct-fields">${c.fields.map((f) => `<label>${esc(f.label)}<input name="${esc(x.id)}::${f.key}" value="${esc((x.gold || x.label)?.[f.key] ?? '')}"></label>`).join('')}</div></details>`,
    )
    .join('')}
    <div class="tl-row ct-sticky"><button class="btn" type="submit">Подтвердить эталон (${c.examples.length})</button>${c.goldConfirmed ? '<button class="btn secondary" type="button" data-gold-cancel>Отмена</button>' : ''}</div></form>`;
}

function ctCandidates() {
  if (!CT.cands) return '<button class="btn" type="button" data-cands>Подобрать участников</button>';
  if (!CT.cands.length) return '<p class="muted">Подходящих исполнителей с заполненным резюме пока нет. Можно вернуться позже или перейти в <a href="#/hire">подбор специалистов</a>.</p>';
  const [min, max] = CT.settings.shortlist;
  return `<p class="muted small">Отметьте ${min}–${max} участников. Каждый, кто сдаст прототип, получит ${rub(CT.data.fee)}.</p>
  <div class="tl-cands">${CT.cands
    .map(
      (k) => `<label class="tl-cand ct-pick${CT.picked.includes(k.resumeId) ? ' on' : ''}${k.related?.blocked ? ' off' : ''}"><header><input type="checkbox" data-pick="${esc(k.resumeId)}"${CT.picked.includes(k.resumeId) ? ' checked' : ''}${k.related?.blocked ? ' disabled' : ''}><span class="tl-match ${k.score >= 70 ? 'hi' : k.score >= 45 ? 'mid' : ''}">${k.score}%</span>
      <div><h4>${esc(k.name)}${k.demo ? ' <small class="tl-demo">демо</small>' : ''}</h4><p>${esc(k.position)}${k.region ? ` · ${esc(k.region)}` : ''}</p></div></header>
      ${k.related ? `<p class="ct-rel">${k.related.blocked ? `Связан с вашим аккаунтом (${esc(k.related.label)}) — пригласить нельзя: результат конкурса должен быть независимым` : `Похоже на связь с вашим аккаунтом (${esc(k.related.label)}) — пригласить можно, но победа не даст отметку «Подтверждено платформой»`}</p>` : ''}
      ${k.why ? `<p class="tl-ai">${esc(k.why)}</p>` : ''}
      <ul class="tl-why">${k.reasons.map((r) => `<li class="ok">${esc(r)}</li>`).join('')}${k.gaps.map((r) => `<li class="gap">${esc(r)}</li>`).join('')}</ul></label>`,
    )
    .join('')}</div>
  <div class="tl-row ct-sticky"><button class="btn" type="button" data-invite${CT.picked.length < min || CT.picked.length > max ? ' disabled' : ''}>Пригласить (${CT.picked.length})</button></div>`;
}

function ctAnswers(c) {
  if (!c.answers?.length) return '';
  return `<section class="ct-sec"><h3>Примеры ответов на финальных данных</h3>
    <p class="muted small">Сценарии участников закрыты: права на решение переходят к вам только после оплаты пилота победителя. Проигравшие сохраняют свои решения.</p>
    ${c.answers
      .map(
        (a) => `<details class="ct-ans"><summary><b>${esc(a.alias)}</b></summary>
      ${a.scenario ? `<div class="ct-scn"><p class="small"><b>Сценарий победителя (права переданы)</b></p><pre>${esc(a.scenario.instruction)}</pre><pre>${esc(a.scenario.format)}</pre></div>` : ''}
      ${a.samples
        .map(
          (sm) => `<div class="ct-doc"><pre>${esc(sm.text)}</pre><div class="ct-scroll"><table class="ct-cmp"><thead><tr><th>Поле</th><th>Эталон</th><th>Ответ</th></tr></thead><tbody>${c.fields
            .map((f) => {
              const g = String(sm.gold?.[f.key] ?? '');
              const p = String(sm.pred?.[f.key] ?? '');
              return `<tr><td>${esc(f.label)}</td><td>${esc(g)}</td><td class="${p && p.toLowerCase().replace(/[«»"]/g, '') === g.toLowerCase().replace(/[«»"]/g, '') ? 'ok' : 'no'}">${esc(p || '—')}</td></tr>`;
            })
            .join('')}</tbody></table></div></div>`,
        )
        .join('')}</details>`,
      )
      .join('')}</section>`;
}

function ctOwnerHtml(c) {
  const s = CT.settings;
  if (c.status === 'draft') {
    const hasEx = c.examples.length > 0;
    const step1 = CT.editSettings
      ? ctSettingsForm(s, { ...c, locked: hasEx })
      : `<p class="small">Таймер ${ctHours(c.durationHours)} · ${esc(c.weightsLabel)} · участие ${rub(c.fee)}${c.categories ? ` · категории: ${esc(c.categories.join(', '))}` : ''}</p><button class="tl-link" type="button" data-edit>Изменить параметры</button>`;
    const step2 =
      hasEx && !CT.replaceExamples
        ? `<p class="small">Загружено примеров: <b>${c.examples.length}</b>. Платформа делит их: 30% открытых (участники видят с ответами), 35% скрытых (по ним таблица во время таймера), 35% финальных (по ним итоговые места).</p><button class="tl-link" type="button" data-replace>Загрузить другие</button>`
        : `<p class="muted small">${s.examplesMin}–${s.examplesMax} настоящих документов или сообщений. Разделяйте их строкой <code>---</code>. Телефоны, почту и ФИО платформа скроет сама.</p>
        <form id="ctEx" class="tl-form"><textarea name="text" rows="8" placeholder="Первый документ…&#10;---&#10;Второй документ…"></textarea>
        <div class="tl-row"><label class="btn secondary ct-file">Из файла .txt<input type="file" accept=".txt,.csv,text/plain" hidden></label><button class="btn" type="submit">Загрузить и разметить</button><button class="btn secondary" type="button" data-demo>Демо-примеры (36)</button></div></form>`;
    const step3 = !hasEx ? '<p class="muted small">После загрузки примеров.</p>' : c.goldConfirmed && !CT.editGold ? `<p class="small">Эталон подтверждён: открытых ${c.counts.open}, скрытых ${c.counts.hidden}, финальных ${c.counts.final}.</p><button class="tl-link" type="button" data-gold-edit>Проверить ещё раз</button>` : ctGoldEditor(c);
    const step4 = c.goldConfirmed ? ctCandidates() : '<p class="muted small">После подтверждения эталона.</p>';
    return `${ctStep(1, 'Параметры', CT.editSettings ? 'now' : 'done', step1)}
      ${ctStep(2, 'Ваши примеры', hasEx && !CT.replaceExamples ? 'done' : 'now', step2)}
      ${ctStep(3, 'Эталон: проверьте ~10 минут', c.goldConfirmed && !CT.editGold ? 'done' : hasEx ? 'now' : '', step3)}
      ${ctStep(4, 'Короткий список участников', c.goldConfirmed ? 'now' : '', step4)}
      <p><button class="tl-link ct-danger" type="button" data-del>Удалить черновик</button></p>`;
  }
  const people = `<section class="ct-sec"><h3>Участники</h3><ul class="ct-people">${c.participants
    .map((p) => `<li><b>${esc(p.alias)}</b> — ${esc(p.name)}${p.young ? ' · молодой специалист' : ''}${p.demo ? ' <small class="tl-demo">демо</small>' : ''}${p.mentor ? ` · с наставником (${esc(p.mentor)})` : ''}${p.related ? ` <small class="ct-rel">${esc(p.related)}</small>` : ''}<span class="ct-pst ${p.status}">${esc(CT_PST[p.status])}${p.submitted ? ' · сдал' : ''}</span></li>`)
    .join('')}</ul></section>`;
  const escrow = `<p class="muted small ct-escrow">Эскроу (имитация): зарезервировано ${rub(c.escrow.held)}, выплачено участникам ${rub(c.escrow.paid)}, возвращено вам ${rub(c.escrow.refunded)}.</p>`;
  if (c.status === 'inviting') {
    const acc = c.participants.filter((p) => p.status === 'accepted').length;
    return `${ctCountdown('Автостарт через', c.startsAt)}
      <p class="small">Конкурс начнётся, когда вы нажмёте «Запустить» или автоматически в срок. Если к старту согласятся меньше двух участников, задача уйдёт в обычный подбор.</p>
      ${people}<div class="tl-row"><button class="btn" type="button" data-start${acc < 2 ? ' disabled' : ''}>Запустить сейчас (${acc} из ${c.participants.length})</button></div>`;
  }
  if (c.status === 'open') return `${ctCountdown('До конца конкурса', c.deadlineAt)}${ctBoard(c, { owner: true })}<p class="muted small">Решения участников вам не видны — только цифры. Итоговые места появятся после таймера.</p>${people}${escrow}`;
  if (c.status === 'judging') {
    const rows = c.board.rows.filter((r) => r.place);
    const top = rows[0];
    return `<div class="banner">Таймер вышел. Места — по финальным данным. Выберите победителя${c.judgingUntil ? ` до ${esc(ctDate(c.judgingUntil))}` : ''}: финальный выбор за вами, но с цифрами перед глазами. Если не выбрать, конкурс закроется без победителя.</div>
      ${ctBoard(c, { owner: true })}${ctAnswers(c)}
      <section class="ct-sec card"><h3>Победитель и пилот</h3>
        <form id="ctWin" class="tl-form"><div class="tl-grid">
          <label class="tl-wide">Победитель<select name="alias">${rows.map((r) => `<option value="${esc(r.alias)}">${esc(r.alias)} — ${esc(r.name || '')}, точность ${ctPct(r.accuracy)}, балл ${ctNum(r.score, 1)}</option>`).join('')}</select></label>
          <label>Сумма пилота, ₽<input name="amount" type="number" min="10000" step="1000" value="30000" inputmode="numeric"></label>
          <label>Срок, дней<input name="durationDays" type="number" min="7" max="120" value="30" inputmode="numeric"></label>
          <label class="tl-wide">Цель по точности, %<input name="target" type="number" min="1" max="100" step="0.1" value="${top ? Math.min(100, Math.round((top.accuracy * 100 + 5) * 10) / 10) : 95}"><small class="muted">База KPI — метрика победителя на ваших финальных данных</small></label>
        </div><button class="btn" type="submit">Выбрать победителя и создать пилот</button></form></section>
      <section class="ct-sec card"><h3>Никто не подошёл</h3>
        <p class="small">Закройте конкурс без победителя, если ни одно решение вам не подходит. Пилот не создаётся, решения остаются у авторов. Оплата участия уже ушла тем, кто прошёл порог точности, — это плата за их работу. Задача уйдёт в обычный подбор.</p>
        <form id="ctNoWin" class="tl-form"><div class="tl-grid"><label class="tl-wide">Что не так (необязательно, увидят участники)<input name="reason" maxlength="300" placeholder="Например: формат ответа не подходит нашей 1С"></label></div>
        <button class="btn secondary" type="submit">Закрыть без победителя</button></form></section>${people}${escrow}`;
  }
  if (c.status === 'closed') {
    const w = c.winner;
    return `<div class="banner">Победитель — <b>${esc(w.alias)}</b>. ${w.rights ? 'Пилот оплачен: права на решение переданы вам.' : 'Права на решение перейдут к вам после оплаты пилота.'} <a href="#/pilot/${esc(w.pilotId)}">${w.rights ? 'Открыть пилот' : 'Перейти к пилоту и оплатить'} →</a></div>
      ${ctBoard(c, { owner: true })}${ctAnswers(c)}${people}${escrow}`;
  }
  // fallback
  return `<div class="banner ct-off">${esc(c.fallback?.reason || 'Конкурс не состоялся')}. ${c.fallback?.openingId ? 'Черновик вакансии уже создан — его можно опубликовать в разделе <a href="#/hire">«Подбор специалистов»</a>.' : '<a href="#/hire">Перейти в подбор специалистов →</a>'}</div>${c.closedAt ? `${ctBoard(c, { owner: true })}${ctAnswers(c)}` : ''}${people}${escrow}`;
}

function ctWireOwner(c) {
  const $ = (sel) => document.querySelector(sel);
  const on = (sel, fn) => document.querySelectorAll(sel).forEach((b) => (b.onclick = () => fn(b)));
  on('[data-edit]', () => ((CT.editSettings = true), ctDraw()));
  if (CT.editSettings && $('#ctForm'))
    ctWireSettings(CT.settings, async (body) => {
      if (c.examples.length) delete body.type;
      const { contest } = await api(`/contests/${c.id}`, { method: 'PUT', body });
      CT.editSettings = false;
      ctSet(contest);
      toast('Параметры сохранены');
    });
  on('[data-replace]', () => ((CT.replaceExamples = true), ctDraw()));
  const upload = async (btn, body) =>
    ctAct(btn, 'Обезличиваю и размечаю…', async () => {
      const { contest } = await api(`/contests/${c.id}/examples`, { method: 'POST', body });
      CT.replaceExamples = false;
      CT.editGold = false;
      CT.cands = null;
      ctSet(contest);
      toast(`Загружено ${contest.examples.length} примеров. Проверьте эталон`);
    });
  const exForm = $('#ctEx');
  if (exForm) {
    exForm.onsubmit = (e) => {
      e.preventDefault();
      upload(exForm.querySelector('[type="submit"]'), { text: exForm.text.value });
    };
    const file = exForm.querySelector('input[type="file"]');
    file.onchange = async () => {
      const f = file.files[0];
      if (!f) return;
      if (f.size > 900_000) return toast('Файл больше 900 КБ', true);
      exForm.text.value = await f.text();
    };
    on('[data-demo]', (b) => upload(b, { demo: true }));
  }
  const gold = $('#ctGold');
  if (gold) {
    gold.onsubmit = (e) => {
      e.preventDefault();
      const labels = {};
      for (const el of gold.querySelectorAll('input[name*="::"]')) {
        const [id, key] = el.name.split('::');
        (labels[id] = labels[id] || {})[key] = el.value.trim();
      }
      ctAct(gold.querySelector('[type="submit"]'), 'Сохраняю…', async () => {
        const { contest } = await api(`/contests/${c.id}/gold`, { method: 'POST', body: { labels } });
        CT.editGold = false;
        ctSet(contest);
        toast('Эталон подтверждён');
      });
    };
  }
  on('[data-gold-edit]', () => ((CT.editGold = true), ctDraw()));
  on('[data-gold-cancel]', () => ((CT.editGold = false), ctDraw()));
  on('[data-cands]', (b) =>
    ctAct(b, 'Подбираю…', async () => {
      const d = await api(`/contests/${c.id}/candidates`);
      CT.cands = d.candidates;
      CT.keepScroll = true;
      ctDraw();
    }),
  );
  document.querySelectorAll('[data-pick]').forEach(
    (cb) =>
      (cb.onchange = () => {
        const id = cb.dataset.pick;
        const max = CT.settings.shortlist[1];
        if (cb.checked && CT.picked.length >= max) {
          cb.checked = false;
          return toast(`В коротком списке не больше ${max} участников`, true);
        }
        CT.picked = cb.checked ? [...CT.picked, id] : CT.picked.filter((x) => x !== id);
        CT.keepScroll = true;
        ctDraw();
      }),
  );
  on('[data-invite]', (b) =>
    ctAct(b, 'Отправляю…', async () => {
      const { contest } = await api(`/contests/${c.id}/invite`, { method: 'POST', body: { resumeIds: CT.picked } });
      ctSet(contest);
      toast('Приглашения отправлены');
    }),
  );
  on('[data-start]', (b) =>
    ctAct(b, 'Запускаю…', async () => {
      const { contest } = await api(`/contests/${c.id}/start`, { method: 'POST' });
      ctSet(contest);
      toast('Конкурс начался, оплата участия зарезервирована');
    }),
  );
  on('[data-del]', async () => {
    if (!confirm('Удалить черновик конкурса?')) return;
    try {
      await api(`/contests/${c.id}`, { method: 'DELETE' });
      location.hash = '#/contests';
    } catch (e) {
      toast(e.message, true);
    }
  });
  const nowin = $('#ctNoWin');
  if (nowin)
    nowin.onsubmit = (e) => {
      e.preventDefault();
      if (!confirm('Закрыть конкурс без победителя? Пилот не будет создан, задача уйдёт в обычный подбор.')) return;
      ctAct(nowin.querySelector('[type="submit"]'), 'Закрываю…', async () => {
        const d = await api(`/contests/${c.id}/no-winner`, { method: 'POST', body: { reason: nowin.reason.value } });
        ctSet(d.contest);
        toast('Конкурс закрыт без победителя');
      });
    };
  const win = $('#ctWin');
  if (win)
    win.onsubmit = (e) => {
      e.preventDefault();
      const f = new FormData(win);
      ctAct(win.querySelector('[type="submit"]'), 'Создаю пилот…', async () => {
        const d = await api(`/contests/${c.id}/winner`, { method: 'POST', body: { alias: f.get('alias'), amount: Number(f.get('amount')), durationDays: Number(f.get('durationDays')), target: Number(f.get('target')) } });
        ctSet(d.contest);
        toast('Пилот создан — оплатите его, чтобы получить права на решение');
      });
    };
}

// ---------- исполнитель ----------
function ctParticipantHtml(c) {
  const me = c.me;
  const rules = `<ul class="ct-how small">
    <li>Решение — сценарий для модели платформы: инструкция и формат ответа. Данные не покидают платформу</li>
    <li>Платформа прогоняет сценарий по скрытой части данных и считает точность, время на документ и цену</li>
    <li>Во время таймера видна только таблица с псевдонимами — без чужих решений. Не больше ${c.limits.submitsPerDay} отправок в сутки</li>
    <li>Итоговые места — по финальным данным, которых не видит никто. За прототип с точностью от ${ctPct(c.limits.minAccuracy)} — ${rub(c.fee)}; победитель получает оплачиваемый пилот. Решение ниже порога места и оплаты не получает</li>
  </ul>`;
  if (c.status === 'fallback' && !(c.closedAt && me.status === 'accepted')) return `<div class="banner ct-off">${esc(c.fallback?.reason || 'Конкурс не состоялся')}.</div>`;
  if (me.status === 'declined') return '<p class="muted">Вы отказались от участия.</p>';
  if (me.status === 'invited') {
    return `<section class="ct-sec card"><h3>Вас пригласили в конкурс прототипов</h3>
      <p>Задача от ${esc(c.company)}: ${esc(c.typeHint)}. Таймер — ${ctHours(c.durationHours)} после старта. Ваш псевдоним в таблице — <b>${esc(me.alias)}</b>.</p>${rules}
      <form id="ctAcc" class="tl-form"><div class="tl-grid"><label class="tl-wide">Работаю в паре с наставником (необязательно)<input name="mentor" maxlength="120" placeholder="Имя наставника или команды"></label></div>
      <div class="tl-row"><button class="btn" type="submit">Принять приглашение</button><button class="btn secondary" type="button" data-decline>Отказаться</button></div></form>
      ${c.startsAt ? `<p class="muted small">Ответить нужно до ${esc(ctDate(c.startsAt))}.</p>` : ''}</section>`;
  }
  if (c.status === 'inviting') return `<div class="banner">Вы в коротком списке. Конкурс начнётся, когда ответят остальные, но не позже ${esc(ctDate(c.startsAt))}.</div>${rules}`;
  const consent = `<label class="tl-check ct-consent"><input type="checkbox" data-consent${me.consentReveal ? ' checked' : ''}> После конкурса показать моё решение другим участникам для обучения</label>`;
  const subs = me.submissions.length
    ? `<section class="ct-sec"><h3>Мои отправки</h3>${me.submissions
        .map(
          (s) => `<details class="ct-ans"><summary>${esc(ctDate(s.at))} — точность ${ctPct(s.hidden.accuracy)}, балл ${ctNum(s.hidden.score, 1)}${s.qualified === false ? ' <small class="ct-below">ниже порога</small>' : ''}${s.final ? ` · финал: ${ctPct(s.final.accuracy)}, ${ctNum(s.final.score, 1)}` : ''}</summary><pre>${esc(s.instruction)}</pre><pre>${esc(s.format)}</pre></details>`,
        )
        .join('')}</section>`
    : '';
  if (c.status === 'open') {
    const last = me.submissions[0] || c.starter || { instruction: '', format: '' };
    return `${ctCountdown('До конца конкурса', c.deadlineAt)}${rules}
      <section class="ct-sec"><h3>Открытые данные с ответами</h3><p class="muted small">Поля ответа: ${c.fields.map((f) => `<code>${esc(f.key)}</code> — ${esc(f.label)}`).join(', ')}${c.categories ? `. Категории: ${esc(c.categories.join(', '))}` : ''}</p>${ctDocs(c.openData, 'Примеры', c.fields)}</section>
      <section class="ct-sec card"><h3>Моё решение</h3>
        <form id="ctSub" class="tl-form"><div class="tl-grid">
          <label class="tl-wide">Инструкция для модели<textarea name="instruction" rows="6" maxlength="3000">${esc(last.instruction)}</textarea></label>
          <label class="tl-wide">Формат ответа (JSON с полями задачи)<textarea name="format" rows="3" maxlength="1000">${esc(last.format)}</textarea></label>
        </div>
        <div class="tl-row"><button class="btn" type="submit"${me.attemptsLeft ? '' : ' disabled'}>Проверить на скрытых данных</button><span class="muted small">${me.attemptsLeft ? `Осталось попыток на сутки: ${me.attemptsLeft}` : `Лимит на сутки исчерпан. Следующая попытка — ${esc(ctDate(me.nextAttemptAt))}`}</span></div></form></section>
      ${ctBoard(c)}${subs}${consent}`;
  }
  // judging / closed
  const mine = c.board?.rows.find((r) => r.me);
  const head = c.status === 'fallback' ? `${esc(c.fallback?.reason || 'Конкурс закрыт без победителя')}.` : me.winner ? '🏆 Вы победили! Бизнес создал пилот с KPI по вашей метрике.' : c.winnerAlias ? `Победитель — ${esc(c.winnerAlias)}.` : 'Таймер вышел, бизнес выбирает победителя.';
  const result = mine?.place
    ? `<div class="banner">${head} Ваше место — <b>${mine.place}</b>, точность на финальных данных ${ctPct(mine.accuracy)}. ${me.paid ? `Оплата участия: ${rub(me.paid)}.` : ''} Ваше решение остаётся вашим${me.winner ? ' до оплаты пилота' : ''}.</div>`
    : mine?.at
      ? `<div class="banner ct-off">${c.status === 'fallback' ? `${head} ` : ''}Ваше решение не набрало порог точности ${ctPct(c.limits.minAccuracy)} на финальных данных (у вас ${ctPct(mine.accuracy)}) — без места и оплаты участия.</div>`
      : `<div class="banner ct-off">${c.status === 'fallback' ? `${head} ` : ''}Вы не сдали прототип в этом конкурсе.</div>`;
  return `${result}${ctBoard(c)}
    ${c.revealed?.length ? `<section class="ct-sec"><h3>Решения других участников (с их согласия)</h3>${c.revealed.map((r) => `<details class="ct-ans"><summary><b>${esc(r.alias)}</b> — точность ${ctPct(r.accuracy)}, балл ${ctNum(r.score, 1)}</summary><pre>${esc(r.instruction)}</pre><pre>${esc(r.format)}</pre></details>`).join('')}</section>` : ''}
    <section class="ct-sec"><h3>Данные конкурса</h3>${ctDocs(c.openData, 'Открытые примеры', c.fields)}${ctDocs(c.finalData, 'Финальные примеры (открыты после таймера)', c.fields)}</section>
    ${subs}${consent}`;
}

function ctWireParticipant(c) {
  const acc = document.getElementById('ctAcc');
  if (acc)
    acc.onsubmit = (e) => {
      e.preventDefault();
      ctAct(acc.querySelector('[type="submit"]'), 'Отправляю…', async () => {
        const { contest } = await api(`/contests/${c.id}/accept`, { method: 'POST', body: { mentor: acc.mentor.value } });
        ctSet(contest);
        toast('Вы в конкурсе');
      });
    };
  const dec = document.querySelector('[data-decline]');
  if (dec)
    dec.onclick = () =>
      ctAct(dec, 'Отправляю…', async () => {
        const { contest } = await api(`/contests/${c.id}/decline`, { method: 'POST' });
        ctSet(contest);
      });
  const sub = document.getElementById('ctSub');
  if (sub)
    sub.onsubmit = (e) => {
      e.preventDefault();
      ctAct(sub.querySelector('[type="submit"]'), 'Проверяем на скрытых данных…', async () => {
        const d = await api(`/contests/${c.id}/submit`, { method: 'POST', body: { instruction: sub.instruction.value, format: sub.format.value } });
        CT.keepScroll = true;
        ctSet(d.contest);
        toast(`Точность ${ctPct(d.submission.hidden.accuracy)}, балл ${ctNum(d.submission.hidden.score, 1)}`);
      });
    };
  const cons = document.querySelector('[data-consent]');
  if (cons)
    cons.onchange = async () => {
      try {
        const { contest } = await api(`/contests/${c.id}/consent`, { method: 'POST', body: { reveal: cons.checked } });
        CT.data = contest;
        toast(cons.checked ? 'После конкурса решение увидят другие участники' : 'Решение останется закрытым');
      } catch (e) {
        cons.checked = !cons.checked;
        toast(e.message, true);
      }
    };
}

// ---------- вход из «Проектов» ----------
// Страницы проектов рисует solve.js; здесь только добавляем кнопку конкурса, не трогая его код.
async function ctProjectsWithCta() {
  await viewSolutions();
  if (state.user?.role !== 'business') return;
  const box = document.querySelector('.pjl-new');
  if (box && !document.querySelector('.ct-cta'))
    box.insertAdjacentHTML('afterend', '<section class="ct-cta"><p><b>Не знаете, кого выбрать?</b> Устройте конкурс прототипов: 2–3 исполнителя делают решение на ваших данных, цифры считает платформа.</p><a class="btn secondary" href="#/contests/new">Устроить конкурс прототипов</a></section>');
}
async function ctProjectWithCta(id) {
  await viewSolution(id);
  if (state.user?.role !== 'business') return;
  const head = document.querySelector('.pjp-head');
  if (head && !head.querySelector('.ct-cta-link')) head.insertAdjacentHTML('beforeend', `<p class="ct-cta-link"><a class="btn secondary" href="#/contests/new?project=${esc(id)}">Устроить конкурс прототипов на эту задачу</a></p>`);
}

routes.unshift(
  [/^\/contests$/, viewContests],
  [/^\/contests\/new(?:\?project=([\w-]+))?$/, viewContestNew],
  [/^\/contest\/([\w-]+)$/, viewContest],
  [/^\/projects$/, ctProjectsWithCta],
  [/^\/project\/([\w-]+)$/, ctProjectWithCta],
);
window.addEventListener('hashchange', () => {
  if (!/^#\/contest/.test(location.hash)) ctStopTimer();
});
