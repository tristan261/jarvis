// Interface HUD : horloge, réacteur, dialogue, panneaux holographiques, dock, vues (veille / HUD / AR), boot.

// ---------- Icônes (traits fins, dessinées pour JARVIS) ----------
const ICONS = {
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/>',
  tabs: '<rect x="3" y="6" width="18" height="14" rx="2"/><path d="M3 10h18M7 6V4h6v2"/>',
  weather: '<circle cx="8" cy="8" r="3"/><path d="M8 2v1.5M2 8h1.5M3.8 3.8l1 1M12.2 3.8l-1 1"/><path d="M8 19h9a3.5 3.5 0 0 0 .4-7A5 5 0 0 0 8.3 12.6 3.2 3.2 0 0 0 8 19z"/>',
  notes: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h4"/>',
  tasks: '<path d="M4 6l2 2 3.5-3.5M4 13l2 2 3.5-3.5M13 7h7M13 14h7M4 20h16"/>',
  timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M10 2h4M19 5l1.5-1.5"/>',
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  settings: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/>',
  wiki: '<path d="M3 5h6a3 3 0 0 1 3 2 3 3 0 0 1 3-2h6v14h-6a3 3 0 0 0-3 2 3 3 0 0 0-3-2H3z"/><path d="M12 7v14"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7M12 17h.01"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  ar: '<path d="M3 7l9-4 9 4-9 4z"/><path d="M3 7v10l9 4 9-4V7M12 11v10"/>',
  power: '<path d="M12 3v8"/><path d="M6.3 7a8 8 0 1 0 11.4 0"/>'
};
const icon = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${ICONS[n] || ''}</svg>`;

const HUD = {
  level: 0, micLevel: 0, speakBump: 0, state: 'offline',

  init() {
    this.reactor = $('#reactor');
    this.statusEl = $('#status');
    this.transcript = $('#transcript');
    this.interimEl = $('#interim');
    this.startClock();
    this.animate();
    Panels.init();
    Dock.init();
  },

  startClock() {
    const tick = () => {
      const d = new Date();
      $('#clock-time').textContent = d.toLocaleTimeString('fr-FR');
      $('#clock-date').textContent = d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    };
    tick(); setInterval(tick, 1000);
  },

  setState(s) {
    this.state = s;
    const labels = { offline: 'HORS LIGNE', standby: 'EN VEILLE', listening: 'À L’ÉCOUTE', thinking: 'ANALYSE EN COURS', speaking: 'TRANSMISSION' };
    this.reactor.className = 'state-' + s;
    this.statusEl.textContent = (s === 'standby' && View.current !== 'sleep') ? 'PRÊT' : (labels[s] || s);
    $('#hint').style.visibility = (s === 'standby' && View.current === 'sleep') ? 'visible' : 'hidden';
    if (window.Radio) Radio.onState(s);
  },

  animate() {
    const loop = (t) => {
      let target = 0.05;
      if (this.state === 'speaking') {
        target = 0.45 + 0.25 * Math.sin(t / 90) + 0.15 * Math.sin(t / 37) + this.speakBump;
        this.speakBump *= 0.9;
      } else if (this.state === 'listening') target = 0.25 + 0.15 * Math.sin(t / 300) + this.micLevel * 2.5;
      else if (this.state === 'thinking') target = 0.3 + 0.2 * Math.sin(t / 120);
      else if (this.state === 'standby') target = 0.08 + 0.06 * Math.sin(t / 900) + this.micLevel * 0.6;
      if (document.body.classList.contains('proto-fete')) target += 0.5 * Math.pow(Math.max(0, Math.sin(t * Math.PI / 500)), 8);
      target = clamp(target, 0, 1.3);
      this.level += (target - this.level) * 0.2;
      this.reactor.style.setProperty('--lvl', this.level.toFixed(3));
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  },

  log(who, text, extra) {
    if (who === 'jarvis' && text) Diag.reply(text);
    if (who === 'user') Diag.command(text);
    if (who === 'sys' && text) Diag.reply('(système) ' + text);
    const div = document.createElement('div');
    div.className = 'line ' + who;
    const b = document.createElement('b');
    b.textContent = who === 'user' ? 'VOUS' : who === 'jarvis' ? 'JARVIS' : 'SYSTÈME';
    div.appendChild(b);
    if (text) div.appendChild(document.createTextNode(text));
    if (extra) div.appendChild(extra);
    this.transcript.appendChild(div);
    while (this.transcript.children.length > 8) this.transcript.firstChild.remove();
    return div;
  },

  // Pulsation immédiate du réacteur (feedback « bien reçu »)
  pulse() { this.speakBump = 0.9; this.level = Math.max(this.level, 0.8); },

  interim(text) { this.interimEl.textContent = text ? '« ' + text + ' »' : ''; },

  toast(msg, ms = 3500) {
    const t = $('#toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(this._tt);
    this._tt = setTimeout(() => t.classList.remove('show'), ms);
  },

  flash() { const f = $('#flash'); f.classList.remove('go'); void f.offsetWidth; f.classList.add('go'); },

  indicator(name, status, text) { // status: true | false | 'err' | 'warn'
    const el = $('#ind-' + name); if (!el) return;
    el.classList.toggle('on', status === true);
    el.classList.toggle('err', status === 'err');
    el.classList.toggle('warn', status === 'warn');
    if (text !== undefined) el.textContent = text;
  }
};

// ---------- Panneaux holographiques ----------
const Panels = {
  z: 10,
  DEFAULT_OPEN: ['panel-weather', 'panel-notes', 'panel-tasks', 'panel-timer', 'panel-player', 'panel-search'],
  LEFT: ['panel-weather', 'panel-tasks', 'panel-notes'],
  RIGHT: ['panel-search', 'panel-player', 'panel-timer'],
  // panneaux ouverts à la demande (centre) : wiki, aide, onglets
  CENTER: ['panel-wiki', 'panel-help', 'panel-tabs', 'panel-holo', 'panel-mail'],
  focusIdx: -1,

  init() {
    this.list = $$('.panel');
    const open = Store.get('openPanels', this.DEFAULT_OPEN);
    this.list.forEach((p) => {
      // En-tête : icône, titre, bouton fermer
      const head = document.createElement('div');
      head.className = 'panel-head';
      head.innerHTML = `<span class="ph-icon">${icon(p.dataset.icon)}</span><span class="ph-title"></span><button class="ph-close" title="Fermer">✕</button>`;
      head.querySelector('.ph-title').textContent = p.dataset.title;
      head.querySelector('.ph-close').onclick = (e) => { e.stopPropagation(); this.close(p); };
      p.prepend(head);
      p.classList.toggle('closed', !open.includes(p.id));
      // Glisser à la souris (avec lancer pour fermer)
      head.addEventListener('pointerdown', (e) => {
        if (e.target.closest('.ph-close')) return;
        e.preventDefault();
        const r = p.getBoundingClientRect();
        const off = { x: e.clientX - r.left, y: e.clientY - r.top };
        this.grab(p);
        const move = (ev) => this.moveTo(p, ev.clientX - off.x, ev.clientY - off.y, true);
        const up = () => { this.release(p); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      });
    });
    this.layout();
    window.addEventListener('resize', () => this.layout());
  },

  byId(id) { return typeof id === 'string' ? document.getElementById(id) : id; },
  isOpen(p) { p = this.byId(p); return p && !p.classList.contains('closed'); },
  openIds() { return this.list.filter((p) => this.isOpen(p)).map((p) => p.id); },
  saveOpen() { Store.set('openPanels', this.openIds()); Dock.refresh(); },

  // Positions par défaut : deux colonnes empilées selon la hauteur réelle des panneaux
  defaultPos(p) {
    const W = innerWidth, H = innerHeight;
    if (W < 760) { // téléphone : une colonne sous l'écran principal
      const idx = this.list.indexOf(p);
      return { x: 16, y: H + idx * 280 };
    }
    const col = this.LEFT.includes(p.id) ? this.LEFT : this.RIGHT.includes(p.id) ? this.RIGHT : null;
    if (!col) return { x: W / 2 - (p.offsetWidth || 380) / 2, y: 110 };
    let y = 96;
    for (const id of col) {
      const q = document.getElementById(id);
      if (q === p) break;
      if (this.isOpen(q)) y += (q.offsetHeight || 180) + 14;
    }
    return { x: col === this.LEFT ? 20 : W - 320, y };
  },

  layout() {
    const saved = Store.get('panelpos', {});
    this.list.forEach((p) => {
      const s = saved[p.id];
      if (s && s.scale) p.style.setProperty('--s', s.scale);
      const pos = s ? { x: s.x * innerWidth, y: s.y * innerHeight } : this.defaultPos(p);
      this.moveTo(p, pos.x, pos.y);
    });
  },

  scaleOf(p) { return parseFloat(p.style.getPropertyValue('--s')) || 1; },

  moveTo(p, x, y, track) {
    const s = this.scaleOf(p);
    const w = (p.offsetWidth || 300) * s, h = (p.offsetHeight || 150) * s;
    if (innerWidth >= 760) {
      x = clamp(x, -w * 0.6, innerWidth - w * 0.4);
      y = clamp(y, 60, innerHeight - Math.min(h, 60));
    }
    p.style.left = x + 'px';
    p.style.top = y + 'px';
    if (track) {
      const now = performance.now();
      (p._hist = p._hist || []).push({ x, y, t: now });
      while (p._hist.length && now - p._hist[0].t > 220) p._hist.shift();
    }
  },

  grab(p) {
    p.classList.add('grabbed'); p.style.zIndex = ++this.z; p._hist = [];
    Sound.blip(880);
  },

  // Relâcher : si le panneau est lancé assez vite, il s'envole et se ferme.
  release(p) {
    p.classList.remove('grabbed');
    // Vitesse maximale récente (on ralentit souvent en lâchant : la moyenne ne suffit pas)
    const h = (p._hist || []).filter((q) => performance.now() - q.t < 220);
    let best = null;
    for (let i = 2; i < h.length; i++) {
      const dt = Math.max(16, h[i].t - h[i - 2].t);
      const vx = (h[i].x - h[i - 2].x) / dt, vy = (h[i].y - h[i - 2].y) / dt;
      if (!best || Math.hypot(vx, vy) > best.s) best = { vx, vy, s: Math.hypot(vx, vy) };
    }
    if (best && best.s > 1.5) { this.throwAway(p, best.vx, best.vy); return; }
    p._hist = [];
    this.savePos(p);
  },

  savePos(p) {
    const saved = Store.get('panelpos', {});
    saved[p.id] = { x: parseFloat(p.style.left) / innerWidth, y: parseFloat(p.style.top) / innerHeight, scale: this.scaleOf(p) };
    Store.set('panelpos', saved);
  },

  throwAway(p, vx, vy) {
    const k = 600 / Math.hypot(vx, vy);
    p.classList.add('thrown');
    p.style.left = (parseFloat(p.style.left) + vx * k) + 'px';
    p.style.top = (parseFloat(p.style.top) + vy * k) + 'px';
    Sound.swoosh();
    setTimeout(() => {
      p.classList.remove('thrown');
      p.classList.add('closed');
      const saved = Store.get('panelpos', {}); delete saved[p.id]; Store.set('panelpos', saved);
      this.saveOpen();
    }, 360);
  },

  setScale(p, s) { p.style.setProperty('--s', clamp(s, 0.6, 2.2).toFixed(3)); },

  open(id) {
    const p = this.byId(id); if (!p) return;
    if (!this.isOpen(p)) {
      p.classList.remove('closed');
      const saved = Store.get('panelpos', {});
      if (!saved[p.id]) { const pos = this.defaultPos(p); this.moveTo(p, pos.x, pos.y); }
      else this.moveTo(p, parseFloat(p.style.left) || 0, parseFloat(p.style.top) || 0);
      this.saveOpen();
    }
    p.style.zIndex = ++this.z;
    this.flicker(p);
    Sound.holo();
  },

  close(id) {
    const p = this.byId(id); if (!p || !this.isOpen(p)) return;
    p.classList.add('folding');
    Sound.blip(420);
    setTimeout(() => { p.classList.remove('folding'); p.classList.add('closed'); this.saveOpen(); }, 430);
  },

  toggle(id) { this.isOpen(id) ? this.close(id) : this.open(id); },

  flicker(p) { p.classList.remove('opening'); void p.offsetWidth; p.classList.add('opening'); setTimeout(() => p.classList.remove('opening'), 600); },

  flickerAll() {
    this.list.filter((p) => this.isOpen(p)).forEach((p, i) => setTimeout(() => this.flicker(p), i * 90));
  },

  foldAll() {
    const open = this.list.filter((p) => this.isOpen(p));
    open.forEach((p, i) => setTimeout(() => p.classList.add('folding'), i * 60));
    return new Promise((res) => setTimeout(() => { open.forEach((p) => p.classList.remove('folding')); res(); }, open.length * 60 + 460));
  },

  // Panneau suivant / précédent (geste de balayage)
  cycle(dir) {
    const open = this.list.filter((p) => this.isOpen(p) && getComputedStyle(p).display !== 'none');
    if (!open.length) return;
    this.focusIdx = (this.focusIdx + dir + open.length) % open.length;
    open.forEach((p) => p.classList.remove('focused'));
    const p = open[this.focusIdx];
    p.classList.add('focused'); p.style.zIndex = ++this.z;
    this.flicker(p);
    Sound.blip(dir > 0 ? 990 : 740);
    HUD.toast(p.dataset.title, 1200);
    clearTimeout(this._ft); this._ft = setTimeout(() => p.classList.remove('focused'), 2500);
  }
};

// ---------- Dock holographique ----------
const Dock = {
  ITEMS: [
    { panel: 'panel-weather', icon: 'weather', label: 'Météo' },
    { panel: 'panel-notes', icon: 'notes', label: 'Notes' },
    { panel: 'panel-tasks', icon: 'tasks', label: 'Tâches' },
    { panel: 'panel-timer', icon: 'timer', label: 'Minuteur' },
    { panel: 'panel-player', icon: 'music', label: 'Musique' },
    { panel: 'panel-search', icon: 'search', label: 'Recherche' },
    { panel: 'panel-tabs', icon: 'tabs', label: 'Onglets' },
    { panel: 'panel-holo', holo: true, icon: 'globe', label: 'Globe 3D' },
    { sep: true },
    { action: 'settings', icon: 'settings', label: 'Réglages' }
  ],
  init() {
    const dock = $('#dock');
    this.ITEMS.forEach((it) => {
      if (it.sep) { const s = document.createElement('div'); s.className = 'dock-sep'; dock.appendChild(s); return; }
      const b = document.createElement('button');
      b.className = 'dock-btn'; b.dataset.dwell = '1';
      b.innerHTML = icon(it.icon) + `<span class="lbl">${it.label}</span>`;
      if (it.holo) { b.dataset.panel = it.panel; b.onclick = () => (Panels.isOpen(it.panel) ? Panels.close(it.panel) : Holo.open().catch((e) => HUD.toast(errorSpeech(e)))); }
      else if (it.panel) { b.dataset.panel = it.panel; b.onclick = () => Panels.toggle(it.panel); }
      else b.onclick = () => Settings.open();
      dock.appendChild(b);
    });
    this.refresh();
  },
  refresh() { $$('.dock-btn[data-panel]').forEach((b) => b.classList.toggle('active', Panels.isOpen(b.dataset.panel))); }
};

// ---------- Vues : veille / HUD / AR ----------
const View = {
  current: 'setup',
  set(v) { this.current = v; document.body.dataset.view = v; HUD.setState(HUD.state); },

  async enterAR() {
    if (this.current === 'ar') return;
    const cam = await Cam.acquire('ar');
    const bg = $('#ar-bg');
    bg.srcObject = cam.srcObject; await bg.play().catch(() => {});
    if (this.current === 'sleep') await this.wakeUp();
    this.set('ar');
    Sound.holo();
    Panels.flickerAll();
  },

  exitAR() {
    if (this.current !== 'ar') return;
    Cam.release('ar');
    $('#ar-bg').srcObject = null;
    this.set('hud');
    Panels.flickerAll();
  },

  // « Jarvis, désactive » : les hologrammes se replient puis retour à la veille
  async sleep() {
    if (this.current === 'sleep') return;
    Sound.fold();
    Radial.close();
    await Panels.foldAll();
    if (this.current === 'ar') { Cam.release('ar'); $('#ar-bg').srcObject = null; }
    this.set('sleep');
  },

  async wakeUp() {
    await Boot.run();
    this.set('hud');
    Panels.layout();
    Panels.flickerAll();
  }
};

// ---------- Séquence de démarrage ----------
const Boot = {
  LINES_L: ['INITIALISATION DU NOYAU', 'MÉMOIRE PRINCIPALE 64 TO', 'CALIBRAGE DES CAPTEURS OPTIQUES', 'MODULE VOCAL FR-FR', 'RÉSEAU NEURONAL GROQ', 'MATRICE HOLOGRAPHIQUE', 'SUIVI MANUEL 21 POINTS', 'PROTOCOLES DE SÉCURITÉ'],
  LINES_R: ['ALIM. RÉACTEUR 3,2 GJ/s', 'TEMPÉRATURE NOYAU 36,4 °C', 'LATENCE 12 ms', 'SYNCHRO HORLOGE ATOMIQUE', 'DONNÉES MÉTÉO', 'CHIFFREMENT AES-256', 'INTERFACE AR', 'TOUS SYSTÈMES NOMINAUX'],
  running: false,
  run() {
    if (this.running) return this._p;
    this.running = true;
    const el = $('#boot-seq');
    el.classList.remove('hidden', 'fade');
    // Relance les animations CSS
    el.querySelectorAll('*').forEach((n) => { n.style.animation = 'none'; void n.offsetWidth; n.style.animation = ''; });
    const L = $('#boot-log-l'), R = $('#boot-log-r'); L.innerHTML = ''; R.innerHTML = '';
    Sound.boot();
    const D = 3600;
    const t0 = performance.now();
    let li = 0;
    this._p = new Promise((resolve) => {
      const tick = () => {
        const k = clamp((performance.now() - t0) / D, 0, 1);
        $('#boot-bar-fill').style.width = (k * 100) + '%';
        $('#boot-pct').textContent = Math.round(k * 100) + ' %';
        const want = Math.floor(k * this.LINES_L.length * 1.05);
        while (li < want && li < this.LINES_L.length) {
          const a = document.createElement('div'); a.innerHTML = `${this.LINES_L[li]} <span class="ok">… OK</span>`; L.appendChild(a);
          const b = document.createElement('div'); b.innerHTML = `<span class="ok">OK …</span> ${this.LINES_R[li]}`; R.appendChild(b);
          li++;
        }
        if (k < 1) requestAnimationFrame(tick);
        else {
          HUD.flash();
          el.classList.add('fade');
          setTimeout(() => { el.classList.add('hidden'); el.classList.remove('fade'); this.running = false; resolve(); }, 700);
        }
      };
      requestAnimationFrame(tick);
    });
    return this._p;
  }
};
