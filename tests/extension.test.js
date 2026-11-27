// Tests de l'extension Chrome compagnon, chargée pour de vrai dans Chromium.
// Lancement : node tests/extension.test.js http://localhost:8772/
const { chromium } = require('playwright');
const path = require('path');
const URL = process.argv[2] || 'http://localhost:8772/';
const EXT = path.join(__dirname, '..', 'extension');

(async () => {
  const ctx = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true, viewport: { width: 1366, height: 768 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required']
  });
  let pass = 0, fail = 0;
  const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? '✅ ' : '❌ ') + n + (x ? ' — ' + String(x).slice(0, 200) : '')); };
  const errs = [];
  const base = URL.replace(/\/$/, '');

  // Onglets de Monsieur (on ferme l'onglet vide de démarrage du navigateur de test)
  const blank = ctx.pages()[0];
  const video = await ctx.newPage(); await video.goto(base + '/tests/pages/video.html');
  const mail = await ctx.newPage(); await mail.goto(base + '/tests/pages/mail.html');
  const meteo = await ctx.newPage(); await meteo.goto(base + '/tests/pages/meteo.html');
  const meteo2 = await ctx.newPage(); await meteo2.goto(base + '/tests/pages/meteo.html');
  if (blank) await blank.close();
  await video.waitForTimeout(1000);
  ok('Vidéo de test en lecture', await video.evaluate(() => !document.getElementById('v').paused));

  // Jarvis
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(URL);
  await p.evaluate(() => { localStorage.clear(); localStorage.setItem('jarvis.clapThreshold', '9'); localStorage.setItem('jarvis.calibrated', 'true'); });
  await p.reload();
  await p.fill('#setup-key', 'gsk_test'); await p.click('#setup-go');
  await p.waitForTimeout(1500);
  await p.evaluate(() => {
    View.set('hud'); Jarvis.goActive(); window.SPOKEN = [];
    Voice.speak = (t, s) => { SPOKEN.push(t); s && s(); return Promise.resolve(); };
    Voice.stream = (s) => ({ push: (t) => { SPOKEN.push(t); s && s(); }, close: () => Promise.resolve() });
  });
  const ask = async (q, wait = 600) => {
    await p.evaluate(() => { SPOKEN.length = 0; });
    await p.evaluate((q) => Jarvis.handle(q, performance.now()), q);
    await p.waitForFunction(() => !Jarvis.busy, null, { timeout: 15000 }).catch(() => {});
    await p.waitForTimeout(wait);
    return p.evaluate(() => SPOKEN.join(' '));
  };
  const titles = async () => (await Promise.all(ctx.pages().map(async (pg) => { try { return await pg.title(); } catch (e) { return '?'; } })));

  ok('Extension détectée par Jarvis', await p.evaluate(() => Ext.ready && Ext.version === '1.0.0'), await p.evaluate(() => Ext.version));
  ok('Témoin EXT allumé', await p.evaluate(() => $('#ind-ext').classList.contains('on')));

  let r = await ask('liste mes onglets');
  ok('« Liste mes onglets »', /4 onglets/.test(r) && /Gmail|Boîte de réception/.test(r) && !/J\.A\.R\.V\.I\.S/.test(r), r);
  ok('Panneau Onglets rempli', await p.evaluate(() => $$('#tabs-list .tab-row').length === 4));

  r = await ask("va sur l'onglet gmail");
  const activeGmail = await mail.evaluate(() => document.visibilityState);
  ok('« Va sur l’onglet Gmail » : l’onglet est affiché', /Boîte de réception/.test(r) && activeGmail === 'visible', r + ' · ' + activeGmail);

  r = await ask('cherche dans mes onglets météo');
  ok('« Cherche dans mes onglets météo »', /2 onglets/.test(r) && /Météo Paris/.test(r), r);

  r = await ask('ferme les onglets en double');
  console.log('   (journal) ' + JSON.stringify(await p.evaluate(() => Diag.errors.slice(-2))));
  await p.waitForTimeout(400);
  ok('« Ferme les doublons »', /1 doublon fermé/.test(r) && (await titles()).filter((t) => /Météo Paris/.test(t)).length === 1, r);

  r = await ask('mets la vidéo en pause');
  ok('« Mets la vidéo en pause »', /Pause sur Ma vidéo de chats/.test(r) && await video.evaluate(() => document.getElementById('v').paused), r);
  r = await ask('relance la vidéo');
  await video.waitForTimeout(400);
  ok('« Relance la vidéo »', /Lecture relancée/.test(r) && await video.evaluate(() => !document.getElementById('v').paused), r);

  r = await ask('fais une capture', 1200);
  ok('« Fais une capture » : image de l’onglet', /Capture de/.test(r) && await p.evaluate(() => !!(Capture.last && /^data:image\/jpeg/.test(Capture.last.dataUrl) && Capture.last.dataUrl.length > 5000)), r);

  r = await ask('range mes onglets');
  ok('« Range mes onglets »', /rangés|déjà en ordre/.test(r), r);

  const n0 = ctx.pages().length;
  r = await ask('ouvre wikipedia dans une nouvelle fenêtre', 1200);
  ok('« Ouvre Wikipédia dans une nouvelle fenêtre »', ctx.pages().length === n0 + 1 && /nouvelle fenêtre/.test(r), r);
  const n1 = ctx.pages().length;
  await p.evaluate(() => Sites.open('https://example.com/'));
  await p.waitForTimeout(1200);
  ok('Ouverture de site via l’extension (jamais bloquée par l’anti pop-up)', ctx.pages().length === n1 + 1);

  r = await ask("ferme l'onglet météo");
  await p.waitForTimeout(400);
  ok('« Ferme l’onglet météo »', /Météo Paris.*fermé/.test(r) && !(await titles()).some((t) => /Météo Paris/.test(t)), r);
  r = await ask("va sur l'onglet licorne");
  ok('Onglet introuvable : réponse polie + raison affichée', /pas pu|raison/.test(r) && await p.evaluate(() => /licorne/.test($('#problem').textContent)), r);

  // Sans l'extension : Jarvis le détecte et propose de l'installer
  const ctx2 = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const q = await ctx2.newPage();
  await q.goto(URL); await q.evaluate(() => { localStorage.clear(); localStorage.setItem('jarvis.clapThreshold', '9'); localStorage.setItem('jarvis.calibrated', 'true'); }); await q.reload();
  await q.fill('#setup-key', 'gsk_test'); await q.click('#setup-go'); await q.waitForTimeout(1500);
  const noext = await q.evaluate(async () => { window.SPOKEN = []; Voice.speak = (t) => { SPOKEN.push(t); return Promise.resolve(); }; View.set('hud'); await Jarvis.handle('liste mes onglets', performance.now()); return { ready: Ext.ready, said: SPOKEN.join(' '), panel: $('#tabs-list').textContent }; });
  ok('Sans extension : détecté et installation proposée', !noext.ready && /extension Chrome/.test(noext.said) && /Installer l’extension|pas installée/.test(noext.panel), noext.said);
  await ctx2.close();

  console.log(errs.length ? '⚠️  Erreurs JavaScript : ' + errs.join(' | ') : 'Aucune erreur JavaScript');
  console.log(`\nEXTENSION : ${pass} réussis, ${fail} échoués`);
  await ctx.close();
  process.exit(fail ? 1 : 0);
})();
