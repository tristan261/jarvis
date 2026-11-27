// Liaison avec l'extension Chrome « J.A.R.V.I.S. — compagnon » (onglets, fenêtres, vidéos, captures).
// L'extension injecte un petit « pont » dans la page : on lui parle par messages (aucune clé, aucun identifiant).
const Ext = {
  ready: false, version: '', pending: {}, seq: 0,
  GUIDE: 'extension.html',

  init() {
    window.addEventListener('message', (e) => {
      if (e.source !== window || !e.data || e.data.source !== 'jarvis-ext') return;
      if (e.data.type === 'hello') {
        const first = !this.ready;
        this.ready = true; this.version = e.data.version;
        HUD.indicator('ext', true, 'EXT');
        if (first && typeof Jarvis !== 'undefined' && Jarvis.mode !== 'offline' && !Store.get('extAnnounced', false)) {
          Store.set('extAnnounced', true);
          Jarvis.announce('Extension Chrome détectée, Monsieur. Je peux désormais gérer vos onglets et vos vidéos.');
        }
        Tabs.refresh();
      } else if (e.data.type === 'reply' && this.pending[e.data.id]) {
        const { res, rej, t } = this.pending[e.data.id]; clearTimeout(t); delete this.pending[e.data.id];
        e.data.ok ? res(e.data.result) : rej(new JarvisError('EXT_ERROR', { detail: e.data.error || 'erreur inconnue' }));
      }
    });
    this.ping();
  },
  ping() { window.postMessage({ source: 'jarvis-page', cmd: 'ping' }, '*'); },

  // Appel d'une commande de l'extension (avec délai maximal)
  call(cmd, args = {}, timeout = 8000) {
    if (!this.ready) return Promise.reject(new JarvisError('NO_EXTENSION'));
    const id = ++this.seq;
    return new Promise((res, rej) => {
      const t = setTimeout(() => { delete this.pending[id]; rej(new JarvisError('EXT_ERROR', { detail: 'l’extension ne répond pas (rechargez la page)' })); }, timeout);
      this.pending[id] = { res, rej, t };
      window.postMessage({ source: 'jarvis-page', id, cmd, args }, '*');
    });
  },

  // L'extension n'est pas installée : Jarvis le dit et ouvre le guide
  offer() {
    Panels.open('panel-tabs');
    $('#tabs-list').innerHTML = '<div class="muted">L’extension Chrome Jarvis n’est pas installée.</div>';
    return 'Il me faut l’extension Chrome de Jarvis pour cela, Monsieur. Ouvrez les réglages puis « Installer l’extension » : deux minutes, sans aucune commande.';
  }
};

// ---------- Panneau « Onglets » ----------
const Tabs = {
  last: [],
  async refresh() {
    const box = $('#tabs-list'); if (!box) return;
    if (!Ext.ready) { box.innerHTML = '<div class="muted">Extension non installée. <a href="extension.html" target="_blank">Installer l’extension</a></div>'; return; }
    try {
      const { tabs, windows } = await Ext.call('list');
      this.last = tabs.filter((t) => !t.jarvis);
      $('#tabs-count').textContent = `${this.last.length} onglet${this.last.length > 1 ? 's' : ''} · ${windows} fenêtre${windows > 1 ? 's' : ''}`;
      box.innerHTML = '';
      this.last.slice(0, 40).forEach((t) => {
        const row = document.createElement('div'); row.className = 'tab-row' + (t.active ? ' active' : '');
        const img = document.createElement('img'); img.src = /^https:/.test(t.favIconUrl || '') ? t.favIconUrl : 'icons/icon-192.png'; img.onerror = () => (img.src = 'icons/icon-192.png');
        const title = document.createElement('button'); title.className = 'tab-title'; title.textContent = t.title || t.host; title.title = t.url;
        title.onclick = () => Ext.call('activate', { id: t.id }).catch((e) => Problems.explain('extension', e));
        const x = document.createElement('button'); x.className = 'del'; x.textContent = '✕'; x.title = 'Fermer cet onglet';
        x.onclick = async () => { await Ext.call('close', { id: t.id }).catch((e) => Problems.explain('extension', e)); this.refresh(); };
        row.append(img, title, x); box.appendChild(row);
      });
    } catch (e) { box.textContent = 'Erreur : ' + (e.detail || e.message); }
  },
  spokenList(tabs) {
    if (!tabs.length) return 'Aucun autre onglet n’est ouvert, Monsieur.';
    const names = tabs.slice(0, 5).map((t) => (t.title || t.host).split(/ [-–|·] /)[0].slice(0, 40));
    return `Vous avez ${tabs.length} onglet${tabs.length > 1 ? 's' : ''} ouvert${tabs.length > 1 ? 's' : ''}, Monsieur, dont ${names.join(', ')}${tabs.length > 5 ? ', et d’autres' : ''}.`;
  }
};

// ---------- Actions vocales liées à l'extension ----------
async function runExtAction(a) {
  const tx = a.texte || '';
  if (!Ext.ready) return Ext.offer();
  switch (a.type) {
    case 'onglets_liste': {
      const { tabs } = await Ext.call('list'); const others = tabs.filter((t) => !t.jarvis);
      Panels.open('panel-tabs'); Tabs.refresh();
      return Tabs.spokenList(others);
    }
    case 'onglet_aller': { const t = await Ext.call('activate', { query: tx }); return `Voici ${(t.title || t.host).split(/ [-–|·] /)[0].slice(0, 50)}, Monsieur.`; }
    case 'onglet_fermer': {
      const all = /\b(tous|toutes|les onglets)\b/i.test(a.url || '');
      const closed = await Ext.call('close', { query: tx, all }); Tabs.refresh();
      return closed.length > 1 ? `${closed.length} onglets fermés, Monsieur.` : `Onglet ${(closed[0].title || closed[0].host).split(/ [-–|·] /)[0].slice(0, 40)} fermé, Monsieur.`;
    }
    case 'onglets_ranger': { const r = await Ext.call('sort'); Tabs.refresh(); return r.moved ? 'Onglets rangés par site, Monsieur. Un peu d’ordre ne fait jamais de mal.' : 'Vos onglets étaient déjà en ordre, Monsieur. J’en suis presque déçu.'; }
    case 'onglets_doublons': { const n = await Ext.call('closeDuplicates'); Tabs.refresh(); return n ? `${n} doublon${n > 1 ? 's' : ''} fermé${n > 1 ? 's' : ''}, Monsieur.` : 'Aucun doublon, Monsieur.'; }
    case 'onglets_chercher': {
      const found = await Ext.call('search', { query: tx });
      Panels.open('panel-tabs'); Tabs.refresh();
      if (!found.length) return `Aucun onglet ne parle de « ${tx} », Monsieur.`;
      return `${found.length} onglet${found.length > 1 ? 's' : ''} pour « ${tx} » : ${found.slice(0, 3).map((t) => (t.title || t.host).split(/ [-–|·] /)[0].slice(0, 40)).join(', ')}.`;
    }
    case 'fenetre_ouvrir': { await Ext.call('open', { url: a.url, newWindow: true }); return ''; }
    case 'video': {
      const r = await Ext.call('media', { action: tx || 'toggle' });
      const name = (r.tab.title || r.tab.host).split(/ [-–|·] /)[0].slice(0, 40);
      if (!r.changed) return `Je ne trouve aucune vidéo à ${tx === 'pause' ? 'mettre en pause' : 'relancer'} dans ${name}, Monsieur.`;
      return tx === 'pause' ? `Pause sur ${name}, Monsieur.` : `Lecture relancée sur ${name}, Monsieur.`;
    }
    case 'capture_onglet': {
      const r = await Ext.call('capture', { query: tx || undefined }, 12000);
      Capture.show(r.dataUrl, r.tab.title || r.tab.host);
      return `Capture de ${(r.tab.title || r.tab.host).split(/ [-–|·] /)[0].slice(0, 40)} effectuée, Monsieur.`;
    }
  }
  return '';
}

// Affichage d'une capture : vignette dans le dialogue + téléchargement
const Capture = {
  last: null,
  show(dataUrl, title) {
    this.last = { dataUrl, title };
    const span = document.createElement('span');
    const img = document.createElement('img'); img.src = dataUrl; img.className = 'snap capture';
    const a = document.createElement('a'); a.href = dataUrl; a.download = 'capture-' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-') + '.jpg'; a.textContent = ' Télécharger';
    span.append(img, a);
    HUD.log('sys', 'Capture : ' + String(title).slice(0, 60), span);
  }
};
