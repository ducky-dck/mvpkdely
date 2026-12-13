'use strict';
// Видео-фоны: сервер отдаёт mp4 с правильным типом и по частям (Range) — иначе Safari их не играет.
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

process.env.DATA_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kdelu-static-')), 'db.json');
process.env.AI_MODE = 'demo';
const { createServer } = require('../server');

test('видео-фоны: тип video/mp4, Range → 206, неверный диапазон → 416, разметка подключена', async () => {
  const server = createServer().listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    for (const name of ['hero', 'band', 'auth']) {
      const size = fs.statSync(path.join(__dirname, '..', 'public', 'video', `${name}.mp4`)).size;
      let r = await fetch(`${base}/video/${name}.mp4`, { headers: { range: 'bytes=0-99' } });
      assert.strictEqual(r.status, 206, name);
      assert.strictEqual(r.headers.get('content-type'), 'video/mp4');
      assert.strictEqual(r.headers.get('content-range'), `bytes 0-99/${size}`);
      assert.strictEqual((await r.arrayBuffer()).byteLength, 100);
      r = await fetch(`${base}/video/${name}.mp4`, { headers: { range: 'bytes=-10' } });
      assert.strictEqual(r.status, 206);
      assert.strictEqual(r.headers.get('content-range'), `bytes ${size - 10}-${size - 1}/${size}`);
      await r.arrayBuffer();
      r = await fetch(`${base}/video/${name}.mp4`, { headers: { range: `bytes=${size}-` } });
      assert.strictEqual(r.status, 416);
      await r.arrayBuffer();
    }
    const full = await fetch(`${base}/video/hero.mp4`);
    assert.strictEqual(full.status, 200);
    assert.strictEqual(full.headers.get('accept-ranges'), 'bytes');
    await full.arrayBuffer();
    const html = await (await fetch(`${base}/`)).text();
    assert.match(html, /<script src="\/bgvideo\.js"><\/script>/);
    const app = await (await fetch(`${base}/app.js`)).text();
    assert.match(app, /data-bgv="\/video\/hero\.mp4"/);
    assert.match(app, /data-bgv="\/video\/band\.mp4"/);
    const auth = await (await fetch(`${base}/auth.js`)).text();
    assert.match(auth, /data-bgv="\/video\/auth\.mp4"/);
  } finally {
    server.close();
  }
});
