'use strict';
// Apply the last known shop theme before the stylesheet paints. The cache is
// only a presentation hint; authenticated cloud data remains authoritative.
(() => {
  // Use a quiet neutral while an uncached tenant is being resolved. Once the
  // tenant cache or server settings are available, the real shop theme wins.
  let accent = '#64748b', dark = false;
  try {
    const tenant = location.hostname.split('.')[0] || 'main';
    // Keep this key aligned with THEME_CACHE_PREFIX in core.js. This script
    // runs before CSS, so a match prevents the default orange flash on return.
    const cached = JSON.parse(localStorage.getItem(`thesmart_pos_v1:theme:${tenant}`) || 'null');
    if (cached && /^#[0-9a-f]{6}$/i.test(cached.accent || '')) accent = cached.accent;
    dark = !!cached?.dark;
  } catch (_) {}
  document.documentElement.style.setProperty('--acc', accent);
  document.documentElement.style.setProperty('--acc2', accent);
  if (dark) document.documentElement.classList.add('dark');
})();
