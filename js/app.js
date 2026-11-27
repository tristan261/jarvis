// Chef d'orchestre : réveil (clap / « Jarvis » / main ouverte), boot, conversation, vues, réglages.
const WAKE_RE = /\b(jarvis+e?|jarvi|jervis|djarvis|jarvice|jarviss|j\.a\.r\.v\.i\.s)\b/i;

const Jarvis = {
  mode: 'offline',      // offline | standby | active  (fenêtre de conversation)
  activeUntil: 0,
  busy: false,
  waking: false,
  queue: [],            // annonces en attente (minuteurs, rappels, présence)
  replyId: 0,           // numéro de la réponse en cours (change quand Monsieur interrompt)
  abortCtrl: null,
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
      Problems.explain('micro', e);
    }

    // 2. Reconnaissance vocale
    if (Ears.init()) {
      Ears.onFinal = (t, tEnd) => this.onHeard(t, tEnd);
      Ears.onBarge = (t) => this.isBargeIn(t) && this.interrupt();
      Ears.onHear = (t, state) => Captions.show(t, state);
      Ears.onInterim = (t) => { HUD.interim(t); if (this.mode === 'standby' && WAKE_RE.test(t)) HUD.setState('listening'); };
      Ears.start();
    } else {
      HUD.indicator('mic', 'err');
      HUD.toast('Reconnaissance vocale indisponible : utilisez Google Chrome.', 9000);
    }

    // 3. Main et présence (webcam)
    if (Store.get('handControl', true)) HandControl.start().catch((e) => { HUD.indicator('cam', 'err'); this.announce(Problems.explain(/Permission|NotAllowed|NotFound|NotReadable/i.test(e.name) ? 'camera' : 'main', e)); });
    // Détection de visage : démarrée 8 s plus tard (sa création bloque l'affichage ~1,5 s sur un appareil modeste)
    if (Store.get('presence', true)) setTimeout(() => Presence.start().catch((e) => { HUD.indicator('face', 'err'); Diag.error('presence', e.message); }), 8000);

    // 4. Données et services
    Status.init();
    Weather.refresh();
    setInterval(() => Weather.refresh(), 15 * 60 * 1000);
    setInterval(() => { Timers.tick(); Reminders.tick(); Jobs.tick(); this.checkWindow(); }, 500);
    setInterval(() => Proactive.tick(), 2000);
    if (Providers.available().length) HUD.indicator('ai', true);
    Brain.warmup();          // ouvre la connexion Groq à l'avance
    Voice.warmup();          // charge le moteur vocal à l'avance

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
    this.replyId++;
    try { this.abortCtrl && this.abortCtrl.abort(); } catch (e) {}
    this.queue = [];
    Voice.stop();
    this.busy = false;
    HUD.toast('Silence, Monsieur.', 1200);
  },

  // Monsieur parle pendant que Jarvis parle : est-ce vraiment lui, ou l'écho de la voix de Jarvis ?
  isBargeIn(text) {
    const t = norm(text);
    if (/\b(stop|stoppe|arrete|arretez|tais toi|taisez vous|silence|attends|attendez|chut|ca suffit|jarvis)\b/.test(t)) return true;
    const words = t.split(' ').filter((w) => w.length > 1);
    if (words.length < 3) return false;
    const ref = new Set(norm(Voice.spokenText).split(' '));
    const overlap = words.filter((w) => ref.has(w)).length / words.length;
    return overlap < 0.5;      // moins de la moitié des mots en commun avec ce que dit Jarvis → c'est Monsieur
  },

  // Interruption : Jarvis se tait immédiatement, abandonne sa réponse et écoute
  interrupt() {
    if (!Voice.speaking && !this.busy) return false;
    this.replyId++;
    try { this.abortCtrl && this.abortCtrl.abort(); } catch (e) {}
    this.queue = [];
    Voice.stop();
    this.busy = false;
    Clap.muted = false;
    Ears.speaking = false;
    this.goActive();
    HUD.setState('listening');
    Sound.blip(660);
    Debug.cur = null;
    return true;
  },

  checkWindow() {
    if (this.mode === 'active' && !this.busy && !Voice.speaking && Date.now() > this.activeUntil) {
      this.mode = 'standby'; HUD.setState('standby');
    }
    if (!this.busy && !Voice.speaking && !this.waking && !Boot.running && this.queue.length) this.say(this.queue.shift());
  },

  // ---------- Écoute ----------
  // Retire le mot « Jarvis » sans toucher au reste de la phrase.
  // Les mots d'appel AVANT « Jarvis » (« hey », « dis », « ok »…) sont retirés ; ceux APRÈS sont gardés
  // (« Jarvis, dis-moi l'heure » → « dis-moi l'heure »).
  stripWake(text) {
    const m = text.match(WAKE_RE);
    if (!m) return null;
    let before = text.slice(0, m.index).trim(), after = text.slice(m.index + m[0].length).trim();
    if (/^(hey|hé|eh|ok|okay|dis|dites|salut|bonjour|bonsoir|allez|allô|allo|alors|euh|oh)?[\s,!.?]*$/i.test(before)) before = '';
    after = after.replace(/^[\s,.!?;:]+/, '');
    return (before + ' ' + after).replace(/\s+/g, ' ').replace(/[\s,;:]+$/, '').trim();
  },

  onHeard(text, tEnd) {
    HUD.interim('');
    // Monsieur reparle pendant que Jarvis réfléchit (avant de répondre) : la nouvelle demande remplace l'ancienne
    if (this.busy && !Voice.speaking && !this.waking && text.trim().split(/\s+/).length >= 2) { this.interrupt(); Diag.error('conversation', 'demande remplacée par : ' + text); }
    if (this.busy || Voice.speaking || this.waking) { Captions.show(text, 'ignored'); return; }
    if (Dictation.active) { Dictation.hear(text); return; }     // dictée : tout est noté, sans mot d'éveil
    const m = text.match(WAKE_RE);
    const active = this.mode === 'active' && Date.now() < this.activeUntil;
    if (m) {
      const rest = this.stripWake(text);
      if (rest.length > 2) {
        if (View.current === 'sleep' && !/^(d[ée]sactive|deactivate)/i.test(rest)) this.wake(rest);
        else { this.goActive(); this.handle(rest, tEnd); }
      } else this.wake();
    } else if (active && View.current !== 'sleep') {
      this.handle(text, tEnd);
    } else if (this.mode === 'standby') {
      HUD.setState('standby');
      Captions.show(text, 'nowake');
    }
  },

  // ---------- Traitement d'une commande ----------
  // 1. accusé de réception immédiat (son + pulsation)  2. commande locale instantanée si possible
  // 3. sinon Groq en streaming : Jarvis parle dès la 1re phrase reçue et enchaîne les suivantes.
  async handle(text, tEnd) {
    if (this.busy) return;
    this.busy = true;
    Debug.begin(tEnd, text);
    Sound.ack(); HUD.pulse();
    HUD.log('user', text);
    HUD.setState('thinking');

    const local = Intents.match(text);
    const web = local && local.actions.find((a) => a.type === 'recherche_web');
    if (web) {
      await this.streamReply(text, { web: web.texte || text });
    } else if (local) {
      Debug.mark('reply', 'local');
      const followUps = await runActions(local.actions);
      this.busy = false;
      const spoken = [local.reponse, ...followUps].filter(Boolean).join(' ') || 'Bien, Monsieur.';
      Memory.addExchange(text, spoken);
      await this.say(spoken);
    } else {
      await this.streamReply(text);
    }
    if (this.sleepAfterSpeech) { this.sleepAfterSpeech = false; await this.deactivate(); }
  },

  async streamReply(text, opts = {}) {
    const id = ++this.replyId;
    this.abortCtrl = new AbortController();
    const signal = this.abortCtrl.signal;
    let line = null, started = false, spokenAll = [];
    const live = () => id === this.replyId;               // faux si Monsieur a interrompu
    const vs = Voice.stream(() => Debug.mark('voice'));
    const out = (sentence) => {
      if (!sentence || !live()) return;
      if (!started) { started = true; HUD.setState('speaking'); Ears.startSpeaking(); Clap.muted = true; line = HUD.log('jarvis', ''); }
      line.appendChild(document.createTextNode((spokenAll.length ? ' ' : '') + sentence));
      Diag.reply(sentence);
      spokenAll.push(sentence);
      vs.push(sentence);
    };
    const cbs = { onFirst: (model) => Debug.mark('reply', model), onSentence: out };
    try {
      if (opts.web) {
        out('Je consulte mes sources, Monsieur.');
        Debug.mark('reply', 'recherche web');
        await WebSearch.answer(opts.web, cbs, signal);
      } else {
        const r = await Brain.ask(text, cbs, { signal });
        const web = r.actions.find((a) => a.type === 'recherche_web');
        if (web && live()) {
          if (!spokenAll.length) out('Je consulte mes sources, Monsieur.');
          await WebSearch.answer(web.texte || text, cbs, signal);
        }
        if (live()) (await runActions(r.actions.filter((a) => a.type !== 'recherche_web'))).forEach(out);
      }
    } catch (e) {
      if (e.name === 'AbortError' || !live()) { /* interrompu par Monsieur */ }
      else {
        Debug.mark('reply', 'erreur');
        const fb = LocalBrain.handle(text);
        if (fb) { (await runActions(fb.actions)).forEach(out); out(fb.reponse); }
        else {
          if (!['RATE_LIMIT', 'NO_KEY'].includes(e.code || e.message)) HUD.indicator('ai', 'err');
          out(Problems.explain('conversation', e));
        }
      }
    }
    if (!live()) { vs.close(); return; }                  // interrompu : l'écoute a déjà repris
    if (!spokenAll.length) out('Bien, Monsieur.');
    this.busy = false;
    Memory.addExchange(text, spokenAll.join(' '));
    await vs.close();
    if (live()) this.afterSpeech();
  },

  // ---------- Parole ----------
  async say(text) {
    const id = ++this.replyId;
    HUD.log('jarvis', text);
    HUD.setState('speaking');
    Ears.startSpeaking();
    Clap.muted = true;
    await Voice.speak(text, () => Debug.mark('voice'));
    if (id === this.replyId) this.afterSpeech();     // sinon : interrompu, l'écoute a déjà repris
  },

  afterSpeech() {
    Clap.muted = false;
    Ears.stopSpeaking();
    if (this.mode === 'active') { this.activeUntil = Date.now() + this.ACTIVE_MS; HUD.setState('listening'); }
    else HUD.setState(this.mode === 'offline' ? 'offline' : 'standby');
  },

  announce(text) {
    this.queue.push(text);
    if (document.hidden && typeof Notify !== 'undefined') Notify.send('J.A.R.V.I.S.', text);   // onglet en arrière-plan : notification système
    if (this.mode === 'standby') this.mode = 'active';
    this.activeUntil = Date.now() + this.ACTIVE_MS;
  },

  pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
};

// ---------- Chrono de debug : où passe le temps ? ----------
// fin de parole → texte reconnu → 1re réponse (Groq ou locale) → début de la voix
const Debug = {
  enabled: Store.get('debugChrono', false),
  cur: null,
  history: [],
  begin(tEnd, text) {
    const now = performance.now();
    this.cur = { text, end: tEnd || now, recog: now, reply: null, src: '', voice: null };
    this.history.unshift(this.cur); this.history = this.history.slice(0, 5);
  },
  mark(what, info) {
    const c = this.cur; if (!c) return;
    const now = performance.now();
    if (what === 'reply' && c.reply === null) { c.reply = now; c.src = info || ''; this.render(); }
    if (what === 'voice' && c.voice === null) { c.voice = now; this.render(); this.cur = null; }
  },
  fmt(ms) { return ms == null ? '—' : (ms / 1000).toFixed(2) + ' s'; },
  handLine() {
    const H = HandControl;
    if (!H.enabled) return '<div class="dm">MAIN : désactivée</div>';
    const state = document.hidden ? 'onglet caché' : H.idle ? 'veille (balayage 2×/s)' : 'suivi actif';
    const lowRate = !H.idle && H.rate < (H.perf ? 14 : 22);
    return `<div class="dm">MAIN : <b${lowRate ? ' class="slow"' : ''}>${H.rate.toFixed(0)} analyses/s</b> · ${H.lastMs ? H.lastMs.toFixed(0) : '—'} ms · ${H.delegate || '?'} · ${H.perf ? 'PERFORMANCE (lite, 256 px)' : 'normal (complet, 640 px)'} · ${state}</div>`;
  },
  render() {
    const el = $('#debug-chrono');
    el.classList.toggle('hidden', !this.enabled);
    if (!this.enabled) return;
    el.innerHTML = this.handLine() + '<div class="dh">CHRONO <span>parole→texte · →réponse · →voix = total</span></div>' +
      this.history.map((c) => {
        const a = c.recog - c.end, b = c.reply != null ? c.reply - c.recog : null;
        const v = c.voice != null ? c.voice - (c.reply != null ? c.reply : c.recog) : null, t = c.voice != null ? c.voice - c.end : null;
        const slow = (x, lim) => (x != null && x > lim ? ' class="slow"' : '');
        return `<div class="dr"><span${slow(a, 900)}>${this.fmt(a)}</span> · <span${slow(b, 900)}>${this.fmt(b)}</span> <i>${c.src}</i> · <span${slow(v, 500)}>${this.fmt(v)}</span> = <b${slow(t, 1500)}>${this.fmt(t)}</b><div class="dt"></div></div>`;
      }).join('');
    el.querySelectorAll('.dt').forEach((d, i) => (d.textContent = '« ' + this.history[i].text.slice(0, 48) + ' »'));
  },
  setEnabled(on) {
    this.enabled = on; Store.set('debugChrono', on); this.render();
    clearInterval(this._t);
    if (on) this._t = setInterval(() => this.render(), 1000);   // rafraîchit les analyses/s de la main
  }
};

// ---------- Sous-titres : ce que Jarvis entend (option de ⚙) ----------
const Captions = {
  enabled() { return Store.get('showHearing', false); },
  refresh() { $('#captions').classList.toggle('hidden', !this.enabled()); },
  show(text, state) {
    Diag.hear(text, state);
    if (!this.enabled()) return;
    const el = $('#captions'); el.classList.remove('hidden');
    const live = el.querySelector('.cl'), sent = el.querySelector('.cs');
    const labels = { live: 'J’ENTENDS', echo: 'ÉCHO IGNORÉ', sent: 'ENVOYÉ', ignored: 'IGNORÉ (Jarvis occupé)', nowake: 'IGNORÉ (dites « Jarvis »)' };
    if (state === 'live' || state === 'echo') {
      live.className = 'cl ' + state;
      live.innerHTML = `<b>${labels[state]}</b> `; live.appendChild(document.createTextNode(text));
      clearTimeout(this._t); this._t = setTimeout(() => { live.innerHTML = ''; }, 4000);
    } else {
      live.innerHTML = '';
      const row = document.createElement('div'); row.className = 'cr ' + state;
      row.innerHTML = `<b>${labels[state]}</b> `; row.appendChild(document.createTextNode('« ' + text + ' »'));
      sent.prepend(row);
      while (sent.children.length > 3) sent.lastChild.remove();
    }
  }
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
    $('#set-silence').oninput = () => this.showSilence();
    $('#set-export').onclick = () => { const n = Backup.export($('#set-export-keys').checked); HUD.toast(`Sauvegarde téléchargée (${n} réglages)${$('#set-export-keys').checked ? ', clés API incluses : gardez ce fichier pour vous' : ', sans les clés API'}.`, 4000); };
    $('#set-import').onclick = () => Backup.pick();
    $('#set-proactive').onchange = () => Store.set('proactive', $('#set-proactive').checked);
    $('#set-notif').onclick = async () => { await Notify.ensure(); this.showNotif(); if (Notify.granted()) Notify.send('J.A.R.V.I.S.', 'Les notifications sont activées, Monsieur.'); };
    $('#set-calib').onclick = () => { this.close && this.close(); Calib.start(); };
    $('#set-sens').oninput = () => { this.showSens(); Store.set('handSens', +$('#set-sens').value); HandControl.resetFilters(); };
    $('#set-test-voice').onclick = () => {
      Voice.voice = Voice.voices.find((v) => v.name === $('#set-voice').value) || Voice.voice;
      Voice.rate = +$('#set-rate').value;
      Voice.speak('Bonjour Monsieur. Ma voix vous convient-elle, ou dois-je prendre des cours de diction ?');
    };
    $('#set-forget').onclick = () => { if (confirm('Effacer toute la mémoire des conversations ?')) { Memory.clear(); this.renderMemory(); HUD.toast('Mémoire effacée.'); } };
    $('#set-delkey').onclick = () => { if (confirm('Supprimer la clé API Groq de ce navigateur ?')) { Store.del('groqkey'); HUD.indicator('ai', false); HUD.toast('Clé supprimée.'); } };
    $('#set-bug').onclick = () => Diag.copy();
    $('#set-testkeys').onclick = async () => {
      const box = $('#keytest'); box.classList.remove('hidden'); box.textContent = 'Test en cours…\n';
      // enregistre d'abord une clé tout juste collée
      const k = $('#set-key').value.trim(), g = $('#set-gemini').value.trim();
      if (k.startsWith('gsk_')) Store.set('groqkey', k);
      if (g) Store.set('geminikey', g);
      Diag.keyTest = await Brain.testKeys((l) => { box.textContent += l + '\n'; });
      box.textContent += '\nTerminé. Ces lignes figurent aussi dans « Signaler un bug ».';
    };
    $('#br-copy').onclick = async () => { const t = $('#bug-report textarea'); t.select(); try { await navigator.clipboard.writeText(t.value); } catch (e) { document.execCommand('copy'); } $('#bug-report .br-state').textContent = '✅ Copié : collez-le (Ctrl+V) dans votre message.'; };
    $('#br-dl').onclick = () => Diag.download();
    $('#br-close').onclick = () => $('#bug-report').classList.add('hidden');
    $('#problem').onclick = () => $('#problem').classList.add('hidden');
    $('#set-install').onclick = async () => { if (this.installPrompt) { this.installPrompt.prompt(); this.installPrompt = null; $('#set-install').classList.add('hidden'); } };
    window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); this.installPrompt = e; $('#set-install').classList.remove('hidden'); });
    Clap.onSingle = () => { const s = $('#clap-test'); s.textContent = '👏 clap détecté !'; clearTimeout(this._ct); this._ct = setTimeout(() => (s.textContent = ''), 800); };
    const meter = () => {
      if (!$('#settings').classList.contains('hidden')) $('#meter-bar').style.width = clamp(Clap.level / 0.9 * 100, 0, 100) + '%';
      requestAnimationFrame(meter);
    };
    requestAnimationFrame(meter);
  },
  // Mémoire à long terme : résumé + faits, chacun supprimable
  renderMemory() {
    const sum = Memory.summary();
    $('#mem-summary').textContent = sum ? 'Résumé : ' + sum : 'Pas encore de résumé (il se crée tout seul au fil des conversations).';
    const ul = $('#mem-facts'); ul.innerHTML = '';
    const facts = Memory.facts();
    if (!facts.length) { ul.innerHTML = '<li class="muted">Rien pour l’instant. Dites par exemple « retiens que j’adore le jazz ».</li>'; return; }
    facts.forEach((f, i) => {
      const li = document.createElement('li'); li.textContent = f;
      const x = document.createElement('button'); x.className = 'del'; x.textContent = '✕'; x.title = 'Oublier';
      x.onclick = () => { Memory.removeFact(i); this.renderMemory(); };
      li.appendChild(x); ul.appendChild(li);
    });
  },
  showSilence() { $('#set-silence-val').textContent = (+$('#set-silence').value / 1000).toFixed(1).replace('.', ',') + ' s'; },
  showSens() {
    const v = +$('#set-sens').value;
    $('#set-sens-val').textContent = ['', 'très précis', 'précis (recommandé)', 'normal', 'rapide', 'très rapide'][v];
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
    $('#set-debug').checked = Debug.enabled;
    $('#set-barge').checked = Store.get('bargeIn', true);
    $('#set-captions').checked = Store.get('showHearing', false);
    $('#set-silence').value = Store.get('silenceMs', 1200); this.showSilence();
    $('#set-gemini').value = '';
    $('#set-gemini').placeholder = Store.get('geminikey', '') ? '•••••• (enregistrée — laissez vide pour la garder)' : '(aucune)';
    this.renderMemory();
    $('#set-perf').value = HandControl.setting();
    $('#set-sens').value = Store.get('handSens', 2); this.showSens();
    $('#set-proactive').checked = Store.get('proactive', true); this.showNotif();
    $('#set-perf-info').textContent = HandControl.benchRate != null
      ? `Mesure : ${HandControl.benchRate.toFixed(0)} analyses/s possibles sur ${HandControl.delegate} (${HandControl.model === 'lite' ? 'modèle lite' : 'modèle complet'}) → mode ${HandControl.perf ? 'Performance' : 'normal'}${HandControl.setting() === 'auto' ? ' (automatique, seuil : 25/s)' : ' (forcé)'}.`
      : 'Mesuré au premier démarrage de la main.';
    this.showThr();
    this.fillVoices();
    $('#settings').classList.remove('hidden');
  },
  close() { $('#settings').classList.add('hidden'); },
  showNotif() { $('#set-notif-info').textContent = !Notify.supported ? 'non disponibles sur ce navigateur' : Notification.permission === 'granted' ? '✅ activées' : Notification.permission === 'denied' ? '❌ bloquées : cadenas à gauche de l’adresse → Notifications → Autoriser' : 'pas encore autorisées'; },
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
    Debug.setEnabled($('#set-debug').checked);
    Store.set('bargeIn', $('#set-barge').checked);
    Store.set('showHearing', $('#set-captions').checked); Captions.refresh();
    Store.set('silenceMs', +$('#set-silence').value);
    const gk = $('#set-gemini').value.trim();
    if (gk) { Store.set('geminikey', gk); Providers.cooldown.gemini = 0; Brain.warmup(); HUD.indicator('ai', true); }
    Store.set('perfMode', $('#set-perf').value);
    Store.set('handSens', +$('#set-sens').value); HandControl.resetFilters();
    if (HandControl.enabled) HandControl.applyPerf(); else document.body.classList.toggle('perf', $('#set-perf').value === 'on');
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
  Debug.setEnabled(Debug.enabled);
  Captions.refresh();
  Ext.init();
  $('#calib-skip').onclick = () => Calib.skip();
  ['mail-to', 'mail-subject', 'mail-body'].forEach((id) => $('#' + id).addEventListener('input', () => Mail.sync()));
  $('#mail-copy').onclick = () => { Mail.sync(); navigator.clipboard.writeText(`${Mail.last.subject}\n\n${Mail.last.body}`).then(() => HUD.toast('Mail copié.', 1500)).catch(() => {}); };
  $('#holo-kind').onchange = () => Holo.open($('#holo-kind').value).catch((e) => Jarvis.announce && Jarvis.announce(Problems.explain('hologramme', e)));
  $('#tabs-refresh').onclick = () => Tabs.refresh();
  $('#tabs-sort').onclick = () => runExtAction({ type: 'onglets_ranger' }).then((t) => HUD.toast(t)).catch((e) => Problems.explain('extension', e));
  $('#tabs-dups').onclick = () => runExtAction({ type: 'onglets_doublons' }).then((t) => HUD.toast(t)).catch((e) => Problems.explain('extension', e));
  $('#tabs-shot').onclick = () => runExtAction({ type: 'capture_onglet' }).then((t) => HUD.toast(t)).catch((e) => Problems.explain('extension', e));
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
  const hasKey = !!(Store.get('groqkey', '') || Store.get('geminikey', ''));
  if (hasKey) $('#setup-key').placeholder = '•••••• (déjà enregistrée)';
  $('#setup-city').value = Store.get('city', '');
  if (!/Chrome/.test(navigator.userAgent) || /OPR/.test(navigator.userAgent)) $('#setup-error').textContent = 'Conseil : utilisez Google Chrome pour la reconnaissance vocale.';
  $('#setup-go').onclick = async () => {
    const key = $('#setup-key').value.trim(), gem = $('#setup-gemini').value.trim();
    if (!key && !gem && !hasKey) { $('#setup-error').textContent = 'Veuillez saisir une clé gratuite Groq (ou Gemini).'; return; }
    if (key && !key.startsWith('gsk_')) { $('#setup-error').textContent = 'La clé Groq doit commencer par « gsk_ ».'; return; }
    if (key) Store.set('groqkey', key);
    if (gem) Store.set('geminikey', gem);
    Store.set('city', $('#setup-city').value.trim());
    $('#setup').classList.add('hidden');
    await Jarvis.activate();
  };
});
