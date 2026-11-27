// Outils de Jarvis : sons, notes, minuteurs, rappels, tâches, sites web, exécution des actions.

// ---------- Sons (synthétisés, originaux) ----------
const Sound = {
  ctx: null,
  tone(freq, start, dur, { type = 'sine', vol = 0.15, to = null } = {}) {
    const c = this.ctx; if (!c) return;
    const t = c.currentTime + start;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.03, dur / 3));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(c.destination);
    o.start(t); o.stop(t + dur + 0.05);
  },
  noise(start, dur, { from = 400, to = 4000, vol = 0.12 } = {}) {
    const c = this.ctx; if (!c) return;
    const t = c.currentTime + start;
    const buf = c.createBuffer(1, c.sampleRate * dur, c.sampleRate);
    const d = buf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const src = c.createBufferSource(); src.buffer = buf;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.2;
    f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.6); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(c.destination); src.start(t);
  },
  // Démarrage : montée grave + arpège + accord final scintillant
  boot() {
    const c = this.ctx; if (!c) return;
    const t = c.currentTime;
    const o = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain();
    o.type = 'sawtooth'; o.frequency.setValueAtTime(55, t); o.frequency.exponentialRampToValueAtTime(110, t + 3);
    f.type = 'lowpass'; f.frequency.setValueAtTime(120, t); f.frequency.exponentialRampToValueAtTime(2400, t + 3);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 1.5); g.gain.exponentialRampToValueAtTime(0.0001, t + 3.6);
    o.connect(f).connect(g).connect(c.destination); o.start(t); o.stop(t + 3.7);
    this.noise(0.2, 2.8, { from: 200, to: 6000, vol: 0.05 });
    [523, 659, 784, 988, 1175, 1319].forEach((fr, i) => this.tone(fr, 0.5 + i * 0.42, 0.35, { vol: 0.07, type: 'triangle' }));
    [261.6, 392, 523.3, 784].forEach((fr) => this.tone(fr, 3.35, 1.6, { vol: 0.07 }));
    this.tone(2093, 3.4, 1.2, { vol: 0.03, to: 4186 });
  },
  fold() { this.tone(900, 0, 0.5, { to: 140, vol: 0.12, type: 'triangle' }); this.noise(0, 0.45, { from: 5000, to: 300, vol: 0.05 }); },
  holo() { this.tone(1200, 0, 0.12, { to: 2400, vol: 0.06 }); this.tone(1800, 0.06, 0.1, { vol: 0.04 }); },
  blip(f = 880) { this.tone(f, 0, 0.09, { vol: 0.06, type: 'triangle' }); },
  swoosh() { this.noise(0, 0.35, { from: 800, to: 5000, vol: 0.08 }); },
  // Accusé de réception instantané quand Monsieur a fini de parler
  ack() { this.tone(1046, 0, 0.07, { vol: 0.05 }); this.tone(1568, 0.05, 0.09, { vol: 0.045 }); },
  chirp() { this.tone(600, 0, 0.25, { to: 1500, vol: 0.12 }); },
  beep(times = 3) { for (let i = 0; i < times; i++) this.tone(i % 2 ? 1320 : 880, i * 0.25, 0.2, { vol: 0.22 }); }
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

// ---------- Minuteurs (kind : normal | pomodoro | pause) ----------
const Timers = {
  list: Store.get('timers', []),
  save() { Store.set('timers', this.list); this.render(); },
  add(sec, label, kind) {
    sec = Math.max(1, Math.round(sec));
    if (sec >= 60 && typeof Notify !== 'undefined') Notify.ensure();
    this.list.push({ id: Date.now() + Math.random(), end: Date.now() + sec * 1000, dur: sec, label: label || fmtDuration(sec), kind: kind || 'normal' });
    this.save();
  },
  removeKind(kind) { this.list = this.list.filter((t) => t.kind !== kind); this.save(); },
  cancelAll() { this.list = []; this.save(); },
  tick() {
    const now = Date.now();
    const due = this.list.filter((t) => t.end <= now);
    if (due.length) {
      this.list = this.list.filter((t) => t.end > now);
      this.save();
      due.forEach((t) => {
        Sound.beep(6);
        if (t.kind === 'pomodoro') {
          Jarvis.announce('Pomodoro terminé, Monsieur. Cinq minutes de pause : vous les avez presque méritées.');
          this.add(5 * 60, 'Pause', 'pause');
        } else if (t.kind === 'pause') {
          if (Protocols.active === 'concentration') { this.add(25 * 60, 'Pomodoro', 'pomodoro'); Jarvis.announce('La pause est terminée, Monsieur. Nouveau pomodoro de vingt-cinq minutes lancé.'); }
          else Jarvis.announce('La pause est terminée, Monsieur.');
        } else Jarvis.announce(`Monsieur, votre minuteur « ${t.label} » est terminé.`);
      });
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
  add(at, text) { Notify.ensure(); this.list.push({ id: Date.now() + Math.random(), at, text, created: Date.now() }); this.list.sort((a, b) => a.at - b.at); this.save(); },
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

// ---------- Liste de tâches (à faire) ----------
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const STOP = new Set('le la les un une des de du d l a au aux et ou mon ma mes ton ta tes son sa ses pour avec sur dans en que qui j je tache taches liste'.split(' '));
function similarity(a, b) {
  const wa = norm(a).split(' ').filter((w) => w && !STOP.has(w));
  const wb = new Set(norm(b).split(' ').filter((w) => w && !STOP.has(w)));
  if (!wa.length || !wb.size) return 0;
  let hit = 0; wa.forEach((w) => { if (wb.has(w) || [...wb].some((x) => x.length > 3 && (x.startsWith(w) || w.startsWith(x)))) hit++; });
  return hit / Math.max(wa.length, wb.size);
}

const Todo = {
  list: Store.get('todo', []),
  save() { Store.set('todo', this.list); this.render(); },
  add(text) { text = (text || '').trim().replace(/[.!?]+$/, ''); if (text) { this.list.push({ id: Date.now() + Math.random(), text, done: false }); this.save(); } return text; },
  pending() { return this.list.filter((t) => !t.done); },
  find(text) {
    let best = null, score = 0;
    this.pending().forEach((t) => { const s = similarity(text, t.text); if (s > score) { score = s; best = t; } });
    return score >= 0.34 ? best : null;
  },
  complete(text) {
    const p = this.pending();
    const t = text ? this.find(text) : (p.length === 1 ? p[0] : null);
    if (t) { t.done = true; this.save(); }
    return t;
  },
  clearDone() { this.list = this.pending(); this.save(); },
  clear() { this.list = []; this.save(); },
  render() {
    const ul = $('#todo-list'); ul.innerHTML = '';
    if (!this.list.length) { ul.innerHTML = '<li class="muted">Rien à faire. Profitez-en.</li>'; return; }
    this.list.forEach((t) => {
      const li = document.createElement('li'); if (t.done) li.className = 'done';
      const lab = document.createElement('label');
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = t.done;
      cb.onchange = () => { t.done = cb.checked; this.save(); };
      const s = document.createElement('span'); s.textContent = t.text;
      lab.appendChild(cb); lab.appendChild(s);
      const x = document.createElement('button'); x.className = 'del'; x.textContent = '✕';
      x.onclick = () => { this.list = this.list.filter((o) => o !== t); this.save(); };
      li.appendChild(lab); li.appendChild(x); ul.appendChild(li);
    });
  },
  spoken() {
    const p = this.pending();
    if (!p.length) return 'Votre liste est vide, Monsieur. Une rareté qu’il convient de savourer.';
    return `Vous avez ${p.length} tâche${p.length > 1 ? 's' : ''} : ` + p.map((t) => t.text).join(', ') + '.';
  },
  contextText() { const p = this.pending(); return p.length ? p.map((t) => t.text).join(' | ') : 'aucune'; }
};

// ---------- Tâches en cours (avec durée et barre de progression) ----------
const Jobs = {
  list: Store.get('jobs', []),
  save() { Store.set('jobs', this.list); this.render(); },
  start(label, sec) {
    label = (label || 'Tâche').trim().replace(/[.!?,:]+$/, '');
    sec = Math.max(10, Math.round(sec || 1800));
    this.list.push({ id: Date.now() + Math.random(), label, start: Date.now(), end: Date.now() + sec * 1000 });
    this.save();
    Panels.open('panel-tasks');
    return { label, sec };
  },
  finish(job, early) {
    this.list = this.list.filter((j) => j !== job); this.save();
    if (!early) { Sound.beep(4); Jarvis.announce(`Monsieur, la tâche « ${job.label} » est arrivée à son terme. Bravo, ou du moins je l’espère.`); }
  },
  findByText(text) {
    let best = null, score = 0;
    this.list.forEach((j) => { const s = similarity(text, j.label); if (s > score) { score = s; best = j; } });
    return score >= 0.34 ? best : null;
  },
  tick() {
    const now = Date.now();
    this.list.filter((j) => j.end <= now).forEach((j) => this.finish(j));
    this.list.forEach((j) => {
      const card = document.querySelector(`.job[data-id="${j.id}"]`); if (!card) return;
      const k = clamp((now - j.start) / (j.end - j.start), 0, 1);
      card.querySelector('.jp > div').style.width = (k * 100) + '%';
      card.querySelector('.jr').textContent = fmtClock((j.end - now) / 1000);
      card.querySelector('.jm').textContent = Math.round(k * 100) + ' % — fin prévue à ' + new Date(j.end).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    });
  },
  render() {
    const box = $('#jobs-list'); box.innerHTML = '';
    if (!this.list.length) { box.innerHTML = '<div class="muted">Aucune tâche en cours. « Jarvis, lance une tâche : réviser, 20 minutes »</div>'; return; }
    this.list.forEach((j) => {
      const c = document.createElement('div'); c.className = 'job'; c.dataset.id = j.id;
      c.innerHTML = '<div class="jt"><span class="jl"></span><span class="jr"></span></div><div class="jp"><div></div></div><div class="jm"></div>';
      c.querySelector('.jl').textContent = j.label;
      const x = document.createElement('button'); x.className = 'del'; x.textContent = '✕'; x.style.position = 'absolute'; x.style.right = '2px'; x.style.top = '-20px';
      x.onclick = () => this.finish(j, true);
      c.appendChild(x);
      box.appendChild(c);
    });
    this.tick();
  },
  contextText() { const now = Date.now(); return this.list.length ? this.list.map((j) => `« ${j.label} » (reste ${fmtDuration((j.end - now) / 1000)})`).join(', ') : 'aucune'; }
};

// ---------- Sites web ----------
const Sites = {
  MAP: {
    youtube: 'https://www.youtube.com', google: 'https://www.google.com', gmail: 'https://mail.google.com',
    netflix: 'https://www.netflix.com', wikipedia: 'https://fr.wikipedia.org', wikipédia: 'https://fr.wikipedia.org',
    facebook: 'https://www.facebook.com', instagram: 'https://www.instagram.com', twitter: 'https://x.com',
    amazon: 'https://www.amazon.fr', spotify: 'https://open.spotify.com', github: 'https://github.com',
    maps: 'https://maps.google.com', twitch: 'https://www.twitch.tv', linkedin: 'https://www.linkedin.com',
    deezer: 'https://www.deezer.com', 'le monde': 'https://www.lemonde.fr'
  },
  open(url) {
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    // Avec l'extension : ouverture garantie (jamais bloquée par l'anti pop-up de Chrome)
    if (typeof Ext !== 'undefined' && Ext.ready) {
      Ext.call('open', { url }).catch((e) => { Problems.explain('extension', e); window.open(url, '_blank'); });
      return true;
    }
    const w = window.open(url, '_blank');
    if (!w) {
      const a = document.createElement('a'); a.href = url; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Ouvrir ' + url.replace(/^https?:\/\//, '');
      HUD.log('sys', 'Fenêtre bloquée par Chrome — ', a);
      Problems.show('Ouverture bloquée', 'Chrome a bloqué l’onglet. Autorisez les pop-ups pour ce site (icône à droite de la barre d’adresse), ou installez l’extension Jarvis (⚙) : elle ouvre les sites sans blocage.');
      return false;
    }
    return true;
  },
  search(q) { return this.open('https://www.google.com/search?q=' + encodeURIComponent(q)); }
};

// ---------- Exécution des actions (venant du cerveau ou des commandes locales) ----------
function errorSpeech(e) { return Problems.describe(e).speech; }
function errorSpeechOld(e) {
  const m = (e && e.message) || String(e);
  if (m === 'RATE_LIMIT') return 'Je dois me reposer un instant, Monsieur.';
  if (m === 'NO_KEY') return 'Il me faut une clé gratuite Groq ou Gemini pour réfléchir, Monsieur. Ajoutez-la dans les réglages.';
  if (m === 'NO_MODEL') return 'Aucun de mes modèles n’est disponible pour le moment, Monsieur. Réessayez dans un instant.';
  if (m === 'BAD_KEY') return 'Votre clé API semble invalide, Monsieur.';
  if (/Permission|NotAllowed/i.test(m)) return 'Je n’ai pas accès à la caméra, Monsieur. Autorisez-la dans Chrome.';
  if (e instanceof TypeError) return 'Je n’arrive pas à joindre le service, Monsieur. Vérifiez la connexion.';
  return 'Petit contretemps, Monsieur : ' + m;
}

async function runActions(actions) {
  const followUps = [];
  for (const a of actions || []) {
    try {
      const tx = a.texte || '';
      switch (a.type) {
        case 'ouvrir_site':
          if (a.url && !Sites.open(a.url)) followUps.push('Chrome a bloqué l’ouverture de l’onglet, Monsieur. Autorisez les fenêtres pop-up pour ce site, ou cliquez sur le lien affiché.');
          break;
        case 'recherche':
          if (tx) { $('#search-input').value = tx; if (!Sites.search(tx)) followUps.push('L’onglet a été bloqué, Monsieur. Autorisez les pop-ups pour ce site.'); }
          break;
        case 'minuteur': if (a.secondes > 0) { Timers.add(a.secondes, tx); Panels.open('panel-timer'); } break;
        case 'annuler_minuteurs': Timers.cancelAll(); break;
        case 'rappel': if (a.secondes > 0 && tx) { Reminders.add(Date.now() + a.secondes * 1000, tx); Panels.open('panel-timer'); } break;
        case 'supprimer_rappels': Reminders.list = []; Reminders.save(); break;
        case 'note': Notes.add(tx); Panels.open('panel-notes'); break;
        case 'supprimer_note': {
          const t = tx.toLowerCase();
          if (/tout|all/.test(t)) Notes.clear();
          else { const n = parseInt(t, 10); if (n >= 1 && n <= Notes.list.length) Notes.remove(n - 1); }
          break;
        }
        case 'meteo': {
          const w = tx ? await Weather.fetchCity(tx) : await Weather.refresh();
          if (w) followUps.push(Weather.sentence(w));
          Panels.open('panel-weather');
          break;
        }
        case 'memoriser': if (tx) Memory.addFact(tx); break;
        case 'oublier': Memory.clear(); break;
        case 'veille': Jarvis.sleepAfterSpeech = true; break;
        // ----- nouvelles fonctions -----
        case 'vision': followUps.push(await Vision.describe(tx || 'Que voyez-vous ?')); break;
        case 'holo': await Holo.open(a.texte || 'globe'); break;
        case 'holo_ville': { const c = Holo.CITIES.find((x) => x.name === a.texte); if (Holo.kind !== 'globe' || !Panels.isOpen('panel-holo')) await Holo.open('globe'); if (c) Holo.focusCity(c); break; }
        case 'holo_fermer': Panels.close('panel-holo'); break;
        case 'calibrer': if (!Calib.start()) followUps.push('Activez d’abord le contrôle à la main dans les réglages, Monsieur.'); break;
        case 'ecran': followUps.push(await Vision.screen(tx || 'Que voyez-vous sur mon écran ?')); break;
        case 'wikipedia': {
          const d = await Wiki.lookup(tx);
          Wiki.show(d); followUps.push(Wiki.spoken(d));
          break;
        }
        case 'radio': {
          const st = await Radio.play(tx);
          followUps.push(`Voici ${st.name}, Monsieur.`);
          break;
        }
        case 'musique': {
          const r = Radio.command(tx);
          if (r) followUps.push(r);
          break;
        }
        case 'protocole': {
          const own = !/^(fin|stop|arr|desact|désact|annul)/i.test(tx) && CustomProtocols.find(tx);
          followUps.push(own ? await CustomProtocols.run(own) : /^(fin|stop|arr|desact|désact|annul)/i.test(tx) ? Protocols.deactivate() : Protocols.activateByText(tx));
          break;
        }
        case 'protocole_creer': followUps.push(CustomProtocols.create(tx)); break;
        case 'protocole_suppr': followUps.push(CustomProtocols.remove(tx)); break;
        case 'protocoles_liste': followUps.push(CustomProtocols.spokenList()); break;
        case 'calcul': followUps.push(Calc.answer(tx) || 'Je n’ai pas su calculer cela, Monsieur.'); break;
        case 'conversion': followUps.push(await Convert.answer(tx) || 'Je ne connais pas cette conversion, Monsieur.'); break;
        case 'traduction': { const [txt, lang] = tx.split('|'); followUps.push(await Translate.run(txt, lang)); break; }
        case 'dictee': followUps.push(Dictation.start()); break;
        case 'mail': followUps.push(await Mail.compose(tx)); break;
        case 'export': Backup.export(false); break;
        case 'briefing': followUps.push(await Briefing.full()); break;
        case 'theme': followUps.push(Themes.applyByText(tx)); break;
        case 'tache_ajout': if (tx) { Todo.add(tx); Panels.open('panel-tasks'); } break;
        case 'tache_fait': {
          const job = Jobs.findByText(tx);
          if (job) { Jobs.finish(job, true); break; }
          const t = Todo.complete(tx);
          if (!t) followUps.push('Je ne trouve pas cette tâche dans votre liste, Monsieur.');
          break;
        }
        case 'lire_taches': followUps.push(Todo.spoken()); Panels.open('panel-tasks'); break;
        case 'tache_en_cours': {
          const j = Jobs.start(tx, a.secondes);
          followUps.push(`C'est parti Monsieur, durée estimée : ${fmtDuration(j.sec)}.`);
          break;
        }
        case 'ouvrir_panneau': if (tx) Panels.open(tx); break;
        case 'fermer_panneau': if (tx) Panels.close(tx); break;
        case 'mode_ar': await View.enterAR(); break;
        case 'quitter_ar': View.exitAR(); break;
        case 'desactiver': Jarvis.sleepAfterSpeech = true; break;
        case 'aide': Help.show(); break;
        case 'ecouter': Jarvis.goActive(); break;
        case 'onglets_liste': case 'onglet_aller': case 'onglet_fermer': case 'onglets_ranger': case 'onglets_doublons':
        case 'onglets_chercher': case 'fenetre_ouvrir': case 'video': case 'capture_onglet': {
          const said = await runExtAction(a);
          if (said) followUps.push(said);
          break;
        }
        case 'bug': {
          const copied = await Diag.copy();
          followUps.push(copied ? 'Le rapport de bug est copié dans le presse-papiers, Monsieur. Collez-le simplement dans votre message.' : 'Voici le rapport de bug, Monsieur. Cliquez sur « Copier » puis collez-le dans votre message.');
          break;
        }
      }
    } catch (e) {
      followUps.push(Problems.explain(a.type, e));
    }
  }
  return followUps;
}
