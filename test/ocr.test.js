'use strict';
// Фото и сканы PDF: текст распознаёт браузер (Tesseract.js), сайт принимает только текст — PUT /api/resume/files/:id/text.
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kdelu-ocr-'));
process.env.DATA_FILE = path.join(tmp, 'db.json');
process.env.AI_MODE = 'demo';
process.env.TRUST_PROXY = '1';

const { createServer } = require('../server');

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
const SCAN_PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');
const CV_TEXT = 'Иванова Анна Сергеевна\nТелефон: +7 (918) 555-12-34\nЖелаемая должность: стажёр-аналитик данных\nНавыки: Excel, SQL, Python\nАнглийский — B2';

test('фото и скан PDF: файл помечен для распознавания, текст из браузера идёт в разбор резюме', async () => {
  const server = createServer().listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  try {
    const reg = { password: 'abcdefgh1', consent: true, country: 'RU', region: 'Краснодарский край', role: 'executor', birthDate: '2004-01-01', name: 'Анна Иванова' };
    const signup = async (email, ip) => {
      const res = await fetch(`${base}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify({ ...reg, email }) });
      assert.strictEqual(res.status, 200);
      return res.headers.get('set-cookie').split(';')[0];
    };
    const me = await signup('ocr@ex.com', '10.9.0.1');
    const other = await signup('ocr-other@ex.com', '10.9.0.2');
    const upload = async (name, buf) => (await fetch(`${base}/resume/files`, { method: 'POST', headers: { cookie: me, 'x-file-name': encodeURIComponent(name), 'content-type': 'application/octet-stream' }, body: buf })).json();
    const putText = (cookie, id, text) => fetch(`${base}/resume/files/${id}/text`, { method: 'PUT', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ text }) });

    const photo = (await upload('диплом.png', PNG)).file;
    assert.strictEqual(photo.status, 'image');
    assert.strictEqual(photo.ocrable, true, 'фото можно распознать');
    const scan = (await upload('скан.pdf', SCAN_PDF)).file;
    assert.strictEqual(scan.kind, 'pdf');
    assert.strictEqual(scan.status, 'error');
    assert.strictEqual(scan.ocrable, true, 'PDF без текстового слоя можно распознать');
    const txt = (await upload('резюме.txt', Buffer.from(CV_TEXT))).file;
    assert.ok(!txt.ocrable, 'текст сайт прочитал сам');

    // чужой и неподходящий файл
    assert.strictEqual((await putText(other, photo.id, CV_TEXT)).status, 404);
    assert.strictEqual((await putText(me, txt.id, CV_TEXT)).status, 400);

    // пустое распознавание — файл остаётся нераспознанным, с подсказкой
    let res = await putText(me, photo.id, '  ~ |  ');
    let data = await res.json();
    assert.strictEqual(res.status, 200);
    let f = data.resume.files.find((x) => x.id === photo.id);
    assert.strictEqual(f.status, 'image');
    assert.match(f.note, /не распознан/);

    // распознанный текст скана
    res = await putText(me, scan.id, CV_TEXT);
    data = await res.json();
    f = data.resume.files.find((x) => x.id === scan.id);
    assert.strictEqual(f.status, 'text');
    assert.strictEqual(f.ocr, true);

    // разбор берёт распознанный текст (файл .txt убираем, чтобы проверить именно скан)
    await fetch(`${base}/resume/files/${txt.id}`, { method: 'DELETE', headers: { cookie: me } });
    res = await fetch(`${base}/resume/import`, { method: 'POST', headers: { cookie: me, 'content-type': 'application/json' }, body: JSON.stringify({}) });
    data = await res.json();
    assert.strictEqual(res.status, 200, JSON.stringify(data));
    assert.strictEqual(data.docs, 1);
    assert.strictEqual(data.resume.contacts.phone, '+7 (918) 555-12-34');
    assert.ok(data.resume.skills.hard.includes('SQL'));

    // удаление стирает и файл, и распознанный текст
    const userDir = path.join(tmp, 'files', data.resume.userId || '');
    res = await fetch(`${base}/resume/files/${scan.id}`, { method: 'DELETE', headers: { cookie: me } });
    assert.strictEqual(res.status, 200);
    const left = fs.existsSync(path.join(tmp, 'files')) ? fs.readdirSync(path.join(tmp, 'files'), { recursive: true }).map(String) : [];
    assert.ok(!left.some((n) => n.includes(`${scan.id}.ocr.txt`)), `распознанный текст удалён: ${left.join(', ')} ${userDir}`);
  } finally {
    server.close();
  }
});
