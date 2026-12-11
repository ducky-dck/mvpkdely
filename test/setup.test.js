'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const setup = require('../public/setup');
const diagnostic = require('../lib/diagnostic');

function session(...responses) {
  return { business: {}, answers: responses.map((answer,i) => ({ topic: diagnostic.QUESTION_PLAN[i].topic, answer })) };
}

test('Второй шаг поддерживает все сценарии диагностики и отдельную задачу', () => {
  for (const {key} of [...diagnostic.SCENARIOS, diagnostic.DEFAULT_SCENARIO]) {
    assert.equal(setup.detect({scenarioKey:key}),key);
  }
  assert.equal(setup.detect({brief:{title:'Сверка поставок в 1С'}}),'documents');
  assert.equal(setup.detect({}),'custom');
  for (const [key, spec] of Object.entries(setup.tasks)) {
    const text = setup.brief(key,{});
    for (const required of ['fields','data','access']) assert.ok(spec[required] && text.includes(spec[required]));
    assert.doesNotMatch(text,/undefined|null/);
  }
});

test('Отель получает правила для ответов гостям, при сверке ему нужны только таблицы', () => {
  const hotel = {industry:'Туризм и гостиницы'};
  assert.equal(setup.detect({scenarioKey:'leads'},hotel),'hotel');
  assert.equal(setup.detect({scenarioKey:'documents'},hotel),'documents');
  assert.equal(setup.detect({scenarioKey:'leads'},hotel,[{topic:'время',answer:'Проверяем накладные'}]),'documents');
  assert.equal(setup.detect({scenarioKey:'documents'},hotel,[{topic:'время',answer:'Разносим банковскую выписку'}]),'accounting');
});

test('Условия для исполнителя включают согласованные поля, без служебных и лишних данных', () => {
  const text = setup.brief('documents',{source:'1С',scope:'20 пар',reviewer:'логист',rule:'Учитывать замену',
    goal:'от 6 до 2 минут',frequency:'раз в день',password:'секрет',unrelated:'всё интервью'});
  for (const s of ['1С','20 пар','логист','Учитывать замену','от 6 до 2 минут','раз в день']) assert.ok(text.includes(s));
  assert.doesNotMatch(text,/секрет|всё интервью/);
});

test('Шесть ответов без суммы и времени дают список данных без выдуманной экономии', () => {
  const s = session('Склад','Получаем накладные','Сверка накладных','Не знаю','1С','Вручную');
  assert.equal(s.answers.length,diagnostic.MIN_QUESTIONS);
  const r = diagnostic.buildReportOffline(s);
  assert.equal(r.scenarioKey,'documents');
  assert.equal(setup.detect(r,s.business,s.answers),'documents');
  assert.equal(r.pain.lossPerMonth,null);
  assert.equal(r.pain.hoursPerWeek,null);
  assert.equal(r.economics.monthlySaving,null);
  assert.equal(r.economics.paybackMonths,null);
  const ai = diagnostic.normalizeReport({pain:{lossPerMonth:100000,hoursPerWeek:8},economics:{monthlySaving:40000},hypothesis:'экономим 40 тысяч'},r);
  assert.equal(ai.pain.lossPerMonth,null);
  assert.equal(ai.pain.hoursPerWeek,null);
  assert.equal(ai.economics.monthlySaving,null);
  assert.doesNotMatch(ai.hypothesis,/40 тысяч/);
});

test('Нулевые потери, часы и оценка в рублях без единицы измерения', () => {
  const r = diagnostic.buildReportOffline(session('Магазин','Накладные','Сверка 5 ч в неделю','0 ₽'));
  assert.equal(r.pain.lossPerMonth,0);
  assert.equal(r.pain.hoursPerWeek,5);
  assert.equal(diagnostic.buildReportOffline(session('Кафе','Заказы','3 часа','10 000')).pain.lossPerMonth,10000);
});

test('Пример пекарни ведёт к сверке документов, нужны заказы и накладные', () => {
  const s = session(...diagnostic.DEMO_ANSWERS);
  const r = diagnostic.buildReportOffline(s);
  assert.equal(setup.detect(r,s.business,s.answers),'documents');
  assert.match(r.brief.integrations.join(' '),/iiko/);
  assert.doesNotMatch(setup.brief('inventory',{}),/выписк/);
  assert.ok(setup.templates.documents.some(([name]) => name === 'invoice'));
});

const sample = name => require('node:fs').readFileSync(require('node:path').join(__dirname,'..','public','templates',name+'.csv'),'utf8');
test('Каждому типу задачи соответствуют скачиваемые шаблоны с корректными строками', () => {
  for (const key of Object.keys(setup.tasks)) {
    assert.ok(setup.templates[key].length);
    for(const [name] of setup.templates[key]) {
      const file = sample(name);
      const review = setup.inspect(file,file);
      assert.ok(review.count>=2);
      assert.deepEqual(review.issues,[]);
      assert.deepEqual(review.missing,[]);
      assert.equal(review.extras,0);
    }
  }
});
test('Структура файла проверяется по именам, пропущенным значениям и лишним полям', () => {
  const csv = 'Код;Товар;Дата\n1;Хлеб;01.01';
  const review = setup.inspect(csv,'Товар;Код;Комментарий\nХлеб;1;данные\nМука;;текст');
  assert.deepEqual(review,{missing:['Дата'],issues:[3],extras:1,count:2});
  assert.throws(()=>setup.inspect(csv,'Код;код\n1;2'),/уникальные/);
  assert.throws(()=>setup.inspect(csv,''),/Добавьте таблицу/);
});
test('Скачиваемые заказ и накладная воспроизводят демонстрационную сверку', () => {
  const result = require('../public/reconcile').compare(sample('order'),sample('invoice'));
  assert.equal(result.issues.length,4);
  assert.equal(result.over,198000);
  assert.equal(result.under,737000);
});
