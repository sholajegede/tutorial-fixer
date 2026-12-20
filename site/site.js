(function () {
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Hero: cycle broken line -> error -> fixed line -> re-check passed.
  var panel = document.getElementById('hero-panel');
  if (panel && !reduce) {
    var steps = panel.querySelectorAll('.hp-step');
    if (steps.length > 1) {
      panel.classList.add('anim');
      var cur = 0;
      var show = function () {
        steps.forEach(function (s, i) {
          s.classList.toggle('is-shown', i <= cur);
          s.classList.toggle('is-active', i === cur);
        });
      };
      var advance = function () {
        cur = cur + 1;
        if (cur >= steps.length) {
          // Hold the final state for 4 seconds, then start again.
          window.setTimeout(function () { cur = 0; show(); window.setTimeout(advance, 1900); }, 4000);
          return;
        }
        show();
        window.setTimeout(advance, 1900);
      };
      show();
      window.setTimeout(advance, 1900);
    }
  }

  // How it decides: select a step, show its real output.
  var btns = document.querySelectorAll('.step-btn');
  var outs = document.querySelectorAll('.step-out');
  btns.forEach(function (b) {
    b.addEventListener('click', function () {
      var idx = b.getAttribute('data-step');
      btns.forEach(function (x) {
        var on = x === b;
        x.classList.toggle('is-active', on);
        x.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      outs.forEach(function (o) {
        o.classList.toggle('is-active', o.getAttribute('data-step') === idx);
      });
    });
  });
})();
