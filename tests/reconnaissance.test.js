// Tests de la reconnaissance vocale : phrases complètes, pauses, redémarrages, mot « Jarvis », écho, interruption.
// Les événements de Chrome (morceaux intermédiaires / finaux) sont simulés fidèlement.
// Lancement : node tests/reconnaissance.test.js http://localhost:8772/
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const URL = process.argv[2] || 'http://localhost:8772/';
// « Ancien code » = la version de recognition.js juste avant le correctif (celle qui donnait « droite »)
const OLD = (() => {
  try {
    const cwd = __dirname + '/..';
    const commits = execSync('git log --format=%H -- js/recognition.js', { cwd }).toString().trim().split('\n');
    for (const c of commits) { const src = execSync(`git show ${c}:js/recognition.js`, { cwd }).toString(); if (src.includes('handleResult(results)')) return src; }
  } catch (e) {}
  return null;
})();

(async () => {
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const p = await b.newPage({ viewport: { width: 1366, height: 768 } });
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  let pass = 0, fail = 0;
  const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? '✅ ' : '❌ ') + n + (x ? ' — ' + x : '')); };
  await p.goto(URL);
  await p.evaluate(() => { localStorage.clear(); localStorage.setItem('jarvis.clapThreshold', '9'); localStorage.setItem('jarvis.calibrated', 'true'); });
  await p.reload();
  await p.fill('#setup-key', 'gsk_test'); await p.click('#setup-go');
  await p.waitForTimeout(800);
  await p.evaluate(() => {
    Clap.threshold = 9; View.set('hud');
    try { Ears.rec.onresult = null; Ears.rec.onend = null; Ears.rec.abort(); } catch (e) {}   // on pilote nous-mêmes les événements
    window.HANDLED = [];
    Jarvis.handle = (t) => { HANDLED.push(t); };                  // on capture la phrase envoyée au cerveau
    Jarvis.wake = (t) => { HANDLED.push('[réveil]' + (t ? ' ' + t : '')); };
    window.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    // Simulateur d'une session de reconnaissance Chrome
    window.Sim = {
      R: [],
      set(i, text, final) { const r = [{ transcript: text }]; r.isFinal = final; this.R[i] = r; Ears.onResult({ resultIndex: i, results: this.R }); },
      restart() { this.R = []; Ears.paused = false; Ears.rec.onend ? Ears.rec.onend() : null; },
      reset() { this.R = []; HANDLED.length = 0; Ears.cur = []; Ears.base = []; Ears.pending = ''; Ears.carry = ''; Ears.dropPrefix = ''; Ears.speaking = false; clearTimeout(Ears.timer); Ears.timer = null; }
    };
    Jarvis.mode = 'active'; Jarvis.activeUntil = Date.now() + 1e9;
  });
  // Rejoue « onend » de Chrome (session terminée) avec la vraie logique de Ears
  const restart = () => p.evaluate(() => {
    const keep = Ears.pending;
    Ears.carry = keep; Ears.cur = []; Ears.base = []; if (Ears.carry && !Ears.timer) Ears.arm(false);
    Sim.R = [];
  });
  const run = (fn) => p.evaluate(fn);

  console.log('— Le bug signalé : « Qu’est-ce que je tiens dans ma main droite ? » → « droite » —');
  const scenario = async () => {
    Sim.reset();
    Voice.spokenText = 'Certainement Monsieur, voici la réponse.';
    // Jarvis vient de parler : Chrome a capté l'écho dans le morceau 0, encore intermédiaire
    Ears.startSpeaking();
    Sim.set(0, 'certainement monsieur', false);
    Ears.stopSpeaking();
    // Monsieur parle : Chrome RÉUTILISE le morceau 0, puis crée le morceau 1
    await sleep(300); Sim.set(0, "qu'est-ce que je tiens", false);
    await sleep(300); Sim.set(0, "qu'est-ce que je tiens dans ma main", false);
    await sleep(300); Sim.set(0, "Qu'est-ce que je tiens dans ma main", true);
    await sleep(200); Sim.set(1, 'droite', false);
    await sleep(200); Sim.set(1, 'droite', true);
    await sleep(1500);
    return HANDLED.slice();
  };
  if (OLD) {
    // Ancien code (version publiée avant ce correctif)
    const before = await p.evaluate(async (src) => {
      const Old = eval('(() => {' + src.replace('const Ears = {', 'return {') + '})()');
      Old.onFinal = (t) => HANDLED.push(t); Old.onInterim = null; Old.onBarge = null;
      HANDLED.length = 0; Voice.spokenText = 'Certainement Monsieur, voici la réponse.';
      const R = [], set = (i, t, f) => { const r = [{ transcript: t }]; r.isFinal = f; R[i] = r; Old.handleResult(R, i); };
      Old.startSpeaking(); set(0, 'certainement monsieur', false); Old.stopSpeaking();
      await sleep(300); set(0, "qu'est-ce que je tiens", false);
      await sleep(300); set(0, "qu'est-ce que je tiens dans ma main", false);
      await sleep(300); set(0, "Qu'est-ce que je tiens dans ma main", true);
      await sleep(200); set(1, 'droite', false);
      await sleep(200); set(1, 'droite', true);
      await sleep(1500);
      return HANDLED.slice();
    }, OLD);
    console.log('   AVANT (ancien code) :', JSON.stringify(before));
  }
  const after = await p.evaluate(`(${scenario.toString()})()`);
  console.log('   APRÈS              :', JSON.stringify(after));
  ok('Phrase complète reçue', after.length === 1 && after[0] === "Qu'est-ce que je tiens dans ma main droite", JSON.stringify(after));

  console.log('— Phrases longues avec pauses —');
  let r = await run(async () => {
    Sim.reset();
    Sim.set(0, 'je voudrais', false); await sleep(500);
    Sim.set(0, 'je voudrais que tu', false); await sleep(500);
    Sim.set(0, 'je voudrais que tu me rappelles', true); await sleep(700);   // Chrome finalise à la pause
    Sim.set(1, "d'acheter du pain", false); await sleep(500);
    Sim.set(1, "d'acheter du pain demain matin", true); await sleep(1600);
    return HANDLED.slice();
  });
  ok('Pause de 0,7 s au milieu : une seule phrase', r.length === 1 && r[0] === "je voudrais que tu me rappelles d'acheter du pain demain matin", JSON.stringify(r));
  r = await run(async () => {
    Sim.reset();
    const steps = ['mets', 'mets une radio', 'mets une radio de jazz', 'mets une radio de jazz pas trop', 'mets une radio de jazz pas trop forte'];
    for (const s of steps) { Sim.set(0, s, false); await sleep(900); }     // le texte change toutes les 0,9 s
    Sim.set(0, steps[steps.length - 1], true); await sleep(1500);
    return HANDLED.slice();
  });
  ok('Jamais coupé tant que le texte change encore', r.length === 1 && r[0] === 'mets une radio de jazz pas trop forte', JSON.stringify(r));
  r = await run(async () => {
    Sim.reset();
    Sim.set(0, 'quelle heure est-il', true); await sleep(1600);   // vraie fin de phrase
    Sim.set(1, 'et quel temps fait-il', true); await sleep(1600);
    return HANDLED.slice();
  });
  ok('Deux phrases séparées par un vrai silence : deux envois', r.length === 2 && r[0] === 'quelle heure est-il' && r[1] === 'et quel temps fait-il', JSON.stringify(r));
  r = await run(async () => {
    Sim.reset(); Store.set('silenceMs', 2500);
    Sim.set(0, 'note que le plombier', false); await sleep(1500);   // longue hésitation
    Sim.set(0, 'note que le plombier passe jeudi', false); await sleep(2800);
    Store.set('silenceMs', 1200);
    return HANDLED.slice();
  });
  ok('Silence réglable (2,5 s) : longue hésitation tolérée', r.length === 1 && r[0] === 'note que le plombier passe jeudi', JSON.stringify(r));

  console.log('— Redémarrage de la reconnaissance en pleine phrase —');
  await run(() => { Sim.reset(); Sim.set(0, 'mets un minuteur', true); });
  await p.waitForTimeout(300);
  await restart();
  r = await run(async () => { Sim.set(0, 'de dix minutes pour les pâtes', false); await sleep(300); Sim.set(0, 'de dix minutes pour les pâtes', true); await sleep(1600); return HANDLED.slice(); });
  ok('Le début de phrase n’est pas perdu', r.length === 1 && r[0] === 'mets un minuteur de dix minutes pour les pâtes', JSON.stringify(r));

  console.log('— Mot « Jarvis » —');
  const wake = async (text, mode) => p.evaluate(async ([text, mode]) => {
    Sim.reset(); Jarvis.mode = mode; Jarvis.activeUntil = mode === 'active' ? Date.now() + 1e9 : 0;
    Sim.set(0, text, true); await sleep(1400);
    Jarvis.mode = 'active'; Jarvis.activeUntil = Date.now() + 1e9;
    return HANDLED.slice();
  }, [text, mode]);
  const cases = [
    ["Jarvis qu'est-ce que je tiens dans ma main droite", 'standby', "qu'est-ce que je tiens dans ma main droite", 'au début'],
    ["qu'est-ce que je tiens Jarvis dans ma main droite", 'standby', "qu'est-ce que je tiens dans ma main droite", 'au milieu'],
    ["qu'est-ce que je tiens dans ma main droite Jarvis", 'standby', "qu'est-ce que je tiens dans ma main droite", 'à la fin'],
    ["qu'est-ce que je tiens dans ma main droite", 'active', "qu'est-ce que je tiens dans ma main droite", 'absent (conversation en cours)'],
    ["Hey Jarvis, dis-moi l'heure", 'standby', "dis-moi l'heure", '« Hey Jarvis, dis-moi… »'],
    ['Dis Jarvis quelle heure est-il', 'standby', 'quelle heure est-il', '« Dis Jarvis… »'],
    ['Jarvis, dis moi tout sur Marie Curie', 'standby', 'dis moi tout sur Marie Curie', '« dis » après Jarvis gardé']
  ];
  for (const [text, mode, want, label] of cases) {
    const got = await wake(text, mode);
    ok(`Jarvis ${label}`, got.length === 1 && got[0] === want, `« ${text} » → ${JSON.stringify(got)}`);
  }
  const sb = await wake('quelle heure est-il', 'standby');
  ok('Sans « Jarvis » en veille : ignoré (normal)', sb.length === 0, JSON.stringify(sb));

  console.log('— Écho et interruption —');
  const ec = await run(() => { Voice.spokenText = "Quelle belle journée, Monsieur. Le soleil brille."; return [Ears.stripEcho('quelle heure est-il'), Ears.stripEcho('quelle belle journée monsieur attends quelle heure est-il'), Ears.stripEcho('le soleil')]; });
  ok('Un mot en commun avec Jarvis n’est jamais retiré', ec[0] === 'quelle heure est-il', ec[0]);
  ok('L’écho en tête de phrase est retiré', ec[1] === 'attends quelle heure est-il', ec[1]);
  ok('Phrase entièrement semblable à l’écho : jamais vidée', ec[2] === 'le soleil', ec[2]);
  r = await run(async () => {
    Sim.reset();
    let interrupted = false;
    Voice.speaking = true; Jarvis.busy = true; Voice.spokenText = 'Certainement Monsieur. Les étoiles naissent dans des nuages de gaz.';
    const oi = Jarvis.interrupt.bind(Jarvis); Jarvis.interrupt = () => { interrupted = true; Voice.speaking = false; Jarvis.busy = false; Ears.speaking = false; return true; };
    Ears.startSpeaking();
    Sim.set(0, 'certainement monsieur les étoiles', false);           // écho
    const stillAfterEcho = !interrupted;
    Sim.set(0, 'certainement monsieur les étoiles attends quelle heure est-il', false);   // Monsieur parle par-dessus
    await sleep(200); Sim.set(0, 'certainement monsieur les étoiles attends quelle heure est-il', true);
    await sleep(1400);
    Jarvis.interrupt = oi; Jarvis.busy = false; Voice.speaking = false;
    return { stillAfterEcho, interrupted, handled: HANDLED.slice() };
  });
  ok('Écho seul : pas d’interruption', r.stillAfterEcho);
  ok('Monsieur parle : interruption', r.interrupted);
  ok('… et sa phrase est envoyée sans l’écho', r.handled.length === 1 && r.handled[0] === 'attends quelle heure est-il', JSON.stringify(r.handled));

  console.log('— Nouvelle demande pendant que Jarvis réfléchit —');
  r = await run(async () => {
    Sim.reset(); Jarvis.busy = true; Voice.speaking = false;
    Sim.set(0, 'non plutôt mets du jazz', true); await sleep(1300);
    const out = { handled: HANDLED.slice(), busy: Jarvis.busy }; Jarvis.busy = false; return out;
  });
  ok('La nouvelle phrase remplace la demande en cours (au lieu d’être ignorée)', r.handled.length === 1 && r.handled[0] === 'non plutôt mets du jazz', JSON.stringify(r));

  console.log('— Sous-titres « ce que Jarvis entend » —');
  await run(() => { Store.set('showHearing', true); Captions.refresh(); });
  const cap = await run(async () => {
    Sim.reset();
    Sim.set(0, 'ouvre youtube', false);
    const live = $('#captions .cl').textContent;
    Sim.set(0, 'ouvre youtube', true); await sleep(1000);
    return { live, sent: $('#captions .cs').textContent, visible: !$('#captions').classList.contains('hidden') };
  });
  ok('Sous-titre en direct', cap.visible && /J’ENTENDS\s*ouvre youtube/.test(cap.live), cap.live);
  ok('Phrase finale envoyée affichée', /ENVOYÉ\s*« ouvre youtube »/.test(cap.sent), cap.sent);
  await p.screenshot({ path: process.argv[3] || '/tmp/captions.png' });
  await run(() => Settings.open());
  ok('Réglages présents dans ⚙', await p.evaluate(() => $('#set-silence').value === '1200' && $('#set-captions').checked && /1,2 s/.test($('#set-silence-val').textContent)));

  console.log(errs.length ? '⚠️  Erreurs JavaScript : ' + errs.join(' | ') : 'Aucune erreur JavaScript');
  console.log(`\nRECONNAISSANCE : ${pass} réussis, ${fail} échoués`);
  await b.close();
  process.exit(fail ? 1 : 0);
})();
