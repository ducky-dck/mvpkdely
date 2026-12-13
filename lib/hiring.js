'use strict';
// Подбор специалистов: анкета бизнеса, вакансии и стажировки, приглашения и отклики.
// GigaChat составляет анкету бизнеса, черновик вакансии по словам «кто мне нужен»
// и объясняет совпадения; процент совпадения и порядок считает код (lib/talent.js).
const llm = require('./ai');
const okved = require('./okved');

const SIZES = ['1-5', '6-15', '16-50', '51+'];
const PAY_BANDS = ['none', 'low', 'mid', 'high']; // не платим / до 20 тыс / 20–40 тыс / от 40 тыс
const PAY_RANGE = { none: null, low: { from: 10000, to: 20000 }, mid: { from: 20000, to: 40000 }, high: { from: 40000, to: 70000 } };
const WORKPLACES = ['office', 'remote', 'hybrid', 'any'];
const PAY_TEXT = { none: 'нет', low: 'до 20 000 ₽', mid: '20 000–40 000 ₽', high: 'от 40 000 ₽' };
const LEVELS = {
  1: 'Всё вручную: тетради, мессенджеры',
  2: 'Есть учёт в таблицах',
  3: 'Есть учётная система или CRM',
  4: 'Несколько систем, данные собираются',
  5: 'Данные и автоматизация в работе',
};

const str = (v, max = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const strList = (v, n, max = 60) => (Array.isArray(v) ? v : []).map((x) => str(x, max)).filter(Boolean).slice(0, n);
const oneOf = (v, list, dflt) => (list.includes(v) ? v : dflt);
const num = (v, min, max) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};
const mask = (s) => String(s ?? '').replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[почта]').replace(/\+?\d[\d\s()-]{8,}\d/g, '[телефон]');

function ensure(db) {
  for (const k of ['businessProfiles', 'openings', 'invitations', 'resumes']) if (!Array.isArray(db[k])) db[k] = [];
}

// ---------- анкета бизнеса ----------

function normalizeProfile(p = {}) {
  return {
    company: str(p.company, 120),
    industry: str(p.industry, 80),
    region: str(p.region, 80),
    size: oneOf(p.size, SIZES, null),
    level: num(p.level, 1, 5) || 1,
    systems: strList(p.systems, 8, 40),
    needs: strList(p.needs, 6, 120),
    canHostInterns: p.canHostInterns === true,
    mentor: p.mentor === true,
    payBand: oneOf(p.payBand, PAY_BANDS, 'none'),
    workplace: oneOf(p.workplace, WORKPLACES, 'any'),
    flags: strList(p.flags, 8, 40),
    summary: str(p.summary, 600),
    about: str(p.about, 800),
    okved: okved.checkSuggestions((Array.isArray(p.okved) ? p.okved : []).map((x) => (typeof x === 'string' ? x : x?.code))).map((d) => ({ code: d.code, name: d.name, exact: d.exact })),
  };
}

// Уровень цифровизации по системам — без GigaChat.
function levelBySystems(systems) {
  const s = systems.map((x) => x.toLowerCase());
  const has = (re) => s.some((x) => re.test(x));
  let lvl = 1;
  if (has(/excel|таблиц|google/)) lvl = 2;
  if (has(/1с|1c|iiko|r-keeper|crm|битрикс|amo|мойсклад|контур|эвотор/)) lvl = 3;
  if (s.length >= 3 && lvl >= 3) lvl = 4;
  if (has(/power bi|bi|datalens|api|бот|автоматиз/) && lvl >= 3) lvl = 5;
  return lvl;
}

const NEED_RULES = [
  [/соцсет|smm|контент|инстаграм|вконтакт|отзыв|продвиж|реклам/i, 'Вести соцсети, отвечать на отзывы, продвигать бизнес'],
  [/отчет|отчёт|аналит|таблиц|excel|выручк|списан|учет|учёт|остатк|закуп/i, 'Наводить порядок в учёте и отчётах, считать показатели'],
  [/клиент|заявк|звон|продаж|запис|crm/i, 'Обрабатывать заявки и работать с клиентами'],
  [/сайт|tilda|лендинг|интернет-магазин/i, 'Сделать или обновить сайт'],
  [/бухгалт|налог|платеж|платёж|выписк/i, 'Помогать с первичкой и бухгалтерией'],
  [/бот|автоматиз|нейросет|ии|gpt|гигачат/i, 'Автоматизировать рутину, внедрить ИИ-помощников'],
];

function rulesProfile(base, answers) {
  const systems = strList(String(answers.systems || '').split(/[,;]+/), 8, 40);
  const about = str(answers.about, 800);
  const needs = NEED_RULES.filter(([re]) => re.test(about)).map(([, t]) => t);
  const p = normalizeProfile({
    ...base,
    size: answers.size,
    systems,
    about,
    level: levelBySystems(systems),
    needs: needs.length ? needs : ['Помощь в задачах, где не хватает рук'],
    canHostInterns: answers.canHostInterns === true,
    mentor: answers.mentor === true,
    payBand: answers.payBand,
    workplace: answers.workplace,
  });
  const flags = [];
  if (p.canHostInterns) flags.push('берёт стажёров');
  if (p.mentor) flags.push('есть наставник');
  if (p.payBand !== 'none') flags.push('платит стажёрам');
  if (p.workplace === 'remote') flags.push('удалённо');
  p.flags = flags;
  p.summary = `${p.company || 'Бизнес'}${p.industry ? `, ${p.industry.toLowerCase()}` : ''}${p.region ? `, ${p.region}` : ''}. ${LEVELS[p.level]}. ${p.needs[0]}.`;
  return p;
}

// Анкета: регистрация + последняя диагностика + ответы на короткие вопросы → GigaChat.
async function buildProfile(db, user, answers = {}) {
  ensure(db);
  const diag = [...(db.diagnostics || [])].reverse().find((d) => d.ownerId === user.id);
  const codes = okved.fromText(answers.okved, { field: true });
  const base = {
    company: str(answers.company, 120) || user.company || diag?.business?.company || '',
    industry: str(answers.industry, 80) || diag?.business?.industry || (codes[0] ? codes[0].className : ''),
    region: user.region || '',
    okved: codes.map((d) => d.code),
  };
  let profile = rulesProfile(base, answers);
  let source = 'rules';
  if (llm.isEnabled()) {
    try {
      const ai = await llm.chatJson(
        [
          {
            role: 'system',
            content:
              'Ты — аналитик платформы «К делу». По ответам владельца малого бизнеса составь анкету бизнеса для подбора молодых специалистов. ' +
              'Ничего не выдумывай. Ответ строго JSON: {"industry": "отрасль", "level": 1-5 (цифровизация: 1 всё вручную, 3 есть учётная система или CRM, 5 данные и автоматизация), ' +
              '"needs": ["до 4 задач, где бизнесу нужны люди, коротко"], "flags": ["до 5 коротких меток"], "summary": "2 предложения о бизнесе и кого ему искать"}',
          },
          {
            role: 'user',
            content: mask(
              [
                `Компания: ${base.company || '—'}`,
                `Отрасль: ${base.industry || '—'}`,
                codes.length ? `ОКВЭД (по справочнику): ${okved.forPrompt(codes)}` : '',
                `Регион: ${base.region || '—'}`,
                `Сотрудников: ${answers.size || '—'}`,
                `Системы: ${answers.systems || '—'}`,
                `Готовы взять стажёра: ${answers.canHostInterns ? 'да' : 'нет'}; платить стажёру: ${answers.payBand || 'none'}; наставник: ${answers.mentor ? 'есть' : 'нет'}`,
                `Чем занимаются и где нужна помощь: ${answers.about || '—'}`,
                diag?.report?.hypothesis ? `Итог ИИ-диагностики: ${diag.report.hypothesis}` : '',
              ]
                .filter(Boolean)
                .join('\n'),
            ),
          },
        ],
        { temperature: 0.3, maxTokens: 600 },
      );
      profile = normalizeProfile({
        ...profile,
        industry: str(ai?.industry, 80) || profile.industry,
        level: num(ai?.level, 1, 5) || profile.level,
        needs: strList(ai?.needs, 4, 120).length ? strList(ai.needs, 4, 120) : profile.needs,
        flags: [...new Set([...profile.flags, ...strList(ai?.flags, 5, 40)])].slice(0, 8),
        summary: str(ai?.summary, 600) || profile.summary,
      });
      source = 'gigachat';
    } catch (e) {
      console.warn('[hiring] profile:', e.message);
    }
  }
  const saved = { ...profile, userId: user.id, source, updatedAt: new Date().toISOString() };
  const i = db.businessProfiles.findIndex((p) => p.userId === user.id);
  if (i >= 0) db.businessProfiles[i] = saved;
  else db.businessProfiles.push(saved);
  return saved;
}

// ---------- вакансии и стажировки ----------

function normalizeOpening(o = {}) {
  const type = oneOf(o.type, ['internship', 'vacancy'], 'internship');
  const paid = o.paid === true || o.paid === 'true';
  const from = num(o.pay?.from, 0, 10_000_000);
  const to = num(o.pay?.to, 0, 10_000_000);
  return {
    type,
    paid: type === 'vacancy' ? true : paid,
    pay: (type === 'vacancy' || paid) && (from || to) ? { from: from || null, to: to || null } : null,
    title: str(o.title, 120),
    tasks: strList(o.tasks, 6, 200),
    skills: strList(o.skills, 10, 50),
    workplace: oneOf(o.workplace, WORKPLACES, 'any'),
    durationWeeks: type === 'internship' ? num(o.durationWeeks, 1, 52) : null,
    mentor: o.mentor === true || o.mentor === 'true',
    hireAfter: o.hireAfter === true || o.hireAfter === 'true',
    youthFriendly: type === 'internship' || o.youthFriendly === true,
  };
}

const ROLE_RULES = [
  [/соцсет|smm|контент|инстаграм|вконтакт|отзыв|продвиж|реклам/i, 'Стажёр по SMM и контенту', ['SMM', 'Копирайтинг', 'Ведение соцсетей', 'Canva', 'Нейросети (ChatGPT, GigaChat)'], ['Вести соцсети и публиковать контент', 'Отвечать на отзывы на картах и в соцсетях']],
  [/отчет|отчёт|аналит|таблиц|excel|выручк|списан|остатк|закуп|учет|учёт/i, 'Стажёр-аналитик', ['Excel', 'Google Таблицы', 'SQL', 'Аналитика данных'], ['Собирать отчёты по продажам и остаткам', 'Искать, где теряются деньги']],
  [/клиент|заявк|звон|продаж|запис|crm/i, 'Менеджер по работе с клиентами', ['Продажи', 'Работа с CRM', 'amoCRM', 'Коммуникабельность'], ['Обрабатывать заявки', 'Вести клиентов в CRM']],
  [/сайт|tilda|лендинг|интернет-магазин/i, 'Стажёр — веб-разработчик', ['Tilda', 'HTML/CSS', 'Figma'], ['Обновить сайт', 'Сделать посадочную страницу под акцию']],
  [/бухгалт|налог|платеж|платёж|выписк|первичк/i, 'Помощник бухгалтера', ['1С', 'Бухгалтерский учёт', 'Excel'], ['Разносить выписки', 'Готовить первичные документы']],
  [/бот|автоматиз|нейросет|\bии\b|gpt|гигачат/i, 'Стажёр по автоматизации и ИИ', ['Python', 'Нейросети (ChatGPT, GigaChat)', 'Чат-боты'], ['Настроить чат-бота', 'Автоматизировать рутинные операции']],
];

function rulesDraft(profile, request) {
  const t = String(request || '');
  const rule = ROLE_RULES.find(([re]) => re.test(t)) || [null, 'Стажёр-помощник руководителя', ['Excel', 'Ответственность', 'Обучаемость'], ['Помогать с текущими задачами бизнеса']];
  const wantsVacancy = /вакан|сотрудник|в штат|опытн|полн(ый|ая) день/i.test(t) && !/стаж|студент|молод/i.test(t);
  const type = wantsVacancy ? 'vacancy' : 'internship';
  const pay = type === 'vacancy' ? { from: 40000, to: 60000 } : PAY_RANGE[profile?.payBand || 'none'];
  return normalizeOpening({
    type,
    paid: type === 'vacancy' || Boolean(pay),
    pay,
    title: rule[1],
    tasks: rule[3],
    skills: rule[2],
    workplace: profile?.workplace || 'any',
    durationWeeks: type === 'internship' ? 8 : null,
    mentor: profile?.mentor === true,
    hireAfter: type === 'internship',
  });
}

// «Кто мне нужен» своими словами → черновик вакансии или стажировки.
async function draftOpening(profile, request) {
  const draft = rulesDraft(profile, request);
  if (!llm.isEnabled()) return { opening: draft, source: 'rules' };
  try {
    const ai = await llm.chatJson(
      [
        {
          role: 'system',
          content:
            'Ты — HR-помощник платформы «К делу» для малого бизнеса. По запросу владельца и анкете бизнеса составь карточку вакансии или стажировки для молодых специалистов. ' +
            'Роль, задачи и навыки бери только из запроса владельца — не добавляй задачи из анкеты, если о них не просили. ' +
            'Из анкеты бери только условия: оплату, наставника, формат работы. Если владелец не просит опытного сотрудника, предлагай стажировку. ' +
            'Ответ строго JSON: {"type": "internship"|"vacancy", "paid": true|false, "pay": {"from": число, "to": число} или null, "title": "название до 60 знаков", ' +
            '"tasks": ["3–4 задачи"], "skills": ["до 6 навыков"], "workplace": "office"|"remote"|"hybrid"|"any", "durationWeeks": число или null, "mentor": true|false, "hireAfter": true|false}',
        },
        {
          role: 'user',
          content: mask(
            // из анкеты — только условия; описание задач бизнеса не передаём, чтобы черновик был ровно под запрос
            `Условия бизнеса: ${profile ? `${profile.industry || 'отрасль не указана'}, ${profile.region}; платит стажёрам: ${PAY_TEXT[profile.payBand] || 'нет'}; наставник: ${profile.mentor ? 'есть' : 'нет'}; формат: ${profile.workplace}` : 'не указаны'}\nЗапрос владельца: ${str(request, 800)}`,
          ),
        },
      ],
      { temperature: 0.3, maxTokens: 700 },
    );
    const o = normalizeOpening({ ...draft, ...ai, pay: ai?.pay ?? draft.pay });
    if (!o.title) return { opening: draft, source: 'rules' };
    // навыки, которые код распознал в запросе, всегда в карточке — по ним идёт подбор
    o.skills = [...new Map([...draft.skills, ...o.skills].map((x) => [x.toLowerCase(), x])).values()].slice(0, 8);
    if (!o.tasks.length) o.tasks = draft.tasks;
    return { opening: o, source: 'gigachat' };
  } catch (e) {
    console.warn('[hiring] draft:', e.message);
    return { opening: draft, source: 'rules' };
  }
}

function createOpening(db, user, profile, body, newId, { publish = false } = {}) {
  ensure(db);
  const o = normalizeOpening(body);
  if (!o.title) throw Object.assign(new Error('Укажите название вакансии или стажировки'), { status: 400 });
  const rec = {
    id: newId('op'),
    ownerId: user.id,
    company: profile?.company || user.company || user.name,
    region: profile?.region || user.region || '',
    industry: profile?.industry || '',
    ...o,
    status: publish ? 'published' : 'draft',
    source: body.source === 'gigachat' ? 'gigachat' : 'manual',
    createdAt: new Date().toISOString(),
  };
  db.openings.push(rec);
  return rec;
}

// ---------- приглашения и отклики ----------
// from: 'business' — приглашение бизнеса; 'specialist' — отклик специалиста на вакансию.
// Контакты специалиста бизнес видит, если тот принял приглашение, сам откликнулся
// или разрешил показывать контакты всем.

function contactsVisible(db, resume, businessId) {
  if (resume.visibility?.public && resume.visibility?.showContacts) return true;
  return db.invitations.some(
    (i) => i.businessId === businessId && i.resumeId === resume.id && (i.from === 'specialist' || i.status === 'accepted'),
  );
}

function invite(db, business, { resumeId, openingId, message }, newId) {
  ensure(db);
  const resume = db.resumes.find((r) => r.id === resumeId);
  if (!resume) throw Object.assign(new Error('Резюме не найдено'), { status: 404 });
  // у одного аккаунта бывают обе роли: своё же резюме из роли бизнеса не приглашаем
  if (resume.userId === business.id) throw Object.assign(new Error('Это ваше собственное резюме'), { status: 400 });
  const opening = openingId ? db.openings.find((o) => o.id === openingId && o.ownerId === business.id) : null;
  const dup = db.invitations.find((i) => i.businessId === business.id && i.resumeId === resumeId && (i.openingId || null) === (opening?.id || null) && i.status !== 'declined');
  if (dup) return dup;
  const inv = {
    id: newId('inv'),
    from: 'business',
    businessId: business.id,
    company: business.company || business.name,
    resumeId,
    openingId: opening?.id || null,
    openingTitle: opening?.title || null,
    message: str(message, 600),
    status: resume.demo ? 'demo' : 'sent',
    createdAt: new Date().toISOString(),
  };
  db.invitations.push(inv);
  return inv;
}

function apply(db, user, resume, { openingId, message }, newId) {
  ensure(db);
  const opening = db.openings.find((o) => o.id === openingId && o.status === 'published');
  if (!opening) throw Object.assign(new Error('Вакансия не найдена или уже закрыта'), { status: 404 });
  if (opening.ownerId === user.id) throw Object.assign(new Error('Это ваша собственная вакансия'), { status: 400 });
  const dup = db.invitations.find((i) => i.from === 'specialist' && i.resumeId === resume.id && i.openingId === openingId);
  if (dup) return dup;
  const inv = {
    id: newId('inv'),
    from: 'specialist',
    businessId: opening.ownerId,
    company: opening.company,
    resumeId: resume.id,
    openingId,
    openingTitle: opening.title,
    message: str(message, 600),
    status: 'sent',
    createdAt: new Date().toISOString(),
  };
  db.invitations.push(inv);
  return inv;
}

function respond(db, user, resume, invId, action) {
  const inv = db.invitations.find((i) => i.id === invId && i.resumeId === resume.id && i.from === 'business');
  if (!inv) throw Object.assign(new Error('Приглашение не найдено'), { status: 404 });
  if (inv.status !== 'sent') throw Object.assign(new Error('На приглашение уже ответили'), { status: 409 });
  inv.status = action === 'accept' ? 'accepted' : 'declined';
  inv.respondedAt = new Date().toISOString();
  return inv;
}

module.exports = {
  SIZES,
  PAY_BANDS,
  PAY_RANGE,
  LEVELS,
  ensure,
  normalizeProfile,
  levelBySystems,
  rulesProfile,
  buildProfile,
  normalizeOpening,
  rulesDraft,
  draftOpening,
  createOpening,
  contactsVisible,
  invite,
  apply,
  respond,
  mask,
};
