const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const p = await b.newPage({ viewport: { width: 1366, height: 768 } });
  p.on('console', m => { if (m.text().startsWith('DBG')) console.log(m.text()); });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(process.argv[2]);
  await p.evaluate(() => { localStorage.clear(); localStorage.setItem('jarvis.clapThreshold', '9'); localStorage.setItem('jarvis.calibrated', 'true'); localStorage.setItem('jarvis.perfMode', '"on"'); });
  await p.reload();
  await p.fill('#setup-key', 'gsk_test'); await p.click('#setup-go');
  await p.waitForFunction(() => HandControl.enabled, null, { timeout: 120000 });
  await p.evaluate(() => { Clap.threshold = 9; View.set('hud'); Panels.layout(); });
  const run = (cfg) => p.evaluate(async (cfg) => {
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    // Configuration : ancien comportement (bout de l'index, gain 1,35, prédiction 0,8, pas d'aimant) ou nouveau
    HandControl.SENS[9] = { gain: 1.35, minCutoff: 1.2, beta: 0.015, predict: 0.8 };
    Store.set('handSens', cfg.sens); HandControl.CURSOR = cfg.cursor; HandControl.MAGNET = cfg.magnet; HandControl._predict = null; HandControl.PRE_PINCH_MS = cfg.pre;
    // Ancien seuil de pincement
    const origAnalyse = HandControl.analyse;
    let clicks = [];
    const cap = (e) => { const t = e.target.closest('button'); if (t) { clicks.push(t); e.stopImmediatePropagation(); e.preventDefault(); } };
    window.addEventListener('click', cap, true);
    // Pseudo-aléatoire reproductible
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const gauss = () => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
    // Main « prête à pincer » : index tendu, pouce ouvert (coordonnées caméra, poignet en 0,5/0,8)
    const BASE = [[.5,.8],[.44,.75],[.40,.70],[.38,.65],[.40,.56],[.46,.62],[.46,.54],[.46,.48],[.46,.42],[.5,.61],[.5,.55],[.5,.6],[.5,.63],[.54,.62],[.54,.56],[.54,.6],[.54,.63],[.58,.64],[.58,.6],[.58,.62],[.58,.65]];
    const pose = (closing) => BASE.map(([x, y], i) => {
      // closing 0→1 : pouce (4) et index (8) se rejoignent à mi-chemin
      if (i === 4 || i === 8) { const m = [(BASE[4][0] + BASE[8][0]) / 2, (BASE[4][1] + BASE[8][1]) / 2]; return [x + (m[0] - x) * closing * 0.97, y + (m[1] - y) * closing * 0.97]; }
      if (i === 3 || i === 7) { const t = i === 3 ? 4 : 8; const m = [(BASE[4][0] + BASE[8][0]) / 2, (BASE[4][1] + BASE[8][1]) / 2]; return [x + (m[0] - BASE[t][0]) * closing * 0.6, y + (m[1] - BASE[t][1]) * closing * 0.6]; }
      return [x, y];
    });
    // Le joueur vise avec le réticule : on place le point de visée (selon le mode) sur la cible
    const aimPoint = (pts) => cfg.cursor === 'tip' ? pts[8] : [(pts[4][0] + pts[8][0]) / 2, (pts[4][1] + pts[8][1]) / 2];
    const frame = (sx, sy, closing, tremor) => {
      const pts = pose(closing), a0 = aimPoint(pose(0));
      const c = HandControl.toCam(sx, sy);
      const lm = pts.map(([x, y]) => ({ x: x - a0[0] + c.x + tremor.x + gauss() * 0.0012, y: y - a0[1] + c.y + tremor.y + gauss() * 0.0012, z: 0 }));
      HandControl.onResults({ multiHandLandmarks: [lm], multiHandedness: [{ label: 'Right' }] });
    };
    // Panneaux remis à leur place d'origine avant chaque série
    Store.del('panelpos'); Panels.list.forEach(x => { x.style.removeProperty('--s'); }); Panels.DEFAULT_OPEN.forEach(id => Panels.open(id)); Panels.layout(); await sleep(700);
    const targets = [...document.querySelectorAll('#dock .dock-btn'), ...document.querySelectorAll('#panel-timer [data-min]')];
    const res = { dock: [0, 0], small: [0, 0] };
    for (let trial = 0; trial < 42; trial++) {
      const tg = targets[trial % targets.length]; const r = tg.getBoundingClientRect();
      const tx = r.left + r.width / 2, ty = r.top + r.height / 2;
      const sx0 = tx + (rnd() - .5) * 600, sy0 = ty - 150 - rnd() * 200;
      let tr = { x: 0, y: 0 };
      const jerkA = rnd() * 2 * Math.PI, jerkD = 0.006 + rnd() * 0.008;
      const step = async (sx, sy, closing) => { tr = { x: tr.x * 0.75 + gauss() * 0.0026, y: tr.y * 0.75 + gauss() * 0.0026 }; const j = closing > 0 ? Math.min(1, closing) : 0; frame(sx, sy, closing, { x: tr.x + Math.cos(jerkA) * jerkD * j, y: tr.y + Math.sin(jerkA) * jerkD * j }); await sleep(55); };
      // approche (0,7 s), maintien (0,35 s), pincement (0,16 s), tenu (0,25 s), relâche
      for (let k = 1; k <= 13; k++) { const e = 1 - Math.pow(1 - k / 13, 3); await step(sx0 + (tx - sx0) * e, sy0 + (ty - sy0) * e, 0); }
      for (let k = 0; k < 6; k++) await step(tx, ty, 0);
      clicks = [];
      for (let k = 1; k <= 3; k++) await step(tx, ty, k / 3);
      for (let k = 0; k < 5; k++) await step(tx, ty, 1);
      for (let k = 0; k < 5; k++) await step(tx, ty, 0);
      const kind = tg.classList.contains('dock-btn') ? 'dock' : 'small';
      if (kind === 'small' && trial < 12 && cfg.debug) { const st = Object.values(HandControl.states)[0]; const pc = st ? HandControl.pastCursor(st, 140) : null; const el = pc && document.elementFromPoint(pc.x, pc.y); console.log('DBG', JSON.stringify({ target: [Math.round(tx), Math.round(ty)], cursor: st && [Math.round(st.cursor.x), Math.round(st.cursor.y)], past: pc && [Math.round(pc.x), Math.round(pc.y)], under: el && (el.id || el.className || el.tagName), clicks: clicks.map(c => c.textContent.slice(0, 12)), pinching: st && st.pinching, gesture: st && st.gesture })); }
      res[kind][1]++; if (clicks.length && clicks[0] === tg) res[kind][0]++;
      await sleep(900); // laisse la main « disparaître »
    }
    window.removeEventListener('click', cap, true);
    return res;
  }, cfg);
  const show = (name, r) => console.log(`  ${name.padEnd(52)} dock : ${r.dock[0]}/${r.dock[1]} · petits boutons : ${r.small[0]}/${r.small[1]} · total ${Math.round(100 * (r.dock[0] + r.small[0]) / (r.dock[1] + r.small[1]))} %`);
  show('AVANT (bout de l\'index, gain 1,35, prédiction 0,8)', await run({ sens: 9, cursor: 'tip', magnet: false, pre: 0 }));
  show('APRÈS (milieu pouce-index, vitesse 2, aimant)', await run({ sens: 2, cursor: 'pinch', magnet: true, pre: 140, debug: !!process.argv[3] }));
  show('APRÈS, vitesse 3 (normal)', await run({ sens: 3, cursor: 'pinch', magnet: true, pre: 140 }));
  console.log(errs.length ? 'ERREURS : ' + errs.join(' | ') : 'Aucune erreur JavaScript');
  await b.close();
})();
