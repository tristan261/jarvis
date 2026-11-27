// Tests du LOT 4 : hologrammes 3D (Three.js), manipulation à la main, calibration des gestes.
// Lancement : node tests/lot4.test.js http://localhost:8772/
const { chromium } = require('playwright');
const URL = process.argv[2] || 'http://localhost:8772/';
(async () => {
  let pass = 0, fail = 0;
  const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? '✅ ' : '❌ ') + n + (x ? ' — ' + String(x).slice(0, 220) : '')); };
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });
  const p = await b.newPage({ viewport: { width: 1366, height: 768 } });
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.route('https://api.groq.com/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"data":[]}' }));
  await p.goto(URL);
  await p.evaluate(() => { localStorage.clear(); localStorage.setItem('jarvis.clapThreshold', '9'); localStorage.setItem('jarvis.handControl', 'false'); });
  await p.reload();
  await p.fill('#setup-key', 'gsk_test'); await p.click('#setup-go'); await p.waitForTimeout(1500);
  await p.evaluate(() => { View.set('hud'); Jarvis.goActive(); window.SPOKEN = []; Voice.speak = (t, s) => { SPOKEN.push(t); s && s(); return Promise.resolve(); }; Voice.stream = (s) => ({ push: (t) => SPOKEN.push(t), close: () => Promise.resolve() }); });
  const ask = async (q, wait = 600) => { await p.evaluate(() => { SPOKEN.length = 0; }); await p.evaluate((q) => Jarvis.handle(q, performance.now()), q); await p.waitForFunction(() => !Jarvis.busy, null, { timeout: 30000 }).catch(() => {}); await p.waitForTimeout(wait); return p.evaluate(() => SPOKEN.join(' ')); };

  // Globe
  let r = await ask('affiche le globe', 2500);
  await p.waitForFunction(() => Holo.ready && Holo.frames > 5, null, { timeout: 30000 }).catch(() => {});
  const g = await p.evaluate(() => ({ open: Panels.isOpen('panel-holo'), ready: Holo.ready, frames: Holo.frames, kind: Holo.kind, cities: Holo.markers.length, labels: [...$$('.holo-city')].filter((e) => e.style.display !== 'none').map((e) => e.textContent) }));
  ok('« Affiche le globe » : panneau ouvert et Three.js chargé', g.open && g.ready && g.frames > 5, JSON.stringify({ ...g, labels: g.labels.length }));
  ok('Villes affichées avec leur heure', g.cities >= 13 && g.labels.some((t) => /\d\d:\d\d/.test(t)), g.labels.slice(0, 4).join(' | '));
  const px = await p.evaluate(() => { const c = $('#holo-canvas'); const gl = Holo.renderer.getContext(); const a = new Uint8Array(4 * 40 * 40); Holo.renderer.render(Holo.scene, Holo.camera); gl.readPixels(c.width / 2 - 20, c.height / 2 - 20, 40, 40, gl.RGBA, gl.UNSIGNED_BYTE, a); let lit = 0; for (let i = 0; i < a.length; i += 4) if (a[i + 3] > 10) lit++; return lit; });
  ok('Le globe est réellement dessiné (pixels au centre)', px > 200, px + ' pixels allumés sur 1600');

  // Heure d'une ville → le globe tourne vers elle
  r = await ask('quelle heure est-il à Tokyo');
  const exp = await p.evaluate(() => Intents.hourText(Holo.dateIn('Asia/Tokyo')));
  ok('« Quelle heure est-il à Tokyo ? » : heure locale exacte', r.includes('À Tokyo, il est ' + exp), r);
  await p.waitForTimeout(300);
  const f = await p.evaluate(() => { const m = Holo.markers.find((x) => x.c.name === 'Tokyo'); const v = m.m.getWorldPosition(new Holo.T.Vector3()); return { focus: Holo.focus && Holo.focus.name, z: v.z, cls: m.el.className }; });
  ok('Le globe pivote vers Tokyo (face à la caméra, en doré)', f.focus === 'Tokyo' && f.z > 0.7 && /focus/.test(f.cls), JSON.stringify(f));
  r = await ask('montre-moi Sydney sur le globe');
  ok('« Montre-moi Sydney sur le globe »', /Sydney/.test(r) && await p.evaluate(() => Holo.focus.name === 'Sydney'), r);
  r = await ask('quelle heure est-il');
  ok('« Quelle heure est-il ? » (sans ville) inchangé', /^Il est /.test(r), r);

  // Souris : glisser = tourner, molette = zoom
  const box = await p.locator('#holo-canvas').boundingBox();
  const y0 = await p.evaluate(() => Holo.rot.y);
  await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await p.mouse.down(); await p.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2, { steps: 6 }); await p.mouse.up();
  ok('Souris : glisser fait tourner l’hologramme (pas le panneau)', await p.evaluate((y0) => Math.abs(Holo.rot.y - y0) > 0.5, y0));
  const z0 = await p.evaluate(() => Holo.zoom);
  await p.mouse.wheel(0, -300); await p.waitForTimeout(100);
  ok('Molette : zoom', await p.evaluate((z0) => Holo.zoom > z0, z0));

  // Main simulée : pincer dans l'hologramme = rotation ; deuxième main = zoom
  const hand = await p.evaluate(async (bx) => {
    HandControl.enabled = true; HandControl.preview = document.createElement('canvas'); HandControl.pctx = HandControl.preview.getContext('2d');
    HandControl.overlay = $('#hand-overlay'); HandControl.octx = HandControl.overlay.getContext('2d'); HandControl.resize(); HandControl.renderLoop();
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const BASE = [[.5,.8],[.44,.75],[.40,.70],[.38,.65],[.40,.56],[.46,.62],[.46,.54],[.46,.48],[.46,.42],[.5,.61],[.5,.55],[.5,.6],[.5,.63],[.54,.62],[.54,.56],[.54,.6],[.54,.63],[.58,.64],[.58,.6],[.58,.62],[.58,.65]];
    const mk = (sx, sy, ratio) => { const m = [(BASE[4][0] + BASE[8][0]) / 2, (BASE[4][1] + BASE[8][1]) / 2]; const size = Math.hypot(BASE[0][0] - BASE[9][0], BASE[0][1] - BASE[9][1]); const half = ratio * size / 2, dir = [BASE[8][0] - BASE[4][0], BASE[8][1] - BASE[4][1]], dl = Math.hypot(...dir); const pts = BASE.map((q) => q.slice()); pts[4] = [m[0] - dir[0] / dl * half, m[1] - dir[1] / dl * half]; pts[8] = [m[0] + dir[0] / dl * half, m[1] + dir[1] / dl * half]; const c = HandControl.toCam(sx, sy); return pts.map(([x, y]) => ({ x: x - m[0] + c.x, y: y - m[1] + c.y, z: 0 })); };
    const send = (hs) => HandControl.onResults({ multiHandLandmarks: hs.map((h) => mk(...h)), multiHandedness: hs.map((h, i) => ({ label: i ? 'Left' : 'Right' })) });
    const cx = bx.x + bx.width / 2, cy = bx.y + bx.height / 2;
    const panel0 = $('#panel-holo').getBoundingClientRect().left;
    Holo.focus = null; const y0 = Holo.rot.y;
    for (let k = 0; k < 8; k++) { send([[cx, cy, 1.1]]); await sleep(50); }
    for (let k = 0; k < 4; k++) { send([[cx, cy, 0.05]]); await sleep(50); }
    const gesture = HandControl.states.Right && HandControl.states.Right.gesture;
    for (let k = 1; k <= 12; k++) { send([[cx + k * 12, cy, 0.05]]); await sleep(50); }
    const rotated = Holo.rot.y - y0, panelMoved = Math.abs($('#panel-holo').getBoundingClientRect().left - panel0);
    // deuxième main : pince à 80 px puis s'écarte à 240 px → zoom ×~3 (borné)
    const z0 = Holo.zoom; const hx = cx + 144;
    for (let k = 0; k < 4; k++) { send([[hx, cy, 0.05], [hx - 80, cy + 40, 1.1]]); await sleep(50); }
    for (let k = 0; k < 4; k++) { send([[hx, cy, 0.05], [hx - 80, cy + 40, 0.05]]); await sleep(50); }
    for (let k = 1; k <= 10; k++) { send([[hx, cy, 0.05], [hx - 80 - k * 8, cy + 40, 0.05]]); await sleep(50); }
    const zoomed = Holo.zoom / z0;
    for (let k = 0; k < 6; k++) { send([[hx, cy, 1.1], [hx - 160, cy + 40, 1.1]]); await sleep(50); }
    return { gesture, rotated, panelMoved, zoomed };
  }, box);
  ok('Main : pincer dans l’hologramme = rotation 3D', hand.gesture === 'rotate' && hand.rotated > 0.5 && hand.panelMoved < 2, JSON.stringify(hand));
  ok('Deux mains : écarter = zoom', hand.zoomed > 1.3, JSON.stringify(hand));

  // Objets 3D
  r = await ask('affiche le réacteur', 800);
  ok('« Affiche le réacteur »', await p.evaluate(() => Holo.kind === 'reacteur' && $('#holo-title').textContent === 'Réacteur' && $$('.holo-city').length === 0), r);
  await p.selectOption('#holo-kind', 'adn'); await p.waitForTimeout(400);
  ok('Sélecteur : double hélice', await p.evaluate(() => Holo.kind === 'adn' && Holo.root.children.length === 1 && Holo.root.children[0].children.length > 50));
  r = await ask("ferme l'hologramme", 400);
  await p.waitForTimeout(300);
  ok('« Ferme l’hologramme » : rendu arrêté', await p.evaluate(() => !Panels.isOpen('panel-holo') && !Holo.running));
  const fr = await p.evaluate(() => Holo.frames); await p.waitForTimeout(500);
  ok('Aucun calcul 3D quand le panneau est fermé', await p.evaluate((fr) => Holo.frames === fr, fr));

  // Calibration
  const cal = await p.evaluate(() => {
    Calib.start();
    const shown = !$('#calib').classList.contains('hidden');
    const t0 = performance.now(); let t = t0;
    const feed = (g, n) => { for (let i = 0; i < n; i++) { t += 70; Calib.sample(g, t); } };
    feed({ open: true, fist: false, pinchRatio: 1.25 }, 12);
    const step2 = Calib.step;
    feed({ open: false, fist: false, pinchRatio: 0.9 }, 3);   // ce n'est pas un pincement → ignoré ? (ratio > 0.6)
    const ignored = Calib.samples.pinch.length === 0;
    feed({ open: false, fist: false, pinchRatio: 0.12 }, 12);
    feed({ open: false, fist: true, pinchRatio: 0.5 }, 12);
    return { shown, step2, ignored, done: !Calib.active, hidden: $('#calib').classList.contains('hidden'), cal: Store.get('pinchCal'), used: HandControl.pinchCal() };
  });
  ok('Calibration : 3 étapes, gestes non conformes ignorés', cal.shown && cal.step2 === 1 && cal.ignored && cal.done && cal.hidden, JSON.stringify(cal));
  ok('Seuils personnels enregistrés et utilisés', cal.cal && cal.cal.on > 0.12 && cal.cal.on < cal.cal.off && cal.used.on === cal.cal.on, JSON.stringify(cal.cal));
  r = await ask('calibre mes gestes', 300);
  ok('« Calibre mes gestes » relance la calibration', await p.evaluate(() => Calib.active) && /Calibrons/.test(r), r);
  await p.click('#calib-skip');
  ok('Bouton « Passer »', await p.evaluate(() => !Calib.active && $('#calib').classList.contains('hidden')));

  // Erreur polie si Three.js ne charge pas
  const p2 = await b.newPage(); await p2.route('**/three.module.min.js', (r) => r.abort());
  await p2.goto(URL); await p2.evaluate(() => { localStorage.clear(); localStorage.setItem('jarvis.clapThreshold', '9'); localStorage.setItem('jarvis.handControl', 'false'); }); await p2.reload();
  await p2.fill('#setup-key', 'gsk_test'); await p2.click('#setup-go'); await p2.waitForTimeout(1200);
  const e2 = await p2.evaluate(async () => { window.SPOKEN = []; Voice.speak = (t) => { SPOKEN.push(t); return Promise.resolve(); }; Voice.stream = (s) => ({ push: (t) => SPOKEN.push(t), close: () => Promise.resolve() }); View.set('hud'); await Jarvis.handle('affiche le globe', performance.now()); await new Promise((r) => setTimeout(r, 800)); return { said: SPOKEN.join(' '), box: $('#problem').textContent }; });
  ok('Three.js indisponible : réponse polie + raison affichée', /hologramme/.test(e2.said) && /jsDelivr|WebGL/.test(e2.box), JSON.stringify(e2));

  console.log(errs.length ? '⚠️  Erreurs JavaScript : ' + errs.join(' | ') : 'Aucune erreur JavaScript');
  console.log(`\nLOT 4 : ${pass} réussis, ${fail} échoués`);
  await b.close(); process.exit(fail ? 1 : 0);
})();
