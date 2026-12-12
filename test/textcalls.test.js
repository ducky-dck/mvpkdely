'use strict';
const test = require('node:test');
const assert = require('node:assert');

process.env.YANDEX_API_KEY = 'test-key-not-real';
process.env.YANDEX_FOLDER_ID = 'b1gtestfolder';
delete process.env.AI_MODE;
const yandex = require('../lib/yandex');
const solve = require('../lib/solve');

// реальный ответ Alice AI из чата: вызов текстом, пропущенные скобки, два вызова подряд
const sample = `[TOOL_CALL_START]propose_solutions
{"avg_salary_rub":40000,"request":"автоматизировать обзвон","salary_known":true,"staff_after":5,"staff_before":10,"summary":"Автоматизация обзвона клиентов в стоматологии","variants":[{"approach":"Чат-бот в мессенджерах и SMS для напоминаний.","risks":["не все клиенты готовы общаться через мессенджеры"],"services":[{"name":"Salebot","monthly_rub":1500,"source_url":"https://salebot.pro/tariffs"}],"setup_rub":20000,"staff_after":5,"stages":[{"days":5,"specialist_role":"разработчик чат-ботов","title":"Настройка бота"},{"days":3,"title":"Сценарии"},{"days":3,"parallel_test":true,"title":"Тестирование"},{"days":2,"title":"Запуск в работу"]},{"approach":"ИИ-ассистент с CRM.","services":[{"name":"amoCRM","monthly_rub":599,"source_url":"https://www.amocrm.ru/prices"}],"setup_rub":35000,"staff_after":5,"stages":[{"days":7,"specialist_role":"интегратор CRM","title":"Анализ скриптов"},{"days":3,"parallel_test":true,"title":"Тест на части базы"},{"days":3,"title":"Масштабирование"]},{"approach":"Индивидуальная разработка.","services":[],"setup_rub":100000,"staff_after":5,"stages":[{"days":5,"title":"ТЗ"},{"days":14,"specialist_role":"разработчик ИИ-решений","title":"Разработка"},{"days":7,"parallel_test":true,"title":"Тестирование"]}]}
[TOOL_CALL_START]propose_solutions
{"avg_salary_rub":40000,"summary":"Автоматизация обзвона","variants":[{"approach":"Бот","stages":[{"days":5,"title":"Настройка"}],"title":"Автообзвон через чат-бота"}],"title":"Интеграция ИИ-ассистента с CRM-системой","approach":"x","stages":[{"days":7,"title":"Анализ"]}]}`;

test('вызов текстом с пропущенными скобками: варианты восстанавливаются, служебный текст не виден', () => {
  const r = yandex.textCalls(sample, new Set(['find_prices', 'propose_solutions']));
  assert.strictEqual(r.calls[0].name, 'propose_solutions');
  assert.strictEqual(r.calls[0].arguments.variants.length, 3);
  assert.deepStrictEqual(r.calls[0].arguments.variants.map((v) => v.stages.length), [4, 3, 3]);
  assert.strictEqual(r.clean, '');
  const sol = solve.proposal(r.calls[0].arguments);
  assert.deepStrictEqual(sol.variants.map((v) => v.title), ['Вариант 1', 'Вариант 2', 'Вариант 3'], 'варианты без названия получают номер');
  assert.ok(sol.variants[0].economics.savingsMonthly > 0);
});

test('обрезанный по длине JSON и перепутанные скобки чинятся', () => {
  assert.deepStrictEqual(yandex.parseArgs('{"a":[{"b":1,"c":[1,2'), { a: [{ b: 1, c: [1, 2] }] });
  assert.deepStrictEqual(yandex.parseArgs('{"v":[{"t":1]}]}'), { v: [{ t: 1 }] });
  assert.strictEqual(yandex.parseArgs('не json вообще'), null);
});

test('старые «вызовы текстом» не попадают в историю для модели', () => {
  const out = yandex.toOpenAi([{ role: 'user', content: 'x' }, { role: 'assistant', content: sample }, { role: 'assistant', content: 'нормальный ответ' }]);
  assert.deepStrictEqual(out.map((m) => m.content), ['x', 'нормальный ответ']);
});

test('хвост JSON без маркера не показывается пользователю, обычный текст не трогается', async () => {
  assert.strictEqual(yandex.stripJsonTail(',{"approach":"Вместо автоматизации можно ввести график дежурств"}'), '');
  assert.strictEqual(yandex.stripJsonTail('Вот варианты: {"title": "x"}'), 'Вот варианты');
  assert.strictEqual(yandex.stripJsonTail('Тариф «Базовый» — 599 ₽ в месяц (за пользователя).'), 'Тариф «Базовый» — 599 ₽ в месяц (за пользователя).');
});
