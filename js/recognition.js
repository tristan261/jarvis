// Oreilles de Jarvis : reconnaissance vocale de Chrome en français, écoute continue.
const Ears = {
  rec: null,
  enabled: false,
  paused: false,
  onFinal: null,     // (texte) => void
  onInterim: null,   // (texte) => void

  supported() { return !!(window.SpeechRecognition || window.webkitSpeechRecognition); },

  init() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return false;
    const rec = new SR();
    rec.lang = 'fr-FR';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        const txt = r[0].transcript.trim();
        if (r.isFinal) { if (txt && this.onFinal) this.onFinal(txt); }
        else interim += txt + ' ';
      }
      if (this.onInterim) this.onInterim(interim.trim());
    };
    rec.onstart = () => HUD.indicator('mic', true);
    rec.onend = () => {
      HUD.indicator('mic', false);
      // Chrome arrête l'écoute régulièrement : on relance automatiquement.
      if (this.enabled && !this.paused) setTimeout(() => this.start(), 300);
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

  start() {
    if (!this.rec) return;
    this.enabled = true;
    try { this.rec.start(); } catch (e) { /* déjà démarrée */ }
  },
  pause() { this.paused = true; try { this.rec && this.rec.abort(); } catch (e) {} if (this.onInterim) this.onInterim(''); },
  resume() { this.paused = false; if (this.enabled) this.start(); }
};
