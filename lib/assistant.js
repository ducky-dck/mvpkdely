'use strict';
// Помощник «К делу»: чат с GigaChat, который выполняет действия на сайте через вызов функций.
// Действует только от имени вошедшего пользователя и в пределах его роли. Всё, что меняет данные,
// сначала показывается пользователю карточкой «Подтвердить / Отмена» и выполняется после согласия.
// Контакты людей в GigaChat не передаём; рейтинг резюме не раскрываем.
const gigachat = require('./gigachat');
const youth = require('./youth');
const resume = require('./resume');
const resumeImport = require('./resume-import');
const hiring = require('./hiring');
const talent = require('./talent');

const MAX_STEPS = 6; // вызовов функций на одно сообщение пользователя
const KEEP_MESSAGES = 40;

const str = (v, max = 300) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const bool = (v) => v === true || v === 'true';
const fail = (message) => Object.assign(new Error(message), { status: 400 });
const obj = (properties, required = []) => ({ type: 'object', properties, required });
const S = (description, extra = {}) => ({ type: 'string', description, ...extra });
const B = (description) => ({ type: 'boolean', description });
const N = (description) => ({ type: 'integer', description });

const PAGES = {
  executor: { cabinet: '#/cabinet', resume: '#/resume', resume_preview: '#/resume/preview', openings: '#/openings', invitations: '#/invitations', home: '#/home' },
  business: { cabinet: '#/cabinet', diagnostic: '#/diagnostic', projects: '#/projects', compare: '#/compare', pilots: '#/pilots', executors: '#/executors', hire: '#/hire', home: '#/home' },
};

const PAY = (o) => (!o.paid ? 'без оплаты' : o.pay?.from || o.pay?.to ? `${o.pay.from || ''}–${o.pay.to || ''} ₽`.replace(/^–|–$/g, '') : 'оплачивается');

function openPage(role) {
  return {
    name: 'open_page',
    description: 'Открыть раздел сайта у пользователя. Используй, когда задачу удобнее сделать на странице (например, диагностика, сверка накладной, оплата пилота) или пользователь просит перейти.',
    parameters: obj({ page: S('раздел', { enum: Object.keys(PAGES[role]) }) }, ['page']),
    run: (ctx, a) => {
      const to = PAGES[role][a.page];
      if (!to) throw fail('Такого раздела нет');
      ctx.out.navigate = to;
      return { opened: a.page };
    },
  };
}

// ---------- исполнитель ----------
function resumeSummary(ctx) {
  const r = resume.getOrCreate(ctx.db, ctx.user, ctx.newId);
  const c = resume.completeness(r);
  const titles = Object.fromEntries(resume.BLOCKS.map((b) => [b.id, b.title]));
  return {
    position: r.personal.position || null,
    filled: c.filled.map((b) => titles[b]),
    missing: resume.BLOCKS.filter((b) => !c.filled.includes(b.id)).map((b) => b.title),
    percent: c.percent,
    about: r.about ? r.about.slice(0, 400) : null,
    skills: r.skills,
    experience: r.experience.map((e) => [e.role, e.company].filter(Boolean).join(', ')),
    education: r.education.map((e) => [e.institution, e.faculty].filter(Boolean).join(', ')),
    achievements: r.achievements.map((a) => `${a.title}${a.fileId ? ' (подтверждено документом)' : ''}`),
    cases: r.cases.map((x) => [x.title, x.place].filter(Boolean).join(' — ')),
    format: r.format,
    visibility: r.visibility,
    uploadedDocuments: (r.files || []).map((f) => ({ name: f.name, readable: f.status === 'text' })),
    youngSpecialist: youth.isYoung(ctx.user),
  };
}

function myResume(ctx) {
  return resume.getOrCreate(ctx.db, ctx.user, ctx.newId);
}

function saveAndSummary(ctx, block, value) {
  const r = myResume(ctx);
  resume.saveBlock(r, block, value, { source: 'ai', newId: ctx.newId });
  ctx.out.refresh = true;
  return { saved: true, percent: resume.completeness(r).percent };
}

const EXECUTOR_TOOLS = [
  openPage('executor'),
  {
    name: 'get_my_resume',
    description: 'Показать, что уже есть в резюме пользователя и каких блоков не хватает.',
    parameters: obj({}),
    run: (ctx) => resumeSummary(ctx),
  },
  {
    name: 'set_desired_position',
    description: 'Указать желаемую должность в резюме.',
    parameters: obj({ position: S('должность, например «Стажёр-аналитик»') }, ['position']),
    confirm: (ctx, a) => ({ title: 'Указать желаемую должность', details: str(a.position, 100) }),
    run: (ctx, a) => saveAndSummary(ctx, 'personal', { ...myResume(ctx).personal, position: str(a.position, 100) }),
  },
  {
    name: 'set_about',
    description: 'Записать раздел «О себе» (3–5 предложений от первого лица, только по фактам от пользователя).',
    parameters: obj({ text: S('текст «О себе», до 1200 знаков') }, ['text']),
    confirm: (ctx, a) => ({ title: 'Записать «О себе»', details: str(a.text, 1200) }),
    run: (ctx, a) => saveAndSummary(ctx, 'about', String(a.text || '')),
  },
  {
    name: 'add_skills',
    description: 'Добавить навыки в резюме (не больше 10 в каждой группе).',
    parameters: obj({ hard: { type: 'array', items: { type: 'string' }, description: 'инструменты и методы' }, soft: { type: 'array', items: { type: 'string' }, description: 'личные качества' } }),
    confirm: (ctx, a) => ({ title: 'Добавить навыки', details: [...(a.hard || []), ...(a.soft || [])].map((x) => str(x, 50)).join(', ') }),
    run: (ctx, a) => {
      const r = myResume(ctx);
      return saveAndSummary(ctx, 'skills', { hard: [...r.skills.hard, ...(a.hard || [])], soft: [...r.skills.soft, ...(a.soft || [])] });
    },
  },
  {
    name: 'add_experience',
    description: 'Добавить место работы, практику или стажировку в резюме.',
    parameters: obj({ role: S('должность'), company: S('компания'), from: S('начало YYYY-MM'), to: S('окончание YYYY-MM или пусто, если работает сейчас'), description: S('что делал и какой результат') }, ['role', 'company']),
    confirm: (ctx, a) => ({ title: 'Добавить опыт', details: `${str(a.role)}, ${str(a.company)}${a.from ? ` · с ${a.from}` : ''}${a.to ? ` по ${a.to}` : ''}` }),
    run: (ctx, a) => saveAndSummary(ctx, 'experience', [...myResume(ctx).experience, { role: a.role, company: a.company, from: a.from, to: a.to, text: a.description }]),
  },
  {
    name: 'add_education',
    description: 'Добавить учёбу в резюме.',
    parameters: obj({ institution: S('учебное заведение'), faculty: S('факультет или специальность'), degree: S('уровень', { enum: resume.DEGREE }), year_end: N('год окончания') }, ['institution']),
    confirm: (ctx, a) => ({ title: 'Добавить образование', details: [a.institution, a.faculty, a.year_end].filter(Boolean).join(', ') }),
    run: (ctx, a) => saveAndSummary(ctx, 'education', [...myResume(ctx).education, { institution: a.institution, faculty: a.faculty, degree: a.degree, yearEnd: a.year_end }]),
  },
  {
    name: 'add_achievement',
    description: 'Добавить достижение: диплом, сертификат, награду, олимпиаду, стажировку.',
    parameters: obj({ title: S('название'), type: S('тип', { enum: resume.ACH_TYPES }), issuer: S('кем выдано'), year: N('год') }, ['title']),
    confirm: (ctx, a) => ({ title: 'Добавить достижение', details: [a.title, a.issuer, a.year].filter(Boolean).join(', ') }),
    run: (ctx, a) => saveAndSummary(ctx, 'achievements', [...myResume(ctx).achievements, { title: a.title, type: a.type, issuer: a.issuer, year: a.year }]),
  },
  {
    name: 'set_work_format',
    description: 'Указать желаемый формат работы и ожидания по оплате.',
    parameters: obj({ workplace: S('где работать', { enum: resume.WORKPLACE }), employment: S('занятость', { enum: resume.EMPLOYMENT }), salary_from: N('ожидания по оплате, ₽ в месяц') }),
    confirm: (ctx, a) => ({ title: 'Указать формат работы', details: [a.workplace, a.employment, a.salary_from ? `от ${a.salary_from} ₽` : ''].filter(Boolean).join(', ') }),
    run: (ctx, a) => {
      const f = myResume(ctx).format;
      return saveAndSummary(ctx, 'format', { workplace: a.workplace || f.workplace, employment: a.employment || f.employment, salaryFrom: a.salary_from ?? f.salaryFrom });
    },
  },
  {
    name: 'set_resume_visibility',
    description: 'Настроить, кто видит резюме: всем бизнесам или только в подборках; показывать ли контакты сразу.',
    parameters: obj({ public: B('показывать резюме всем бизнесам'), show_contacts: B('показывать контакты сразу (только вместе с public)') }, ['public']),
    confirm: (ctx, a) => ({ title: 'Изменить видимость резюме', details: bool(a.public) ? `Резюме видно всем бизнесам${bool(a.show_contacts) ? ', контакты — сразу' : ', контакты — после приглашения'}` : 'Резюме видно только в подборках, без контактов' }),
    run: (ctx, a) => {
      resume.setVisibility(myResume(ctx), { public: bool(a.public), showContacts: bool(a.show_contacts) });
      ctx.out.refresh = true;
      return { saved: true };
    },
  },
  {
    name: 'import_uploaded_documents',
    description: 'Разобрать уже загруженные пользователем документы (PDF, Word) и дополнить резюме. Файлы загружаются в разделе «Моё резюме → Документы».',
    parameters: obj({}),
    confirm: (ctx) => {
      const files = (myResume(ctx).files || []).filter((f) => f.status === 'text');
      if (!files.length) throw fail('Нет загруженных документов с текстом — пусть пользователь загрузит их в «Моё резюме → Документы»');
      return { title: 'Дополнить резюме из документов', details: files.map((f) => f.name).join(', ') };
    },
    run: async (ctx) => {
      const r = myResume(ctx);
      const texts = [];
      for (const f of (r.files || []).filter((x) => x.status === 'text')) {
        const t = ctx.readFileText(f);
        if (t) texts.push({ title: f.name, text: t, fileId: f.id });
      }
      if (!texts.length) throw fail('Не удалось прочитать документы');
      const res = await resumeImport.importTexts(r, texts, ctx.newId);
      ctx.out.refresh = true;
      return { added: res.added };
    },
  },
  {
    name: 'find_openings',
    description: 'Найти подходящие пользователю стажировки и вакансии с процентом совпадения.',
    parameters: obj({ kind: S('что искать', { enum: ['internship', 'vacancy', 'any'] }), paid_only: B('только оплачиваемые') }),
    run: (ctx, a) => {
      const r = myResume(ctx);
      let list = talent.matchOpenings(ctx.db, r, ctx.user);
      if (a.kind && a.kind !== 'any') list = list.filter((o) => o.type === a.kind);
      if (bool(a.paid_only)) list = list.filter((o) => o.paid);
      return {
        openings: list.slice(0, 8).map((o) => ({ id: o.id, title: o.title, company: o.company, type: o.type === 'internship' ? 'стажировка' : 'вакансия', pay: PAY(o), match: `${o.score}%`, why: o.reasons.slice(0, 2), applied: Boolean(o.applied) })),
        total: list.length,
      };
    },
  },
  {
    name: 'apply_to_opening',
    description: 'Откликнуться на стажировку или вакансию. id бери из find_openings.',
    parameters: obj({ opening_id: S('id вакансии из find_openings'), message: S('короткое сопроводительное сообщение') }, ['opening_id']),
    confirm: (ctx, a) => {
      const o = ctx.db.openings.find((x) => x.id === a.opening_id && x.status === 'published');
      if (!o) throw fail('Вакансия не найдена — сначала вызови find_openings');
      const mine = myResume(ctx);
      if (!mine.personal?.position || resume.completeness(mine).count < 3) throw fail('Резюме не готово к откликам: нужны желаемая должность и хотя бы три заполненных блока. Предложи пользователю дозаполнить резюме.');
      return { title: 'Откликнуться', details: `«${o.title}» — ${o.company}. Бизнес увидит ваше резюме с контактами.${a.message ? `\nСообщение: ${str(a.message, 300)}` : ''}` };
    },
    run: (ctx, a) => {
      const r = myResume(ctx);
      if (!r.personal?.position || resume.completeness(r).count < 3) throw fail('Сначала нужно заполнить резюме: должность и хотя бы три блока');
      hiring.apply(ctx.db, ctx.user, r, { openingId: a.opening_id, message: a.message }, ctx.newId);
      ctx.out.refresh = true;
      return { applied: true };
    },
  },
  {
    name: 'get_invitations',
    description: 'Показать приглашения от бизнеса и отклики пользователя.',
    parameters: obj({}),
    run: (ctx) => {
      const r = myResume(ctx);
      return {
        items: ctx.db.invitations
          .filter((i) => i.resumeId === r.id)
          .reverse()
          .map((i) => ({ id: i.id, kind: i.from === 'business' ? 'приглашение' : 'мой отклик', company: i.company, opening: i.openingTitle, status: i.status, message: i.message || null })),
      };
    },
  },
  {
    name: 'answer_invitation',
    description: 'Принять или отклонить приглашение бизнеса. После принятия стороны видят контакты друг друга.',
    parameters: obj({ invitation_id: S('id приглашения из get_invitations'), accept: B('true — принять, false — отклонить') }, ['invitation_id', 'accept']),
    confirm: (ctx, a) => {
      const i = ctx.db.invitations.find((x) => x.id === a.invitation_id && x.from === 'business');
      if (!i) throw fail('Приглашение не найдено — сначала вызови get_invitations');
      return { title: bool(a.accept) ? 'Принять приглашение' : 'Отклонить приглашение', details: `${i.company}${i.openingTitle ? ` — «${i.openingTitle}»` : ''}${bool(a.accept) ? '. Вы и бизнес увидите контакты друг друга.' : ''}` };
    },
    run: (ctx, a) => {
      hiring.respond(ctx.db, ctx.user, myResume(ctx), a.invitation_id, bool(a.accept) ? 'accept' : 'decline');
      ctx.out.refresh = true;
      return { done: true };
    },
  },
];

// ---------- бизнес ----------
const profileOf = (ctx) => ctx.db.businessProfiles.find((p) => p.userId === ctx.user.id) || null;
const candidateBrief = (c) => ({ resume_id: c.resumeId, name: c.name, position: c.position, age: c.age, region: c.region, match: c.score !== undefined ? `${c.score}%` : undefined, why: c.why || (c.reasons || []).slice(0, 2), gaps: (c.gaps || []).slice(0, 2), skills: c.skills.slice(0, 6), invited: Boolean(c.invitation) });

const BUSINESS_TOOLS = [
  openPage('business'),
  {
    name: 'get_business_profile',
    description: 'Показать анкету бизнеса (отрасль, уровень цифровизации, задачи, условия для стажёров).',
    parameters: obj({}),
    run: (ctx) => {
      const p = profileOf(ctx);
      return p ? { company: p.company, industry: p.industry, level: `${p.level} из 5 — ${hiring.LEVELS[p.level]}`, needs: p.needs, flags: p.flags, summary: p.summary } : { profile: null, hint: 'Анкеты нет — можно заполнить через fill_business_profile' };
    },
  },
  {
    name: 'fill_business_profile',
    description: 'Заполнить или обновить анкету бизнеса по ответам владельца. Спроси недостающее коротко.',
    parameters: obj({
      industry: S('отрасль'),
      size: S('сотрудников', { enum: hiring.SIZES }),
      systems: S('какие системы используют, через запятую'),
      about: S('чем занимаются и где не хватает рук'),
      can_host_interns: B('готовы взять стажёра'),
      mentor: B('есть наставник'),
      pay_band: S('сколько готовы платить стажёру: none — не платим, low — до 20 тыс., mid — 20–40 тыс., high — от 40 тыс.', { enum: hiring.PAY_BANDS }),
      workplace: S('формат работы', { enum: ['office', 'remote', 'hybrid', 'any'] }),
    }, ['about']),
    confirm: (ctx, a) => ({ title: 'Обновить анкету бизнеса', details: [a.industry, a.size ? `${a.size} сотрудников` : '', a.systems, a.about].filter(Boolean).map((x) => str(x, 200)).join(' · ') }),
    run: async (ctx, a) => {
      const p = await hiring.buildProfile(ctx.db, ctx.user, {
        industry: a.industry,
        size: a.size,
        systems: str(a.systems, 300),
        about: str(a.about, 800),
        canHostInterns: bool(a.can_host_interns),
        mentor: bool(a.mentor),
        payBand: a.pay_band,
        workplace: a.workplace,
      });
      ctx.out.refresh = true;
      return { level: p.level, needs: p.needs, summary: p.summary };
    },
  },
  {
    name: 'draft_opening',
    description: 'Составить черновик стажировки или вакансии по словам владельца «кто нужен» и сразу подобрать подходящих кандидатов. Черновик не публикуется.',
    parameters: obj({ request: S('кто нужен и для каких задач, своими словами') }, ['request']),
    run: async (ctx, a) => {
      if (str(a.request).length < 10) throw fail('Нужно описание задачи хотя бы в пару предложений');
      const p = profileOf(ctx);
      const { opening } = await hiring.draftOpening(p, a.request);
      const draft = { ...opening, company: p?.company || ctx.user.company || ctx.user.name, region: p?.region || ctx.user.region || '' };
      ctx.state.draft = draft;
      const m = await talent.matchResumes(ctx.db, draft, ctx.user.id, { limit: 5, withAi: false });
      return { draft: { title: draft.title, type: draft.type === 'internship' ? 'стажировка' : 'вакансия', pay: PAY(draft), tasks: draft.tasks, skills: draft.skills, workplace: draft.workplace }, candidates: m.candidates.map(candidateBrief) };
    },
  },
  {
    name: 'publish_draft_opening',
    description: 'Опубликовать последний черновик из draft_opening, при желании поменяв название или оплату. После публикации специалисты увидят вакансию в ленте.',
    parameters: obj({ title: S('новое название, если нужно'), pay_from: N('оплата от, ₽'), pay_to: N('оплата до, ₽') }),
    confirm: (ctx, a) => {
      const d = ctx.state.draft;
      if (!d) throw fail('Черновика нет — сначала вызови draft_opening');
      return { title: 'Опубликовать', details: `«${str(a.title) || d.title}» — ${d.type === 'internship' ? 'стажировка' : 'вакансия'}, ${PAY({ ...d, pay: a.pay_from || a.pay_to ? { from: a.pay_from, to: a.pay_to } : d.pay })}` };
    },
    run: (ctx, a) => {
      const d = { ...ctx.state.draft };
      if (str(a.title)) d.title = str(a.title, 120);
      if (a.pay_from || a.pay_to) d.pay = { from: a.pay_from || null, to: a.pay_to || null };
      const o = hiring.createOpening(ctx.db, ctx.user, profileOf(ctx), { ...d, source: 'gigachat' }, ctx.newId, { publish: true });
      ctx.state.draft = null;
      ctx.out.refresh = true;
      return { published: true, opening_id: o.id, title: o.title };
    },
  },
  {
    name: 'list_my_openings',
    description: 'Список вакансий и стажировок бизнеса со статусами.',
    parameters: obj({}),
    run: (ctx) => ({ openings: ctx.db.openings.filter((o) => o.ownerId === ctx.user.id).map((o) => ({ id: o.id, title: o.title, type: o.type === 'internship' ? 'стажировка' : 'вакансия', status: o.status, pay: PAY(o) })) }),
  },
  {
    name: 'find_candidates',
    description: 'Подобрать кандидатов под опубликованную вакансию (по opening_id) или под описание задачи (request).',
    parameters: obj({ opening_id: S('id вакансии из list_my_openings'), request: S('описание задачи, если вакансии нет') }),
    run: async (ctx, a) => {
      let o = a.opening_id ? ctx.db.openings.find((x) => x.id === a.opening_id && x.ownerId === ctx.user.id) : null;
      if (!o && a.request) {
        const p = profileOf(ctx);
        o = { ...(await hiring.draftOpening(p, a.request)).opening, region: p?.region || ctx.user.region || '' };
      }
      if (!o) throw fail('Нужен opening_id из list_my_openings или описание задачи');
      const m = await talent.matchResumes(ctx.db, o, ctx.user.id, { limit: 8, withAi: false });
      return { for: o.title, candidates: m.candidates.map(candidateBrief) };
    },
  },
  {
    name: 'invite_candidate',
    description: 'Пригласить кандидата на собеседование. resume_id бери из find_candidates или draft_opening.',
    parameters: obj({ resume_id: S('id резюме'), opening_id: S('id вакансии, если приглашение под неё'), message: S('текст приглашения') }, ['resume_id']),
    confirm: (ctx, a) => {
      const r = ctx.db.resumes.find((x) => x.id === a.resume_id);
      if (!r) throw fail('Кандидат не найден — сначала вызови find_candidates');
      const o = a.opening_id ? ctx.db.openings.find((x) => x.id === a.opening_id && x.ownerId === ctx.user.id) : null;
      return { title: 'Пригласить кандидата', details: `${r.personal.firstName}${r.personal.lastName ? ` ${r.personal.lastName[0]}.` : ''} — ${r.personal.position}${o ? ` · на «${o.title}»` : ''}${a.message ? `\nСообщение: ${str(a.message, 300)}` : ''}` };
    },
    run: (ctx, a) => {
      const p = profileOf(ctx);
      const inv = hiring.invite(ctx.db, { ...ctx.user, company: p?.company || ctx.user.company }, { resumeId: a.resume_id, openingId: a.opening_id || null, message: a.message }, ctx.newId);
      ctx.out.refresh = true;
      return { invited: true, status: inv.status };
    },
  },
  {
    name: 'close_opening',
    description: 'Закрыть вакансию или стажировку — она исчезнет из ленты специалистов.',
    parameters: obj({ opening_id: S('id вакансии из list_my_openings') }, ['opening_id']),
    confirm: (ctx, a) => {
      const o = ctx.db.openings.find((x) => x.id === a.opening_id && x.ownerId === ctx.user.id);
      if (!o) throw fail('Вакансия не найдена');
      return { title: 'Закрыть вакансию', details: `«${o.title}»` };
    },
    run: (ctx, a) => {
      const o = ctx.db.openings.find((x) => x.id === a.opening_id && x.ownerId === ctx.user.id);
      o.status = 'closed';
      ctx.out.refresh = true;
      return { closed: true };
    },
  },
  {
    name: 'get_responses',
    description: 'Отклики специалистов и ответы на приглашения бизнеса.',
    parameters: obj({}),
    run: (ctx) => ({
      items: ctx.db.invitations
        .filter((i) => i.businessId === ctx.user.id)
        .reverse()
        .slice(0, 15)
        .map((i) => {
          const r = ctx.db.resumes.find((x) => x.id === i.resumeId);
          return { kind: i.from === 'specialist' ? 'отклик' : 'моё приглашение', status: i.status, opening: i.openingTitle, candidate: r ? `${r.personal.firstName} — ${r.personal.position}` : null, contacts_open: i.from === 'specialist' || i.status === 'accepted' };
        }),
    }),
  },
  {
    name: 'list_my_pilots',
    description: 'Пилоты бизнеса: статус, сумма, исполнитель.',
    parameters: obj({}),
    run: (ctx) => ({ pilots: ctx.db.pilots.filter((p) => p.ownerId === ctx.user.id).map((p) => ({ id: p.id, title: p.title, status: p.status, amount: p.amount, executor: ctx.db.executors.find((e) => e.id === p.executorId)?.name || null })) }),
  },
  {
    name: 'list_my_projects',
    description: 'Проекты бизнеса: название, статус, бюджет, задачи. Новый проект составляется в разделе «Диагностика» (open_page diagnostic).',
    parameters: obj({}),
    run: (ctx) => ({ projects: (ctx.db.projects || []).filter((p) => p.ownerId === ctx.user.id).map((p) => ({ id: p.id, title: p.title, status: p.status, budget: p.budget, tasks: p.tasks.slice(0, 4) })) }),
  },
];

const toolsFor = (role) => (role === 'executor' ? EXECUTOR_TOOLS : role === 'business' ? BUSINESS_TOOLS : []);
const schema = (t) => ({ name: t.name, description: t.description, parameters: t.parameters });

function systemPrompt(user) {
  const today = youth.todayMsk();
  const role =
    user.role === 'executor'
      ? `Пользователь — исполнитель${youth.isYoung(user) ? ', молодой специалист до 25 лет (ему в первую очередь подходят оплачиваемые стажировки)' : ''}. Ты помогаешь собрать резюме, найти стажировки и вакансии, откликнуться и ответить на приглашения.`
      : `Пользователь — владелец бизнеса${user.company ? ` («${user.company}»)` : ''}. Ты помогаешь заполнить анкету бизнеса, составить вакансию или стажировку, подобрать и пригласить специалистов, разобраться с пилотами и диагностикой.`;
  return (
    `Ты — помощник платформы «К делу» (кделу.рф). Сегодня ${today}. ${role}\n` +
    'Правила: обращайся на «вы», отвечай по-русски, коротко и по делу. Чтобы что-то сделать на сайте, вызывай функции — не описывай, как нажимать кнопки. ' +
    'id никогда не придумывай: сначала получи их функциями поиска или списка. Для действий, которые меняют данные, просто вызывай функцию — сайт сам покажет пользователю кнопку подтверждения. ' +
    'Если пользователь отменил действие — не повторяй его без новой просьбы. Не выдумывай факты о человеке или бизнесе: спроси, если не хватает данных. ' +
    'Если задачу удобнее сделать на странице сайта (диагностика бизнеса, сверка накладной, оплата и приёмка пилота, загрузка файлов) — открой нужный раздел через open_page и скажи, что там сделать. ' +
    'Не обсуждай внутренний рейтинг резюме. Контактов людей у тебя нет — их открывает сайт после согласия сторон.'
  );
}

// ---------- состояние чата ----------
function stateOf(db, user) {
  if (!Array.isArray(db.assistantChats)) db.assistantChats = [];
  let s = db.assistantChats.find((c) => c.userId === user.id);
  if (!s) {
    s = { userId: user.id, messages: [], log: [], pending: null, draft: null, updatedAt: new Date().toISOString() };
    db.assistantChats.push(s);
  }
  return s;
}

function trim(s) {
  // обрезаем историю по границе сообщения пользователя, чтобы не разорвать пары «вызов — результат»
  if (s.messages.length > KEEP_MESSAGES) {
    let cut = s.messages.length - KEEP_MESSAGES;
    while (cut < s.messages.length && s.messages[cut].role !== 'user') cut++;
    s.messages = s.messages.slice(cut);
  }
  if (s.log.length > 60) s.log = s.log.slice(-60);
}

let chatImpl = (...a) => gigachat.chatWithFunctions(...a);
let fakeChat = false; // для тестов: подставная модель работает и без ключа GigaChat
function _setChatImpl(fn) {
  fakeChat = Boolean(fn);
  chatImpl = fn || ((...a) => gigachat.chatWithFunctions(...a));
}

const SUGGEST = {
  executor: ['Что ещё добавить в резюме?', 'Найди оплачиваемые стажировки', 'Есть ли у меня приглашения?'],
  business: ['Нужен студент на соцсети и отзывы', 'Покажи отклики', 'Заполни анкету бизнеса'],
};

function publicState(s, role) {
  return { log: s.log, pending: s.pending ? { id: s.pending.id, title: s.pending.title, details: s.pending.details } : null, suggestions: SUGGEST[role] || [], enabled: gigachat.isEnabled() };
}

function addLog(s, role, text) {
  s.log.push({ role, text: String(text).slice(0, 4000), at: new Date().toISOString() });
}

// Ход модели: вызываем функции, пока модель не ответит текстом или не попросит подтверждения.
async function runLoop(ctx) {
  const { s, user } = ctx;
  const tools = toolsFor(user.role);
  for (let step = 0; step < MAX_STEPS; step++) {
    const { message } = await chatImpl([{ role: 'system', content: systemPrompt(user) }, ...s.messages], tools.map(schema));
    const call = message.function_call;
    if (!call) {
      const text = String(message.content || '').trim() || 'Готово.';
      s.messages.push({ role: 'assistant', content: text });
      addLog(s, 'assistant', text);
      return;
    }
    s.messages.push({ role: 'assistant', content: message.content || '', function_call: call, ...(message.functions_state_id ? { functions_state_id: message.functions_state_id } : {}) });
    const tool = tools.find((t) => t.name === call.name);
    let args = call.arguments || {};
    if (typeof args === 'string') {
      try {
        args = JSON.parse(args);
      } catch {
        args = {};
      }
    }
    if (!tool) {
      pushResult(s, call.name, { error: 'Такой функции нет' });
      continue;
    }
    if (tool.confirm) {
      try {
        const c = tool.confirm(ctx, args);
        s.pending = { id: ctx.newId('act'), name: tool.name, args, title: c.title, details: c.details || '' };
        return; // ждём решения пользователя
      } catch (e) {
        pushResult(s, tool.name, { error: e.message });
        continue;
      }
    }
    pushResult(s, tool.name, await safeRun(tool, ctx, args));
  }
  const text = 'Не получилось довести дело до конца за несколько шагов. Уточните, что сделать, — или откройте нужный раздел.';
  s.messages.push({ role: 'assistant', content: text });
  addLog(s, 'assistant', text);
}

function pushResult(s, name, result) {
  s.messages.push({ role: 'function', name, content: JSON.stringify(result) });
}

async function safeRun(tool, ctx, args) {
  try {
    return (await tool.run(ctx, args)) ?? { ok: true };
  } catch (e) {
    return { error: e.message };
  }
}

function offlineReply(s, user) {
  const text =
    user.role === 'executor'
      ? 'Сейчас GigaChat недоступен, поэтому выполнять действия за вас я не могу. Всё можно сделать в разделах: «Моё резюме», «Вакансии и стажировки», «Приглашения».'
      : 'Сейчас GigaChat недоступен, поэтому выполнять действия за вас я не могу. Всё можно сделать в разделах: «Подбор специалистов», «ИИ-диагностика», «Пилоты».';
  addLog(s, 'assistant', text);
}

async function handleMessage(ctx, text) {
  const { s, user } = ctx;
  const t = String(text || '').trim().slice(0, 2000);
  if (!t) throw fail('Пустое сообщение');
  if (s.pending) {
    // пользователь написал вместо подтверждения — считаем, что действие отменено
    pushResult(s, s.pending.name, { cancelled: true, note: 'пользователь не подтвердил и написал новое сообщение' });
    addLog(s, 'action', `Отменено: ${s.pending.title}`);
    s.pending = null;
  }
  addLog(s, 'user', t);
  if (!gigachat.isEnabled() && !fakeChat) {
    offlineReply(s, user);
    return;
  }
  s.messages.push({ role: 'user', content: t });
  try {
    await runLoop(ctx);
  } catch (e) {
    console.warn('[assistant]', e.message);
    addLog(s, 'assistant', 'GigaChat сейчас не отвечает. Попробуйте ещё раз через минуту.');
    s.messages.push({ role: 'assistant', content: 'Ошибка связи с GigaChat.' });
  }
  trim(s);
}

async function handleConfirm(ctx, id, ok) {
  const { s, user } = ctx;
  if (!s.pending || s.pending.id !== id) throw Object.assign(new Error('Это действие уже неактуально'), { status: 409 });
  const p = s.pending;
  s.pending = null;
  const tool = toolsFor(user.role).find((t) => t.name === p.name);
  if (!ok) {
    pushResult(s, p.name, { cancelled: true, note: 'пользователь отменил' });
    addLog(s, 'action', `Отменено: ${p.title}`);
  } else {
    const result = await safeRun(tool, ctx, p.args);
    pushResult(s, p.name, result);
    addLog(s, 'action', result.error ? `Не получилось: ${p.title} — ${result.error}` : `Выполнено: ${p.title}`);
  }
  try {
    await runLoop(ctx);
  } catch (e) {
    console.warn('[assistant]', e.message);
    addLog(s, 'assistant', ok ? 'Готово. (GigaChat не ответил на итог — но действие выполнено.)' : 'Хорошо, не делаю.');
  }
  trim(s);
}

module.exports = { toolsFor, systemPrompt, stateOf, publicState, handleMessage, handleConfirm, _setChatImpl, EXECUTOR_TOOLS, BUSINESS_TOOLS };
