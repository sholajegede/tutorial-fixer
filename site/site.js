document.querySelectorAll('details.article > summary').forEach(function (s) {
  s.addEventListener('keydown', function (e) { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); s.parentElement.open = !s.parentElement.open; } });
});
