'use strict';
// Помощник «К делу»: чат с GigaChat, который выполняет действия на сайте через вызов функций.
// Действует только от имени вошедшего пользователя и в пределах его роли. Всё, что меняет данные,
// сначала показывается пользователю карточкой «Подтвердить / Отмена» и выполняется после согласия.
// Контакты людей в GigaChat не передаём; рейтинг резюме не раскрываем.
const llm = require('./ai');
const youth = require('./youth');
const resume = require('./resume');
const resumeImport = require('./resume-import');
const hiring = require('./hiring');
const talent = require('./talent');
const plans = require('./plans');
const prices = require('./prices');
const solve = require('./solve');
const why = require('./why');
const roles = require('./roles');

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
  business: { cabinet: '#/cabinet', projects: '#/projects', business: '#/business', executors: '#/executors', hire: '#/hire', home: '#/home' },
};

const PAY = (o) => (!o.paid ? 'без оплаты' : o.pay?.from || o.pay?.to ? `${o.pay.from || ''}–${o.pay.to || ''} ₽`.replace(/^–|–$/g, '') : 'оплачивается');

function openPage(role) {
  return {
    name: 'open_page',
    description: 'Открыть раздел сайта у пользователя. Используй, когда пользователь просит перейти в раздел.',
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
// подтверждённый кейс после приёмки по KPI (lib/verified-case.js): помощник предлагает его сам
EXECUTOR_TOOLS.push(require('./verified-case').TOOL);

// ---------- бизнес ----------
const profileOf = (ctx) => ctx.db.businessProfiles.find((p) => p.userId === ctx.user.id) || null;
const candidateBrief = (c) => ({ resume_id: c.resumeId, name: c.name, position: c.position, age: c.age, region: c.region, match: c.score !== undefined ? `${c.score}%` : undefined, why: c.why || (c.reasons || []).slice(0, 2), gaps: (c.gaps || []).slice(0, 2), skills: c.skills.slice(0, 6), invited: Boolean(c.invitation) });

const FIND_PRICES = {
  name: 'find_prices',
  description: 'Найти в интернете актуальные тарифы платформы или сервиса (со ссылками на источники). Цены из памяти не называй — только отсюда.',
  parameters: obj({ platform: S('платформа или сервис, например «amoCRM», «1С:Фреш», «Яндекс Бизнес»'), what: S('что именно нужно, например «ИИ-бот для мессенджеров»') }, ['platform']),
  run: async (ctx, a) => {
    const r = await prices.find(ctx.db, a.platform, a.what || '');
    return { platform: r.platform, plans: r.plans, summary: r.summary, sources: r.sources, checked: r.checkedAt };
  },
};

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
    description: 'Проекты бизнеса с календарным планом: название, вариант решения, текущий этап, прогноз. Открыть проект: open_project.',
    parameters: obj({}),
    run: (ctx) => ({
      projects: (ctx.db.projects || [])
        .filter((p) => p.ownerId === ctx.user.id && p.kind === 'solution')
        .map((p) => {
          const f = plans.forecast(p, solve.today());
          return { id: p.id, title: p.title, variant: p.variant?.title, current_stage: f.current?.title || 'все этапы выполнены', end: f.end, overdue_days: f.overdue };
        }),
    }),
  },
  {
    name: 'open_project',
    description: 'Открыть страницу проекта с планом и маршрутом решения.',
    parameters: obj({ project_id: S('id проекта из list_my_projects') }, ['project_id']),
    run: (ctx, a) => {
      const p = solve.myProject(ctx.db, ctx.user, String(a.project_id));
      ctx.out.navigate = `#/project/${p.id}`;
      return { opened: p.title };
    },
  },
  FIND_PRICES,
  {
    name: 'find_specialists',
    description: 'Внутренний подбор платформы: резюме специалистов и проверенные исполнители под роль. Вызывай, когда для решения нужен человек.',
    parameters: obj({ role: S('кто нужен, например «интегратор amoCRM»'), skills: { type: 'array', items: { type: 'string' }, description: 'ключевые навыки' } }, ['role']),
    run: async (ctx, a) => {
      const r = await solve.findSpecialists(ctx.db, ctx.user, a.role, Array.isArray(a.skills) ? a.skills : []);
      return { candidates: r.candidates.slice(0, 5).map((c) => ({ resume_id: c.resumeId, position: c.position, skills: c.skills.slice(0, 5) })), executors: r.executors, hint: r.candidates.length || r.executors.length ? 'Покажите пользователю и спросите, какой путь он выбирает' : 'Подходящих пока нет — можно опубликовать вакансию или стажировку (draft_opening)' };
    },
  },
  {
    name: 'propose_solutions',
    description:
      'Показать пользователю ровно 3 РАЗНЫХ варианта решения карточками: kind=ready — готовый сервис, который бизнес подключает сам; ' +
      'kind=hire — работу делает исполнитель или специалист, найденный через нашу платформу «К делу» (обязателен этап со specialist_role); ' +
      'kind=alternative — принципиально другой подход или другой продукт (не тот же сервис, что в ready). ' +
      'Перед этим узнай цены минимум двух разных продуктов через find_prices. Деньги, экономию и окупаемость посчитает сайт — сам не считай. ' +
      'Цены сервисов бери только из find_prices (со ссылкой source_url). Этапы — в рабочих днях; если этапу нужен человек, укажи specialist_role.',
    parameters: obj(
      {
        project_type: S('тип проекта', { enum: ['automation', 'staff', 'launch', 'process', 'other'] }),
        request: S('задача пользователя его словами'),
        summary: S('суть проекта одной строкой — станет названием проекта'),
        staff_before: N('сотрудников сейчас (если речь о штате)'),
        staff_after: N('сотрудников после внедрения'),
        avg_salary_rub: N('средняя зарплата одного сотрудника на руки до вычета НДФЛ, ₽/мес'),
        salary_known: B('true — зарплату назвал пользователь; false — это допущение'),
        freed_hours_month: N('если штат не сокращается: сколько часов работы в месяц освобождает решение (например, 2 дня в неделю ≈ 70 ч)'),
        variants: {
          type: 'array',
          description: 'ровно 3 варианта: ready, hire, alternative — по одному каждого типа',
          items: obj({
            kind: S('тип варианта', { enum: ['ready', 'hire', 'alternative'] }),
            title: S('название варианта'),
            approach: S('что делаем, 1–3 предложения'),
            ai_takes: { type: 'array', items: { type: 'string' }, description: 'какие обязанности забирает ИИ' },
            services: {
              type: 'array',
              items: obj({ name: S('конкретный продукт, например «amoCRM», «Salebot», «Яндекс Бизнес» — не общее название'), plan: S('тариф'), monthly_rub: N('₽ в месяц за всю компанию'), one_time_rub: N('разовые ₽'), source_url: S('ссылка на цену из find_prices') }, ['name']),
            },
            setup_rub: N('разовая работа специалиста или разработка, ₽'),
            staff_after: N('штат после внедрения по этому варианту (если пользователь назвал цель — ровно её)'),
            freed_hours_month: N('часов в месяц освобождает этот вариант, если штат не сокращается'),
            stages: {
              type: 'array',
              items: obj({ title: S('этап'), days: N('рабочих дней'), specialist_role: S('если нужен человек — кто'), specialist_skills: { type: 'array', items: { type: 'string' } }, parallel_test: B('этап проверки параллельно с людьми') }, ['title', 'days']),
            },
            risks: { type: 'array', items: { type: 'string' } },
          }, ['kind', 'title', 'approach', 'stages']),
        },
      },
      ['summary', 'variants'],
    ),
    run: async (ctx, a) => {
      const sol = await solve.fillPrices(ctx.db, solve.proposal(a));
      const problems = solve.diversityProblems(sol);
      if (problems.length && !ctx.diversityRetried) {
        // одинаковые варианты не показываем — один раз просим переделать
        ctx.diversityRetried = true;
        console.log(`[assistant] варианты на переделку: ${problems.join('; ')}`);
        return { shown: false, error: `Варианты не показаны пользователю: ${problems.join('; ')}.`, fix: 'Вызови propose_solutions заново: 3 разных варианта kind=ready, hire, alternative; при необходимости сначала find_prices для другого продукта. Текстом не отвечай.' };
      }
      await solve.attachPlatform(ctx.db, ctx.user, sol);
      ctx.state.solutions = sol;
      const cards = solve.variantCards(sol);
      ctx.state.log.push({ role: 'variants', items: cards, at: new Date().toISOString() });
      return {
        shown: true,
        variants: cards.map((c) => ({
          n: c.n,
          kind: c.kind,
          title: c.title,
          platform_search: c.platform ? `на платформе найдено резюме: ${c.platform.candidates}, исполнителей: ${c.platform.executors}` : undefined,
          savings_month_rub: c.e.savingsMonthly,
          one_time_total_rub: c.e.oneTime,
          one_time_parts: { setup_rub: c.e.setup, services_one_time_rub: c.e.servicesOneTime, severance_rub: c.e.severance },
          services_month_rub: c.e.servicesMonthly,
          payback_months: c.e.paybackMonths,
          weeks: c.weeks,
          assumptions: c.e.assumptions,
        })),
        next: 'Карточки с цифрами пользователь уже видит. В ответе называй только суммы из этого результата (не пересчитывай и не придумывай свои); разовые вложения включают выплаты при сокращении. Коротко сравните варианты и спросите, какой выбрать; затем create_project.',
      };
    },
  },
  {
    name: 'create_project',
    description: 'Создать проект по выбранному варианту: сайт составит календарный план и маршрут, обратится к подбору для этапов со специалистом и перенесёт этот разговор в проект.',
    parameters: obj({ variant: N('номер варианта из propose_solutions: 1, 2 или 3') }, ['variant']),
    confirm: (ctx, a) => {
      const v = ctx.state.solutions?.variants?.[Number(a.variant) - 1];
      if (!v) throw fail('Сначала покажите варианты (propose_solutions)');
      const e = v.economics;
      return { title: `Создать проект: ${v.title}`, details: [`Календарный план из ${v.stages.length} этапов${e.cut ? ' + шаги по сокращению по ТК РФ' : ''}`, e.savingsMonthly !== null ? `Ожидаемая экономия ${plans.rub(e.savingsMonthly)} в месяц` : '', 'Этот разговор перенесётся в проект'].filter(Boolean).join('\n') };
    },
    run: async (ctx, a) => {
      const p = await solve.createProject(ctx.db, ctx.user, ctx.state.solutions, Number(a.variant) - 1, ctx.newId);
      // переписка переходит в проект, общий чат начинается заново
      const moved = ctx.state.messages.concat([{ role: 'function', name: 'create_project', content: JSON.stringify({ created: true, project_id: p.id }) }]);
      p.chat = { messages: moved.slice(-KEEP_MESSAGES), log: ctx.state.log.concat([{ role: 'action', text: `Выполнено: проект «${p.title}» создан`, at: new Date().toISOString() }]), pending: null };
      Object.assign(ctx.state, { messages: [], log: [{ role: 'project', projectId: p.id, text: `Проект «${p.title}» создан — план и маршрут решения на странице проекта, переписка перенесена туда.`, at: new Date().toISOString() }], pending: null, solutions: null });
      ctx.out.navigate = `#/project/${p.id}`;
      ctx.out.stop = true;
      return { created: true, project_id: p.id };
    },
  },
];

// ---------- чат внутри проекта ----------
const stageArg = S('id этапа из get_plan');
const PROJECT_TOOLS = [
  {
    name: 'get_plan',
    description: 'План проекта: этапы с датами и статусами, решения пользователя, экономика, прогноз, факты контрольных точек.',
    parameters: obj({}),
    run: (ctx) => solve.planForModel(ctx.project),
  },
  {
    name: 'set_stage_status',
    description: 'Отметить этап: начат (doing) или выполнен (done). Контрольные точки закрываются через record_checkpoint.',
    parameters: obj({ stage_id: stageArg, status: S('doing или done', { enum: ['doing', 'done'] }) }, ['stage_id', 'status']),
    confirm: (ctx, a) => {
      const st = ctx.project.plan.find((x) => x.id === a.stage_id);
      if (!st) throw fail('Этап не найден — возьмите id из get_plan');
      return { title: `${a.status === 'done' ? 'Отметить выполненным' : 'Начать'}: ${st.title}`, details: 'Следующие этапы выстроятся от сегодняшней даты' };
    },
    run: (ctx, a) => {
      const st = plans.setStatus(ctx.project, a.stage_id, a.status, solve.today());
      ctx.out.refresh = true;
      return { stage: st.title, status: st.status, forecast: plans.forecast(ctx.project, solve.today()) };
    },
  },
  {
    name: 'shift_stage',
    description: 'Сдвинуть этап на N дней (следующие сдвинутся тоже).',
    parameters: obj({ stage_id: stageArg, days: N('на сколько дней: плюс — позже, минус — раньше') }, ['stage_id', 'days']),
    confirm: (ctx, a) => {
      const st = ctx.project.plan.find((x) => x.id === a.stage_id);
      if (!st) throw fail('Этап не найден — возьмите id из get_plan');
      return { title: `Сдвинуть «${st.title}» на ${a.days} дн.`, details: 'Следующие этапы сдвинутся тоже' };
    },
    run: (ctx, a) => {
      plans.shift(ctx.project, a.stage_id, a.days);
      ctx.out.refresh = true;
      return { forecast: plans.forecast(ctx.project, solve.today()) };
    },
  },
  {
    name: 'record_checkpoint',
    description: 'Записать факт на контрольной точке. Показатели (ключи) возьми из get_plan → metrics. Сайт сравнит с планом, пересчитает прогноз и напишет вывод.',
    parameters: obj({ stage_id: S('id контрольной точки'), facts: { type: 'object', description: 'факт по показателям: ключ показателя из metrics → число, например {"aiShare": 40, "errors": 3}', additionalProperties: { type: 'number' } } }, ['stage_id', 'facts']),
    confirm: (ctx, a) => {
      const st = ctx.project.plan.find((x) => x.id === a.stage_id && x.kind === 'checkpoint');
      if (!st) throw fail('Контрольная точка не найдена — возьмите id из get_plan');
      const f = a.facts && typeof a.facts === 'object' ? a.facts : { aiShare: a.ai_share, errors: a.errors, cost: a.cost };
      const rows = (ctx.project.metrics || []).filter((m) => f[m.key] != null).map((m) => `${m.name}: ${f[m.key]} ${m.unit}`);
      if (!rows.length) throw fail('Нет ни одного показателя — ключи возьмите из get_plan → metrics');
      return { title: `Записать факт: ${st.title}`, details: rows.join('\n') };
    },
    run: async (ctx, a) => {
      const facts = a.facts && typeof a.facts === 'object' ? a.facts : { aiShare: a.ai_share, errors: a.errors, cost: a.cost };
      const rec = await solve.recordCheckpoint(ctx.project, a.stage_id, Object.fromEntries((ctx.project.metrics || []).map((m) => [m.key, facts[m.key]])));
      ctx.out.refresh = true;
      return { passed: rec.passed, rows: rec.rows, analysis: rec.analysis, forecast: plans.forecast(ctx.project, solve.today()) };
    },
  },
  {
    name: 'choose_option',
    description: 'Записать решение пользователя: кто делает этап (hire — специалист через подбор, executor — исполнитель из каталога, self — сам). Выбор можно поменять позже — план перестроится.',
    parameters: obj({ decision_id: S('id решения из get_plan'), option: S('hire, executor или self', { enum: ['hire', 'executor', 'self'] }), note: S('почему так решили, коротко') }, ['decision_id', 'option']),
    confirm: (ctx, a) => {
      const d = (ctx.project.decisions || []).find((x) => x.id === a.decision_id);
      const o = d?.options.find((x) => x.id === a.option);
      if (!o) throw fail('Решение или вариант не найдены — возьмите id из get_plan');
      return { title: `Решение: ${o.label}`, details: `${d.question}\n${o.effect}` };
    },
    run: (ctx, a) => {
      const d = (ctx.project.decisions || []).find((x) => x.id === a.decision_id);
      plans.applyDecision(ctx.project, d, a.option, a.note);
      ctx.out.refresh = true;
      return { chosen: a.option, forecast: plans.forecast(ctx.project, solve.today()) };
    },
  },
  FIND_PRICES,
];
for (const name of ['find_specialists', 'draft_opening', 'publish_draft_opening', 'find_candidates', 'invite_candidate']) {
  const t = BUSINESS_TOOLS.find((x) => x.name === name);
  if (t) PROJECT_TOOLS.push(t);
}

const toolsFor = (role) => (role === 'executor' ? EXECUTOR_TOOLS : role === 'business' ? BUSINESS_TOOLS : []);
const toolsOf = (ctx) => ctx.tools || toolsFor(ctx.user.role);
const promptOf = (ctx) => ctx.prompt || systemPrompt(ctx.user);
const schema = (t) => ({ name: t.name, description: t.description, parameters: t.parameters });

function systemPrompt(user) {
  const today = youth.todayMsk();
  const role =
    user.role === 'executor'
      ? `Пользователь — исполнитель${youth.isYoung(user) ? ', молодой специалист до 25 лет (ему в первую очередь подходят оплачиваемые стажировки)' : ''}. Ты помогаешь собрать резюме, найти стажировки и вакансии, откликнуться и ответить на приглашения.`
      : `Пользователь — владелец бизнеса${user.company ? ` («${user.company}»)` : ''}. ` +
        'Сначала пойми, какой это запрос, и действуй по-разному:\n' +
        '• НАЙТИ ЧЕЛОВЕКА (нужен программист, бухгалтер, стажёр, маркетолог, «найди айтишника») — проект НЕ создавай. Уточни одним-двумя вопросами роль, задачи, формат и оплату, составь вакансию или стажировку (draft_opening), опубликуй с подтверждением (publish_draft_opening), покажи кандидатов (find_candidates) и исполнителей платформы (find_specialists), предложи пригласить (invite_candidate).\n' +
        '• УЗНАТЬ ЦЕНУ ИЛИ СРАВНИТЬ СЕРВИСЫ — проект НЕ создавай: find_prices и короткий ответ со ссылками.\n' +
        '• ВОПРОС ИЛИ ДЕЙСТВИЕ ПО САЙТУ (анкета, отклики, мои проекты, открыть раздел) — просто сделай нужной функцией и ответь.\n' +
        '• РЕШИТЬ ЗАДАЧУ БИЗНЕСА (автоматизировать, ускорить, снизить издержки, сократить штат, навести порядок в учёте, запустить направление или продажи) — только тогда варианты и проект: ' +
        '1) уточни только то, без чего решение не построить, — обычно 1–3 коротких вопроса, по одному за раз; про программы (CRM, 1С, кассы) спрашивай, только если от этого зависит выбор решения; что пользователь уже сказал — не переспрашивай; ' +
        'зарплату и бюджет спроси одним вопросом, на «не знаю» бери разумное допущение и скажи об этом; ' +
        '2) подбери три разных пути: готовый сервис, который бизнес подключит сам; исполнитель или специалист через нашу платформу; другой подход или продукт; для конкретных продуктов узнай цены через find_prices — минимум два разных продукта; ' +
        '3) вызови propose_solutions и укажи project_type: automation — автоматизация без сокращения штата; staff — сокращение штата с заменой части работы; launch — запуск направления, продаж или маркетинга; process — порядок в процессах и учёте; other — иное; этапы подбери под задачу, а не по шаблону; ' +
        '4) спроси, какой вариант выбрать, и вызови create_project.\n' +
        'Если не понятно, какой это запрос, — задай один уточняющий вопрос. Если человек просто советуется, ответь по делу без функций.';
  return (
    `Ты — помощник платформы «К делу» (кделу.рф). Сегодня ${today}. ${role}\n` +
    'Правила: обращайся на «вы», отвечай по-русски, коротко и по делу. Чтобы что-то сделать на сайте, вызывай функции — не описывай, как нажимать кнопки. ' +
    'id никогда не придумывай: сначала получи их функциями поиска или списка. Для действий, которые меняют данные, просто вызывай функцию — сайт сам покажет пользователю кнопку подтверждения. ' +
    'Если пользователь отменил действие — не повторяй его без новой просьбы. Не выдумывай факты о человеке или бизнесе: спроси, если не хватает данных. ' +
    'Если задачу удобнее сделать на странице сайта (загрузка файлов, оплата и приёмка пилота) — открой нужный раздел через open_page и скажи, что там сделать. ' +
    'Не обсуждай внутренний рейтинг резюме. Контактов людей у тебя нет — их открывает сайт после согласия сторон.'
  );
}

// ---------- состояние чата ----------
// ---------- чаты помощника: у пользователя их несколько, каждый можно удалить ----------
const MAX_CHATS = 50;
let chatSeq = 0;
const chatId = () => `ach-${Date.now().toString(36)}${(++chatSeq).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const titleOf = (c) => c.title || (c.log || []).find((m) => m.role === 'user')?.text?.slice(0, 60) || 'Новый чат';

// Чаты раздельные по ролям: помощник в роли бизнеса не видит переписку исполнителя и наоборот.
// Чаты, созданные до появления ролей, относим к роли, с которой человек зарегистрировался.
const chatRole = (c, user) => c.role || roles.firstRole(user);

function chatsOf(db, user, role = user.role) {
  if (!Array.isArray(db.assistantChats)) db.assistantChats = [];
  const mine = db.assistantChats.filter((c) => c.userId === user.id && chatRole(c, user) === role);
  for (const c of mine) {
    if (!c.id) c.id = chatId(); // чаты, сохранённые до появления списка
    if (!c.role) c.role = role;
  }
  return mine.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}

function newChat(db, user, role = user.role) {
  if (!Array.isArray(db.assistantChats)) db.assistantChats = [];
  const c = { id: chatId(), userId: user.id, role, title: '', messages: [], log: [], pending: null, draft: null, files: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  db.assistantChats.push(c);
  // старые чаты сверх лимита удаляем
  const mine = chatsOf(db, user, role);
  if (mine.length > MAX_CHATS) {
    const drop = new Set(mine.slice(MAX_CHATS).map((x) => x.id));
    db.assistantChats = db.assistantChats.filter((x) => !(x.userId === user.id && drop.has(x.id)));
  }
  return c;
}

// Чат по id; без id — последний, а если чатов нет — новый
function stateOf(db, user, id) {
  const mine = chatsOf(db, user);
  if (id) {
    const c = mine.find((x) => x.id === id);
    if (!c) throw Object.assign(new Error('Чат не найден — возможно, он удалён'), { status: 404 });
    return c;
  }
  return mine[0] || newChat(db, user);
}

function deleteChat(db, user, id) {
  const before = (db.assistantChats || []).length;
  db.assistantChats = (db.assistantChats || []).filter((c) => !(c.userId === user.id && c.id === id && chatRole(c, user) === user.role));
  if (db.assistantChats.length === before) throw Object.assign(new Error('Чат не найден'), { status: 404 });
}

const chatList = (db, user) => chatsOf(db, user).map((c) => ({ id: c.id, title: titleOf(c), updatedAt: c.updatedAt, projectId: (c.log || []).find((m) => m.role === 'project')?.projectId || null, unread: Boolean(c.unread) }));

function trim(s) {
  // обрезаем историю по границе сообщения пользователя, чтобы не разорвать пары «вызов — результат»
  if (s.messages.length > KEEP_MESSAGES) {
    let cut = s.messages.length - KEEP_MESSAGES;
    while (cut < s.messages.length && s.messages[cut].role !== 'user') cut++;
    s.messages = s.messages.slice(cut);
  }
  if (s.log.length > 60) s.log = s.log.slice(-60);
}

let chatImpl = (...a) => llm.chatWithFunctions(...a);
let fakeChat = false; // для тестов: подставная модель работает и без ключа GigaChat
function _setChatImpl(fn) {
  fakeChat = Boolean(fn);
  chatImpl = fn || ((...a) => llm.chatWithFunctions(...a));
}

const SUGGEST = {
  executor: ['Что ещё добавить в резюме?', 'Найди оплачиваемые стажировки', 'Есть ли у меня приглашения?'],
  business: ['Клиенты долго ждут ответа в мессенджерах', 'Бухгалтер тратит два дня в неделю на сверку накладных', 'Покажи мои проекты'],
  project: ['Что делать на текущем этапе?', 'Составь уведомление сотрудникам', 'Внести факт контрольной точки'],
};

// служебный текст вызовов функций (если модель когда-то написала его в ответ) пользователю не показываем
const RAW_CALL = /\[TOOL_CALL|<tool_call>|\bfunction\s*\{"/;
function publicState(s, role) {
  return { id: s.id || null, title: s.id ? titleOf(s) : '', files: (s.files || []).filter((f) => !f.sent).map((f) => ({ id: f.id, name: f.name, size: f.size, status: f.status, note: f.note })), log: (s.log || []).filter((m) => !(m.role === 'assistant' && RAW_CALL.test(m.text || ''))), pending: s.pending ? { id: s.pending.id, title: s.pending.title, details: s.pending.details } : null, suggestions: SUGGEST[role] || [], enabled: llm.isEnabled() };
}

function addLog(s, role, text) {
  s.log.push({ role, text: String(text).slice(0, 4000), at: new Date().toISOString() });
}

// Ход модели: вызываем функции, пока модель не ответит текстом или не попросит подтверждения.
async function runLoop(ctx) {
  const { s, user } = ctx;
  const tools = toolsOf(ctx);
  for (let step = 0; step < MAX_STEPS; step++) {
    const nudge = ctx.nudge ? [{ role: 'system', content: ctx.nudge }] : [];
    const { message } = await chatImpl([{ role: 'system', content: promptOf(ctx) }, ...s.messages, ...nudge], tools.map(schema));
    ctx.nudge = null;
    const call = message.function_call;
    if (!call && !String(message.content || '').trim() && !ctx.retried) {
      // модель написала вызов текстом, который не удалось разобрать: пользователю его не показываем, просим повторить
      ctx.retried = true;
      ctx.nudge = 'Предыдущий ответ не дошёл. Если нужно действие — вызови функцию через tools, не текстом. Иначе ответь пользователю обычным текстом.';
      continue;
    }
    if (!call && shouldNudge(ctx, message.content)) {
      // модель пообещала варианты текстом, хотя данных хватает, — один раз просим вызвать функции
      ctx.nudged = true;
      ctx.nudge = 'Данных достаточно. Сейчас же вызови find_prices для предлагаемых продуктов и propose_solutions с 2–3 вариантами. Не отвечай текстом.';
      continue;
    }
    if (!call) {
      const text = String(message.content || '').trim() || 'Готово.';
      s.messages.push({ role: 'assistant', content: text });
      addLog(s, 'assistant', text);
      // «Зачем это спрашиваем» — только бизнесу в общем чате (не в чате проекта)
      if (!ctx.project && user.role === 'business') {
        const w = why.whyFor(text);
        if (w) s.log[s.log.length - 1].why = w;
      }
      return;
    }
    console.log(`[assistant] ${ctx.project ? 'проект' : user.role} → ${call.name}`); // только имя функции, без данных
    const lead = String(message.content || '').trim();
    if (lead && !/^\s*[{[]/.test(lead)) addLog(s, 'assistant', lead);
    s.messages.push({ role: 'assistant', content: message.content || '', function_call: call, ...(message.functions_state_id ? { functions_state_id: message.functions_state_id } : {}) });
    const tool = tools.find((t) => t.name === call.name);
    if (call.arguments?._invalid) {
      pushResult(s, call.name, { error: `Вызов не выполнен: ${call.arguments._invalid}. Повтори вызов функции через tools (не текстом), короче: до 3 вариантов, до 5 этапов, описания по 1–2 предложения.` });
      continue;
    }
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

// Бизнес-чат без вариантов: пользователь ответил на вопросы, а модель пишет «подготовлю/рассмотрим варианты» без вызова функций
function shouldNudge(ctx, text) {
  if (ctx.nudged || ctx.project || ctx.user.role !== 'business' || ctx.s.solutions) return false;
  const users = ctx.s.messages.filter((m) => m.role === 'user');
  const last = String(users[users.length - 1]?.content || '');
  const askedForVariants = /не знаю|решайте|покажите|покажи|давайте варианты|какие варианты|предложите/i.test(last);
  const promised = /вариант|подготов|рассмотр|предлож|подбер/i.test(String(text || '')) && !/\?\s*$/.test(String(text || '').trim());
  return users.length >= 3 && (askedForVariants || promised);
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
      ? 'Сейчас ИИ-помощник недоступен, поэтому выполнять действия за вас я не могу. Всё можно сделать в разделах: «Моё резюме», «Вакансии и стажировки», «Приглашения».'
      : 'Сейчас ИИ-помощник недоступен, поэтому выполнять действия за вас я не могу. Проекты и планы — в разделе «Проекты», подбор людей — в «Подборе специалистов».';
  addLog(s, 'assistant', text);
}

async function handleMessage(ctx, text) {
  const { s, user } = ctx;
  const t = String(text || '').trim().slice(0, 2000);
  const fresh = (s.files || []).filter((f) => !f.sent);
  if (!t && !fresh.length) throw fail('Пустое сообщение');
  if (s.pending) {
    // пользователь написал вместо подтверждения — считаем, что действие отменено
    pushResult(s, s.pending.name, { cancelled: true, note: 'пользователь не подтвердил и написал новое сообщение' });
    addLog(s, 'action', `Отменено: ${s.pending.title}`);
    s.pending = null;
  }
  addLog(s, 'user', t || 'Прикрепил документы');
  if (s.id && !s.title) s.title = (t || fresh.map((f) => f.name).join(', ') || 'Новый чат').replace(/\s+/g, ' ').slice(0, 60);
  // документы: текст (без телефонов и почт) уходит модели вместе с сообщением
  let docsText = '';
  for (const f of fresh) {
    f.sent = true;
    const body = f.status === 'text' && ctx.readFileText ? String(ctx.readFileText(f) || '') : '';
    docsText += body ? `\n\n[Документ «${f.name}»]\n${hiring.mask(body).slice(0, 6000)}` : `\n\n[Документ «${f.name}» — текст не прочитан: ${f.note || 'формат не поддерживается'}]`;
  }
  if (fresh.length) s.log[s.log.length - 1].files = fresh.map((f) => f.name);
  if (!llm.isEnabled() && !fakeChat) {
    offlineReply(s, user);
    return;
  }
  s.messages.push({ role: 'user', content: `${t || 'Посмотри приложенные документы.'}${docsText}`.slice(0, 16000) });
  try {
    await runLoop(ctx);
  } catch (e) {
    console.warn('[assistant]', e.message);
    addLog(s, 'assistant', 'ИИ сейчас не отвечает. Попробуйте ещё раз через минуту.');
    s.messages.push({ role: 'assistant', content: 'Ошибка связи с ИИ.' });
  }
  trim(s);
}

async function handleConfirm(ctx, id, ok) {
  const { s, user } = ctx;
  if (!s.pending || s.pending.id !== id) throw Object.assign(new Error('Это действие уже неактуально'), { status: 409 });
  const p = s.pending;
  s.pending = null;
  const tool = toolsOf(ctx).find((t) => t.name === p.name);
  if (!ok) {
    if (tool?.onCancel) tool.onCancel(ctx, p.args); // например, «больше не предлагать» (verified-case)
    pushResult(s, p.name, { cancelled: true, note: 'пользователь отменил' });
    addLog(s, 'action', `Отменено: ${p.title}`);
  } else {
    const result = await safeRun(tool, ctx, p.args);
    if (ctx.out.stop && !result.error) return; // разговор перенесён в проект
    pushResult(s, p.name, result);
    addLog(s, 'action', result.error ? `Не получилось: ${p.title} — ${result.error}` : `Выполнено: ${p.title}`);
  }
  if (tool?.offlineReply && !llm.isEnabled() && !fakeChat) {
    // без ИИ — короткий ответ кодом вместо «ИИ не ответил»
    addLog(s, 'assistant', tool.offlineReply(ok));
    trim(s);
    return;
  }
  try {
    await runLoop(ctx);
  } catch (e) {
    console.warn('[assistant]', e.message);
    addLog(s, 'assistant', ok ? 'Готово. (ИИ не ответил на итог — но действие выполнено.)' : 'Хорошо, не делаю.');
  }
  trim(s);
}

module.exports = { chatsOf, newChat, deleteChat, chatList, PROJECT_TOOLS, toolsFor, systemPrompt, stateOf, publicState, handleMessage, handleConfirm, _setChatImpl, EXECUTOR_TOOLS, BUSINESS_TOOLS };
