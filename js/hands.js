// Contrôle à la main (MediaPipe Hand Landmarker, jusqu'à 2 mains).
//  • Réticule holographique sur l'index + squelette de la main en trait cyan
//  • Pointer l'index 1 s sur un bouton du dock / du menu radial = clic ; pincer = clic
//  • Pincer un panneau = l'attraper (contour doré), relâcher = le poser, lancer vers le bord = le fermer
//  • Deux mains pincées qu'on écarte = agrandir le panneau
//  • Main ouverte immobile 1 s = menu radial ; poing fermé = Jarvis se tait ; balayage = panneau suivant / précédent
// Filtre One Euro : lisse fort à l'arrêt (pas de tremblement), presque pas en mouvement (pas de traînée).
// Il fournit aussi la vitesse filtrée, utilisée pour prédire la position entre deux détections.
class OneEuro {
  constructor(minCutoff = 1.2, beta = 0.015, dCutoff = 1.0) { this.minCutoff = minCutoff; this.beta = beta; this.dCutoff = dCutoff; this.x = null; this.dx = 0; this.t = 0; }
  static alpha(cutoff, dt) { const tau = 1 / (2 * Math.PI * cutoff); return 1 / (1 + tau / dt); }
  filter(value, tMs) {
    if (this.x === null) { this.x = value; this.t = tMs; return value; }
    const dt = Math.max(1e-3, (tMs - this.t) / 1000); this.t = tMs;
    const rawDx = (value - this.x) / dt;
    this.dx += OneEuro.alpha(this.dCutoff, dt) * (rawDx - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += OneEuro.alpha(cutoff, dt) * (value - this.x);
    return this.x;
  }
}

const HandControl = {
  MODEL: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
  MODEL_LITE: new URL('models/hand_landmarker_lite.task', location.href).href,   // mode Performance (2,5× plus léger)
  DETECT_MS: 33,       // mode normal : ~30 analyses/s
  PERF_DETECT_MS: 55,  // mode Performance : ~18 analyses/s (le curseur reste à 60 i/s grâce à la prédiction)
  PREDICT: 0.8,        // part de la vitesse utilisée pour anticiper (0 = aucune prédiction)
  SCAN_MS: 500,        // aucune main depuis 3 s : simple balayage 2 fois par seconde
  IDLE_AFTER_MS: 3000,
  PERF_THRESHOLD: 25,  // sous 25 analyses/s possibles → mode Performance automatique
  perf: false, benchRate: null, model: 'full', numHands: 2,
  lastHandAt: 0, rate: 0, lastMs: 0, _count: 0, _countT: 0,
  CONN: [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]],
  DWELL_MS: 1000,
  OPEN_HOLD_MS: 1000,
  enabled: false,
  hands: null,
  sending: false,
  states: {},          // une entrée par main ('Left' / 'Right')
  gestureText: '',

  async start() {
    if (this.enabled) return;
    this.video = await Cam.acquire('hands');
    if (!this.worker && !this.hands) {
      // 1er choix : analyse dans un Web Worker (fluidité maximale) ; sinon dans la page
      const ok = await this.startWorker().catch((e) => { console.warn('Worker main :', e); return false; });
      if (!ok) this.hands = await this.createLandmarker(false);
    }
    this.applyPerf();
    this.preview = $('#cam-canvas'); this.pctx = this.preview.getContext('2d');
    this.overlay = $('#hand-overlay'); this.octx = this.overlay.getContext('2d');
    this.resize(); window.addEventListener('resize', () => this.resize());
    this.enabled = true;
    this._countT = performance.now(); this.lastHandAt = performance.now();
    $('#hand-preview').classList.toggle('hidden', this.perf);
    $('#gesture-ind').classList.remove('hidden');
    HUD.indicator('cam', true);
    this.detectLoop();
    this.renderLoop();
  },

  stop() {
    this.enabled = false;
    Object.values(this.states).forEach((st) => this.dropHand(st));
    this.states = {};
    Cam.release('hands');
    this.octx && this.octx.clearRect(0, 0, this.overlay.width, this.overlay.height);
    $('#hand-preview').classList.add('hidden');
    $('#gesture-ind').classList.add('hidden');
    HUD.indicator('cam', false);
  },

  resize() {
    const dpr = window.devicePixelRatio || 1;
    this.dpr = dpr;
    this.overlay.width = innerWidth * dpr; this.overlay.height = innerHeight * dpr;
  },

  async createLandmarker(cpu) {
    const { HandLandmarker } = await MP.load();
    return MP.create(HandLandmarker, {
      baseOptions: { modelAssetPath: this.MODEL }, runningMode: 'VIDEO', numHands: 2,
      minHandDetectionConfidence: 0.6, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5
    }, cpu);
  },

  // Quelques vraies images de la caméra pour chronométrer l'analyse sur CET appareil
  async grabFrames(n, width) {
    const v = this.video, out = [];
    for (let i = 0; i < 40 && !v.videoWidth; i++) await new Promise((r) => setTimeout(r, 50));
    for (let i = 0; i < n; i++) {
      out.push(await createImageBitmap(v, { resizeWidth: width, resizeHeight: Math.round(width * v.videoHeight / v.videoWidth) || Math.round(width * 0.75), resizeQuality: 'low' }));
      await new Promise((r) => setTimeout(r, 40));
    }
    return out;
  },

  setting() { return Store.get('perfMode', 'auto'); },   // auto | on | off

  async startWorker() {
    const forced = this.setting() === 'on';
    const frames = await this.grabFrames(6, forced ? 256 : 640);
    return new Promise((resolve, reject) => {
      const w = new Worker('js/hand-worker.js');
      const to = setTimeout(() => { w.terminate(); reject(new Error('délai dépassé')); }, 40000);
      w.onerror = (e) => { clearTimeout(to); w.terminate(); reject(new Error(e.message || 'erreur worker')); };
      w.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'ready') {
          clearTimeout(to);
          this.worker = w; this.workerBusy = false; this.delegate = m.delegate;
          this.model = forced ? 'lite' : 'full'; this.numHands = forced ? 1 : 2;
          const best = Math.min(m.cpuMs || Infinity, m.gpuMs || Infinity);
          // Débit possible : le détecteur ne peut pas aller plus vite que son temps d'analyse
          this.benchRate = Math.min(30, 1000 / Math.max(best, 1));
          this.bench = { cpuMs: m.cpuMs, gpuMs: m.gpuMs };
          console.info(`Main : ${m.delegate} retenu (CPU ${m.cpuMs && m.cpuMs.toFixed(1)} ms, GPU ${m.gpuMs ? m.gpuMs.toFixed(1) + ' ms' : 'indisponible'}) → ${this.benchRate.toFixed(1)} analyses/s possibles`);
          w.onmessage = (ev) => this.onWorker(ev.data);
          resolve(true);
        } else if (m.type === 'error') { clearTimeout(to); w.terminate(); reject(new Error(m.message)); }
      };
      w.postMessage({ type: 'init', model: forced ? this.MODEL_LITE : this.MODEL, numHands: forced ? 1 : 2, bitmaps: frames }, frames);
    });
  },

  onWorker(m) {
    if (m.type === 'error') { console.warn('Worker main :', m.message); this.workerBusy = false; return; }
    if (m.type !== 'result') return;
    this.workerBusy = false;
    this.lastMs = m.ms;
    this.onResults({ multiHandLandmarks: m.landmarks, multiHandedness: m.handedness.map((label) => ({ label })) });
  },

  // Active ou non le mode Performance selon le réglage (auto / forcé / jamais) et la mesure
  applyPerf() {
    const set = this.setting();
    const perf = set === 'on' || (set === 'auto' && this.benchRate !== null && this.benchRate < this.PERF_THRESHOLD);
    this.perf = perf;
    document.body.classList.toggle('perf', perf);
    $('#hand-preview').classList.toggle('hidden', perf || !this.enabled);
    const want = perf ? 'lite' : 'full';
    if (this.worker && this.model !== want) {
      this.model = want; this.numHands = perf ? 1 : 2;
      this.worker.postMessage({ type: 'model', model: perf ? this.MODEL_LITE : this.MODEL, numHands: this.numHands });
    }
  },

  setHands(n) {
    if (!this.worker || this.numHands === n) return;
    this.numHands = n;
    this.worker.postMessage({ type: 'hands', n });
  },

  // Si le GPU s'avère lent (pilote bloqué, carte faible), on bascule une fois sur le processeur
  async checkSpeed(ms) {
    if (this.hands._delegate !== 'GPU' || this._switched) return;
    (this._times = this._times || []).push(ms);
    if (this._times.length < 40) return;
    const avg = this._times.slice(10).reduce((a, b) => a + b, 0) / (this._times.length - 10);
    this._times = [];
    if (avg > 28) { this._switched = true; const old = this.hands; this.hands = await this.createLandmarker(true); old.close(); console.info('Main : bascule sur le processeur (' + Math.round(avg) + ' ms/analyse sur GPU)'); }
  },

  detectLoop() {
    // Planificateur : vise la cadence exacte (un simple « intervalle écoulé ? » tombe toujours sur
    // la 4e image d'écran pour 55 ms, soit 15/s au lieu de 18/s)
    let lastT = 0, nextT = 0, lastVideoTime = -1;
    const step = (now) => {
      if (!this.enabled) return;
      // Aucune main depuis 3 s → simple balayage 2×/s ; onglet caché → rien du tout
      this.idle = now - this.lastHandAt > this.IDLE_AFTER_MS;
      const interval = this.idle ? this.SCAN_MS : this.perf ? this.PERF_DETECT_MS : this.DETECT_MS;
      if (!document.hidden && this.video.readyState >= 2 && now >= nextT - 6 && this.video.currentTime !== lastVideoTime) {
        nextT = Math.max(nextT + interval, now - interval / 2); if (nextT < now) nextT = now + interval / 2;
        lastT = now; lastVideoTime = this.video.currentTime;
        if (this.worker) {
          if (!this.workerBusy) {
            this.workerBusy = true;
            const w = this.perf ? 256 : 640;   // mode Performance : petites images
            createImageBitmap(this.video, { resizeWidth: w, resizeHeight: Math.round(w * this.video.videoHeight / this.video.videoWidth) || Math.round(w * 0.5625), resizeQuality: 'low' }).then((bitmap) => this.worker.postMessage({ type: 'frame', bitmap, ts: now }, [bitmap]))
              .catch(() => { this.workerBusy = false; });
          }
        } else try {
          const t0 = performance.now();
          const r = this.hands.detectForVideo(this.video, now);
          this.lastMs = performance.now() - t0;
          this.checkSpeed(this.lastMs);
          this.onResults({ multiHandLandmarks: r.landmarks, multiHandedness: (r.handedness || []).map((h) => ({ label: h[0] && h[0].categoryName })) });
        } catch (e) { console.warn(e); }
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  },

  // Coordonnées caméra (0..1) → écran. En mode AR : alignées sur l'image plein écran (la main réelle).
  // Sinon : la zone centrale de la caméra couvre tout l'écran (moins de grands gestes).
  toScreen(p) {
    const W = innerWidth, H = innerHeight;
    const mx = 1 - p.x;
    if (View.current === 'ar' && this.video.videoWidth) {
      const vw = this.video.videoWidth, vh = this.video.videoHeight;
      const k = Math.max(W / vw, H / vh);
      return { x: (W - vw * k) / 2 + mx * vw * k, y: (H - vh * k) / 2 + p.y * vh * k };
    }
    const M = 0.13;
    return { x: clamp((mx - M) / (1 - 2 * M), -0.05, 1.05) * W, y: clamp((p.y - M) / (1 - 2 * M), -0.05, 1.05) * H };
  },

  newState(id) {
    const el = document.createElement('div');
    el.className = 'reticle';
    el.innerHTML = '<div class="rx"></div><div class="ry"></div><div class="rt"></div><div class="rd"></div>';
    $('#cursors').appendChild(el);
    return {
      id, el, lm: null, pts: null, cursor: null, target: { x: 0, y: 0 }, lastSeen: 0,
      pinching: false, pinchFrames: 0, grabbed: null, offset: null, scaling: null,
      hoverEl: null, dwellEl: null, dwellStart: 0,
      gesture: 'point', openSince: 0, openAnchor: null, openFired: false, fistFrames: 0, fistFired: false,
      trail: [], lastSwipe: 0
    };
  },

  dropHand(st) {
    if (st.pinching) this.pinchEnd(st);
    this.setDwell(st, null);
    if (st.hoverEl) st.hoverEl.classList.remove('hand-hover', 'hover');
    st.el.remove();
  },

  // ---------- Analyse d'une image ----------
  onResults(r) {
    const W = this.preview.width, H = this.preview.height, c = this.pctx;
    c.clearRect(0, 0, W, H);
    const now = performance.now();
    // Analyses par seconde (affichées dans le chrono de debug)
    this._count++;
    if (now - this._countT >= 1000) { this.rate = this._count * 1000 / (now - this._countT); this._count = 0; this._countT = now; }
    if (r.multiHandLandmarks && r.multiHandLandmarks.length) this.lastHandAt = now;
    (r.multiHandLandmarks || []).forEach((lm, i) => {
      const label = (r.multiHandedness && r.multiHandedness[i] && r.multiHandedness[i].label) || 'H' + i;
      const id = this.states[label] && this.states[label].lastSeen === now ? label + i : label;
      const st = this.states[id] || (this.states[id] = this.newState(id));
      st.lm = lm; st.lastSeen = now;
      // Aperçu miniature (pas en mode Performance)
      if (!this.perf) {
        c.strokeStyle = 'rgba(63,224,255,.9)'; c.lineWidth = 1.5;
        this.CONN.forEach(([a, b]) => { c.beginPath(); c.moveTo(lm[a].x * W, lm[a].y * H); c.lineTo(lm[b].x * W, lm[b].y * H); c.stroke(); });
      }
      this.analyse(st, now);
    });
  },

  classify(lm) {
    const d = (a, b) => Math.hypot(lm[a].x - lm[b].x, lm[a].y - lm[b].y);
    const size = d(0, 9) || 1;
    const ext = (tip, pip) => d(0, tip) > d(0, pip) * 1.12;
    const curled = (tip, pip) => d(0, tip) < d(0, pip) * 1.0;
    const fingers = [[8, 6], [12, 10], [16, 14], [20, 18]];
    const nExt = fingers.filter(([a, b]) => ext(a, b)).length;
    const nCurl = fingers.filter(([a, b]) => curled(a, b)).length;
    const thumbOut = d(4, 5) > size * 0.45;
    return { pinchRatio: d(4, 8) / size, open: nExt === 4 && thumbOut, fist: nCurl === 4, size };
  },

  analyse(st, now) {
    const lm = st.lm;
    const g = this.classify(lm);
    const raw = this.toScreen(lm[8]);
    if (!st.fx) { st.fx = new OneEuro(); st.fy = new OneEuro(); }
    st.target = { x: st.fx.filter(raw.x, now), y: st.fy.filter(raw.y, now) };
    st.vel = { x: st.fx.dx, y: st.fy.dx };     // px/s, filtrée
    st.tDet = now;
    st.raw = raw;
    if (!st.cursor) st.cursor = { ...st.target };

    // Pincement avec hystérésis (jamais quand le poing est fermé)
    const want = st.pinching ? g.pinchRatio < 0.45 : (g.pinchRatio < 0.27 && !g.fist);
    if (want !== st.pinching) {
      if (++st.pinchFrames >= 2) { st.pinchFrames = 0; want ? this.pinchStart(st) : this.pinchEnd(st); }
    } else st.pinchFrames = 0;

    const wrist = this.toScreen(lm[0]);
    const palm = this.toScreen(lm[9]);

    // Poing fermé → Jarvis se tait
    if (g.fist && !st.pinching) {
      st.fistFrames++;
      if (st.fistFrames >= 5 && !st.fistFired) { st.fistFired = true; this.onFist(); }
    } else { st.fistFrames = 0; st.fistFired = false; }

    // Balayage gauche / droite (main non pincée, rapide, horizontal)
    st.trail.push({ x: wrist.x, y: wrist.y, t: now });
    while (st.trail.length && now - st.trail[0].t > 320) st.trail.shift();
    if (!st.pinching && !g.fist && st.trail.length > 3 && now - st.lastSwipe > 900 && !Radial.isOpen) {
      const a = st.trail[0], b = st.trail[st.trail.length - 1];
      const dx = b.x - a.x, dy = b.y - a.y;
      if (Math.abs(dx) > innerWidth * 0.28 && Math.abs(dy) < Math.abs(dx) * 0.5) {
        st.lastSwipe = now; st.trail = []; st.openSince = 0;
        this.showGesture(dx < 0 ? '👈 BALAYAGE GAUCHE' : '👉 BALAYAGE DROITE');
        if (View.current !== 'sleep') Panels.cycle(dx < 0 ? 1 : -1);
        return;
      }
    }

    // Main ouverte immobile 1 s → menu radial (ou réveil si en veille)
    if (g.open && !st.pinching) {
      if (!st.openSince || !st.openAnchor || Math.hypot(palm.x - st.openAnchor.x, palm.y - st.openAnchor.y) > 70) {
        st.openSince = now; st.openAnchor = palm; st.openFired = false;
      }
      st.openProgress = clamp((now - st.openSince) / this.OPEN_HOLD_MS, 0, 1);
      if (st.openProgress >= 1 && !st.openFired) { st.openFired = true; this.onOpenHand(st, palm); }
    } else { st.openSince = 0; st.openProgress = 0; if (!g.open) st.openFired = false; }

    st.gesture = st.pinching ? (st.grabbed ? 'grab' : st.scaling ? 'scale' : 'pinch') : g.fist ? 'fist' : g.open ? 'open' : 'point';
  },

  // ---------- Événements ----------
  onFist() {
    this.showGesture('✊ POING : SILENCE');
    Radial.close();
    if (Voice.speaking || Jarvis.queue.length) Jarvis.hush();
  },

  onOpenHand(st, palm) {
    if (View.current === 'sleep') { this.showGesture('✋ RÉVEIL'); Jarvis.wake(); return; }
    if (Radial.isOpen) return;
    this.showGesture('✋ MENU');
    Radial.open(palm.x, palm.y);
  },

  elementAt(x, y) { return document.elementFromPoint(x, y); },

  pinchStart(st) {
    st.pinching = true;
    st.el.classList.add('pinch');
    const { x, y } = st.cursor;
    const el = this.elementAt(x, y);
    // Deuxième main pincée pendant qu'un panneau est tenu → agrandissement
    const holder = Object.values(this.states).find((o) => o !== st && o.grabbed);
    if (holder) {
      st.scaling = holder.grabbed;
      st.scaleBase = { d: Math.hypot(x - holder.cursor.x, y - holder.cursor.y) || 1, s: Panels.scaleOf(holder.grabbed), holder };
      this.showGesture('🤏🤏 AGRANDIR');
      return;
    }
    if (!el) return;
    const radialItem = el.closest('.radial-item');
    if (radialItem) { radialItem.click(); return; }
    const btn = el.closest('button, a, input[type=checkbox], label');
    if (btn && !btn.closest('.panel-head') || (btn && btn.classList.contains('ph-close'))) { btn.click(); Sound.blip(1100); this.showGesture('🤏 CLIC'); return; }
    const panel = el.closest('.panel');
    if (panel) {
      const r = panel.getBoundingClientRect();
      st.offset = { x: x - r.left, y: y - r.top };
      st.grabbed = panel;
      Panels.grab(panel);
      this.showGesture('🤏 PANNEAU SAISI');
    }
  },

  pinchEnd(st) {
    st.pinching = false;
    st.el.classList.remove('pinch');
    if (st.scaling) { Panels.savePos(st.scaling); st.scaling = null; }
    if (st.grabbed) {
      // si une autre main agrandissait ce panneau, elle arrête
      Object.values(this.states).forEach((o) => { if (o.scaling === st.grabbed) o.scaling = null; });
      Panels.release(st.grabbed); st.grabbed = null;
    }
  },

  setDwell(st, el) {
    if (st.dwellEl === el) return;
    if (st.dwellEl) st.dwellEl.style.setProperty('--p', 0);
    st.dwellEl = el; st.dwellStart = performance.now();
  },

  showGesture(text) {
    const g = $('#gesture-ind');
    g.innerHTML = `<div></div><div class="gp"></div>`;
    g.firstChild.textContent = text;
    clearTimeout(this._gt);
    this._gt = setTimeout(() => (this.gestureText = ''), 1400);
    this.gestureText = text;
  },

  // ---------- Boucle d'affichage (60 i/s) : lissage, squelette, survol, déplacement ----------
  renderLoop() {
    const step = () => {
      if (!this.enabled) return;
      const now = performance.now();
      const c = this.octx, dpr = this.dpr;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, innerWidth, innerHeight);
      if (!this._colorT || now - this._colorT > 1000) { this._colorT = now; this._color = getComputedStyle(document.body).getPropertyValue('--cyan').trim() || '#3fe0ff'; }
      const color = this._color;
      let mainGesture = null;

      for (const id of Object.keys(this.states)) {
        const st = this.states[id];
        if (now - st.lastSeen > 450) { this.dropHand(st); delete this.states[id]; continue; }
        const sleeping = View.current === 'sleep' || View.current === 'setup';

        // Curseur à 60 i/s : position filtrée (One Euro) + légère prédiction du mouvement depuis la
        // dernière détection, puis petit fondu pour éviter tout à-coup entre deux détections.
        const detInterval = this.perf ? this.PERF_DETECT_MS : this.DETECT_MS;
        const horizon = Math.min((now - st.tDet) / 1000, (detInterval * 1.5) / 1000, 0.09);
        const px = st.target.x + st.vel.x * horizon * this.PREDICT, py = st.target.y + st.vel.y * horizon * this.PREDICT;
        st.cursor.x += (px - st.cursor.x) * 0.55; st.cursor.y += (py - st.cursor.y) * 0.55;
        st.el.style.transform = `translate(${st.cursor.x}px, ${st.cursor.y}px)`;
        st.el.style.display = sleeping ? 'none' : '';
        st.el.classList.toggle('lost', now - st.lastSeen > 200);

        // Mode Performance : pas de squelette, seul le réticule (et l'anneau « main ouverte »)
        if (this.perf) {
          if (st.openProgress > 0 && st.openProgress < 1) {
            const pc = this.toScreen(st.lm[9]);
            c.strokeStyle = '#ffc845'; c.lineWidth = 3;
            c.beginPath(); c.arc(pc.x, pc.y, 46, -Math.PI / 2, -Math.PI / 2 + st.openProgress * Math.PI * 2); c.stroke();
          }
          if (sleeping) continue;
        } else {
        // Squelette lissé en trait fin
        const targets = st.lm.map((p) => this.toScreen(p));
        if (!st.pts) st.pts = targets.map((p) => ({ ...p }));
        st.pts.forEach((p, i) => { p.x += (targets[i].x - p.x) * 0.5; p.y += (targets[i].y - p.y) * 0.5; });
        c.globalAlpha = sleeping ? 0.25 : 0.85;
        c.beginPath();
        this.CONN.forEach(([i, j]) => { c.moveTo(st.pts[i].x, st.pts[i].y); c.lineTo(st.pts[j].x, st.pts[j].y); });
        c.strokeStyle = color; c.globalAlpha = (sleeping ? 0.25 : 0.85) * 0.3; c.lineWidth = 5; c.stroke();   // halo
        c.globalAlpha = sleeping ? 0.25 : 0.9; c.lineWidth = 1.2; c.stroke();                                 // trait fin
        c.fillStyle = '#fff';
        st.pts.forEach((p) => { c.beginPath(); c.arc(p.x, p.y, 2.2, 0, 6.3); c.fill(); });
        // Anneau de progression « main ouverte »
        if (st.openProgress > 0 && st.openProgress < 1) {
          const pc = st.pts[9];
          c.strokeStyle = '#ffc845'; c.lineWidth = 3;
          c.beginPath(); c.arc(pc.x, pc.y, 46, -Math.PI / 2, -Math.PI / 2 + st.openProgress * Math.PI * 2); c.stroke();
        }
        c.globalAlpha = 1;
        if (sleeping) continue;
        }

        // Panneau tenu
        if (st.grabbed && !Object.values(this.states).some((o) => o.scaling === st.grabbed)) {
          Panels.moveTo(st.grabbed, st.cursor.x - st.offset.x, st.cursor.y - st.offset.y, true);
        }
        // Agrandissement à deux mains
        if (st.scaling && st.scaleBase.holder.cursor) {
          const h = st.scaleBase.holder;
          const d = Math.hypot(st.cursor.x - h.cursor.x, st.cursor.y - h.cursor.y);
          Panels.setScale(st.scaling, st.scaleBase.s * d / st.scaleBase.d);
        }

        // Survol + pointage 1 s (dock et menu radial)
        if (!st.pinching) {
          const el = this.elementAt(st.cursor.x, st.cursor.y);
          const hov = el && (el.closest('.radial-item, .dock-btn, .panel button') || el.closest('.panel'));
          if (hov !== st.hoverEl) {
            if (st.hoverEl) st.hoverEl.classList.remove('hand-hover', 'hover');
            if (hov) hov.classList.add(hov.classList.contains('panel') ? 'hover' : 'hand-hover');
            st.hoverEl = hov;
          }
          const dwellable = hov && hov.dataset && hov.dataset.dwell ? hov : null;
          this.setDwell(st, dwellable);
          if (dwellable && st.gesture === 'point') {
            const p = clamp((now - st.dwellStart) / this.DWELL_MS, 0, 1);
            dwellable.style.setProperty('--p', p.toFixed(3));
            if (p >= 1) { dwellable.style.setProperty('--p', 0); st.dwellStart = now + 600; Sound.blip(1250); dwellable.click(); }
          } else if (dwellable) { st.dwellStart = now; dwellable.style.setProperty('--p', 0); }
        } else this.setDwell(st, null);

        mainGesture = mainGesture || st;
      }

      // Indicateur de geste
      const gi = $('#gesture-ind');
      if (!this.gestureText) {
        const names = { point: '☝️ POINTEUR', pinch: '🤏 PINCEMENT', grab: '🤏 PANNEAU SAISI', scale: '🤏🤏 AGRANDIR', fist: '✊ POING', open: '✋ MAIN OUVERTE' };
        const txt = mainGesture ? names[mainGesture.gesture] : 'AUCUNE MAIN';
        if (gi.dataset.t !== txt) { gi.dataset.t = txt; gi.innerHTML = '<div></div><div class="gp"></div>'; gi.firstChild.textContent = txt; }
        const gp = gi.querySelector('.gp');
        if (gp) gp.style.width = mainGesture && mainGesture.openProgress ? (mainGesture.openProgress * 100) + '%' : (mainGesture && mainGesture.dwellEl ? (parseFloat(mainGesture.dwellEl.style.getPropertyValue('--p')) || 0) * 100 + '%' : '0');
      } else gi.dataset.t = '';

      // Mode Performance : 1 seule main détectée, 2 seulement quand un panneau est tenu (pour l'agrandir)
      if (this.perf) this.setHands(Object.values(this.states).some((o) => o.grabbed) ? 2 : 1);
      Radial.tick(now, Object.keys(this.states).length > 0);
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
};

// ---------- Menu radial ----------
const Radial = {
  isOpen: false,
  openedAt: 0,
  lastHand: 0,
  ITEMS: [
    { icon: 'weather', label: 'Météo', panel: 'panel-weather' },
    { icon: 'notes', label: 'Notes', panel: 'panel-notes' },
    { icon: 'tasks', label: 'Tâches', panel: 'panel-tasks' },
    { icon: 'timer', label: 'Minuteur', panel: 'panel-timer' },
    { icon: 'music', label: 'Musique', panel: 'panel-player' },
    { icon: 'search', label: 'Recherche', panel: 'panel-search' },
    { icon: 'mic', label: 'Écouter', run: () => { Jarvis.goActive(); Sound.chirp(); HUD.toast('Je vous écoute, Monsieur.', 1500); } },
    { icon: 'ar', label: 'Mode AR', run: () => (View.current === 'ar' ? View.exitAR() : View.enterAR().catch((e) => HUD.toast(errorSpeech(e)))) },
    { icon: 'help', label: 'Aide', panel: 'panel-help' },
    { icon: 'power', label: 'Veille', run: () => Jarvis.deactivate() }
  ],
  open(x, y) {
    const R = 125;
    x = clamp(x, R + 40, innerWidth - R - 40); y = clamp(y, R + 90, innerHeight - R - 40);
    const root = $('#radial');
    root.className = ''; root.innerHTML = `<div class="hub" style="left:${x}px;top:${y}px"></div>`;
    this.ITEMS.forEach((it, i) => {
      const ang = -Math.PI / 2 + i * (2 * Math.PI / this.ITEMS.length);
      const ix = x + Math.cos(ang) * R, iy = y + Math.sin(ang) * R;
      const b = document.createElement('button');
      b.className = 'radial-item'; b.dataset.dwell = '1';
      b.style.left = ix + 'px'; b.style.top = iy + 'px';
      b.style.setProperty('--fx', (x - ix) + 'px'); b.style.setProperty('--fy', (y - iy) + 'px');
      b.style.animationDelay = (i * 25) + 'ms';
      b.innerHTML = icon(it.icon) + `<span class="lbl">${it.label}</span>`;
      b.onclick = () => { this.close(); it.panel ? Panels.open(it.panel) : it.run(); };
      root.appendChild(b);
    });
    this.isOpen = true; this.openedAt = this.lastHand = performance.now();
    Sound.holo();
  },
  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    const root = $('#radial'); root.classList.add('closing');
    setTimeout(() => { if (!this.isOpen) root.innerHTML = ''; }, 260);
  },
  // Se ferme tout seul si la main disparaît 1,5 s ou après 8 s
  tick(now, handVisible) {
    if (!this.isOpen) return;
    if (handVisible) this.lastHand = now;
    if (now - this.lastHand > 1500 || now - this.openedAt > 8000) this.close();
  }
};
