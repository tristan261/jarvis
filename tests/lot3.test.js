// Tests du LOT 3 : vision webcam et analyse d'écran (avec et sans extension).
// Lancement : node tests/lot3.test.js http://localhost:8772/
const { chromium } = require('playwright');
const path = require('path');
const URL = process.argv[2] || 'http://localhost:8772/';
const EXT = path.join(__dirname, '..', 'extension');

(async () => {
  let pass = 0, fail = 0;
  const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? '✅ ' : '❌ ') + n + (x ? ' — ' + String(x).slice(0, 200) : '')); };
  const calls = [];
  const mock = async (page, opts = {}) => {
    await page.route('https://api.groq.com/**', (r) => {
      const url = r.request().url();
      if (url.endsWith('/models')) return r.fulfill({ status: 200, contentType: 'application/json', body: '{"data":[]}' });
      const body = JSON.parse(r.request().postData() || '{}');
      const last = body.messages.slice(-1)[0];
      const img = Array.isArray(last.content) ? last.content.find((c) => c.type === 'image_url') : null;
      const text = Array.isArray(last.content) ? last.content.find((c) => c.type === 'text').text : last.content;
      calls.push({ model: body.model, img: img ? img.image_url.url.slice(0, 30) : null, imgLen: img ? img.image_url.url.length : 0, text });
      if (opts.empty && img) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content: '' } }] }) });
      const answer = /écran/.test(text) ? 'Il s’agit de l’équation deux x plus six égale quatorze, Monsieur : on retire six puis on divise par deux, donc x vaut quatre.' : 'Vous tenez une tasse, Monsieur.';
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content: answer } }] }) });
    });
    await page.route('https://generativelanguage.googleapis.com/**', (r) => {
      const body = JSON.parse(r.request().postData() || '{"messages":[{"content":""}]}');
      calls.push({ model: body.model, gemini: true });
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content: 'Gemini voit une tasse, Monsieur.' } }] }) });
    });
  };
  const setup = async (p, gemini) => {
    await p.goto(URL);
    await p.evaluate(() => { localStorage.clear(); localStorage.setItem('jarvis.clapThreshold', '9'); localStorage.setItem('jarvis.calibrated', 'true'); });
    await p.reload();
    await p.fill('#setup-key', 'gsk_test'); if (gemini) await p.fill('#setup-gemini', 'AIzaTEST_abcdefghijklmnopqrstu');
    await p.click('#setup-go'); await p.waitForTimeout(1500);
    await p.evaluate(() => { View.set('hud'); Jarvis.goActive(); window.SPOKEN = []; Voice.speak = (t, s) => { SPOKEN.push(t); s && s(); return Promise.resolve(); }; Voice.stream = (s) => ({ push: (t) => { SPOKEN.push(t); }, close: () => Promise.resolve() }); });
  };
  const ask = async (p, q, wait = 500) => { await p.evaluate(() => { SPOKEN.length = 0; }); await p.evaluate((q) => Jarvis.handle(q, performance.now()), q); await p.waitForFunction(() => !Jarvis.busy, null, { timeout: 45000 }).catch(() => {}); await p.waitForTimeout(wait); return p.evaluate(() => SPOKEN.join(' ')); };

  console.log('— Avec l’extension : « regarde mon écran » sans aucun clic —');
  const ctx = await chromium.launchPersistentContext('', { channel: 'chromium', headless: true, viewport: { width: 1366, height: 768 }, args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const blank = ctx.pages()[0];
  const ex = await ctx.newPage(); await ex.goto(URL.replace(/\/$/, '') + '/tests/pages/exercice.html');
  if (blank) await blank.close();
  const p = await ctx.newPage(); await mock(p); await setup(p);
  let r = await ask(p, 'regarde mon écran et aide-moi avec cet exercice', 800);
  const sc = calls.find((c) => c.img && /écran/.test(c.text));
  ok('Capture de la page consultée envoyée à la vision', !!sc && sc.img.startsWith('data:image/jpeg') && sc.imgLen > 10000 && /Exercice de maths/.test(sc.text), sc && `${sc.model}, image ${Math.round(sc.imgLen / 1024)} Ko`);
  ok('Explication à l’oral', /x vaut quatre/.test(r), r);
  ok('Vignette de la capture affichée', await p.evaluate(() => /Analyse de l’écran/.test($('#transcript').textContent) && !!document.querySelector('#transcript img.snap.capture')));
  r = await ask(p, "qu'est-ce que je tiens");
  ok('Vision webcam (toujours là)', /tasse/.test(r), r);
  await ctx.close();

  console.log('— Sans extension : bouton « Partager mon écran » —');
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--auto-select-desktop-capture-source=Entire screen', '--enable-usermedia-screen-capturing', '--allow-http-screen-capture'] });
  const q = await (await b.newContext({ viewport: { width: 1366, height: 768 } })).newPage();
  await mock(q); await setup(q);
  calls.length = 0;
  await q.evaluate(() => { SPOKEN.length = 0; window.__p = Jarvis.handle('regarde mon écran', performance.now()); });
  await q.waitForSelector('#share-ask:not(.hidden)', { timeout: 8000 });
  ok('Bouton « Partager mon écran » affiché (Chrome exige un clic)', await q.isVisible('#share-go'));
  await q.click('#share-go');
  await q.waitForFunction(() => !Jarvis.busy, null, { timeout: 30000 }).catch(() => {});
  await q.waitForTimeout(500);
  r = await q.evaluate(() => SPOKEN.join(' '));
  const shared = calls.find((c) => c.img);
  ok('Après le clic : image de l’écran analysée, partage arrêté', !!shared && /x vaut quatre|Monsieur/.test(r) && await q.evaluate(() => $('#share-ask').classList.contains('hidden')), r || JSON.stringify(calls.slice(-1)));
  await q.evaluate(() => { SPOKEN.length = 0; window.__p = Jarvis.handle('regarde mon écran', performance.now()); });
  await q.waitForSelector('#share-ask:not(.hidden)', { timeout: 8000 });
  await q.click('#share-cancel');
  await q.waitForFunction(() => !Jarvis.busy, null, { timeout: 15000 }).catch(() => {});
  r = await q.evaluate(() => SPOKEN.join(' '));
  ok('Partage annulé : réponse polie + astuce affichée', /annulé/.test(r) && await q.evaluate(() => /extension Chrome/.test($('#problem').textContent)), r);
  await b.close();

  console.log('— Réponse vide d’un modèle vision → modèle suivant —');
  const b2 = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const v = await (await b2.newContext()).newPage();
  await mock(v, { empty: true }); await setup(v, true);
  calls.length = 0;
  r = await ask(v, "qu'est-ce que je tiens", 400);
  ok('Groq renvoie une réponse vide → Gemini répond', /Gemini voit une tasse/.test(r) && calls.some((c) => c.gemini), r);
  await b2.close();

  console.log(`\nLOT 3 : ${pass} réussis, ${fail} échoués`);
  process.exit(fail ? 1 : 0);
})();
