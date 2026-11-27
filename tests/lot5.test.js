// Tests du LOT 5 : assistant du quotidien.
// Lancement : node tests/lot5.test.js http://localhost:8772/
const { chromium } = require('playwright');
const URL = process.argv[2] || 'http://localhost:8772/';
(async () => {
  let pass = 0, fail = 0;
  const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? '✅ ' : '❌ ') + n + (x ? ' — ' + String(x).slice(0, 240) : '')); };
  // « channel: chromium » : le navigateur complet (le mode sans tête léger refuse toujours les notifications)
  const b = await chromium.launch({ channel: 'chromium', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const ctx = await b.newContext({ viewport: { width: 1366, height: 768 } });
  await ctx.grantPermissions(['notifications'], { origin: URL.match(/^https?:\/\/[^\/]+/)[0] });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  const llm = [];
  await p.route('https://api.groq.com/**', (r) => {
    const url = r.request().url();
    if (url.endsWith('/models')) return r.fulfill({ status: 200, contentType: 'application/json', body: '{"data":[]}' });
    const body = JSON.parse(r.request().postData() || '{}');
    const sys = (body.messages[0] && body.messages[0].content) || '', last = body.messages.slice(-1)[0].content;
    llm.push({ sys: String(sys).slice(0, 80), last });
    let content = 'Très bien, Monsieur.';
    if (/e-mails/.test(sys)) content = '{"to":"","nom":"Paul","objet":"Retard ce soir","corps":"Bonjour Paul,\\n\\nJe serai en retard d’une demi-heure ce soir.\\n\\nBien à toi,\\nTristan"}';
    else if (/Traduis/.test(sys)) content = 'Good morning, how are you?';
    else if (/citation/.test(last)) content = 'La patience est la mère de toutes les vertus, Monsieur.';
    const sse = body.stream;
    if (sse) return r.fulfill({ status: 200, contentType: 'text/event-stream', body: `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n` });
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content } }] }) });
  });
  await p.route('https://open.er-api.com/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ result: 'success', rates: { EUR: 1, USD: 1.08, GBP: 0.85 } }) }));
  await p.route('https://api.gdeltproject.org/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ articles: [{ title: 'Le budget adopté à l’Assemblée - Le Monde', url: 'https://a', domain: 'lemonde.fr' }, { title: 'Victoire des Bleus en finale', url: 'https://b', domain: 'lequipe.fr' }, { title: 'Une tempête attendue sur la Bretagne', url: 'https://c', domain: 'ouest-france.fr' }] }) }));
  await p.route('https://*.open-meteo.com/**', (r) => {
    const u = r.request().url();
    if (/geocoding/.test(u)) return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ results: [{ name: 'Paris', latitude: 48.85, longitude: 2.35 }] }) });
    return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ timezone: 'Europe/Paris', current: { temperature_2m: 12, apparent_temperature: 10, relative_humidity_2m: 70, weather_code: 3, wind_speed_10m: 14 }, daily: { temperature_2m_max: [14, 15], temperature_2m_min: [6, 7], precipitation_probability_max: [20, 40], weather_code: [3, 61] } }) });
  });
  await p.goto(URL);
  await p.evaluate(() => { localStorage.clear(); localStorage.setItem('jarvis.clapThreshold', '9'); localStorage.setItem('jarvis.calibrated', 'true'); localStorage.setItem('jarvis.handControl', 'false'); localStorage.setItem('jarvis.city', '"Paris"'); });
  await p.reload();
  await p.fill('#setup-key', 'gsk_test'); await p.click('#setup-go'); await p.waitForTimeout(1500);
  await p.evaluate(() => { View.set('hud'); Jarvis.goActive(); window.SPOKEN = []; Voice.speak = (t, s) => { SPOKEN.push(t); s && s(); return Promise.resolve(); }; Voice.stream = (s) => ({ push: (t) => SPOKEN.push(t), close: () => Promise.resolve() }); window.OPENED = []; window.open = (u) => { OPENED.push(u); return {}; }; });
  const ask = async (q, wait = 500) => { await p.evaluate(() => { SPOKEN.length = 0; }); await p.evaluate((q) => Jarvis.handle(q, performance.now()), q); await p.waitForFunction(() => !Jarvis.busy, null, { timeout: 30000 }).catch(() => {}); await p.waitForTimeout(wait); return p.evaluate(() => SPOKEN.join(' ')); };

  console.log('— Calculs (locaux, sans IA) —');
  const n0 = llm.length;
  for (const [q, exp] of [['combien font 12 fois 7', '84'], ['calcule 15 % de 80', '12'], ['racine carrée de 144', '12'], ['2 puissance 10', '1 024'], ['combien font 3,5 plus 1,25', '4,75'], ['(2 + 3) * 4', '20'], ['combien font 10 divisé par 4', '2,5']]) {
    const r = await ask(q, 200);
    ok(`« ${q} » → ${exp}`, r.replace(/ /g, ' ').includes('Cela fait ' + exp), r);
  }
  ok('Division par zéro : réponse polie', /zéro/.test(await ask('combien font 5 divisé par 0', 200)));
  ok('Calculs sans aucun appel à l’IA', llm.length === n0, llm.length - n0 + ' appels');
  ok('Question ordinaire non prise pour un calcul', await p.evaluate(() => Calc.answer('combien de temps pour aller à Lyon') === null && Calc.answer('quelle heure est-il') === null));

  console.log('— Conversions —');
  for (const [q, re] of [['convertis 10 km en miles', /10 kilomètres font 6,2137 miles/], ['100 degrés fahrenheit en celsius', /37,7778 degrés Celsius/], ['combien font 5 kilos en livres', /11,0231 livres/], ['convertis 2 litres en centilitres', /200 centilitres/]]) {
    const r = await ask(q, 200); ok(`« ${q} »`, re.test(r.replace(/ /g, ' ')), r);
  }
  let r = await ask('convertis 50 euros en dollars', 300);
  ok('« 50 euros en dollars » (taux du jour, API gratuite)', /50 euros font environ 54 dollars/.test(r), r);

  console.log('— Traduction —');
  r = await ask('traduis bonjour comment vas-tu en anglais', 300);
  ok('« Traduis … en anglais »', /En anglais, Monsieur : Good morning, how are you\?/.test(r) && llm.some((c) => /Traduis fidèlement le texte en anglais/.test(c.sys) && /bonjour comment vas-tu/i.test(c.last)), r);

  console.log('— Dictée —');
  r = await ask('mode dictée', 200);
  ok('« Mode dictée » démarre', /Dictez/.test(r) && await p.evaluate(() => Dictation.active && !$('#dictation').classList.contains('hidden')), r);
  await p.evaluate(() => { SPOKEN.length = 0; Jarvis.onHeard('acheter du pain virgule du lait et des œufs point', performance.now()); Jarvis.onHeard('appeler le garage demain', performance.now()); });
  ok('Phrases dictées notées (ponctuation dictée)', await p.evaluate(() => $('#dictation-text').textContent === 'Acheter du pain, du lait et des œufs. Appeler le garage demain'), await p.evaluate(() => $('#dictation-text').textContent));
  await p.evaluate(() => Jarvis.onHeard('fin de la dictée', performance.now())); await p.waitForTimeout(300);
  ok('« Fin de la dictée » → enregistrée dans les notes', await p.evaluate(() => !Dictation.active && Notes.list.some((n) => /Acheter du pain, du lait/.test(n.text) && /garage/.test(n.text))) && /Dictée enregistrée.*12 mots/.test(await p.evaluate(() => SPOKEN.join(' '))), await p.evaluate(() => SPOKEN.join(' ')));

  console.log('— Protocoles personnalisés —');
  r = await ask('crée un protocole matin qui donne la météo, lance un minuteur de 10 minutes et dis-moi une citation', 300);
  ok('Création « protocole matin » (3 étapes)', /Protocole matin créé.*3 étapes/.test(r) && await p.evaluate(() => CustomProtocols.list.matin.steps.length === 3), r);
  r = await ask('liste mes protocoles', 200);
  ok('« Liste mes protocoles »', /matin/.test(r) && /concentration/.test(r), r);
  const llm0 = llm.length;
  r = await ask('protocole matin', 600);
  ok('« Protocole matin » exécute toutes les étapes', /Protocole matin lancé/.test(r) && /12 degrés|12°/.test(r) && await p.evaluate(() => Timers.list.some((t) => t.dur === 600)) && /patience/.test(r) && llm.length === llm0 + 1, r);
  r = await ask('protocole concentration', 300);
  ok('Les protocoles d’origine marchent toujours', /concentration activé/.test(r), r);
  await ask('fin du protocole', 200);
  r = await ask('supprime le protocole matin', 200);
  ok('« Supprime le protocole matin »', /supprimé/.test(r) && await p.evaluate(() => !CustomProtocols.list.matin), r);

  console.log('— Briefing complet —');
  r = await ask('fais-moi un briefing', 600);
  ok('Briefing : heure, météo, rappels, actus du jour', /briefing/.test(r) && /Il est/.test(r) && /12 degrés|12°/.test(r) && /rappel/.test(r) && /À la une : Le budget adopté à l’Assemblée ; Victoire des Bleus/.test(r), r);

  console.log('— Mail —');
  r = await ask('écris un mail à Paul pour lui dire que je serai en retard ce soir', 600);
  const mail = await p.evaluate(() => ({ open: Panels.isOpen('panel-mail'), subject: $('#mail-subject').value, body: $('#mail-body').value, href: $('#mail-open').href, opened: OPENED.slice(-1)[0] || '' }));
  ok('Brouillon rédigé et lu à voix haute', /Voici le brouillon pour Paul/.test(r) && /Objet : Retard ce soir/.test(r) && /demi-heure/.test(r), r);
  ok('Panneau Mail rempli + lien Gmail', mail.open && mail.subject === 'Retard ce soir' && /mail\.google\.com\/mail\/\?view=cm/.test(mail.href) && /su=Retard%20ce%20soir/.test(mail.href), JSON.stringify(mail).slice(0, 200));
  ok('Gmail ouvert sur le brouillon', /mail\.google\.com/.test(mail.opened), mail.opened.slice(0, 80));
  ok('Adresse dictée reconnue', await p.evaluate(() => Mail.spokenEmail('envoie un mail à paul point martin arobase gmail point com') === 'paul.martin@gmail.com'));

  console.log('— Notifications et alertes proactives —');
  const notif = await p.evaluate(async () => { const ok = await Notify.ensure(); const sent = await Notify.send('J.A.R.V.I.S.', 'Test'); const reg = await navigator.serviceWorker.getRegistration(); const list = reg ? await reg.getNotifications() : []; return { ok, sent, n: list.length, perm: Notification.permission }; });
  ok('Notification système envoyée (service worker)', notif.ok && notif.sent && notif.n >= 1, JSON.stringify(notif));
  const pre = await p.evaluate(() => { Jarvis.queue.length = 0; const now = Date.now(); Reminders.list.push({ id: 1, at: now + 4 * 60000 + 30000, text: 'appeler maman', created: now - 30 * 60000 }); Proactive.tick(); return Jarvis.queue.slice(); });
  ok('Rappel imminent : alerte 5 min avant', pre.some((t) => /dans 5 minutes : appeler maman/.test(t)), JSON.stringify(pre));
  const brk = await p.evaluate(() => { Jarvis.queue.length = 0; Proactive.screenMs = Proactive.BREAK_MS - 1000; Proactive.lastTick = Date.now() - 2000; Proactive.tick(); return Jarvis.queue.slice(); });
  ok('Pause conseillée après 1 h d’écran', brk.some((t) => /une heure d’écran/.test(t)), JSON.stringify(brk));
  const due = await p.evaluate(async () => { const reg = await navigator.serviceWorker.getRegistration(); (await reg.getNotifications()).forEach((n) => n.close()); Object.defineProperty(document, 'hidden', { value: true, configurable: true }); Reminders.add(Date.now() - 10, 'sortir le chien'); Reminders.tick(); await new Promise((r) => setTimeout(r, 400)); const l = await reg.getNotifications(); delete document.hidden; return l.map((n) => n.body); });
  ok('Rappel échu en arrière-plan → notification système', due.some((t) => /sortir le chien/.test(t)), JSON.stringify(due));

  ok('Non-régression : météo et minuteur', /12/.test(await ask('quel temps fait-il', 300)) && /minuteur/i.test(await ask('mets un minuteur de 2 minutes', 200)));

  console.log(errs.length ? '⚠️  Erreurs JavaScript : ' + errs.join(' | ') : 'Aucune erreur JavaScript');
  console.log(`\nLOT 5 : ${pass} réussis, ${fail} échoués`);
  await b.close(); process.exit(fail ? 1 : 0);
})();
