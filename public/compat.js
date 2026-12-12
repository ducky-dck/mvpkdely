/* Полифилы для старых браузеров (browserslist: "> 0.1%, last 2 versions, not dead": старые Safari/iOS,
   Samsung Internet, UC Browser). Подключается ПЕРВЫМ скриптом в index.html.
   Только ES5 — файл должен разбираться везде. Только то, что реально используется в public/*.js;
   каждый полифил ставится, лишь если своего метода у браузера нет. Синтаксис (?., ??, 1_000 …)
   переписывает scripts/build-legacy.js при выкладке, здесь — только недостающие API. */
(function () {
  'use strict';
  var w = window;

  function define(obj, name, fn) {
    if (obj && !obj[name]) Object.defineProperty(obj, name, { value: fn, configurable: true, writable: true });
  }

  // Object.fromEntries — Safari < 12.1, Chrome < 73 (account.js, app.js, auth.js, projects.js, resume.js, setup.js, solve.js, talent.js)
  define(Object, 'fromEntries', function (iterable) {
    var out = {};
    Array.from(iterable, function (pair) { out[pair[0]] = pair[1]; }); // массив пар, FormData, Map
    return out;
  });

  // Object.hasOwn — Safari < 15.4, Chrome < 93 (setup.js)
  define(Object, 'hasOwn', function (obj, key) { return Object.prototype.hasOwnProperty.call(Object(obj), key); });

  // Array.prototype.flatMap — Safari < 12, Chrome < 69 (app.js)
  define(Array.prototype, 'flatMap', function (fn, thisArg) {
    var out = [];
    for (var i = 0; i < this.length; i++) {
      if (!(i in this)) continue;
      var v = fn.call(thisArg, this[i], i, this);
      if (Array.isArray(v)) Array.prototype.push.apply(out, v); else out.push(v);
    }
    return out;
  });

  // Blob/File.prototype.text — Safari < 14, Chrome < 76 (setup.js: await file.text())
  if (w.Blob && w.FileReader) {
    define(Blob.prototype, 'text', function () {
      var blob = this;
      return new Promise(function (resolve, reject) {
        var r = new FileReader();
        r.onload = function () { resolve(r.result); };
        r.onerror = function () { reject(r.error); };
        r.readAsText(blob);
      });
    });
  }

  // MediaQueryList.addEventListener('change') — Safari < 14 знает только addListener (index.html, шапка: тема «как в системе»)
  if (w.matchMedia) {
    var mql = w.matchMedia('all');
    var mqlProto = mql && Object.getPrototypeOf(mql);
    if (mqlProto && !mqlProto.addEventListener && mqlProto.addListener) {
      define(mqlProto, 'addEventListener', function (type, fn) { if (type === 'change') this.addListener(fn); });
      define(mqlProto, 'removeEventListener', function (type, fn) { if (type === 'change') this.removeListener(fn); });
    }
  }

  // SubmitEvent.submitter — Safari < 15.4 (app.js, talent.js: e.submitter)
  var lastSubmitter = null;
  if (!w.SubmitEvent || !('submitter' in w.SubmitEvent.prototype)) {
    document.addEventListener('click', function (e) {
      var t = e.target;
      var b = t && t.closest ? t.closest('button, input[type="submit"], input[type="image"]') : null;
      lastSubmitter = b && b.form && (b.type === 'submit' || b.type === 'image') && !b.hasAttribute('data-kd-temp') ? b : null;
    }, true);
    document.addEventListener('submit', function (e) {
      if ('submitter' in e) return;
      var b = lastSubmitter && lastSubmitter.form === e.target ? lastSubmitter : null;
      try { Object.defineProperty(e, 'submitter', { value: b, configurable: true }); } catch (err) { /* нет — и ладно */ }
      lastSubmitter = null;
    }, true);
  }

  // HTMLFormElement.prototype.requestSubmit — Safari < 16 (app.js, assistant.js, auth.js, projects.js).
  // Как в спецификации: событие submit с проверкой полей; временная кнопка — чтобы сработали onsubmit и валидация.
  if (w.HTMLFormElement) {
    define(HTMLFormElement.prototype, 'requestSubmit', function (submitter) {
      if (submitter) {
        if (submitter.form !== this) throw new DOMException('The specified element is not owned by this form element', 'NotFoundError');
        lastSubmitter = submitter;
        submitter.click();
        return;
      }
      var b = document.createElement('input');
      b.type = 'submit';
      b.hidden = true;
      b.setAttribute('data-kd-temp', ''); // не считать её e.submitter
      b.style.display = 'none';
      this.appendChild(b);
      lastSubmitter = null;
      b.click();
      this.removeChild(b);
    });
  }

  // <dialog>.showModal()/close() — Safari < 15.4, Firefox < 98 (pilot-tools.js: окно документа).
  // Упрощённо: без настоящей модальности — фиксированное окно по центру поверх страницы, Esc закрывает.
  if (!w.HTMLDialogElement && w.HTMLElement) {
    var proto = (w.HTMLUnknownElement || w.HTMLElement).prototype;
    var shade = null;
    var onKey = function (e) {
      if (e.key === 'Escape' || e.key === 'Esc') {
        var open = document.querySelector('dialog[open]');
        if (open && open.close) open.close();
      }
    };
    define(proto, 'show', function () {
      if (this.tagName !== 'DIALOG') return;
      this.setAttribute('open', '');
      var s = this.style;
      s.position = 'fixed'; s.left = '50%'; s.top = '50%'; s.transform = 'translate(-50%, -50%)';
      s.zIndex = '1001'; s.maxHeight = '90vh'; s.overflow = 'auto'; s.display = 'block'; s.margin = '0';
    });
    define(proto, 'showModal', function () {
      if (this.tagName !== 'DIALOG') return;
      this.show();
      if (!shade) {
        shade = document.createElement('div');
        shade.style.cssText = 'position:fixed;top:0;right:0;bottom:0;left:0;z-index:1000;background:rgba(25,32,39,.45)';
      }
      this.parentNode.insertBefore(shade, this);
      document.addEventListener('keydown', onKey);
    });
    define(proto, 'close', function () {
      if (this.tagName !== 'DIALOG') return;
      this.removeAttribute('open');
      this.style.display = 'none';
      if (shade && shade.parentNode) shade.parentNode.removeChild(shade);
      document.removeEventListener('keydown', onKey);
      var ev;
      try { ev = new Event('close'); } catch (err) { ev = document.createEvent('Event'); ev.initEvent('close', false, false); }
      this.dispatchEvent(ev);
    });
  }
})();
