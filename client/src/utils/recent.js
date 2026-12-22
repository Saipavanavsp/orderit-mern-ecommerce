const key = 'orderit.recent';
export function recent() {
  try {
    const values = JSON.parse(sessionStorage.getItem(key) || '[]');
    return Array.isArray(values) ? values.filter(s => typeof s === 'string' && /^[a-z0-9-]{1,140}$/.test(s)).slice(0, 4) : [];
  } catch { return []; }
}

export function personalization() {
  try { return localStorage.getItem('orderit.personalize') !== 'off'; }
  catch { return false; }
}

export function changePreference(on) {
  try {
    if (!on) sessionStorage.removeItem(key);
    localStorage.setItem('orderit.personalize', on ? 'on' : 'off');
    return true;
  } catch { return false; }
}

export function remember(slug) {
  if (!slug || !personalization()) return;
  try { sessionStorage.setItem(key, JSON.stringify([slug, ...recent().filter(v => v !== slug)].slice(0, 4))); }
  catch { /* Browser storage is optional. */ }
}
