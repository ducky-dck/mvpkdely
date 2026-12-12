'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kdelu-import-'));
process.env.DATA_FILE = path.join(tmp, 'db.json');
process.env.AI_MODE = 'demo';
process.env.TRUST_PROXY = '1';

const docs = require('../lib/docs');
const imp = require('../lib/resume-import');
const resume = require('../lib/resume');
const { createServer } = require('../server');

const FX = (f) => fs.readFileSync(path.join(__dirname, 'fixtures', f));

test('PDF: кириллица через ToUnicode, без лишних пробелов, строки по порядку', () => {
  const r = docs.extract(FX('cv.pdf'), 'cv.pdf');
  assert.strictEqual(r.kind, 'pdf');
  assert.match(r.text, /Иванова Анна Сергеевна/);
  assert.match(r.text, /Телефон: \+7 \(918\) 555-12-34/);
  assert.match(r.text, /Желаемая должность: стажёр-аналитик данных/);
  assert.match(r.text, /Кубанский государственный университет/);
  assert.ok(r.text.indexOf('Опыт работы') < r.text.indexOf('Образование'));
});

test('DOCX, TXT (UTF-8 и Windows-1251), фото и неподдерживаемые форматы', () => {
  const d = docs.extract(FX('cert.docx'), 'cert.docx');
  assert.strictEqual(d.kind, 'docx');
  assert.match(d.text, /Сертификат: «Аналитик данных», Яндекс Практикум, 2025/);
  assert.match(d.text, /Навыки: Excel, SQL & Python/, 'табуляция и &amp; разобраны');
  assert.strictEqual(docs.extract(Buffer.from('Привет, мир — резюме'), 'a.txt').text, 'Привет, мир — резюме');
  const cp1251 = Buffer.from([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2, 0x2c, 0x20, 0xec, 0xe8, 0xf0, 0x21, 0x20, 0xc0, 0xed, 0xed, 0xe0]); // «Привет, мир! Анна»
  assert.match(docs.extract(cp1251, 'b.txt').text, /Привет, мир! Анна/);
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  assert.strictEqual(docs.extract(png, 'p.png').image, true);
  assert.match(docs.extract(Buffer.from('d0cf11e0a1b11ae100000000', 'hex'), 'old.doc').error, /\.docx/);
});

test('контакты достаёт код и маскирует перед GigaChat; правила находят навыки и языки', () => {
  const t = 'Анна, +7 (918) 555-12-34, anna@example.com, telegram: @anna_iv. Excel, SQL, Python. Английский — B2. Желаемая должность: стажёр-аналитик';
  assert.deepStrictEqual(imp.extractContacts(t), { phone: '+7 (918) 555-12-34', email: 'anna@example.com', telegram: '@anna_iv' });
  const m = imp.maskContacts(t);
  assert.ok(!/555-12-34|anna@example|anna_iv/.test(m), m);
  const p = imp.rulesParse(t);
  assert.deepStrictEqual(p.skills.hard, ['Excel', 'SQL', 'Python']);
  assert.deepStrictEqual(p.languages, [{ name: 'Английский', level: 'B2' }]);
  assert.strictEqual(p.position, 'стажёр-аналитик');
});

test('слияние: только пустое, списки без дублей, достижение из документа подтверждено, отмена', () => {
  let n = 0;
  const newId = (p) => `${p}-${String(++n).padStart(4, '0')}`;
  const r = resume.blank({ id: 'u1', name: 'Анна', email: 'a@e.com' }, newId);
  r.files = [{ id: 'file-0001', name: 'diploma.pdf', status: 'text' }];
  r.personal.position = 'Аналитик';
  r.experience = [{ company: 'Кофейня', role: 'Бариста', from: null, to: null, text: '' }];
  const parsed = {
    position: 'Другое',
    about: 'Учусь на аналитика, люблю данные и порядок в таблицах. Сделала дашборд продаж.',
    experience: [{ company: 'кофейня', role: 'бариста' }, { company: 'Самокат', role: 'Курьер', from: '2023-05', to: '2024-01' }],
    achievements: [{ type: 'diploma', title: 'Диплом олимпиады', year: 2025, doc: 1 }, { type: 'certificate', title: 'Без документа', doc: 7 }],
    skills: { hard: ['Excel', 'SQL'], soft: [] },
  };
  const { added } = imp.merge(r, parsed, { phone: '+7 900 000-00-00', email: '', telegram: '' }, [{ fileId: 'file-0001' }], newId);
  assert.strictEqual(r.personal.position, 'Аналитик', 'заполненное не перезаписываем');
  assert.strictEqual(r.experience.length, 2, 'дубль кофейни не добавлен');
  assert.strictEqual(r.achievements[0].fileId, 'file-0001', 'достижение привязано к документу');
  assert.strictEqual(r.achievements[1].fileId, null, 'несуществующий номер документа — без файла');
  assert.strictEqual(r.contacts.phone, '+7 900 000-00-00');
  assert.strictEqual(r.contacts.email, 'a@e.com');
  assert.deepStrictEqual(added, { about: 1, contacts: 1, experience: 1, achievements: 2, skills: 2 });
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

test('API: загрузка PDF и Word, разбор, отмена, удаление файла; чужой не скачает', async () => {
  await withServer(async (base) => {
    const reg = { password: 'abcdefgh1', consent: true, country: 'RU', region: 'Краснодарский край', role: 'executor', birthDate: '2004-01-01' };
    const signup = async (email, ip) => {
      const res = await fetch(`${base}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify({ ...reg, name: 'Анна Иванова', email }) });
      assert.strictEqual(res.status, 200);
      return res.headers.get('set-cookie').split(';')[0];
    };
    const me = await signup('anna@ex.com', '10.2.0.1');
    const other = await signup('other@ex.com', '10.2.0.2');
    const upload = (cookie, name, buf) => fetch(`${base}/resume/files`, { method: 'POST', headers: { cookie, 'x-file-name': encodeURIComponent(name), 'content-type': 'application/octet-stream' }, body: buf });

    let res = await upload(me, 'Резюме.pdf', FX('cv.pdf'));
    assert.strictEqual(res.status, 200);
    let data = await res.json();
    assert.strictEqual(data.file.status, 'text');
    assert.strictEqual(data.file.name, 'Резюме.pdf');
    const pdfId = data.file.id;
    res = await upload(me, 'cert.docx', FX('cert.docx'));
    assert.strictEqual((await res.json()).file.kind, 'docx');
    res = await upload(me, 'x.exe', Buffer.from([0, 1, 2, 3, 0, 0, 0]));
    assert.strictEqual(res.status, 400);

    res = await fetch(`${base}/resume/files/${pdfId}`, { headers: { cookie: other } });
    assert.strictEqual(res.status, 404, 'чужой файл не отдаём');
    res = await fetch(`${base}/resume/files/${pdfId}`, { headers: { cookie: me } });
    assert.strictEqual(res.headers.get('content-type'), 'application/pdf');

    res = await fetch(`${base}/resume/import`, { method: 'POST', headers: { cookie: me, 'content-type': 'application/json' }, body: JSON.stringify({}) });
    data = await res.json();
    assert.strictEqual(res.status, 200, JSON.stringify(data));
    assert.strictEqual(data.source, 'rules');
    assert.strictEqual(data.docs, 2);
    assert.strictEqual(data.resume.contacts.phone, '+7 (918) 555-12-34');
    assert.ok(data.resume.skills.hard.includes('SQL'));
    assert.strictEqual(data.resume.personal.position, 'стажёр-аналитик данных');

    res = await fetch(`${base}/resume/import/undo`, { method: 'POST', headers: { cookie: me } });
    data = await res.json();
    assert.strictEqual(data.resume.contacts.phone, '', 'отмена вернула как было');
    assert.strictEqual(data.resume.skills.hard.length, 0);

    res = await fetch(`${base}/resume/files/${pdfId}`, { method: 'DELETE', headers: { cookie: me } });
    data = await res.json();
    assert.strictEqual(data.resume.files.length, 1);
  });
});

test('поправки к разбору: чемпионаты — в свой блок, тип по названию, единственный документ — источник', () => {
  let n = 0;
  const newId = (p) => `${p}-${String(++n).padStart(4, '0')}`;
  const r = resume.blank({ id: 'u2', name: 'Анна', email: '' }, newId);
  r.files = [{ id: 'file-0009', name: 'cv.pdf', status: 'text' }];
  imp.merge(r, { achievements: [{ type: 'other', title: 'Призёр олимпиады «Я — профессионал»', year: 2025 }, { type: 'other', title: 'Changellenge Cup — полуфинал', year: 2025 }] }, {}, [{ fileId: 'file-0009' }], newId);
  assert.deepStrictEqual(r.achievements.map((a) => [a.type, a.fileId]), [['olympiad', 'file-0009']]);
  assert.deepStrictEqual(r.cases.map((c) => [c.title, c.place]), [['Changellenge Cup', 'полуфинал']]);
});
