// Stockage local (localStorage) avec protection contre les erreurs.
const Store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem('jarvis.' + key);
      return v === null ? fallback : JSON.parse(v);
    } catch (e) { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem('jarvis.' + key, JSON.stringify(value)); } catch (e) {}
  },
  del(key) {
    try { localStorage.removeItem('jarvis.' + key); } catch (e) {}
  }
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// "5 minutes", "1 heure et 30 minutes", "45 secondes"
function fmtDuration(sec) {
  sec = Math.round(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const parts = [];
  if (h) parts.push(h + (h > 1 ? ' heures' : ' heure'));
  if (m) parts.push(m + (m > 1 ? ' minutes' : ' minute'));
  if (s && !h) parts.push(s + (s > 1 ? ' secondes' : ' seconde'));
  return parts.join(' et ') || '0 seconde';
}
// "04:59" ou "1:02:03"
function fmtClock(sec) {
  sec = Math.max(0, Math.ceil(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const p = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
}
function fmtTime(ts) {
  const d = new Date(ts), now = new Date();
  const hm = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return hm;
  const tomorrow = new Date(now); tomorrow.setDate(now.getDate() + 1);
  if (d.toDateString() === tomorrow.toDateString()) return 'demain ' + hm;
  return d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }) + ' ' + hm;
}
