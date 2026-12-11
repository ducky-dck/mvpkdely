'use strict';
// Агенты платформы «К делу». Агент — это шаблон: роль, стадия, какие данные видит, что умеет,
// по какому KPI его оценивают и где обязательно решение человека.
// Принцип: цифры (сроки, риск, эффект, налоги) и юридически значимые документы
// собирает детерминированный код; GigaChat только формулирует тексты.
// При сбое GigaChat агент работает в офлайн-режиме по правилам.
const gigachat = require('./gigachat');
const diagnostic = require('./diagnostic');
const { match } = require('./matching');
const { kpiSummary } = require('./pilots');

const DAY = 86400000;

// ---------- Реестр встроенных шаблонов ----------

const STAGES = [
  { id: 'diagnostic', name: 'Диагностика' },
  { id: 'pilot', name: 'Пилот' },
  { id: 'scaling', name: 'Масштабирование' },
  { id: 'function', name: 'Агенты-функции' },
];

const BUILTIN_AGENTS = [
  {
    id: 'agent-diagnost',
    name: 'AI-диагност',
    kind: 'stage',
    stage: 'diagnostic',
    role: 'Вместо ТЗ задаёт 6–10 вопросов о том, где теряются деньги и время, и собирает задачу',
    sees: ['Ответы владельца', 'Город и отрасль'],
    can: ['Адаптивные вопросы', 'Боль и гипотеза «автоматизируем X, экономим Y»', 'KPI пилота и бриф', 'Одностраничник для собственника'],
    kpi: ['Доля завершённых диагностик ≥ 60%', 'Согласие владельца с формулировкой боли ≥ 4 из 5'],
    human: 'Владелец подтверждает KPI и сумму в карточке пилота',
    ai: 'GigaChat формулирует вопросы и отчёт; ограничения и экономика проверяются кодом',
    route: '#/diagnostic',
    author: 'К делу',
    priceMonth: 0,
  },
  {
    id: 'agent-curator',
    name: 'Куратор пилота',
    kind: 'stage',
    stage: 'pilot',
    role: 'Следит за сроками и KPI, оценивает риск срыва, напоминает сторонам, готовит акт приёмки',
    sees: ['Карточка пилота: срок, KPI, сумма', 'История статусов', 'Отчёт и факт KPI от исполнителя', 'Баланс эскроу'],
    can: ['Сводка и уровень риска', 'Напоминания бизнесу и исполнителю', 'Следующий шаг', 'Черновик акта приёмки'],
    kpi: ['Пилотов, сданных в срок ≥ 90%', 'Споров ≤ 10%'],
    human: 'Акт подписывают стороны; приёмку и спор решает бизнес',
    ai: 'GigaChat пишет сводку и напоминания; риск, сроки и акт считает код',
    route: '#/pilots',
    author: 'К делу',
    priceMonth: 0,
  },
  {
    id: 'agent-scaling',
    name: 'Агент масштабирования',
    kind: 'stage',
    stage: 'scaling',
    role: 'После принятого пилота считает фактический эффект и предлагает следующий шаг',
    sees: ['Принятый пилот и факт KPI', 'Результат диагностики', 'Каталог исполнителей и агентов'],
    can: ['Эффект пилота в ₽ в год и ROI', 'Предложения следующего шага', 'Карточка следующего пилота в один клик'],
    kpi: ['Повторный пилот в течение 6 месяцев ≥ 30%'],
    human: 'Бизнес решает, запускать ли следующий пилот',
    ai: 'GigaChat формулирует рекомендацию; эффект и подбор исполнителя считает код',
    route: '#/pilots',
    author: 'К делу',
    priceMonth: 0,
  },
  {
    id: 'agent-accountant',
    name: 'Помощник бухгалтера',
    kind: 'function',
    stage: 'function',
    role: 'Разносит банковскую выписку, считает УСН, напоминает о сроках, готовит черновики платёжек и отчётов',
    sees: ['Банковская выписка (в MVP — тестовая)', 'Справочник статей', 'Налоговый календарь'],
    can: ['Разнесение операций по статьям', 'Расчёт налога УСН 6% с уменьшением на взносы', 'Календарь сроков', 'Черновики платёжки ЕНП, уведомления и декларации'],
    kpi: ['≥ 85% операций разнесено без ручной правки', '0 пропущенных сроков'],
    human: 'Человек проверяет и подписывает. Агент ничего не отправляет',
    ai: 'GigaChat разносит только нераспознанные правилами операции; налог и документы считает код',
    route: '#/agents/accountant',
    author: 'К делу',
    priceMonth: 0,
    integrations: ['1С:Бухгалтерия', 'Контур.Бухгалтерия', '«Моё дело»'],
  },
];

// Агенты исполнителей для маркетплейса (сиды)
const MARKET_SEED = [
  {
    id: 'mkt-autoorder',
    name: 'Агент автозаказа',
    kind: 'market',
    stage: 'scaling',
    executorId: 'ex-kuban-data',
    role: 'Каждый вечер готовит заказ на производство и поставщикам по прогнозу спроса, управляющий подтверждает',
    sees: ['Продажи из iiko', 'Остатки', 'Погода и календарь'],
    can: ['Прогноз спроса по точкам', 'Черновик заказа', 'Отчёт о списаниях'],
    kpi: ['Списания ≤ 6% выручки'],
    human: 'Управляющий подтверждает заказ',
    priceMonth: 4900,
    tags: ['прогноз спроса', 'склад', 'iiko', 'HoReCa'],
    publishedAt: '2026-10-05T10:00:00.000Z',
  },
  {
    id: 'mkt-invoice',
    name: 'Агент сверки накладных',
    kind: 'market',
    stage: 'scaling',
    executorId: 'ex-docrobot',
    role: 'Сверяет каждую накладную поставщика с заказом, готовит претензию по недовозу и переплате, управляющий подтверждает',
    sees: ['Накладные в Excel и PDF', 'Заказы поставщикам', 'Справочник цен'],
    can: ['Сверка накладной с заказом', 'Черновик претензии', 'Сводка расхождений за неделю'],
    kpi: ['Сверка накладной ≤ 1 мин', 'Пропущенных недовозов 0'],
    human: 'Управляющий подтверждает претензию',
    priceMonth: 2900,
    tags: ['распознавание документов', 'сверка', '1С', 'HoReCa'],
    publishedAt: '2026-11-20T10:00:00.000Z',
  },
  {
    id: 'mkt-admin',
    name: 'AI-администратор записи',
    kind: 'market',
    stage: 'scaling',
    executorId: 'ex-botfabrika',
    role: 'Отвечает в WhatsApp и Telegram 24/7, записывает клиентов в CRM, передаёт сложные случаи человеку',
    sees: ['Переписка в мессенджерах', 'Расписание в CRM'],
    can: ['Ответы на типовые вопросы', 'Запись и перенос', 'Напоминания клиентам'],
    kpi: ['Пропущенных обращений ≤ 5%'],
    human: 'Администратор забирает сложные диалоги',
    priceMonth: 3900,
    tags: ['чат-бот', 'обработка заявок', 'CRM'],
    publishedAt: '2026-10-25T10:00:00.000Z',
  },
  {
    id: 'mkt-reviews',
    name: 'Ответы на отзывы',
    kind: 'market',
    stage: 'scaling',
    executorId: 'ex-kovaleva',
    role: 'Готовит ответы на отзывы на картах и в соцсетях в фирменном тоне, владелец утверждает в один клик',
    sees: ['Отзывы на картах', 'Тон бренда'],
    can: ['Черновики ответов', 'Еженедельная сводка тональности'],
    kpi: ['Отзывов с ответом в течение суток ≥ 95%'],
    human: 'Владелец утверждает ответы',
    priceMonth: 1900,
    tags: ['контент', 'маркетинг', 'HoReCa', 'туризм'],
    publishedAt: '2026-11-12T10:00:00.000Z',
  },
];

// ---------- Куратор пилота ----------

function resolveAsOf(pilot, asOf) {
  const start = new Date(pilot.startedAt || pilot.createdAt).getTime();
  const deadline = pilot.deadline ? new Date(pilot.deadline).getTime() : start + pilot.durationDays * DAY;
  if (asOf === 'mid') return { at: start + (deadline - start) / 2, label: 'середина срока' };
  if (asOf === 'pre_deadline') return { at: deadline - 3 * DAY, label: 'за 3 дня до дедлайна' };
  const t = asOf && !Number.isNaN(Date.parse(asOf)) ? Date.parse(asOf) : Date.now();
  return { at: t, label: 'сегодня' };
}

const fmtDate = (t) => new Date(t).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
const rub = (n) => `${Math.round(n).toLocaleString('ru-RU')} ₽`;

function curatorFacts(pilot, executor, asOf) {
  const { at, label } = resolveAsOf(pilot, asOf);
  const start = new Date(pilot.startedAt || pilot.createdAt).getTime();
  const deadline = pilot.deadline ? new Date(pilot.deadline).getTime() : start + pilot.durationDays * DAY;
  const day = Math.max(0, Math.floor((at - start) / DAY));
  const daysLeft = Math.ceil((deadline - at) / DAY);
  const progressPct = Math.min(100, Math.round((day / pilot.durationDays) * 100));
  const ks = kpiSummary(pilot.kpis);
  const exName = executor?.name || 'Исполнитель';

  const reasons = [];
  const reminders = [];
  let level = 'low';
  let nextAction = '';
  const raise = (l) => {
    const order = { low: 0, medium: 1, high: 2 };
    if (order[l] > order[level]) level = l;
  };

  switch (pilot.status) {
    case 'created':
      raise('medium');
      reasons.push('Сумма ещё не внесена в эскроу — исполнитель не может начать');
      reminders.push({ to: 'Бизнес', when: 'сегодня', text: `Внесите ${rub(pilot.amount)} в эскроу: деньги останутся в банке до приёмки по KPI.` });
      nextAction = 'Оплатить пилот в эскроу';
      break;
    case 'paid_escrow':
      reasons.push('Оплата гарантирована, ждём старта работ');
      reminders.push({ to: 'Исполнитель', when: 'сегодня', text: `${exName}: деньги в эскроу, нажмите «Начать работу» и назначьте первое демо.` });
      reminders.push({ to: 'Бизнес', when: 'до старта', text: 'Зафиксируйте базовую линию KPI в учётной системе — по ней будет приёмка.' });
      nextAction = 'Исполнителю — начать работу';
      break;
    case 'in_progress': {
      if (daysLeft <= 0) {
        raise('high');
        reasons.push(`Срок истёк ${-daysLeft} дн. назад, результат не сдан`);
      } else if (daysLeft <= 3) {
        raise('high');
        reasons.push(`До дедлайна ${daysLeft} дн., результат и фактические KPI ещё не сданы`);
      } else if (progressPct >= 45) {
        raise('medium');
        reasons.push(`Прошло ${progressPct}% срока — пора промежуточный замер KPI`);
      } else {
        reasons.push(`Идёт ${day + 1}-й день из ${pilot.durationDays}, сроки в норме`);
      }
      const weeklyDemo = 7 - (day % 7);
      reminders.push({ to: 'Исполнитель', when: `через ${weeklyDemo} дн.`, text: 'Еженедельное демо бизнесу: что сделано, промежуточные цифры по KPI.' });
      if (daysLeft <= 7) {
        reminders.push({ to: 'Исполнитель', when: daysLeft > 0 ? `до ${fmtDate(deadline)}` : 'срочно', text: 'Сдайте результат с фактическими значениями всех KPI и коротким отчётом о методике замера.' });
        reminders.push({ to: 'Бизнес', when: 'в день сдачи', text: 'Подготовьте выгрузку из учётной системы за период пилота для сверки KPI.' });
      } else {
        reminders.push({ to: 'Бизнес', when: 'на следующем демо', text: 'Сверьте промежуточные цифры с учётной системой — так спор при приёмке не возникнет.' });
      }
      nextAction = daysLeft <= 3 ? 'Исполнителю — сдать результат с фактом KPI' : 'Провести промежуточное демо и замер KPI';
      break;
    }
    case 'submitted':
      if (!ks.allMet) {
        raise('medium');
        reasons.push(`Выполнено ${ks.met} из ${ks.total} KPI — возможен спор`);
      } else {
        reasons.push('Все KPI достигнуты по данным исполнителя');
      }
      reminders.push({ to: 'Бизнес', when: 'в течение 5 рабочих дней', text: ks.allMet ? 'Сверьте факт KPI с учётной системой и примите пилот — деньги уйдут исполнителю из эскроу.' : 'Примите пилот или откройте спор с указанием, какой KPI и почему не принят.' });
      nextAction = ks.allMet ? 'Бизнесу — принять пилот (черновик акта готов)' : 'Бизнесу — решить: принять или открыть спор';
      break;
    case 'disputed':
      raise('high');
      reasons.push('Открыт спор, деньги заморожены в эскроу');
      reminders.push({ to: 'Исполнитель', when: '3 рабочих дня', text: 'Приложите методику и исходные данные замера KPI для арбитража.' });
      reminders.push({ to: 'Бизнес', when: '3 рабочих дня', text: 'Приложите выгрузку из учётной системы за период пилота.' });
      nextAction = 'Арбитраж платформы по данным обеих сторон';
      break;
    case 'accepted':
      reasons.push('Пилот принят, деньги выплачены, кейс опубликован');
      nextAction = 'Подключить агента масштабирования: следующий шаг и эффект';
      break;
    default:
      reasons.push('Пилот закрыт');
      nextAction = '—';
  }

  const labels = { low: 'Низкий', medium: 'Средний', high: 'Высокий' };
  // До старта и после закрытия «день N из M» и перемотка даты не имеют смысла
  const timeless = !['in_progress', 'submitted'].includes(pilot.status);
  return {
    timeless,
    asOf: new Date(at).toISOString(),
    asOfLabel: timeless ? 'статус пилота' : label,
    day: day + 1,
    totalDays: pilot.durationDays,
    daysLeft,
    progressPct,
    status: pilot.status,
    risk: { level, label: labels[level], reasons },
    reminders,
    nextAction,
    kpi: { met: ks.met, total: ks.total },
    canDraftAct: ['submitted', 'disputed', 'accepted'].includes(pilot.status),
  };
}

function offlineCuratorSummary(f, pilot) {
  const base = {
    created: 'Пилот создан, но ещё не оплачен.',
    paid_escrow: 'Деньги в эскроу, работа вот-вот начнётся.',
    in_progress: `Пилот в работе: день ${f.day} из ${f.totalDays}, до дедлайна ${Math.max(0, f.daysLeft)} дн.`,
    submitted: `Результат сдан: выполнено ${f.kpi.met} из ${f.kpi.total} KPI.`,
    disputed: 'Идёт спор по результату.',
    accepted: 'Пилот принят по KPI.',
  }[pilot.status] || 'Пилот закрыт.';
  return `${base} Риск: ${f.risk.label.toLowerCase()}. ${f.risk.reasons[0] || ''}`.trim();
}

const SYSTEM_AGENT = 'Ты — агент платформы «К делу», сопровождаешь пилот внедрения ИИ в малом бизнесе. Пишешь по-русски, коротко, по делу, на «вы». Не меняешь цифры и даты из фактов. Отвечаешь строго JSON без пояснений.';

async function curate(pilot, executor, { asOf } = {}) {
  const facts = curatorFacts(pilot, executor, asOf);
  let source = 'offline';
  let summary = offlineCuratorSummary(facts, pilot);
  let reminders = facts.reminders;
  if (gigachat.isEnabled()) {
    try {
      const ai = await gigachat.chatJson(
        [
          { role: 'system', content: SYSTEM_AGENT },
          {
            role: 'user',
            content: `Пилот «${pilot.title}» (${pilot.clientName} → ${executor?.name}). Гипотеза: ${pilot.hypothesis || '—'}.
Факты (не меняй цифры): ${JSON.stringify({ ...facts, kpis: pilot.kpis })}
Сформулируй для владельца бизнеса сводку (2 предложения) и перепиши напоминания человеческим языком, сохранив адресата и срок.
Ответ: {"summary":"...","reminders":[{"to":"Бизнес|Исполнитель","when":"...","text":"..."}]}`,
          },
        ],
        { temperature: 0.3, maxTokens: 700 }
      );
      if (ai?.summary) {
        summary = String(ai.summary);
        if (Array.isArray(ai.reminders) && ai.reminders.length) {
          reminders = ai.reminders
            .filter((r) => r && r.text)
            .slice(0, 5)
            .map((r) => ({ to: String(r.to || 'Бизнес'), when: String(r.when || ''), text: String(r.text) }));
        }
        source = 'gigachat';
      }
    } catch (e) {
      console.warn('[curator] GigaChat недоступен, офлайн-режим:', e.message);
    }
  }
  return { agentId: 'agent-curator', source, ...facts, summary, reminders };
}

// Черновик акта приёмки — детерминированный документ, без ИИ
function actDraft(pilot, executor) {
  const ks = kpiSummary(pilot.kpis);
  const commission = pilot.commission ?? Math.round(pilot.amount * pilot.commissionRate);
  const payout = pilot.payout ?? pilot.amount - commission;
  const date = new Date().toLocaleDateString('ru-RU');
  const rows = ks.kpis.map(
    (k, i) =>
      `${i + 1}. ${k.name}: было ${k.baseline} ${k.unit}, цель ${k.target} ${k.unit}, факт ${k.actual ?? '—'} ${k.unit} — ${k.met === true ? 'достигнут' : k.met === false ? 'НЕ достигнут' : 'не измерен'}`
  );
  const text = [
    `АКТ ПРИЁМКИ РЕЗУЛЬТАТОВ ПИЛОТНОГО ПРОЕКТА № ${pilot.id.toUpperCase()}`,
    `г. Краснодар                                                    ${date}`,
    '',
    `Заказчик: ${pilot.clientName}`,
    `Исполнитель: ${executor?.name || '—'}${executor?.type ? ` (${executor.type.toLowerCase()})` : ''}`,
    'Основание: договор на пилот, заключённый по оферте платформы «К делу».',
    '',
    `1. Исполнитель выполнил пилотный проект «${pilot.title}» сроком ${pilot.durationDays} дн.`,
    '2. Результат оценивается по KPI, согласованным в карточке пилота:',
    ...rows.map((r) => `   ${r}`),
    `3. Итог: выполнено ${ks.met} из ${ks.total} KPI. ${ks.allMet ? 'Результат соответствует условиям приёмки.' : 'Результат требует обсуждения сторонами (возможен спор по регламенту платформы).'}`,
    `4. Стоимость пилота ${rub(pilot.amount)} удерживается на счёте эскроу. После подписания акта Заказчиком банк перечисляет Исполнителю ${rub(payout)}, вознаграждение платформы составляет ${rub(commission)} (${Math.round(pilot.commissionRate * 100)}%).`,
    '5. Стороны претензий по срокам и объёму работ не имеют / имеют (нужное подчеркнуть).',
    '',
    'Заказчик: ______________ /______________/        Исполнитель: ______________ /______________/',
  ].join('\n');
  return {
    agentId: 'agent-curator',
    title: 'Черновик акта приёмки',
    status: 'draft',
    requiresHumanSignature: true,
    checklist: ['Сверить фактические значения KPI с учётной системой', 'Проверить реквизиты сторон', 'Подписать обеим сторонам — платформа ничего не подписывает за вас'],
    text,
  };
}

// ---------- Агент масштабирования ----------

function achievement(k) {
  if (k.actual === undefined || k.actual === null) return 0;
  const span = k.baseline - k.target;
  if (span === 0) return 1;
  return Math.max(0, Math.min(1.5, (k.baseline - Number(k.actual)) / span));
}

function scalingFacts(pilot, diag, db) {
  const ach = pilot.kpis.length ? pilot.kpis.reduce((s, k) => s + achievement(k), 0) / pilot.kpis.length : 0;
  const report = diag?.report;
  const planned = report?.economics?.monthlySaving || 0;
  const monthly = Math.round((planned * Math.min(ach, 1.2)) / 1000) * 1000;
  const annual = monthly * 12;
  const proposals = [];

  // 1) Подписка на агента того же исполнителя — закрепить результат
  const own = db.agents.find((a) => a.executorId === pilot.executorId);
  if (own) {
    proposals.push({
      id: 'subscribe',
      title: `Закрепить результат: подключить «${own.name}» по подписке`,
      text: `Решение продолжит работать каждый день, исполнитель сопровождает его за ${rub(own.priceMonth)}/мес.` + (annual > 0
        ? ` Подписка окупается, если сохраняется хотя бы ${Math.max(1, Math.round(((own.priceMonth * 12) / annual) * 100))}% эффекта пилота.`
        : ' Окупаемость подписки посчитаем после оценки денежного эффекта (у пилота нет диагностики).'),
      cost: own.priceMonth * 12,
      effect: annual,
      agentId: own.id,
    });
  }

  // 2) Следующая задача из диагностики
  let next = null;
  if (diag) {
    const scen = diagnostic.alternativeScenario(diag, report?.scenarioKey);
    const price = Math.round(Math.min(pilot.amount, 200000) / 10000) * 10000;
    const synthetic = { industry: report?.industry, brief: { tags: [...scen.tags, report?.industry].filter(Boolean) }, pilot: { price } };
    const best = match(synthetic, db.executors, db.pilots, 1)[0];
    const expected = Math.round((monthly * 0.5) / 1000) * 1000; // [Д] консервативно: половина эффекта первого пилота
    next = { scenarioKey: scen.key, x: scen.x, title: `${pilot.clientName}: ${scen.x}`, kpis: scen.kpis({}), price, durationDays: 30, executorId: best?.executor.id, executorName: best?.executor.name };
    proposals.push({
      id: 'next',
      title: `Следующий пилот: ${scen.x}`,
      text: `В диагностике вы упоминали и эту проблему (${scen.title.toLowerCase()}). Подходящий исполнитель — ${best?.executor.name || 'из каталога'}. Оценка: ≈${rub(expected)}/мес экономии [допущение агента], пилот ≈${rub(price)} на 30 дней.`,
      cost: price,
      effect: expected * 12,
    });
  }

  // 3) Агент-функция
  proposals.push({
    id: 'accountant',
    title: 'Подключить «Помощника бухгалтера»',
    text: 'Разнесёт выписку, посчитает УСН и напомнит о сроках. Экономия ≈8 часов бухгалтера в месяц [допущение агента]; документы подписывает человек.',
    cost: 0,
    effect: 8 * 600 * 12,
    route: '#/agents/accountant',
  });

  return {
    achievementPct: Math.round(ach * 100),
    plannedMonthly: planned,
    monthly,
    annual,
    roi: pilot.amount ? Math.round((annual / pilot.amount) * 10) / 10 : null,
    paybackMonths: monthly > 0 ? Math.round((pilot.amount / monthly) * 10) / 10 : null,
    hasDiagnostic: Boolean(report),
    proposals,
    next,
  };
}

async function scale(pilot, diag, db) {
  const f = scalingFacts(pilot, diag, db);
  let source = 'offline';
  let recommendation = f.hasDiagnostic
    ? `Пилот выполнил план KPI на ${f.achievementPct}% и даёт ≈${rub(f.annual)} в год — вложения окупаются за ≈${String(f.paybackMonths).replace('.', ',')} мес. Рекомендуем закрепить результат и взяться за следующую задачу из диагностики.`
    : `Пилот выполнил план KPI на ${f.achievementPct}%. Денежный эффект не посчитан: у пилота нет диагностики с оценкой потерь.`;
  if (gigachat.isEnabled()) {
    try {
      const ai = await gigachat.chatJson(
        [
          { role: 'system', content: SYSTEM_AGENT },
          {
            role: 'user',
            content: `Принятый пилот «${pilot.title}». Факты (цифры не меняй): ${JSON.stringify({ achievementPct: f.achievementPct, annual: f.annual, paybackMonths: f.paybackMonths, proposals: f.proposals.map((p) => p.title) })}.
Напиши владельцу рекомендацию следующего шага в 2–3 предложениях. Ответ: {"recommendation":"..."}`,
          },
        ],
        { temperature: 0.4, maxTokens: 400 }
      );
      if (ai?.recommendation) {
        recommendation = String(ai.recommendation);
        source = 'gigachat';
      }
    } catch (e) {
      console.warn('[scaling] GigaChat недоступен, офлайн-режим:', e.message);
    }
  }
  return { agentId: 'agent-scaling', source, recommendation, ...f };
}

// ---------- Помощник бухгалтера: классификатор на GigaChat ----------

async function accountantClassify(items, categories) {
  if (!gigachat.isEnabled()) throw new Error('GigaChat не настроен — офлайн-режим');
  const list = categories.map((c) => `${c.id} — ${c.name}`).join('\n');
  // Назначения платежей могут содержать ФИО — обезличиваем перед отправкой (152-ФЗ)
  const masked = items.map((i) => ({
    id: i.id,
    amount: i.amount,
    counterparty: String(i.counterparty || '').replace(/[А-ЯЁ][а-яё]+\s+[А-ЯЁ]\.\s?[А-ЯЁ]\./g, '[ФИО]'),
    purpose: String(i.purpose || '').replace(/[А-ЯЁ][а-яё]+\s+[А-ЯЁ][а-яё]+\s+[А-ЯЁ][а-яё]+/g, '[ФИО]'),
  }));
  const res = await gigachat.chatJson(
    [
      { role: 'system', content: 'Ты помогаешь бухгалтеру малого бизнеса разнести банковские операции по статьям. Отвечаешь строго JSON-массивом.' },
      {
        role: 'user',
        content: `Статьи:\n${list}\n\nОперации:\n${JSON.stringify(masked)}\n\nДля каждой операции выбери id статьи из списка. Если не уверен — выбери статью «Прочее». Ответ: [{"id":"...","category":"...","reason":"до 10 слов"}]`,
      },
    ],
    { temperature: 0.1, maxTokens: 1200 }
  );
  return Array.isArray(res) ? res : res?.items || [];
}

module.exports = {
  STAGES,
  BUILTIN_AGENTS,
  MARKET_SEED,
  curatorFacts,
  curate,
  actDraft,
  scalingFacts,
  scale,
  accountantClassify,
};
