// Chef d'orchestre : réveil (clap / « Jarvis »), conversation, briefing, réglages.
const WAKE_RE = /\b(jarvis+e?|jarvi|jervis|djarvis|jarvice|jarviss|j\.a\.r\.v\.i\.s)\b/i;

const Jarvis = {
  mode: 'offline',      // offline | standby | active
  activeUntil: 0,
  busy: false,
  queue: [],            // annonces en attente (minuteurs, rappels)
  sleepAfterSpeech: false,
  ACTIVE_MS: 20000,     // fenêtre de conversation sans redire « Jarvis »

  async activate() {
    Voice.init();
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    await ctx.resume();
    Sound.ctx = ctx;

    // 1. Double clap
    try {
      await Clap.start(ctx);
      Clap.onDouble = () => this.onClap();
      HUD.indicator('clap', true);
    } catch (e) {
      HUD.indicator('clap', 'err');
      HUD.toast('Micro refusé : autorisez le micro (icône à gauche de l’adresse) puis rechargez la page.', 9000);
    }

    // 2. Reconnaissance vocale
    if (Ears.init()) {
      Ears.onFinal = (t) => this.onHeard(t);
      Ears.onInterim = (t) => {
        HUD.interim(t);
        if (this.mode === 'standby' && WAKE_RE.test(t)) HUD.setState('listening');
      };
      Ears.start();
    } else {
      HUD.indicator('mic', 'err');
      HUD.toast('Reconnaissance vocale indisponible : utilisez Google Chrome sur PC.', 9000);
    }

    // 3. Contrôle à la main
    if (Store.get('handControl', true)) {
      HandControl.start().catch((e) => { HUD.indicator('cam', 'err'); HUD.toast('Webcam : ' + e.message, 6000); });
    }

    // 4. Données
    Notes.render(); Timers.render(); Reminders.render();
    Weather.refresh();
    setInterval(() => Weather.refresh(), 15 * 60 * 1000);
    setInterval(() => { Timers.tick(); Reminders.tick(); this.checkWindow(); }, 500);
    if (Store.get('groqkey', '')) HUD.indicator('ai', true);

    this.mode = 'standby';
    HUD.setState('standby');
    Sound.chirp();
    HUD.log('sys', 'Systèmes en ligne. Frappez deux fois dans vos mains ou dites « Jarvis ».');
  },

  // ---------- Réveil ----------
  onClap() {
    if (Voice.speaking || this.busy) return;
    HUD.toast('👏👏 Double clap détecté', 1500);
    this.wake();
  },

  async wake() {
    this.goActive();
    const last = Store.get('lastBriefing', 0);
    if (Date.now() - last > 60 * 60 * 1000) {
      Store.set('lastBriefing', Date.now());
      await this.briefing();
    } else {
      await this.say(this.pick(['Oui, Monsieur ?', 'À votre service, Monsieur.', 'Je vous écoute, Monsieur.', 'Monsieur ?']));
    }
  },

  goActive() {
    this.mode = 'active';
    this.activeUntil = Date.now() + this.ACTIVE_MS;
    if (!Voice.speaking && !this.busy) HUD.setState('listening');
  },

  checkWindow() {
    if (this.mode === 'active' && !this.busy && !Voice.speaking && Date.now() > this.activeUntil) {
      this.mode = 'standby'; HUD.setState('standby');
    }
    if (!this.busy && !Voice.speaking && this.queue.length) {
      const msg = this.queue.shift();
      this.say(msg);
    }
  },

  // ---------- Briefing ----------
  async briefing() {
    const h = new Date().getHours();
    const greet = h < 5 ? 'Il est bien tard, Monsieur. Les gens raisonnables dorment, mais je suis ravi de vous voir.'
      : h < 12 ? 'Bonjour, Monsieur.'
      : h < 18 ? 'Bon après-midi, Monsieur.'
      : h < 22 ? 'Bonsoir, Monsieur.'
      : 'Bonsoir, Monsieur. Une soirée studieuse, à ce que je vois.';
    const time = 'Il est ' + new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }).replace(':', ' heures ') + '.';
    const w = Weather.data || await Weather.refresh();
    const parts = [greet, time];
    if (w) parts.push(Weather.sentence(w));
    const today = Reminders.upcomingToday();
    if (today.length) {
      parts.push(today.length === 1 ? 'Vous avez un rappel aujourd’hui :' : `Vous avez ${today.length} rappels aujourd’hui :`);
      parts.push(today.slice(0, 4).map((r) => `à ${fmtTime(r.at).replace(':', ' heures ')}, ${r.text}`).join(' ; ') + '.');
    } else parts.push('Aucun rappel au programme.');
    if (Timers.list.length) parts.push(`${Timers.list.length} minuteur${Timers.list.length > 1 ? 's sont' : ' est'} en cours.`);
    parts.push(this.pick(['Que puis-je pour vous ?', 'En quoi puis-je vous être utile ?', 'Je suis à votre disposition.', 'Quelles sont vos instructions ?']));
    await this.say(parts.join(' '));
  },

  // ---------- Écoute ----------
  onHeard(text) {
    HUD.interim('');
    if (this.busy || Voice.speaking) return;
    const m = text.match(WAKE_RE);
    const active = this.mode === 'active' && Date.now() < this.activeUntil;
    if (m) {
      const rest = (text.slice(0, m.index) + ' ' + text.slice(m.index + m[0].length)).replace(/^[\s,.!?]+|[\s,]+$/g, '').replace(/^(hey|hé|eh|ok|dis)\s*[,!]?\s*$/i, '').trim();
      if (rest.length > 2) { this.goActive(); this.handle(rest); }
      else this.wake();
    } else if (active) {
      this.handle(text);
    } else if (this.mode === 'standby') {
      HUD.setState('standby');
    }
  },

  // ---------- Traitement d'une commande ----------
  async handle(text) {
    if (this.busy) return;
    this.busy = true;
    HUD.log('user', text);
    HUD.setState('thinking');
    let result = null;
    try {
      result = await Brain.ask(text);
    } catch (e) {
      result = LocalBrain.handle(text);
      if (!result) {
        if (e.message === 'NO_KEY') result = { reponse: 'Il me faut une clé API Groq pour réfléchir, Monsieur. Ajoutez-la dans les réglages.', actions: [] };
        else if (e.message === 'RATE_LIMIT') result = { reponse: 'Je dois me reposer un instant, Monsieur.', actions: [] };
        else if (e instanceof TypeError) { HUD.indicator('ai', 'err'); result = { reponse: 'Je n\u2019arrive pas à joindre mes serveurs, Monsieur. Vérifiez la connexion Internet.', actions: [] }; }
        else if (e.message === 'BAD_KEY') { HUD.indicator('ai', 'err'); result = { reponse: 'Votre clé API semble invalide, Monsieur. Vérifiez-la dans les réglages.', actions: [] }; }
        else { HUD.indicator('ai', 'err'); result = { reponse: 'Mes circuits rencontrent une difficulté, Monsieur. ' + e.message, actions: [] }; }
      }
    }
    const followUps = await runActions(result.actions);
    this.busy = false;
    await this.say([result.reponse, ...followUps].filter(Boolean).join(' '));
    if (this.sleepAfterSpeech) { this.sleepAfterSpeech = false; this.mode = 'standby'; HUD.setState('standby'); }
  },

  // ---------- Parole ----------
  async say(text) {
    HUD.log('jarvis', text);
    HUD.setState('speaking');
    Ears.pause();
    Clap.muted = true;
    await Voice.speak(text);
    Clap.muted = false;
    Ears.resume();
    if (this.mode === 'active') { this.activeUntil = Date.now() + this.ACTIVE_MS; HUD.setState('listening'); }
    else HUD.setState(this.mode === 'offline' ? 'offline' : 'standby');
  },

  announce(text) {
    this.queue.push(text);
    if (this.mode === 'standby') this.mode = 'active';
    this.activeUntil = Date.now() + this.ACTIVE_MS;
  },

  pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
};

// ---------- Réglages ----------
const Settings = {
  init() {
    $('#btn-settings').onclick = () => this.open();
    $('#set-close').onclick = () => this.close();
    $('#set-save').onclick = () => this.save();
    $('#set-thr').oninput = (e) => { Clap.setThreshold(+e.target.value); this.showThr(); };
    $('#set-rate').oninput = (e) => { $('#set-rate-val').textContent = (+e.target.value).toFixed(2); };
    $('#set-test-voice').onclick = () => {
      Voice.voice = Voice.voices.find((v) => v.name === $('#set-voice').value) || Voice.voice;
      Voice.rate = +$('#set-rate').value;
      Voice.speak('Bonjour Monsieur. Ma voix vous convient-elle, ou dois-je prendre des cours de diction ?');
    };
    $('#set-forget').onclick = () => { if (confirm('Effacer toute la mémoire des conversations ?')) { Memory.clear(); HUD.toast('Mémoire effacée.'); } };
    $('#set-delkey').onclick = () => { if (confirm('Supprimer la clé API Groq de ce navigateur ?')) { Store.del('groqkey'); HUD.indicator('ai', false); HUD.toast('Clé supprimée.'); } };
    Clap.onSingle = () => { const s = $('#clap-test'); s.textContent = '👏 clap détecté !'; clearTimeout(this._ct); this._ct = setTimeout(() => (s.textContent = ''), 800); };
    // Vu-mètre en direct
    const meter = () => {
      if (!$('#settings').classList.contains('hidden')) $('#meter-bar').style.width = clamp(Clap.level / 0.9 * 100, 0, 100) + '%';
      requestAnimationFrame(meter);
    };
    requestAnimationFrame(meter);
  },
  showThr() {
    $('#set-thr-val').textContent = Clap.threshold.toFixed(2);
    $('#meter-thr').style.left = clamp(Clap.threshold / 0.9 * 100, 0, 100) + '%';
  },
  fillVoices() {
    const sel = $('#set-voice'); sel.innerHTML = '';
    if (!Voice.voices.length) { const o = document.createElement('option'); o.textContent = 'Aucune voix française trouvée'; sel.appendChild(o); return; }
    Voice.voices.forEach((v) => {
      const o = document.createElement('option'); o.value = v.name; o.textContent = v.name + (v.localService ? '' : ' (en ligne)');
      if (Voice.voice && v.name === Voice.voice.name) o.selected = true;
      sel.appendChild(o);
    });
  },
  open() {
    $('#set-key').value = '';
    $('#set-key').placeholder = Store.get('groqkey', '') ? '•••••• (enregistrée — laissez vide pour la garder)' : 'gsk_…';
    $('#set-city').value = Store.get('city', '');
    $('#set-thr').value = Clap.threshold = Store.get('clapThreshold', 0.35);
    $('#set-rate').value = Store.get('rate', 1.0);
    $('#set-rate-val').textContent = (+$('#set-rate').value).toFixed(2);
    $('#set-cam').checked = Store.get('handControl', true);
    this.showThr();
    this.fillVoices();
    $('#settings').classList.remove('hidden');
  },
  close() { $('#settings').classList.add('hidden'); },
  save() {
    const key = $('#set-key').value.trim();
    if (key) { if (!key.startsWith('gsk_')) { HUD.toast('La clé Groq doit commencer par « gsk_ ».'); return; } Store.set('groqkey', key); HUD.indicator('ai', true); }
    const city = $('#set-city').value.trim();
    if (city !== Store.get('city', '')) { Store.set('city', city); Weather.refresh(); }
    const vname = $('#set-voice').value;
    if (vname) { Store.set('voiceName', vname); Voice.voice = Voice.voices.find((v) => v.name === vname) || Voice.voice; }
    Voice.rate = +$('#set-rate').value; Store.set('rate', Voice.rate);
    const cam = $('#set-cam').checked;
    Store.set('handControl', cam);
    if (Jarvis.mode !== 'offline') {
      if (cam && !HandControl.enabled) HandControl.start().catch((e) => HUD.toast('Webcam : ' + e.message));
      if (!cam && HandControl.enabled) HandControl.stop();
    }
    this.close();
    HUD.toast('Réglages enregistrés.');
  }
};
window.Settings = Settings;

// ---------- Démarrage ----------
window.addEventListener('DOMContentLoaded', () => {
  Store.del('apikey'); // ancienne clé Claude, plus utilisée
  HUD.init();
  HUD.setState('offline');
  Settings.init();
  Notes.render(); Timers.render(); Reminders.render();

  // Panneaux : formulaires et boutons
  $('#note-form').onsubmit = (e) => { e.preventDefault(); Notes.add($('#note-input').value); $('#note-input').value = ''; };
  $('#search-form').onsubmit = (e) => { e.preventDefault(); const q = $('#search-input').value.trim(); if (q) Sites.search(q); };
  $$('#panel-search [data-url]').forEach((b) => (b.onclick = () => Sites.open(b.dataset.url)));
  $$('#panel-timer [data-min]').forEach((b) => (b.onclick = () => { Timers.add(+b.dataset.min * 60); Sound.chirp(); }));
  $('#cmd-form').onsubmit = (e) => {
    e.preventDefault();
    const t = $('#cmd-input').value.trim(); if (!t) return;
    $('#cmd-input').value = '';
    if (Jarvis.mode === 'offline') return HUD.toast('Activez Jarvis d’abord.');
    Jarvis.goActive(); Jarvis.handle(t);
  };

  // Écran de démarrage
  const hasKey = !!Store.get('groqkey', '');
  if (hasKey) $('#boot-key').placeholder = '•••••• (déjà enregistrée)';
  $('#boot-city').value = Store.get('city', '');
  if (!/Chrome/.test(navigator.userAgent) || /Edg|OPR/.test(navigator.userAgent)) {
    $('#boot-error').textContent = 'Conseil : utilisez Google Chrome pour la reconnaissance vocale.';
  }
  $('#boot-go').onclick = async () => {
    const key = $('#boot-key').value.trim();
    if (!key && !hasKey) { $('#boot-error').textContent = 'Veuillez saisir votre clé API Groq.'; return; }
    if (key && !key.startsWith('gsk_')) { $('#boot-error').textContent = 'La clé Groq doit commencer par « gsk_ ».'; return; }
    if (key) Store.set('groqkey', key);
    Store.set('city', $('#boot-city').value.trim());
    $('#boot').classList.add('hidden');
    await Jarvis.activate();
  };
});
