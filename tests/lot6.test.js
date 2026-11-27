// Tests du LOT 6 : sauvegarde / restauration, aide vocale et visuelle, parcours complet.
// Lancement : node tests/lot6.test.js http://localhost:8772/
const { chromium } = require('playwright');
const fs = require('fs');
const URL = process.argv[2] || 'http://localhost:8772/';
(async () => {
  let pass = 0, fail = 0;
  const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? '✅ ' : '❌ ') + n + (x ? ' — ' + String(x).slice(0, 220) : '')); };
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const ctx = await b.newContext({ viewport: { width: 1366, height: 768 }, acceptDownloads: true });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.route('https://api.groq.com/**', (r) => {
    if (r.request().url().endsWith('/models')) return r.fulfill({ status: 200, contentType: 'application/json', body: '{"data":[]}' });
    return r.fulfill({ status: 200, contentType: 'text/event-stream', body: `data: ${JSON.stringify({ choices: [{ delta: { content: 'Avec plaisir, Monsieur.' } }] })}\n\ndata: [DONE]\n\n` });
  });
  const setup = async (pg) => {
    await pg.goto(URL);
    await pg.evaluate(() => { localStorage.clear(); localStorage.setItem('jarvis.clapThreshold', '9'); localStorage.setItem('jarvis.calibrated', 'true'); localStorage.setItem('jarvis.handControl', 'false'); });
    await pg.reload();
    await pg.fill('#setup-key', 'gsk_SECRET_groq_1234567890'); await pg.fill('#setup-gemini', 'AIzaSECRET_gemini_abcdefghij'); await pg.click('#setup-go'); await pg.waitForTimeout(1500);
    await pg.evaluate(() => { View.set('hud'); Jarvis.goActive(); window.SPOKEN = []; Voice.speak = (t, s) => { SPOKEN.push(t); s && s(); return Promise.resolve(); }; Voice.stream = (s) => ({ push: (t) => SPOKEN.push(t), close: () => Promise.resolve() }); });
  };
  await setup(p);
  const ask = async (q, wait = 400) => { await p.evaluate(() => { SPOKEN.length = 0; }); await p.evaluate((q) => Jarvis.handle(q, performance.now()), q); await p.waitForFunction(() => !Jarvis.busy, null, { timeout: 30000 }).catch(() => {}); await p.waitForTimeout(wait); return p.evaluate(() => SPOKEN.join(' ')); };

  console.log('— Aide —');
  let r = await ask("qu'est-ce que tu sais faire");
  ok('« Qu’est-ce que tu sais faire ? » : résumé oral à jour + panneau Aide', /globe/.test(r) && /mails/.test(r) && await p.evaluate(() => Panels.isOpen('panel-help')), r);
  const help = await p.evaluate(() => $('#help-body').textContent);
  ok('Panneau Aide : toutes les rubriques', ['HOLOGRAMMES', 'AU QUOTIDIEN', 'ONGLETS', 'SAUVEGARDE', 'PROBLÈME', 'GESTES DE LA MAIN'].every((w) => help.includes(w)));
  r = await ask('aide sur les gestes');
  ok('« Aide sur les gestes » lue à voix haute', /^Gestes de la main, Monsieur/.test(r) && !/[«»]/.test(r), r);
  r = await ask('aide sur les protocoles');
  ok('« Aide sur les protocoles »', /^Protocoles, Monsieur/.test(r), r);

  console.log('— Sauvegarde —');
  await ask('retiens que j’adore le thé earl grey', 300);
  await ask('note que le code du portail est 1234', 200);
  await ask('crée un protocole soir qui lance la radio jazz et donne la météo', 200);
  await p.evaluate(() => Settings.open());
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#set-export')]);
  const file = await dl.path(); const json = fs.readFileSync(file, 'utf8'); const d = JSON.parse(json);
  ok('Export : fichier JSON téléchargé', d.app === 'jarvis' && /jarvis-sauvegarde-\d{4}-\d\d-\d\d\.json/.test(dl.suggestedFilename()), dl.suggestedFilename());
  ok('Export : mémoire, notes, protocoles inclus', JSON.stringify(d.data.facts || []).includes('earl grey') && JSON.stringify(d.data.notes || '').includes('portail') && d.data.customProtocols && d.data.customProtocols.soir, Object.keys(d.data).join(','));
  ok('Export : AUCUNE clé API', !/gsk_|AIza|SECRET/.test(json) && !d.data.groqkey && !d.data.geminikey);
  await p.check('#set-export-keys');
  const [dl2] = await Promise.all([p.waitForEvent('download'), p.click('#set-export')]);
  const d2 = JSON.parse(fs.readFileSync(await dl2.path(), 'utf8'));
  ok('Export avec la case cochée : clés incluses (choix de Monsieur)', d2.withKeys && d2.data.groqkey === 'gsk_SECRET_groq_1234567890');
  await p.evaluate(() => Settings.close());

  // Restauration dans un navigateur vierge
  const q = await ctx.newPage();
  await q.goto(URL); await q.evaluate(() => { localStorage.clear(); localStorage.setItem('jarvis.clapThreshold', '9'); localStorage.setItem('jarvis.calibrated', 'true'); localStorage.setItem('jarvis.handControl', 'false'); }); await q.reload();
  await q.fill('#setup-key', 'gsk_autre_cle'); await q.click('#setup-go'); await q.waitForTimeout(1200);
  const res = await q.evaluate((txt) => { const n = Backup.restore(txt); return { n, facts: Store.get('facts', []), proto: !!Store.get('customProtocols', {}).soir, key: Store.get('groqkey', '') }; }, json);
  ok('Import : mémoire et protocoles restaurés, clé actuelle conservée', res.n > 3 && res.facts.some((f) => /earl grey/.test(f)) && res.proto && res.key === 'gsk_autre_cle', JSON.stringify(res));
  const bad = await q.evaluate(() => { try { Backup.restore('{"hello":1}'); return 'accepté'; } catch (e) { return e.message; } });
  ok('Import d’un mauvais fichier : refus clair', /pas une sauvegarde de Jarvis/.test(bad), bad);
  await q.close();

  console.log('— Parcours complet —');
  const steps = [
    ['bonjour jarvis', /./], ['quelle heure est-il', /^Il est/], ['combien font 7 fois 6', /42/], ['convertis 3 miles en km', /4,828/],
    ['mets un minuteur de 5 minutes', /minuteur/i], ['rappelle-moi de boire de l’eau dans 20 minutes', /rappel|noté|entendu|Monsieur/i], ['liste mes protocoles', /soir/], ['protocole nuit', /nuit activé/], ['fin du protocole', /désactivé/],
    ['quelle heure est-il à New York', /À New York, il est/], ['ferme l’hologramme', /rangé/], ['raconte-moi une blague', /plaisir/], ['il y a un bug', /rapport|copié|presse-papiers|Monsieur/i]
  ];
  for (const [qq, re] of steps) { const rr = await ask(qq, 300); ok(`« ${qq} »`, re.test(rr), rr); }
  const report = await p.evaluate(() => Diag.report());
  ok('Rapport de bug : complet et sans clé', /RAPPORT DE BUG/.test(report) && /20 dernières|Phrases/.test(report) && !/gsk_SECRET|AIzaSECRET/.test(report));

  console.log(errs.length ? '⚠️  Erreurs JavaScript : ' + errs.join(' | ') : 'Aucune erreur JavaScript');
  console.log(`\nLOT 6 : ${pass} réussis, ${fail} échoués`);
  await b.close(); process.exit(fail ? 1 : 0);
})();
