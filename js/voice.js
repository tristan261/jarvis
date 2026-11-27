// Voix de Jarvis : speechSynthesis, voix française masculine si disponible.
const Voice = {
  voice: null,
  voices: [],
  speaking: false,
  rate: 1.0,
  soft: false,      // protocole nuit : voix plus douce

  init() {
    this.rate = Store.get('rate', 1.0);
    const pick = () => {
      this.voices = speechSynthesis.getVoices().filter((v) => v.lang && v.lang.toLowerCase().startsWith('fr'));
      const chosen = Store.get('voiceName', null);
      const male = /paul|thomas|henri|claude|nicolas|mathieu|daniel|guillaume|antoine|yves|gerard|gérard|remy|rémy|male|homme/i;
      this.voice =
        this.voices.find((v) => v.name === chosen) ||
        this.voices.find((v) => male.test(v.name)) ||
        this.voices.find((v) => /google/i.test(v.name)) ||
        this.voices[0] || null;
    };
    pick();
    speechSynthesis.onvoiceschanged = () => { pick(); if (window.Settings) Settings.fillVoices(); };
  },

  isMale() { return this.voice && /paul|thomas|henri|claude|nicolas|mathieu|daniel|guillaume|antoine|yves|gerard|gérard|remy|rémy|male|homme/i.test(this.voice.name); },

  // Découpe en phrases (Chrome coupe parfois les textes longs).
  chunks(text) {
    const parts = text.replace(/\s+/g, ' ').match(/[^.!?…;:]+[.!?…;:]*/g) || [text];
    const out = [];
    let cur = '';
    for (const p of parts) {
      if ((cur + p).length > 180 && cur) { out.push(cur.trim()); cur = p; } else cur += p;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  },

  speak(text) {
    return new Promise((resolve) => {
      if (!text) return resolve();
      speechSynthesis.cancel();
      const chunks = this.chunks(text);
      this.speaking = true;
      let done = false;
      const finish = () => { if (done) return; done = true; this.speaking = false; clearTimeout(safety); clearInterval(keep); resolve(); };
      // Sécurité : si Chrome ne déclenche jamais "onend"
      const safety = setTimeout(finish, text.length * 110 / this.rate + 4000);
      // Évite le blocage de Chrome sur les longues phrases
      const keep = setInterval(() => { if (speechSynthesis.speaking) { speechSynthesis.pause(); speechSynthesis.resume(); } }, 10000);
      chunks.forEach((c, i) => {
        const u = new SpeechSynthesisUtterance(c);
        u.lang = 'fr-FR';
        if (this.voice) u.voice = this.voice;
        u.rate = this.rate * (this.soft ? 0.88 : 1);
        u.volume = this.soft ? 0.55 : 1;
        // Si aucune voix masculine n'existe, on grave un peu la voix.
        u.pitch = (this.isMale() ? 0.9 : 0.7) - (this.soft ? 0.05 : 0);
        u.onboundary = () => { HUD.speakBump = 0.35; };
        if (i === chunks.length - 1) { u.onend = finish; u.onerror = finish; }
        speechSynthesis.speak(u);
      });
    });
  },

  stop() { speechSynthesis.cancel(); this.speaking = false; }
};
