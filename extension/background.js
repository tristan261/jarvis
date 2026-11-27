// Extension compagnon de Jarvis : onglets, fenêtres, vidéos, captures.
const isJarvis = (t) => /tristan261\.github\.io\/jarvis|localhost|127\.0\.0\.1/.test(t.url || '') && /J\.A\.R\.V\.I\.S/.test(t.title || '');
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } };
const info = (t) => ({ id: t.id, windowId: t.windowId, index: t.index, title: t.title, url: t.url, host: host(t.url), active: t.active, audible: !!t.audible, pinned: t.pinned, favIconUrl: t.favIconUrl, jarvis: isJarvis(t) });

async function allTabs() { return (await chrome.tabs.query({})).map(info); }

// Onglet « courant » pour Monsieur : l'onglet actif de la fenêtre la plus récente, en ignorant Jarvis
async function currentTab() {
  const tabs = await chrome.tabs.query({});
  const others = tabs.filter((t) => !isJarvis(t));
  const lastWin = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
  const activeHere = others.find((t) => t.active && lastWin && t.windowId === lastWin.id);
  if (activeHere) return activeHere;
  return others.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0] || null;
}

// Trouve les onglets qui correspondent à une recherche (« YouTube », « mail », « météo »…)
function score(t, q) {
  const words = norm(q).split(/\s+/).filter((w) => w.length > 1);
  const hay = norm(t.title + ' ' + t.url);
  let s = 0;
  words.forEach((w) => { if (hay.includes(w)) s += norm(host(t.url)).includes(w) ? 3 : 2; });
  return s / Math.max(1, words.length);
}
async function find(q) {
  const tabs = (await chrome.tabs.query({})).filter((t) => !isJarvis(t));
  return tabs.map((t) => ({ t, s: score(t, q) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s || (b.t.lastAccessed || 0) - (a.t.lastAccessed || 0)).map((x) => x.t);
}
async function focus(t) { await chrome.tabs.update(t.id, { active: true }); await chrome.windows.update(t.windowId, { focused: true }); }

const handlers = {
  async version() { return chrome.runtime.getManifest().version; },
  async list() { const tabs = await allTabs(); const wins = new Set(tabs.map((t) => t.windowId)); return { tabs, windows: wins.size }; },
  async search({ query }) { return (await find(query)).map(info); },
  async activate({ query, id }) {
    const t = id ? await chrome.tabs.get(id) : (await find(query))[0];
    if (!t) throw new Error('aucun onglet ne correspond à « ' + query + ' »');
    await focus(t); return info(t);
  },
  async close({ query, id, all }) {
    let tabs;
    if (id) tabs = [await chrome.tabs.get(id)];
    else if (!query || /^(cet|cette|ce|l'onglet actuel|courant|actuel)$/i.test(query)) { const c = await currentTab(); tabs = c ? [c] : []; }
    else { tabs = await find(query); if (!all) tabs = tabs.slice(0, 1); }
    if (!tabs.length) throw new Error('aucun onglet à fermer' + (query ? ' pour « ' + query + ' »' : ''));
    await chrome.tabs.remove(tabs.map((t) => t.id));
    return tabs.map(info);
  },
  async closeDuplicates() {
    const tabs = await chrome.tabs.query({}); const seen = new Set(); const dup = [];
    tabs.forEach((t) => { const k = (t.url || '').split('#')[0]; if (seen.has(k) && !isJarvis(t)) dup.push(t.id); else seen.add(k); });
    if (dup.length) await chrome.tabs.remove(dup);
    return dup.length;
  },
  // Range les onglets de chaque fenêtre par site (les onglets épinglés et Jarvis restent en tête)
  async sort() {
    const wins = await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] });
    let moved = 0;
    for (const w of wins) {
      const tabs = w.tabs.filter((t) => !t.pinned);
      const sorted = tabs.slice().sort((a, b) => (isJarvis(b) - isJarvis(a)) || host(a.url).localeCompare(host(b.url)) || a.index - b.index);
      const base = w.tabs.filter((t) => t.pinned).length;
      for (let i = 0; i < sorted.length; i++) { if (sorted[i].index !== base + i) { await chrome.tabs.move(sorted[i].id, { index: base + i }); moved++; } }
    }
    return { windows: wins.length, moved };
  },
  async open({ url, newWindow }) {
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    if (newWindow) { const w = await chrome.windows.create({ url, focused: true }); return { windowId: w.id }; }
    const t = await chrome.tabs.create({ url, active: true }); await chrome.windows.update(t.windowId, { focused: true }).catch(() => {});
    return info(t);
  },
  async windows() { const w = await chrome.windows.getAll({ populate: true }); return w.map((x) => ({ id: x.id, tabs: x.tabs.length, focused: x.focused })); },
  // Vidéo / audio : cherche dans TOUS les onglets (même une vidéo muette) celle qui joue, ou celle mise en pause
  async media({ action, query }) {
    const tabs = (query ? await find(query) : await chrome.tabs.query({})).filter((x) => !isJarvis(x) && /^https?:/.test(x.url || ''));
    const state = async (t) => {
      try {
        const res = await chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: true },
          func: () => [...document.querySelectorAll('video, audio')].map((v) => ({ playing: !v.paused && !v.ended, resumable: v.paused && (v.currentTime > 0 || v.readyState > 1) })) });
        const all = res.flatMap((x) => x.result || []);
        return { t, playing: all.some((v) => v.playing), resumable: all.some((v) => v.resumable) };
      } catch (e) { return { t, playing: false, resumable: false }; }
    };
    const states = await Promise.all(tabs.map(state));
    const recent = (a, b) => (b.t.audible - a.t.audible) || ((b.t.lastAccessed || 0) - (a.t.lastAccessed || 0));
    let wantPause = action === 'pause' || (action === 'toggle' && states.some((s) => s.playing));
    let target = wantPause ? states.filter((s) => s.playing).sort(recent)[0] : (states.find((s) => s.t.id === self.lastPaused && s.resumable) || states.filter((s) => s.resumable).sort(recent)[0]);
    if (!target) { const c = await currentTab(); return { tab: c ? info(c) : { title: 'vos onglets' }, changed: 0 }; }
    const [r] = await chrome.scripting.executeScript({
      target: { tabId: target.t.id, allFrames: true },
      func: (pause) => {
        let n = 0;
        document.querySelectorAll('video, audio').forEach((v) => {
          if (pause) { if (!v.paused) { v.pause(); n++; } }
          else if (v.paused && (v.currentTime > 0 || v.readyState > 1)) { v.play().catch(() => {}); n++; }
        });
        return n;
      },
      args: [wantPause]
    });
    if (wantPause) self.lastPaused = target.t.id;
    return { tab: info(target.t), changed: r ? r.result : 0, paused: wantPause };
  },
  // Capture de l'onglet : si Jarvis est l'onglet affiché, on affiche brièvement l'onglet visé puis on revient
  async capture({ query } = {}) {
    let target = query ? (await find(query))[0] : await currentTab();
    if (!target) throw new Error('aucun onglet à capturer');
    const [prev] = await chrome.tabs.query({ active: true, windowId: target.windowId });
    const needSwitch = !target.active;
    if (needSwitch) { await chrome.tabs.update(target.id, { active: true }); await new Promise((r) => setTimeout(r, 450)); }
    const dataUrl = await chrome.tabs.captureVisibleTab(target.windowId, { format: 'jpeg', quality: 70 });
    if (needSwitch && prev) await chrome.tabs.update(prev.id, { active: true });
    return { dataUrl, tab: info(target) };
  }
};

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const h = handlers[msg && msg.cmd];
  if (!h) { reply({ ok: false, error: 'commande inconnue : ' + (msg && msg.cmd) }); return false; }
  Promise.resolve().then(() => h(msg.args || {})).then((result) => reply({ ok: true, result })).catch((e) => reply({ ok: false, error: e.message || String(e) }));
  return true;   // réponse asynchrone
});
