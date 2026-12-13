'use strict';
// Матчинг брифа с исполнителями: прозрачный скоринг, чтобы владелец понимал «почему этот».

const REGION_SCORE = {
  'Краснодарский край': 1,
  'Ростовская область': 0.7,
  'Республика Адыгея': 0.9,
  'Ставропольский край': 0.6,
};

const WEIGHTS = { tags: 40, industry: 15, cases: 15, rating: 15, region: 10, budget: 5 };

function lc(a) {
  return (a || []).map((s) => String(s).toLowerCase());
}

function scoreExecutor(executor, report, cases) {
  const briefTags = lc(report.brief?.tags);
  const exTags = lc(executor.tags);
  const matchedTags = executor.tags.filter((t) => briefTags.includes(t.toLowerCase()));
  // доля закрытых тегов брифа (отрасль считаем отдельно)
  const industry = (report.industry || '').toLowerCase();
  const briefSkillTags = briefTags.filter((t) => t !== industry);
  const skillMatched = briefSkillTags.filter((t) => exTags.includes(t));
  const tagScore = briefSkillTags.length ? skillMatched.length / briefSkillTags.length : 0;

  const industryMatch = lc(executor.industries).includes(industry) || exTags.includes(industry);
  const exCases = cases.filter((c) => c.executorId === executor.id && c.verified);
  // несколько кейсов у одного заказчика считаются за один — так не накрутить рейтинг «своими» пилотами
  const clients = new Set(exCases.map((c) => c.ownerId || c.clientName || c.id)).size;
  const caseScore = Math.min(clients, 3) / 3;
  const ratingScore = Math.max(0, (executor.rating - 3.5) / 1.5); // 3.5→0, 5.0→1
  const regionScore = REGION_SCORE[executor.region] ?? (executor.remote ? 0.4 : 0.1);
  const price = report.pilot?.price || 250000;
  const budgetFit = executor.priceFrom <= price;

  const score =
    WEIGHTS.tags * tagScore +
    WEIGHTS.industry * (industryMatch ? 1 : 0) +
    WEIGHTS.cases * caseScore +
    WEIGHTS.rating * ratingScore +
    WEIGHTS.region * regionScore +
    WEIGHTS.budget * (budgetFit ? 1 : 0);

  const reasons = [];
  if (skillMatched.length) reasons.push(`Компетенции под задачу: ${skillMatched.join(', ')}`);
  if (industryMatch) reasons.push(`Опыт в отрасли «${report.industry}»`);
  if (exCases.length) reasons.push(`Подтверждённых кейсов: ${exCases.length} (приняты по KPI)`);
  if (regionScore >= 0.9) reasons.push(`Работает в регионе: ${executor.city}`);
  if (!budgetFit) reasons.push(`⚠ Минимальный чек ${executor.priceFrom.toLocaleString('ru-RU')} ₽ выше бюджета пилота`);
  if (!executor.verified) reasons.push('⚠ Профиль ещё не верифицирован платформой');

  return {
    executorId: executor.id,
    score: Math.round(score),
    matchedTags,
    budgetFit,
    reasons,
  };
}

function match(report, executors, cases, limit = 5) {
  return executors
    .map((e) => ({ ...scoreExecutor(e, report, cases), executor: e }))
    .sort((a, b) => b.score - a.score || b.executor.rating - a.executor.rating)
    .slice(0, limit);
}

module.exports = { match, scoreExecutor, WEIGHTS };
