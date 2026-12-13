'use strict';
// Распознавание текста на фото и сканах PDF прямо в браузере — бесплатно и без внешних сервисов.
// Tesseract.js (русский + английский) и pdf.js лежат на нашем же сайте в /vendor (см. /vendor/README.txt).
// Файл не покидает устройство: на сервер уходит только распознанный текст (PUT /api/resume/files/:id/text).
// Модули грузятся при первом распознавании (≈ 7 МБ, дальше браузер берёт из кэша).
const kdOcr = (() => {
  const V = '/vendor';
  const abs = (p) => new URL(p, location.origin).href;
  const MAX_PDF_PAGES = 6;
  let tessLoad = null;
  let workerLoad = null;
  let pdfLoad = null;
  let onLog = null; // обработчик прогресса текущего распознавания

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error('Не удалось загрузить модуль распознавания — проверьте интернет и попробуйте ещё раз'));
      document.head.appendChild(s);
    });
  }

  function getWorker() {
    if (!workerLoad) {
      tessLoad = tessLoad || loadScript(`${V}/ocr/tesseract.min.js`);
      workerLoad = tessLoad
        .then(() =>
          window.Tesseract.createWorker(['rus', 'eng'], 1, {
            workerPath: abs(`${V}/ocr/worker.min.js`),
            corePath: abs(`${V}/ocr/core`),
            langPath: abs(`${V}/ocr/lang`),
            gzip: true,
            workerBlobURL: false,
            logger: (m) => onLog && onLog(m),
          }),
        )
        .catch((e) => {
          workerLoad = null; // следующая попытка — заново
          throw e;
        });
    }
    return workerLoad;
  }

  // pdf.js — ES-модуль; import() через Function, чтобы сборка для старых браузеров не спотыкалась о синтаксис
  function getPdf() {
    if (!pdfLoad) {
      pdfLoad = new Function('u', 'return import(u)')(abs(`${V}/pdfjs/pdf.min.mjs`))
        .then((pdfjs) => {
          pdfjs.GlobalWorkerOptions.workerSrc = abs(`${V}/pdfjs/pdf.worker.min.mjs`);
          return pdfjs;
        })
        .catch((e) => {
          pdfLoad = null;
          throw new Error(`Не удалось открыть PDF для распознавания: ${e.message}`);
        });
    }
    return pdfLoad;
  }

  // Страницы скана → картинки (≈ 2000 px по ширине — Tesseract так читает надёжнее)
  async function pdfPages(blob) {
    const pdfjs = await getPdf();
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
    const n = Math.min(doc.numPages, MAX_PDF_PAGES);
    const pages = [];
    for (let i = 1; i <= n; i++) {
      const page = await doc.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(3, 2000 / base.width) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, canvas, viewport }).promise;
      pages.push(canvas);
    }
    return { pages, total: doc.numPages };
  }

  const STAGES = {
    'loading tesseract core': 'Загружаю модуль распознавания',
    'initializing tesseract': 'Готовлю распознавание',
    'loading language traineddata': 'Загружаю русский и английский язык',
    'initializing api': 'Готовлю распознавание',
    'recognizing text': 'Распознаю текст',
  };

  // blob — файл или картинка; kind — 'pdf' | 'jpeg' | 'png' | 'webp'.
  // onProgress({ stage, page, pages, percent }) — для подписи «Распознаю текст: стр. 1 из 3, 40%»
  async function recognize(blob, kind, onProgress) {
    const report = (x) => onProgress && onProgress(x);
    let pages = [blob];
    let total = 1;
    if (kind === 'pdf') {
      report({ stage: 'Открываю PDF', page: 0, pages: 0, percent: 0 });
      ({ pages, total } = await pdfPages(blob));
      if (!pages.length) return { text: '', pages: 0, total };
    }
    let current = 1;
    onLog = (m) => report({ stage: STAGES[m.status] || 'Распознаю текст', page: current, pages: pages.length, percent: Math.round((m.progress || 0) * 100) });
    try {
      const worker = await getWorker();
      const texts = [];
      for (let i = 0; i < pages.length; i++) {
        current = i + 1;
        const { data } = await worker.recognize(pages[i]);
        texts.push(String(data.text || '').trim());
      }
      return { text: texts.filter(Boolean).join('\n\n'), pages: pages.length, total };
    } finally {
      onLog = null;
    }
  }

  const supported = () => typeof WebAssembly === 'object' && typeof Worker === 'function' && typeof Promise === 'function';
  const OCR_KINDS = new Set(['jpeg', 'png', 'webp', 'pdf']);
  // Файл резюме, текст которого сайт сам не прочитал: фото или PDF-скан
  const needsOcr = (f) => OCR_KINDS.has(f.kind) && f.status !== 'text' && (f.ocrable || f.status === 'image' || (f.kind === 'pdf' && f.status === 'error'));

  return { recognize, supported, needsOcr, MAX_PDF_PAGES };
})();
