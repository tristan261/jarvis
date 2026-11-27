const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const p = await b.newPage({ viewport: { width: 1366, height: 768 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(process.argv[2]);
  await p.evaluate(() => { localStorage.clear(); localStorage.setItem('jarvis.clapThreshold', '9'); localStorage.setItem('jarvis.calibrated', 'true'); localStorage.setItem('jarvis.perfMode', '"on"'); });
  await p.reload();
  await p.fill('#setup-key', 'gsk_test'); await p.click('#setup-go');
  await p.waitForFunction(() => HandControl.enabled, null, { timeout: 120000 });
  await p.evaluate(() => { Clap.threshold = 9; View.set('hud'); Panels.layout(); });
  const r = await p.evaluate(async () => {
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const gauss = () => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
    const BASE = [[.5,.8],[.44,.75],[.40,.70],[.38,.65],[.40,.56],[.46,.62],[.46,.54],[.46,.48],[.46,.42],[.5,.61],[.5,.55],[.5,.6],[.5,.63],[.54,.62],[.54,.56],[.54,.6],[.54,.63],[.58,.64],[.58,.6],[.58,.62],[.58,.65]];
    // ratio : écart pouce-index rapporté à la taille de la main (0 = pincé, ~1,1 = ouvert)
    const hand = (sx, sy, ratio, tr) => {
      const m = [(BASE[4][0] + BASE[8][0]) / 2, (BASE[4][1] + BASE[8][1]) / 2];
      const size = Math.hypot(BASE[0][0] - BASE[9][0], BASE[0][1] - BASE[9][1]);
      const half = ratio * size / 2, dir = [BASE[8][0] - BASE[4][0], BASE[8][1] - BASE[4][1]], dl = Math.hypot(...dir);
      const pts = BASE.map(q => q.slice()); pts[4] = [m[0] - dir[0] / dl * half, m[1] - dir[1] / dl * half]; pts[8] = [m[0] + dir[0] / dl * half, m[1] + dir[1] / dl * half];
      const c = HandControl.toCam(sx, sy);
      return pts.map(([x, y]) => ({ x: x - m[0] + c.x + tr.x + gauss() * 0.0012, y: y - m[1] + c.y + tr.y + gauss() * 0.0012, z: 0 }));
    };
    const out = [];
    for (let trial = 0; trial < 8; trial++) {
      Store.del('panelpos'); Panels.DEFAULT_OPEN.forEach(id => Panels.open(id)); Panels.layout(); await sleep(600);
      const pnl = document.getElementById(['panel-notes', 'panel-weather', 'panel-search', 'panel-player'][trial % 4]);
      const r0 = pnl.getBoundingClientRect(); const sx = r0.left + 150, sy = r0.top + 18; // en-tête du panneau
      const dx = (r0.left > innerWidth / 2 ? -1 : 1) * 380, dy = r0.top > innerHeight / 2 ? -160 : 160;
      let tr = { x: 0, y: 0 }; const T = () => (tr = { x: tr.x * 0.75 + gauss() * 0.0026, y: tr.y * 0.75 + gauss() * 0.0026 });
      const f = (x, y, ratio) => HandControl.onResults({ multiHandLandmarks: [hand(x, y, ratio, T())], multiHandedness: [{ label: 'Right' }] });
      for (let k = 0; k < 8; k++) { f(sx, sy, 1.1); await sleep(55); }        // vise
      for (let k = 0; k < 4; k++) { f(sx, sy, 0.05); await sleep(55); }       // pince
      const grabbed = pnl.classList.contains('grabbed');
      // déplace pendant 1,6 s avec un pincement qui se relâche à moitié (ratio 0,30 à 0,50) et une perte de suivi de 0,3 s
      for (let k = 1; k <= 30; k++) {
        const e = k / 30, ratio = 0.3 + 0.2 * Math.abs(Math.sin(k * 0.7));
        if (k >= 12 && k <= 17) { await sleep(55); continue; }               // main non détectée
        f(sx + dx * e, sy + dy * e, ratio); await sleep(55);
      }
      for (let k = 0; k < 4; k++) { f(sx + dx, sy + dy, 0.35); await sleep(55); }
      const heldToEnd = pnl.classList.contains('grabbed');
      for (let k = 0; k < 6; k++) { f(sx + dx, sy + dy, 1.1); await sleep(55); } // relâche
      await sleep(500);
      const r1 = pnl.getBoundingClientRect();
      const err = Math.hypot((r1.left - r0.left) - dx, (r1.top - r0.top) - dy);
      out.push({ grabbed, heldToEnd, released: !pnl.classList.contains('grabbed'), open: Panels.isOpen(pnl), err: Math.round(err) });
      await sleep(800);
    }
    return out;
  });
  const ok = r.filter(x => x.grabbed && x.heldToEnd && x.released && x.open && x.err < 40).length;
  console.log(`Déplacements réussis : ${ok}/${r.length}`);
  r.forEach((x, i) => console.log(`  essai ${i + 1} : saisi ${x.grabbed ? 'oui' : 'NON'} · tenu jusqu'au bout ${x.heldToEnd ? 'oui' : 'NON'} · posé ${x.released ? 'oui' : 'NON'} · resté ouvert ${x.open ? 'oui' : 'NON (jeté)'} · écart à l'arrivée ${x.err} px`));
  console.log(errs.length ? 'ERREURS : ' + errs.join(' | ') : 'Aucune erreur JavaScript');
  await b.close();
})();
