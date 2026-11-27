// Détection de la main dans un fil séparé : l'affichage reste à 60 images/s pendant l'analyse.
// Worker « classique » (MediaPipe a besoin d'importScripts) qui charge la version CommonJS du paquet.
const CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/';
self.exports = {};
importScripts('vendor/vision_bundle.js'); // copie locale (le CDN sert ce fichier avec un mauvais type MIME)
// Tout le code est isolé dans une fonction : dans un worker classique, les variables globales
// partagent l'espace du paquet MediaPipe (un nom comme « ts » y existe déjà).
(() => {
const { FilesetResolver, HandLandmarker } = self.exports;

let files = null, landmarker = null, delegate = 'CPU', model = '', numHands = 2, lastTs = 0;

const make = (dlg, mdl, n) => HandLandmarker.createFromOptions(files, {
  baseOptions: { modelAssetPath: mdl, delegate: dlg }, runningMode: 'VIDEO', numHands: n,
  minHandDetectionConfidence: 0.6, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5
});
const ts = (t) => (lastTs = Math.max(t || 0, lastTs + 1));

// Temps médian d'une analyse sur des images réelles de la caméra
function bench(lm, bitmaps) {
  const times = [];
  for (let k = 0; k < 2; k++) for (const b of bitmaps) {
    const t0 = performance.now();
    try { lm.detectForVideo(b, ts(lastTs + 33)); } catch (e) { return Infinity; }
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  return times.slice(2).length ? times[Math.floor(times.length / 2)] : Infinity; // médiane (les 1res sont plus lentes)
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'init') {
      files = files || await FilesetResolver.forVisionTasks(CDN + 'wasm');
      model = m.model; numHands = m.numHands || 2;
      // Choix automatique GPU / CPU : on chronomètre les deux sur cet appareil et on garde le plus rapide
      const res = { cpuMs: null, gpuMs: null };
      const cpu = await make('CPU', model, numHands);
      res.cpuMs = m.bitmaps ? bench(cpu, m.bitmaps) : null;
      let gpu = null;
      if (m.tryGPU !== false) {
        try { gpu = await make('GPU', model, numHands); res.gpuMs = m.bitmaps ? bench(gpu, m.bitmaps) : 0; }
        catch (err) { gpu = null; }
      }
      if (gpu && (res.gpuMs || 0) < (res.cpuMs || Infinity)) { landmarker = gpu; delegate = 'GPU'; cpu.close(); }
      else { landmarker = cpu; delegate = 'CPU'; if (gpu) gpu.close(); }
      (m.bitmaps || []).forEach((b) => b.close());
      self.postMessage({ type: 'ready', delegate, ...res });
    } else if (m.type === 'model') {
      // Changement de modèle (complet ↔ lite) en gardant le délégué choisi
      model = m.model; numHands = m.numHands || numHands;
      const next = await make(delegate, model, numHands);
      if (landmarker) landmarker.close();
      landmarker = next; lastTs = 0;
      self.postMessage({ type: 'model-ok', model, numHands });
    } else if (m.type === 'hands') {
      if (m.n !== numHands) { numHands = m.n; await landmarker.setOptions({ numHands }); }
    } else if (m.type === 'frame') {
      const t0 = performance.now();
      let r = null;
      try { r = landmarker.detectForVideo(m.bitmap, ts(m.ts)); } catch (err) { /* image ignorée */ }
      m.bitmap.close();
      self.postMessage({
        type: 'result', id: m.id,
        landmarks: r ? r.landmarks : [],
        handedness: r ? (r.handedness || []).map((h) => h[0] && h[0].categoryName) : [],
        ms: performance.now() - t0
      });
    }
  } catch (err) { self.postMessage({ type: 'error', message: String(err && err.message || err) }); }
};
})();
