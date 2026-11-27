// Oreilles de Jarvis : reconnaissance vocale de Chrome en français, écoute continue.
//
// Fonctionnement :
//  • Chrome envoie une liste de morceaux (index 0, 1, 2…), chacun « intermédiaire » puis « final ».
//    Un même index peut grandir, être corrigé, ou être réutilisé pour une nouvelle phrase.
//  • Pour chaque index, on retient le texte déjà « compté » (envoyé à Jarvis ou ignoré comme écho)
//    et on n'ajoute que les mots vraiment nouveaux → aucune phrase n'est tronquée ni doublée.
//  • La phrase n'est envoyée qu'après un silence réglable (1,2 s par défaut). Tant que le texte
//    change encore, on attend.
//  • Quand Chrome redémarre l'écoute (il le fait régulièrement), le début de phrase est conservé.
const Ears = {
  rec: null,
  enabled: false,
  paused: false,
  onFinal: null,     // (texte, tFinParole) => void   — phrase complète
  onInterim: null,   // (texte) => void                — texte en cours
  onBarge: null,     // (texte) => true si c'est Monsieur qui parle (et pas l'écho de Jarvis)
  onHear: null,      // (texte, état) => void          — sous-titres de debug : live | sent | echo | ignored
  speaking: false,   // Jarvis parle : on écoute quand même, pour pouvoir l'interrompre

  cur: [],           // dernier texte vu pour chaque index { t, f }
  base: [],          // texte déjà compté pour chaque index
  carry: '',         // début de phrase conservé quand Chrome redémarre la reconnaissance
  dropPrefix: '',    // écho de Jarvis à retirer en tête de phrase (après une interruption)
  pending: '',
  lastChange: 0,     // moment du dernier mot reçu ≈ fin de la parole
  timer: null,

  silenceMs() { return Store.get('silenceMs', 1200); },
  supported() { return !!(window.SpeechRecognition || window.webkitSpeechRecognition); },

  init() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return false;
    const rec = new SR();
    rec.lang = 'fr-FR';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onresult = (e) => this.onResult(e);
    rec.onstart = () => { this.cur = []; this.base = []; HUD.indicator('mic', true); };
    rec.onend = () => {
      HUD.indicator('mic', false);
      // Chrome a coupé sa session : on garde la phrase en cours, elle sera complétée par la suite
      this.carry = this.pending;
      this.cur = []; this.base = [];
      if (this.carry && !this.timer) this.arm(false);
      if (this.enabled && !this.paused) setTimeout(() => this.start(), 100);
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        this.enabled = false;
        HUD.indicator('mic', 'err');
        HUD.toast('Micro refusé : cliquez sur l’icône à gauche de l’adresse et autorisez le micro.', 8000);
        if (typeof Jarvis !== 'undefined' && Jarvis.mode !== 'offline') Jarvis.announce('Je n’ai pas accès au micro, Monsieur. Autorisez-le dans Chrome, à gauche de la barre d’adresse.');
      } else if (e.error === 'audio-capture') {
        HUD.indicator('mic', 'err');
        if (typeof Jarvis !== 'undefined' && Jarvis.mode !== 'offline' && !this._warnedNoMic) { this._warnedNoMic = true; Jarvis.announce('Je ne détecte aucun micro, Monsieur. Vérifiez qu’il est branché et autorisé.'); }
      } else if (e.error === 'network') {
        HUD.toast('Reconnaissance vocale : connexion Internet requise.');
      }
    };
    this.rec = rec;
    return true;
  },

  // ---------- Outils de comparaison mot à mot ----------
  words(t) { return String(t || '').trim().split(/\s+/).filter(Boolean); },
  nw(w) { return String(w).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9']/g, ''); },

  // Mots de « cur » qui n'ont pas encore été comptés dans « base »
  newPart(base, cur) {
    if (!base) return cur;
    if (cur === base) return '';
    const bw = this.words(base), cw = this.words(cur);
    let k = 0;
    while (k < bw.length && k < cw.length && this.nw(bw[k]) === this.nw(cw[k])) k++;
    if (k >= bw.length) return cw.slice(k).join(' ');                // le morceau a grandi
    const bset = new Set(bw.map((w) => this.nw(w)));
    const overlap = cw.filter((w) => bset.has(this.nw(w))).length / (cw.length || 1);
    if (overlap < 0.5) return cur;                                       // morceau réutilisé pour une nouvelle phrase
    return cw.slice(Math.max(k, bw.length)).join(' ');                   // simple correction : seulement les mots en plus
  },

  // ---------- Réception des résultats de Chrome ----------
  onResult(e) {
    if (this.paused) return;
    const R = e.results;
    // Tous les morceaux depuis resultIndex jusqu'à la fin (finals + intermédiaires)
    for (let i = e.resultIndex || 0; i < R.length; i++) this.cur[i] = { t: String(R[i][0].transcript || '').trim(), f: !!R[i].isFinal };
    this.update();
  },

  update() {
    const fresh = [];
    let allFinal = true;
    for (let i = 0; i < this.cur.length; i++) {
      const c = this.cur[i]; if (!c || !c.t) continue;
      const add = this.newPart(this.base[i] || '', c.t);
      if (add) { fresh.push(add); if (!c.f) allFinal = false; }
    }
    let text = (this.carry + ' ' + fresh.join(' ')).replace(/\s+/g, ' ').trim();
    if (this.dropPrefix) text = this.removePrefix(text, this.dropPrefix);
    if (!text) return;

    if (this.speaking) {
      // Pendant que Jarvis parle : écho de sa propre voix → ignoré ; Monsieur qui parle → interruption
      if (this.onBarge && this.onBarge(text)) {
        this.speaking = false;
        const clean = this.stripEcho(text);
        this.dropPrefix = text.slice(0, text.length - clean.length).trim();
        text = clean;
      } else { if (this.onHear) this.onHear(text, 'echo'); return; }
    }

    if (text !== this.pending) { this.pending = text; this.lastChange = performance.now(); }
    if (this.onInterim) this.onInterim(text);
    if (this.onHear) this.onHear(text, 'live');
    this.arm(allFinal);
  },

  // Fin de phrase : silence réglable. Si Chrome a déjà finalisé, son propre temps de pause compte déjà
  // pour une partie du silence ; tant que le texte change, le minuteur repart de zéro.
  arm(allFinal) {
    clearTimeout(this.timer);
    const wait = allFinal ? Math.round(this.silenceMs() * 0.6) : this.silenceMs();
    this.timer = setTimeout(() => {
      this.timer = null;
      const still = performance.now() - this.lastChange;
      if (still < wait - 30) return this.arm(allFinal);    // a encore changé entre-temps : on attend
      this.flush();
    }, wait);
  },

  flush() {
    clearTimeout(this.timer); this.timer = null;
    const text = this.pending;
    if (!text) return;
    // Tout ce qui a été vu est désormais compté : rien ne sera renvoyé deux fois
    for (let i = 0; i < this.cur.length; i++) if (this.cur[i]) this.base[i] = this.cur[i].t;
    this.pending = ''; this.carry = ''; this.dropPrefix = '';
    if (this.onInterim) this.onInterim('');
    if (this.onHear) this.onHear(text, 'sent');
    if (this.onFinal) this.onFinal(text, this.lastChange || performance.now());
  },

  // Retire en tête de phrase un écho de ce que Jarvis est en train de dire (au moins 2 mots qui se suivent).
  // Un seul mot commun n'est jamais retiré : il peut appartenir à la phrase de Monsieur.
  stripEcho(text) {
    const spoken = ' ' + this.words(typeof Voice !== 'undefined' ? Voice.spokenText : '').map((w) => this.nw(w)).join(' ') + ' ';
    const tw = this.words(text);
    let n = 0;
    for (let k = tw.length; k >= 2; k--) {
      const seq = ' ' + tw.slice(0, k).map((w) => this.nw(w)).join(' ') + ' ';
      if (spoken.includes(seq)) { n = k; break; }
    }
    // ne jamais retirer les mots d'interruption (« attends », « stop »…)
    while (n > 0 && /^(attends|attendez|stop|stoppe|arrete|arretez|silence|chut|jarvis)$/.test(this.nw(tw[n - 1]))) n--;
    return n >= 2 && n < tw.length ? tw.slice(n).join(' ') : text;   // ne vide jamais toute la phrase
  },

  removePrefix(text, prefix) {
    const tw = this.words(text), pw = this.words(prefix);
    let k = 0;
    while (k < pw.length && k < tw.length && this.nw(pw[k]) === this.nw(tw[k])) k++;
    return k === pw.length ? tw.slice(k).join(' ') : text;
  },

  start() {
    if (!this.rec) return;
    this.enabled = true;
    try { this.rec.start(); } catch (e) { /* déjà démarrée */ }
  },
  pause() {
    this.paused = true; clearTimeout(this.timer); this.timer = null; this.pending = ''; this.carry = '';
    try { this.rec && this.rec.abort(); } catch (e) {}
    if (this.onInterim) this.onInterim('');
  },
  resume() { this.paused = false; if (this.enabled) this.start(); },
  bargeEnabled() { return Store.get('bargeIn', true); },

  // Début / fin de parole de Jarvis
  startSpeaking() {
    if (!this.bargeEnabled()) return this.pause();
    this.discard(); this.speaking = true;
  },
  stopSpeaking() {
    if (this.paused) return this.resume();
    this.speaking = false; this.discard();
  },
  // Ce qui a été entendu jusqu'ici (écho de la voix de Jarvis) est compté comme « déjà traité ».
  // Si Chrome réutilise ensuite ces morceaux pour la phrase de Monsieur, newPart() la récupère entière.
  discard() {
    clearTimeout(this.timer); this.timer = null;
    for (let i = 0; i < this.cur.length; i++) if (this.cur[i]) this.base[i] = this.cur[i].t;
    this.pending = ''; this.carry = ''; this.dropPrefix = '';
    if (this.onInterim) this.onInterim('');
  }
};
