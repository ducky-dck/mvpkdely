'use strict';
// Демо-витрина для показа платформы: компании и их стажировки, каталог исполнителей с подтверждёнными кейсами,
// молодые специалисты с резюме, проект с планом и пилотом, конкурс прототипов — и всё это вокруг двух
// аккаунтов для демонстрации (бизнес и исполнитель).
//
//   AI_MODE=demo DATA_FILE=/var/lib/kdelu/db.json node scripts/showcase.js --business <почта> --executor <почта>
//   AI_MODE=demo DATA_FILE=/var/lib/kdelu/db.json node scripts/showcase.js --remove
//
// Запускать при ОСТАНОВЛЕННОМ сервисе (иначе сайт перезапишет базу из памяти) и после копии базы.
// Всё созданное помечено showcase: true; повторный запуск ничего не дублирует; --remove убирает созданное
// и возвращает исходные данные демо-аккаунтов. В демо-аккаунты компаний и специалистов войти нельзя:
// у них случайный пароль, который нигде не сохраняется. Компании и люди вымышлены.
const crypto = require('crypto');
const store = require('../lib/store');
const auth = require('../lib/auth');
const resume = require('../lib/resume');
const hiring = require('../lib/hiring');
const solve = require('../lib/solve');
const plans = require('../lib/plans');
const pilots = require('../lib/pilots');
const contests = require('../lib/contests');
require('../lib/verified-case'); // подписка на приёмку пилота: предложение добавить кейс в резюме
const seedData = require('../seeds/seed-data');
const hiringSeed = require('../lib/hiring-seed');

const args = process.argv.slice(2);
const arg = (k) => {
  const i = args.indexOf(k);
  return i >= 0 ? String(args[i + 1] || '').trim().toLowerCase() : '';
};
const newId = store.newId;
const SC = { showcase: true };
const iso = (d) => new Date(d).toISOString();
const DAY = 86_400_000;
const now = Date.now();

function mkUser(db, { name, email, role, company = '', region = 'Краснодарский край', birthDate }) {
  const u = {
    id: newId('usr'),
    name,
    email,
    company,
    role,
    roles: [role],
    country: 'RU',
    region,
    ...(birthDate ? { birthDate } : {}),
    passwordHash: auth.hashPassword(crypto.randomBytes(24).toString('hex')), // войти нельзя: пароль никто не знает
    consentAt: iso(now - 30 * DAY),
    offerAt: iso(now - 30 * DAY),
    createdAt: iso(now - 30 * DAY),
    ...SC,
  };
  db.users.push(u);
  return u;
}
const slug = (s) => s.toLowerCase().replace(/[^a-zа-яё0-9]+/gi, '-').replace(/^-|-$/g, '');
const translit = (s) => {
  const m = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ы: 'y', э: 'e', ю: 'yu', я: 'ya' };
  return slug(s).replace(/[а-яё]/g, (ch) => m[ch] || '').replace(/-+/g, '-');
};
const scEmail = (s) => `${translit(s) || 'user'}@showcase.kdelu.invalid`;

// ---------- снятие витрины ----------
function remove(db) {
  const meta = db.showcaseMeta;
  const users = new Set(db.users.filter((u) => u.showcase).map((u) => u.id));
  const pilotIds = new Set(db.pilots.filter((p) => p.showcase).map((p) => p.id));
  const contestIds = new Set((db.contests || []).filter((c) => c.showcase).map((c) => c.id));
  const drop = (k, fn) => {
    if (Array.isArray(db[k])) db[k] = db[k].filter((x) => !fn(x));
  };
  drop('resumes', (r) => r.showcase || users.has(r.userId));
  drop('businessProfiles', (p) => p.showcase || users.has(p.userId));
  drop('openings', (o) => o.showcase || users.has(o.ownerId));
  drop('invitations', (i) => i.showcase || users.has(i.businessId));
  drop('executors', (e) => e.showcase);
  drop('cases', (c) => c.showcase || pilotIds.has(c.pilotId));
  drop('pilots', (p) => p.showcase);
  drop('ledger', (l) => l.showcase || pilotIds.has(l.pilotId) || contestIds.has(l.contestId));
  drop('contests', (c) => c.showcase);
  drop('contestBadges', (b) => contestIds.has(b.contestId));
  drop('projects', (p) => p.showcase || users.has(p.ownerId));
  drop('verifiedOffers', (o) => pilotIds.has(o.refId));
  drop('assistantChats', (c) => users.has(c.userId) || pilotIds.has(c.pending?.args?.pilot_id));
  drop('sessions', (s) => users.has(s.userId));
  drop('users', (u) => u.showcase);
  if (meta) {
    const biz = db.users.find((u) => u.id === meta.business?.userId);
    if (biz) biz.company = meta.business.company;
    const ex = meta.executor && db.resumes.find((r) => r.userId === meta.executor.userId);
    if (ex && meta.executor.resume) Object.assign(ex, meta.executor.resume);
    // подтверждённый кейс, если его успели добавить в резюме из демо-пилота
    if (ex) ex.achievements = (ex.achievements || []).filter((a) => !pilotIds.has(a.refId) && !pilotIds.has(a.pilotId));
  }
  delete db.showcaseMeta;
  return { users: users.size, pilots: pilotIds.size, contests: contestIds.size };
}

// ---------- витрина ----------
async function build(db, bizEmail, exEmail) {
  for (const k of ['businessProfiles', 'openings', 'resumes', 'invitations', 'executors', 'cases', 'pilots', 'ledger', 'projects', 'assistantChats']) if (!Array.isArray(db[k])) db[k] = [];
  contests.ensure(db);
  const biz = db.users.find((u) => u.email === bizEmail);
  const exUser = db.users.find((u) => u.email === exEmail);
  if (!biz || biz.role !== 'business') throw new Error(`Нет аккаунта бизнеса ${bizEmail}`);
  if (!exUser || !(exUser.roles || [exUser.role]).includes('executor')) throw new Error(`Нет аккаунта исполнителя ${exEmail}`);
  const exResume = resume.getOrCreate(db, exUser, newId);
  db.showcaseMeta = {
    at: iso(now),
    business: { userId: biz.id, company: biz.company || '' },
    executor: { userId: exUser.id, resume: JSON.parse(JSON.stringify(exResume)) },
  };

  // 1) компании (кроме пекарни — ей становится демо-аккаунт бизнеса) и их стажировки и вакансии
  const ownerOf = {};
  for (const b of hiringSeed.BUSINESSES) {
    let owner;
    if (b.userId === 'demo-biz-bakery') {
      owner = biz;
      if (!owner.company || /^\d+$/.test(owner.company)) owner.company = 'Хлебный двор';
    } else {
      owner = mkUser(db, { name: `Управляющий, ${b.company}`, email: scEmail(b.company), role: 'business', company: b.company, region: b.region });
    }
    ownerOf[b.userId] = owner;
    db.businessProfiles = db.businessProfiles.filter((p) => p.userId !== owner.id);
    db.businessProfiles.push({ ...b, userId: owner.id, about: '', source: 'rules', updatedAt: iso(now - 20 * DAY), ...SC });
  }
  const openingOf = {};
  for (const o of hiringSeed.OPENINGS) {
    const b = hiringSeed.BUSINESSES.find((x) => x.userId === o.owner);
    const owner = ownerOf[o.owner];
    const { owner: _o, id: oldId, ...rest } = o;
    const op = { ...rest, id: newId('op'), ownerId: owner.id, company: owner.company || b.company, region: b.region, industry: b.industry, youthFriendly: o.type === 'internship', status: 'published', source: 'manual', createdAt: iso(now - 14 * DAY), ...SC };
    db.openings.push(op);
    openingOf[oldId] = op;
  }

  // 2) молодые и опытные специалисты с резюме (видны бизнесу в подборе, без контактов)
  const resumeOf = {};
  for (const r of hiringSeed.RESUMES) {
    const p = r.demoProfile;
    const u = mkUser(db, { name: p.name, email: scEmail(p.name), role: 'executor', region: p.region, birthDate: p.birthDate });
    const copy = JSON.parse(JSON.stringify(r));
    delete copy.demo;
    delete copy.demoProfile;
    const rr = { ...copy, id: newId('res'), userId: u.id, contacts: { phone: '', email: u.email, telegram: '' }, achievements: (copy.achievements || []).map((a) => ({ ...a, id: newId('ach'), fileId: null })), files: [], createdAt: iso(now - 25 * DAY), updatedAt: iso(now - 3 * DAY), ...SC };
    db.resumes.push(rr);
    resumeOf[p.name] = rr;
  }

  // 3) каталог исполнителей и их подтверждённые пилоты (приняты по KPI, деньги прошли через эскроу)
  const exOf = {};
  for (const e of seedData.executors) {
    const ne = { ...JSON.parse(JSON.stringify(e)), id: newId('ex'), rating: 0, reviews: 0, ...SC };
    db.executors.push(ne);
    exOf[e.id] = ne;
  }
  for (const h of seedData.pastPilots) {
    const ex = exOf[h.executorId];
    const at = h.acceptedAt;
    const commission = Math.round(h.amount * 0.12);
    const p = {
      id: newId('pl'), diagnosticId: null, executorId: ex.id, ownerId: null, clientName: h.clientName, title: h.title, hypothesis: '', amount: h.amount, durationDays: h.durationDays,
      kpis: h.kpis, status: 'accepted', commissionRate: 0.12, commission, payout: h.amount - commission, review: { stars: h.stars, text: h.review },
      history: [{ status: 'accepted', at, note: 'Пилот принят по KPI (демо-витрина)' }], acceptedAt: at, createdAt: at, updatedAt: at, ...SC,
    };
    db.pilots.push(p);
    for (const [type, amount, note] of [['escrow_hold', h.amount, 'Сумма зарезервирована в эскроу (имитация)'], ['commission', commission, 'Комиссия платформы 12%'], ['payout', h.amount - commission, 'Выплата исполнителю из эскроу']]) {
      db.ledger.push({ id: newId('tx'), pilotId: p.id, type, amount, note, at, ...SC });
    }
    db.cases.push({ id: `case-${p.id}`, executorId: ex.id, pilotId: p.id, clientName: h.clientName, title: h.title, amount: h.amount, durationDays: h.durationDays, kpis: h.kpis, stars: h.stars, review: h.review, verified: true, verifiedBy: 'Приёмка по KPI на платформе + эскроу', createdAt: at, ...SC });
    ex.rating = Math.round(((ex.rating * ex.reviews + h.stars) / (ex.reviews + 1)) * 100) / 100;
    ex.reviews += 1;
  }
  // у исполнителей без пилотов — рейтинг из сидов (отзывы до платформы)
  for (const e of seedData.executors) if (!exOf[e.id].reviews) Object.assign(exOf[e.id], { rating: e.rating, reviews: e.reviews });

  // 4) демо-бизнес: проект «сверка накладных» с планом, решением «исполнитель» и пилотом в работе
  const sol = solve.proposal({
    request: 'Накладные от 15 поставщиков сверяем с заказами вручную — уходит два дня в неделю, бывают переплаты',
    summary: 'Автоматическая сверка накладных поставщиков с заказами',
    staff_before: 4,
    staff_after: 4,
    avg_salary_rub: 55000,
    salary_known: true,
    freed_hours_month: 70,
    variants: [
      { kind: 'ready', title: 'ЭДО с поставщиками + сверка в учётной системе', approach: 'Перевести крупных поставщиков на электронные накладные и включить автоматическую сверку с заказом в учётной системе.', ai_takes: ['сверка позиций и цен с заказом'], services: [{ name: 'Оператор ЭДО (Контур.Диадок или СБИС)', plan: 'тариф для малого бизнеса', monthly_rub: 2500 }], setup_rub: 15000, stages: [{ title: 'Подключить ЭДО и пригласить поставщиков', days: 10 }, { title: 'Настроить сверку с заказом', days: 5 }, { title: 'Проверка параллельно с бухгалтером', days: 10, parallel_test: true }], risks: ['Мелкие поставщики не перейдут на ЭДО'] },
      { kind: 'hire', title: 'Распознавание бумажных накладных и сверка с заказом', approach: 'Исполнитель через платформу настраивает распознавание фото и сканов накладных и автоматическую сверку с заказом; расхождения приходят бухгалтеру списком.', ai_takes: ['ввод накладных', 'сверка позиций, количества и цен', 'список расхождений'], services: [{ name: 'Yandex Vision OCR', plan: 'по числу страниц', monthly_rub: 3000 }], setup_rub: 140000, stages: [{ title: 'Выгрузка заказов и эталон на 20 накладных', days: 5 }, { title: 'Распознавание накладных и сверка с заказом', days: 15, specialist_role: 'интегратор распознавания документов и 1С', specialist_skills: ['распознавание документов', '1С'] }, { title: 'Проверка параллельно с бухгалтером', days: 10, parallel_test: true }], risks: ['Плохие фото накладных снижают точность'] },
      { kind: 'alternative', title: 'Стажёр-аналитик + шаблон сверки в таблицах', approach: 'Взять оплачиваемого стажёра-аналитика: шаблон сверки в Google Таблицах с подсказками нейросети, раз в неделю — отчёт о переплатах.', ai_takes: ['подсказки по расхождениям'], services: [{ name: 'Google Таблицы', plan: 'бесплатно', monthly_rub: 0 }], setup_rub: 0, stages: [{ title: 'Найм стажёра-аналитика', days: 10 }, { title: 'Шаблон сверки и обучение', days: 10 }, { title: 'Проверка на двух неделях поставок', days: 10, parallel_test: true }], risks: ['Зависимость от одного человека'] },
    ],
  });
  const project = await solve.createProject(db, biz, sol, 1, newId);
  project.showcase = true;
  const decision = (project.decisions || [])[0];
  if (decision) plans.applyDecision(project, decision, 'executor', 'Отдаём ДокРоботу: опыт с накладными и 1С');
  const docRobot = exOf['ex-docrobot'] || Object.values(exOf)[0];
  const pilot = pilots.createPilot(db, newId, {
    diagnostic: null,
    executor: docRobot,
    amount: 140000,
    durationDays: 45,
    kpis: [{ name: 'Время на одну накладную', baseline: 6, target: 1, unit: 'мин' }, { name: 'Ошибки ввода', baseline: 4, target: 1, unit: '%' }],
    title: 'Распознавание накладных и сверка с заказом',
  });
  Object.assign(pilot, { ownerId: biz.id, clientName: biz.company, projectId: project.id, ...SC });
  pilots.transition(db, newId, pilot, 'pay');
  pilots.transition(db, newId, pilot, 'start');
  for (const l of db.ledger.filter((x) => x.pilotId === pilot.id)) l.showcase = true;
  // приглашение стажёру от демо-бизнеса
  const intern = openingOf['op-demo-1'];
  const alina = resumeOf['Алина Ковалёва'];
  if (intern && alina) Object.assign(hiring.invite(db, biz, { resumeId: alina.id, openingId: intern.id, message: 'Здравствуйте! Нужна помощь с отчётами по продажам и списаниям — посмотрите стажировку.' }, newId), SC);

  // 5) конкурс прототипов демо-бизнеса: накладные, 72 часа, 3 000 ₽ участникам
  const c = contests.create(db, biz, {
    title: 'Распознавание накладных поставщиков',
    task: 'Из текста накладной достать поставщика, номер, дату и сумму — чтобы сверять с заказом без ручного ввода.',
    type: 'invoice_extract',
    weights: 'balanced',
    durationHours: 72,
    fee: 3000,
    projectId: project.id,
  }, newId, now);
  c.showcase = true;
  await contests.setExamples(c, { demo: true }, newId, now);
  contests.confirmGold(c, {}, now);
  const tim = resumeOf['Тимур Ахметов'];
  contests.invite(db, c, [exResume.id, alina.id, tim.id], now);
  for (const r of [alina, tim]) contests.respond(c, r.userId, 'accept', {}, now);

  // 6) демо-исполнитель: резюме молодого специалиста (только пустые блоки), приглашение, кейс по KPI
  const fill = (k, v) => {
    const cur = exResume[k];
    const empty = cur === null || cur === undefined || cur === '' || (Array.isArray(cur) && !cur.length) || (k === 'skills' && !(cur.hard || []).length) || (k === 'format' && !cur.workplace);
    if (empty) resume.saveBlock(exResume, k, v, { source: 'manual', newId, now });
  };
  if (!exResume.personal?.position) resume.saveBlock(exResume, 'personal', { ...exResume.personal, position: 'Стажёр-аналитик данных' }, { newId, now });
  fill('about', 'Учусь на прикладной информатике, автоматизирую рутину для малого бизнеса: чат-боты, распознавание документов, отчёты в таблицах. Люблю, когда результат можно измерить.');
  fill('format', { workplace: 'hybrid', employment: 'internship', salaryFrom: 30000 });
  fill('education', [{ institution: 'КубГУ', faculty: 'Прикладная информатика', degree: 'student', yearEnd: 2027 }]);
  fill('courses', [{ title: 'Python для анализа данных', org: 'Яндекс Практикум', year: 2025 }]);
  fill('skills', { hard: ['Python', 'SQL', 'Excel', 'Чат-боты', 'Нейросети (ChatGPT, GigaChat)'], soft: ['Обучаемость', 'Ответственность'] });
  fill('languages', [{ name: 'Русский', level: 'native' }, { name: 'Английский', level: 'B1' }]);
  fill('cases', [{ title: 'Хакатон IQarium', year: 2026, place: 'финал', result: 'Платформа «К делу»' }]);
  fill('experience', [{ company: 'Фриланс', role: 'Разработчик чат-ботов', from: '2025-03', to: null, text: 'Боты записи и ответов на частые вопросы для двух салонов' }]);
  const coffee = ownerOf['demo-biz-coffee'];
  const smm = openingOf['op-demo-3'];
  if (coffee && smm) Object.assign(hiring.invite(db, coffee, { resumeId: exResume.id, openingId: smm.id, message: 'Нам нравится ваш опыт с чат-ботами — поможете с отзывами и соцсетями?' }, newId), SC);
  // запись исполнителя для пилота и принятый пилот турбазы → помощник сам предложит добавить кейс в резюме
  const exEntry = { id: newId('ex'), userId: exUser.id, name: exUser.name, type: 'Молодой специалист', city: exUser.region || '', region: exUser.region || '', remote: true, about: 'Чат-боты и автоматизация заявок для малого бизнеса', tags: ['чат-бот', 'обработка заявок'], industries: ['туризм'], team: 1, priceFrom: 20000, rating: 0, reviews: 0, verified: false, responseHours: 12, ...SC };
  db.executors.push(exEntry);
  const camp = ownerOf['demo-biz-camp'];
  const pp = pilots.createPilot(db, newId, { diagnostic: null, executor: exEntry, amount: 30000, durationDays: 14, kpis: [{ name: 'Заявок на бронь без ответа за час', baseline: 30, target: 10, unit: '%' }], title: 'Чат-бот для бронирований турбазы' });
  Object.assign(pp, { ownerId: camp.id, clientName: camp.company, ...SC });
  pilots.transition(db, newId, pp, 'pay');
  pilots.transition(db, newId, pp, 'start');
  pilots.transition(db, newId, pp, 'submit', { kpiActuals: { 0: 6 }, report: 'Бот в Telegram и на сайте отвечает на вопросы о бронях и передаёт заявки администратору' });
  pilots.transition(db, newId, pp, 'accept', { stars: 5, review: 'Ночные заявки больше не теряются, бронирований стало больше' });
  for (const l of db.ledger.filter((x) => x.pilotId === pp.id)) l.showcase = true;
  for (const cs of db.cases.filter((x) => x.pilotId === pp.id)) cs.showcase = true;

  return {
    businesses: Object.keys(ownerOf).length,
    openings: Object.keys(openingOf).length,
    specialists: Object.keys(resumeOf).length,
    executors: Object.keys(exOf).length + 1,
    project: project.title,
    contest: `${c.title} (${c.status})`,
  };
}

(async () => {
  const db = store.get();
  if (args.includes('--remove')) {
    const r = remove(db);
    store.save();
    console.log(`Витрина убрана: аккаунтов ${r.users}, пилотов ${r.pilots}, конкурсов ${r.contests}`);
    return;
  }
  if (db.showcaseMeta) {
    console.log(`Витрина уже есть (с ${db.showcaseMeta.at}). Чтобы пересоздать: --remove, затем снова.`);
    return;
  }
  const bizEmail = arg('--business');
  const exEmail = arg('--executor');
  if (!bizEmail || !exEmail) throw new Error('Укажите --business <почта> и --executor <почта>');
  const r = await build(db, bizEmail, exEmail);
  store.save();
  console.log('Витрина создана:', JSON.stringify(r));
})().catch((e) => {
  console.error('Ошибка:', e.message);
  process.exit(1);
});
