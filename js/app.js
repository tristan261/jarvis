// Chef d'orchestre : réveil (clap / « Jarvis » / main ouverte), boot, conversation, vues, réglages.
const WAKE_RE = /\b(jarvis+e?|jarvi|jervis|djarvis|jarvice|jarviss|j\.a\.r\.v\.i\.s)\b/i;

const Jarvis = {
  mode: 'offline',      // offline | standby | active  (fenêtre de conversation)
  activeUntil: 0,
  busy: false,
  waking: false,
  queue: [],            // annonces en attente (minuteurs, rappels, présence)
  sleepAfterSpeech: false,
  ACTIVE_MS: 20000,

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
      Ears.onInterim = (t) => { HUD.interim(t); if (this.mode === 'standby' && WAKE_RE.test(t)) HUD.setState('listening'); };
      Ears.start();
    } else {
      HUD.indicator('mic', 'err');
      HUD.toast('Reconnaissance vocale indisponible : utilisez Google Chrome.', 9000);
    }

    // 3. Main et présence (webcam)
    if (Store.get('handControl', true)) HandControl.start().catch((e) => { HUD.indicator('cam', 'err'); HUD.toast('Webcam : ' + e.message, 6000); });
    if (Store.get('presence', true)) Presence.start().catch((e) => { HUD.indicator('face', 'err'); console.warn('Présence', e); });

    // 4. Données et services
    Status.init();
    Weather.refresh();
    setInterval(() => Weather.refresh(), 15 * 60 * 1000);
    setInterval(() => { Timers.tick(); Reminders.tick(); Jobs.tick(); this.checkWindow(); }, 500);
    if (Store.get('groqkey', '')) HUD.indicator('ai', true);

    this.mode = 'standby';
    View.set('sleep');
    HUD.setState('standby');
    Sound.chirp();
  },

  // ---------- Réveil ----------
  onClap() {
    if (Voice.speaking || this.busy) return;
    if (View.current !== 'sleep') HUD.toast('👏👏 Double clap détecté', 1500);
    this.wake();
  },

  greeting() {
    const h = new Date().getHours();
    return h >= 5 && h < 18 ? 'Bonjour Monsieur' : 'Bonsoir Monsieur';
  },

  // Depuis la veille : séquence de démarrage complète. Sinon : simple « Oui, Monsieur ? ».
  async wake(thenCommand) {
    if (this.waking) return;
    if (View.current === 'sleep') {
      this.waking = true;
      HUD.setState('thinking');
      await View.wakeUp();
      this.goActive();
      const last = Store.get('lastBriefing', 0);
      let text = this.greeting() + ', tous les systèmes sont opérationnels.';
      if (Date.now() - last > 60 * 60 * 1000 && !thenCommand) { Store.set('lastBriefing', Date.now()); text += ' ' + await this.briefingText(); }
      this.waking = false;
      await this.say(text);
    } else if (!thenCommand) {
      this.goActive();
      await this.say(this.pick(['Oui, Monsieur ?', 'À votre service, Monsieur.', 'Je vous écoute, Monsieur.', 'Monsieur ?']));
    }
    if (thenCommand) { this.goActive(); await this.handle(thenCommand); }
  },

  async briefingText() {
    const w = Weather.data || await Weather.refresh();
    const parts = ['Il est ' + new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }).replace(':', ' heures ') + '.'];
    if (w) parts.push(Weather.sentence(w));
    const today = Reminders.upcomingToday();
    if (today.length) {
      parts.push(today.length === 1 ? 'Vous avez un rappel aujourd’hui :' : `Vous avez ${today.length} rappels aujourd’hui :`);
      parts.push(today.slice(0, 4).map((r) => `à ${fmtTime(r.at).replace(':', ' heures ')}, ${r.text}`).join(' ; ') + '.');
    } else parts.push('Aucun rappel au programme.');
    const todo = Todo.pending().length;
    if (todo) parts.push(`${todo} tâche${todo > 1 ? 's' : ''} sur votre liste.`);
    if (Status.battery && !Status.battery.charging && Status.battery.level < 0.3) parts.push(`Batterie à ${Math.round(Status.battery.level * 100)} pour cent.`);
    parts.push(this.pick(['Que puis-je pour vous ?', 'Quelles sont vos instructions ?', 'Je suis à votre disposition.']));
    return parts.join(' ');
  },

  goActive() {
    this.mode = 'active';
    this.activeUntil = Date.now() + this.ACTIVE_MS;
    if (!Voice.speaking && !this.busy) HUD.setState('listening');
  },

  // « Jarvis, désactive » : repli des hologrammes, retour à l'écran de veille
  async deactivate() {
    this.mode = 'standby';
    await View.sleep();
    HUD.setState('standby');
  },

  // Poing fermé : Jarvis se tait
  hush() {
    this.queue = [];
    Voice.stop();
    HUD.toast('Silence, Monsieur.', 1200);
  },

  checkWindow() {
    if (this.mode === 'active' && !this.busy && !Voice.speaking && Date.now() > this.activeUntil) {
      this.mode = 'standby'; HUD.setState('standby');
    }
    if (!this.busy && !Voice.speaking && !this.waking && !Boot.running && this.queue.length) this.say(this.queue.shift());
  },

  // ---------- Écoute ----------
  onHeard(text) {
    HUD.interim('');
    if (this.busy || Voice.speaking || this.waking) return;
    const m = text.match(WAKE_RE);
    const active = this.mode === 'active' && Date.now() < this.activeUntil;
    if (m) {
      const rest = (text.slice(0, m.index) + ' ' + text.slice(m.index + m[0].length)).replace(/^[\s,.!?]+|[\s,]+$/g, '').replace(/^(hey|hé|eh|ok|dis|salut|bonjour)\s*[,!]?\s*/i, '').trim();
      if (rest.length > 2) {
        if (View.current === 'sleep' && !/^(d[ée]sactive|deactivate)/i.test(rest)) this.wake(rest);
        else { this.goActive(); this.handle(rest); }
      } else this.wake();
    } else if (active && View.current !== 'sleep') {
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
    let result = Intents.match(text);          // commandes locales instantanées
    if (!result) {
      try { result = await Brain.ask(text); }   // sinon : cerveau Groq
      catch (e) {
        result = LocalBrain.handle(text);
        if (!result) {
          if (e.message !== 'RATE_LIMIT' && e.message !== 'NO_KEY') HUD.indicator('ai', 'err');
          result = { reponse: errorSpeech(e), actions: [] };
        }
      }
    }
    const followUps = await runActions(result.actions);
    this.busy = false;
    const spoken = [result.reponse, ...followUps].filter(Boolean).join(' ');
    if (spoken) Memory.addExchange(text, spoken);
    await this.say(spoken || 'Bien, Monsieur.');
    if (this.sleepAfterSpeech) { this.sleepAfterSpeech = false; await this.deactivate(); }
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
  installPrompt: null,
  init() {
    $('#set-close').onclick = () => this.close();
    $('#set-save').onclick = () => this.save();
    $('#set-thr').oninput = (e) => { Clap.setThreshold(+e.target.value); this.showThr(); };
    $('#set-rate').oninput = (e) => { $('#set-rate-val').textContent = (+e.target.value).toFixed(2); };
    $('#set-theme').onchange = (e) => Themes.apply(e.target.value);
    $('#set-test-voice').onclick = () => {
      Voice.voice = Voice.voices.find((v) => v.name === $('#set-voice').value) || Voice.voice;
      Voice.rate = +$('#set-rate').value;
      Voice.speak('Bonjour Monsieur. Ma voix vous convient-elle, ou dois-je prendre des cours de diction ?');
    };
    $('#set-forget').onclick = () => { if (confirm('Effacer toute la mémoire des conversations ?')) { Memory.clear(); HUD.toast('Mémoire effacée.'); } };
    $('#set-delkey').onclick = () => { if (confirm('Supprimer la clé API Groq de ce navigateur ?')) { Store.del('groqkey'); HUD.indicator('ai', false); HUD.toast('Clé supprimée.'); } };
    $('#set-install').onclick = async () => { if (this.installPrompt) { this.installPrompt.prompt(); this.installPrompt = null; $('#set-install').classList.add('hidden'); } };
    window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); this.installPrompt = e; $('#set-install').classList.remove('hidden'); });
    Clap.onSingle = () => { const s = $('#clap-test'); s.textContent = '👏 clap détecté !'; clearTimeout(this._ct); this._ct = setTimeout(() => (s.textContent = ''), 800); };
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
    $('#set-theme').value = Themes.current();
    $('#set-thr').value = Clap.threshold = Store.get('clapThreshold', 0.35);
    $('#set-rate').value = Store.get('rate', 1.0);
    $('#set-rate-val').textContent = (+$('#set-rate').value).toFixed(2);
    $('#set-cam').checked = Store.get('handControl', true);
    $('#set-face').checked = Store.get('presence', true);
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
    Themes.apply($('#set-theme').value);
    const vname = $('#set-voice').value;
    if (vname) { Store.set('voiceName', vname); Voice.voice = Voice.voices.find((v) => v.name === vname) || Voice.voice; }
    Voice.rate = +$('#set-rate').value; Store.set('rate', Voice.rate);
    const cam = $('#set-cam').checked, face = $('#set-face').checked;
    Store.set('handControl', cam); Store.set('presence', face);
    if (Jarvis.mode !== 'offline') {
      if (cam && !HandControl.enabled) HandControl.start().catch((e) => HUD.toast('Webcam : ' + e.message));
      if (!cam && HandControl.enabled) HandControl.stop();
      if (face && !Presence.enabled) Presence.start().catch((e) => HUD.toast('Présence : ' + e.message));
      if (!face && Presence.enabled) Presence.stop();
    }
    this.close();
    HUD.toast('Réglages enregistrés.');
  }
};
window.Settings = Settings;

// ---------- Démarrage de la page ----------
window.addEventListener('DOMContentLoaded', () => {
  Store.del('apikey'); // ancienne clé Claude, plus utilisée
  Themes.apply(Store.get('theme', 'arc'));
  HUD.init();
  HUD.setState('offline');
  Settings.init();
  Radio.init();
  Help.render();
  Notes.render(); Timers.render(); Reminders.render(); Todo.render(); Jobs.render();

  // Formulaires et boutons des panneaux
  $('#note-form').onsubmit = (e) => { e.preventDefault(); Notes.add($('#note-input').value); $('#note-input').value = ''; };
  $('#todo-form').onsubmit = (e) => { e.preventDefault(); Todo.add($('#todo-input').value); $('#todo-input').value = ''; };
  $('#search-form').onsubmit = (e) => { e.preventDefault(); const q = $('#search-input').value.trim(); if (q) Sites.search(q); };
  $('#wiki-btn').onclick = async () => {
    const q = $('#search-input').value.trim(); if (!q) return HUD.toast('Tapez d’abord un sujet.');
    try { const d = await Wiki.lookup(q); Wiki.show(d); } catch (e) { HUD.toast(e.message); }
  };
  $$('#panel-search [data-url]').forEach((b) => (b.onclick = () => Sites.open(b.dataset.url)));
  $$('#panel-timer [data-min]').forEach((b) => (b.onclick = () => { Timers.add(+b.dataset.min * 60); Sound.chirp(); }));
  $('#cmd-form').onsubmit = (e) => {
    e.preventDefault();
    const t = $('#cmd-input').value.trim(); if (!t) return;
    $('#cmd-input').value = '';
    if (Jarvis.mode === 'offline') return HUD.toast('Initialisez Jarvis d’abord.');
    if (View.current === 'sleep') return Jarvis.wake(t.replace(WAKE_RE, '').replace(/^[\s,]+/, '') || undefined);
    Jarvis.goActive(); Jarvis.handle(t.replace(WAKE_RE, '').replace(/^[\s,]+/, '') || t);
  };

  // Application installable (PWA)
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

  // Écran d'initialisation
  const hasKey = !!Store.get('groqkey', '');
  if (hasKey) $('#setup-key').placeholder = '•••••• (déjà enregistrée)';
  $('#setup-city').value = Store.get('city', '');
  if (!/Chrome/.test(navigator.userAgent) || /OPR/.test(navigator.userAgent)) $('#setup-error').textContent = 'Conseil : utilisez Google Chrome pour la reconnaissance vocale.';
  $('#setup-go').onclick = async () => {
    const key = $('#setup-key').value.trim();
    if (!key && !hasKey) { $('#setup-error').textContent = 'Veuillez saisir votre clé API Groq.'; return; }
    if (key && !key.startsWith('gsk_')) { $('#setup-error').textContent = 'La clé Groq doit commencer par « gsk_ ».'; return; }
    if (key) Store.set('groqkey', key);
    Store.set('city', $('#setup-city').value.trim());
    $('#setup').classList.add('hidden');
    await Jarvis.activate();
  };
});
