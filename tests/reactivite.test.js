const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const ok = (n, c, x = '') => console.log((c ? '✅ ' : '❌ ') + n + (x ? ' — ' + x : ''));
  await p.goto(process.argv[2]);
  await p.evaluate(() => { localStorage.clear(); localStorage.setItem('jarvis.clapThreshold', '9'); localStorage.setItem('jarvis.calibrated', 'true'); });
  await p.reload();
  await p.fill('#setup-key', 'gsk_test'); await p.fill('#setup-city', 'Paris'); await p.click('#setup-go');
  await p.waitForTimeout(600);
  await p.evaluate(() => { Clap.threshold = 9; Brain.URL = 'http://localhost:8790/v1/chat/completions'; Store.set('deadModels', []); Memory.COMPACT_AT = 999; View.set('hud'); Jarvis.goActive(); Debug.setEnabled(true);
    // instrumentation
    window.T = []; const os = Voice.stream.bind(Voice);
    Voice.stream = (cb) => { const s = os(cb); const push = s.push; s.push = (x) => { T.push({ ev: 'phrase', x, t: performance.now() }); push(x); }; return s; };
    const sp = Voice.speak.bind(Voice); Voice.speak = (x, cb) => { T.push({ ev: 'speak', x, t: performance.now() }); return sp(x, cb); };
  });

  // --- 2. Fin de parole : 1,2 s de silence (réglable) ; ~0,7 s si Chrome a déjà finalisé ---
  const ep = await p.evaluate(async () => {
    const got = []; const orig = Ears.onFinal; Ears.paused = false;
    Ears.onFinal = (t, tEnd) => got.push({ t, at: performance.now(), tEnd });
    let R = [];
    const set = (i, txt, fin) => { const r = [{ transcript: txt }]; r.isFinal = fin; R[i] = r; Ears.onResult({ resultIndex: i, results: R }); };
    const fresh = () => { R = []; Ears.cur = []; Ears.base = []; Ears.pending = ''; Ears.carry = ''; got.length = 0; };
    fresh();
    set(0, 'quelle', false); await new Promise(r => setTimeout(r, 200));
    set(0, 'quelle heure est', false); await new Promise(r => setTimeout(r, 200));
    set(0, 'quelle heure est-il', false); const tLast = performance.now();
    await new Promise(r => setTimeout(r, 1500));
    const a = got[0] ? { txt: got[0].t, delay: Math.round(got[0].at - tLast) } : null;
    // Chrome a déjà finalisé (il a lui-même détecté une pause) → délai réduit
    fresh();
    set(0, 'ouvre youtube', false); await new Promise(r => setTimeout(r, 100));
    const t1 = performance.now(); set(0, 'ouvre youtube', true);
    await new Promise(r => setTimeout(r, 1000));
    const bres = got[0] ? { txt: got[0].t, delay: Math.round(got[0].at - t1) } : null;
    // Chrome finalise après coup la même phrase : pas de second envoi
    fresh();
    set(0, 'mets une radio', false); await new Promise(r => setTimeout(r, 1400));
    set(0, 'mets une radio', true); await new Promise(r => setTimeout(r, 1400));
    const dup = got.length;
    Ears.onFinal = orig;
    return { a, b: bres, dup };
  });
  ok('Fin de parole après 1,2 s de silence', ep.a && ep.a.txt === 'quelle heure est-il' && ep.a.delay >= 1190 && ep.a.delay < 1320, JSON.stringify(ep.a));
  ok('Finale Chrome : délai réduit (~0,7 s)', ep.b && ep.b.delay >= 690 && ep.b.delay < 800, JSON.stringify(ep.b));
  ok('Pas de doublon quand Chrome finalise après coup', ep.dup === 1, 'transmissions : ' + ep.dup);

  // --- 3. Commandes locales : pas d'appel Groq, réponse immédiate ---
  const log0 = await (await fetch('http://localhost:8790/log')).json();
  await p.evaluate(() => { Weather.data = Weather.data || { city: 'Paris', temp: 3, feels: 0, humidity: 80, wind: 12, desc: 'couvert', icon: '☁️', min: 1, max: 6, rain: 20, tomorrow: { min: 0, max: 5, desc: 'pluie faible', rain: 70 } }; });
  const local = ['ouvre youtube', 'mets un minuteur de 5 minutes pour les pâtes', 'note que le plombier passe jeudi', 'quelle heure est-il', 'quel temps fait-il', 'monte le son', 'protocole nuit', 'fin du protocole', 'rappelle-moi d\'appeler maman dans 10 minutes', 'quel jour on est', 'cherche recette de crêpes', 'merci'];
  const lt = [];
  for (const cmd of local) {
    const r = await p.evaluate(async (cmd) => { T.length = 0; const t0 = performance.now(); Jarvis.handle(cmd, t0); while (!T.length && performance.now() - t0 < 3000) await new Promise(r => setTimeout(r, 2)); const ms = T.length ? T[0].t - t0 : null; while (Jarvis.busy || Voice.speaking) await new Promise(r => setTimeout(r, 20)); return { ms, x: T[0] && T[0].x }; }, cmd);
    lt.push(r.ms); console.log('   ' + cmd.padEnd(48) + ' → ' + (r.ms != null ? r.ms.toFixed(1) + ' ms' : '—') + '  « ' + (r.x || '').slice(0, 60) + ' »');
  }
  const log1 = await (await fetch('http://localhost:8790/log')).json();
  ok('Commandes simples traitées en local (0 appel Groq)', log1.length === log0.length, (log1.length - log0.length) + ' appel(s)');
  ok('Réponse locale immédiate', Math.max(...lt) < 60, 'max ' + Math.max(...lt).toFixed(1) + ' ms');
  ok('Minuteur / note / rappel créés', await p.evaluate(() => Timers.list.some(t => t.label === 'pâtes') && Notes.list.some(n => /plombier/.test(n.text)) && Reminders.list.some(r => /maman/.test(r.text))));

  // --- 4 & 5. Streaming + choix du modèle ---
  const runQ = (q) => p.evaluate(async (q) => {
    T.length = 0; const t0 = performance.now(); let first = null;
    Jarvis.handle(q, t0);
    while ((Jarvis.busy || Voice.speaking) && performance.now() - t0 < 15000) { if (!first && T.length) first = T[0].t - t0; await new Promise(r => setTimeout(r, 2)); }
    if (!first && T.length) first = T[0].t - t0;
    return { first, phrases: T.map(x => x.x), total: performance.now() - t0, model: Brain.lastModel };
  }, q);
  const q1 = await runQ('comment naissent les étoiles');   // 1re fois : le modèle rapide arrêté est détecté
  const log2 = await (await fetch('http://localhost:8790/log')).json(); const calls1 = log2.slice(log1.length);
  await runQ('dis-moi quelque chose');  // chauffe
  const log2b = await (await fetch('http://localhost:8790/log')).json();
  const q2 = await runQ('raconte-moi une anecdote');
  const log3 = await (await fetch('http://localhost:8790/log')).json(); const calls2 = log3.slice(log2b.length);
  console.log('   1re question : modèles essayés', calls1.map(c => c.model).join(' → '));
  console.log('   2e question  : modèles essayés', calls2.map(c => c.model).join(' → '), '| stream', calls2[0].stream, '| effort', calls2[0].effort, '| max_tokens', calls2[0].max_tokens);
  ok('Plus aucun essai sur un modèle arrêté : un seul appel, au modèle rapide', !calls1.some((c) => /llama/.test(c.model)) && calls2.length === 1 && calls2[0].model === 'openai/gpt-oss-20b', calls1.map((c) => c.model).join(' → '));
  ok('Streaming : parle dès la 1re phrase', q2.first < 400 && q2.phrases.length >= 3, `1re phrase à ${Math.round(q2.first)} ms (serveur : 250 ms avant le 1er mot) ; ${q2.phrases.length} phrases enchaînées`);
  console.log('   phrases :', q2.phrases.map(x => '« ' + x.slice(0, 40) + ' »').join(' | '));
  const q3 = await runQ("explique-moi en détail pourquoi le ciel est bleu et compare avec le coucher de soleil");
  const log4 = await (await fetch('http://localhost:8790/log')).json(); const c3 = log4.slice(log3.length);
  ok('Question complexe → gros modèle', c3[0].model === 'openai/gpt-oss-120b', c3.map(c => c.model + ' max_tokens=' + c.max_tokens).join(', '));
  ok('Question simple → modèle rapide', calls2[0].model === 'openai/gpt-oss-20b' && calls2[0].max_tokens <= 300);
  const q4 = await runQ('fais un minuteur bizarre pour le thé');
  ok('Actions §§ en streaming', await p.evaluate(() => Timers.list.some(t => t.label === 'thé' && t.dur === 90)) && !q4.phrases.join(' ').includes('§'), q4.phrases.join(' | '));
  ok('Réponses courtes demandées', await p.evaluate(() => /UNE à DEUX phrases/.test(Brain.systemPrompt(false)) && /4 à 6 phrases/.test(Brain.systemPrompt(true))));

  // --- 7. Feedback instantané ---
  const fb = await p.evaluate(async () => { let ack = null; const o = Sound.ack.bind(Sound); Sound.ack = () => { ack = performance.now(); o(); }; const t0 = performance.now(); Jarvis.handle('raconte une blague', t0); await new Promise(r => setTimeout(r, 30)); const st = HUD.state; while (Jarvis.busy || Voice.speaking) await new Promise(r => setTimeout(r, 20)); return { ack: ack - t0, st }; });
  ok('Son + pulsation dès la fin de la phrase', fb.ack < 5 && fb.st === 'thinking', `son à ${fb.ack.toFixed(1)} ms, état « ${fb.st} »`);

  // --- 1. Chrono ---
  await p.waitForTimeout(300);
  const chrono = await p.evaluate(() => $('#debug-chrono').innerText);
  ok('Chrono de debug affiché', /CHRONO/.test(chrono) && /gpt-oss-20b/.test(chrono), chrono.split('\n').slice(0, 6).join(' / '));
  await p.screenshot({ path: process.argv[3] + 'chrono.png' });

  // --- 8. Préchauffage ---
  ok('Voix et connexion préchauffées au démarrage', await p.evaluate(() => /Voice\.warmup\(\)/.test(Jarvis.activate.toString()) && /Brain\.warmup\(\)/.test(Jarvis.activate.toString())) && (await p.$('link[rel=preconnect][href="https://api.groq.com"]')) !== null);
  console.log(errs.length ? 'ERREURS: ' + errs.join(' | ') : 'Aucune erreur JavaScript');
  await b.close();
})();
