'use strict';
// Пилот с KPI и имитацией эскроу.
// Статусы: created → paid_escrow → in_progress → submitted → accepted | disputed
// Спор: disputed → accepted (решение в пользу исполнителя) | refunded (возврат бизнесу).
// Реальных платежей нет: «деньги» — записи в журнале (ledger).
// Если у пилота есть эталон со скрытыми примерами (lib/reference.js), принять пилот можно
// только после того, как решение прошло проверку на этих примерах.
const config = require('./config');
const reference = require('./reference');

const STATUS_LABELS = {
  created: 'Создан',
  paid_escrow: 'Оплачен в эскроу',
  in_progress: 'В работе',
  submitted: 'Сдан',
  accepted: 'Принят',
  disputed: 'Спор',
  refunded: 'Возврат',
  cancelled: 'Отменён',
};

// action → { from: [...], to }
const TRANSITIONS = {
  pay: { from: ['created'], to: 'paid_escrow' },
  start: { from: ['paid_escrow'], to: 'in_progress' },
  submit: { from: ['in_progress'], to: 'submitted' },
  accept: { from: ['submitted'], to: 'accepted' },
  dispute: { from: ['submitted'], to: 'disputed' },
  resolve_accept: { from: ['disputed'], to: 'accepted' },
  resolve_refund: { from: ['disputed'], to: 'refunded' },
  cancel: { from: ['created'], to: 'cancelled' },
};

class PilotError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function kpiMet(k) {
  if (k.actual === undefined || k.actual === null || k.actual === '') return null;
  const actual = Number(k.actual);
  return k.target < k.baseline ? actual <= k.target : actual >= k.target;
}

function kpiSummary(kpis) {
  const evaluated = kpis.map((k) => ({ ...k, met: kpiMet(k) }));
  const measured = evaluated.filter((k) => k.met !== null);
  const met = measured.filter((k) => k.met).length;
  return { kpis: evaluated, met, total: kpis.length, allMet: measured.length === kpis.length && met === kpis.length };
}

function escrowBalance(db, pilotId) {
  return db.ledger
    .filter((l) => l.pilotId === pilotId)
    .reduce((sum, l) => sum + (l.type === 'escrow_hold' ? l.amount : 0) - (['payout', 'commission', 'refund'].includes(l.type) ? l.amount : 0), 0);
}

function addLedger(db, newId, pilot, type, amount, note) {
  db.ledger.push({ id: newId('tx'), pilotId: pilot.id, type, amount, note, at: new Date().toISOString() });
}

function createPilot(db, newId, { diagnostic, executor, amount, durationDays, kpis, title, examples, rng }) {
  if (!executor) throw new PilotError('Исполнитель не найден', 404);
  const amt = Math.round(Number(amount));
  if (!Number.isFinite(amt) || amt < 10000 || amt > 10_000_000) throw new PilotError('Сумма пилота — от 10 000 до 10 000 000 ₽');
  const days = Math.round(Number(durationDays));
  if (!Number.isFinite(days) || days < 7 || days > 120) throw new PilotError('Срок пилота — от 7 до 120 дней');
  if (!Array.isArray(kpis) || kpis.length === 0) throw new PilotError('Нужен хотя бы один KPI');
  if (kpis.length > 5) throw new PilotError('Не больше 5 KPI на пилот');
  for (const k of kpis) {
    if (!k || !String(k.name || '').trim()) throw new PilotError('У каждого KPI должно быть название');
    if (!Number.isFinite(Number(k.baseline)) || !Number.isFinite(Number(k.target))) throw new PilotError(`KPI «${String(k.name).slice(0, 60)}»: укажите числа «сейчас» и «цель»`);
    if (Number(k.baseline) === Number(k.target)) throw new PilotError(`KPI «${String(k.name).slice(0, 60)}»: цель должна отличаться от текущего значения`);
  }

  const hasExamples = Array.isArray(examples) && examples.some((e) => String(e?.input ?? '').trim() || String(e?.expected ?? '').trim());
  const ref = hasExamples ? reference.buildReference(examples, rng ? { rng } : {}) : null;

  const now = new Date().toISOString();
  const pilot = {
    id: newId('pl'),
    diagnosticId: diagnostic?.id || null,
    executorId: executor.id,
    clientName: diagnostic?.business?.company || 'Компания',
    title: title || diagnostic?.report?.brief?.title || 'Пилот',
    hypothesis: diagnostic?.report?.hypothesis || '',
    amount: amt,
    durationDays: days,
    kpis: kpis.map((k) => ({
      name: String(k.name).trim().slice(0, 120),
      baseline: Number(k.baseline),
      target: Number(k.target),
      unit: String(k.unit || '').slice(0, 20),
    })),
    reference: ref,
    referenceResult: null,
    status: 'created',
    commissionRate: config.commissionRate,
    commission: null,
    payout: null,
    history: [{ status: 'created', at: now, note: 'Карточка пилота создана' }],
    createdAt: now,
    updatedAt: now,
  };
  db.pilots.push(pilot);
  return pilot;
}

function transition(db, newId, pilot, action, payload = {}) {
  const t = TRANSITIONS[action];
  if (!t) throw new PilotError(`Неизвестное действие: ${action}`);
  if (!t.from.includes(pilot.status)) {
    throw new PilotError(
      `Нельзя выполнить «${action}» из статуса «${STATUS_LABELS[pilot.status]}»`,
      409
    );
  }
  const now = new Date().toISOString();
  let note = '';

  switch (action) {
    case 'pay':
      addLedger(db, newId, pilot, 'escrow_hold', pilot.amount, 'Сумма зарезервирована в эскроу банка-партнёра (имитация)');
      note = `В эскроу удерживается ${pilot.amount.toLocaleString('ru-RU')} ₽`;
      break;
    case 'start':
      pilot.startedAt = now;
      pilot.deadline = new Date(Date.now() + pilot.durationDays * 86400000).toISOString();
      note = 'Исполнитель приступил к работе';
      break;
    case 'submit': {
      const actuals = payload.kpiActuals || {};
      const updated = pilot.kpis.map((k, i) => ({
        ...k,
        actual: actuals[i] !== undefined && actuals[i] !== null && actuals[i] !== '' ? Number(actuals[i]) : k.actual,
      }));
      if (updated.some((k) => k.actual === undefined || !Number.isFinite(k.actual))) {
        throw new PilotError('Укажите фактические значения всех KPI');
      }
      pilot.kpis = updated; // меняем пилот только после успешной проверки
      pilot.report = String(payload.report || '').slice(0, 2000);
      const s = kpiSummary(pilot.kpis);
      note = `Результат сдан: KPI выполнено ${s.met} из ${s.total}`;
      break;
    }
    case 'accept':
      if (pilot.reference && !pilot.referenceResult) {
        throw new PilotError('Сначала проверьте решение на скрытых эталонных примерах', 409);
      }
      if (pilot.reference && !pilot.referenceResult.passed) {
        const r = pilot.referenceResult;
        throw new PilotError(
          `Решение не прошло проверку на скрытых примерах: верно ${r.correct} из ${r.total}. Деньги остаются в эскроу, можно открыть спор`,
          409
        );
      }
    // falls through
    case 'resolve_accept': {
      const commission = Math.round(pilot.amount * pilot.commissionRate);
      pilot.commission = commission;
      pilot.payout = pilot.amount - commission;
      addLedger(db, newId, pilot, 'commission', commission, `Комиссия платформы ${Math.round(pilot.commissionRate * 100)}%`);
      addLedger(db, newId, pilot, 'payout', pilot.payout, 'Выплата исполнителю из эскроу');
      const stars = Math.min(5, Math.max(1, Math.round(Number(payload.stars) || 5)));
      pilot.review = { stars, text: String(payload.review || '').slice(0, 500) };
      pilot.acceptedAt = now;
      makeCase(db, pilot);
      note =
        action === 'accept'
          ? 'Пилот принят по KPI. Результат опубликован как подтверждённый кейс'
          : 'Спор решён в пользу исполнителя, пилот принят';
      break;
    }
    case 'dispute':
      if (!String(payload.reason || '').trim()) throw new PilotError('Опишите причину спора');
      pilot.dispute = { reason: String(payload.reason).trim().slice(0, 1000), openedAt: now };
      note = 'Открыт спор. Деньги остаются в эскроу до решения';
      break;
    case 'resolve_refund':
      addLedger(db, newId, pilot, 'refund', escrowBalance(db, pilot.id), 'Возврат бизнесу из эскроу');
      note = 'Спор решён в пользу бизнеса, деньги возвращены';
      break;
    case 'cancel':
      note = 'Пилот отменён до оплаты';
      break;
  }

  pilot.status = t.to;
  pilot.updatedAt = now;
  pilot.history.push({ status: t.to, at: now, note });
  return pilot;
}

// Проверка решения на скрытых примерах: один раз, после сдачи и до приёмки.
function checkReference(pilot, answers) {
  if (!pilot.reference) throw new PilotError('У этого пилота нет эталонных примеров');
  if (pilot.status !== 'submitted') throw new PilotError('Проверить решение можно после сдачи и до приёмки', 409);
  if (pilot.referenceResult) throw new PilotError('Проверка на скрытых примерах уже проведена', 409);
  const result = reference.evaluate(pilot.reference, answers);
  const now = new Date().toISOString();
  pilot.referenceResult = result;
  pilot.updatedAt = now;
  pilot.history.push({
    status: pilot.status,
    at: now,
    note: `Проверка на скрытых примерах: верно ${result.correct} из ${result.total}, ${result.passed ? 'пройдена' : 'не пройдена'} (порог ${Math.round(result.minAccuracy * 100)}%)`,
  });
  return pilot;
}

function makeCase(db, pilot) {
  if (db.cases.some((c) => c.pilotId === pilot.id)) return;
  db.cases.push({
    id: `case-${pilot.id}`,
    executorId: pilot.executorId,
    pilotId: pilot.id,
    clientName: pilot.clientName,
    title: pilot.title,
    amount: pilot.amount,
    durationDays: pilot.durationDays,
    kpis: pilot.kpis,
    stars: pilot.review?.stars,
    review: pilot.review?.text,
    reference: pilot.referenceResult
      ? { correct: pilot.referenceResult.correct, total: pilot.referenceResult.total, accuracy: pilot.referenceResult.accuracy }
      : null,
    verified: true,
    verifiedBy: pilot.referenceResult?.passed
      ? 'Приёмка по KPI и скрытым эталонным примерам + эскроу'
      : 'Приёмка по KPI на платформе + эскроу',
    createdAt: new Date().toISOString(),
  });
}

module.exports = {
  STATUS_LABELS,
  TRANSITIONS,
  PilotError,
  createPilot,
  transition,
  checkReference,
  kpiSummary,
  kpiMet,
  escrowBalance,
};
