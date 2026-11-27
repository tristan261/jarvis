// Détection du double clap : Web Audio API, deux pics sonores courts et rapprochés.
const Clap = {
  ctx: null,
  analyser: null,
  buf: null,
  threshold: 0.35,     // réglable dans les réglages
  onDouble: null,      // callback
  onSingle: null,      // callback (pour le test dans les réglages)
  muted: false,        // ignoré quand Jarvis parle
  level: 0,
  ambient: 0.01,

  // Paramètres de détection
  MAX_CLAP_MS: 140,    // un clap est un pic bref
  MIN_GAP_MS: 120,     // écart minimum entre 2 claps
  MAX_GAP_MS: 800,     // écart maximum entre 2 claps

  async start(ctx) {
    this.threshold = Store.get('clapThreshold', 0.35);
    this.ctx = ctx;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
    });
    const src = ctx.createMediaStreamSource(stream);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    src.connect(this.analyser);
    this.buf = new Float32Array(this.analyser.fftSize);

    let inPeak = false, peakStart = 0, lastClap = 0, cooldownUntil = 0;
    setInterval(() => {
      this.analyser.getFloatTimeDomainData(this.buf);
      let peak = 0;
      for (let i = 0; i < this.buf.length; i++) { const a = Math.abs(this.buf[i]); if (a > peak) peak = a; }
      this.level = peak;
      HUD.micLevel = peak;
      const now = performance.now();
      if (!inPeak) this.ambient = this.ambient * 0.98 + peak * 0.02;  // bruit de fond moyen

      // Ignoré quand Jarvis parle ou quand la radio joue (les percussions ressemblent à des claps)
      if (this.muted || now < cooldownUntil || (window.Radio && Radio.isOn())) { inPeak = false; return; }
      const thr = Math.max(this.threshold, this.ambient * 4);

      if (!inPeak && peak > thr) { inPeak = true; peakStart = now; }
      else if (inPeak && peak < thr * 0.45) {
        inPeak = false;
        const dur = now - peakStart;
        if (dur <= this.MAX_CLAP_MS) {
          if (this.onSingle) this.onSingle();
          const gap = peakStart - lastClap;
          if (gap >= this.MIN_GAP_MS && gap <= this.MAX_GAP_MS) {
            lastClap = 0;
            cooldownUntil = now + 1500;
            if (this.onDouble) this.onDouble();
          } else lastClap = peakStart;
        }
      } else if (inPeak && now - peakStart > 400) {
        inPeak = false; // son trop long : parole, musique… pas un clap
        lastClap = 0;
      }
    }, 12);
    return true;
  },

  setThreshold(v) { this.threshold = v; Store.set('clapThreshold', v); }
};
