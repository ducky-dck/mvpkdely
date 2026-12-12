'use strict';
// Извлечение текста из документов без внешних зависимостей: TXT, DOCX, PDF (текстовый слой).
// Сканы и фото здесь не распознаются — для них нужен GigaChat с поддержкой изображений.
const zlib = require('zlib');

const MAX_TEXT = 60_000; // символов с одного документа

function sniff(buf, name = '') {
  if (buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
    if (/\.docx$/i.test(name) || zipHas(buf, 'word/document.xml')) return 'docx';
    if (/\.xlsx$/i.test(name) || zipHas(buf, 'xl/workbook.xml')) return 'xlsx';
    if (/\.pptx$/i.test(name) || zipHas(buf, 'ppt/presentation.xml')) return 'pptx';
    return 'zip';
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) return 'doc';
  // текст: нет нулевых байтов в начале
  const head = buf.subarray(0, 4096);
  if (!head.includes(0)) return 'txt';
  return 'unknown';
}

const IMAGE_KINDS = new Set(['jpeg', 'png', 'webp']);

// ---------- TXT ----------
function decodeText(buf) {
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) buf = buf.subarray(3);
  const utf8 = buf.toString('utf8');
  const bad = (utf8.match(/�/g) || []).length;
  if (bad > 3 && bad > utf8.length / 200) {
    try {
      return new TextDecoder('windows-1251').decode(buf); // старые файлы из Windows
    } catch {
      /* ICU без cp1251 — остаёмся на utf8 */
    }
  }
  return utf8;
}

// ---------- ZIP (для DOCX) ----------
function zipEntries(buf) {
  // ищем конец центрального каталога с конца файла
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Повреждённый архив');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = [];
  for (let n = 0; n < count && p + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    out.push({ name, method, csize, local });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

function zipRead(buf, entry) {
  const p = entry.local;
  if (buf.readUInt32LE(p) !== 0x04034b50) throw new Error('Повреждённый архив');
  const start = p + 30 + buf.readUInt16LE(p + 26) + buf.readUInt16LE(p + 28);
  const data = buf.subarray(start, start + entry.csize);
  if (entry.method === 0) return data;
  if (entry.method === 8) return zlib.inflateRawSync(data, { maxOutputLength: 50 * 1024 * 1024 });
  throw new Error('Неподдерживаемое сжатие в архиве');
}

function zipHas(buf, name) {
  try {
    return zipEntries(buf).some((e) => e.name === name);
  } catch {
    return false;
  }
}

const XML_ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : XML_ENT[e] ?? m));

function docxText(buf) {
  const entries = zipEntries(buf);
  const doc = entries.find((e) => e.name === 'word/document.xml');
  if (!doc) throw new Error('В архиве нет документа Word');
  const xml = zipRead(buf, doc).toString('utf8');
  // абзац за абзацем: текстовые фрагменты <w:t>, табуляции и переносы строк по порядку
  return xml
    .split(/<\/w:p>/)
    .map((p) => {
      let out = '';
      for (const m of p.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:br[^>]*\/>/g)) {
        out += m[1] !== undefined ? m[1] : m[0].startsWith('<w:tab') ? '\t' : '\n';
      }
      return unxml(out);
    })
    .join('\n');
}

// ---------- XLSX: строки листов через общий словарь строк ----------
function xlsxText(buf) {
  const entries = zipEntries(buf);
  const read = (n) => {
    const e = entries.find((x) => x.name === n);
    return e ? zipRead(buf, e).toString('utf8') : '';
  };
  const shared = [...read('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => unxml([...m[1].matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((x) => x[1]).join('')));
  const sheets = entries.filter((e) => /^xl\/worksheets\/sheet\d+\.xml$/.test(e.name)).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  const out = [];
  for (const sh of sheets) {
    const xml = zipRead(buf, sh).toString('utf8');
    let rows = 0;
    for (const row of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
      if (++rows > 2000) break;
      const cells = [...row[1].matchAll(/<c([^>]*)>([\s\S]*?)<\/c>/g)].map(([, attrs, inner]) => {
        const v = (inner.match(/<v>([^<]*)<\/v>/) || [])[1];
        if (/t="s"/.test(attrs) && v !== undefined) return shared[Number(v)] ?? '';
        if (/t="inlineStr"/.test(attrs)) return unxml((inner.match(/<t[^>]*>([^<]*)<\/t>/) || [])[1] || '');
        return v !== undefined ? unxml(v) : '';
      });
      if (cells.some((x) => String(x).trim())) out.push(cells.join('\t'));
    }
    out.push('');
  }
  return out.join('\n');
}

// ---------- PPTX: текст слайдов по порядку ----------
function pptxText(buf) {
  const entries = zipEntries(buf);
  return entries
    .filter((e) => /^ppt\/slides\/slide\d+\.xml$/.test(e.name))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
    .map((e, i) => {
      const xml = zipRead(buf, e).toString('utf8');
      const paras = xml.split(/<\/a:p>/).map((p) => unxml([...p.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => m[1]).join(''))).filter((x) => x.trim());
      return `Слайд ${i + 1}\n${paras.join('\n')}`;
    })
    .join('\n\n');
}

// ---------- PDF (текстовый слой) ----------
// Разбираем объекты (включая объектные потоки), находим страницы, их шрифты и таблицы ToUnicode,
// декодируем операторы показа текста. Сжатие — только FlateDecode (остальное — картинки).

function parsePdfObjects(buf) {
  const s = buf.toString('latin1');
  const objs = new Map(); // num -> { dict, stream: Buffer|null }
  const re = /(\d+)\s+(\d+)\s+obj\b/g;
  let m;
  while ((m = re.exec(s))) {
    const num = Number(m[1]);
    const bodyStart = m.index + m[0].length;
    const end = s.indexOf('endobj', bodyStart);
    if (end < 0) break;
    let body = s.slice(bodyStart, end);
    let stream = null;
    const si = body.search(/\bstream\r?\n/);
    if (si >= 0) {
      const dict = body.slice(0, si);
      const dataStart = bodyStart + si + body.slice(si).match(/^stream\r?\n/)[0].length;
      let len = Number((dict.match(/\/Length\s+(\d+)(?!\s+\d+\s+R)/) || [])[1]);
      let dataEnd = Number.isFinite(len) && len > 0 ? dataStart + len : -1;
      if (dataEnd < 0 || s.slice(dataEnd, dataEnd + 20).indexOf('endstream') < 0) {
        dataEnd = s.indexOf('endstream', dataStart);
        while (dataEnd > dataStart && (s[dataEnd - 1] === '\n' || s[dataEnd - 1] === '\r')) dataEnd--;
      }
      stream = { dict, raw: buf.subarray(dataStart, dataEnd) };
      body = dict;
    }
    objs.set(num, { dict: body, stream });
    re.lastIndex = end + 6;
  }
  // объектные потоки: в них лежат словари (шрифты, ресурсы страниц)
  for (const [, o] of [...objs]) {
    if (!o.stream || !/\/Type\s*\/ObjStm/.test(o.dict)) continue;
    const data = decodeStream(o.stream);
    if (!data) continue;
    const n = Number((o.dict.match(/\/N\s+(\d+)/) || [])[1]);
    const first = Number((o.dict.match(/\/First\s+(\d+)/) || [])[1]);
    const txt = data.toString('latin1');
    const head = txt.slice(0, first).trim().split(/\s+/).map(Number);
    for (let i = 0; i < n; i++) {
      const num = head[i * 2];
      const off = first + head[i * 2 + 1];
      const next = i + 1 < n ? first + head[(i + 1) * 2 + 1] : txt.length;
      if (!objs.has(num)) objs.set(num, { dict: txt.slice(off, next), stream: null });
    }
  }
  return objs;
}

function decodeStream(st) {
  const filt = st.dict.match(/\/Filter\s*(\[[^\]]*\]|\/\w+)/);
  const f = filt ? filt[1] : '';
  if (!f) return st.raw;
  if (/FlateDecode/.test(f) && !/DCTDecode|JPX|CCITT|JBIG2/.test(f)) {
    try {
      return zlib.inflateSync(st.raw, { maxOutputLength: 50 * 1024 * 1024 });
    } catch {
      try {
        return zlib.inflateSync(st.raw, { finishFlush: zlib.constants.Z_SYNC_FLUSH });
      } catch {
        return null;
      }
    }
  }
  return null;
}

// Значение ключа в словаре: ссылка «N 0 R», вложенный словарь, массив, имя или число.
function dictGet(dict, key) {
  const re = new RegExp(`/${key}(?![A-Za-z0-9])\\s*`, 'g');
  let m;
  while ((m = re.exec(dict))) {
    const rest = dict.slice(re.lastIndex);
    const ref = rest.match(/^(\d+)\s+\d+\s+R/);
    if (ref) return { ref: Number(ref[1]) };
    if (rest.startsWith('<<')) return { dict: balanced(rest, '<<', '>>') };
    if (rest.startsWith('[')) return { array: balanced(rest, '[', ']') };
    const tok = rest.match(/^(\/[^\s/<>[\]()]+|[-\d.]+|true|false)/);
    if (tok) return { value: tok[1] };
  }
  return null;
}

function balanced(s, open, close) {
  let depth = 0;
  for (let i = 0; i < s.length; ) {
    if (s.startsWith(open, i)) {
      depth++;
      i += open.length;
    } else if (s.startsWith(close, i)) {
      depth--;
      i += close.length;
      if (depth === 0) return s.slice(0, i);
    } else i++;
  }
  return s;
}

const resolveDict = (objs, v) => (!v ? null : v.dict ? v.dict : v.ref !== undefined ? objs.get(v.ref)?.dict || null : null);

function parseCMap(text) {
  const map = new Map();
  let width = 2;
  const cs = text.match(/begincodespacerange\s*<([0-9a-fA-F]+)>/);
  if (cs) width = cs[1].length / 2;
  const hexToStr = (h) => {
    const b = Buffer.from(h.length % 4 ? h.padStart(h.length + (4 - (h.length % 4)), '0') : h, 'hex');
    let out = '';
    for (let i = 0; i + 1 < b.length; i += 2) out += String.fromCharCode(b.readUInt16BE(i));
    return out;
  };
  for (const block of text.match(/beginbfchar[\s\S]*?endbfchar/g) || []) {
    for (const m of block.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) map.set(parseInt(m[1], 16), hexToStr(m[2]));
  }
  for (const block of text.match(/beginbfrange[\s\S]*?endbfrange/g) || []) {
    for (const m of block.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<[0-9a-fA-F]+>|\[[^\]]*\])/g)) {
      const lo = parseInt(m[1], 16);
      const hi = parseInt(m[2], 16);
      if (hi - lo > 10_000) continue;
      if (m[3].startsWith('[')) {
        const items = [...m[3].matchAll(/<([0-9a-fA-F]+)>/g)].map((x) => hexToStr(x[1]));
        for (let c = lo; c <= hi && c - lo < items.length; c++) map.set(c, items[c - lo]);
      } else {
        const base = hexToStr(m[3].slice(1, -1));
        const last = base.charCodeAt(base.length - 1);
        for (let c = lo; c <= hi; c++) map.set(c, base.slice(0, -1) + String.fromCharCode(last + (c - lo)));
      }
    }
  }
  return { map, width };
}

// Шрифты страницы: имя ресурса → таблица ToUnicode.
function pageFonts(objs, pageDict, cmapCache) {
  let res = resolveDict(objs, dictGet(pageDict, 'Resources'));
  let cur = pageDict;
  for (let guard = 0; !res && guard < 10; guard++) {
    const parent = dictGet(cur, 'Parent');
    cur = resolveDict(objs, parent);
    if (!cur) break;
    res = resolveDict(objs, dictGet(cur, 'Resources'));
  }
  const fonts = new Map();
  const fontDict = res && resolveDict(objs, dictGet(res, 'Font'));
  if (!fontDict) return fonts;
  const inner = fontDict.replace(/^<<|>>$/g, '');
  for (const m of inner.matchAll(/\/([^\s/<>[\]()]+)\s+(\d+)\s+\d+\s+R/g)) {
    const f = objs.get(Number(m[2]));
    if (!f) continue;
    const tu = dictGet(f.dict, 'ToUnicode');
    let cmap = null;
    if (tu?.ref !== undefined) {
      if (!cmapCache.has(tu.ref)) {
        const st = objs.get(tu.ref)?.stream;
        const data = st && decodeStream(st);
        cmapCache.set(tu.ref, data ? parseCMap(data.toString('latin1')) : null);
      }
      cmap = cmapCache.get(tu.ref);
    }
    fonts.set(m[1], { cmap, twoByte: /Identity-H|Type0/.test(f.dict) });
  }
  return fonts;
}

function decodeBytes(bytes, font) {
  if (font?.cmap && font.cmap.map.size) {
    const w = font.cmap.width || (font.twoByte ? 2 : 1);
    let out = '';
    for (let i = 0; i + w - 1 < bytes.length; i += w) {
      const code = w === 2 ? (bytes[i] << 8) | bytes[i + 1] : bytes[i];
      out += font.cmap.map.get(code) ?? '';
    }
    return out;
  }
  if (font?.twoByte) return ''; // CID-шрифт без таблицы — текст не восстановить
  return Buffer.from(bytes).toString('latin1');
}

// Токенизатор содержимого страницы — только то, что нужно для текста.
function contentText(data, fonts) {
  const s = data.toString('latin1');
  const out = [];
  const stack = [];
  let font = null;
  let lastY = null;
  let i = 0;
  const n = s.length;
  const pushStr = (bytes) => stack.push({ str: bytes });
  const lineBreak = () => {
    if (out.length && out[out.length - 1] !== '\n') out.push('\n');
  };
  while (i < n) {
    const c = s[i];
    if (c === '%') {
      while (i < n && s[i] !== '\n' && s[i] !== '\r') i++;
    } else if (c === '(') {
      // литеральная строка со скобками и экранированием
      const bytes = [];
      let depth = 1;
      i++;
      while (i < n && depth > 0) {
        let ch = s.charCodeAt(i);
        if (ch === 0x5c) {
          i++;
          const e = s[i];
          const esc = { n: 10, r: 13, t: 9, b: 8, f: 12, '(': 40, ')': 41, '\\': 92 }[e];
          if (esc !== undefined) bytes.push(esc);
          else if (/[0-7]/.test(e)) {
            let oct = e;
            while (oct.length < 3 && /[0-7]/.test(s[i + 1])) oct += s[++i];
            bytes.push(parseInt(oct, 8) & 0xff);
          } else if (e === '\r' || e === '\n') {
            if (e === '\r' && s[i + 1] === '\n') i++;
          } else bytes.push(s.charCodeAt(i));
          i++;
          continue;
        }
        if (ch === 0x28) depth++;
        if (ch === 0x29) depth--;
        if (depth > 0) bytes.push(ch);
        i++;
      }
      pushStr(bytes);
    } else if (c === '<' && s[i + 1] !== '<') {
      const end = s.indexOf('>', i);
      let hex = s.slice(i + 1, end).replace(/\s+/g, '');
      if (hex.length % 2) hex += '0';
      pushStr([...Buffer.from(hex, 'hex')]);
      i = end + 1;
    } else if (c === '[') {
      stack.push({ mark: '[' });
      i++;
    } else if (c === ']') {
      const arr = [];
      while (stack.length && !stack[stack.length - 1].mark) arr.unshift(stack.pop());
      stack.pop();
      stack.push({ arr });
      i++;
    } else if (c === '<' || c === '>') {
      i += 2; // словари << >> внутри содержимого (BDC) — пропускаем
    } else if (c === '/') {
      let j = i + 1;
      while (j < n && !/[\s/<>[\]()%{}]/.test(s[j])) j++;
      stack.push({ name: s.slice(i + 1, j) });
      i = j;
    } else if (/[\d.+-]/.test(c)) {
      let j = i + 1;
      while (j < n && /[\d.]/.test(s[j])) j++;
      stack.push({ num: Number(s.slice(i, j)) });
      i = j;
    } else if (/[A-Za-z'"*]/.test(c)) {
      let j = i + 1;
      while (j < n && /[A-Za-z*'"\d]/.test(s[j]) && !/\s/.test(s[j])) j++;
      const op = s.slice(i, j);
      i = j;
      if (op === 'BI') {
        const ei = s.indexOf('EI', i);
        i = ei < 0 ? n : ei + 2; // встроенная картинка
        stack.length = 0;
        continue;
      }
      if (op === 'Tf') {
        const nm = stack[stack.length - 2]?.name;
        font = (nm && fonts.get(nm)) || null;
      } else if (op === 'Tj' || op === "'" || op === '"') {
        if (op !== 'Tj') lineBreak();
        const top = stack[stack.length - 1];
        if (top?.str) out.push(decodeBytes(top.str, font));
      } else if (op === 'TJ') {
        const top = stack[stack.length - 1];
        for (const it of top?.arr || []) {
          if (it.str) out.push(decodeBytes(it.str, font));
          else if (it.num !== undefined && it.num < -180) out.push(' ');
        }
      } else if (op === 'Td' || op === 'TD') {
        // сдвиг по горизонтали внутри строки — это позиционирование кусков текста, не пробел
        const ty = stack[stack.length - 1]?.num;
        if (ty) lineBreak();
      } else if (op === 'T*') {
        lineBreak();
      } else if (op === 'Tm') {
        // новая строка — только если сменилась вертикальная позиция
        const y = stack[stack.length - 1]?.num;
        if (y !== undefined) {
          if (lastY !== null && Math.abs(y - lastY) > 0.5) lineBreak();
          lastY = y;
        }
      }
      stack.length = 0;
    } else {
      i++;
    }
  }
  return out.join('');
}

function pdfText(buf) {
  const objs = parsePdfObjects(buf);
  if (/\/Encrypt\b/.test(buf.subarray(Math.max(0, buf.length - 4096)).toString('latin1'))) throw new Error('PDF защищён паролем');
  const cmapCache = new Map();
  const pages = [...objs.entries()].filter(([, o]) => /\/Type\s*\/Page(?![s\w])/.test(o.dict)).sort((a, b) => a[0] - b[0]);
  const parts = [];
  for (const [, page] of pages) {
    const fonts = pageFonts(objs, page.dict, cmapCache);
    const c = dictGet(page.dict, 'Contents');
    const refs = c?.ref !== undefined ? [c.ref] : c?.array ? [...c.array.matchAll(/(\d+)\s+\d+\s+R/g)].map((m) => Number(m[1])) : [];
    for (const r of refs) {
      const st = objs.get(r)?.stream;
      const data = st && decodeStream(st);
      if (data) parts.push(contentText(data, fonts));
    }
    parts.push('\n\n');
  }
  return parts.join('');
}

// ---------- общее ----------
function cleanText(t) {
  return String(t || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f­]/g, '')
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_TEXT);
}

// Главная функция: буфер файла → { kind, text } или { kind, error }.
function extract(buf, name = '') {
  const kind = sniff(buf, name);
  try {
    if (kind === 'txt') return { kind, text: cleanText(decodeText(buf)) };
    if (kind === 'docx') return { kind, text: cleanText(docxText(buf)) };
    if (kind === 'xlsx') return { kind, text: cleanText(xlsxText(buf)) };
    if (kind === 'pptx') return { kind, text: cleanText(pptxText(buf)) };
    if (kind === 'pdf') {
      const text = cleanText(pdfText(buf));
      if (text.replace(/\s/g, '').length < 20) return { kind, text: '', error: 'В PDF нет текстового слоя — похоже на скан. Приложите фото или вставьте текст.' };
      return { kind, text };
    }
    if (IMAGE_KINDS.has(kind)) return { kind, text: '', image: true };
    if (kind === 'doc') return { kind, text: '', error: 'Старый формат .doc не поддерживается — сохраните файл как .docx или PDF.' };
    return { kind, text: '', error: 'Неподдерживаемый формат файла' };
  } catch (e) {
    return { kind, text: '', error: `Не удалось прочитать файл: ${e.message}` };
  }
}

module.exports = { extract, sniff, docxText, pdfText, decodeText, cleanText, parseCMap, IMAGE_KINDS };
