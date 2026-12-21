// Public homepage: shows whether AI answers are active. /api/health is public.
fetch('/api/health')
  .then((r) => r.json())
  .then((h) => {
    const el = document.getElementById('ai-status');
    if (el) el.textContent = h.aiEnabled ? 'AI answers: on' : 'Keyword search mode';
  })
  .catch(() => {});
