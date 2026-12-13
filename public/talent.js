'use strict';
// Подбор специалистов. Бизнес: анкета → «кто вам нужен» → черновик вакансии и подходящие
// резюме → приглашение. Специалист: вакансии и стажировки по резюме → отклик; приглашения.
// Использует общие утилиты app.js: esc, rub, api, render, toast, busy, routes.

const TL = {
  workplace: { office: 'Офис', remote: 'Удалённо', hybrid: 'Гибрид', any: 'Любой формат' },
  size: { '1-5': '1–5 сотрудников', '6-15': '6–15 сотрудников', '16-50': '16–50 сотрудников', '51+': 'больше 50 сотрудников' },
  pay: { none: 'Пока не платим', low: 'до 20 000 ₽', mid: '20 000–40 000 ₽', high: 'от 40 000 ₽' },
  inv: { sent: 'Ждёт ответа', accepted: 'Принято', declined: 'Отклонено', demo: 'Демо-кандидат' },
};
const tOpt = (map, v) => Object.entries(map).map(([k, t]) => `<option value="${k}"${k === v ? ' selected' : ''}>${esc(t)}</option>`).join('');

function payText(o) {
  if (!o.paid) return 'Без оплаты';
  const f = o.pay?.from;
  const t = o.pay?.to;
  if (f && t) return `${rub(f)} – ${rub(t)}`;
  if (f || t) return `от ${rub(f || t)}`;
  return 'Оплачивается';
}

function openingMeta(o) {
  return [
    o.type === 'internship' ? 'Стажировка' : 'Вакансия',
    payText(o),
    TL.workplace[o.workplace] || '',
    o.durationWeeks ? `${o.durationWeeks} нед.` : '',
    o.mentor ? 'с наставником' : '',
    o.hireAfter ? 'возможен найм' : '',
  ].filter(Boolean);
}

const matchBadge = (score) => `<span class="tl-match${score >= 70 ? ' hi' : score >= 45 ? ' mid' : ''}" title="Совпадение с резюме">${score}%</span>`;
const reasonList = (reasons = [], gaps = []) =>
  reasons.length || gaps.length
    ? `<ul class="tl-why">${reasons.map((x) => `<li class="ok">${esc(x)}</li>`).join('')}${gaps.map((x) => `<li class="gap">${esc(x)}</li>`).join('')}</ul>`
    : '';

// ================= бизнес =================
const HIRE = { data: null, draft: null, candidates: null, forOpening: null };

function candidateHtml(c, openingId) {
  const inv = c.invitation;
  const action = inv
    ? `<span class="tl-status">${inv.from === 'specialist' ? 'Откликнулся сам' : TL.inv[inv.status] || ''}</span>`
    : `<button type="button" class="btn" data-invite="${esc(c.resumeId)}" data-opening="${esc(openingId || '')}">Пригласить</button>`;
  return `<article class="tl-cand">
    <header>${c.score !== undefined ? matchBadge(c.score) : ''}<div><h4>${esc(c.name)}${c.demo ? ' <small class="tl-demo">демо</small>' : ''}</h4>
      <p>${esc([c.position, c.age, c.region, c.relocate ? 'готов(а) к переезду' : ''].filter(Boolean).join(' · '))}</p></div>${typeof favBtn === 'function' ? favBtn(c.resumeId, c.fav) : ''}</header>
    ${c.why ? `<p class="tl-ai">${esc(c.why)}</p>` : ''}
    ${reasonList(c.reasons, c.gaps)}
    ${c.about ? `<p class="tl-about">${esc(c.about)}</p>` : ''}
    ${c.skills?.length ? `<div class="tl-chips">${c.skills.map((s) => `<span>${esc(s)}</span>`).join('')}</div>` : ''}
    <p class="tl-facts">${esc([...(c.experience || []), ...(c.cases || [])].join(' · '))}${c.achievements ? ` · достижений: ${c.achievements}${c.confirmed ? ` (подтверждено: ${c.confirmed})` : ''}` : ''}</p>
    <footer>${c.contacts ? `<span class="tl-contacts">${esc([c.contacts.phone, c.contacts.email, c.contacts.telegram].filter(Boolean).join(' · '))}</span>` : '<span class="muted small">Контакты откроются, когда кандидат примет приглашение</span>'}${action}</footer>
  </article>`;
}

function profileHtml(d) {
  const p = d.profile;
  if (!p) return profileForm(d);
  return `<div class="tl-prof">
    <div class="tl-prof-main"><p>${esc(p.summary)}</p>${typeof okvedLine === 'function' ? okvedLine(p.okved) : ''}
      <div class="tl-chips">${[p.industry, p.size ? TL.size[p.size] : '', p.region, ...(p.flags || [])].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join('')}</div>
      ${p.needs?.length ? `<ul class="tl-needs">${p.needs.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}</div>
    <div class="tl-level"><b>${p.level}</b><small>из 5</small><span>${esc(d.levels[p.level] || '')}</span></div>
  </div>
  <button type="button" class="tl-link" id="profEdit">Обновить анкету</button>`;
}

function profileForm(d, p = d.profile || {}) {
  return `<form id="profForm" class="tl-form">
    <p class="muted small">Пять коротких вопросов — помощник составит анкету бизнеса. По ней мы подбираем специалистов и предлагаем вакансии.</p>
    <div class="tl-grid">
      <label>Компания<input name="company" maxlength="120" value="${esc(p.company || d.defaults.company)}"></label>
      <label>Отрасль<input name="industry" maxlength="80" placeholder="Пекарня, автосервис, онлайн-школа" value="${esc(p.industry || '')}"></label>
      <label class="tl-wide">Коды ОКВЭД<input name="okved" id="hrOkved" maxlength="200" placeholder="56.10, 47.24 — расшифруем автоматически" value="${esc((p.okved || []).map((d) => d.code).join(', '))}"><div class="okv-list" id="hrOkvedHint"></div></label>
      <label>Сколько сотрудников<select name="size"><option value="">—</option>${tOpt(TL.size, p.size)}</select></label>
      <label>Какие системы используете<input name="systems" maxlength="300" placeholder="1С, iiko, amoCRM, Excel" value="${esc((p.systems || []).join(', '))}"></label>
      <label class="tl-wide">Чем занимаетесь и где не хватает рук<textarea name="about" rows="3" maxlength="800" placeholder="Две пекарни в Краснодаре. Не успеваем вести соцсети и считать списания.">${esc(p.about || '')}</textarea></label>
      <label>Платить стажёру<select name="payBand">${tOpt(TL.pay, p.payBand || 'none')}</select></label>
      <label>Формат работы<select name="workplace">${tOpt(TL.workplace, p.workplace || 'any')}</select></label>
      <label class="tl-check"><input type="checkbox" name="canHostInterns"${p.canHostInterns !== false ? ' checked' : ''}> Готовы взять стажёра</label>
      <label class="tl-check"><input type="checkbox" name="mentor"${p.mentor ? ' checked' : ''}> Есть наставник</label>
    </div>
    <button class="btn" type="submit">Составить анкету</button>
  </form>`;
}

function draftHtml(o) {
  return `<form id="draftForm" class="tl-form tl-draft">
    <div class="tl-grid">
      <label class="tl-wide">Название<input name="title" maxlength="120" value="${esc(o.title)}"></label>
      <label>Тип<select name="type"><option value="internship"${o.type === 'internship' ? ' selected' : ''}>Стажировка</option><option value="vacancy"${o.type === 'vacancy' ? ' selected' : ''}>Вакансия</option></select></label>
      <label>Формат<select name="workplace">${tOpt(TL.workplace, o.workplace)}</select></label>
      <label>Оплата от, ₽<input name="payFrom" type="number" min="0" step="1000" value="${esc(o.pay?.from ?? '')}"></label>
      <label>до, ₽<input name="payTo" type="number" min="0" step="1000" value="${esc(o.pay?.to ?? '')}"></label>
      <label class="tl-wide">Задачи — по одной в строке<textarea name="tasks" rows="3">${esc((o.tasks || []).join('\n'))}</textarea></label>
      <label class="tl-wide">Навыки — через запятую<input name="skills" value="${esc((o.skills || []).join(', '))}"></label>
      <label>Длительность стажировки, нед.<input name="durationWeeks" type="number" min="1" max="52" value="${esc(o.durationWeeks ?? '')}"></label>
      <div class="tl-checks">
        <label class="tl-check"><input type="checkbox" name="paid"${o.paid ? ' checked' : ''}> Оплачивается</label>
        <label class="tl-check"><input type="checkbox" name="mentor"${o.mentor ? ' checked' : ''}> С наставником</label>
        <label class="tl-check"><input type="checkbox" name="hireAfter"${o.hireAfter ? ' checked' : ''}> Возможен найм после</label>
      </div>
    </div>
    <div class="tl-row"><button class="btn" type="submit" data-publish="1">Опубликовать</button><button class="btn secondary" type="submit" data-publish="0">Сохранить черновик</button></div>
  </form>`;
}

function readDraft(form) {
  const f = new FormData(form);
  const n = (k) => (f.get(k) ? Number(f.get(k)) : null);
  return {
    title: f.get('title'),
    type: f.get('type'),
    workplace: f.get('workplace'),
    paid: f.get('paid') === 'on' || f.get('type') === 'vacancy',
    pay: n('payFrom') || n('payTo') ? { from: n('payFrom'), to: n('payTo') } : null,
    tasks: String(f.get('tasks') || '').split('\n').map((s) => s.trim()).filter(Boolean),
    skills: String(f.get('skills') || '').split(',').map((s) => s.trim()).filter(Boolean),
    durationWeeks: n('durationWeeks'),
    mentor: f.get('mentor') === 'on',
    hireAfter: f.get('hireAfter') === 'on',
    source: HIRE.draftSource,
  };
}

async function viewHire() {
  try {
    HIRE.data = await api('/hire');
    if (sessionStorage.getItem('kdHireProfile')) {
      sessionStorage.removeItem('kdHireProfile');
      HIRE.profileOpen = true;
      HIRE.scrollProfile = true;
    } else HIRE.profileOpen = false;
  } catch (e) {
    if (e.status === 403) return render(`<div class="card"><h2>Раздел для бизнеса</h2><p class="muted">${esc(e.message)}</p><a class="btn" href="#/openings">Вакансии и стажировки</a></div>`);
    throw e;
  }
  drawHire();
}

function drawHire() {
  const d = HIRE.data;
  const own = d.openings;
  const p = d.profile;
  // анкета: свёрнута, если заполнена; раскрыта, если её нет или пришли по «Изменить анкету» из «Моего бизнеса»
  const open = !p || HIRE.profileOpen;
  render(`
  <div class="ov2 hr2">
    <section class="ov2-sec">
      <div><h2 class="ov2-h">Кто вам нужен?</h2><p class="hr2-cap">Опишите задачу — помощник подготовит вакансию или стажировку и подберёт резюме. Ничего не публикуется без вашего решения.</p></div>
      <form id="askForm" class="hr2-ask"><textarea id="askText" rows="3" maxlength="800" placeholder="Например, нужен специалист, который автоматизирует ответы на типовые звонки"></textarea>
        <button class="btn" type="submit">Подобрать</button></form>
      <div id="askResult">${HIRE.draft ? `<h3 class="hr2-sub">Черновик</h3>${draftHtml(HIRE.draft)}` : ''}</div>
    </section>

    ${HIRE.candidates ? `<section class="ov2-sec" id="candBox"><h2 class="ov2-h">${HIRE.forOpening ? `Кандидаты: ${esc(HIRE.forOpening)}` : 'Подходящие резюме'}</h2>
      <div class="tl-cands">${HIRE.candidates.length ? HIRE.candidates.map((c) => candidateHtml(c, HIRE.openingId)).join('') : '<p class="muted">Пока никого похожего. Попробуйте описать задачу шире.</p>'}</div></section>` : ''}

    <section class="hr2-prof${open ? ' is-open' : ''}" id="profSec">
      ${open
        ? `<div class="hr2-prof-head"><div><h3>Анкета компании</h3><p class="hr2-cap">Эти данные помогают подбирать специалистов и составлять вакансии.</p></div>${p ? `<button type="button" class="hr2-chev" id="profFold" aria-label="Свернуть анкету" aria-expanded="true">${typeof icon === 'function' ? icon('chev') : ''}</button>` : ''}</div>
           <div id="profBox">${profileForm(d)}</div>`
        : `<button type="button" class="hr2-prof-row" id="profEdit" aria-expanded="false"><span class="ov2-q-ico">${typeof icon === 'function' ? icon('briefcase') : ''}</span><b>Анкета бизнеса</b><small>${esc([p.industry, p.region].filter(Boolean).join(' · '))}</small><span class="hr2-chev">${typeof icon === 'function' ? icon('chev') : ''}</span></button>`}
    </section>

    <section class="ov2-sec"><h2 class="ov2-h">Мои вакансии и стажировки</h2>
      ${own.length ? `<div class="tl-list">${own.map((o) => `<div class="tl-op">
        <div><h4>${esc(o.title)}</h4><p class="muted small">${esc(openingMeta(o).join(' · '))}</p></div>
        <span class="tl-st ${o.status}">${o.status === 'published' ? 'Опубликована' : o.status === 'draft' ? 'Черновик' : 'Закрыта'}</span>
        <div class="tl-row">${o.status === 'published' ? `<button class="btn secondary" data-cands="${o.id}">Подобрать специалистов</button><button class="tl-link" data-close="${o.id}">Закрыть</button>` : `<button class="btn secondary" data-pub="${o.id}">Опубликовать</button>`}</div>
      </div>`).join('')}</div>` : '<p class="hr2-empty">Пока нет вакансий и стажировок.</p>'}
    </section>

    <section class="ov2-sec hr2-inbox"><h2 class="ov2-h">Отклики и приглашения</h2>
      ${d.inbox.length ? `<div class="tl-cands">${d.inbox.map((i) => (i.candidate ? `<div class="tl-inbox"><p class="small"><b>${i.from === 'specialist' ? 'Отклик' : 'Приглашение'}</b>${i.openingTitle ? ` · ${esc(i.openingTitle)}` : ''} · ${esc(TL.inv[i.status] || '')}</p>${candidateHtml(i.candidate)}</div>` : '')).join('')}</div>` : '<p class="hr2-empty">Пока нет откликов и приглашений.</p>'}
    </section>
  </div>`);
  wireHire();
  if (HIRE.scrollProfile) {
    HIRE.scrollProfile = false;
    document.getElementById('profSec')?.scrollIntoView({ block: 'start' });
    document.querySelector('#profForm input')?.focus({ preventScroll: true });
  }
}

function wireHire() {
  const edit = document.getElementById('profEdit');
  if (edit) edit.onclick = () => ((HIRE.profileOpen = true), drawHire());
  const fold = document.getElementById('profFold');
  if (fold) fold.onclick = () => ((HIRE.profileOpen = false), drawHire()); // свернуть — без сохранения
  wireProfileForm();

  document.getElementById('askForm').onsubmit = async (e) => {
    e.preventDefault();
    const text = document.getElementById('askText').value.trim();
    if (text.length < 10) return toast('Опишите задачу хотя бы парой предложений', true);
    const btn = e.target.querySelector('button');
    busy(btn, true, 'Подбираю…');
    try {
      const r = await api('/hire/request', { method: 'POST', body: { text } });
      Object.assign(HIRE, { draft: r.draft, draftSource: r.draftSource, candidates: r.candidates, forOpening: null, openingId: null });
      drawHire();
      document.getElementById('askResult').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      toast(err.message, true);
      busy(btn, false);
    }
  };

  const draftForm = document.getElementById('draftForm');
  if (draftForm) {
    draftForm.onsubmit = async (e) => {
      e.preventDefault();
      const publish = e.submitter?.dataset.publish === '1';
      try {
        const r = await api('/hire/openings', { method: 'POST', body: { opening: readDraft(draftForm), publish } });
        HIRE.data = r;
        HIRE.draft = null;
        HIRE.openingId = r.opening.id;
        HIRE.forOpening = r.opening.title;
        toast(publish ? 'Опубликовано — специалисты увидят её в ленте' : 'Черновик сохранён');
        drawHire();
      } catch (err) {
        toast(err.message, true);
      }
    };
  }

  document.querySelectorAll('[data-cands]').forEach(
    (b) =>
      (b.onclick = async () => {
        busy(b, true, 'Подбираю…');
        try {
          const r = await api(`/hire/openings/${b.dataset.cands}/candidates`);
          Object.assign(HIRE, { candidates: r.candidates, forOpening: r.opening.title, openingId: r.opening.id });
          drawHire();
          document.getElementById('candBox')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } catch (err) {
          toast(err.message, true);
          busy(b, false);
        }
      }),
  );
  const act = (sel, action) =>
    document.querySelectorAll(sel).forEach(
      (b) =>
        (b.onclick = async () => {
          try {
            HIRE.data = await api(`/hire/openings/${b.dataset.pub || b.dataset.close}/${action}`, { method: 'POST' });
            drawHire();
          } catch (err) {
            toast(err.message, true);
          }
        }),
    );
  act('[data-pub]', 'publish');
  act('[data-close]', 'close');

  document.querySelectorAll('[data-invite]').forEach(
    (b) =>
      (b.onclick = async () => {
        busy(b, true, 'Отправляю…');
        try {
          const r = await api('/hire/invite', { method: 'POST', body: { resumeId: b.dataset.invite, openingId: b.dataset.opening || null } });
          const c = HIRE.candidates?.find((x) => x.resumeId === b.dataset.invite);
          if (c) c.invitation = { id: r.invitation.id, from: 'business', status: r.invitation.status };
          HIRE.data = await api('/hire');
          toast(r.invitation.status === 'demo' ? 'Это демо-кандидат: приглашение сохранено, но ответа не будет' : 'Приглашение отправлено');
          drawHire();
        } catch (err) {
          toast(err.message, true);
          busy(b, false);
        }
      }),
  );
}

function wireProfileForm() {
  const form = document.getElementById('profForm');
  if (!form) return;
  if (typeof wireOkvedHint === 'function') wireOkvedHint(document.getElementById('hrOkved'), document.getElementById('hrOkvedHint'));
  form.onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const body = Object.fromEntries(f);
    body.canHostInterns = f.get('canHostInterns') === 'on';
    body.mentor = f.get('mentor') === 'on';
    const btn = form.querySelector('button[type=submit]');
    busy(btn, true, 'Составляю анкету…');
    try {
      HIRE.data = await api('/hire/profile', { method: 'POST', body });
      HIRE.profileOpen = false;
      toast('Анкета сохранена');
      drawHire();
    } catch (err) {
      toast(err.message, true);
      busy(btn, false);
    }
  };
}

// ================= специалист =================
const TAL = { tab: null, pay: 'all', data: null };

async function viewOpenings() {
  try {
    TAL.data = await api('/talent/openings');
  } catch (e) {
    if (e.status === 403) return render(`<div class="card"><h2>Раздел для специалистов</h2><p class="muted">${esc(e.message)}</p><a class="btn" href="#/hire">Подбор специалистов</a></div>`);
    throw e;
  }
  if (!TAL.tab) TAL.tab = TAL.data.young ? 'internship' : 'vacancy';
  drawOpenings();
}

function drawOpenings() {
  const d = TAL.data;
  const list = d.openings.filter((o) => o.type === TAL.tab && (TAL.tab !== 'internship' || TAL.pay === 'all' || (TAL.pay === 'paid') === o.paid));
  const count = (t) => d.openings.filter((o) => o.type === t).length;
  const tabs = [['vacancy', 'Вакансии'], ['internship', 'Стажировки']];
  const meta = (o) => openingMeta(o);
  render(`
  <div class="ov2 op2 tl-page">
    ${d.resumeReady ? '' : `<article class="ct2-empty"><div><b>Заполните резюме, чтобы откликаться</b><small>Укажите желаемую должность и заполните хотя бы три блока.</small></div><a class="btn" href="#/resume">Заполнить резюме</a></article>`}
    <div class="op2-tabs" role="tablist">${tabs.map(([k, t]) => `<button role="tab" aria-selected="${TAL.tab === k}" data-tab="${k}">${t}${count(k) ? ` <small>${count(k)}</small>` : ''}</button>`).join('')}</div>
    ${TAL.tab === 'internship' && count('internship') ? `<div class="tl-filter">${[['all', 'Все'], ['paid', 'Оплачиваемые'], ['unpaid', 'Неоплачиваемые']].map(([k, t]) => `<button data-pay="${k}" aria-pressed="${TAL.pay === k}">${t}</button>`).join('')}</div>` : ''}
    <div class="op2-list">
      ${list.length
        ? list
            .map(
              (o) => `<article class="op2-card">
        <header><div><h3>${esc(o.title)}</h3><small>${esc([o.company, o.region].filter(Boolean).join(' · '))}${o.demo ? ' · демо' : ''}</small></div>${typeof favBtn === 'function' ? favBtn(o.id, o.fav) : ''}</header>
        <p class="op2-pay"><b>${esc(meta(o)[1] || '')}</b><small>${esc(meta(o).filter((_, i) => i !== 1).join(' · '))}</small></p>
        ${o.tasks?.length ? `<p class="op2-lead">${esc(o.tasks[0])}</p>` : ''}
        ${o.score !== undefined ? `<small class="op2-match">Совпадение ${esc(String(o.score))}%${o.reasons?.length ? ` · ${esc(o.reasons[0])}` : ''}</small>` : ''}
        <footer>
          <details class="op2-more"><summary>Задачи и навыки</summary>
            ${o.tasks?.length ? `<ul>${o.tasks.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
            ${o.skills?.length ? `<div class="tl-chips">${o.skills.map((x) => `<span>${esc(x)}</span>`).join('')}</div>` : ''}
            ${reasonList(o.reasons, o.gaps)}
          </details>
          ${o.applied ? `<span class="ov2-badge">${o.applied.from === 'specialist' ? 'Отклик отправлен' : 'Вас пригласили'}</span>` : `<button class="btn op2-apply" data-apply="${o.id}"${d.resumeReady ? '' : ' disabled title="Сначала заполните резюме"'}>Откликнуться</button>`}
        </footer>
      </article>`,
            )
            .join('')
        : `<p class="hr2-empty">${TAL.tab === 'internship' ? 'Стажировок пока нет.' : 'Вакансий пока нет.'} Как только бизнес их опубликует, они появятся здесь.</p>`}
    </div>
  </div>`);
  document.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => ((TAL.tab = b.dataset.tab), drawOpenings())));
  document.querySelectorAll('[data-pay]').forEach((b) => (b.onclick = () => ((TAL.pay = b.dataset.pay), drawOpenings())));
  document.querySelectorAll('[data-apply]').forEach(
    (b) =>
      (b.onclick = async () => {
        busy(b, true, 'Отправляю…');
        try {
          await api('/talent/apply', { method: 'POST', body: { openingId: b.dataset.apply } });
          toast('Отклик отправлен — бизнес увидит ваше резюме с контактами');
          TAL.data = await api('/talent/openings');
          drawOpenings();
        } catch (err) {
          toast(err.message, true);
          busy(b, false);
        }
      }),
  );
}

async function viewInvitations() {
  let d;
  try {
    d = await api('/talent/invitations');
  } catch (e) {
    if (e.status === 403) return render(`<div class="card"><h2>Раздел для специалистов</h2><p class="muted">${esc(e.message)}</p></div>`);
    throw e;
  }
  const incoming = d.invitations.filter((i) => i.from === 'business');
  const mine = d.invitations.filter((i) => i.from === 'specialist');
  const status = (i) => (i.from === 'specialist' ? (i.status === 'sent' ? 'Ожидает ответа' : TL.inv[i.status]) : i.status === 'sent' ? 'Новое' : TL.inv[i.status] || '');
  const invite = (i) => `<article class="op2-card">
    <header><div><h3>${esc(i.opening?.title || 'Приглашение на собеседование')}</h3><small>${esc([i.business.company, i.business.region].filter(Boolean).join(' · '))}</small></div><span class="ov2-badge">${esc(status(i))}</span></header>
    ${i.message ? `<p class="op2-lead">${esc(i.message)}</p>` : i.business.summary ? `<p class="op2-lead">${esc(i.business.summary)}</p>` : ''}
    <footer>${i.business.email ? `<small class="op2-note">Связь: ${esc(i.business.email)}</small>` : '<small class="op2-note">После принятия вы и работодатель увидите контакты друг друга.</small>'}
      ${i.status === 'sent' ? `<div class="op2-acts"><button class="btn pj2-white" data-dec="${i.id}">Отклонить</button><button class="btn" data-acc="${i.id}">Принять</button></div>` : ''}</footer>
  </article>`;
  const reply = (i) => `<div class="op2-row"><div><b>${esc(i.opening?.title || 'Отклик')}</b><small>${esc(i.business.company || '')}</small></div><span class="ov2-badge">${esc(status(i))}</span></div>`;
  render(`
  <div class="ov2 op2 tl-page">
    <section class="ov2-sec"><h2 class="ov2-h">Приглашения от бизнеса</h2>
      ${incoming.length ? `<div class="op2-list">${incoming.map(invite).join('')}</div>` : `<article class="ct2-empty"><div><b>Пока нет приглашений</b><small>Чем полнее резюме и больше подтверждённых достижений, тем чаще вы в подборках.</small></div><a class="btn" href="#/resume">Дополнить резюме</a></article>`}</section>
    <section class="ov2-sec"><h2 class="ov2-h">Мои отклики</h2>
      ${mine.length ? `<div class="op2-list">${mine.map(reply).join('')}</div>` : `<article class="ct2-empty"><div><b>Пока нет откликов</b><small>Откликайтесь на подходящие вакансии и стажировки.</small></div><a class="btn pj2-white" href="#/openings">Вакансии и стажировки</a></article>`}</section>
  </div>`);
  const act = (sel, action) =>
    document.querySelectorAll(sel).forEach(
      (b) =>
        (b.onclick = async () => {
          try {
            await api(`/talent/invitations/${b.dataset.acc || b.dataset.dec}/${action}`, { method: 'POST' });
            toast(action === 'accept' ? 'Приглашение принято — контакты открыты обеим сторонам' : 'Приглашение отклонено');
            viewInvitations();
          } catch (err) {
            toast(err.message, true);
          }
        }),
    );
  act('[data-acc]', 'accept');
  act('[data-dec]', 'decline');
}


// ---------- Подбор из этапа проекта: сразу конкретные специалисты нужного профиля, без анкеты ----------
async function viewStageSpecialists(projectId, stageId) {
  const d = await api(`/solutions/${projectId}/stage/${stageId}/specialists`);
  const row = (href, name, meta, skill, data = '') =>
    `<a class="hr2-res" href="${href}"${data}><span class="hr2-res-main"><b>${esc(name)}</b><small>${esc(meta)}</small></span><span class="hr2-res-skill">${esc(skill || '')}</span><span class="ov2-q-go">${typeof icon === 'function' ? icon('arrow') : ''}</span></a>`;
  const people = [
    ...d.candidates.map((c) => row(`#/hire/stage/${esc(projectId)}/${esc(stageId)}`, c.name, [c.position, c.region, c.workplace].filter(Boolean).join(' · '), c.skill, ` data-cand="${esc(c.resumeId)}"`)),
    ...d.executors.map((e) => row(`#/executor/${esc(e.id)}`, e.name, [e.type, e.city, e.remote ? 'удалённо' : ''].filter(Boolean).join(' · '), e.skill)),
  ];
  render(`<div class="ov2 hr2">
    <p class="hr2-cap">Проект: <a href="#/project/${esc(projectId)}">${esc(d.project.title)}</a></p>
    <section class="hr2-stage"><h3>${esc(d.role)}</h3><p class="hr2-cap">Профиль подбора взят из этапа «${esc(d.stage.title)}»${d.skills.length ? `: ${esc(d.skills.join(', '))}` : ''}.</p></section>
    <section class="ov2-sec"><h2 class="ov2-h">Подходящие специалисты</h2>
      ${people.length ? `<div class="hr2-list">${people.join('')}</div>` : '<p class="hr2-empty">Подходящих специалистов на платформе пока нет. Опишите, кто нужен, в «Подборе специалистов» — помощник составит вакансию.</p>'}
      <div id="candOpen"></div>
    </section>
    <a class="btn secondary hr2-back" href="#/project/${esc(projectId)}" id="backToStage">${typeof icon === 'function' ? icon('arrow') : ''}Вернуться в проект</a>
  </div>`);
  document.getElementById('backToStage').onclick = () => sessionStorage.setItem('kdStage', stageId);
  // карточка кандидата открывает его профиль на месте; ничего не отправляет
  document.querySelectorAll('[data-cand]').forEach(
    (a) =>
      (a.onclick = (e) => {
        e.preventDefault();
        const c = d.candidates.find((x) => x.resumeId === a.dataset.cand);
        const box = document.getElementById('candOpen');
        box.innerHTML = c ? candidateHtml(c, null) : '';
        box.querySelector('[data-invite]')?.remove(); // пригласить — из «Подбора специалистов», с вакансией
        box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }),
  );
}
routes.unshift([/^\/hire\/stage\/([\w-]+)\/([\w-]+)$/, viewStageSpecialists]);
routes.unshift([/^\/hire$/, viewHire], [/^\/openings$/, viewOpenings], [/^\/invitations$/, viewInvitations]);

// ================= кабинет исполнителя =================
// «Обзор» исполнителя по финальному макету: резюме и быстрый доступ — без нулевых счётчиков
async function viewExecutorHome() {
  const [res, inv] = await Promise.all([api('/resume'), api('/talent/invitations')]);
  const c = res.completeness;
  const fresh = inv.invitations.filter((i) => i.from === 'business' && i.status === 'sent');
  const done = c.percent >= 100;
  render(`
  <div class="ov2">
    <section class="ov2-sec">
      <article class="ov2-empty">
        <h3>${done ? 'Резюме заполнено' : c.count ? `Резюме собрано на ${c.percent}%` : 'Заполните резюме'}</h3>
        <p>По резюме помощник подбирает вакансии и стажировки, а бизнес может пригласить вас.</p>
        ${done ? '' : '<small>Можно загрузить готовое резюме или заполнить его по блокам.</small>'}
        <a class="btn" href="#/resume">${done ? 'Открыть резюме' : c.count ? 'Продолжить заполнение' : 'Заполнить резюме'}</a>
      </article>
    </section>
    ${ovQuick([
      ['#/openings', 'folder', 'Вакансии и стажировки', 'Открытые предложения под ваше резюме'],
      ['#/invitations', 'users', 'Приглашения', fresh.length ? `Новых приглашений: ${fresh.length}` : 'Пока нет новых приглашений'],
    ])}
  </div>`);
}
