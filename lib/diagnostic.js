'use strict';
// AI-диагност: вместо ТЗ — 6–8 вопросов о том, где бизнес теряет деньги и время,
// затем «боль», гипотеза «автоматизируем X, экономим Y», KPI пилота, бриф и одностраничник.
const gigachat = require('./gigachat');

const MIN_QUESTIONS = 6;
const MAX_QUESTIONS = 8;

// Каркас интервью: тема каждого шага. В режиме GigaChat вопрос формулируется
// адаптивно (с учётом прошлых ответов), в демо-режиме берётся базовая формулировка.
const QUESTION_PLAN = [
  {
    topic: 'бизнес',
    text: 'Расскажите коротко о бизнесе: чем занимаетесь, сколько сотрудников и точек?',
    hint: 'Например: «Сеть из 4 пекарен в Краснодаре, 38 сотрудников»',
  },
  {
    topic: 'клиенты и заявки',
    text: 'Какую операцию вы хотите упростить? С чем работаете, откуда это поступает и сколько таких случаев в день?',
    hint: 'Например, ежедневно получаем 40 накладных по почте и сверяем с заказами.',
  },
  {
    topic: 'время',
    text: 'Какая рутина съедает больше всего времени у вас или сотрудников? Сколько часов в неделю на неё уходит?',
    hint: 'Сверка остатков, заказы поставщикам, перенос данных, ответы на одни и те же вопросы…',
  },
  {
    topic: 'деньги',
    text: 'Что идёт не так при этой работе? Если знаете, оцените потери в рублях за месяц.',
    hint: 'Подойдёт пример ошибки. Если потери не считали, так и напишите.',
  },
  {
    topic: 'системы и данные',
    text: 'В каких программах ведёте учёт и где хранятся данные?',
    hint: '1С, Excel, iiko, МойСклад, amoCRM, Битрикс24, тетрадь…',
  },
  {
    topic: 'прошлый опыт',
    text: 'Как вы решаете эту задачу сейчас? Что уже пробовали изменить и что из этого получилось?',
    hint: 'Например, ведём таблицу вручную. Пробовали шаблон, разные формы документов мешают.',
  },
  {
    topic: 'критерий успеха',
    text: 'Через 1–2 месяца пилота по какой цифре вы поймёте, что он удался?',
    hint: 'Например: «списания упали с 9% до 6%» или «ни одной потерянной заявки»',
  },
  {
    topic: 'бюджет и команда',
    text: 'Какой бюджет готовы выделить на пилот и кто с вашей стороны будет в нём участвовать?',
    hint: 'Можно указать диапазон или «пока не определили» и должность ответственного.',
  },
];

// Сквозной кейс демо: «Хлебный двор» сверяет накладные поставщиков без ЭДО.
const DEMO_ANSWERS = [
  'Сеть из 4 пекарен-кофеен «Хлебный двор» в Краснодаре, 38 сотрудников, своё производство.',
  'Хотим упростить приёмку закупок. Около 15 поставщиков: мука, молочка, упаковка. Накладные приходят в Excel и PDF по почте и в мессенджерах, всего около 60 в день.',
  'Управляющие каждый вечер вручную сверяют накладные с заказами — около 10 часов в неделю на точку.',
  'Поставщики иногда привозят меньше или ставят цену выше согласованной, а мы замечаем не всегда. По прикидке переплачиваем около 40 тыс. ₽ в месяц, плюс ошибки при вводе накладных в учёт.',
  '1С и iiko, заказы поставщикам ведём в Excel; ЭДО у поставщиков нет.',
  'Пробовали заказать бота у фрилансера, он пропал после предоплаты. Поэтому с подрядчиками осторожны. Сейчас сверяем по распечаткам.',
  'Если сверка одной накладной займёт минуту вместо шести и мы перестанем пропускать недовозы — пилот удался.',
  'Готовы вложить до 250 тыс. ₽, со стороны бизнеса — я и управляющий флагманской точкой.',
];

// ---------- Вспомогательные парсеры (для офлайн-режима и нормализации) ----------

function parseRub(text) {
  if (!text) return 0;
  const t = text.toLowerCase().replace(/ /g, ' ');
  let best = 0;
  const re = /(\d+(?:[ .,]\d+)*)\s*(млн|миллион\w*|тыс\w*|т\.?\s?р|k|к)?\s*(₽|руб|р\b)?/g;
  let m;
  while ((m = re.exec(t))) {
    const rawNum = m[1].replace(/ /g, '');
    let n = parseFloat(rawNum.replace(',', '.'));
    if (!Number.isFinite(n)) continue;
    const mult = m[2] || '';
    const hasCurrency = Boolean(m[3]);
    if (/^млн|^миллион/.test(mult)) n *= 1_000_000;
    else if (/^тыс|^т\.?\s?р|^k$|^к$/.test(mult)) n *= 1000;
    else if (!hasCurrency) continue; // голое число без «руб/тыс» — не деньги
    if (n > best) best = n;
  }
  return Math.round(best);
}

function parseHours(text) {
  if (!text) return 0;
  const m = text.toLowerCase().match(/(\d+(?:[.,]\d+)?)\s*(час|ч(?![а-яё]))/);
  return m ? parseFloat(m[1].replace(',', '.')) : 0;
}

function parsePoints(text) {
  const m = (text || '').toLowerCase().match(/(\d+)\s*(пекар|точ|магазин|кофе|филиал|салон|клиник|кафе|ресторан)/);
  return m ? Number(m[1]) : 1;
}

const INDUSTRIES = [
  { tag: 'HoReCa', re: /пекар|кафе|ресторан|кофейн|кондитер|столов|бар\b|кейтеринг/ },
  { tag: 'ритейл', re: /магазин|розниц|торгов|маркетплейс/ },
  { tag: 'агро', re: /ферм|агро|урожа|винодел|теплиц|зерн|сад/ },
  { tag: 'медицина', re: /клиник|стоматолог|медицин|врач|пациент/ },
  { tag: 'туризм', re: /отел|гостиниц|турбаз|туризм|санатор|глэмпинг/ },
  { tag: 'логистика', re: /доставк|логист|перевоз|склад/ },
  { tag: 'производство', re: /завод|цех|производств|станок/ },
];

function detectIndustry(text) {
  const t = text.toLowerCase();
  const found = INDUSTRIES.find((i) => i.re.test(t));
  return found ? found.tag : 'услуги';
}

// Сценарии автоматизации для офлайн-режима
const SCENARIOS = [
  {
    key: 'inventory',
    re: /списан|остат|закуп|заказ поставщ|недозаказ|прогноз|склад/,
    x: 'прогноз спроса и автозаказ',
    title: 'Деньги уходят в списания и недозаказ',
    solution:
      'Модель прогноза спроса по дням и точкам на данных продаж, погоде и календаре + ежедневный автоматический заказ на производство и поставщикам с подтверждением управляющим.',
    tags: ['прогноз спроса', 'склад', 'аналитика', 'iiko', '1С'],
    lossShare: 0.35,
    kpis: (ctx) => [
      { name: 'Списания, % от выручки', baseline: ctx.writeoffPct || 9, target: Math.max(3, Math.round((ctx.writeoffPct || 9) * 0.67)), unit: '%' },
      { name: 'Время на ежедневный заказ на точку', baseline: Math.round(((ctx.hours || 12) / 7) * 60), target: 15, unit: 'мин' },
      { name: 'Дни с дефицитом ходовых позиций за месяц', baseline: 8, target: 3, unit: 'дн.' },
    ],
  },
  {
    key: 'leads',
    re: /звон|заявк|пропуска|лид|whatsapp|обращен|запис/,
    x: 'приём заявок AI-ассистентом в мессенджерах и по телефону',
    title: 'Теряются заявки и звонки',
    solution:
      'AI-ассистент на GigaChat отвечает в WhatsApp/Telegram и на сайте 24/7, квалифицирует заявку, записывает в CRM и передаёт менеджеру только готовых клиентов; пропущенные звонки получают автоматический перезвон-сообщение.',
    tags: ['чат-бот', 'обработка заявок', 'CRM', 'голосовой ассистент'],
    lossShare: 0.4,
    kpis: () => [
      { name: 'Доля пропущенных обращений', baseline: 30, target: 5, unit: '%' },
      { name: 'Время первого ответа', baseline: 40, target: 2, unit: 'мин' },
      { name: 'Конверсия обращения в заказ', baseline: 20, target: 28, unit: '%' },
    ],
  },
  {
    key: 'documents',
    re: /документ|накладн|счет|счёт|упд|бухгалт|перенос данн|вбива/,
    x: 'распознавание первичных документов и загрузку в учётную систему',
    title: 'Ручной перенос документов съедает время и даёт ошибки',
    solution:
      'Распознавание накладных, счетов и УПД (фото/PDF) с автоматической загрузкой в 1С и сверкой с заказом; сотрудник только подтверждает спорные поля.',
    tags: ['распознавание документов', '1С', 'компьютерное зрение'],
    lossShare: 0.25,
    kpis: () => [
      { name: 'Время обработки одного документа', baseline: 6, target: 1, unit: 'мин' },
      { name: 'Ошибки при вводе', baseline: 4, target: 1, unit: '%' },
      { name: 'Документов, обработанных без ручной правки', baseline: 0, target: 70, unit: '%' },
    ],
  },
  {
    key: 'content',
    re: /отзыв|соцсет|контент|пост|реклам|маркетинг/,
    x: 'генерацию контента и ответов на отзывы',
    title: 'Маркетинг и отзывы делаются урывками',
    solution:
      'Контент-ассистент на GigaChat готовит план и тексты публикаций, карточки товаров и ответы на отзывы на картах в фирменном тоне; владелец утверждает в один клик.',
    tags: ['контент', 'маркетинг', 'чат-бот'],
    lossShare: 0.2,
    kpis: () => [
      { name: 'Отзывов с ответом в течение суток', baseline: 20, target: 95, unit: '%' },
      { name: 'Публикаций в неделю', baseline: 1, target: 5, unit: 'шт.' },
      { name: 'Время на маркетинг в неделю', baseline: 8, target: 2, unit: 'ч' },
    ],
  },
];

const DEFAULT_SCENARIO = {
  key: 'support',
  x: 'ответы на типовые вопросы клиентов и сотрудников AI-ассистентом',
  title: 'Повторяющиеся вопросы отвлекают команду',
  solution:
    'AI-ассистент на GigaChat с базой знаний компании отвечает на типовые вопросы клиентов и сотрудников, сложные случаи передаёт человеку.',
  tags: ['чат-бот', 'обработка заявок'],
  lossShare: 0.25,
  kpis: () => [
    { name: 'Вопросов, закрытых без участия человека', baseline: 0, target: 60, unit: '%' },
    { name: 'Время ответа', baseline: 30, target: 1, unit: 'мин' },
    { name: 'Часы команды на рутинные ответы в неделю', baseline: 10, target: 4, unit: 'ч' },
  ],
};

function pickScenario(answersText, lossText) {
  // Приоритет — то, что владелец назвал главной потерей денег
  const byLoss = SCENARIOS.find((s) => s.re.test((lossText || '').toLowerCase()));
  if (byLoss) return byLoss;
  return SCENARIOS.find((s) => s.re.test(answersText.toLowerCase())) || DEFAULT_SCENARIO;
}

const fmtRub = (n) => `${Math.round(n).toLocaleString('ru-RU')} ₽`;
const roundTo = (n, step) => Math.round(n / step) * step;

// ---------- Офлайн-генерация отчёта (детерминированная, для демо без ключа) ----------

function buildReportOffline(session) {
  const answers = session.answers.map((a) => a.answer);
  const all = answers.join('\n');
  const lossAnswer = session.answers.find((a) => a.topic === 'деньги')?.answer || '';
  const timeAnswer = session.answers.find((a) => a.topic === 'время')?.answer || '';
  const budgetAnswer = session.answers.find((a) => a.topic === 'бюджет и команда')?.answer || '';
  const successAnswer = session.answers.find((a) => a.topic === 'критерий успеха')?.answer || '';

  const processAnswer = session.answers.find(a => a.topic === 'клиенты и заявки')?.answer || '';
  const process = [timeAnswer,processAnswer].join(' ');
  const scenario = pickScenario(process.trim() || all, lossAnswer);
  const industry = detectIndustry(all + ' ' + (session.business?.industry || ''));
  const points = parsePoints(all);
  const loss = parseRub(lossAnswer) || (/^\s*\d[\d \u00a0]*\s*$/.test(lossAnswer)
    ? Number(lossAnswer.replace(/\s/g,'')) : /(?:^|\s)0\s*(?:₽|руб)/i.test(lossAnswer) ? 0 : null);
  const hoursPerPoint = parseHours(timeAnswer) || (/(?:^|\s)0\s*ч/i.test(timeAnswer) ? 0 : null);
  const hours = hoursPerPoint == null ? null : /на (?:каждую )?точку|с каждой точки/i.test(timeAnswer) ? hoursPerPoint * points : hoursPerPoint;
  const pctMatch = lossAnswer.match(/(\d+(?:[.,]\d+)?)\s*%/);
  const writeoffPct = pctMatch ? Math.round(parseFloat(pctMatch[1].replace(',', '.'))) : null;

  const hourRate = 450; // ₽/час — допущение для оценки стоимости времени
  const moneySaving = loss == null ? null : loss * scenario.lossShare;
  const timeSavingHours = hours == null ? null : hours * 0.6;
  const timeSavingRub = (timeSavingHours ?? 0) * 4.3 * hourRate;
  const monthlySaving = loss == null && hours == null ? null : roundTo((moneySaving ?? 0) + timeSavingRub, 1000);

  const budgetFromAnswer = parseRub(budgetAnswer);
  const budget = budgetFromAnswer ? Math.min(budgetFromAnswer, 600_000) : 250_000;
  const pilotPrice = Math.min(budget, roundTo(Math.max(120_000, (monthlySaving ?? 0) * 2.5), 10_000));
  const durationDays = scenario.key === 'content' ? 30 : 45;
  const payback = monthlySaving > 0 ? Math.max(1, Math.round((pilotPrice / monthlySaving) * 10) / 10) : null;

  const company = session.business?.company || 'Компания';
  const city = session.business?.city || 'не указан';
  const kpis = scenario.kpis({ writeoffPct, hours: hoursPerPoint });

  const known = [loss == null ? 'Потери в месяц нужно оценить.' : `Оценка потерь за месяц — ${fmtRub(loss)}.`,
    hours == null ? 'Нужен замер рабочего времени.' : `На задачу уходит около ${hours} ч в неделю.`].join(' ');
  const hypothesis = monthlySaving == null
    ? `Проверим, как автоматизировать ${scenario.x}. Сначала замерим время и ошибки на примерах.`
    : `Автоматизируем ${scenario.x} — экономим по предварительной оценке ≈${fmtRub(monthlySaving)} в месяц${timeSavingHours == null ? '' : ' с учётом ' + Math.round(timeSavingHours) + ' ч команды в неделю'}.`;

  return {
    generatedBy: 'demo',
    scenarioKey: scenario.key,
    points,
    industry,
    pain: {
      title: scenario.title,
      description: `${lossAnswer || 'Потери не оценены владельцем.'} ${timeAnswer ? 'Время: ' + timeAnswer : ''}`.trim(),
      lossPerMonth: loss,
      hoursPerWeek: hours,
    },
    hypothesis,
    solution: scenario.solution,
    economics: {
      monthlySaving,
      moneySaving: moneySaving == null ? null : roundTo(moneySaving, 1000),
      timeSavingHours: timeSavingHours == null ? null : Math.round(timeSavingHours),
      pilotPrice,
      paybackMonths: payback,
      assumptions: `Снижение потерь на ${Math.round(scenario.lossShare * 100)}%, высвобождение 60% рутинного времени, стоимость часа ${hourRate} ₽ (допущения диагноста).`,
    },
    kpis,
    pilot: { durationDays, price: pilotPrice },
    brief: {
      title: `${company}: ${scenario.x}`,
      context: `${answers[0] || ''} Город: ${city}. Учётные системы: ${session.answers.find((a) => a.topic === 'системы и данные')?.answer || 'не указаны'}.`,
      task: scenario.solution,
      integrations: (session.answers.find((a) => a.topic === 'системы и данные')?.answer || '')
        .split(/[,;]| и /)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 5),
      deliverables: [
        'Рабочий прототип на согласованных обезличенных примерах',
        'Инструкция для сотрудников и обучение (1 сессия)',
        'Отчёт о достижении KPI с цифрами до/после',
      ],
      acceptance: kpis.map((k) => `${k.name}: с ${k.baseline} до ${k.target} ${k.unit}`),
      constraints: [
        'Для проверки используйте обезличенные данные. Согласуйте доступ к рабочей системе отдельно.',
        `Срок пилота ${durationDays} дней, оплата через эскроу после приёмки по KPI`,
        'Еженедельная демонстрация промежуточного результата',
      ],
      tags: [...new Set([...scenario.tags, industry])],
    },
    onePager: {
      headline: `${company}: ${scenario.title.toLowerCase()}`,
      problem: known,
      offer: scenario.solution,
      result: successAnswer || 'Целевые значения KPI достигнуты к концу пилота.',
      money: monthlySaving == null ? 'Расчёт эффекта и окупаемости возможен после замеров.' :
        `Пилот ≈${fmtRub(pilotPrice)} на ${durationDays} дней. Оценка эффекта ≈${fmtRub(monthlySaving)}/мес, окупаемость ≈${payback ?? '—'} мес.`,
      safety: 'Деньги лежат в эскроу банка-партнёра и уходят исполнителю только после приёмки по KPI. Не достигли KPI — спор и возврат.',
      steps: [
        'Выбрать исполнителя из подобранных (рейтинг и подтверждённые кейсы)',
        'Согласовать карточку пилота: срок, KPI, сумма',
        'Внести сумму в эскроу — исполнитель начинает работу',
        'Еженедельные демо, приёмка по KPI в конце срока',
      ],
    },
  };
}

// ---------- Режим GigaChat ----------

const SYSTEM_DIAG = `Ты — AI-диагност платформы «К делу». Ты помогаешь владельцу малого бизнеса (Краснодарский край) найти, где он теряет деньги и время, и сформулировать задачу для внедрения ИИ без технического задания. Говоришь просто, на «вы», без жаргона. Не запрашивай пароли, ключи, файлы, имена, контакты и данные клиентов. Если владелец не знает потери или время, оставь эти показатели null, предложи замер и не выдумывай цифры. Отвечаешь строго в формате JSON без пояснений.`;

async function nextQuestionAI(session, step) {
  const plan = QUESTION_PLAN[step];
  const history = session.answers.map((a, i) => `${i + 1}. В: ${a.question}\nО: ${a.answer}`).join('\n');
  const prompt = `Бизнес: ${JSON.stringify(session.business)}.
История интервью:
${history || '(пока пусто)'}

Сформулируй вопрос №${step + 1} из ${MAX_QUESTIONS} на тему «${plan.topic}». Базовая формулировка: «${plan.text}». Адаптируй её под ответы выше (упомяни конкретику владельца), один короткий вопрос, не больше 30 слов. Подсказка — пример ответа до 15 слов.
Ответ: {"question": "...", "hint": "..."}`;
  const res = await gigachat.chatJson(
    [
      { role: 'system', content: SYSTEM_DIAG },
      { role: 'user', content: prompt },
    ],
    { temperature: 0.5, maxTokens: 300 }
  );
  if (!res?.question) throw new Error('нет поля question');
  return { question: String(res.question), hint: String(res.hint || plan.hint), topic: plan.topic };
}

async function buildReportAI(session) {
  const base = buildReportOffline(session); // каркас и запасные значения
  const history = session.answers.map((a, i) => `${i + 1}. В: ${a.question}\nО: ${a.answer}`).join('\n');
  const prompt = `Бизнес: ${JSON.stringify(session.business)}
Интервью:
${history}

Собери результат диагностики. Верни JSON строго такой структуры:
{
 "industry": "одно из: HoReCa, ритейл, агро, медицина, туризм, логистика, производство, услуги",
 "pain": {"title": "главная боль, до 8 слов", "description": "2-3 предложения с цифрами владельца", "lossPerMonth": число_руб, "hoursPerWeek": число},
 "hypothesis": "Автоматизируем X — экономим Y ₽ в месяц и Z ч в неделю.",
 "solution": "2 предложения: что внедряем",
 "economics": {"monthlySaving": число_руб, "timeSavingHours": число, "pilotPrice": число_руб, "paybackMonths": число, "assumptions": "на каких допущениях посчитано"},
 "kpis": [{"name": "...", "baseline": число, "target": число, "unit": "..."}],
 "pilot": {"durationDays": число_30_60, "price": число_руб},
 "brief": {"title": "...", "context": "...", "task": "...", "integrations": ["..."], "deliverables": ["..."], "acceptance": ["..."], "constraints": ["..."], "tags": ["из списка: чат-бот, голосовой ассистент, обработка заявок, CRM, прогноз спроса, склад, распознавание документов, 1С, iiko, аналитика, компьютерное зрение, контент, маркетинг + отрасль"]},
 "onePager": {"headline": "...", "problem": "...", "offer": "...", "result": "...", "money": "...", "safety": "...", "steps": ["4 шага"]}
}
3 KPI, измеримые за срок пилота. Цифры экономии — консервативные, не выше потерь, названных владельцем. Цена пилота — в пределах бюджета владельца.`;
  const ai = await gigachat.chatJson(
    [
      { role: 'system', content: SYSTEM_DIAG },
      { role: 'user', content: prompt },
    ],
    { temperature: 0.3, maxTokens: 2500, timeoutMs: Math.max(30000, require('./config').gigachat.timeoutMs) }
  );
  return normalizeReport(ai, base);
}

// Ответ модели не доверяем: приводим каждое поле к типу и границам, иначе берём базовое значение.
const txt = (v, def, max = 600) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '') || def;
function numOr(v, def, { min = -Infinity, max = Infinity } = {}) {
  let n = typeof v === 'number' ? v : NaN;
  if (typeof v === 'string') {
    n = parseRub(v) || parseFloat(v.replace(/\s/g, '').replace(',', '.'));
  }
  return Number.isFinite(n) && n >= min && n <= max ? n : def;
}
const strList = (v, def, n = 6) => (Array.isArray(v) ? v.map((x) => txt(x, '', 300)).filter(Boolean).slice(0, n) : []).length ? v.map((x) => txt(x, '', 300)).filter(Boolean).slice(0, n) : def;

function normalizeReport(ai, base) {
  if (!ai || typeof ai !== 'object') return base;
  const out = { ...base, generatedBy: 'gigachat' };
  out.industry = txt(ai.industry, base.industry, 40);
  out.hypothesis = txt(ai.hypothesis, base.hypothesis, 300);
  out.solution = txt(ai.solution, base.solution, 600);
  const pain = ai.pain || {};
  out.pain = {
    title: txt(pain.title, base.pain.title, 120),
    description: txt(pain.description, base.pain.description, 800),
    lossPerMonth: numOr(pain.lossPerMonth, base.pain.lossPerMonth, { min: 0, max: 1e9 }),
    hoursPerWeek: numOr(pain.hoursPerWeek, base.pain.hoursPerWeek, { min: 0, max: 2000 }),
  };
  const e = ai.economics || {};
  out.economics = {
    ...base.economics,
    monthlySaving: Math.min(numOr(e.monthlySaving, base.economics.monthlySaving, { min: 0, max: 1e9 }), out.pain.lossPerMonth || Infinity),
    timeSavingHours: numOr(e.timeSavingHours, base.economics.timeSavingHours, { min: 0, max: 2000 }),
    pilotPrice: numOr(e.pilotPrice, base.economics.pilotPrice, { min: 10000, max: 1e7 }),
    paybackMonths: numOr(e.paybackMonths, base.economics.paybackMonths, { min: 0, max: 120 }),
    assumptions: txt(e.assumptions, base.economics.assumptions, 400),
  };
  if (Array.isArray(ai.kpis)) {
    const kpis = ai.kpis
      .filter((k) => k && typeof k === 'object')
      .slice(0, 5)
      .map((k) => ({ name: txt(k.name, '', 120), baseline: numOr(k.baseline, NaN), target: numOr(k.target, NaN), unit: txt(k.unit, '', 20) }))
      .filter((k) => k.name && Number.isFinite(k.baseline) && Number.isFinite(k.target) && k.baseline !== k.target);
    if (kpis.length) out.kpis = kpis;
  }
  const pl = ai.pilot || {};
  out.pilot = {
    durationDays: Math.round(numOr(pl.durationDays, base.pilot.durationDays, { min: 7, max: 120 })),
    price: Math.round(numOr(pl.price, base.pilot.price, { min: 10000, max: 1e7 })),
  };
  const b = ai.brief || {};
  out.brief = {
    title: txt(b.title, base.brief.title, 200),
    context: txt(b.context, base.brief.context, 800),
    task: txt(b.task, base.brief.task, 800),
    integrations: strList(b.integrations, base.brief.integrations),
    deliverables: strList(b.deliverables, base.brief.deliverables),
    acceptance: strList(b.acceptance, base.brief.acceptance),
    constraints: strList(b.constraints, base.brief.constraints),
    tags: [...new Set([...strList(b.tags, [], 10).map((t) => t.slice(0, 40)), ...base.brief.tags])],
  };
  const o = ai.onePager || {};
  out.onePager = {
    headline: txt(o.headline, base.onePager.headline, 200),
    problem: txt(o.problem, base.onePager.problem),
    offer: txt(o.offer, base.onePager.offer),
    result: txt(o.result, base.onePager.result),
    money: txt(o.money, base.onePager.money),
    safety: txt(o.safety, base.onePager.safety),
    steps: strList(o.steps, base.onePager.steps),
  };
  // Модель не должна приписывать владельцу неизвестные исходные цифры.
  if (base.pain.lossPerMonth == null || base.pain.hoursPerWeek == null) {
    Object.assign(out.pain, { lossPerMonth: base.pain.lossPerMonth, hoursPerWeek: base.pain.hoursPerWeek, description: base.pain.description });
    out.economics = { ...base.economics, pilotPrice: out.pilot.price, paybackMonths: null };
    out.hypothesis = 'Проверим задачу на примерах. ' + base.onePager.problem;
    out.onePager.problem = base.onePager.problem;
    out.onePager.money = 'Уточните эффект и окупаемость после замеров.';
  }
  return out;
}

// ---------- Публичный API модуля ----------

async function nextQuestion(session) {
  const step = session.answers.length;
  if (step >= MAX_QUESTIONS) return null;
  const plan = QUESTION_PLAN[step];
  if (gigachat.isEnabled() && step > 0) {
    try {
      return { ...(await nextQuestionAI(session, step)), source: 'gigachat' };
    } catch (e) {
      console.warn('[diagnostic] GigaChat недоступен, берём базовый вопрос:', e.message);
    }
  }
  return { question: plan.text, hint: plan.hint, topic: plan.topic, source: 'plan' };
}

async function buildReport(session) {
  if (gigachat.isEnabled()) {
    try {
      return await buildReportAI(session);
    } catch (e) {
      console.warn('[diagnostic] GigaChat недоступен, отчёт в офлайн-режиме:', e.message);
    }
  }
  return buildReportOffline(session);
}

// Альтернативный сценарий для следующего пилота (агент масштабирования)
function alternativeScenario(session, excludeKey) {
  const all = session.answers.map((a) => a.answer).join('\n').toLowerCase();
  return SCENARIOS.find((s) => s.key !== excludeKey && s.re.test(all)) || (excludeKey === DEFAULT_SCENARIO.key ? SCENARIOS[1] : DEFAULT_SCENARIO);
}

module.exports = {
  SCENARIOS,
  DEFAULT_SCENARIO,
  alternativeScenario,
  parsePoints,
  MIN_QUESTIONS,
  MAX_QUESTIONS,
  QUESTION_PLAN,
  DEMO_ANSWERS,
  nextQuestion,
  buildReport,
  buildReportOffline,
  parseRub,
  parseHours,
  detectIndustry,
  normalizeReport,
};
