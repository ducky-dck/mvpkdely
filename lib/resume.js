'use strict';
// Резюме исполнителя: 11 блоков (как в конструкторе резюме, плюс «Достижения»),
// нормализация ввода, полнота и рейтинг. Рейтинг считает код, не GigaChat.
const youth = require('./youth');

const BLOCKS = [
  { id: 'personal', title: 'Личные данные' },
  { id: 'about', title: 'О себе' },
  { id: 'contacts', title: 'Контакты' },
  { id: 'format', title: 'Желаемый формат работы' },
  { id: 'experience', title: 'Опыт работы и стажировки' },
  { id: 'cases', title: 'Кейс-чемпионаты и хакатоны' },
  { id: 'education', title: 'Образование' },
  { id: 'courses', title: 'Курсы' },
  { id: 'skills', title: 'Навыки' },
  { id: 'languages', title: 'Языки' },
  { id: 'achievements', title: 'Достижения' },
];
const BLOCK_IDS = new Set(BLOCKS.map((b) => b.id));

const WORKPLACE = ['office', 'remote', 'hybrid', 'any'];
const EMPLOYMENT = ['full', 'part', 'project', 'internship'];
const DEGREE = ['school', 'college', 'bachelor', 'specialist', 'master', 'phd', 'student'];
const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'native'];
const ACH_TYPES = ['diploma', 'certificate', 'internship', 'award', 'olympiad', 'other'];
const LIMITS = { about: 1200, list: 20, skills: 10 };

const str = (v, max = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const text = (v, max) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
const oneOf = (v, list, dflt = null) => (list.includes(v) ? v : dflt);
const year = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1950 && n <= 2100 ? n : null;
};
const month = (v) => (/^\d{4}-(0[1-9]|1[0-2])$/.test(String(v ?? '')) ? String(v) : null);
const list = (v, fn) => (Array.isArray(v) ? v.slice(0, LIMITS.list).map(fn).filter(Boolean) : []);
const uniq = (arr) => [...new Map(arr.map((s) => [s.toLowerCase(), s])).values()];

// Нормализация одного блока; лишние поля отбрасываются, длины ограничены.
const NORMALIZE = {
  personal: (v = {}) => ({
    firstName: str(v.firstName, 60),
    lastName: str(v.lastName, 60),
    position: str(v.position, 100),
    relocate: v.relocate === true,
  }),
  about: (v) => text(typeof v === 'string' ? v : v?.text, LIMITS.about),
  contacts: (v = {}) => ({
    phone: str(v.phone, 30).replace(/[^\d+()\-\s]/g, ''),
    email: str(v.email, 254),
    telegram: str(v.telegram, 40).replace(/^https?:\/\/t\.me\//, '@'),
  }),
  format: (v = {}) => ({
    workplace: oneOf(v.workplace, WORKPLACE),
    employment: oneOf(v.employment, EMPLOYMENT),
    salaryFrom: Number.isFinite(Number(v.salaryFrom)) && Number(v.salaryFrom) > 0 ? Math.min(Math.round(Number(v.salaryFrom)), 10_000_000) : null,
  }),
  experience: (v) =>
    list(v, (e) => {
      const x = { company: str(e?.company, 120), role: str(e?.role, 120), from: month(e?.from), to: month(e?.to), text: text(e?.text, 600) };
      return x.company || x.role ? x : null;
    }),
  cases: (v) =>
    list(v, (e) => {
      const x = { title: str(e?.title, 150), year: year(e?.year), place: str(e?.place, 60), result: text(e?.result, 300) };
      return x.title ? x : null;
    }),
  education: (v) =>
    list(v, (e) => {
      const x = { institution: str(e?.institution, 150), faculty: str(e?.faculty, 150), degree: oneOf(e?.degree, DEGREE), yearEnd: year(e?.yearEnd) };
      return x.institution ? x : null;
    }),
  courses: (v) =>
    list(v, (e) => {
      const x = { title: str(e?.title, 150), org: str(e?.org, 120), year: year(e?.year) };
      return x.title ? x : null;
    }),
  skills: (v = {}) => ({
    hard: uniq((Array.isArray(v.hard) ? v.hard : []).map((s) => str(s, 50)).filter(Boolean)).slice(0, LIMITS.skills),
    soft: uniq((Array.isArray(v.soft) ? v.soft : []).map((s) => str(s, 50)).filter(Boolean)).slice(0, LIMITS.skills),
  }),
  languages: (v) =>
    list(v, (e) => {
      const x = { name: str(e?.name, 40), level: oneOf(e?.level, LEVELS) };
      return x.name ? x : null;
    }),
  achievements: (v) =>
    list(v, (e) => {
      const x = {
        id: /^ach-[\w-]{4,40}$/.test(String(e?.id ?? '')) ? e.id : null,
        type: oneOf(e?.type, ACH_TYPES, 'other'),
        title: str(e?.title, 150),
        issuer: str(e?.issuer, 120),
        year: year(e?.year),
        fileId: /^file-[\w-]{4,40}$/.test(String(e?.fileId ?? '')) ? e.fileId : null,
      };
      return x.title ? x : null;
    }),
};

function ensure(db) {
  if (!Array.isArray(db.resumes)) db.resumes = [];
}

// Пустое резюме с тем, что уже известно о пользователе из регистрации.
function blank(user, newId, now = Date.now()) {
  const [firstName = '', ...rest] = String(user.name || '').trim().split(/\s+/);
  return {
    id: newId('res'),
    userId: user.id,
    personal: { firstName, lastName: rest.join(' '), position: '', relocate: false },
    about: '',
    contacts: { phone: '', email: user.email || '', telegram: '' },
    format: { workplace: null, employment: null, salaryFrom: null },
    experience: [],
    cases: [],
    education: [],
    courses: [],
    skills: { hard: [], soft: [] },
    languages: [],
    achievements: [],
    files: [], // загруженные документы: только метаданные, сами файлы — в каталоге данных
    visibility: { public: false, showContacts: false },
    filledFrom: {},
    createdAt: new Date(now).toISOString(),
    updatedAt: new Date(now).toISOString(),
  };
}

function getOrCreate(db, user, newId, now) {
  ensure(db);
  let r = db.resumes.find((x) => x.userId === user.id);
  if (!r) {
    r = blank(user, newId, now);
    db.resumes.push(r);
  }
  return r;
}

function saveBlock(resume, blockId, value, { source = 'manual', newId, now = Date.now() } = {}) {
  if (!BLOCK_IDS.has(blockId)) throw Object.assign(new Error('Неизвестный блок резюме'), { status: 400 });
  let v = NORMALIZE[blockId](value);
  if (blockId === 'achievements') {
    // документ можно приложить только из своих загруженных файлов
    const own = new Set((resume.files || []).map((f) => f.id));
    v = v.map((a) => ({ ...a, id: a.id || (newId ? newId('ach') : null), fileId: a.fileId && own.has(a.fileId) ? a.fileId : null }));
    // «Подтверждено платформой» ставит только сама платформа (lib/verified-case.js): из ввода пометку не берём,
    // а у уже подтверждённой записи (по id) сохраняем её вместе с KPI
    const platform = new Map((resume.achievements || []).filter((a) => a.verified === 'platform' && a.id).map((a) => [a.id, a]));
    v = v.map((a) => {
      const old = a.id && platform.get(a.id);
      return old ? { ...a, verified: 'platform', source: old.source, refId: old.refId, ...(old.pilotId ? { pilotId: old.pilotId } : {}), ...(old.clientId ? { clientId: old.clientId } : {}), kpis: old.kpis, link: old.link, verifiedAt: old.verifiedAt } : a;
    });
  }
  resume[blockId] = v;
  resume.filledFrom = { ...(resume.filledFrom || {}), [blockId]: source };
  resume.updatedAt = new Date(now).toISOString();
  return resume;
}

function setVisibility(resume, v = {}) {
  resume.visibility = { public: v.public === true, showContacts: v.public === true && v.showContacts === true };
  return resume;
}

// Заполнен ли блок — для счётчика «Резюме собрано на N%».
function isFilled(r, id) {
  switch (id) {
    case 'personal':
      return Boolean(r.personal?.firstName && r.personal?.position);
    case 'about':
      return (r.about || '').length >= 80;
    case 'contacts':
      return Boolean(r.contacts?.phone || r.contacts?.telegram) && Boolean(r.contacts?.email);
    case 'format':
      return Boolean(r.format?.workplace && r.format?.employment);
    case 'skills':
      return (r.skills?.hard?.length || 0) + (r.skills?.soft?.length || 0) >= 3;
    default:
      return Array.isArray(r[id]) && r[id].length > 0;
  }
}

function completeness(r) {
  const filled = BLOCKS.filter((b) => isFilled(r, b.id)).map((b) => b.id);
  return { filled, count: filled.length, total: BLOCKS.length, percent: Math.round((filled.length / BLOCKS.length) * 100) };
}

// ---------- рейтинг резюме (0–100) ----------
// Веса — по исследованию практики hh.ru, SuperJob, Хабр Карьеры и Changellenge (декабрь 2026):
// площадки веса не публикуют, это наша модель на основе их открытых механик.
// Молодых оцениваем по потенциалу и подтверждениям, опытных — по проверяемому результату.
// Фото, пол и возраст в балл не входят (ст. 3 и 64 ТК РФ); возраст определяет только группу сравнения.
const WEIGHTS = {
  young: { experience: 15, skills: 15, completeness: 15, confirmed: 12, cases: 12, education: 10, achievements: 8, freshness: 8, languages: 5 },
  experienced: { experience: 30, achievements: 20, confirmed: 15, skills: 12, completeness: 6, freshness: 6, languages: 5, education: 4, cases: 2 },
};
const FACTOR_TITLES = {
  experience: 'Опыт, стажировки, практика',
  skills: 'Навыки',
  completeness: 'Полнота резюме',
  confirmed: 'Подтверждения: платформа и документы',
  cases: 'Кейс-чемпионаты и хакатоны',
  education: 'Образование и курсы',
  achievements: 'Достижения',
  freshness: 'Свежесть резюме',
  languages: 'Языки',
};

const monthsBetween = (from, to, now) => {
  if (!from) return 0;
  const [fy, fm] = from.split('-').map(Number);
  const end = to || youth.todayMsk(now).slice(0, 7);
  const [ty, tm] = end.split('-').map(Number);
  return Math.max(0, (ty - fy) * 12 + (tm - fm) + 1);
};
const saturate = (x, half) => (x <= 0 ? 0 : x / (x + half)); // 0..1, половина при x = half

// Результат чемпионата: участие 1, полуфинал 2, финал 3, призовое место 4, победа 5 (как лестница Changellenge)
function caseLevel(place) {
  const p = String(place || '').toLowerCase();
  if (/(^|\s)1\s*место|победител|winner/.test(p)) return 5;
  if (/(2|3)\s*место|призер|призёр/.test(p)) return 4;
  if (/финал/.test(p) && !/полуфинал/.test(p)) return 3;
  if (/полуфинал|топ|top/.test(p)) return 2;
  return 1;
}

// Доли 0..1 по каждому фактору — общие для обеих групп, веса разные.
function factorShares(r, now) {
  const comp = completeness(r);
  const months = (r.experience || []).reduce((s, e) => s + monthsBetween(e.from, e.to, now), 0);
  const ach = r.achievements || [];
  const internships = ach.filter((a) => a.type === 'internship').length;
  const nowYear = Number(youth.todayMsk(now).slice(0, 4));
  const freshCourses = (r.courses || []).filter((c) => !c.year || c.year >= nowYear - 2).length;
  const hard = r.skills?.hard?.length || 0;
  const soft = r.skills?.soft?.length || 0;
  const langs = r.languages || [];
  const strong = langs.filter((l) => ['B2', 'C1', 'C2'].includes(l.level)).length;
  const ageDays = (now - Date.parse(r.updatedAt || 0)) / 86_400_000;
  const caseSum = (r.cases || []).reduce((s, c) => s + caseLevel(c.place), 0);
  // приёмка по KPI на платформе весит вдвое больше документа: результат проверен заказчиком и эскроу
  // подтверждённые кейсы считаем по разным заказчикам: десять пилотов у одного «друга» = один кейс
  const platformClients = new Set(ach.filter((a) => a.verified === 'platform').map((a) => a.clientId || a.refId || a.id)).size;
  const confirmed = platformClients * 2 + ach.filter((a) => a.fileId && a.verified !== 'platform').length + ach.filter((a) => a.type === 'certificate').length * 0.5;
  // базовые поля, на которые работодатель смотрит первым делом (у hh они дают половину шкалы)
  const base = ['personal', 'about', 'contacts', 'format'].filter((id) => isFilled(r, id)).length / 4;
  return {
    experience: saturate(months + internships * 3, 12),
    skills: Math.min(1, 0.75 * saturate(hard, 4) + 0.25 * saturate(soft, 3)),
    completeness: 0.6 * base + 0.4 * (comp.count / comp.total),
    confirmed: saturate(confirmed, 2),
    cases: saturate(caseSum, 4),
    education: Math.min(1, ((r.education || []).length ? 0.6 : 0) + 0.4 * saturate(freshCourses, 1.5)),
    achievements: saturate(ach.length, 3),
    // свежесть засчитываем только заполненному резюме: пустое «обновлённое» не должно расти
    freshness: (ageDays <= 14 ? 1 : ageDays <= 30 ? 0.6 : ageDays <= 90 ? 0.25 : 0) * Math.min(1, comp.count / 3),
    languages: langs.length ? Math.min(1, 0.4 + 0.6 * Math.min(1, strong)) : 0,
  };
}

function rating(r, user, now = Date.now()) {
  const group = youth.isYoung(user, now) ? 'young' : 'experienced';
  const w = WEIGHTS[group];
  const share = factorShares(r, now);
  const parts = {};
  for (const [k, weight] of Object.entries(w)) parts[k] = Math.round(weight * share[k]);
  const score = Math.min(100, Object.values(parts).reduce((s, x) => s + x, 0));

  // Подсказки: следующий шаг с ценой в баллах, сначала то, что даёт больше всего.
  const gain = (k, newShare) => Math.max(0, Math.round(w[k] * Math.min(1, newShare)) - parts[k]);
  const ach = r.achievements || [];
  const tips = [
    { k: 'experience', text: 'Опишите опыт: подработку, практику, стажировку, волонтёрство', when: share.experience < 0.5, to: Math.max(0.5, share.experience + 0.3) },
    { k: 'skills', text: 'Добавьте ключевые навыки — хотя бы 4 инструмента или метода', when: (r.skills?.hard?.length || 0) < 4, to: share.skills + 0.4 },
    { k: 'completeness', text: 'Заполните должность, «О себе», контакты и формат работы', when: share.completeness < 0.8, to: 0.9 },
    { k: 'confirmed', text: ach.length ? 'Приложите документ к достижению — подтверждённые весят больше' : 'Добавьте диплом или сертификат и приложите документ', when: share.confirmed < 0.5, to: share.confirmed + 0.33 },
    { k: 'cases', text: 'Укажите кейс-чемпионаты и хакатоны — финалы и призовые места ценятся выше', when: share.cases < 0.5, to: share.cases + 0.3 },
    { k: 'achievements', text: 'Добавьте достижения в цифрах: олимпиады, награды, проекты', when: share.achievements < 0.5, to: share.achievements + 0.25 },
    { k: 'education', text: 'Добавьте учёбу и свежие курсы', when: share.education < 0.6, to: share.education + 0.4 },
    { k: 'languages', text: 'Укажите языки и уровень', when: share.languages === 0, to: 0.4 },
    { k: 'freshness', text: 'Обновляйте резюме раз в две недели — свежие выше в подборках', when: share.freshness < 1 && completeness(r).count >= 3, to: 1 },
  ]
    .filter((t) => t.when && w[t.k])
    .map((t) => ({ text: t.text, plus: gain(t.k, t.to), factor: t.k }))
    .filter((t) => t.plus > 0)
    .sort((a, b) => b.plus - a.plus)
    .slice(0, 4);

  const breakdown = Object.entries(w).map(([k, max]) => ({ factor: k, title: FACTOR_TITLES[k], points: parts[k], max }));
  return { score, parts, breakdown, tips, group };
}

// Ответ клиенту: резюме + полнота + сведения из профиля. Рейтинг — только для системы
// (порядок в подборках), пользователю не показывается и в ответ не попадает.
function view(r, user, now = Date.now()) {
  return {
    resume: r,
    blocks: BLOCKS,
    completeness: completeness(r),
    profile: { birthDate: user.birthDate || null, age: youth.age(user, now), young: youth.isYoung(user, now), region: user.region || null, country: user.country || null },
  };
}

module.exports = { WEIGHTS, caseLevel, BLOCKS, WORKPLACE, EMPLOYMENT, DEGREE, LEVELS, ACH_TYPES, NORMALIZE, ensure, blank, getOrCreate, saveBlock, setVisibility, isFilled, completeness, rating, view };
