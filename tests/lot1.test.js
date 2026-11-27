// Tests automatiques du LOT 1 (cerveau et conversation). Services externes simulés.
// Lancement : node tests/lot1.test.js http://localhost:8771/
const { chromium } = require('playwright');
const URL = process.argv[2] || 'http://localhost:8771/';

(async () => {
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const ctx = await b.newContext({ viewport: { width: 1366, height: 768 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  let pass = 0, fail = 0;
  const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? '✅ ' : '❌ ') + n + (x ? ' — ' + String(x).slice(0, 160) : '')); };

  // ---------- Services simulés ----------
  const S = { groq: 'ok', gemini: 'ok', browser: 'ok', gdelt: 'ok', wiki: 'ok', calls: [], groqVision: 'ok' };
  const sse = (text) => text.match(/\S+\s*|\n/g).map((t) => 'data: ' + JSON.stringify({ choices: [{ delta: { content: t } }] }) + '\n\n').join('') + 'data: [DONE]\n\n';
  const json = (route, status, obj) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(obj) });
  await p.route('https://api.groq.com/**', async (r) => {
    const url = r.request().url();
    if (url.endsWith('/models')) return json(r, 200, { data: ['openai/gpt-oss-20b', 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b'].map((id) => ({ id })) });
    const body = JSON.parse(r.request().postData() || '{}');
    const sys = (body.messages && body.messages[0] && typeof body.messages[0].content === 'string') ? body.messages[0].content : '';
    S.calls.push({ prov: 'groq', model: body.model, stream: body.stream, tools: body.tools, sys, user: JSON.stringify(body.messages.slice(-1)) });
    if (body.tools) {
      if (S.browser === 'ok') return json(r, 200, { choices: [{ message: { content: '**Selon la presse**, la fusée Ariane 7 a décollé ce matin 【1†L2】. Le lancement est un succès.' } }] });
      return json(r, 400, { error: { message: 'tool browser_search is not available on your plan' } });
    }
    if (Array.isArray(body.messages.slice(-1)[0].content)) {   // vision
      if (S.groqVision === '404') return json(r, 404, { error: { message: 'The model `qwen/qwen3.8-27b` does not exist', code: 'model_not_found' } });
      return json(r, 200, { choices: [{ message: { content: 'Vision Groq : une tasse, Monsieur.' } }] });
    }
    if (S.groq === '429') return json(r, 429, { error: { message: 'Rate limit reached', code: 'rate_limit_exceeded' } });
    if (S.groq === 'down') return r.abort('failed');
    if (!body.stream) return json(r, 200, { choices: [{ message: { content: S.completeContent || '{"resume":"Monsieur prépare un voyage à Lisbonne.","faits":["Monsieur s\'appelle Tristan","Monsieur adore le jazz"]}' } }] });
    let text = S.groqText || 'Fort bien, Monsieur. Voici ma réponse.';
    return r.fulfill({ status: 200, contentType: 'text/event-stream', headers: { 'access-control-allow-origin': '*' }, body: sse(text) });
  });
  await p.route('https://generativelanguage.googleapis.com/**', async (r) => {
    const url = r.request().url();
    if (url.endsWith('/models')) return json(r, 200, { data: ['models/gemini-3.5-flash-lite', 'models/gemini-3.6-flash', 'models/gemini-3.8-flash'].map((id) => ({ id })) });
    const body = JSON.parse(r.request().postData() || '{}');
    S.calls.push({ prov: 'gemini', model: body.model, stream: body.stream, auth: r.request().headers().authorization });
    if (S.gemini === 'badkey') return json(r, 400, [{ error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } }]);
    if (S.gemini === 'down') return r.abort('failed');
    if (Array.isArray(body.messages.slice(-1)[0].content)) return json(r, 200, { choices: [{ message: { content: 'Vision Gemini : un stylo bleu, Monsieur.' } }] });
    if (!body.stream) return json(r, 200, { choices: [{ message: { content: '{"resume":"R","faits":[]}' } }] });
    return r.fulfill({ status: 200, contentType: 'text/event-stream', headers: { 'access-control-allow-origin': '*' }, body: sse('Ici Gemini, Monsieur. Groq se repose.') });
  });
  await p.route('https://api.gdeltproject.org/**', (r) => {
    S.calls.push({ prov: 'gdelt', url: r.request().url() });
    if (S.gdelt === 'limit') return r.fulfill({ status: 200, contentType: 'text/plain', headers: { 'access-control-allow-origin': '*' }, body: 'Please limit requests to one every 5 seconds' });
    return json(r, 200, { articles: [
      { title: 'Le Parlement adopte la loi sur l’énergie', url: 'https://exemple.fr/a', domain: 'lemonde.fr', seendate: '20261127T080000Z' },
      { title: 'Tempête sur la Bretagne : alerte orange', url: 'https://exemple.fr/b', domain: 'francetvinfo.fr', seendate: '20261127T070000Z' }] });
  });
  await p.route('https://fr.wikipedia.org/**', (r) => {
    const u = r.request().url();
    if (S.wiki === 'down') return r.abort('failed');
    if (u.includes('api.php')) return json(r, 200, { query: { search: [{ title: 'Ariane 7' }] } });
    return json(r, 200, { type: 'standard', title: 'Ariane 7', extract: 'Ariane 7 est un lanceur spatial européen. Il succède à Ariane 6.', content_urls: { desktop: { page: 'https://fr.wikipedia.org/wiki/Ariane_7' } } });
  });

  await p.goto(URL);
  await p.evaluate(() => { localStorage.clear(); localStorage.setItem('jarvis.clapThreshold', '9'); localStorage.setItem('jarvis.calibrated', 'true'); });
  await p.reload();
  await p.fill('#setup-key', 'gsk_test'); await p.fill('#setup-city', 'Paris'); await p.click('#setup-go');
  await p.waitForTimeout(800);
  // Voix simulée : chaque phrase « dure » 1,5 s (Chromium sans voix réelle termine instantanément)
  await p.evaluate(() => {
    Clap.threshold = 9; View.set('hud'); Jarvis.goActive();
    window.SPOKEN = [];
    const fake = { timers: [] };
    Voice.stop = () => { fake.timers.forEach(clearTimeout); fake.timers = []; Voice.speaking = false; (fake.resolvers || []).forEach((r) => r()); fake.resolvers = []; };
    Voice.speak = (text, onStart) => new Promise((res) => {
      Voice.speaking = true; Voice.spokenText = text; SPOKEN.push(text); onStart && onStart();
      (fake.resolvers = fake.resolvers || []).push(res);
      fake.timers.push(setTimeout(() => { Voice.speaking = false; res(); }, 300));
    });
    Voice.stream = (onStart) => {
      Voice.speaking = true; Voice.spokenText = '';
      let pending = 0, closed = false, resolveAll; const done = new Promise((r) => (resolveAll = r));
      (fake.resolvers = fake.resolvers || []).push(() => resolveAll());
      const check = () => { if (closed && pending <= 0) { Voice.speaking = false; resolveAll(); } };
      return {
        push: (t) => { SPOKEN.push(t); Voice.spokenText += ' ' + t; pending++; if (onStart && pending === 1) onStart(); fake.timers.push(setTimeout(() => { pending--; check(); }, window.SLOW_VOICE ? 1500 : 60)); },
        close: () => { closed = true; check(); return done; }
      };
    };
  });
  const say = async (cmd, wait = 1500) => {
    await p.evaluate(() => { SPOKEN.length = 0; });
    await p.evaluate((c) => Jarvis.handle(c, performance.now()), cmd);
    await p.waitForFunction(() => !Jarvis.busy && !Voice.speaking, null, { timeout: 20000 }).catch(() => {});
    await p.waitForTimeout(wait / 5);
    return p.evaluate(() => SPOKEN.join(' '));
  };
  const reset = () => { S.calls.length = 0; return p.evaluate(() => { Providers.cooldown = {}; Budget.win = {}; Budget.rest = {}; Budget.refusals = {}; Brain.skip.clear(); Brain.lastNoticeAt = Date.now(); }); };

  console.log('— 1. Multi-fournisseurs et bascule —');
  await reset();
  let r = await say('raconte-moi quelque chose');
  ok('Groq répond en principal', /Fort bien/.test(r) && S.calls.some((c) => c.prov === 'groq'), r);
  S.groq = '429'; await reset();
  r = await say('et maintenant ?');
  ok('Groq saturé, sans clé Gemini → temps d’attente annoncé', /Accordez-moi \d+ secondes/.test(r), r);
  await p.evaluate(() => Store.set('geminikey', 'AIzaTEST'));
  await reset(); await p.evaluate(() => { Brain.lastNoticeAt = 0; });
  r = await say('raconte encore');
  ok('Groq saturé → bascule automatique sur Gemini', /Ici Gemini/.test(r) && S.calls.some((c) => c.prov === 'gemini' && c.auth === 'Bearer AIzaTEST'), r);
  const geminiModel = S.calls.find((c) => c.prov === 'gemini').model;
  ok('Gemini : modèle gratuit rapide', geminiModel === 'gemini-3.5-flash-lite', geminiModel);
  ok('Relais annoncé à l’oral', /je passe sur Gemini/.test(r), r);
  S.calls.length = 0;
  r = await say('une autre question');
  ok('Modèles Groq saturés évités : la question suivante va directement à Gemini', /Ici Gemini/.test(r) && !S.calls.some((c) => c.prov === 'groq'), S.calls.map((c) => c.prov).join(','));
  S.groq = 'ok'; await reset();
  await p.evaluate(() => { Store.del('groqkey'); });
  r = await say('bonjour toi');
  ok('Clé Gemini seule (sans Groq) : fonctionne', /Ici Gemini|Bonjour/.test(r), r);
  await p.evaluate(() => Store.set('groqkey', 'gsk_test'));
  S.groq = 'down'; S.gemini = 'down'; await reset();
  r = await say('tu es là ?');
  ok('Réseau coupé (les deux) → message poli, pas de plantage', /joindre le service|me reposer|contretemps/.test(r) && !errs.length, r);
  S.groq = '429'; S.gemini = 'badkey'; await reset();
  r = await say('encore une');
  ok('Clé Gemini invalide → raison dite et affichée', /secours Gemini a échoué/.test(r) && await p.evaluate(() => /Gemini/.test($('#problem').textContent)), r);
  S.groq = 'ok'; S.gemini = 'ok'; await reset();

  console.log('— 2. Recherche web —');
  await p.evaluate(() => Store.del('browserSearchOff'));
  r = await say('quelles sont les actualités du jour');
  ok('Actualité via recherche web Groq', /Ariane 7/.test(r) && /consulte mes sources/.test(r) && S.calls.some((c) => c.tools), r);
  ok('Pas de markdown ni de référence lue à voix haute', !/[*【】#]/.test(r), r);
  S.browser = 'refuse'; await reset();
  r = await say('quoi de neuf aujourd\'hui');
  const synth = S.calls.find((c) => c.prov === 'groq' && c.stream && /Titres de presse/.test(c.sys));
  ok('Outil web refusé → presse du jour (GDELT) synthétisée par l’IA', !!synth && /Parlement adopte/.test(synth.sys) && /Fort bien/.test(r), r);
  ok('Repli mémorisé (l’outil n’est plus retenté avant 24 h)', await p.evaluate(() => !!Store.get('browserSearchOff', 0)));
  ok('Sources cliquables affichées', await p.evaluate(() => [...document.querySelectorAll('#transcript .sys a')].some((a) => /lemonde/.test(a.textContent))));
  S.gdelt = 'limit'; S.wiki = 'down'; await reset();
  r = await say('donne-moi les dernières nouvelles');
  ok('Toutes les sources en panne → réponse polie', /ne répondent pas pour le moment/.test(r), r);
  S.gdelt = 'ok'; S.wiki = 'ok'; await reset();
  S.groqText = 'Je consulte mes sources, Monsieur.\n§§[{"type":"recherche_web","url":"","secondes":0,"texte":"prix du lanceur Ariane 7"}]';
  r = await say('combien coûte un lancement d’Ariane 7');
  ok('L’IA décide elle-même de chercher sur le web (action recherche_web)', S.calls.some((c) => c.prov === 'gdelt' && /ariane/i.test(decodeURIComponent(c.url))), r);
  S.groqText = null; await reset();

  console.log('— 3. Interruption —');
  if (URL.startsWith('https')) console.log('   (ignoré sur le site en ligne : le faux serveur local n’est pas joignable depuis une page HTTPS — testé en local)');
  else {
  // Faux Groq qui diffuse vraiment mot à mot (250 ms puis un mot toutes les 30 ms)
  const { fork } = require('child_process');
  const mock = fork(require('path').join(__dirname, 'faux-groq.js'), [], { silent: true });
  await new Promise((r) => setTimeout(r, 800));
  await p.evaluate(() => { window.SLOW_VOICE = true; window.__oldUrl = Providers.groq.url; Providers.groq.url = 'http://localhost:8790/v1/chat/completions'; Providers.cooldown = {}; });
  await p.evaluate(() => { SPOKEN.length = 0; Jarvis.handle('comment naissent les étoiles', performance.now()); });
  await p.waitForFunction(() => Voice.speaking && SPOKEN.length >= 1, null, { timeout: 8000 });
  const echo = await p.evaluate(() => {
    window.__R = [];
    window.__set = (i, txt, fin) => { const r = [{ transcript: txt }]; r.isFinal = fin; __R[i] = r; Ears.onResult({ resultIndex: i, results: __R }); };
    Ears.paused = false;
    // Le micro capte la voix de Jarvis lui-même (écho)
    const words = Voice.spokenText.trim().split(' ').slice(0, 6).join(' ');
    __set(0, words, false);
    const still = Voice.speaking;
    __set(0, words, true);
    return { words, still: still && Voice.speaking };
  });
  ok('Écho de sa propre voix ignoré (Jarvis continue)', echo.still, echo.words);
  const barge = await p.evaluate(async () => {
    const before = SPOKEN.length;
    __set(1, 'attends quelle heure est-il', false);      // Monsieur parle par-dessus
    const stopped = !Voice.speaking && HUD.state === 'listening';
    __set(1, 'attends quelle heure est-il', true);
    await new Promise((r) => setTimeout(r, 2200));        // le flux de Groq aurait dû continuer pendant ce temps
    const after = SPOKEN.slice(before);
    return { stopped, before, after };
  });
  ok('Monsieur parle → Jarvis se tait et écoute', barge.stopped);
  ok('… puis répond à la nouvelle demande', barge.after.some((x) => /Il est \d+/.test(x)), barge.after.join(' | '));
  ok('La réponse interrompue est abandonnée (aucune phrase ajoutée ensuite)', !barge.after.some((x) => /étoiles|spectacle/.test(x)), `${barge.before} phrase(s) avant l’interruption ; après : ${barge.after.join(' | ')}`);
  ok('Requête Groq annulée (pas de quota gaspillé)', await p.evaluate(() => Jarvis.abortCtrl && Jarvis.abortCtrl.signal.aborted));
  await p.evaluate(() => { window.SLOW_VOICE = false; Providers.groq.url = window.__oldUrl; });
  mock.kill();
  await p.waitForFunction(() => !Jarvis.busy && !Voice.speaking, null, { timeout: 10000 }).catch(() => {});
  }

  console.log('— 4. Mémoire à long terme —');
  await reset();
  const mem = await p.evaluate(async () => {
    Memory.clear();
    for (let i = 0; i < 10; i++) Memory.addExchange('question ' + i, 'réponse ' + i);
    Memory.addExchange('Je pars à Lisbonne la semaine prochaine', 'Excellent choix, Monsieur.');
    await Memory.compact();
    return { len: Memory.history().length, summary: Memory.summary(), facts: Memory.facts(), prompt: /Lisbonne/.test(Brain.systemPrompt(false, '', 'parle-moi de mon voyage')) && /jazz/.test(Brain.systemPrompt(false, '', 'mets du jazz')) };
  });
  ok('Historique résumé automatiquement (quota économisé)', mem.len === 6 && /Lisbonne/.test(mem.summary), `${mem.len} messages gardés · « ${mem.summary} »`);
  ok('Faits durables extraits', mem.facts.includes('Monsieur adore le jazz') && mem.facts.includes('Monsieur s\'appelle Tristan'), mem.facts.join(' | '));
  ok('Résumé et faits fournis à l’IA', mem.prompt);
  ok('Pas de doublon de fait', await p.evaluate(() => { const n = Memory.facts().length; Memory.addFact('Monsieur adore le jazz.'); Memory.addFact('monsieur adore le jazz'); return Memory.facts().length === n; }));
  await p.evaluate(() => Settings.open());
  const shown = await p.$$eval('#mem-facts li', (l) => l.map((x) => x.textContent));
  ok('Mémoire visible dans ⚙', shown.some((t) => /jazz/.test(t)) && /Lisbonne/.test(await p.textContent('#mem-summary')), shown.join(' | '));
  await p.click('#mem-facts li:first-child .del');
  ok('Un fait peut être oublié depuis ⚙', (await p.$$('#mem-facts li')).length === shown.length - 1);
  await p.fill('#set-gemini', 'AIzaNOUVELLE'); await p.click('#set-save');
  ok('Clé Gemini enregistrée depuis ⚙', await p.evaluate(() => Store.get('geminikey') === 'AIzaNOUVELLE'));

  console.log('— 5. Personnalité et oral —');
  const pr = await p.evaluate(() => Brain.systemPrompt(false));
  ok('Majordome britannique, « Monsieur », réponses courtes, jamais de markdown', /majordome numérique britannique/.test(pr) && /Monsieur/.test(pr) && /UNE à DEUX phrases/.test(pr) && /sans markdown, liste, emoji ni URL/.test(pr));
  const cl = await p.evaluate(() => Voice.clean('## Titre\n**Bonjour** Monsieur, voir [ce lien](https://x.fr) ou https://y.com.\n- un\n- deux 【3†L1】 [2]'));
  ok('Nettoyage avant lecture (markdown, liens, références)', !/[#*\[\]【】]|https?:/.test(cl), cl);

  console.log('— 6. Vision avec secours —');
  S.groqVision = '404'; await reset();
  const vis = await p.evaluate(async () => { try { return await Vision.describe('qu’est-ce que je tiens'); } catch (e) { return 'ERREUR ' + e.message; } });
  ok('Modèle vision Groq indisponible → Gemini', /Vision Gemini/.test(vis) && S.calls.some((c) => c.prov === 'gemini'), vis);
  S.groqVision = 'ok';

  console.log('— 7. Erreurs micro —');
  const mic = await p.evaluate(() => { Jarvis.queue = []; Ears.rec.onerror({ error: 'not-allowed' }); return Jarvis.queue.join(' '); });
  ok('Micro refusé → Jarvis le signale poliment', /pas accès au micro/.test(mic), mic);

  console.log(errs.length ? '⚠️  Erreurs JavaScript : ' + errs.join(' | ') : 'Aucune erreur JavaScript');
  console.log(`\nLOT 1 : ${pass} réussis, ${fail} échoués`);
  await b.close();
  process.exit(fail ? 1 : 0);
})();
