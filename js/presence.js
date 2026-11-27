// Présence : détection de visage (MediaPipe Face Detector). Après plus de 5 min d'absence → « Bon retour, Monsieur ».
const Presence = {
  MODEL: 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite',
  ABSENCE_MS: 5 * 60 * 1000,
  enabled: false,
  detector: null,
  lastSeen: Date.now(),
  present: false,
  timer: null,

  async start() {
    if (this.enabled) return;
    const video = await Cam.acquire('presence');
    if (!this.detector) {
      const { FaceDetector } = await MP.load();
      this.detector = await MP.create(FaceDetector, { baseOptions: { modelAssetPath: this.MODEL }, runningMode: 'VIDEO', minDetectionConfidence: 0.6 }, true);
    }
    this.enabled = true;
    this.lastSeen = Date.now();
    // Une analyse toutes les 700 ms suffit et préserve la fluidité
    this.timer = setInterval(() => {
      if (!this.enabled || video.readyState < 2 || document.hidden) return;
      // Une main suivie = Monsieur est là : inutile de chercher son visage (économise le processeur)
      if (HandControl.enabled && performance.now() - HandControl.lastHandAt < 3000) { this.update(true); return; }
      try {
        const r = this.detector.detectForVideo(video, performance.now());
        this.update(r.detections && r.detections.length > 0);
      } catch (e) { /* image pas prête */ }
    }, 700);
  },

  stop() {
    this.enabled = false;
    clearInterval(this.timer);
    Cam.release('presence');
    HUD.indicator('face', false);
  },

  update(found, now = Date.now()) {
    if (found) {
      if (!this.present && now - this.lastSeen > this.ABSENCE_MS) this.welcome(now - this.lastSeen);
      this.present = true;
      this.lastSeen = now;
    } else if (this.present && now - this.lastSeen > 4000) {
      this.present = false;
    }
    HUD.indicator('face', this.present);
  },

  welcome(absentMs) {
    if (Jarvis.mode === 'offline') return;
    const min = Math.round(absentMs / 60000);
    const extra = min >= 60 ? ` Vous vous êtes absenté ${fmtDuration(min * 60)}.` : '';
    Jarvis.announce(Jarvis.pick([
      'Bon retour, Monsieur.' + extra,
      'Bon retour, Monsieur. Je commençais à parler aux murs.' + extra,
      'Ah, Monsieur. Bon retour. Rien n’a explosé en votre absence.' + extra
    ]));
  }
};
