// Test du mode Performance sur appareil lent simulé (CPU ralenti ×4) avec une vraie main filmée.
const { chromium } = require('playwright');
const [URL, MODE, VIDEO, THROTTLE] = process.argv.slice(2);
(async () => {
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-video-capture=' + VIDEO] });
  const ctx = await b.newContext({ viewport: { width: 1366, height: 768 } });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  p.on('console', m => { if (/Main :|Worker|worker/.test(m.text())) console.log('   [page] ' + m.text()); });
  const cdp = await ctx.newCDPSession(p);
  const rate = +THROTTLE || 1;
  await cdp.send('Emulation.setCPUThrottlingRate', { rate });
  // Ralentit aussi le worker de détection (fil séparé)
  let workerThrottled = 'non';
  cdp.on('Target.attachedToTarget', async (ev) => {
    if (ev.targetInfo.type !== 'worker') return;
    try {
      await cdp.send('Target.sendMessageToTarget', { sessionId: ev.sessionId, message: JSON.stringify({ id: 1, method: 'Emulation.setCPUThrottlingRate', params: { rate } }) });
      workerThrottled = 'commande envoyée';
    } catch (e) { workerThrottled = 'échec : ' + e.message; }
    await cdp.send('Target.sendMessageToTarget', { sessionId: ev.sessionId, message: JSON.stringify({ id: 2, method: 'Runtime.runIfWaitingForDebugger' }) }).catch(() => {});
  });
  cdp.on('Target.receivedMessageFromTarget', (ev) => { const m = JSON.parse(ev.message); if (m.id === 1) workerThrottled = m.error ? 'refusé : ' + m.error.message : 'OK'; });
  await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: false });

  await p.goto(URL);
  await p.evaluate((mode) => { localStorage.clear(); localStorage.setItem('jarvis.clapThreshold', '9'); localStorage.setItem('jarvis.calibrated', 'true'); localStorage.setItem('jarvis.perfMode', JSON.stringify(mode)); localStorage.setItem('jarvis.presence', 'true'); }, MODE);
  await p.reload();
  await p.fill('#setup-key', 'gsk_test'); await p.click('#setup-go');
  await p.waitForFunction(() => HandControl.enabled, null, { timeout: 120000 });
  await p.evaluate((pr) => { Clap.threshold = 9; View.set('hud'); Panels.layout(); Debug.setEnabled(true); if (pr !== '') HandControl.PREDICT = +pr; }, process.argv[7] || '');
  const info = await p.evaluate(() => ({ perf: HandControl.perf, bodyPerf: document.body.classList.contains('perf'), rate: HandControl.benchRate, delegate: HandControl.delegate, bench: HandControl.bench, model: HandControl.model }));
  console.log(`  Mesure au démarrage : ${info.rate && info.rate.toFixed(1)} analyses/s possibles · CPU ${info.bench.cpuMs && info.bench.cpuMs.toFixed(0)} ms · GPU ${info.bench.gpuMs ? info.bench.gpuMs.toFixed(0) + ' ms' : '—'} → ${info.delegate} · mode ${info.perf ? 'PERFORMANCE' : 'normal'} (${info.model}) · worker ralenti : ${workerThrottled}`);
  await p.waitForTimeout(1500);

  // Échantillonnage à chaque image pendant 17 s : position du réticule, détection brute, état
  const data = await p.evaluate(async () => {
    const S = []; const t0 = performance.now(); let results = 0;
    const orig = HandControl.onResults.bind(HandControl);
    HandControl.onResults = (r) => { results++; S.push({ k: 'det', t: performance.now(), n: (r.multiHandLandmarks || []).length, idle: HandControl.idle }); orig(r); };
    let presenceCalls = 0; const od = Presence.detector && Presence.detector.detectForVideo.bind(Presence.detector);
    if (od) Presence.detector.detectForVideo = (...a) => { presenceCalls++; return od(...a); };
    await new Promise((res) => {
      const f = () => {
        const now = performance.now();
        const st = Object.values(HandControl.states)[0];
        S.push({ k: 'frame', t: now, cx: st ? st.cursor.x : null, cy: st ? st.cursor.y : null, rx: st && st.raw ? st.raw.x : null, tDet: st ? st.tDet : null, idle: HandControl.idle, rate: HandControl.rate });
        now - t0 < 17000 ? requestAnimationFrame(f) : res();
      };
      requestAnimationFrame(f);
    });
    HandControl.onResults = orig;
    return { S, presenceCalls, skeletonDrawn: !HandControl.perf, previewHidden: $('#hand-preview').classList.contains('hidden') };
  });
  const frames = data.S.filter(x => x.k === 'frame'), dets = data.S.filter(x => x.k === 'det');
  const dur = (frames[frames.length - 1].t - frames[0].t) / 1000;
  const fps = frames.length / dur;
  // Intervalles entre images (saccades)
  const gaps = frames.slice(1).map((f, i) => f.t - frames[i].t).sort((a, b) => a - b);
  const p95 = gaps[Math.floor(gaps.length * 0.95)];
  const withHand = dets.filter(d => d.n > 0), activeDets = dets.filter(d => !d.idle);
  // Débit de détection en suivi actif / en veille
  const rateOf = (arr) => { if (arr.length < 2) return 0; let n = 0, tt = 0; for (let i = 1; i < arr.length; i++) { const dt = arr[i].t - arr[i - 1].t; if (dt < 1500) { n++; tt += dt; } } return tt ? n * 1000 / tt : 0; };
  const idleDets = dets.filter(d => d.idle);
  const moving = frames.filter(f => f.cx != null);
  // Points de détection bruts (un par analyse)
  const rawPts = []; let lastT = null;
  for (const f of moving) if (f.tDet !== lastT && f.rx != null) { rawPts.push({ t: f.tDet, x: f.rx }); lastT = f.tDet; }
  const rawAt = (t) => { let i = rawPts.findIndex(p => p.t >= t); if (i <= 0) return null; const a = rawPts[i - 1], b = rawPts[i]; return a.x + (b.x - a.x) * (t - a.t) / (b.t - a.t); };
  const rawVel = (t) => { const a = rawAt(t - 60), c = rawAt(t + 60); return a == null || c == null ? null : (c - a) / 0.12; };
  // Phase de mouvement : la main bouge de plus de 120 px/s
  const mov = moving.filter(f => { const v = rawVel(f.t); return v != null && Math.abs(v) > 120; });
  let changes = 0; for (let i = 1; i < mov.length; i++) if (mov[i].t - mov[i - 1].t < 40 && Math.abs(mov[i].cx - mov[i - 1].cx) > 0.05) changes++;
  const movDur = mov.length ? mov.reduce((s2, f, i) => i && f.t - mov[i - 1].t < 40 ? s2 + (f.t - mov[i - 1].t) : s2, 0) / 1000 : 1;
  // Retard du réticule par rapport aux détections (alignement des courbes pendant le mouvement)
  let best = { lag: 0, err: Infinity };
  for (let lag = -80; lag <= 250; lag += 5) {
    let e = 0, n = 0;
    for (const f of mov) { const r = rawAt(f.t - lag); if (r == null) continue; e += Math.abs(f.cx - r); n++; }
    if (n > 50 && e / n < best.err) best = { lag, err: e / n };
  }
  // Tremblement à l'arrêt : écart-type du réticule pendant une phase immobile d'au moins 1 s
  let jitter = null;
  const stillRuns = []; let run = [];
  for (const f of moving) { const v = rawVel(f.t); if (v != null && Math.abs(v) < 25) run.push(f); else { if (run.length) stillRuns.push(run); run = []; } }
  if (run.length) stillRuns.push(run);
  const longRun = stillRuns.filter(r => r[r.length - 1].t - r[0].t > 1000).sort((a, b2) => b2.length - a.length)[0];
  if (longRun) { const xs = longRun.filter(f => f.t - longRun[0].t > 300).map(f => f.cx); const m = xs.reduce((a, b2) => a + b2, 0) / xs.length; jitter = Math.sqrt(xs.reduce((a, b2) => a + (b2 - m) ** 2, 0) / xs.length); }
  const dur2 = dur;
  console.log(`  Affichage : ${fps.toFixed(1)} i/s (95 % des images en moins de ${p95.toFixed(0)} ms)`);
  console.log(`  Réticule (main en mouvement) : ${(changes / movDur).toFixed(0)} positions/s · retard ≈ ${best.lag} ms (écart moyen ${best.err.toFixed(1)} px) · tremblement à l'arrêt ${jitter != null ? jitter.toFixed(2) + ' px' : '—'}`);
  console.log(`  Détection : ${rateOf(activeDets).toFixed(1)} analyses/s en suivi · ${rateOf(idleDets).toFixed(1)} /s en veille (${idleDets.length} analyses en veille) · main vue dans ${withHand.length}/${dets.length} analyses`);
  console.log(`  Visage : ${data.presenceCalls} analyses de visage en 17 s · squelette ${data.skeletonDrawn ? 'affiché' : 'masqué'} · aperçu ${data.previewHidden ? 'masqué' : 'affiché'}`);
  console.log('  Chrono : ' + (await p.evaluate(() => $('#debug-chrono .dm') && $('#debug-chrono .dm').innerText)));
  if (process.argv[6]) await p.screenshot({ path: process.argv[6] });
  console.log(errs.length ? '  ERREURS : ' + errs.join(' | ') : '  Aucune erreur JavaScript');
  await b.close();
})();
