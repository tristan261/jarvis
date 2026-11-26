// Interface HUD : horloge, état du réacteur, journal du dialogue, panneaux déplaçables.
const HUD = {
  level: 0,          // niveau affiché (lissé)
  micLevel: 0,       // niveau du micro (0..1)
  speakBump: 0,      // impulsions pendant la parole
  state: 'offline',

  init() {
    this.reactor = $('#reactor');
    this.statusEl = $('#status');
    this.transcript = $('#transcript');
    this.interimEl = $('#interim');
    this.startClock();
    this.animate();
    Panels.init();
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
    const labels = {
      offline: 'HORS LIGNE', standby: 'EN VEILLE', listening: 'À L’ÉCOUTE',
      thinking: 'ANALYSE EN COURS', speaking: 'TRANSMISSION'
    };
    this.reactor.className = 'state-' + s;
    this.statusEl.textContent = labels[s] || s;
    $('#hint').style.visibility = (s === 'standby') ? 'visible' : 'hidden';
  },

  // Boucle d'animation : fait pulser le réacteur selon le micro ou la voix de Jarvis.
  animate() {
    const loop = (t) => {
      let target = 0.05;
      if (this.state === 'speaking') {
        target = 0.45 + 0.25 * Math.sin(t / 90) + 0.15 * Math.sin(t / 37) + this.speakBump;
        this.speakBump *= 0.9;
      } else if (this.state === 'listening') {
        target = 0.25 + 0.15 * Math.sin(t / 300) + this.micLevel * 2.5;
      } else if (this.state === 'thinking') {
        target = 0.3 + 0.2 * Math.sin(t / 120);
      } else if (this.state === 'standby') {
        target = 0.08 + 0.06 * Math.sin(t / 900) + this.micLevel * 0.6;
      }
      target = clamp(target, 0, 1.2);
      this.level += (target - this.level) * 0.2;
      this.reactor.style.setProperty('--lvl', this.level.toFixed(3));
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  },

  log(who, text, html) {
    const div = document.createElement('div');
    div.className = 'line ' + who;
    const b = document.createElement('b');
    b.textContent = who === 'user' ? 'VOUS' : who === 'jarvis' ? 'JARVIS' : 'SYSTÈME';
    div.appendChild(b);
    if (html) div.appendChild(html); else div.appendChild(document.createTextNode(text));
    this.transcript.appendChild(div);
    while (this.transcript.children.length > 8) this.transcript.firstChild.remove();
  },

  interim(text) { this.interimEl.textContent = text ? '« ' + text + ' »' : ''; },

  toast(msg, ms = 3500) {
    const t = $('#toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(this._tt);
    this._tt = setTimeout(() => t.classList.remove('show'), ms);
  },

  indicator(name, status) { // status: true | false | 'err'
    const el = $('#ind-' + name);
    el.classList.toggle('on', status === true);
    el.classList.toggle('err', status === 'err');
  }
};

// Panneaux déplaçables à la souris (et à la main via hands.js).
const Panels = {
  z: 10,
  init() {
    this.list = $$('.panel');
    this.layout();
    window.addEventListener('resize', () => this.layout());
    // Glisser à la souris par l'en-tête
    this.list.forEach((p) => {
      const head = p.querySelector('.panel-head');
      head.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const r = p.getBoundingClientRect();
        const off = { x: e.clientX - r.left, y: e.clientY - r.top };
        this.grab(p);
        const move = (ev) => this.moveTo(p, ev.clientX - off.x, ev.clientY - off.y);
        const up = () => { this.release(p); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      });
    });
  },
  defaults() {
    const W = window.innerWidth, H = window.innerHeight;
    return {
      'panel-weather': { x: 24, y: 110 },
      'panel-notes': { x: 24, y: Math.max(330, H - 330) },
      'panel-search': { x: W - 324, y: 110 },
      'panel-timer': { x: W - 324, y: Math.max(330, H - 540) }
    };
  },
  layout() {
    const saved = Store.get('panelpos', {});
    const def = this.defaults();
    this.list.forEach((p) => {
      const pos = saved[p.id] ? { x: saved[p.id].x * window.innerWidth, y: saved[p.id].y * window.innerHeight } : def[p.id];
      this.moveTo(p, pos.x, pos.y);
    });
  },
  moveTo(p, x, y) {
    const w = p.offsetWidth || 300, h = p.offsetHeight || 150;
    x = clamp(x, 0, window.innerWidth - w);
    y = clamp(y, 84, window.innerHeight - Math.min(h, 80));
    p.style.left = x + 'px';
    p.style.top = y + 'px';
  },
  grab(p) { p.classList.add('grabbed'); p.style.zIndex = ++this.z; },
  release(p) {
    p.classList.remove('grabbed');
    const saved = Store.get('panelpos', {});
    saved[p.id] = { x: parseFloat(p.style.left) / window.innerWidth, y: parseFloat(p.style.top) / window.innerHeight };
    Store.set('panelpos', saved);
  }
};
