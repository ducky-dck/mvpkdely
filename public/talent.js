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
  } catch (e) {
    if (e.status === 403) return render(`<div class="card"><h2>Раздел для бизнеса</h2><p class="muted">${esc(e.message)}</p><a class="btn" href="#/openings">Вакансии и стажировки</a></div>`);
    throw e;
  }
  drawHire();
}

function drawHire() {
  const d = HIRE.data;
  const own = d.openings;
  render(`
  <div class="tl-page">
    <section class="card"><h2>Анкета бизнеса</h2><div id="profBox">${profileHtml(d)}</div></section>

    <section class="card">
      <h2>Кто вам нужен?</h2>
      <p class="muted small">Опишите своими словами — помощник составит вакансию или стажировку и сразу подберёт подходящие резюме.</p>
      <form id="askForm" class="tl-ask"><textarea id="askText" rows="3" maxlength="800" placeholder="Нужен студент, который будет вести соцсети и отвечать на отзывы, пару дней в неделю"></textarea>
        <button class="btn" type="submit">Подобрать</button></form>
      <div id="askResult">${HIRE.draft ? `<h3>Черновик</h3>${draftHtml(HIRE.draft)}` : ''}</div>
    </section>

    ${HIRE.candidates ? `<section class="card" id="candBox"><h2>${HIRE.forOpening ? `Кандидаты: ${esc(HIRE.forOpening)}` : 'Подходящие резюме'}</h2>
      <p class="muted small">Процент совпадения считаем по навыкам, задачам, формату, региону и оплате. Молодым специалистам подходят стажировки.</p>
      <div class="tl-cands">${HIRE.candidates.length ? HIRE.candidates.map((c) => candidateHtml(c, HIRE.openingId)).join('') : '<p class="muted">Пока никого похожего. Попробуйте описать задачу шире.</p>'}</div></section>` : ''}

    <section class="card"><h2>Мои вакансии и стажировки</h2>
      ${own.length ? `<div class="tl-list">${own.map((o) => `<div class="tl-op">
        <div><h4>${esc(o.title)}</h4><p class="muted small">${esc(openingMeta(o).join(' · '))}</p></div>
        <span class="tl-st ${o.status}">${o.status === 'published' ? 'Опубликована' : o.status === 'draft' ? 'Черновик' : 'Закрыта'}</span>
        <div class="tl-row">${o.status === 'published' ? `<button class="btn secondary" data-cands="${o.id}">Подобрать специалистов</button><button class="tl-link" data-close="${o.id}">Закрыть</button>` : `<button class="btn secondary" data-pub="${o.id}">Опубликовать</button>`}</div>
      </div>`).join('')}</div>` : '<p class="muted">Пока нет. Опишите выше, кто вам нужен.</p>'}
    </section>

    <section class="card"><h2>Отклики и приглашения</h2>
      ${d.inbox.length ? `<div class="tl-cands">${d.inbox.map((i) => (i.candidate ? `<div class="tl-inbox"><p class="small"><b>${i.from === 'specialist' ? 'Отклик' : 'Приглашение'}</b>${i.openingTitle ? ` · ${esc(i.openingTitle)}` : ''} · ${esc(TL.inv[i.status] || '')}</p>${candidateHtml(i.candidate)}</div>` : '')).join('')}</div>` : '<p class="muted">Здесь появятся отклики специалистов и ответы на ваши приглашения.</p>'}
    </section>
  </div>`);
  wireHire();
}

function wireHire() {
  const edit = document.getElementById('profEdit');
  if (edit) edit.onclick = () => {
    document.getElementById('profBox').innerHTML = profileForm(HIRE.data);
    wireProfileForm();
  };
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
      toast('Анкета готова');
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
  render(`
  <div class="tl-page">
    ${d.resumeReady ? '' : `<div class="card tl-warn"><b>Резюме заполнено на ${d.completeness.percent}%.</b> Чтобы откликаться и попадать в подборки бизнеса, укажите желаемую должность и заполните хотя бы три блока. <a href="#/resume">Заполнить резюме →</a></div>`}
    <div class="tl-tabs" role="tablist">
      <button role="tab" aria-selected="${TAL.tab === 'internship'}" data-tab="internship">Стажировки <small>${count('internship')}</small></button>
      <button role="tab" aria-selected="${TAL.tab === 'vacancy'}" data-tab="vacancy">Вакансии <small>${count('vacancy')}</small></button>
    </div>
    ${TAL.tab === 'internship' ? `<div class="tl-filter">${[['all', 'Все'], ['paid', 'Оплачиваемые'], ['unpaid', 'Неоплачиваемые']].map(([k, t]) => `<button data-pay="${k}" aria-pressed="${TAL.pay === k}">${t}</button>`).join('')}</div>` : ''}
    <div class="tl-ops">
      ${list.length ? list.map((o) => `<article class="tl-card">
        <header>${matchBadge(o.score)}<div><h3>${esc(o.title)}</h3><p>${esc(o.company)}${o.region ? ` · ${esc(o.region)}` : ''}${o.demo ? ' <small class="tl-demo">демо</small>' : ''}</p></div>${typeof favBtn === 'function' ? favBtn(o.id, o.fav) : ''}</header>
        <div class="tl-chips">${openingMeta(o).map((x, i) => `<span${i === 1 && o.paid ? ' class="pay"' : ''}>${esc(x)}</span>`).join('')}</div>
        ${o.tasks?.length ? `<ul class="tl-tasks">${o.tasks.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
        ${reasonList(o.reasons, o.gaps)}
        <footer>${o.applied ? `<span class="tl-status">${o.applied.from === 'specialist' ? 'Отклик отправлен' : 'Вас пригласили — см. «Приглашения»'}</span>` : `<button class="btn" data-apply="${o.id}"${d.resumeReady ? '' : ' disabled title="Сначала заполните резюме"'}>Откликнуться</button>`}</footer>
      </article>`).join('') : '<p class="muted">Здесь пока пусто.</p>'}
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
  const item = (i) => `<article class="tl-card">
    <header><div><h3>${esc(i.opening?.title || 'Приглашение на собеседование')}</h3><p>${esc(i.business.company)}${i.business.region ? ` · ${esc(i.business.region)}` : ''}</p></div><span class="tl-st ${i.status}">${esc(i.from === 'specialist' ? (i.status === 'sent' ? 'Отклик отправлен' : TL.inv[i.status]) : TL.inv[i.status] || '')}</span></header>
    ${i.opening ? `<div class="tl-chips">${openingMeta(i.opening).map((x) => `<span>${esc(x)}</span>`).join('')}</div>` : ''}
    ${i.business.summary ? `<p class="muted small">${esc(i.business.summary)}</p>` : ''}
    ${i.message ? `<p class="tl-msg">«${esc(i.message)}»</p>` : ''}
    <footer>${i.business.email ? `<span class="tl-contacts">Связь: ${esc(i.business.email)}</span>` : ''}
      ${i.from === 'business' && i.status === 'sent' ? `<div class="tl-row"><button class="btn" data-acc="${i.id}">Принять</button><button class="btn secondary" data-dec="${i.id}">Отклонить</button></div>` : ''}</footer>
  </article>`;
  render(`
  <div class="tl-page">
    <section><h2>Приглашения от бизнеса</h2>
      <p class="muted small">Когда вы принимаете приглашение, бизнес видит ваши контакты, а вы — его.</p>
      <div class="tl-ops">${incoming.length ? incoming.map(item).join('') : '<p class="muted">Пока приглашений нет. Чем полнее резюме и больше подтверждённых достижений, тем чаще вы в подборках. <a href="#/resume">Дополнить резюме →</a></p>'}</div></section>
    <section><h2>Мои отклики</h2><div class="tl-ops">${mine.length ? mine.map(item).join('') : '<p class="muted">Откликайтесь в разделе <a href="#/openings">«Вакансии и стажировки»</a>.</p>'}</div></section>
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

routes.unshift([/^\/hire$/, viewHire], [/^\/openings$/, viewOpenings], [/^\/invitations$/, viewInvitations]);

// ================= кабинет исполнителя =================
async function viewExecutorHome() {
  const [res, feed, inv] = await Promise.all([api('/resume'), api('/talent/openings'), api('/talent/invitations')]);
  const c = res.completeness;
  const name = state.user?.name?.split(/\s+/)[0] || '';
  const good = feed.openings.filter((o) => o.score >= 45);
  const fresh = inv.invitations.filter((i) => i.from === 'business' && i.status === 'sent');
  const top = [...feed.openings].sort((a, b) => b.score - a.score).slice(0, 3);
  const kind = feed.young ? 'стажировок и вакансий' : 'вакансий и стажировок';
  render(`
  <div class="tl-page">
    <p class="tl-hello">Здравствуйте${name ? `, ${esc(name)}` : ''}! ${feed.resumeReady
      ? 'Резюме участвует в подборе: бизнес видит его без контактов и может пригласить вас.'
      : 'Заполните резюме — тогда помощник начнёт подбирать вам стажировки и вакансии, а бизнес сможет вас пригласить.'}</p>
    <div class="tl-home">
      <a class="tl-stat" href="#/resume"><span>Резюме</span><b>${c.percent}%</b><small>${c.count} из ${c.total} блоков</small></a>
      <a class="tl-stat" href="#/openings"><span>Подходят вам</span><b>${good.length}</b><small>${kind}</small></a>
      <a class="tl-stat${fresh.length ? ' hot' : ''}" href="#/invitations"><span>Приглашения</span><b>${fresh.length}</b><small>${fresh.length ? 'ждут ответа' : 'новых нет'}</small></a>
    </div>
    ${feed.resumeReady ? '' : `<section class="card tl-cta"><h3>Быстрый старт</h3><p class="muted">Загрузите старое резюме, дипломы и сертификаты — помощник сам разложит их по блокам.</p>
      <div class="tl-row"><a class="btn" href="#/resume">Заполнить резюме</a></div></section>`}
    <section><h2>Лучшие совпадения</h2>
      <div class="tl-ops">${top.length ? top.map((o) => `<a class="tl-card tl-mini" href="#/openings"><header>${matchBadge(o.score)}<div><h3>${esc(o.title)}</h3><p>${esc(o.company)} · ${esc(openingMeta(o).slice(0, 3).join(' · '))}</p></div></header></a>`).join('') : '<p class="muted">Пока нет открытых стажировок и вакансий. Как только бизнес их опубликует, они появятся здесь.</p>'}</div>
    </section>
  </div>`);
}
