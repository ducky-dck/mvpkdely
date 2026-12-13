'use strict';
// Пилот с KPI и имитацией эскроу.
// Статусы: created → paid_escrow → in_progress → submitted → accepted | disputed
// Спор: disputed → accepted (решение в пользу исполнителя) | refunded (возврат бизнесу).
// Реальных платежей нет: «деньги» — записи в журнале (ledger).
const config = require('./config');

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

// Остаток в эскроу по записям журнала — общий для пилотов и конкурсов (lib/contests.js).
function ledgerBalance(entries) {
  return entries.reduce((sum, l) => sum + (l.type === 'escrow_hold' ? l.amount : 0) - (['payout', 'commission', 'refund'].includes(l.type) ? l.amount : 0), 0);
}

function escrowBalance(db, pilotId) {
  return ledgerBalance(db.ledger.filter((l) => l.pilotId === pilotId));
}

function addLedger(db, newId, pilot, type, amount, note) {
  db.ledger.push({ id: newId('tx'), pilotId: pilot.id, type, amount, note, at: new Date().toISOString() });
}

function createPilot(db, newId, { diagnostic, executor, amount, durationDays, kpis, title }) {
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
    status: 'created',
    // оплата через банк-партнёра или тестовый журнал (имитация): от этого зависит «Подтверждено платформой» у кейса конкурса
    paymentMode: config.payments,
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
      updateRating(db, pilot.executorId, stars);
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
  if (t.to === 'accepted') {
    // событие «результат принят по KPI»: например, помощник предлагает исполнителю кейс в резюме (lib/verified-case.js)
    for (const fn of acceptedHooks) {
      try {
        fn(db, newId, pilot);
      } catch (e) {
        console.warn('[pilots] обработчик приёмки:', e.message); // приёмка уже состоялась — не ломаем её
      }
    }
  }
  return pilot;
}

const acceptedHooks = [];
function onAccepted(fn) {
  if (!acceptedHooks.includes(fn)) acceptedHooks.push(fn);
}

function makeCase(db, pilot) {
  if (db.cases.some((c) => c.pilotId === pilot.id)) return;
  db.cases.push({
    id: `case-${pilot.id}`,
    executorId: pilot.executorId,
    pilotId: pilot.id,
    ownerId: pilot.ownerId || null, // в рейтинге считаются разные заказчики (lib/matching.js)
    clientName: pilot.clientName,
    title: pilot.title,
    amount: pilot.amount,
    durationDays: pilot.durationDays,
    kpis: pilot.kpis,
    stars: pilot.review?.stars,
    review: pilot.review?.text,
    verified: true,
    verifiedBy: 'Приёмка по KPI на платформе + эскроу',
    createdAt: new Date().toISOString(),
  });
}

function updateRating(db, executorId, stars) {
  const ex = db.executors.find((e) => e.id === executorId);
  if (!ex) return;
  ex.rating = Math.round(((ex.rating * ex.reviews + stars) / (ex.reviews + 1)) * 100) / 100;
  ex.reviews += 1;
}

module.exports = {
  STATUS_LABELS,
  TRANSITIONS,
  PilotError,
  createPilot,
  transition,
  kpiSummary,
  escrowBalance,
  ledgerBalance,
  onAccepted,
};
