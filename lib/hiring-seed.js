'use strict';
// Демо-данные раздела «Молодые специалисты»: анкеты бизнесов, вакансии и стажировки,
// резюме кандидатов. Все id начинаются с demo — по ним сброс отличает демо от данных людей.

const T = '2026-12-01T10:00:00.000Z';

const BUSINESSES = [
  { userId: 'demo-biz-bakery', company: 'Хлебный двор', industry: 'Пекарня', region: 'Краснодарский край', size: '16-50', level: 3, systems: ['iiko', 'Excel'], needs: ['Отчёты по продажам и списаниям', 'Соцсети и отзывы'], canHostInterns: true, mentor: true, payBand: 'mid', workplace: 'office', flags: ['берёт стажёров', 'есть наставник', 'платит стажёрам'], summary: 'Сеть пекарен в Краснодаре: учёт в iiko и таблицах. Нужны люди на аналитику продаж и соцсети.' },
  { userId: 'demo-biz-coffee', company: 'Кофейня «Зерно»', industry: 'Общепит', region: 'Краснодарский край', size: '6-15', level: 2, systems: ['Google Таблицы'], needs: ['Вести соцсети', 'Отвечать на отзывы'], canHostInterns: true, mentor: false, payBand: 'low', workplace: 'hybrid', flags: ['берёт стажёров', 'платит стажёрам'], summary: 'Две кофейни, учёт в таблицах. Ищут молодого SMM-специалиста.' },
  { userId: 'demo-biz-auto', company: 'Автосервис «Мотор»', industry: 'Автосервис', region: 'Ростовская область', size: '6-15', level: 2, systems: ['Excel', 'WhatsApp'], needs: ['Обрабатывать заявки', 'Вести клиентов в CRM'], canHostInterns: true, mentor: true, payBand: 'mid', workplace: 'office', flags: ['берёт стажёров', 'есть наставник'], summary: 'Автосервис в Ростове: заявки теряются в мессенджерах. Нужен человек на работу с клиентами и CRM.' },
  { userId: 'demo-biz-camp', company: 'Турбаза «Лесная»', industry: 'Туризм', region: 'Республика Адыгея', size: '16-50', level: 3, systems: ['Битрикс24', 'Excel', 'Tilda'], needs: ['Обновить сайт', 'Автоматизировать бронирования'], canHostInterns: true, mentor: false, payBand: 'none', workplace: 'remote', flags: ['берёт стажёров', 'удалённо'], summary: 'Турбаза в горах: бронирования в Битрикс24, сайт на Tilda. Нужна помощь с сайтом и автоматизацией.' },
  { userId: 'demo-biz-school', company: 'Онлайн-школа «Шаг»', industry: 'Образование', region: 'Москва', size: '16-50', level: 4, systems: ['amoCRM', 'GetCourse', 'Google Таблицы', 'Power BI'], needs: ['Аналитика продаж курсов', 'Чат-бот для учеников'], canHostInterns: true, mentor: true, payBand: 'high', workplace: 'remote', flags: ['берёт стажёров', 'есть наставник', 'платит стажёрам', 'удалённо'], summary: 'Онлайн-школа программирования для подростков. Ищут аналитика и разработчика чат-ботов.' },
];

const OPENINGS = [
  { id: 'op-demo-1', owner: 'demo-biz-bakery', type: 'internship', paid: true, pay: { from: 25000, to: 35000 }, title: 'Стажёр-аналитик продаж', tasks: ['Собирать отчёты по продажам и списаниям из iiko', 'Искать, какие позиции не окупаются', 'Готовить сводку для управляющего раз в неделю'], skills: ['Excel', 'Google Таблицы', 'Аналитика данных', 'SQL'], workplace: 'office', durationWeeks: 12, mentor: true, hireAfter: true },
  { id: 'op-demo-2', owner: 'demo-biz-bakery', type: 'vacancy', paid: true, pay: { from: 60000, to: 80000 }, title: 'Маркетолог сети пекарен', tasks: ['Вести продвижение сети', 'Запускать акции и считать их эффект'], skills: ['Таргетированная реклама', 'SMM', 'Аналитика данных', 'Копирайтинг'], workplace: 'office', durationWeeks: null, mentor: false, hireAfter: false },
  { id: 'op-demo-3', owner: 'demo-biz-coffee', type: 'internship', paid: true, pay: { from: 15000, to: 20000 }, title: 'Стажёр по SMM и контенту', tasks: ['Вести соцсети кофейни', 'Отвечать на отзывы на картах', 'Снимать короткие видео'], skills: ['SMM', 'Ведение соцсетей', 'Копирайтинг', 'Canva'], workplace: 'hybrid', durationWeeks: 8, mentor: false, hireAfter: true },
  { id: 'op-demo-4', owner: 'demo-biz-auto', type: 'internship', paid: true, pay: { from: 25000, to: 30000 }, title: 'Стажёр — менеджер по работе с клиентами', tasks: ['Принимать заявки из мессенджеров', 'Записывать клиентов и вести их в CRM', 'Напоминать о ТО'], skills: ['Работа с CRM', 'Продажи', 'Коммуникабельность', 'amoCRM'], workplace: 'office', durationWeeks: 8, mentor: true, hireAfter: true },
  { id: 'op-demo-5', owner: 'demo-biz-camp', type: 'internship', paid: false, pay: null, title: 'Стажёр — веб-разработчик на Tilda', tasks: ['Обновить сайт турбазы', 'Сделать страницу бронирования', 'Подключить онлайн-оплату'], skills: ['Tilda', 'Figma', 'HTML/CSS'], workplace: 'remote', durationWeeks: 6, mentor: false, hireAfter: false },
  { id: 'op-demo-6', owner: 'demo-biz-camp', type: 'internship', paid: false, pay: null, title: 'Стажёр по автоматизации бронирований', tasks: ['Настроить автоответы в Битрикс24', 'Сделать чат-бота для бронирования'], skills: ['Битрикс24', 'Чат-боты', 'Нейросети (ChatGPT, GigaChat)'], workplace: 'remote', durationWeeks: 8, mentor: false, hireAfter: false },
  { id: 'op-demo-7', owner: 'demo-biz-school', type: 'internship', paid: true, pay: { from: 40000, to: 50000 }, title: 'Стажёр-аналитик данных', tasks: ['Считать воронку продаж курсов', 'Строить дашборды в Power BI', 'Искать, где отваливаются ученики'], skills: ['SQL', 'Python', 'Power BI', 'Excel', 'Аналитика данных'], workplace: 'remote', durationWeeks: 12, mentor: true, hireAfter: true },
  { id: 'op-demo-8', owner: 'demo-biz-school', type: 'vacancy', paid: true, pay: { from: 90000, to: 130000 }, title: 'Python-разработчик чат-ботов', tasks: ['Разработать бота поддержки учеников', 'Подключить GigaChat для ответов'], skills: ['Python', 'Чат-боты', 'Нейросети (ChatGPT, GigaChat)', 'SQL'], workplace: 'remote', durationWeeks: null, mentor: false, hireAfter: false },
];

const R = (id, demoProfile, data) => ({
  id: `res-demo-${id}`,
  userId: `demo-usr-${id}`,
  demo: true,
  demoProfile,
  personal: { firstName: demoProfile.name.split(' ')[0], lastName: demoProfile.name.split(' ')[1] || '', position: data.position, relocate: data.relocate === true },
  about: data.about,
  contacts: { phone: '', email: '', telegram: '' },
  format: data.format,
  experience: data.experience || [],
  cases: data.cases || [],
  education: data.education || [],
  courses: data.courses || [],
  skills: data.skills,
  languages: data.languages || [{ name: 'Русский', level: 'native' }],
  achievements: data.achievements || [],
  visibility: { public: true, showContacts: false },
  filledFrom: {},
  createdAt: T,
  updatedAt: T,
});

const RESUMES = [
  R(1, { name: 'Алина Ковалёва', birthDate: '2004-04-12', region: 'Краснодарский край' }, {
    position: 'Стажёр-аналитик',
    about: 'Учусь на прикладной информатике, люблю находить закономерности в данных. Сделала дашборд продаж для студенческой кофейни, считала выручку по часам.',
    format: { workplace: 'hybrid', employment: 'internship', salaryFrom: 25000 },
    experience: [{ company: 'Студенческая кофейня', role: 'Бариста', from: '2024-09', to: null, text: 'Вела таблицу остатков и выручки, предложила убрать две убыточные позиции' }],
    education: [{ institution: 'КубГУ', faculty: 'Прикладная информатика', degree: 'student', yearEnd: 2026 }],
    courses: [{ title: 'Аналитик данных', org: 'Яндекс Практикум', year: 2025 }],
    cases: [{ title: 'Changellenge Cup', year: 2025, place: 'полуфинал', result: 'Модель ценообразования для сети кофеен' }],
    skills: { hard: ['Excel', 'Google Таблицы', 'SQL', 'Python'], soft: ['Аналитическое мышление', 'Внимание к деталям'] },
    languages: [{ name: 'Русский', level: 'native' }, { name: 'Английский', level: 'B2' }],
    achievements: [{ id: 'ach-demo-1', type: 'certificate', title: 'Сертификат «Аналитик данных»', issuer: 'Яндекс Практикум', year: 2025, fileId: 'file-demo-1' }],
  }),
  R(2, { name: 'Даниил Орлов', birthDate: '2005-11-03', region: 'Краснодарский край' }, {
    position: 'SMM-специалист',
    about: 'Веду два городских паблика, умею снимать и монтировать короткие видео. Хочу прокачать продвижение малого бизнеса.',
    format: { workplace: 'any', employment: 'internship', salaryFrom: 15000 },
    experience: [{ company: 'Паблик «Краснодар сегодня»', role: 'Контент-менеджер', from: '2024-03', to: null, text: 'Рост подписчиков с 3 до 11 тысяч за год' }],
    education: [{ institution: 'Краснодарский колледж', faculty: 'Реклама', degree: 'college', yearEnd: 2025 }],
    skills: { hard: ['SMM', 'Ведение соцсетей', 'Копирайтинг', 'Canva', 'Монтаж видео'], soft: ['Креативность', 'Коммуникабельность'] },
  }),
  R(3, { name: 'Екатерина Смирнова', birthDate: '2003-07-21', region: 'Ростовская область' }, {
    position: 'Менеджер по работе с клиентами',
    about: 'Два года подрабатывала администратором в салоне: запись, напоминания, CRM. Нравится, когда у клиента всё понятно и вовремя.',
    format: { workplace: 'office', employment: 'internship', salaryFrom: 25000 },
    experience: [{ company: 'Салон «Лаванда»', role: 'Администратор', from: '2023-06', to: '2025-08', text: 'Вела запись в CRM, сократила неявки напоминаниями' }],
    education: [{ institution: 'ЮФУ', faculty: 'Менеджмент', degree: 'bachelor', yearEnd: 2025 }],
    skills: { hard: ['Работа с CRM', 'amoCRM', 'Продажи', 'Excel'], soft: ['Коммуникабельность', 'Клиентоориентированность', 'Ответственность'] },
    achievements: [{ id: 'ach-demo-2', type: 'internship', title: 'Практика в отделе продаж', issuer: 'Ростелеком', year: 2024 }],
  }),
  R(4, { name: 'Тимур Ахметов', birthDate: '2004-01-30', region: 'Алматы' }, {
    position: 'Python-разработчик (junior)',
    about: 'Пишу ботов на Python, участвовал в хакатонах. Сделал бота записи для спортзала с подключением нейросети.',
    format: { workplace: 'remote', employment: 'internship', salaryFrom: 40000 },
    experience: [{ company: 'Фриланс', role: 'Разработчик чат-ботов', from: '2024-01', to: null, text: '5 ботов для малого бизнеса' }],
    education: [{ institution: 'КазНУ', faculty: 'Информационные системы', degree: 'student', yearEnd: 2026 }],
    cases: [{ title: 'Хакатон Digital Almaty', year: 2025, place: '2 место', result: 'Бот для записи к врачу' }],
    skills: { hard: ['Python', 'Чат-боты', 'SQL', 'Нейросети (ChatGPT, GigaChat)', 'Git'], soft: ['Самостоятельность', 'Обучаемость'] },
    languages: [{ name: 'Русский', level: 'native' }, { name: 'Казахский', level: 'native' }, { name: 'Английский', level: 'B2' }],
  }),
  R(5, { name: 'Полина Ли', birthDate: '2006-02-14', region: 'Республика Адыгея' }, {
    position: 'Веб-дизайнер',
    about: 'Собираю сайты на Tilda и рисую макеты в Figma. Сделала сайты для двух гостевых домов.',
    format: { workplace: 'remote', employment: 'project', salaryFrom: null },
    experience: [{ company: 'Гостевой дом «Горы»', role: 'Веб-дизайнер', from: '2025-05', to: '2025-07', text: 'Сайт с онлайн-бронированием' }],
    skills: { hard: ['Tilda', 'Figma', 'HTML/CSS'], soft: ['Внимание к деталям'] },
  }),
  R(6, { name: 'Сергей Волков', birthDate: '1994-09-09', region: 'Москва' }, {
    position: 'Аналитик данных',
    about: 'Пять лет в аналитике ритейла и онлайн-образования. Строю воронки, дашборды и прогнозы спроса.',
    format: { workplace: 'remote', employment: 'full', salaryFrom: 150000 },
    experience: [{ company: 'Сеть «Продмаг»', role: 'Аналитик данных', from: '2020-02', to: '2025-06', text: 'Прогноз спроса, снизили списания на 12%' }],
    education: [{ institution: 'НИУ ВШЭ', faculty: 'Бизнес-информатика', degree: 'master', yearEnd: 2019 }],
    skills: { hard: ['SQL', 'Python', 'Power BI', 'Excel', 'Аналитика данных'], soft: ['Аналитическое мышление'] },
    languages: [{ name: 'Русский', level: 'native' }, { name: 'Английский', level: 'C1' }],
  }),
];

function seedInto(db) {
  for (const k of ['businessProfiles', 'openings', 'resumes', 'invitations']) if (!Array.isArray(db[k])) db[k] = [];
  for (const b of BUSINESSES) if (!db.businessProfiles.some((p) => p.userId === b.userId)) db.businessProfiles.push({ ...b, about: '', source: 'rules', demo: true, updatedAt: T });
  for (const o of OPENINGS) {
    if (db.openings.some((x) => x.id === o.id)) continue;
    const b = BUSINESSES.find((x) => x.userId === o.owner);
    const { owner, ...rest } = o;
    db.openings.push({ ...rest, ownerId: owner, company: b.company, region: b.region, industry: b.industry, youthFriendly: o.type === 'internship', status: 'published', source: 'manual', demo: true, createdAt: T });
  }
  for (const r of RESUMES) if (!db.resumes.some((x) => x.id === r.id)) db.resumes.push(JSON.parse(JSON.stringify(r)));
  return db;
}

module.exports = { seedInto, BUSINESSES, OPENINGS, RESUMES };
