'use strict';
// Импорт резюме из документов: текст → блоки резюме.
// Контакты достаёт код (в GigaChat они не уходят), остальное раскладывает GigaChat;
// без него — простые правила (контакты, навыки, языки). Заполняем только пустое,
// списки дополняем без дублей; перед импортом сохраняем снимок для «Отменить».
const gigachat = require('./gigachat');
const resume = require('./resume');
const { POPULAR } = require('./resume-ai');

const PHONE_RE = /(?:\+7|\b8|\+375|\+77)[\s(-]*\d{3}[\s)-]*\d{3}[\s-]*\d{2}[\s-]*\d{2}\b/;
const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;
const TG_RE = /(?:t\.me\/|telegram[:\s]*@?|тг[:\s]*@?|@)([a-z][\w]{4,31})\b/i;

function extractContacts(text) {
  const phone = (text.match(PHONE_RE) || [])[0] || '';
  const email = (text.match(EMAIL_RE) || [])[0] || '';
  // первый ник, который не часть адреса почты (у «anna@example.com» перед @ стоит буква)
  const tgm = [...text.matchAll(new RegExp(TG_RE.source, 'gi'))].find((m) => !(m[0].startsWith('@') && /[\w.+-]/.test(text[m.index - 1] || '')));
  const telegram = tgm ? `@${tgm[1]}` : '';
  return { phone: phone.trim(), email: email.toLowerCase(), telegram };
}

// маска контактов и ФИО-подобной первой строки перед отправкой в GigaChat
const maskContacts = (t) =>
  String(t)
    .replace(new RegExp(EMAIL_RE.source, 'g'), '[почта]')
    .replace(new RegExp(PHONE_RE.source, 'g'), '[телефон]')
    .replace(/(t\.me\/|telegram[:\s]*@?|@)[a-z][\w]{4,31}/gi, '[telegram]');

const LANG_LEVEL = /\b(A1|A2|B1|B2|C1|C2)\b/i;
const LANGS = ['Английский', 'Немецкий', 'Французский', 'Испанский', 'Китайский', 'Казахский', 'Итальянский', 'Турецкий', 'Корейский', 'Японский', 'Арабский'];

function rulesParse(text) {
  const low = text.toLowerCase();
  const has = (s) => low.includes(s.toLowerCase().replace(/\s*\(.*\)$/, ''));
  const languages = LANGS.filter((l) => low.includes(l.toLowerCase().slice(0, -2))).map((name) => {
    const near = text.slice(Math.max(0, low.indexOf(name.toLowerCase().slice(0, -2))), low.indexOf(name.toLowerCase().slice(0, -2)) + 40);
    return { name, level: (near.match(LANG_LEVEL) || [])[1]?.toUpperCase() || null };
  });
  const pos = text.match(/(?:желаемая должность|должность|позиция)\s*[:—-]\s*([^\n.]{3,80})/i);
  return {
    position: pos ? pos[1].trim() : '',
    skills: { hard: POPULAR.hard.filter(has).slice(0, 10), soft: POPULAR.soft.filter(has).slice(0, 10) },
    languages,
  };
}

const SCHEMA_HINT =
  '{"position": "желаемая должность или пусто", "about": "2–4 предложения о человеке от первого лица, только по фактам из документов, или пусто", ' +
  '"experience": [{"company": "", "role": "", "from": "YYYY-MM или пусто", "to": "YYYY-MM или пусто если по сей день", "text": "что делал и результат"}], ' +
  '"education": [{"institution": "", "faculty": "", "degree": "school|college|bachelor|specialist|master|phd|student", "yearEnd": 2026}], ' +
  '"courses": [{"title": "", "org": "", "year": 2025}], ' +
  '"cases": [{"title": "кейс-чемпионат или хакатон", "year": 2025, "place": "участник|полуфинал|финал|2 место|победитель", "result": ""}], ' +
  '"achievements": [{"type": "diploma|certificate|internship|award|olympiad|other", "title": "", "issuer": "", "year": 2025, "doc": номер документа из заголовка}], ' +
  '"skills": {"hard": ["до 10"], "soft": ["до 6"]}, "languages": [{"name": "Английский", "level": "A1|A2|B1|B2|C1|C2|native"}]}';

async function aiParse(docsText) {
  const ai = await gigachat.chatJson(
    [
      {
        role: 'system',
        content:
          'Ты — карьерный помощник платформы «К делу». Тебе дали тексты документов человека: резюме, дипломы, сертификаты, справки о стажировках. ' +
          'Разложи факты по разделам резюме. Ничего не выдумывай: только то, что прямо есть в текстах. Дипломы, сертификаты, награды и олимпиады — в achievements ' +
          'с номером документа (doc), из которого взят факт. Даты — в формате YYYY-MM, если месяц неизвестен — YYYY-01. Ответ строго JSON без пояснений: ' +
          SCHEMA_HINT,
      },
      { role: 'user', content: maskContacts(docsText).slice(0, 14_000) },
    ],
    { temperature: 0.1, maxTokens: 2500, timeoutMs: 60_000 },
  );
  if (!ai || typeof ai !== 'object') throw new Error('GigaChat вернул не JSON');
  return ai;
}

const key = (o, fields) => fields.map((f) => String(o?.[f] ?? '').toLowerCase().replace(/\s+/g, ' ').trim()).join('|');
const LIST_KEYS = {
  experience: ['company', 'role'],
  education: ['institution'],
  courses: ['title'],
  cases: ['title'],
  achievements: ['title'],
  languages: ['name'],
};
const SNAP_BLOCKS = ['personal', 'about', 'contacts', 'experience', 'education', 'courses', 'cases', 'achievements', 'skills', 'languages'];

// Поправки к ответу модели кодом: тип достижения по названию, чемпионаты и хакатоны —
// в свой блок, единственный документ — источник всех достижений.
const CASE_RE = /чемпионат|cup\b|кубок|хакатон|hackathon|кейс/i;
function achType(title, given) {
  const t = String(title || '').toLowerCase();
  if (/олимпиад/.test(t)) return 'olympiad';
  if (/диплом/.test(t)) return 'diploma';
  if (/сертификат|certificate/.test(t)) return 'certificate';
  if (/стажир|практик|internship/.test(t)) return 'internship';
  if (/грамот|наград|медал|премия|лауреат/.test(t)) return 'award';
  return given && given !== 'other' ? given : 'other';
}
function casePlace(text) {
  const t = String(text || '').toLowerCase();
  if (/победител|1\s*место|первое место|winner/.test(t)) return 'победитель';
  const m = t.match(/([23])\s*место/);
  if (m) return `${m[1]} место`;
  if (/призёр|призер/.test(t)) return 'призёр';
  if (/полуфинал/.test(t)) return 'полуфинал';
  if (/финал/.test(t)) return 'финал';
  return 'участник';
}
function refine(parsed, docsCount) {
  const out = { ...parsed };
  const ach = Array.isArray(parsed.achievements) ? parsed.achievements : [];
  const cases = Array.isArray(parsed.cases) ? [...parsed.cases] : [];
  out.achievements = [];
  for (const a of ach) {
    const title = String(a?.title || '');
    if (CASE_RE.test(title) && !/олимпиад/i.test(title)) {
      cases.push({ title: title.replace(/\s*[—–-]\s*(полуфинал|финал|участник|призёр|призер|победитель|\d\s*место).*$/i, '').trim(), year: a.year, place: casePlace(title), result: '' });
      continue;
    }
    const doc = a?.doc ?? (docsCount === 1 ? 1 : undefined);
    out.achievements.push({ ...a, doc, type: achType(title, a?.type) });
  }
  out.cases = cases.map((c) => ({ ...c, place: c?.place || casePlace(c?.title) }));
  return out;
}

// Дополняем резюме найденным. docs — [{fileId}] по порядку номеров документов.
function merge(r, parsed, contacts, docs, newId) {
  const added = {};
  const count = (b, n) => n > 0 && (added[b] = (added[b] || 0) + n);
  const snapshot = JSON.parse(JSON.stringify(Object.fromEntries(SNAP_BLOCKS.map((b) => [b, r[b]]))));

  // личные данные и «о себе» — только если пусто
  const pos = String(parsed.position || '').trim();
  if (pos && !r.personal.position) {
    resume.saveBlock(r, 'personal', { ...r.personal, position: pos }, { source: 'docs' });
    count('personal', 1);
  }
  const about = String(parsed.about || '').trim();
  if (about.length > 40 && !(r.about || '').trim()) {
    resume.saveBlock(r, 'about', about, { source: 'docs' });
    count('about', 1);
  }
  const c = { ...r.contacts };
  let cn = 0;
  for (const k of ['phone', 'email', 'telegram']) if (!c[k] && contacts[k]) (c[k] = contacts[k]), cn++;
  if (cn) {
    resume.saveBlock(r, 'contacts', c, { source: 'docs' });
    count('contacts', cn);
  }

  parsed = refine(parsed, docs.length);
  for (const [block, fields] of Object.entries(LIST_KEYS)) {
    let incoming = Array.isArray(parsed[block]) ? parsed[block] : [];
    if (block === 'achievements') {
      incoming = incoming.map((a) => {
        const d = Number(a?.doc);
        const fileId = Number.isInteger(d) && d >= 1 && d <= docs.length ? docs[d - 1].fileId || null : null;
        return { ...a, fileId };
      });
    }
    const normalized = resume.NORMALIZE[block](incoming);
    const have = new Set((r[block] || []).map((x) => key(x, fields)));
    const fresh = normalized.filter((x) => {
      const k = key(x, fields);
      if (!k.replace(/\|/g, '') || have.has(k)) return false;
      have.add(k);
      return true;
    });
    if (fresh.length) {
      resume.saveBlock(r, block, [...(r[block] || []), ...fresh], { source: 'docs', newId });
      count(block, fresh.length);
    }
  }

  const sk = parsed.skills || {};
  const before = (r.skills.hard.length || 0) + (r.skills.soft.length || 0);
  resume.saveBlock(r, 'skills', { hard: [...r.skills.hard, ...(sk.hard || [])], soft: [...r.skills.soft, ...(sk.soft || [])] }, { source: r.filledFrom?.skills || 'docs' });
  count('skills', r.skills.hard.length + r.skills.soft.length - before);

  return { added, snapshot };
}

// texts: [{ title, text, fileId|null }]
async function importTexts(r, texts, newId) {
  const joined = texts.map((t, i) => `=== Документ ${i + 1}: ${t.title} ===\n${t.text}`).join('\n\n');
  const contacts = extractContacts(texts.map((t) => t.text).join('\n'));
  let parsed;
  let source = 'rules';
  if (gigachat.isEnabled()) {
    try {
      parsed = await aiParse(joined);
      source = 'gigachat';
    } catch (e) {
      console.warn('[import] GigaChat:', e.message);
    }
  }
  if (!parsed) parsed = rulesParse(joined);
  const { added, snapshot } = merge(r, parsed, contacts, texts, newId);
  r.importUndo = { at: new Date().toISOString(), snapshot };
  return { added, source };
}

function undo(r) {
  if (!r.importUndo) throw Object.assign(new Error('Нечего отменять'), { status: 409 });
  Object.assign(r, JSON.parse(JSON.stringify(r.importUndo.snapshot)));
  delete r.importUndo;
  r.updatedAt = new Date().toISOString();
  return r;
}

module.exports = { extractContacts, maskContacts, rulesParse, merge, importTexts, undo };
