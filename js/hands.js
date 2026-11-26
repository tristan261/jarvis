// Contrôle à la main : MediaPipe Hands via la webcam.
// Pincer (pouce + index) au-dessus d'un panneau pour l'attraper, bouger, relâcher pour le poser.
// Pincer sur un bouton = cliquer.
const HandControl = {
  CDN: 'https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/',
  enabled: false,
  hands: null,
  stream: null,
  sending: false,
  target: { x: innerWidth / 2, y: innerHeight / 2 },
  cursor: { x: innerWidth / 2, y: innerHeight / 2 },
  pinching: false,
  pinchFrames: 0,
  grabbed: null,
  offset: { x: 0, y: 0 },
  lastSeen: 0,
  hoverPanel: null,
  hoverBtn: null,

  loadScript(src) {
    return new Promise((res, rej) => {
      if (document.querySelector(`script[src="${src}"]`)) return res();
      const s = document.createElement('script');
      s.src = src; s.crossOrigin = 'anonymous'; s.onload = res; s.onerror = () => rej(new Error('Chargement de MediaPipe impossible'));
      document.head.appendChild(s);
    });
  },

  async start() {
    if (this.enabled) return;
    await this.loadScript(this.CDN + 'hands.js');
    this.video = $('#cam');
    this.canvas = $('#cam-canvas');
    this.cctx = this.canvas.getContext('2d');
    this.stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: 'user' } });
    this.video.srcObject = this.stream;
    await this.video.play();

    if (!this.hands) {
      this.hands = new window.Hands({ locateFile: (f) => this.CDN + f });
      this.hands.setOptions({ maxNumHands: 1, modelComplexity: 1, minDetectionConfidence: 0.6, minTrackingConfidence: 0.5 });
      this.hands.onResults((r) => this.onResults(r));
    }
    this.enabled = true;
    $('#hand-preview').classList.remove('hidden');
    $('#hand-cursor').classList.remove('hidden');
    HUD.indicator('cam', true);
    this.detectLoop();
    this.renderLoop();
  },

  stop() {
    this.enabled = false;
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.release();
    $('#hand-preview').classList.add('hidden');
    $('#hand-cursor').classList.add('hidden');
    HUD.indicator('cam', false);
  },

  detectLoop() {
    const step = async () => {
      if (!this.enabled) return;
      if (this.video.readyState >= 2 && !this.sending) {
        this.sending = true;
        try { await this.hands.send({ image: this.video }); } catch (e) { console.warn(e); }
        this.sending = false;
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  },

  onResults(r) {
    const c = this.cctx, W = this.canvas.width, H = this.canvas.height;
    c.clearRect(0, 0, W, H);
    const lm = r.multiHandLandmarks && r.multiHandLandmarks[0];
    if (!lm) return;
    this.lastSeen = performance.now();

    // Dessin du squelette de la main dans l'aperçu
    c.strokeStyle = 'rgba(63,224,255,.9)'; c.lineWidth = 2;
    const C = window.HAND_CONNECTIONS || [];
    C.forEach(([a, b]) => { c.beginPath(); c.moveTo(lm[a].x * W, lm[a].y * H); c.lineTo(lm[b].x * W, lm[b].y * H); c.stroke(); });
    c.fillStyle = '#fff';
    lm.forEach((p) => { c.beginPath(); c.arc(p.x * W, p.y * H, 2.5, 0, 7); c.fill(); });

    // Position : milieu pouce/index, image en miroir, zone centrale agrandie à tout l'écran
    const mx = 1 - (lm[4].x + lm[8].x) / 2;
    const my = (lm[4].y + lm[8].y) / 2;
    const M = 0.15;
    this.target.x = clamp((mx - M) / (1 - 2 * M), 0, 1) * innerWidth;
    this.target.y = clamp((my - M) / (1 - 2 * M), 0, 1) * innerHeight;

    // Pincement : distance pouce-index rapportée à la taille de la main (avec hystérésis)
    const d = (a, b) => Math.hypot(lm[a].x - lm[b].x, lm[a].y - lm[b].y);
    const ratio = d(4, 8) / (d(0, 9) || 1);
    const want = this.pinching ? ratio < 0.42 : ratio < 0.26;
    if (want !== this.pinching) {
      this.pinchFrames++;
      if (this.pinchFrames >= 2) { this.pinchFrames = 0; want ? this.pinchStart() : this.release(); }
    } else this.pinchFrames = 0;
  },

  elementAtCursor() {
    return document.elementFromPoint(this.cursor.x, this.cursor.y);
  },

  pinchStart() {
    this.pinching = true;
    $('#hand-cursor').classList.add('pinch');
    const el = this.elementAtCursor();
    if (!el) return;
    const btn = el.closest('button');
    const panel = el.closest('.panel');
    if (btn && !btn.closest('.panel-head')) { btn.click(); Sound.chirp(); return; }
    if (panel) {
      const r = panel.getBoundingClientRect();
      this.offset = { x: this.cursor.x - r.left, y: this.cursor.y - r.top };
      this.grabbed = panel;
      Panels.grab(panel);
      Sound.chirp();
    }
  },

  release() {
    this.pinching = false;
    const cur = $('#hand-cursor'); if (cur) cur.classList.remove('pinch');
    if (this.grabbed) { Panels.release(this.grabbed); this.grabbed = null; }
  },

  // Boucle d'affichage : lissage du curseur pour un mouvement fluide
  renderLoop() {
    const cur = $('#hand-cursor');
    const step = () => {
      if (!this.enabled) return;
      const dx = this.target.x - this.cursor.x, dy = this.target.y - this.cursor.y;
      const dist = Math.hypot(dx, dy);
      // Lissage adaptatif : doux pour les petits tremblements, rapide pour les grands gestes
      const a = clamp(0.12 + dist / 600, 0.12, 0.55);
      this.cursor.x += dx * a; this.cursor.y += dy * a;
      cur.style.transform = `translate(${this.cursor.x}px, ${this.cursor.y}px)`;

      const lost = performance.now() - this.lastSeen > 400;
      cur.classList.toggle('lost', lost);
      if (lost && this.pinching) this.release();

      if (this.grabbed) {
        Panels.moveTo(this.grabbed, this.cursor.x - this.offset.x, this.cursor.y - this.offset.y);
      } else if (!lost) {
        const el = this.elementAtCursor();
        const panel = el && el.closest('.panel');
        const btn = el && el.closest('.panel button');
        if (panel !== this.hoverPanel) { this.hoverPanel && this.hoverPanel.classList.remove('hover'); panel && panel.classList.add('hover'); this.hoverPanel = panel; }
        if (btn !== this.hoverBtn) { this.hoverBtn && this.hoverBtn.classList.remove('hand-hover'); btn && btn.classList.add('hand-hover'); this.hoverBtn = btn; }
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
};
