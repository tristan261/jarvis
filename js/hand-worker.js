// Détection de la main dans un fil séparé : l'affichage reste à 60 images/s pendant l'analyse.
// Worker « classique » (MediaPipe a besoin d'importScripts) qui charge la version CommonJS du paquet.
const CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/';
self.exports = {};
importScripts('vendor/vision_bundle.js'); // copie locale (le CDN sert ce fichier avec un mauvais type MIME)
const { FilesetResolver, HandLandmarker } = self.exports;
let landmarker = null;

self.onmessage = async (e) => {
  const m = e.data;
  if (m.type === 'init') {
    try {
      const files = await FilesetResolver.forVisionTasks(CDN + 'wasm');
      const make = (delegate) => HandLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: m.model, delegate }, runningMode: 'VIDEO', numHands: 2,
        minHandDetectionConfidence: 0.6, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5
      });
      let delegate = m.delegate;
      try { landmarker = await make(delegate); } catch (err) { delegate = 'CPU'; landmarker = await make('CPU'); }
      self.postMessage({ type: 'ready', delegate });
    } catch (err) { self.postMessage({ type: 'error', message: String(err && err.message || err) }); }
  } else if (m.type === 'frame') {
    const t0 = performance.now();
    let r = null;
    try { r = landmarker.detectForVideo(m.bitmap, m.ts); } catch (err) { /* image ignorée */ }
    m.bitmap.close();
    self.postMessage({
      type: 'result',
      landmarks: r ? r.landmarks : [],
      handedness: r ? (r.handedness || []).map((h) => h[0] && h[0].categoryName) : [],
      ms: performance.now() - t0
    });
  }
};
