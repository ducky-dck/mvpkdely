'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kdelu-projects-'));
process.env.DATA_FILE = path.join(tmp, 'db.json');
process.env.AI_MODE = 'demo';
process.env.DEMO_DATA = '1'; // нужны исполнители и кейсы из сидов
process.env.TRUST_PROXY = '1';

const projects = require('../lib/projects');
const { createServer } = require('../server');

test('правила: проект из описания — название, отрасль, метки', () => {
  const p = projects.rulesProject('У нас две кофейни. Заявки на кейтеринг приходят в WhatsApp и теряются, а остатки считаем в тетради.', 'Зерно');
  assert.ok(p.title.length > 5);
  assert.strictEqual(p.industry, 'HoReCa');
  assert.ok(p.tags.includes('чат-бот') && p.tags.includes('обработка заявок') && p.tags.includes('склад'));
  const n = projects.normalize({ title: 'x', tags: ['чат-бот', 'выдумка'], kpis: [{ name: 'Потери', baseline: '10', target: 'abc' }], budget: '150 000' });
  assert.deepStrictEqual(n.tags, ['чат-бот']);
  assert.deepStrictEqual(n.kpis, [{ name: 'Потери', unit: '', baseline: 10, target: null }]);
  assert.strictEqual(n.budget, 150000);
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

test('API: чат-диагностика, документы, анкета, ручной проект, подбор и пилот; исполнителю — 403', async () => {
  await withServer(async (base) => {
    const signup = async (body, ip) => {
      const r = await fetch(`${base}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify({ password: 'abcdefgh1', consent: true, country: 'RU', region: 'Краснодарский край', ...body }) });
      assert.strictEqual(r.status, 200);
      return r.headers.get('set-cookie').split(';')[0];
    };
    const biz = await signup({ name: 'Ольга', company: 'Кофейня «Зерно»', email: 'o@ex.com', role: 'business' }, '10.5.0.1');
    const ex = await signup({ name: 'Иван', email: 'i@ex.com', role: 'executor', birthDate: '2001-01-01' }, '10.5.0.2');
    const call = async (cookie, method, url, body) => {
      const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, data: await res.json() };
    };

    assert.strictEqual((await call(ex, 'GET', '/projects')).status, 403);
    assert.strictEqual((await call(ex, 'GET', '/project-chat')).status, 403);

    // чат: короткое сообщение — уточняющий вопрос, проект не создан
    let r = await call(biz, 'POST', '/project-chat/message', { text: 'Хотим автоматизировать' });
    assert.strictEqual(r.data.projectId, null);
    assert.strictEqual(r.data.log.at(-1).role, 'assistant');

    // документ Excel прикрепляется и уходит со следующим сообщением
    const up = await fetch(`${base}/project-chat/files`, { method: 'POST', headers: { cookie: biz, 'x-file-name': encodeURIComponent('списания.xlsx') }, body: fs.readFileSync(path.join(__dirname, 'fixtures', 'sales.xlsx')) });
    const upData = await up.json();
    assert.strictEqual(upData.files[0].status, 'text');
    r = await call(biz, 'POST', '/project-chat/message', { text: 'Две кофейни, остатки считаем в тетради, много списаний выпечки. Нужен учёт и прогноз заказа.' });
    assert.ok(r.data.projectId, 'после второго сообщения проект собран');
    assert.ok(r.data.log.some((l) => l.role === 'project'));
    assert.deepStrictEqual(r.data.log.find((l) => l.role === 'user' && l.files?.length).files, ['списания.xlsx']);

    let list = (await call(biz, 'GET', '/projects')).data.projects;
    assert.strictEqual(list.length, 1);
    assert.strictEqual(list[0].source, 'chat');
    assert.ok(list[0].tags.includes('склад'));
    assert.deepStrictEqual(list[0].files.map((f) => f.name), ['списания.xlsx']);

    // анкета
    r = await call(biz, 'POST', '/projects/form', { company: 'Зерно', industry: 'HoReCa', problem: 'Заявки на кейтеринг из мессенджеров теряются', goal: 'Ни одной потерянной заявки', budget: 120000 });
    assert.strictEqual(r.data.project.source, 'form');
    assert.strictEqual(r.data.project.budget, 120000);
    assert.ok(r.data.chat.log.some((l) => l.role === 'project' && l.projectId === r.data.project.id));

    // вручную + правка + подбор + пилот
    assert.strictEqual((await call(biz, 'POST', '/projects', { title: '' })).status, 400);
    r = await call(biz, 'POST', '/projects', { title: 'Сверка накладных', industry: 'HoReCa', tags: ['распознавание документов'], budget: 150000, durationDays: 30 });
    const id = r.data.project.id;
    assert.strictEqual(r.data.project.source, 'manual');
    r = await call(biz, 'GET', `/projects/${id}/match`);
    assert.ok(r.data.matches.length > 0 && r.data.matches[0].executor.name);
    const exId = r.data.matches[0].executor.id;
    assert.strictEqual((await call(biz, 'POST', `/projects/${id}/pilot`, { executorId: exId })).status, 400, 'без KPI пилот не создаётся');
    await call(biz, 'PUT', `/projects/${id}`, { kpis: [{ name: 'Время сверки', unit: 'мин', baseline: 40, target: 5 }] });
    r = await call(biz, 'POST', `/projects/${id}/pilot`, { executorId: exId });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.pilot.amount, 150000);
    r = await call(biz, 'GET', `/projects/${id}`);
    assert.strictEqual(r.data.project.status, 'pilot');
    assert.strictEqual((await call(biz, 'POST', `/projects/${id}/pilot`, { executorId: exId })).status, 409);

    // удаление
    await call(biz, 'DELETE', `/projects/${id}`);
    list = (await call(biz, 'GET', '/projects')).data.projects;
    assert.ok(!list.some((p) => p.id === id));
  });
});
