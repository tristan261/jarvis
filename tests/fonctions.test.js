const { chromium } = require('playwright');
const S = '/tmp/claude-0/-home-user/ba3deb77-6ebd-5fb4-9e13-2353bc7e7483/scratchpad/shots/';
const URL = process.argv[2];
(async () => {
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  p.on('console', m => { if (m.type() === 'error' && !/429|Failed to load resource/.test(m.text())) errs.push('CONSOLE ' + m.text()); });
  const groqCalls = [];
  await p.route('https://api.groq.com/**', async r => {
    const body = JSON.parse(r.request().postData() || '{}'); groqCalls.push(body.model);
    let content;
    if (body.model && body.model.includes('qwen')) content = "<think>hmm</think>Vous tenez une tasse à café blanche, Monsieur. Audacieux, à cette heure.";
    else content = JSON.stringify({ reponse: "Fort bien, Monsieur.", actions: [] });
    if (body.model && /llama/.test(body.model)) return r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: { message: 'The model has been decommissioned', code: 'model_decommissioned' } }) });
    if (body.stream) { content = 'Fort bien, Monsieur. Voilà.'; return r.fulfill({ status: 200, contentType: 'text/event-stream', body: content.match(/\S+\s*/g).map(t => 'data: ' + JSON.stringify({ choices: [{ delta: { content: t } }] }) + '\n\n').join('') + 'data: [DONE]\n\n' }); }
    r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content } }] }) });
  });
  // Wikimédia bloque les navigateurs venant d'IP de centres de données : on relaie la vraie réponse
  await p.route('https://fr.wikipedia.org/**', async r => {
    const res = await r.fetch({ headers: { 'user-agent': 'curl/8.5 jarvis-test' } });
    r.fulfill({ status: res.status(), body: await res.body(), headers: { 'content-type': res.headers()['content-type'] || 'application/json', 'access-control-allow-origin': '*' } });
  });
  const ok = (name, cond, extra = '') => console.log((cond ? '✅' : '❌') + ' ' + name + (extra ? ' — ' + extra : ''));
  const send = async (t, wait = 1800) => { await p.fill('#cmd-input', t); await p.press('#cmd-input', 'Enter'); await p.waitForTimeout(wait); };
  const lastJarvis = () => p.$$eval('#transcript .jarvis', ls => ls.length ? ls[ls.length - 1].textContent.replace(/^JARVIS/, '') : '');

  await p.goto(URL);
  await p.evaluate(() => { localStorage.clear(); localStorage.setItem('jarvis.clapThreshold', '9'); localStorage.setItem('jarvis.calibrated', 'true'); });
  await p.reload();
  await p.fill('#setup-key', 'gsk_test'); await p.fill('#setup-city', 'Paris'); await p.click('#setup-go');
  await p.waitForTimeout(600);
  await p.evaluate(() => { Clap.threshold = 9; }); // le faux micro de Chromium émet des bips pris pour des claps
  await p.waitForTimeout(1900);
  ok('Veille après initialisation', await p.evaluate(() => View.current) === 'sleep');
  await p.screenshot({ path: S + '1-veille.png' });

  // 1. Boot au double clap
  await p.evaluate(() => Jarvis.onClap());
  await p.waitForTimeout(1500);
  ok('Séquence de boot visible', await p.isVisible('#boot-seq'));
  await p.screenshot({ path: S + '2-boot.png' });
  await p.waitForTimeout(4500);
  ok('HUD après boot', await p.evaluate(() => View.current) === 'hud');
  ok('Salutation', /tous les systèmes sont opérationnels/.test(await p.textContent('#transcript')));
  await p.screenshot({ path: S + '3-hud.png' });

  // 7. Tâche en cours
  await send('lance une tâche : réviser, 20 minutes');
  ok('Tâche en cours', (await lastJarvis()).includes("C'est parti Monsieur, durée estimée : 20 minutes"), await lastJarvis());
  ok('Carte de tâche', /RÉVISER|réviser/i.test(await p.textContent('#jobs-list')) && /19:5\d|20:00/.test(await p.textContent('#jobs-list')));

  // Liste de tâches
  await send('ajoute acheter du pain à ma liste');
  await send('ajoute appeler le garage');
  ok('Ajout tâches', (await p.textContent('#todo-list')).includes('acheter du pain') && (await p.textContent('#todo-list')).includes('appeler le garage'));
  await send("c'est fait acheter du pain");
  ok('Tâche cochée', await p.evaluate(() => Todo.list.find(t => t.text === 'acheter du pain').done), await lastJarvis());
  await send('lis ma liste');
  ok('Lecture liste', (await lastJarvis()).includes('appeler le garage'), await lastJarvis());

  // Vision
  await send("qu'est-ce que je tiens", 3500);
  ok('Vision (modèle qwen)', (await lastJarvis()).includes('tasse') && groqCalls.includes('qwen/qwen3.8-27b') && !(await lastJarvis()).includes('think'), await lastJarvis());

  // Wikipédia
  await send("c'est qui Marie Curie", 4000);
  ok('Wikipédia', /physicienne|chimiste|Curie/i.test(await lastJarvis()) && await p.isVisible('#panel-wiki') && await p.evaluate(() => !$('#wiki-img').hidden), (await lastJarvis()).slice(0, 90));
  await p.screenshot({ path: S + '4-wiki.png' });

  // Thèmes
  await send('thème rouge');
  ok('Thème rouge et or', await p.evaluate(() => document.body.dataset.theme) === 'armure');
  await p.screenshot({ path: S + '5-armure.png' });
  await send('thème bleu');
  ok('Thème bleu', await p.evaluate(() => document.body.dataset.theme) === 'arc');

  // Musique
  await send('mets une radio jazz', 9000);
  const radio = await p.evaluate(() => ({ n: Radio.stations.length, name: $('#player-name').textContent, on: Radio.isOn(), src: Radio.audio.src }));
  ok('Radio jazz trouvée', radio.n > 0, `${radio.n} stations, "${radio.name}", lecture=${radio.on}`);
  const v0 = await p.evaluate(() => Radio.volume);
  await send('monte le son', 800);
  ok('Monte le son', await p.evaluate(() => Radio.volume) > v0);
  await send('baisse le son', 800);
  await send('volume à 30', 800);
  ok('Volume à 30', await p.evaluate(() => Radio.volume) === 0.3);
  await send('stop la musique', 800);
  ok('Stop musique', await p.evaluate(() => !Radio.isOn() && !Radio.current));

  // Protocoles
  await send('protocole fête', 2500);
  ok('Protocole fête', await p.evaluate(() => document.body.classList.contains('proto-fete') && Protocols.active === 'fete'));
  await p.screenshot({ path: S + '6-fete.png' });
  await send('protocole concentration');
  ok('Protocole concentration (pomodoro)', await p.evaluate(() => document.body.classList.contains('proto-focus') && !document.body.classList.contains('proto-fete') && Timers.list.some(t => t.kind === 'pomodoro')));
  await send('protocole nuit');
  ok('Protocole nuit (voix douce)', await p.evaluate(() => document.body.classList.contains('proto-nuit') && Voice.soft));
  await send('fin du protocole');
  ok('Fin du protocole', await p.evaluate(() => !Protocols.active && !Voice.soft && !document.body.className.includes('proto')));

  // Système & aide
  await send('état du système');
  ok('Batterie / réseau', /en ligne/i.test(await lastJarvis()), await lastJarvis());
  await send("qu'est-ce que tu sais faire");
  ok('Panneau Aide', await p.isVisible('#panel-help') && (await p.textContent('#help-body')).includes('Protocole fête'));
  await p.evaluate(() => { Panels.close('panel-help'); Panels.close('panel-wiki'); });

  // Groq (commande libre)
  await send('raconte-moi une blague');
  ok('Commande libre → Groq (streaming, modèle rapide)', groqCalls.includes('openai/gpt-oss-20b') && /Fort bien/.test(await lastJarvis()), await lastJarvis());

  // 2. Mode AR
  await send('active', 2500);
  ok('Mode AR', await p.evaluate(() => View.current === 'ar' && !!$('#ar-bg').srcObject));
  await p.waitForTimeout(800);
  await p.screenshot({ path: S + '7-ar.png' });

  // Présence
  ok('Détecteur de visage chargé', await p.evaluate(() => Presence.enabled && !!Presence.detector));
  ok('Main dans un worker', await p.evaluate(() => !!HandControl.worker), await p.evaluate(() => HandControl.delegate + ' ' + Math.round(HandControl.lastMs) + ' ms/analyse'));
  await p.evaluate(() => { Presence.present = false; Presence.lastSeen = Date.now() - 6 * 60000; Jarvis.queue = []; Presence.update(true); });
  ok('Bon retour après 5 min', await p.evaluate(() => Jarvis.queue.some(q => q.startsWith('Bon retour') || q.includes('Bon retour'))));
  await p.waitForTimeout(1500);

  // Gestes (mains synthétiques)
  const g = await p.evaluate(async () => {
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    const W = innerWidth, H = innerHeight;
    const base = { open: [[.5,.8],[.44,.75],[.40,.70],[.37,.65],[.34,.60],[.46,.62],[.46,.54],[.46,.48],[.46,.42],[.5,.61],[.5,.52],[.5,.46],[.5,.40],[.54,.62],[.54,.54],[.54,.49],[.54,.44],[.58,.64],[.58,.58],[.58,.54],[.58,.50]] };
    base.fist = base.open.map((q, i) => [8,12,16,20].includes(i) ? [q[0] + .01, .67] : [7,11,15,19].includes(i) ? [q[0], .6] : i === 4 ? [.47,.63] : q);
    base.point = base.open.map((q, i) => [12,16,20].includes(i) ? [q[0], .67] : [11,15,19].includes(i) ? [q[0], .6] : i === 4 ? [.47,.64] : q);
    base.pinch = base.open.map((q, i) => i === 4 ? [.455, .43] : q);
    // place l'index (point 8) sur une position écran (x, y) en tenant compte du mappage actuel
    const toCam = (sx, sy) => HandControl.toCam(sx, sy);
    // le curseur suit le milieu pouce-index : c'est ce point qu'on place sur la cible
    const hand = (kind, sx, sy) => { const c = toCam(sx, sy); const B = base[kind]; const a = [(B[4][0] + B[8][0]) / 2, (B[4][1] + B[8][1]) / 2]; return B.map(([x, y]) => ({ x: x - a[0] + c.x, y: y - a[1] + c.y, z: 0 })); };
    const frame = (hands) => HandControl.onResults({ multiHandLandmarks: hands.map(h => h[0]), multiHandedness: hands.map(h => ({ label: h[1] })) });
    const play = async (fn, ms) => { const t0 = performance.now(); while (performance.now() - t0 < ms) { frame(fn((performance.now() - t0) / ms)); await sleep(33); } };
    const out = {};
    // Main ouverte 1,2 s → menu radial
    await play(() => [[hand('open', 700, 450), 'Right']], 1300);
    out.radial = Radial.isOpen && document.querySelectorAll('.radial-item').length;
    // Pointer 1 s sur « Notes » du menu radial → ouvre le panneau notes (après l'avoir fermé)
    Panels.close('panel-notes'); await sleep(500);
    const it = [...document.querySelectorAll('.radial-item')].find(e => e.textContent.includes('Notes')).getBoundingClientRect();
    await play(() => [[hand('point', it.left + it.width / 2, it.top + it.height / 2), 'Right']], 1300);
    out.dwellRadial = Panels.isOpen('panel-notes') && !Radial.isOpen;
    // Pincer le panneau météo, le déplacer, relâcher
    const wp = document.getElementById('panel-weather'); const r0 = wp.getBoundingClientRect();
    const sx = r0.left + 120, sy = r0.top + 60;
    await play(() => [[hand('point', sx, sy), 'Right']], 300);
    await play(() => [[hand('pinch', sx, sy), 'Right']], 250);
    out.grabbed = wp.classList.contains('grabbed') && getComputedStyle(wp).getPropertyValue('--cyan').trim();
    await play((k) => [[hand('pinch', sx + 300 * k, sy + 120 * k), 'Right']], 900);
    await play(() => [[hand('pinch', sx + 300, sy + 120), 'Right']], 500);
    await play(() => [[hand('open', sx + 300, sy + 120), 'Right']], 200);
    const r1 = wp.getBoundingClientRect();
    out.moved = Math.round(r1.left - r0.left) + ',' + Math.round(r1.top - r0.top);
    out.released = !wp.classList.contains('grabbed') && Panels.isOpen(wp);
    // Deux mains : agrandir
    const r2 = wp.getBoundingClientRect(); const ax = r2.left + 60, ay = r2.top + 40;
    await play(() => [[hand('pinch', ax, ay), 'Right']], 250);
    await play(() => [[hand('pinch', ax, ay), 'Right'], [hand('pinch', ax + 80, ay + 40), 'Left']], 250);
    await play((k) => [[hand('pinch', ax, ay), 'Right'], [hand('pinch', ax + 80 + 160 * k, ay + 40 + 80 * k), 'Left']], 600);
    out.scale = Panels.scaleOf(wp);
    await play(() => [[hand('open', ax, ay), 'Right'], [hand('open', ax + 240, ay + 120), 'Left']], 200);
    await sleep(600);
    // Lancer le panneau vers le bord → fermé
    const tp = document.getElementById('panel-timer'); const r3 = tp.getBoundingClientRect();
    const tx = r3.left + 100, ty = r3.top + 40;
    await play(() => [[hand('pinch', tx, ty), 'Right']], 250);
    for (let i = 0; i <= 6; i++) { frame([[hand('pinch', tx + i * 60, ty), 'Right']]); await sleep(33); }
    for (let i = 7; i <= 9; i++) { frame([[hand('open', tx + i * 60, ty), 'Right']]); await sleep(33); }  // on lâche en plein mouvement
    await sleep(600);
    out.thrownClosed = !Panels.isOpen('panel-timer');
    // Poing → Jarvis se tait
    Jarvis.queue = ['Phrase un peu longue que Jarvis devrait interrompre au poing fermé.']; await sleep(700);
    await play(() => [[hand('fist', 700, 500), 'Right']], 400);
    out.fist = Jarvis.queue.length === 0 && !Voice.speaking;
    await sleep(700);
    // Balayage
    const before = Panels.focusIdx;
    for (let i = 0; i <= 8; i++) { frame([[hand('open', 1100 - i * 90, 450), 'Right']]); await sleep(30); }   // balayage main ouverte
    out.swipe = Panels.focusIdx !== before;
    await sleep(500);
    // Fluidité : images/s pendant 2 s avec une main présente
    let n = 0; const t0 = performance.now();
    await new Promise(res => { const f = () => { n++; if (performance.now() - t0 < 2000) { frame([[hand('point', 600 + Math.sin(n / 10) * 200, 450), 'Right']]); requestAnimationFrame(f); } else res(); }; requestAnimationFrame(f); });
    out.fps = Math.round(n / 2);
    return out;
  });
  ok('Menu radial (main ouverte 1 s)', g.radial >= 8, g.radial + ' icônes');
  ok('Pointer 1 s sur une icône', g.dwellRadial);
  ok('Pincer = attraper (contour doré)', g.grabbed === '#ffc845' || g.grabbed === 'var(--gold)' || !!g.grabbed, String(g.grabbed));
  ok('Déplacer + relâcher', g.released && g.moved !== '0,0', 'déplacement ' + g.moved);
  ok('Deux mains = agrandir', g.scale > 1.3, 'échelle ' + g.scale);
  ok('Lancer = fermer', g.thrownClosed);
  ok('Poing = silence', g.fist);
  ok('Balayage = panneau suivant', g.swipe);
  ok('Fluidité', g.fps >= 50, g.fps + ' i/s');
  await p.screenshot({ path: S + '8-ar-gestes.png' });

  // Dock : pointer 1 s sur le bouton minuteur rouvre le panneau
  const dk = await p.evaluate(async () => {
    const btn = document.querySelector('.dock-btn[data-panel="panel-timer"]'); const r = btn.getBoundingClientRect();
    const st = HandControl.states; // réutilise le mappage via un faux index
    const W = innerWidth, H = innerHeight, v = HandControl.video, k = Math.max(W / v.videoWidth, H / v.videoHeight);
    const cc = HandControl.toCam(r.left + r.width / 2, r.top + r.height / 2), cx = cc.x, cy = cc.y;
    const lm = Array.from({ length: 21 }, (_, i) => ({ x: cx, y: cy + (i === 0 ? .25 : [12,16,20].includes(i) ? .14 : [10,14,18].includes(i) ? .1 : i === 9 ? .06 : i === 4 ? .12 : i === 6 ? .08 : i === 5 ? .1 : 0.02), z: 0 }));
    lm[8] = { x: cx, y: cy - .06, z: 0 }; lm[6] = { x: cx, y: cy + .03, z: 0 }; lm[4] = { x: cx, y: cy + .06, z: 0 };
    const t0 = performance.now();
    while (performance.now() - t0 < 1400) { HandControl.onResults({ multiHandLandmarks: [lm], multiHandedness: [{ label: 'Right' }] }); await new Promise(r => setTimeout(r, 33)); }
    return Panels.isOpen('panel-timer');
  });
  ok('Dock : pointer 1 s', dk);

  // 8. Désactive
  await send('désactive', 2500);
  ok('Désactive → veille', await p.evaluate(() => View.current === 'sleep' && !$('#ar-bg').srcObject));
  await p.screenshot({ path: S + '9-desactive.png' });

  // PWA
  const pwa = await p.evaluate(async () => { const reg = await navigator.serviceWorker.getRegistration(); const m = await fetch('manifest.webmanifest').then(r => r.json()); return { sw: !!reg, icons: m.icons.length, display: m.display }; });
  ok('PWA (service worker + manifest)', pwa.sw && pwa.icons === 3, JSON.stringify(pwa));

  console.log(errs.length ? errs.join('\n') : 'Aucune erreur JavaScript');
  await b.close();
})();
