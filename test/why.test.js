'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kdelu-why-'));
process.env.DATA_FILE = path.join(tmp, 'db.json');
process.env.AI_MODE = 'demo';

const { whyFor, lastQuestion } = require('../lib/why');
const plans = require('../lib/plans');
const assistant = require('../lib/assistant');

// Типичные уточняющие вопросы помощника бизнесу → ожидаемая тема
const CASES = {
  salary: ['Какая средняя зарплата у администратора?', 'Сколько примерно получает бухгалтер — оклад на руки до НДФЛ?', 'Подскажите зарплату сотрудника и бюджет на внедрение?'],
  staff: ['Сколько у вас менеджеров?', 'Сколько сотрудников сейчас отвечает клиентам?', 'Какой штат в отделе продаж?'],
  time: ['Сколько часов в неделю бухгалтер тратит на сверку?', 'Сколько времени занимает подготовка отчёта?', 'Это полдня в неделю или больше?'],
  volume: ['Сколько накладных приходит в месяц?', 'Сколько заявок в день вы получаете?', 'Примерно сколько отзывов приходит на точку?'],
  programs: ['В какой программе ведёте учёт — 1С или Excel?', 'У вас iiko или r_keeper?', 'Заявки приходят в amoCRM, Битрикс24 или в мессенджеры?'],
  budget: ['Какой бюджет готовы выделить?', 'Сколько готовы потратить на внедрение?', 'На какой бюджет в месяц ориентируетесь?'],
  goal: ['Хотите сократить штат или освободить время сотрудников?', 'Цель — уменьшить число сотрудников или разгрузить их?', 'Вам важнее высвободить время или сократить расходы на персонал?'],
  losses: ['Сколько заявок в месяц теряете?', 'Как часто бывают ошибки в накладных?', 'Есть ли недостачи или штрафы от поставщиков?'],
};

test('каждая тема узнаётся на типичных формулировках вопросов помощника', () => {
  for (const [topic, qs] of Object.entries(CASES))
    for (const q of qs) {
      const w = whyFor(`Понял задачу. ${q}`);
      assert.ok(w, `тема не узнана: ${q}`);
      assert.strictEqual(w.topic, topic, q);
      assert.ok(w.text.length > 40 && w.text.length < 400, `пояснение 1–2 предложения: ${w.text}`);
    }
});

test('берётся последнее предложение с «?»; без вопроса или с незнакомой темой — null', () => {
  assert.strictEqual(lastQuestion('Хорошо. **Сколько заявок в день?** Ответьте, пожалуйста.'), 'Сколько заявок в день?');
  assert.strictEqual(whyFor('Сколько у вас менеджеров? И какая у них зарплата?').topic, 'salary');
  assert.strictEqual(whyFor('Подготовил три варианта решения. Выберите подходящий.'), null);
  assert.strictEqual(whyFor(''), null);
  assert.strictEqual(whyFor('Чем могу помочь?'), null);
  assert.strictEqual(whyFor('Как называется ваша пекарня?'), null);
  assert.strictEqual(whyFor('Вы уже сократили кого-нибудь?'), null); // «сократили» — не выбор цели
});

test('пример стоимости часа считается по формуле lib/plans.js', () => {
  const hour = Math.round((45000 * plans.CONTRIB) / plans.HOURS_MONTH);
  assert.strictEqual(hour, 357);
  const { text } = whyFor('Какая средняя зарплата у сотрудников?');
  assert.ok(text.includes(plans.rub(hour)), text);
  assert.ok(text.includes(String(plans.CONTRIB).replace('.', ',')) && text.includes(String(plans.HOURS_MONTH)), text);
  // экономика плана даёт ту же стоимость часа
  const e = plans.economics(plans.normalizeVariant({ title: 'x', services: [], freedHours: 1 }), { salary: 45000 });
  assert.strictEqual(e.freedMonthly, hour);
  assert.match(whyFor('Хотите сократить штат или освободить время?').text, new RegExp(`${plans.SEVERANCE_MONTHS} средних заработка`));
});

// Ход помощника без сервера: подменная модель отвечает уточняющим вопросом
async function turn(ctx, reply) {
  assistant._setChatImpl(async () => ({ message: { role: 'assistant', content: reply } }));
  try {
    await assistant.handleMessage(ctx, 'Бухгалтер долго сверяет накладные');
  } finally {
    assistant._setChatImpl(null);
  }
  return ctx.s.log[ctx.s.log.length - 1];
}
const mkCtx = (user, extra = {}) => ({ s: { log: [], messages: [] }, user: { id: 'u-why', name: 'Ольга', ...user }, newId: (p) => `${p}-1`, out: {}, ...extra });

test('журнал: бизнес в общем чате получает why; чат проекта и исполнитель — нет; старые записи как раньше', async () => {
  const biz = mkCtx({ role: 'business', company: 'Пекарня' });
  const last = await turn(biz, 'Понял. Сколько накладных приходит в месяц?');
  assert.strictEqual(last.role, 'assistant');
  assert.deepStrictEqual(Object.keys(last.why).sort(), ['text', 'topic']);
  assert.strictEqual(last.why.topic, 'volume');
  // publicState отдаёт поле в журнале как есть
  assert.strictEqual(assistant.publicState(biz.s, 'business').log.at(-1).why.topic, 'volume');

  const noTopic = await turn(mkCtx({ role: 'business' }), 'Здравствуйте! Чем могу помочь?');
  assert.ok(!('why' in noTopic));

  const project = mkCtx({ role: 'business' }, { project: { id: 'prj-1', plan: [] }, tools: assistant.PROJECT_TOOLS, prompt: 'Чат проекта' });
  assert.ok(!('why' in (await turn(project, 'Сколько накладных пришло за неделю?'))));

  const exec = mkCtx({ role: 'executor', birthDate: '2004-02-02' });
  assert.ok(!('why' in (await turn(exec, 'Сколько часов в неделю готовы работать?'))));

  const old = { log: [{ role: 'assistant', text: 'Сколько накладных в месяц?', at: '2026-01-01T00:00:00.000Z' }], messages: [] };
  assert.ok(!('why' in assistant.publicState(old, 'business').log[0]));
});
