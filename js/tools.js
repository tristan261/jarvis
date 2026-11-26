// Outils de Jarvis : notes, minuteurs, rappels, sites web, sons.

// ---------- Sons ----------
const Sound = {
  ctx: null,
  beep(times = 3) {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime;
    for (let i = 0; i < times; i++) {
      const o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = 'sine'; o.frequency.value = i % 2 ? 1320 : 880;
      g.gain.setValueAtTime(0, t0 + i * 0.25);
      g.gain.linearRampToValueAtTime(0.25, t0 + i * 0.25 + 0.02);
      g.gain.linearRampToValueAtTime(0, t0 + i * 0.25 + 0.2);
      o.connect(g).connect(this.ctx.destination);
      o.start(t0 + i * 0.25); o.stop(t0 + i * 0.25 + 0.22);
    }
  },
  chirp() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.frequency.setValueAtTime(600, t); o.frequency.exponentialRampToValueAtTime(1500, t + 0.15);
    g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    o.connect(g).connect(this.ctx.destination); o.start(t); o.stop(t + 0.26);
  }
};

// ---------- Notes ----------
const Notes = {
  list: Store.get('notes', []),
  save() { Store.set('notes', this.list); this.render(); },
  add(text) { if (text && text.trim()) { this.list.push({ text: text.trim(), at: Date.now() }); this.save(); } },
  remove(i) { this.list.splice(i, 1); this.save(); },
  clear() { this.list = []; this.save(); },
  render() {
    const ol = $('#notes-list'); ol.innerHTML = '';
    if (!this.list.length) { const li = document.createElement('li'); li.className = 'muted'; li.textContent = 'Aucune note.'; li.style.listStyle = 'none'; ol.appendChild(li); return; }
    this.list.forEach((n, i) => {
      const li = document.createElement('li');
      li.textContent = n.text;
      const x = document.createElement('button'); x.className = 'del'; x.textContent = '✕'; x.title = 'Supprimer';
      x.onclick = () => this.remove(i);
      li.appendChild(x); ol.appendChild(li);
    });
  },
  contextText() { return this.list.length ? this.list.map((n, i) => `${i + 1}. ${n.text}`).join(' | ') : 'aucune'; }
};

// ---------- Minuteurs ----------
const Timers = {
  list: Store.get('timers', []),
  save() { Store.set('timers', this.list); this.render(); },
  add(sec, label) {
    sec = Math.max(1, Math.round(sec));
    this.list.push({ id: Date.now() + Math.random(), end: Date.now() + sec * 1000, dur: sec, label: label || fmtDuration(sec) });
    this.save();
  },
  cancelAll() { this.list = []; this.save(); },
  tick() {
    const now = Date.now();
    const due = this.list.filter((t) => t.end <= now);
    if (due.length) {
      this.list = this.list.filter((t) => t.end > now);
      this.save();
      due.forEach((t) => { Sound.beep(6); Jarvis.announce(`Monsieur, votre minuteur « ${t.label} » est terminé.`); });
    }
    this.renderTimes();
  },
  render() {
    const box = $('#timers-list'); box.innerHTML = '';
    if (!this.list.length) { box.innerHTML = '<div class="muted">Aucun minuteur actif.</div>'; return; }
    this.list.forEach((t) => {
      const row = document.createElement('div'); row.className = 'timer';
      row.innerHTML = '<div><div class="t"></div><div class="l"></div></div>';
      row.querySelector('.l').textContent = t.label;
      const x = document.createElement('button'); x.className = 'del'; x.textContent = '✕';
      x.onclick = () => { this.list = this.list.filter((o) => o.id !== t.id); this.save(); };
      row.appendChild(x);
      const bar = document.createElement('div'); bar.className = 'bar'; bar.innerHTML = '<div></div>';
      row.dataset.id = t.id; bar.dataset.id = t.id;
      box.appendChild(row); box.appendChild(bar);
    });
    this.renderTimes();
  },
  renderTimes() {
    const now = Date.now();
    this.list.forEach((t) => {
      const left = (t.end - now) / 1000;
      const row = document.querySelector(`.timer[data-id="${t.id}"] .t`);
      const bar = document.querySelector(`.bar[data-id="${t.id}"] > div`);
      if (row) row.textContent = fmtClock(left);
      if (bar) bar.style.width = clamp(100 * left / t.dur, 0, 100) + '%';
    });
  },
  contextText() {
    const now = Date.now();
    return this.list.length ? this.list.map((t) => `« ${t.label} » (reste ${fmtDuration((t.end - now) / 1000)})`).join(', ') : 'aucun';
  }
};

// ---------- Rappels ----------
const Reminders = {
  list: Store.get('reminders', []),
  save() { Store.set('reminders', this.list); this.render(); },
  add(at, text) { this.list.push({ id: Date.now() + Math.random(), at, text }); this.list.sort((a, b) => a.at - b.at); this.save(); },
  remove(id) { this.list = this.list.filter((r) => r.id !== id); this.save(); },
  tick() {
    const now = Date.now();
    const due = this.list.filter((r) => r.at <= now);
    if (due.length) {
      this.list = this.list.filter((r) => r.at > now);
      this.save();
      due.forEach((r) => { Sound.beep(3); Jarvis.announce(`Monsieur, je vous rappelle : ${r.text}.`); });
    }
  },
  upcomingToday() {
    const end = new Date(); end.setHours(23, 59, 59, 999);
    return this.list.filter((r) => r.at <= end.getTime());
  },
  render() {
    const ul = $('#reminders-list'); ul.innerHTML = '';
    if (!this.list.length) { ul.innerHTML = '<li class="muted">Aucun rappel.</li>'; return; }
    this.list.forEach((r) => {
      const li = document.createElement('li');
      const s = document.createElement('span'); s.textContent = `${fmtTime(r.at)} — ${r.text}`;
      const x = document.createElement('button'); x.className = 'del'; x.textContent = '✕'; x.onclick = () => this.remove(r.id);
      li.appendChild(s); li.appendChild(x); ul.appendChild(li);
    });
  },
  contextText() { return this.list.length ? this.list.map((r) => `${fmtTime(r.at)} : ${r.text}`).join(' | ') : 'aucun'; }
};

// ---------- Sites web ----------
const Sites = {
  MAP: {
    youtube: 'https://www.youtube.com', google: 'https://www.google.com', gmail: 'https://mail.google.com',
    netflix: 'https://www.netflix.com', wikipedia: 'https://fr.wikipedia.org', wikipédia: 'https://fr.wikipedia.org',
    facebook: 'https://www.facebook.com', instagram: 'https://www.instagram.com', twitter: 'https://x.com',
    amazon: 'https://www.amazon.fr', spotify: 'https://open.spotify.com', github: 'https://github.com',
    maps: 'https://maps.google.com', twitch: 'https://www.twitch.tv', linkedin: 'https://www.linkedin.com',
    deezer: 'https://www.deezer.com', 'le monde': 'https://www.lemonde.fr', claude: 'https://claude.ai'
  },
  // Retourne true si l'onglet a pu s'ouvrir.
  open(url) {
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    const w = window.open(url, '_blank');
    if (!w) {
      const a = document.createElement('a'); a.href = url; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Ouvrir ' + url.replace(/^https?:\/\//, '');
      const span = document.createElement('span'); span.textContent = 'Fenêtre bloquée par Chrome — '; span.appendChild(a);
      HUD.log('sys', '', span);
      HUD.toast('Chrome a bloqué l’onglet : autorisez les pop-ups pour ce site (icône à droite de la barre d’adresse).', 8000);
      return false;
    }
    return true;
  },
  search(q) { return this.open('https://www.google.com/search?q=' + encodeURIComponent(q)); }
};

// ---------- Exécution des actions renvoyées par le cerveau ----------
async function runActions(actions) {
  const followUps = []; // phrases à dire après la réponse
  for (const a of actions || []) {
    try {
      switch (a.type) {
        case 'ouvrir_site':
          if (a.url && !Sites.open(a.url)) followUps.push('Chrome a bloqué l’ouverture de l’onglet, Monsieur. Autorisez les fenêtres pop-up pour ce site, ou cliquez sur le lien affiché.');
          break;
        case 'recherche':
          if (a.texte) { $('#search-input').value = a.texte; if (!Sites.search(a.texte)) followUps.push('L’onglet a été bloqué, Monsieur. Autorisez les pop-ups pour ce site.'); }
          break;
        case 'minuteur':
          if (a.secondes > 0) Timers.add(a.secondes, a.texte);
          break;
        case 'annuler_minuteurs':
          Timers.cancelAll();
          break;
        case 'rappel':
          if (a.secondes > 0 && a.texte) Reminders.add(Date.now() + a.secondes * 1000, a.texte);
          break;
        case 'supprimer_rappels':
          Reminders.list = []; Reminders.save();
          break;
        case 'note':
          Notes.add(a.texte);
          break;
        case 'supprimer_note': {
          const t = (a.texte || '').toLowerCase();
          if (/tout|all/.test(t)) Notes.clear();
          else { const n = parseInt(t, 10); if (n >= 1 && n <= Notes.list.length) Notes.remove(n - 1); }
          break;
        }
        case 'meteo': {
          if (a.texte) {
            const w = await Weather.fetchCity(a.texte);
            followUps.push(Weather.sentence(w));
          } else {
            const w = await Weather.refresh();
            if (w) followUps.push(Weather.sentence(w));
          }
          break;
        }
        case 'memoriser':
          if (a.texte) Memory.addFact(a.texte);
          break;
        case 'oublier':
          Memory.clear();
          break;
        case 'veille':
          Jarvis.sleepAfterSpeech = true;
          break;
      }
    } catch (e) {
      followUps.push('Petit contretemps, Monsieur : ' + e.message);
    }
  }
  return followUps;
}
