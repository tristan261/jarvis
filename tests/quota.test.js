// Tests : quotas, rotation des modèles Groq, secours Gemini, erreurs exactes, test des clés, rapport de bug.
// Lancement : node tests/quota.test.js http://localhost:8772/
const { chromium } = require('playwright');
const URL = process.argv[2] || 'http://localhost:8772/';

(async () => {
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const ctx = await b.newContext({ viewport: { width: 1366, height: 768 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  let pass = 0, fail = 0;
  const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? '✅ ' : '❌ ') + n + (x ? ' — ' + String(x).slice(0, 230) : '')); };

  // Comportement des faux services, modèle par modèle : 'ok' | '429tpm' | '429rpd' | '403' | 'badkey' | 'empty'
  const M = {}; const calls = [];
  const sse = (text) => text.match(/\S+\s*/g).map((t) => 'data: ' + JSON.stringify({ choices: [{ delta: { content: t } }] }) + '\n\n').join('')
    + 'data: ' + JSON.stringify({ choices: [{ delta: {} }], x_groq: { usage: { prompt_tokens: 300, completion_tokens: 20, total_tokens: 320 } } }) + '\n\n' + 'data: [DONE]\n\n';
  const json = (r, status, obj) => r.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(obj) });
  const handle = async (r, prov) => {
    const url = r.request().url();
    if (url.endsWith('/models')) return json(r, 200, { data: [{ id: prov === 'gemini' ? 'models/gemini-autre-nom' : 'openai/gpt-oss-20b' }] });
    const body = JSON.parse(r.request().postData() || '{}');
    const sys = body.messages[0].role === 'system' ? body.messages[0].content : '';
    calls.push({ prov, model: body.model, max: body.max_tokens, sysLen: sys.length, n: body.messages.length, vision: Array.isArray(body.messages.slice(-1)[0].content), stream: body.stream });
    const mode = M[body.model] || M[prov] || 'ok';
    if (mode === '429tpm') return json(r, 429, { error: { message: `Rate limit reached for model \`${body.model}\` in organization org_x service tier on_demand on tokens per minute (TPM): Limit 8000, Used 7900, Requested 1200. Please try again in 7.5s.`, type: 'tokens', code: 'rate_limit_exceeded' } });
    if (mode === '429rpd') return json(r, 429, { error: { message: `Rate limit reached for model \`${body.model}\` on requests per day (RPD): Limit 1000, Used 1000, Requested 1. Please try again in 2m30s.`, code: 'rate_limit_exceeded' } });
    if (mode === '429gem') return json(r, 429, [{ error: { code: 429, message: 'Resource has been exhausted (e.g. check quota).', status: 'RESOURCE_EXHAUSTED' } }]);
    if (mode === '403') return json(r, 403, { error: { message: 'The model `qwen/qwen3.8-27b` is blocked at the organization level.', type: 'permissions_error' } });
    if (mode === 'badkey') return json(r, 400, [{ error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } }]);
    if (!body.stream) {
      if (body.messages.slice(-1)[0].content === 'Réponds juste : OK') return json(r, 200, { choices: [{ message: { content: 'OK' } }], usage: { prompt_tokens: 12, completion_tokens: 1, total_tokens: 13 } });
      return json(r, 200, { choices: [{ message: { content: prov === 'gemini' ? 'Vision Gemini : une tasse, Monsieur.' : 'Vision Groq : une tasse, Monsieur.' } }] });
    }
    return r.fulfill({ status: 200, contentType: 'text/event-stream', headers: { 'access-control-allow-origin': '*' }, body: sse(prov === 'gemini' ? 'Réponse de Gemini, Monsieur.' : `Réponse de ${body.model}, Monsieur.`) });
  };
  await p.route('https://api.groq.com/**', (r) => handle(r, 'groq'));
  await p.route('https://generativelanguage.googleapis.com/**', (r) => handle(r, 'gemini'));

  await p.goto(URL);
  await p.evaluate(() => { localStorage.clear(); localStorage.setItem('jarvis.clapThreshold', '9'); localStorage.setItem('jarvis.calibrated', 'true'); localStorage.setItem('jarvis.deadModels', JSON.stringify(['gemini-3.5-flash-lite', 'gemini-3.8-flash'])); });
  await p.reload();
  await p.fill('#setup-key', 'gsk_testABCDEFGHIJKLMNOP'); await p.fill('#setup-gemini', 'AIzaSyTEST_1234567890abcdefghijk'); await p.fill('#setup-city', 'Paris');
  await p.click('#setup-go');
  await p.waitForTimeout(1200);
  await p.evaluate(() => {
    Clap.threshold = 9; View.set('hud'); Jarvis.goActive();
    window.SPOKEN = [];
    Voice.speak = (t, onStart) => { SPOKEN.push(t); onStart && onStart(); return Promise.resolve(); };
    Voice.stream = (onStart) => ({ push: (t) => { SPOKEN.push(t); onStart && onStart(); }, close: () => Promise.resolve() });
  });
  const ask = async (q) => {
    await p.evaluate(() => { SPOKEN.length = 0; });
    await p.evaluate((q) => Jarvis.handle(q, performance.now()), q);
    await p.waitForFunction(() => !Jarvis.busy, null, { timeout: 15000 }).catch(() => {});
    await p.waitForTimeout(150);
    return p.evaluate(() => SPOKEN.join(' '));
  };
  const reset = () => { calls.length = 0; Object.keys(M).forEach((k) => delete M[k]); return p.evaluate(() => { Budget.win = {}; Budget.rest = {}; Budget.refusals = {}; Brain.skip.clear(); Providers.cooldown = {}; Brain.lastNoticeAt = 0; }); };

  console.log('— Anciens modèles rayés à tort —');
  ok('Ancienne liste « modèles retirés » effacée (Gemini n’est plus rayé)', await p.evaluate(() => !localStorage.getItem('jarvis.deadModels') && !Brain.dead().length), await p.evaluate(() => Brain.dead().join(',')));
  await p.waitForTimeout(500);
  ok('Le démarrage ne raye plus aucun modèle', await p.evaluate(() => !Brain.dead().length));

  console.log('— Tokens envoyés —');
  await reset();
  let r = await ask('raconte-moi une anecdote amusante');
  const c0 = calls[0];
  ok('Conversation simple : modèle léger', c0 && c0.model === 'openai/gpt-oss-20b', c0 && c0.model);
  ok('Consigne système courte (< 900 caractères ≈ 280 tokens)', c0 && c0.sysLen < 900, c0 && c0.sysLen + ' caractères');
  const sysTools = await p.evaluate(() => [Brain.systemPrompt(false, '', 'raconte une blague').length, Brain.systemPrompt(false, '', 'mets un minuteur de 5 minutes').length]);
  ok('Liste des outils seulement si utile', sysTools[1] > sysTools[0] + 200, `sans : ${sysTools[0]} car. · avec : ${sysTools[1]} car.`);
  await p.evaluate(() => { for (let i = 0; i < 9; i++) Memory.addExchange('question ' + i + ' ' + 'x'.repeat(600), 'réponse ' + i); Memory.addFact('Monsieur s’appelle Tristan'); Memory.addFact('Monsieur adore le jazz'); Memory.addFact('Monsieur est allergique aux noix'); });
  await reset();
  await ask('et que penses-tu de tout cela');
  ok('Seulement les 6 derniers messages, raccourcis', calls[0] && calls[0].n <= 8, calls[0] && calls[0].n + ' messages');
  const facts = await p.evaluate(() => [Brain.systemPrompt(false, '', 'mets du jazz'), Brain.systemPrompt(false, '', 'quelle heure est-il')]);
  ok('Mémoire filtrée selon la question', /jazz/.test(facts[0]) && !/jazz/.test(facts[1]) && /Tristan/.test(facts[1]) && !/noix/.test(facts[1]));
  ok('Résumé et contexte coûteux absents quand inutiles', !/Notes :|Rappels :|Minuteurs :|Musique :/.test(facts[1]));

  console.log('— Rotation entre modèles gratuits de Groq —');
  await reset(); M['openai/gpt-oss-20b'] = '429tpm';
  r = await ask('dis-moi quelque chose');
  ok('Quota d’un modèle atteint → modèle Groq suivant (pas Gemini)', /qwen\/qwen3.8-27b/.test(r) && !calls.some((c) => c.prov === 'gemini'), calls.map((c) => c.model).join(' → '));
  const ref = await p.evaluate(() => Budget.refusals['openai/gpt-oss-20b']);
  ok('Raison exacte enregistrée (tokens/minute, chiffres, attente)', ref && ref.kind === 'tokens/minute' && /limite 8000, utilisé 7900, demandé 1200/.test(ref.limit) && Math.abs(ref.wait - 7500) < 50, JSON.stringify(ref));
  calls.length = 0;
  r = await ask('et encore ?');
  ok('Le modèle saturé est évité ensuite (pas de 2e refus)', !calls.some((c) => c.model === 'openai/gpt-oss-20b'), calls.map((c) => c.model).join(' → '));
  await reset();
  await p.evaluate(() => { Budget.win['openai/gpt-oss-20b'] = [{ t: Date.now(), tokens: 7600 }]; });
  r = await ask('une question');
  ok('Quota presque plein (suivi local) → évité AVANT le refus', calls[0] && calls[0].model !== 'openai/gpt-oss-20b', calls.map((c) => c.model).join(' → '));

  console.log('— Secours Gemini —');
  await reset(); M.groq = '429tpm';
  r = await ask('parle-moi');
  const g = calls.find((c) => c.prov === 'gemini');
  ok('Tous les modèles Groq saturés → Gemini prend le relais', /Réponse de Gemini/.test(r), calls.map((c) => c.prov + ':' + c.model).join(' → '));
  ok('Gemini : Flash-Lite (plus gros quota), marge de réponse suffisante', g && g.model === 'gemini-3.5-flash-lite' && g.max >= 1500, g && `${g.model} max_tokens=${g.max}`);
  ok('Annonce orale du relais', /je passe sur Gemini/.test(r), r);
  r = await ask('encore');
  ok('Annonce pas répétée à chaque phrase', !/je passe sur Gemini/.test(r), r);
  await reset(); M.groq = '429tpm'; M.gemini = 'badkey';
  r = await ask('allô');
  const box = await p.evaluate(() => !$('#problem').classList.contains('hidden') && $('#problem').textContent);
  ok('Groq saturé + Gemini en échec → la vraie raison de Gemini est dite et affichée', /secours Gemini a échoué/.test(r) && /API key not valid/.test(box || ''), (r + ' || ' + box).slice(0, 220));
  await reset(); M.groq = '429tpm'; M.gemini = '429gem';
  r = await ask('allô ?');
  ok('« Accordez-moi N secondes » seulement en tout dernier recours', /Accordez-moi \d+ secondes, Monsieur\./.test(r) && !/me reposer/.test(r), r);
  await reset(); M.groq = '429rpd'; M.gemini = '429gem';
  r = await ask('et maintenant ?');
  ok('Quota du jour : attente estimée annoncée', /Accordez-moi \d+ secondes|environ \d+ minutes/.test(r), r);

  console.log('— Vision —');
  await reset(); M['qwen/qwen3.8-27b'] = '403';
  const vis = await p.evaluate(async () => { try { return await Vision.describe('qu’est-ce que je tiens'); } catch (e) { return 'ERREUR ' + (e.code || e.message); } });
  ok('Vision : refus 403 de Groq → Gemini (et ce n’est plus pris pour une clé invalide)', /Vision Gemini/.test(vis) && await p.evaluate(() => !Providers.resting('groq')), vis);
  const vc = calls.find((c) => c.vision && c.prov === 'gemini');
  ok('Vision Gemini : modèle gratuit acceptant les images', vc && vc.model === 'gemini-3.5-flash-lite', vc && vc.model);
  await reset(); M.groq = '403'; M.gemini = 'badkey';
  const vis2 = await p.evaluate(async () => { try { await Vision.describe('qu’est-ce que tu vois'); return 'pas d’erreur'; } catch (e) { return Problems.explain('vision', e) + ' || ' + $('#problem').textContent; } });
  ok('Vision en échec : erreur exacte affichée', /qwen|Gemini|API key not valid/.test(vis2), vis2);

  console.log('— Test des clés (⚙) —');
  await reset(); M['gemini-3.8-flash'] = '429gem'; M['qwen/qwen3.8-27b'] = '403';
  await p.evaluate(() => Settings.open());
  await p.click('#set-testkeys');
  await p.waitForFunction(() => /Terminé/.test($('#keytest').textContent), null, { timeout: 20000 });
  const kt = await p.textContent('#keytest');
  ok('Chaque modèle testé, réponse ou erreur exacte', /✅ Groq openai\/gpt-oss-20b/.test(kt) && /❌ Groq qwen\/qwen3.8-27b : 403/.test(kt) && /✅ Gemini gemini-3.5-flash-lite/.test(kt) && /❌ Gemini gemini-3.8-flash : 429 RATE_LIMIT/.test(kt), kt.split('\n').slice(0, 9).join(' / '));
  ok('Aucune clé affichée dans le test', !/gsk_test|AIzaSy/.test(kt));
  await p.click('#set-close');

  console.log('— Rapport de bug —');
  await p.evaluate(() => { Budget.refuse('openai/gpt-oss-20b', 'Rate limit reached on tokens per minute (TPM): Limit 8000, Used 7900, Requested 1200. Please try again in 7.5s.'); console.error('Erreur de test avec clé gsk_testABCDEFGHIJKLMNOP et AIzaSyTEST_1234567890abcdefghijk'); Captions.show('qu’est-ce que je tiens', 'sent'); });
  calls.length = 0;
  r = await ask('Jarvis il y a un bug');
  await p.waitForTimeout(300);
  const rep = await p.evaluate(() => $('#bug-report textarea').value);
  const clip = await p.evaluate(() => navigator.clipboard.readText()).catch(() => '');
  ok('Commande « il y a un bug » → rapport copié', /copié dans le presse-papiers/.test(r) && clip.startsWith('=== RAPPORT DE BUG'), r);
  ok('Rapport complet', ['Appareil', 'Navigateur', 'Permissions', 'État de Jarvis', 'Voix', 'Main', 'mode Performance', 'Quotas par modèle', 'x-ratelimit', 'Chrono', '20 dernières phrases', 'qu’est-ce que je tiens', 'Réponses de Jarvis', 'Erreurs', 'tokens/minute'].every((k) => rep.includes(k)),
    ['Appareil', 'Quotas par modèle', 'tokens/minute', '20 dernières phrases', 'Erreurs'].map((k) => k + ':' + rep.includes(k)).join(' '));
  ok('Aucune clé API dans le rapport', !/gsk_[A-Za-z0-9]{6}|AIza[0-9A-Za-z_\-]{10}/.test(rep) && /clé Groq masquée/.test(rep));
  await p.click('#br-close');
  await p.evaluate(() => Settings.open());
  await p.click('#set-bug'); await p.waitForTimeout(300);
  ok('Bouton « Signaler un bug » dans ⚙', await p.evaluate(() => !$('#bug-report').classList.contains('hidden')));
  await p.screenshot({ path: process.argv[3] || '/tmp/rapport.png' });

  console.log('— Tâches de fond —');
  const bg = await p.evaluate(() => {
    let n = 0; const o = Memory.compact.bind(Memory); Memory.compact = () => { n++; };
    Store.set('lastCompact', 0); Budget.win = {}; Budget.rest = {};
    Budget.win['openai/gpt-oss-20b'] = [{ t: Date.now(), tokens: 5000 }]; Budget.win['qwen/qwen3.8-27b'] = [{ t: Date.now(), tokens: 5000 }]; Budget.win['openai/gpt-oss-120b'] = [{ t: Date.now(), tokens: 5000 }];
    const sv = Store.get('geminikey'); Store.del('geminikey');
    Memory.compactIfQuiet(); const nearLimit = n;
    Budget.win = {}; Memory.compactIfQuiet(); const free = n;
    Memory.compactIfQuiet(); const again = n;
    Store.set('geminikey', sv); Memory.compact = o;
    return { nearLimit, free, again };
  });
  ok('Résumé jamais lancé quand le quota est entamé', bg.nearLimit === 0);
  ok('Résumé lancé quand le quota est libre, puis pas avant 15 min', bg.free === 1 && bg.again === 1, JSON.stringify(bg));

  console.log(errs.length ? '⚠️  Erreurs JavaScript : ' + errs.join(' | ') : 'Aucune erreur JavaScript');
  console.log(`\nQUOTAS : ${pass} réussis, ${fail} échoués`);
  await b.close();
  process.exit(fail ? 1 : 0);
})();
