'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kdelu-okved-'));
process.env.DATA_FILE = path.join(tmp, 'db.json');
process.env.AI_MODE = 'demo';
process.env.TRUST_PROXY = '1';

const okved = require('../lib/okved');
const projects = require('../lib/projects');
const { createServer } = require('../server');

test('расшифровка: точные коды, класс для редких подклассов, несуществующие — null', () => {
  const a = okved.decode('56.10');
  assert.strictEqual(a.name, 'Деятельность ресторанов и услуги по доставке продуктов питания');
  assert.strictEqual(a.industry, 'HoReCa');
  assert.ok(a.exact);
  const b = okved.decode('33.15');
  assert.strictEqual(b.exact, false);
  assert.match(b.note, /уточните/);
  assert.strictEqual(b.name, 'Ремонт и монтаж машин и оборудования');
  assert.strictEqual(okved.decode('00.11'), null);
  assert.strictEqual(okved.decode('40'), null, 'класса 40 в ОКВЭД2 нет');
  assert.strictEqual(okved.decode('abc'), null);
  assert.strictEqual(Object.keys(okved.CLASSES).length, 88);
});

test('поиск кодов: в тексте — только рядом со словом ОКВЭД; в поле анкеты — всё', () => {
  assert.deepStrictEqual(okved.fromText('Наш ОКВЭД 56.10, ещё 47.24').map((d) => d.code), ['56.10', '47.24']);
  assert.strictEqual(okved.fromText('средний чек 56.10 рубля').length, 0, 'цены не принимаем за коды');
  assert.deepStrictEqual(okved.fromText('45.20; 96.02', { field: true }).map((d) => d.code), ['45.20', '96.02']);
  assert.deepStrictEqual(okved.checkSuggestions(['56.10', '99.99.9', 'xx', '56.10', { code: '47.24' }]).map((d) => d.code), ['56.10', '99.99.9', '47.24']);
});

test('проект: отрасль и метки по ОКВЭД, пустые KPI отбрасываются', () => {
  const p = projects.normalize({ title: 'Заявки', industry: '', okved: ['56.10'], tags: ['чат-бот'], kpis: [{ name: 'Заказы', baseline: 0, target: 0 }, { name: 'Потери', unit: 'шт', baseline: 5, target: 0 }] });
  assert.strictEqual(p.industry, 'HoReCa');
  assert.ok(p.tags.includes('iiko') && p.tags.includes('чат-бот'));
  assert.deepStrictEqual(p.okved.map((d) => d.code), ['56.10']);
  assert.deepStrictEqual(p.kpis.map((k) => k.name), ['Потери']);
});

async function withServer(fn) {
  const server = createServer().listen(0);
  await new Promise((r) => server.once('listening', r));
  try {
    await fn(`http://127.0.0.1:${server.address().port}/api`);
  } finally {
    server.close();
  }
}

test('API: расшифровка для формы, ОКВЭД в чате, анкете диагностики и анкете компании', async () => {
  await withServer(async (base) => {
    const r0 = await fetch(`${base}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.6.0.1' }, body: JSON.stringify({ name: 'Ольга', company: 'Пекарня', email: 'o@ex.com', password: 'abcdefgh1', consent: true, country: 'RU', region: 'Краснодарский край', role: 'business' }) });
    const cookie = r0.headers.get('set-cookie').split(';')[0];
    const call = async (method, url, body) => {
      const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, data: await res.json() };
    };
    assert.strictEqual((await fetch(`${base}/okved?codes=56.10`)).status, 401);
    let r = await call('GET', `/okved?codes=${encodeURIComponent('10.71, 47.24')}`);
    assert.deepStrictEqual(r.data.codes.map((d) => d.code), ['10.71', '47.24']);

    // анкета компании
    r = await call('POST', '/hire/profile', { about: 'Пекарня, нужно считать списания', okved: '10.71' });
    assert.deepStrictEqual(r.data.profile.okved.map((d) => d.code), ['10.71']);
    assert.match(r.data.profile.industry, /Производство пищевых продуктов/);

    // чат: код из анкеты компании попадает в контекст, проект получает ОКВЭД
    r = await call('POST', '/project-chat/message', { text: 'Две пекарни в Краснодаре. Много списаний выпечки — около 10% каждый день, остатки ведём в тетради, заказ сырья делаем на глаз. Нужен прогноз заказа и нормальный учёт остатков.' });
    const p1 = r.data.project;
    assert.ok(p1, 'проект собран');
    assert.deepStrictEqual(p1.okved.map((d) => d.code), ['10.71']);

    // анкета диагностики с ОКВЭД
    r = await call('POST', '/projects/form', { problem: 'Заявки на кейтеринг из мессенджеров теряются', okved: '56.21' });
    assert.deepStrictEqual(r.data.project.okved.map((d) => d.code), ['56.21']);
    assert.strictEqual(r.data.project.industry, 'HoReCa');
  });
});
