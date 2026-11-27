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
      // Les voix installées sur le PC (localService) démarrent sans délai réseau : on les préfère.
      this.voice =
        this.voices.find((v) => v.name === chosen) ||
        this.voices.find((v) => male.test(v.name) && v.localService) ||
        this.voices.find((v) => male.test(v.name)) ||
        this.voices.find((v) => v.localService) ||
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

  // Préchauffage : une phrase muette charge le moteur vocal pour que la 1re vraie réponse parte sans délai
  warmup() {
    try {
      const u = new SpeechSynthesisUtterance('Prêt.');
      u.volume = 0; u.rate = 2; u.lang = 'fr-FR';
      if (this.voice) u.voice = this.voice;
      speechSynthesis.speak(u);
    } catch (e) {}
  },

  utter(text) {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'fr-FR';
    if (this.voice) u.voice = this.voice;
    u.rate = this.rate * (this.soft ? 0.88 : 1);
    u.volume = this.soft ? 0.55 : 1;
    u.pitch = (this.isMale() ? 0.9 : 0.7) - (this.soft ? 0.05 : 0);
    u.onboundary = () => { HUD.speakBump = 0.35; };
    return u;
  },

  // Lecture en flux : on ajoute les phrases au fur et à mesure qu'elles arrivent de Groq.
  //   const s = Voice.stream(onStart); s.push('Phrase 1.'); s.push('Phrase 2.'); await s.close();
  stream(onStart) {
    speechSynthesis.cancel();
    this.speaking = true;
    let pending = 0, closed = false, started = false, resolveAll, total = 0;
    const done = new Promise((r) => (resolveAll = r));
    const check = () => { if (closed && pending <= 0) { this.speaking = false; clearInterval(keep); clearTimeout(safety); resolveAll(); } };
    const keep = setInterval(() => { if (speechSynthesis.speaking) { speechSynthesis.pause(); speechSynthesis.resume(); } }, 10000);
    let safety = null;
    return {
      push: (text) => {
        text = (text || '').trim(); if (!text) return;
        total += text.length;
        this.chunks(text).forEach((c) => {
          const u = this.utter(c);
          pending++;
          let ended = false;
          const end = () => { if (ended) return; ended = true; pending--; check(); };
          u.onstart = () => { if (!started) { started = true; onStart && onStart(); } };
          u.onend = end; u.onerror = end;
          speechSynthesis.speak(u);
        });
      },
      close: () => {
        closed = true;
        // Sécurité si Chrome ne déclenche jamais « onend »
        safety = setTimeout(() => { pending = 0; check(); }, total * 110 / this.rate + 4000);
        check();
        return done;
      },
      started: () => started
    };
  },

  speak(text, onStart) {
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
        const u = this.utter(c);
        if (i === 0 && onStart) u.onstart = onStart;
        if (i === chunks.length - 1) { u.onend = finish; u.onerror = finish; }
        speechSynthesis.speak(u);
      });
    });
  },

  stop() { speechSynthesis.cancel(); this.speaking = false; }
};
