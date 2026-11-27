// Webcam partagée entre la main, la présence, la vision et le mode AR.
const Cam = {
  stream: null,
  users: new Set(),
  _starting: null,

  async acquire(who) {
    this.users.add(who);
    const video = $('#cam');
    if (this.stream) return video;
    if (!this._starting) {
      this._starting = (async () => {
        const s = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' } });
        video.srcObject = s;
        await video.play();
        this.stream = s;
      })();
    }
    try { await this._starting; }
    catch (e) { this.users.delete(who); throw e; }
    finally { this._starting = null; }
    return video;
  },

  release(who) {
    this.users.delete(who);
    if (!this.users.size && this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
      $('#cam').srcObject = null;
    }
  },

  // Image JPEG de la webcam (non retournée : c'est ce que voit vraiment la caméra)
  snapshot(maxW = 800) {
    const v = $('#cam');
    const w = v.videoWidth, h = v.videoHeight;
    if (!w) throw new Error('caméra pas encore prête');
    const k = Math.min(1, maxW / w);
    const c = document.createElement('canvas');
    c.width = Math.round(w * k); c.height = Math.round(h * k);
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.82);
  }
};

// MediaPipe Tasks Vision : un seul moteur pour la main et le visage (chargé une fois).
const MP = {
  CDN: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/',
  _p: null,
  load() {
    if (!this._p) this._p = (async () => {
      const mod = await import(this.CDN + 'vision_bundle.mjs');
      const files = await mod.FilesetResolver.forVisionTasks(this.CDN + 'wasm');
      return { ...mod, files };
    })();
    return this._p;
  },
  // Vraie carte graphique ? (sinon le « GPU » est émulé par le processeur et devient très lent)
  hasRealGPU() {
    if (this._gpu !== undefined) return this._gpu;
    try {
      const gl = document.createElement('canvas').getContext('webgl2');
      const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
      const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : '';
      this._gpu = !!gl && !/swiftshader|llvmpipe|software|basic render/i.test(name);
    } catch (e) { this._gpu = false; }
    return this._gpu;
  },
  // Crée une tâche sur le GPU si possible, sinon sur le processeur
  async create(Task, opts, preferCPU) {
    const { files } = await this.load();
    const make = (delegate) => Task.createFromOptions(files, { ...opts, baseOptions: { ...opts.baseOptions, delegate } });
    if (!preferCPU && this.hasRealGPU()) { try { const t = await make('GPU'); t._delegate = 'GPU'; return t; } catch (e) { /* repli */ } }
    const t = await make('CPU'); t._delegate = 'CPU'; return t;
  }
};
