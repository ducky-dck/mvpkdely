'use strict';
// Матчинг брифа с исполнителями: прозрачный скоринг, чтобы владелец понимал «почему этот».
// Репутация считается только по пилотам на платформе: сколько принято, какая доля KPI выполнена,
// были ли возвраты денег. Отзывы и звёзды в подбор не входят.
const { kpiMet } = require('./pilots');

const REGION_SCORE = {
  'Краснодарский край': 1,
  'Ростовская область': 0.7,
  'Республика Адыгея': 0.9,
  'Ставропольский край': 0.6,
};

const WEIGHTS = { tags: 40, industry: 15, reputation: 30, region: 10, budget: 5 };
const DEFAULT_LIMIT = 3;

function lc(a) {
  return (a || []).map((s) => String(s).toLowerCase());
}

// Репутация исполнителя по завершённым пилотам.
// score = уверенность (до 3 принятых пилотов) × доля выполненных KPI × доля пилотов без возврата.
function reputation(executorId, pilots) {
  const own = (pilots || []).filter((p) => p.executorId === executorId);
  const accepted = own.filter((p) => p.status === 'accepted');
  const refunded = own.filter((p) => p.status === 'refunded').length;
  const kpis = accepted.flatMap((p) => p.kpis || []);
  const kpiTotal = kpis.length;
  const kpiDone = kpis.filter((k) => kpiMet(k) === true).length;
  const hiddenPassed = accepted.filter((p) => p.referenceResult?.passed).length;
  const finished = accepted.length + refunded;
  const score = accepted.length && kpiTotal
    ? (Math.min(accepted.length, 3) / 3) * (kpiDone / kpiTotal) * (accepted.length / finished)
    : 0;
  return { accepted: accepted.length, refunded, kpiDone, kpiTotal, hiddenPassed, score: Math.round(score * 1000) / 1000 };
}

function scoreExecutor(executor, report, pilots) {
  const briefTags = lc(report.brief?.tags);
  const exTags = lc(executor.tags);
  const matchedTags = executor.tags.filter((t) => briefTags.includes(t.toLowerCase()));
  // доля закрытых тегов брифа (отрасль считаем отдельно)
  const industry = (report.industry || '').toLowerCase();
  const briefSkillTags = briefTags.filter((t) => t !== industry);
  const skillMatched = briefSkillTags.filter((t) => exTags.includes(t));
  const tagScore = briefSkillTags.length ? skillMatched.length / briefSkillTags.length : 0;

  const industryMatch = lc(executor.industries).includes(industry) || exTags.includes(industry);
  const rep = reputation(executor.id, pilots);
  const regionScore = REGION_SCORE[executor.region] ?? (executor.remote ? 0.4 : 0.1);
  const price = report.pilot?.price || 250000;
  const budgetFit = executor.priceFrom <= price;

  const score =
    WEIGHTS.tags * tagScore +
    WEIGHTS.industry * (industryMatch ? 1 : 0) +
    WEIGHTS.reputation * rep.score +
    WEIGHTS.region * regionScore +
    WEIGHTS.budget * (budgetFit ? 1 : 0);

  const reasons = [];
  if (skillMatched.length) reasons.push(`Компетенции под задачу: ${skillMatched.join(', ')}`);
  if (industryMatch) reasons.push(`Опыт в отрасли «${report.industry}»`);
  if (rep.accepted) reasons.push(`Принятых пилотов: ${rep.accepted}, KPI выполнено ${rep.kpiDone} из ${rep.kpiTotal}`);
  else reasons.push('Пока нет принятых пилотов на платформе');
  if (rep.hiddenPassed) reasons.push(`Прошли проверку на скрытых примерах: ${rep.hiddenPassed}`);
  if (rep.refunded) reasons.push(`⚠ Пилотов с возвратом денег бизнесу: ${rep.refunded}`);
  if (regionScore >= 0.9) reasons.push(`Работает в регионе: ${executor.city}`);
  if (!budgetFit) reasons.push(`⚠ Минимальный чек ${executor.priceFrom.toLocaleString('ru-RU')} ₽ выше бюджета пилота`);
  if (!executor.verified) reasons.push('⚠ Профиль ещё не верифицирован платформой');

  return {
    executorId: executor.id,
    score: Math.round(score),
    matchedTags,
    budgetFit,
    reputation: rep,
    reasons,
  };
}

function match(report, executors, pilots, limit = DEFAULT_LIMIT) {
  return executors
    .map((e) => ({ ...scoreExecutor(e, report, pilots), executor: e }))
    .sort((a, b) => b.score - a.score || b.reputation.accepted - a.reputation.accepted)
    .slice(0, limit);
}

module.exports = { match, scoreExecutor, reputation, WEIGHTS, DEFAULT_LIMIT };
