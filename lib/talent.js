'use strict';
// Подбор «резюме ↔ вакансия». Процент совпадения считает код (навыки, роль, формат, регион,
// тип с учётом возраста, оплата, рейтинг резюме); GigaChat переписывает причины для лучших
// кандидатов человеческим языком. Без GigaChat — причины из кода.
const llm = require('./ai');
const youth = require('./youth');
const resume = require('./resume');
const hiring = require('./hiring');
const roles = require('./roles');

const low = (s) => String(s || '').toLowerCase().replace(/ё/g, 'е');
// грубая основа слова: первые 5 букв — хватает, чтобы «аналитик» ≈ «аналитика»
const stems = (text) => new Set(low(text).split(/[^a-zа-я0-9+#]+/i).filter((w) => w.length >= 4).map((w) => w.slice(0, 5)));
const STOP = new Set(['стаже', 'работ', 'помощ', 'специ', 'младш', 'junio', 'задач', 'компа', 'клиен']);

// Кандидат = резюме + данные человека (у демо-резюме — встроенный профиль).
function candidateUser(db, r) {
  if (r.demo) return { id: r.userId, role: 'executor', ...r.demoProfile };
  return (db.users || []).find((u) => u.id === r.userId) || null;
}

// В подбор попадают резюме с должностью и хотя бы тремя заполненными блоками.
function pool(db) {
  return (db.resumes || [])
    .map((r) => ({ r, u: candidateUser(db, r) }))
    // роль исполнителя могла быть открыта переключением: резюме остаётся в подборе и пока человек в роли бизнеса
    .filter(({ r, u }) => u && roles.hasRole(u, 'executor') && r.personal?.position && resume.completeness(r).count >= 3);
}

function skillHit(need, have) {
  const n = low(need);
  return have.some((h) => {
    const x = low(h);
    return x === n || (n.length >= 3 && (x.includes(n) || n.includes(x)));
  });
}

function scoreMatch(o, r, u, now = Date.now()) {
  const reasons = [];
  const gaps = [];
  const have = [...(r.skills?.hard || []), ...(r.skills?.soft || [])];
  const need = o.skills || [];
  const matched = need.filter((s) => skillHit(s, have));
  const missing = need.filter((s) => !skillHit(s, have));
  let score = need.length ? 40 * (matched.length / need.length) : 20;
  if (matched.length) reasons.push(`Навыки: ${matched.slice(0, 3).join(', ')}`);
  if (missing.length) gaps.push(`Нет в резюме: ${missing.slice(0, 2).join(', ')}`);

  // роль: слова названия и задач против должности, опыта и «о себе»
  const want = [...stems(`${o.title} ${(o.tasks || []).join(' ')}`)].filter((s) => !STOP.has(s));
  const got = stems(`${r.personal?.position} ${(r.experience || []).map((e) => `${e.role} ${e.text}`).join(' ')} ${r.about} ${(r.cases || []).map((c) => c.title).join(' ')}`);
  const roleHits = want.filter((s) => got.has(s)).length;
  const roleShare = want.length ? Math.min(1, roleHits / Math.min(3, want.length)) : 0;
  score += 20 * roleShare;
  if (roleShare >= 0.6) reasons.push(`Опыт и цели близки к задаче «${o.title}»`);

  // формат и регион
  const wp = r.format?.workplace;
  const fmtOk = !wp || wp === 'any' || o.workplace === 'any' || wp === o.workplace || (wp === 'hybrid' && o.workplace !== 'remote') || (o.workplace === 'hybrid' && wp !== 'remote');
  score += fmtOk ? 10 : 2;
  if (!fmtOk) gaps.push('Другой формат работы');
  const remote = o.workplace === 'remote' || wp === 'remote';
  const sameRegion = Boolean(o.region && u.region && o.region === u.region);
  if (sameRegion) reasons.push(`Тот же регион: ${u.region}`);
  score += sameRegion || remote ? 10 : r.personal?.relocate ? 6 : 1;
  if (!sameRegion && !remote && !r.personal?.relocate && o.region) gaps.push(`Живёт в другом регионе (${u.region || 'не указан'})`);

  // тип с учётом возраста: молодым — стажировки, опытным — вакансии
  const young = youth.isYoung(u, now);
  if (o.type === 'internship') {
    score += young ? 10 : 3;
    if (young && o.paid) reasons.push(`Оплачиваемая стажировка${o.mentor ? ' с наставником' : ''} — для молодого специалиста`);
  } else {
    score += young ? 5 : 10;
  }

  // оплата
  const want$ = r.format?.salaryFrom;
  const top = o.pay?.to || o.pay?.from;
  if (!want$) score += 3;
  else if (top && want$ <= top) {
    score += 5;
  } else if (top) {
    gaps.push(`Ждёт от ${want$.toLocaleString('ru-RU')} ₽`);
  } else if (!o.paid) {
    gaps.push('Ждёт оплату, а стажировка неоплачиваемая');
  }

  const rt = resume.rating(r, u, now);
  score += 5 * (rt.score / 100);
  return { score: Math.max(0, Math.min(100, Math.round(score))), reasons, gaps, rating: rt.score, young };
}

const yearsWord = (n) => {
  const d = n % 10;
  const h = n % 100;
  return `${n} ${d === 1 && h !== 11 ? 'год' : d >= 2 && d <= 4 && (h < 12 || h > 14) ? 'года' : 'лет'}`;
};

// Карточка кандидата для бизнеса: без контактов, пока их не разрешили.
function candidateCard(db, r, u, businessId, m) {
  const showContacts = !r.demo && hiring.contactsVisible(db, r, businessId);
  const last = r.personal?.lastName ? ` ${r.personal.lastName[0]}.` : '';
  const age = youth.age(u);
  const inv = (db.invitations || []).filter((i) => i.businessId === businessId && i.resumeId === r.id).pop();
  return {
    resumeId: r.id,
    name: `${r.personal?.firstName || 'Кандидат'}${last}`,
    position: r.personal?.position || '',
    age: age !== null ? yearsWord(age) : null,
    young: youth.isYoung(u),
    region: u.region || '',
    relocate: r.personal?.relocate === true,
    about: String(r.about || '').slice(0, 280),
    skills: [...(r.skills?.hard || []), ...(r.skills?.soft || [])].slice(0, 8),
    experience: (r.experience || []).slice(0, 2).map((e) => [e.role, e.company].filter(Boolean).join(', ')),
    achievements: (r.achievements || []).length,
    confirmed: (r.achievements || []).filter((a) => a.fileId || a.verified === 'platform').length, // документом или платформой
    cases: (r.cases || []).slice(0, 2).map((c) => [c.title, c.place].filter(Boolean).join(' — ')),
    contacts: showContacts ? r.contacts : null,
    demo: r.demo === true,
    invitation: inv ? { id: inv.id, from: inv.from, status: inv.status } : null,
    fav: (db.favorites || []).some((f) => f.userId === businessId && f.id === r.id),
    ...(m ? { score: m.score, reasons: m.reasons, gaps: m.gaps } : {}), // рейтинг резюме — только для сортировки
  };
}

// GigaChat: по одному предложению «почему подходит» для лучших кандидатов.
async function explain(o, list) {
  if (!llm.isEnabled() || !list.length) return { list, source: 'rules' };
  try {
    const ai = await llm.chatJson(
      [
        {
          role: 'system',
          content:
            'Ты — HR-помощник. Для каждого кандидата напиши одно короткое предложение (до 160 знаков), почему он подходит под вакансию и что уточнить на собеседовании. ' +
            'Опирайся только на данные. Ответ строго JSON-массив: [{"id": "...", "why": "..."}]',
        },
        {
          role: 'user',
          content: hiring.mask(
            `Вакансия: ${o.title}; задачи: ${(o.tasks || []).join('; ')}; навыки: ${(o.skills || []).join(', ')}\n` +
              list
                .map((c) => `id=${c.resumeId}: ${c.position}; навыки: ${c.skills.join(', ')}; опыт: ${c.experience.join('; ') || 'нет'}; о себе: ${c.about.slice(0, 160)}`)
                .join('\n'),
          ),
        },
      ],
      { temperature: 0.3, maxTokens: 900 },
    );
    const byId = new Map((Array.isArray(ai) ? ai : []).map((x) => [String(x?.id), String(x?.why || '').trim().slice(0, 200)]));
    return { list: list.map((c) => (byId.get(c.resumeId) ? { ...c, why: byId.get(c.resumeId) } : c)), source: 'gigachat' };
  } catch (e) {
    console.warn('[talent] explain:', e.message);
    return { list, source: 'rules' };
  }
}

// Резюме под вакансию (для бизнеса).
async function matchResumes(db, o, businessId, { limit = 12, now = Date.now(), withAi = true } = {}) {
  const ranked = pool(db)
    .filter(({ r }) => r.userId !== businessId)
    .map(({ r, u }) => ({ r, u, m: scoreMatch(o, r, u, now) }))
    .filter((x) => x.m.score >= 25)
    .sort((a, b) => b.m.score - a.m.score || b.m.rating - a.m.rating)
    .slice(0, limit)
    .map(({ r, u, m }) => candidateCard(db, r, u, businessId, m));
  if (!withAi) return { candidates: ranked, source: 'rules' };
  const top = ranked.slice(0, 5);
  const ex = await explain(o, top);
  return { candidates: [...ex.list, ...ranked.slice(5)], source: ex.source };
}

// Лента вакансий и стажировок для специалиста. Молодым — сначала оплачиваемые стажировки.
function matchOpenings(db, r, u, now = Date.now()) {
  const young = youth.isYoung(u, now);
  const typeRank = (o) => (young ? (o.type === 'internship' ? (o.paid ? 0 : 1) : 2) : o.type === 'vacancy' ? 0 : 1);
  const mine = new Map((db.invitations || []).filter((i) => i.resumeId === r.id).map((i) => [i.openingId, i]));
  return (db.openings || [])
    .filter((o) => o.status === 'published' && o.ownerId !== u.id)
    .map((o) => {
      const m = scoreMatch(o, r, u, now);
      const inv = mine.get(o.id);
      const fav = (db.favorites || []).some((f) => f.userId === u.id && f.id === o.id);
      return { ...publicOpening(o), score: m.score, reasons: m.reasons, gaps: m.gaps, fav, applied: inv ? { from: inv.from, status: inv.status } : null };
    })
    .sort((a, b) => typeRank(a) - typeRank(b) || b.score - a.score);
}

function publicOpening(o) {
  const { ownerId, ...rest } = o;
  return { ...rest, demo: String(ownerId).startsWith('demo-') };
}

module.exports = { pool, candidateUser, scoreMatch, candidateCard, explain, matchResumes, matchOpenings, publicOpening, yearsWord };
