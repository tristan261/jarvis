// Oreilles de Jarvis : reconnaissance vocale de Chrome en français, écoute continue.
// Réactivité : on n'attend pas que Chrome « finalise » la phrase. Dès 600 ms sans nouveau mot
// (résultats intermédiaires), on considère que Monsieur a fini de parler.
const Ears = {
  rec: null,
  enabled: false,
  paused: false,
  onFinal: null,     // (texte, tFinParole) => void
  onInterim: null,   // (texte) => void
  SILENCE_MS: 600,
  consumed: 0,       // résultats déjà transmis (index dans e.results)
  pending: '',       // phrase en cours (finale + intermédiaire)
  lastChange: 0,     // moment du dernier mot reçu ≈ fin de la parole
  timer: null,

  supported() { return !!(window.SpeechRecognition || window.webkitSpeechRecognition); },

  init() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return false;
    const rec = new SR();
    rec.lang = 'fr-FR';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onresult = (e) => this.handleResult(e.results, e.resultIndex);
    rec.onstart = () => { this.consumed = 0; HUD.indicator('mic', true); };
    rec.onend = () => {
      HUD.indicator('mic', false);
      this.flush();      // Chrome a coupé : on transmet ce qui était en cours
      this.consumed = 0;
      if (this.enabled && !this.paused) setTimeout(() => this.start(), 120);
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        this.enabled = false;
        HUD.indicator('mic', 'err');
        HUD.toast('Micro refusé : cliquez sur l’icône à gauche de l’adresse et autorisez le micro.', 8000);
      } else if (e.error === 'network') {
        HUD.toast('Reconnaissance vocale : connexion Internet requise.');
      }
    };
    this.rec = rec;
    return true;
  },

  // results : liste Chrome (chaque élément a isFinal et [0].transcript)
  handleResult(results) {
    if (this.paused) return;
    let text = '', allFinal = true;
    for (let i = this.consumed; i < results.length; i++) {
      text += results[i][0].transcript + ' ';
      if (!results[i].isFinal) allFinal = false;
    }
    text = text.replace(/\s+/g, ' ').trim();
    if (!text) return;
    if (text !== this.pending) { this.pending = text; this.lastChange = performance.now(); }
    this.pendingEnd = results.length;
    if (this.onInterim) this.onInterim(text);
    clearTimeout(this.timer);
    // Chrome a déjà finalisé : on transmet tout de suite. Sinon : 600 ms de silence.
    if (allFinal) this.flush();
    else this.timer = setTimeout(() => this.flush(), this.SILENCE_MS);
  },

  flush() {
    clearTimeout(this.timer);
    const text = this.pending;
    if (!text) return;
    this.consumed = this.pendingEnd || this.consumed;
    this.pending = '';
    if (this.onInterim) this.onInterim('');
    if (this.onFinal) this.onFinal(text, this.lastChange || performance.now());
  },

  start() {
    if (!this.rec) return;
    this.enabled = true;
    try { this.rec.start(); } catch (e) { /* déjà démarrée */ }
  },
  pause() {
    this.paused = true; clearTimeout(this.timer); this.pending = '';
    try { this.rec && this.rec.abort(); } catch (e) {}
    if (this.onInterim) this.onInterim('');
  },
  resume() { this.paused = false; if (this.enabled) this.start(); }
};
