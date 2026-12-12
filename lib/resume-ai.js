'use strict';
// ИИ-помощник резюме: «О себе» в коротком диалоге и подсказки навыков.
// GigaChat только формулирует текст; без него — шаблоны по правилам.
// В GigaChat не уходят контакты и фамилия: только имя, должность, опыт, учёба, навыки.
const gigachat = require('./gigachat');

const POPULAR = {
  hard: ['Excel', 'Google Таблицы', 'SQL', 'Python', 'Power BI', '1С', 'Figma', 'Битрикс24', 'amoCRM', 'iiko', 'Нейросети (ChatGPT, GigaChat)', 'Таргетированная реклама', 'SMM', 'Копирайтинг', 'Аналитика данных', 'Ведение соцсетей', 'Бухгалтерский учёт', 'Продажи', 'Работа с CRM', 'Tilda'],
  soft: ['Работа в команде', 'Коммуникабельность', 'Ответственность', 'Тайм-менеджмент', 'Аналитическое мышление', 'Обучаемость', 'Самостоятельность', 'Внимание к деталям', 'Инициативность', 'Клиентоориентированность', 'Решение проблем', 'Публичные выступления'],
};

const MAX_TURNS = 3; // помощник задаёт не больше 2–3 вопросов, потом пишет текст

// Сжатая выжимка резюме для подсказки — без контактов и фамилии.
function brief(r) {
  const lines = [];
  if (r.personal?.firstName) lines.push(`Имя: ${r.personal.firstName}`);
  if (r.personal?.position) lines.push(`Желаемая должность: ${r.personal.position}`);
  for (const e of r.experience || []) lines.push(`Опыт: ${[e.role, e.company].filter(Boolean).join(', ')}${e.text ? ` — ${e.text.slice(0, 200)}` : ''}`);
  for (const e of r.education || []) lines.push(`Учёба: ${[e.institution, e.faculty].filter(Boolean).join(', ')}${e.yearEnd ? `, ${e.yearEnd}` : ''}`);
  for (const c of r.cases || []) lines.push(`Чемпионат/хакатон: ${c.title}${c.place ? `, ${c.place}` : ''}`);
  for (const a of r.achievements || []) lines.push(`Достижение: ${a.title}`);
  const sk = [...(r.skills?.hard || []), ...(r.skills?.soft || [])];
  if (sk.length) lines.push(`Навыки: ${sk.join(', ')}`);
  return lines.join('\n') || 'Резюме пока почти пустое.';
}

// маскируем телефоны и почты, если пользователь вписал их в ответ
const mask = (s) => String(s ?? '').replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[почта]').replace(/\+?\d[\d\s()-]{8,}\d/g, '[телефон]').slice(0, 800);

const FIRST_QUESTION = 'Соберём «О себе»: направление, сильные стороны и короткое подтверждение опыта. В какой сфере вы хотите работать и что у вас получается особенно хорошо — например, считать и анализировать, общаться с людьми, придумывать контент или организовывать?';

// Офлайн: собираем текст из блоков резюме и ответов.
function offlineAbout(r, answers) {
  const p = [];
  const pos = r.personal?.position;
  p.push(pos ? `Хочу развиваться в направлении «${pos}».` : 'Ищу задачи, где смогу быстро приносить пользу и расти.');
  // ответы — отдельными предложениями: с заглавной буквы и с точкой в конце
  const sentence = (t) => {
    t = t.replace(/\s+/g, ' ').trim();
    if (!t) return '';
    t = t[0].toUpperCase() + t.slice(1);
    return /[.!?…]$/.test(t) ? t : t + '.';
  };
  if (answers.length) p.push(answers.map(sentence).filter(Boolean).join(' '));
  const exp = (r.experience || [])[0];
  if (exp) p.push(`Есть опыт: ${[exp.role, exp.company].filter(Boolean).join(' в ')}.`);
  const edu = (r.education || [])[0];
  if (edu) p.push(`Образование: ${[edu.institution, edu.faculty].filter(Boolean).join(', ')}.`);
  const hard = (r.skills?.hard || []).slice(0, 5);
  if (hard.length) p.push(`Инструменты: ${hard.join(', ')}.`);
  return p.join(' ').slice(0, 1200);
}

// Один шаг диалога «О себе». history — [{role:'assistant'|'user', text}].
// Возвращает { question } или { text } (готовый черновик).
async function aboutStep(r, history = []) {
  const clean = (Array.isArray(history) ? history : [])
    .slice(-8)
    .map((m) => ({ role: m?.role === 'user' ? 'user' : 'assistant', text: mask(m?.text) }))
    .filter((m) => m.text);
  const answers = clean.filter((m) => m.role === 'user').map((m) => m.text);
  if (!answers.length) return { question: FIRST_QUESTION, source: 'rules' };
  const done = answers.length >= MAX_TURNS;

  if (gigachat.isEnabled()) {
    try {
      const sys =
        'Ты — карьерный помощник платформы «К делу» для молодых специалистов. Помогаешь написать раздел резюме «О себе». ' +
        'Пиши по-русски, просто и конкретно, без канцелярита и без выдуманных фактов — только то, что есть в резюме и ответах. ' +
        'Ответь строго JSON: {"question": "..."} — если нужен ещё один короткий вопрос (максимум один вопрос за раз), ' +
        'или {"text": "..."} — готовый текст «О себе» от первого лица, 3–5 предложений, не длиннее 900 знаков.' +
        (done ? ' Вопросов больше не задавай — верни text.' : '');
      const msgs = [
        { role: 'system', content: sys },
        { role: 'user', content: `Данные резюме:\n${brief(r)}` },
        ...clean.map((m) => ({ role: m.role, content: m.text })),
      ];
      const ai = await gigachat.chatJson(msgs, { temperature: 0.5, maxTokens: 700 });
      if (!done && typeof ai?.question === 'string' && ai.question.trim()) return { question: ai.question.trim().slice(0, 400), source: 'gigachat' };
      if (typeof ai?.text === 'string' && ai.text.trim().length > 40) return { text: ai.text.trim().slice(0, 1200), source: 'gigachat' };
    } catch (e) {
      console.warn('[resume-ai] about:', e.message);
    }
  }
  if (!done && answers.length === 1) {
    return { question: 'Хорошо. Приведите один пример: учебный проект, подработку или задачу, которой вы гордитесь, — что сделали и какой получился результат?', source: 'rules' };
  }
  return { text: offlineAbout(r, answers), source: 'rules' };
}

// Подсказки навыков по должности, опыту и учёбе.
async function suggestSkills(r) {
  const have = new Set([...(r.skills?.hard || []), ...(r.skills?.soft || [])].map((s) => s.toLowerCase()));
  const notHave = (arr) => arr.filter((s) => !have.has(String(s).toLowerCase()));
  if (gigachat.isEnabled()) {
    try {
      const ai = await gigachat.chatJson(
        [
          {
            role: 'system',
            content:
              'Ты — карьерный помощник. По данным резюме предложи навыки, которые человек, судя по опыту и учёбе, скорее всего уже имеет. ' +
              'Не выдумывай редкие навыки. Ответ строго JSON: {"hard": ["до 8 инструментов и методов"], "soft": ["до 6 качеств"]}, коротко, по-русски.',
          },
          { role: 'user', content: brief(r) },
        ],
        { temperature: 0.3, maxTokens: 400 },
      );
      const pick = (a, n) => notHave((Array.isArray(a) ? a : []).map((s) => String(s).trim().slice(0, 50)).filter(Boolean)).slice(0, n);
      const out = { hard: pick(ai?.hard, 8), soft: pick(ai?.soft, 6), source: 'gigachat' };
      if (out.hard.length || out.soft.length) return { ...out, popular: { hard: notHave(POPULAR.hard), soft: notHave(POPULAR.soft) } };
    } catch (e) {
      console.warn('[resume-ai] skills:', e.message);
    }
  }
  return { hard: [], soft: [], source: 'rules', popular: { hard: notHave(POPULAR.hard), soft: notHave(POPULAR.soft) } };
}

module.exports = { aboutStep, suggestSkills, brief, mask, POPULAR, FIRST_QUESTION };
