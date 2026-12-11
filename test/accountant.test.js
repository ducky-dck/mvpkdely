'use strict';
const test = require('node:test');
const assert = require('node:assert');

const acc = require('../lib/accountant');

test('бухгалтер: парсинг выписки (в т.ч. \\r\\n, пустые строки, битые строки)', () => {
  const st = acc.loadTestStatement();
  assert.ok(st.ops.length >= 40 && st.ops.length <= 50, `операций: ${st.ops.length}`);
  assert.deepStrictEqual(st.warnings, []);
  assert.strictEqual(st.company.taxSystem, 'УСН доходы 6%');
  assert.strictEqual(st.company.employer, true);
  for (const o of st.ops) {
    assert.match(o.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.strictEqual(typeof o.amount, 'number');
    assert.ok(o.date >= '2026-10-01' && o.date <= '2026-12-10');
    assert.ok(o.inn === '' || /^\d{10}$/.test(o.inn));
  }

  const csv = 'date;amount;counterparty;inn;purpose\r\n\r\n02.10.2026;-100,50;ООО «Тест»;1234567890;Оплата; с точкой с запятой\r\nкривая строка\r\n2026-13-01;10;X;;Y\r\n2026-10-03;abc;X;;Y\r\n';
  const ops = acc.parseStatement(csv);
  assert.strictEqual(ops.length, 1);
  assert.deepStrictEqual(
    { date: ops[0].date, amount: ops[0].amount, purpose: ops[0].purpose },
    { date: '2026-10-02', amount: -100.5, purpose: 'Оплата; с точкой с запятой' }
  );
  assert.strictEqual(ops.warnings.length, 3);
});

test('бухгалтер: правила раскладывают ≥ 85% операций', async () => {
  const st = acc.loadTestStatement();
  const ops = await acc.categorize(st.ops);
  const byRules = ops.filter((o) => o.source === 'rules').length;
  assert.ok(byRules / ops.length >= 0.85, `правилами: ${byRules}/${ops.length}`);
  const review = ops.filter((o) => o.source === 'needs_review');
  assert.ok(review.length >= 2 && review.length <= 3);
  assert.ok(review.every((o) => o.category === 'needs_review' && o.confidence === 0));
  for (const o of ops) {
    assert.ok(o.categoryName && o.reason);
    assert.ok(o.confidence >= 0 && o.confidence <= 1);
  }
});

test('бухгалтер: переводы между своими счетами не попадают в доход', async () => {
  const st = acc.loadTestStatement();
  const ops = await acc.categorize(st.ops);
  const own = ops.filter((o) => o.category === 'own_transfer');
  assert.ok(own.length >= 1 && own.every((o) => o.amount > 0));
  const usn = acc.calcUsn(ops);
  const withoutOwn = acc.calcUsn(ops.filter((o) => o.category !== 'own_transfer'));
  assert.strictEqual(usn.income, withoutOwn.income);
  assert.strictEqual(usn.excludedTransfers, 300000);
  // возврат покупателю уменьшает доход
  assert.strictEqual(usn.income, Math.round(usn.incomeGross + usn.acquiringFees - usn.refunds));
  // комиссия банка, удержанная при эквайринге, входит в доход (УСН «доходы»)
  assert.ok(usn.acquiringFees > 0);
});

test('бухгалтер: уменьшение налога на взносы — не больше 50%', async () => {
  const ops = await acc.categorize(acc.loadTestStatement().ops);
  const usn = acc.calcUsn(ops);
  assert.ok(usn.insurancePaid > 0);
  assert.ok(usn.reduction <= usn.taxBeforeReduction * 0.5);
  assert.strictEqual(usn.taxToPay, usn.taxBeforeReduction - usn.reduction);
  assert.ok(Number.isInteger(usn.taxToPay));
  assert.ok(usn.explain.length >= 5);
  assert.match(usn.disclaimer, /черновик, проверьте с бухгалтером/);
  // маленькие взносы — уменьшаем на всю сумму
  const small = acc.calcUsn(ops, { insurancePaidInPeriod: 1000 });
  assert.strictEqual(small.reduction, 1000);
  // авансы вычитаются, к уплате не уходит в минус
  const adv = acc.calcUsn(ops, { previousAdvancesPaid: 10_000_000 });
  assert.strictEqual(adv.taxToPay, 0);
  // порог НДС
  assert.ok(usn.warnings.some((w) => /НДС/.test(w)));
  const low = acc.calcUsn(ops, { annualRevenueEstimate: 5_000_000 });
  assert.ok(!low.warnings.some((w) => /порог освобождения от НДС/.test(w)));
});

test('бухгалтер: classify с ошибкой не ломает run — операции остаются needs_review', async () => {
  let calls = 0;
  const res = await acc.run({
    classify: async () => {
      calls += 1;
      throw new Error('GigaChat недоступен');
    },
  });
  assert.strictEqual(calls, 1, 'classify вызывается одним батчем');
  assert.ok(res.summary.needsReview >= 2);
  assert.ok(res.ops.every((o) => o.source !== 'ai'));

  // мусор и неизвестные статьи тоже игнорируются
  const garbage = await acc.run({
    classify: async (items) => [null, 42, { id: items[0].id, category: 'вымышленная' }, { id: 'op-999', category: 'rent' }, { id: items[1].id, category: 'needs_review' }],
  });
  assert.strictEqual(garbage.summary.needsReview, res.summary.needsReview);
  const notArray = await acc.run({ classify: async () => 'не json' });
  assert.strictEqual(notArray.summary.needsReview, res.summary.needsReview);
});

test('бухгалтер: classify с валидным ответом проставляет source ai', async () => {
  let seen;
  const res = await acc.run({
    classify: async (items, categories) => {
      seen = { items, categories };
      return items.map((i) => ({ id: i.id, category: i.amount > 0 ? 'revenue_b2b' : 'raw_materials', reason: 'похоже на поставщика/клиента' }));
    },
  });
  assert.ok(seen.items.every((i) => 'id' in i && 'counterparty' in i && 'purpose' in i && 'amount' in i));
  assert.ok(seen.categories.every((c) => c.id !== 'needs_review'));
  const ai = res.ops.filter((o) => o.source === 'ai');
  assert.strictEqual(ai.length, seen.items.length);
  assert.ok(ai.every((o) => o.confidence > 0 && o.confidence < 1 && /^ИИ:/.test(o.reason)));
  assert.strictEqual(res.summary.needsReview, 0);
  assert.strictEqual(res.summary.autoShare, 1);
});

test('бухгалтер: ничего не отправляется, все черновики требуют подписи человека', async () => {
  const res = await acc.run();
  const forbidden = /send|submit|dispatch|transmit|отправ/i;
  for (const key of Object.keys(acc)) {
    assert.ok(!forbidden.test(key), `экспорт ${key}`);
  }
  (function walk(v, p) {
    assert.notStrictEqual(typeof v, 'function', `функция в результате: ${p}`);
    if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) {
        assert.ok(!forbidden.test(k), `поле ${p}.${k}`);
        walk(x, `${p}.${k}`);
      }
    }
  })(res, 'res');

  const drafts = [...res.drafts.payments, ...res.drafts.reports];
  assert.ok(res.drafts.payments.length >= 1 && res.drafts.reports.length >= 2);
  for (const d of drafts) {
    assert.strictEqual(d.status, 'draft');
    assert.strictEqual(d.requiresHumanSignature, true);
    assert.ok(Array.isArray(d.checklist) && d.checklist.length > 0);
  }
  const pay = res.drafts.payments[0];
  assert.strictEqual(pay.amount, res.usn.taxToPay);
  assert.strictEqual(pay.recipient.inn, '7727406020');
  assert.strictEqual(pay.fields['104_kbk'], '18201061201010000510');
  const notice = res.drafts.reports.find((r) => r.type === 'tax_notice');
  assert.strictEqual(notice.lines[0].kbk, '18210501011011000110');
  assert.strictEqual(notice.lines[0].oktmo, '03701000');
  assert.ok(res.integrations.every((i) => i.status === 'stub'));
  assert.match(res.disclaimer, /черновик/);
});

test('бухгалтер: календарь сроков и перенос с выходных', () => {
  const list = acc.deadlines('2026-12-11');
  const dates = list.map((d) => d.date);
  assert.deepStrictEqual([...dates].sort(), dates, 'отсортировано');
  assert.ok(list.some((d) => d.date === '2026-12-25' && d.kind === 'notice'));
  assert.ok(list.some((d) => d.date === '2026-12-28' && d.kind === 'payment'));
  assert.ok(list.every((d) => d.daysLeft >= 0 && d.daysLeft <= 90));
  assert.strictEqual(list.find((d) => d.date === '2026-12-25').daysLeft, 14);

  // 28.11.2026 — суббота: уплата ЕНП переносится на понедельник 30.11
  assert.strictEqual(new Date(Date.UTC(2026, 10, 28)).getUTCDay(), 6);
  const nov = acc.deadlines('2026-11-01');
  const shifted = nov.find((d) => d.shiftedFrom === '2026-11-28');
  assert.ok(shifted, 'есть перенесённый срок');
  assert.strictEqual(shifted.date, '2026-11-30');
  assert.strictEqual(shifted.kind, 'payment');
  assert.ok(!nov.some((d) => d.date === '2026-11-28'));
  for (const d of nov) {
    const day = new Date(d.date + 'T00:00:00Z').getUTCDay();
    assert.ok(day !== 0 && day !== 6, `${d.date} — выходной`);
  }
});
