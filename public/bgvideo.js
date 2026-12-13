// Живые фоны: видео лендинга (главный блок, полоса «Начните с одной задачи») и экрана входа.
// Видео — слой поверх статичной картинки, которая остаётся запасным вариантом: на узком экране,
// при экономии трафика и при «уменьшить движение» видео не загружается вовсе.
// Видео грузится, только когда блок попал на экран, и ставится на паузу, когда ушёл с него.
(function () {
  var reduce = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  var MIN_WIDTH = 700;

  function allowed() {
    if (reduce && reduce.matches) return false;
    var c = navigator.connection;
    if (c && (c.saveData || /(^|-)2g$/.test(c.effectiveType || ''))) return false;
    return window.innerWidth >= MIN_WIDTH;
  }

  function play(v) {
    if (!v.getAttribute('src')) {
      v.muted = true;
      v.setAttribute('src', v.getAttribute('data-bgv'));
    }
    var p = v.play();
    if (p && p.catch) p.catch(function () {});
  }

  var io = 'IntersectionObserver' in window
    ? new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          if (e.isIntersecting && allowed() && !document.hidden) play(e.target);
          else if (!e.target.paused) e.target.pause();
        });
      })
    : null;

  function setup(v) {
    if (v.getAttribute('data-bgv-ready')) return;
    v.setAttribute('data-bgv-ready', '1');
    v.muted = true;
    v.addEventListener('playing', function () {
      v.classList.add('on');
      if (v.parentNode) v.parentNode.classList.add('has-bgv');
    });
    if (io) io.observe(v);
    else if (allowed()) play(v);
  }

  function scan() {
    var list = document.querySelectorAll('video[data-bgv]');
    for (var i = 0; i < list.length; i++) setup(list[i]);
  }

  // вкладка скрыта — пауза; вернулись — продолжаем то, что видно
  document.addEventListener('visibilitychange', function () {
    var list = document.querySelectorAll('video[data-bgv-ready]');
    for (var i = 0; i < list.length; i++) {
      if (document.hidden) list[i].pause();
      else if (io) { io.unobserve(list[i]); io.observe(list[i]); }
    }
  });
  // включили «уменьшить движение» на лету — останавливаем и прячем видео, остаётся картинка
  if (reduce && reduce.addEventListener) {
    reduce.addEventListener('change', function () {
      if (!reduce.matches) return;
      var list = document.querySelectorAll('video[data-bgv-ready]');
      for (var i = 0; i < list.length; i++) {
        list[i].pause();
        list[i].classList.remove('on');
      }
    });
  }

  // страницы рисуются скриптом (hash-маршруты) — ищем новые фоны после каждой перерисовки
  if ('MutationObserver' in window) {
    new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scan);
  else scan();
})();
