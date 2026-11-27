// LOT 5 — Assistant du quotidien : notifications système, protocoles personnalisés, briefing complet,
// brouillons de mails, calculs, conversions, traduction, dictée, alertes proactives.

// ---------- Notifications système (même quand l'onglet est en arrière-plan) ----------
// Limite de Chrome : un onglet en arrière-plan n'exécute ses minuteries qu'environ une fois par minute
// après 5 minutes ; un rappel peut donc arriver jusqu'à une minute en retard si Jarvis n'est pas affiché.
const Notify = {
  supported: typeof Notification !== 'undefined',
  granted() { return this.supported && Notification.permission === 'granted'; },
  async ensure() {
    if (!this.supported || Notification.permission !== 'default') return this.granted();
    try { return (await Notification.requestPermission()) === 'granted'; } catch (e) { return false; }
  },
  async send(title, body) {
    if (!this.granted()) return false;
    const opts = { body, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: 'jarvis-' + Date.now(), renotify: true };
    try {
      const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
      if (reg) { await reg.showNotification(title, opts); return true; }
      new Notification(title, opts); return true;
    } catch (e) { Diag.error('notification', e.message); return false; }
  }
};

// ---------- Calculs (analyseur local sûr : jamais d'eval) ----------
const Calc = {
  // « combien font 12 fois 7 », « calcule 15 % de 80 », « racine carrée de 144 », « 2 puissance 10 »
  toExpr(text) {
    let t = ' ' + norm(text.replace(/\(/g, ' parenthese ouvrante ').replace(/\)/g, ' parenthese fermante ').replace(/(\d),(\d)/g, '$1.$2').replace(/%/g, ' pour cent ').replace(/[×x*](?=\s*\d)/g, ' fois ').replace(/÷/g, ' divise par ').replace(/\^/g, ' puissance ')
      .replace(/(\d)\.(\d)/g, '$1xdecx$2').replace(/(\d)\s*\+\s*(?=\d)/g, '$1 plus ').replace(/(\d)\s*-\s*(?=\d)/g, '$1 moins ').replace(/(\d)\s*\/\s*(?=\d)/g, '$1 divise par ')) + ' ';
    t = t.replace(/xdecx/g, '.').replace(/ (combien (font|fait|ca fait|egale?)|calcule[rz]?|ca fait|cela fait|egal|egale|resultat de|quel est le resultat de|dis moi|s il te plait|s il vous plait|stp|svp) /g, ' ');
    const words = { zero: 0, un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12, vingt: 20, trente: 30, cent: 100, mille: 1000 };
    t = t.replace(/ (zero|un|une|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|vingt|trente|mille)(?= )/g, (m, w) => ' ' + words[w]);
    t = t.replace(/ racine (carree )?de ([\d.]+)/g, ' sqrt($2)').replace(/ ([\d.]+) au carre/g, ' ($1^2)').replace(/ ([\d.]+) au cube/g, ' ($1^3)')
      .replace(/ ([\d.]+) pour ?cent (de|d|sur) ([\d.]+)/g, ' ($1/100*$3)')
      .replace(/ (plus) /g, ' + ').replace(/ (moins) /g, ' - ').replace(/ (fois|multiplie par|multiplies par) /g, ' * ').replace(/ (divise par|divises par|sur) /g, ' / ').replace(/ (puissance|exposant) /g, ' ^ ')
      .replace(/ parenthese ouvrante /g, ' ( ').replace(/ parenthese fermante /g, ' ) ');
    const expr = t.replace(/\s+/g, ' ').trim();
    return /^[\d.\s+\-*/^()sqrt]+$/.test(expr) && /\d/.test(expr) && /[+\-*/^]|sqrt/.test(expr) ? expr : null;
  },
  // Analyseur à descente récursive : + - * / ^ ( ) sqrt
  evaluate(expr) {
    const s = expr.replace(/\s+/g, ''); let i = 0;
    const peek = () => s[i];
    const num = () => { const m = s.slice(i).match(/^\d+(\.\d+)?/); if (!m) throw new Error('nombre attendu'); i += m[0].length; return parseFloat(m[0]); };
    const atom = () => {
      if (s.startsWith('sqrt(', i)) { i += 5; const v = add(); if (s[i++] !== ')') throw new Error(')'); if (v < 0) throw new Error('racine négative'); return Math.sqrt(v); }
      if (peek() === '(') { i++; const v = add(); if (s[i++] !== ')') throw new Error(')'); return v; }
      if (peek() === '-') { i++; return -atom(); }
      return num();
    };
    const pow = () => { const b = atom(); if (peek() === '^') { i++; return Math.pow(b, pow()); } return b; };
    const mul = () => { let v = pow(); while (peek() === '*' || peek() === '/') { const o = s[i++], r = pow(); if (o === '/' && r === 0) throw new Error('division par zéro'); v = o === '*' ? v * r : v / r; } return v; };
    const add = () => { let v = mul(); while (peek() === '+' || peek() === '-') { const o = s[i++], r = mul(); v = o === '+' ? v + r : v - r; } return v; };
    const v = add();
    if (i !== s.length || !isFinite(v)) throw new Error('expression invalide');
    return v;
  },
  say(v) { return Number(v.toPrecision(12)).toLocaleString('fr-FR', { maximumFractionDigits: 4 }); },
  answer(text) {
    const e = this.toExpr(text); if (!e) return null;
    try { const v = this.evaluate(e); return `Cela fait ${this.say(v)}, Monsieur.`; }
    catch (err) { return /zéro/.test(err.message) ? 'Diviser par zéro, Monsieur ? Même moi, je m’y refuse.' : null; }
  }
};

// ---------- Conversions d'unités et de devises ----------
const Convert = {
  // facteur vers l'unité de base de chaque dimension
  UNITS: {
    km: ['l', 1000, /^(km|kilometres?)$/], m: ['l', 1, /^(m|metres?)$/], cm: ['l', 0.01, /^(cm|centimetres?)$/], mm: ['l', 0.001, /^(mm|millimetres?)$/],
    mi: ['l', 1609.344, /^(miles?|mi)$/], ft: ['l', 0.3048, /^(pieds?|feet|foot|ft)$/], in: ['l', 0.0254, /^(pouces?|inch|inches)$/], yd: ['l', 0.9144, /^(yards?)$/],
    kg: ['m', 1, /^(kg|kilos?|kilogrammes?)$/], g: ['m', 0.001, /^(g|grammes?)$/], lb: ['m', 0.45359237, /^(livres?( anglaises?)?|lbs?|pounds?)$/], oz: ['m', 0.028349523, /^(onces?|oz)$/], t: ['m', 1000, /^(tonnes?)$/],
    l: ['v', 1, /^(l|litres?)$/], cl: ['v', 0.01, /^(cl|centilitres?)$/], ml: ['v', 0.001, /^(ml|millilitres?)$/], gal: ['v', 3.785411784, /^(gallons?)$/],
    kmh: ['s', 1, /^(km h|kmh|kilometres? heure|kilometres? par heure)$/], mph: ['s', 1.609344, /^(mph|miles? par heure|miles? heure)$/], ms: ['s', 3.6, /^(m s|metres? par seconde)$/], kn: ['s', 1.852, /^(noeuds?)$/],
    c: ['T', 0, /^((degres? )?celsius|c)$/], f: ['T', 0, /^((degres? )?fahrenheit|f)$/], k: ['T', 0, /^(kelvins?)$/],
    min: ['d', 60, /^(minutes?)$/], h: ['d', 3600, /^(heures?)$/], j: ['d', 86400, /^(jours?)$/], sem: ['d', 604800, /^(semaines?)$/], s: ['d', 1, /^(secondes?)$/]
  },
  NAMES: { km: 'kilomètres', m: 'mètres', cm: 'centimètres', mm: 'millimètres', mi: 'miles', ft: 'pieds', in: 'pouces', yd: 'yards', kg: 'kilos', g: 'grammes', lb: 'livres', oz: 'onces', t: 'tonnes', l: 'litres', cl: 'centilitres', ml: 'millilitres', gal: 'gallons', kmh: 'kilomètres heure', mph: 'miles par heure', ms: 'mètres par seconde', kn: 'nœuds', c: 'degrés Celsius', f: 'degrés Fahrenheit', k: 'kelvins', min: 'minutes', h: 'heures', j: 'jours', sem: 'semaines', s: 'secondes' },
  CUR: [['EUR', /^(euros?|eur)$/, 'euros'], ['USD', /^(dollars?( americains?)?|usd)$/, 'dollars'], ['GBP', /^(livres?( sterling)?|gbp)$/, 'livres sterling'], ['JPY', /^(yens?|jpy)$/, 'yens'], ['CHF', /^(francs? suisses?|chf)$/, 'francs suisses'], ['CAD', /^(dollars? canadiens?|cad)$/, 'dollars canadiens'], ['CNY', /^(yuans?|cny)$/, 'yuans'], ['MAD', /^(dirhams?|mad)$/, 'dirhams'], ['XOF', /^(francs? cfa|xof)$/, 'francs CFA'], ['BTC', /^(bitcoins?)$/, 'bitcoins']],
  unit(w) { w = w.trim(); for (const [k, u] of Object.entries(this.UNITS)) if (u[2].test(w)) return k; return null; },
  cur(w) { w = w.trim(); const c = this.CUR.find((x) => x[1].test(w)); return c || null; },
  // « convertis 10 km en miles », « 100 degrés fahrenheit en celsius », « combien font 50 euros en dollars »
  parse(text) {
    const t = norm(text.replace(/(\d),(\d)/g, '$1.$2').replace(/(\d)\.(\d)/g, '$1xdecx$2')).replace(/xdecx/g, '.').replace(/^(convertis|convertir|converti|convertit|conversion de|combien (font|fait|valent|vaut)|ca fait combien|c est combien)\s+/, '');
    const m = t.match(/^(?:moins )?([\d.]+)\s+(.+?)\s+(?:en|vers|a combien de|combien de)\s+(.+?)(?:\s+(?:s il te plait|stp))?$/) || t.match(/^combien de (.+?) (?:dans|font|fait|pour) ([\d.]+)\s+(.+)$/);
    if (!m) return null;
    let [, n, from, to] = m;
    if (/^combien de/.test(t)) { [n, from, to] = [m[2], m[3], m[1]]; }
    const v = parseFloat(n) * (/^moins /.test(t) ? -1 : 1);
    from = from.replace(/^(de |d )/, ''); to = to.replace(/^(des |de |d |en )/, '');
    const cf = this.cur(from), ct = this.cur(to);
    if (cf && ct) return { kind: 'cur', v, from: cf, to: ct };
    const uf = this.unit(from), ut = this.unit(to);
    if (uf && ut && this.UNITS[uf][0] === this.UNITS[ut][0]) return { kind: 'unit', v, from: uf, to: ut };
    return null;
  },
  unitValue(v, from, to) {
    if (this.UNITS[from][0] === 'T') { const c = from === 'c' ? v : from === 'f' ? (v - 32) * 5 / 9 : v - 273.15; return to === 'c' ? c : to === 'f' ? c * 9 / 5 + 32 : c + 273.15; }
    return v * this.UNITS[from][1] / this.UNITS[to][1];
  },
  rates: {},
  async rate(from, to) {
    const c = this.rates[from];
    if (!c || Date.now() - c.at > 6 * 3600e3) {
      const r = await fetch('https://open.er-api.com/v6/latest/' + from);   // gratuit, sans clé, mis à jour chaque jour
      const d = await r.json();
      if (d.result !== 'success') throw new JarvisError('SERVER', { detail: 'taux de change indisponibles' });
      this.rates[from] = { at: Date.now(), r: d.rates };
    }
    const x = this.rates[from].r[to];
    if (!x) throw new JarvisError('SERVER', { detail: 'devise inconnue : ' + to });
    return x;
  },
  async answer(text) {
    const p = this.parse(text); if (!p) return null;
    const f = (x) => Calc.say(x);
    if (p.kind === 'unit') return `${f(p.v)} ${this.NAMES[p.from]} font ${f(this.unitValue(p.v, p.from, p.to))} ${this.NAMES[p.to]}, Monsieur.`;
    const x = await this.rate(p.from[0], p.to[0]);
    return `${f(p.v)} ${p.from[2]} font environ ${f(Math.round(p.v * x * 100) / 100)} ${p.to[2]}, au cours du jour, Monsieur.`;
  }
};

// ---------- Traduction (IA, réponse courte) ----------
const Translate = {
  LANGS: { anglais: 'anglais', espagnol: 'espagnol', allemand: 'allemand', italien: 'italien', portugais: 'portugais', arabe: 'arabe', chinois: 'chinois', japonais: 'japonais', russe: 'russe', neerlandais: 'néerlandais', francais: 'français', coreen: 'coréen', turc: 'turc', polonais: 'polonais' },
  async run(text, lang) {
    const out = await Brain.complete([
      { role: 'system', content: `Traduis fidèlement le texte en ${lang}. Réponds UNIQUEMENT par la traduction, sans guillemets ni commentaire.` },
      { role: 'user', content: text }
    ], { maxTokens: 250 });
    const tr = Voice.clean(out).replace(/^["«»“”\s]+|["«»“”\s]+$/g, '');
    HUD.log('sys', `Traduction (${lang}) : ${tr}`);
    return `En ${lang}, Monsieur : ${tr}`;
  }
};

// ---------- Dictée : tout ce que dit Monsieur est noté, jusqu'à « fin de la dictée » ----------
const Dictation = {
  active: false, parts: [],
  STOP: /^(fin|termine|arr[eê]te|stop)( de)?( la)? dict[ée]e|^j'ai fini|^c'est (tout|fini)$/i,
  start() { this.active = true; this.parts = []; $('#dictation').classList.remove('hidden'); $('#dictation-text').textContent = '…'; return 'Je vous écoute, Monsieur. Dictez ; dites « fin de la dictée » pour terminer.'; },
  hear(text) {
    const t = text.trim().replace(/[’`]/g, "'");
    Captions.show(t, 'sent');
    if (this.STOP.test(t.replace(/^jarvis[ ,]*/i, ''))) return this.finish();
    if (/^(annule|efface) (la )?dict[ée]e/i.test(t)) { this.active = false; $('#dictation').classList.add('hidden'); Jarvis.say('Dictée annulée, Monsieur.'); return; }
    const p = t.replace(/\s+(virgule)\b/gi, ',').replace(/\s+point d'interrogation\b/gi, ' ?').replace(/\s+point d'exclamation\b/gi, ' !').replace(/\s+(point)$/i, '.').replace(/\s+point\s+/gi, '. ').replace(/\s*à la ligne\s*/gi, '\n');
    this.parts.push(p.charAt(0).toUpperCase() + p.slice(1));
    $('#dictation-text').textContent = this.parts.join(' ');
    Sound.blip(900);
    Jarvis.goActive();
  },
  finish() {
    this.active = false; $('#dictation').classList.add('hidden');
    const text = this.parts.join(' ').trim();
    if (!text) { Jarvis.say('Dictée vide, Monsieur. Rien n’a été noté.'); return; }
    Notes.add(text); Panels.open('panel-notes');
    const n = text.split(/\s+/).length;
    Jarvis.say(`Dictée enregistrée dans vos notes, Monsieur : ${n} mot${n > 1 ? 's' : ''}.`);
  }
};

// ---------- Protocoles personnalisés : « Jarvis, crée un protocole matin qui ouvre YouTube, donne la météo et lance la radio jazz » ----------
const CustomProtocols = {
  list: Store.get('customProtocols', {}),
  save() { Store.set('customProtocols', this.list); },
  // Découpe la phrase en étapes ; chaque étape est une commande normale de Jarvis
  parse(raw) {
    const t = raw.replace(/[’`]/g, "'").trim();
    const m = t.match(/protocole\s+(?:appel[ée]\s+|nomm[ée]\s+)?[«"]?\s*([\p{L}\d-]+(?:\s+[\p{L}\d-]+)?)\s*[»"]?\s*(?:qui|:|pour|avec|,)\s+(.+)$/iu);
    if (!m) return null;
    let name = m[1].toLowerCase().replace(/\s+(qui|pour|avec)$/, '');
    const steps = m[2].split(/\s*(?:,|;|\bpuis\b|\bensuite\b|\bet enfin\b|\bet\b|\baprès\b)\s*/i)
      .map((s) => s.replace(/^(?:qui|il|tu|me|m')\s+/i, '').replace(/^(?:ça |ca )/i, '').replace(/[.!?]+$/, '').trim())
      .map((s) => s.replace(/^(ouvrir|ouvre)\b/i, 'ouvre').replace(/^(donner|donne|dire|dit|dis)\b/i, 'donne').replace(/^(lancer|lance)\b/i, 'lance').replace(/^(mettre|met|mets)\b/i, 'mets'))
      .filter((s) => s.length > 2);
    return steps.length ? { name, steps } : null;
  },
  create(raw) {
    const p = this.parse(raw);
    if (!p) return 'Je n’ai pas compris les étapes, Monsieur. Dites par exemple : crée un protocole matin qui donne la météo, puis lance la radio jazz.';
    if (Protocols.list[norm(p.name)]) return `Le protocole ${p.name} existe déjà d’origine, Monsieur. Choisissez un autre nom.`;
    const unknown = p.steps.filter((s) => !Intents.match(s));
    this.list[norm(p.name)] = { label: p.name, steps: p.steps, at: Date.now() };
    this.save();
    return `Protocole ${p.name} créé, Monsieur, en ${p.steps.length} étape${p.steps.length > 1 ? 's' : ''} : ${p.steps.join(', ')}.` + (unknown.length ? ` Pour ${unknown.length > 1 ? 'les étapes' : 'l’étape'} « ${unknown.join(' », « ')} », je demanderai à mon intelligence artificielle.` : '') + ` Dites « protocole ${p.name} » pour le lancer.`;
  },
  find(text) { const t = norm(text); return Object.keys(this.list).find((k) => t === k || t.startsWith(k + ' ') || t.endsWith(' ' + k) || t.includes(' ' + k + ' ')) || null; },
  remove(text) {
    const k = this.find(text);
    if (!k) return 'Je ne trouve pas ce protocole personnalisé, Monsieur.';
    const label = this.list[k].label; delete this.list[k]; this.save();
    return `Protocole ${label} supprimé, Monsieur.`;
  },
  spokenList() {
    const own = Object.values(this.list).map((p) => p.label);
    return `Protocoles d’origine : ${Object.values(Protocols.list).map((p) => p.label.toLowerCase()).join(', ')}.` + (own.length ? ` Vos protocoles : ${own.join(', ')}.` : ' Aucun protocole personnalisé pour l’instant.');
  },
  // Exécute les étapes l'une après l'autre ; renvoie le texte à dire
  async run(k) {
    const p = this.list[k]; const said = [`Protocole ${p.label} lancé, Monsieur.`];
    HUD.log('sys', `Protocole ${p.label} : ${p.steps.join(' → ')}`);
    for (const step of p.steps) {
      try {
        const local = Intents.match(step);
        if (local && !local.actions.some((a) => a.type === 'protocole')) {
          const extra = await runActions(local.actions.filter((a) => a.type !== 'recherche_web'));
          const web = local.actions.find((a) => a.type === 'recherche_web');
          if (local.reponse) said.push(local.reponse);
          said.push(...extra);
          if (web) said.push(await this.ask(step));
        } else said.push(await this.ask(step));
      } catch (e) { said.push(`Étape « ${step} » : ${Problems.describe(e).speech}`); }
    }
    return said.filter(Boolean).join(' ');
  },
  async ask(step) {
    const out = await Brain.complete([{ role: 'system', content: 'Tu es J.A.R.V.I.S. Réponds en une ou deux phrases courtes, en français, sans markdown, en appelant l’utilisateur « Monsieur ».' }, { role: 'user', content: step }], { maxTokens: 180 });
    return Voice.clean(out);
  }
};

// ---------- Brouillon de mail : rédigé par l'IA, lu à voix haute, ouvert dans Gmail ----------
const Mail = {
  last: null,
  // « paul point martin arobase gmail point com » → paul.martin@gmail.com
  spokenEmail(s) {
    const t = norm(s).replace(/ arobase | at /g, '@').replace(/ point /g, '.').replace(/ tiret /g, '-').replace(/ (underscore|tiret bas) /g, '_');
    const m = t.replace(/\s*@\s*/g, '@').replace(/\s*\.\s*/g, '.').match(/[a-z0-9._-]+@[a-z0-9-]+(\.[a-z0-9-]+)+/);
    return m ? m[0] : '';
  },
  async draft(raw) {
    const to = this.spokenEmail(raw);
    const facts = Memory.facts(), me = facts.find((f) => /appelle|pr[ée]nom|nom est/i.test(f));
    const contacts = facts.filter((f) => /@/.test(f)).slice(0, 5).join(' ; ');
    const out = await Brain.complete([
      { role: 'system', content: 'Tu rédiges des e-mails en français pour l’utilisateur (qui signe de son prénom s’il est connu). Réponds UNIQUEMENT en JSON valide : {"to":"adresse e-mail si connue sinon chaîne vide","nom":"prénom du destinataire","objet":"objet court","corps":"texte du mail, poli, 2 à 6 phrases, avec formule de salutation et signature"}.' + (contacts ? ' Adresses connues : ' + contacts : '') + (me ? ' Sur l’utilisateur : ' + me : '') },
      { role: 'user', content: raw }
    ], { maxTokens: 600 });
    let d;
    try { d = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1)); } catch (e) { throw new JarvisError('SERVER', { detail: 'brouillon illisible : ' + out.slice(0, 120) }); }
    this.last = { to: to || (/@/.test(d.to || '') ? d.to.trim() : ''), name: d.nom || '', subject: (d.objet || '').trim(), body: (d.corps || '').trim() };
    this.render();
    return this.last;
  },
  url(m = this.last) { return `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(m.to)}&su=${encodeURIComponent(m.subject)}&body=${encodeURIComponent(m.body)}`; },
  render() {
    const m = this.last; if (!m) return;
    $('#mail-to').value = m.to; $('#mail-subject').value = m.subject; $('#mail-body').value = m.body;
    $('#mail-open').href = this.url();
    Panels.open('panel-mail');
  },
  sync() { if (!this.last) this.last = {}; Object.assign(this.last, { to: $('#mail-to').value.trim(), subject: $('#mail-subject').value.trim(), body: $('#mail-body').value }); $('#mail-open').href = this.url(); },
  async compose(raw) {
    const m = await this.draft(raw);
    const opened = Sites.open(this.url());
    const who = m.to || m.name || 'votre destinataire';
    return `Voici le brouillon pour ${who}, Monsieur. Objet : ${m.subject}. ${m.body.replace(/\n+/g, ' ')} ` +
      (opened ? 'Je l’ouvre dans Gmail : relisez, puis cliquez sur Envoyer.' : 'Cliquez sur « Ouvrir dans Gmail » dans le panneau pour l’envoyer.') +
      (m.to ? '' : ' Il manque l’adresse du destinataire, à compléter dans Gmail.');
  }
};

// ---------- Briefing complet ----------
const Briefing = {
  async headlines() {
    try {
      const list = await WebSearch.withTimeout(WebSearch.gdelt(''), 8000);
      return list.slice(0, 3).map((a) => a.title.replace(/\s+[-|–]\s+[^-|–]+$/, ''));
    } catch (e) { return null; }
  },
  async full() {
    const parts = [Jarvis.greeting() + '. Voici votre briefing.'];
    parts.push('Il est ' + Intents.hourText(new Date()) + ', nous sommes le ' + new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) + '.');
    const [w, news] = await Promise.all([Weather.data && Date.now() - Weather.data.at < 30 * 60000 ? Weather.data : Weather.refresh().catch(() => null), this.headlines()]);
    if (w) parts.push(Weather.sentence(w)); else parts.push('Météo indisponible' + (Store.get('city', '') ? '.' : ' : indiquez votre ville dans les réglages.'));
    const today = Reminders.upcomingToday();
    parts.push(today.length ? `${today.length === 1 ? 'Un rappel' : today.length + ' rappels'} aujourd’hui : ` + today.slice(0, 4).map((r) => `à ${Intents.hourText(new Date(r.at))}, ${r.text}`).join(' ; ') + '.' : 'Aucun rappel aujourd’hui.');
    const todo = Todo.pending();
    if (todo.length) parts.push(`${todo.length} tâche${todo.length > 1 ? 's' : ''} en attente, dont : ${todo.slice(0, 2).map((x) => x.text).join(', ')}.`);
    if (Timers.list.length) parts.push(`${Timers.list.length} minuteur${Timers.list.length > 1 ? 's' : ''} en cours.`);
    if (news && news.length) parts.push('À la une : ' + news.join(' ; ') + '.');
    else parts.push('Les actualités sont momentanément indisponibles.');
    if (Status.battery) parts.push(`Batterie à ${Math.round(Status.battery.level * 100)} pour cent${Status.battery.charging ? ', en charge' : ''}.`);
    parts.push('Ce sera tout, Monsieur.');
    Store.set('lastBriefing', Date.now());
    return parts.join(' ');
  }
};

// ---------- Alertes proactives : rappel imminent, pause après 1 h d'écran, batterie faible ----------
const Proactive = {
  screenMs: Store.get('screenMs', 0), lastTick: Date.now(), hiddenSince: 0,
  BREAK_MS: 60 * 60000,
  enabled() { return Store.get('proactive', true); },
  tick() {
    const now = Date.now(), dt = Math.min(now - this.lastTick, 5000);
    this.lastTick = now;
    if (!this.enabled()) return;
    // Rappel dans 5 minutes
    Reminders.list.forEach((r) => {
      if (!r.pre && r.at - now <= 5 * 60000 && r.at - now > 60000 && r.at - (r.created || 0) > 10 * 60000) {
        r.pre = true; Reminders.save();
        this.alert(`Monsieur, dans ${Math.round((r.at - now) / 60000)} minutes : ${r.text}.`);
      }
    });
    // Temps d'écran : compte quand Jarvis est affiché ; remis à zéro après 5 min d'absence
    if (document.visibilityState === 'visible' && View.current !== 'sleep') {
      if (this.hiddenSince && now - this.hiddenSince > 5 * 60000) this.screenMs = 0;
      this.hiddenSince = 0; this.screenMs += dt;
    } else if (!this.hiddenSince) this.hiddenSince = now;
    if (this.screenMs >= this.BREAK_MS) {
      this.screenMs = 0;
      this.alert('Monsieur, voilà une heure d’écran. Je recommande cinq minutes de pause : vos yeux me remercieront.');
    }
    if (now % 60000 < 600) Store.set('screenMs', this.screenMs);
  },
  alert(text) { Jarvis.announce(text); if (document.hidden) Notify.send('J.A.R.V.I.S.', text); }
};

// ---------- LOT 6 : sauvegarde / restauration des réglages et de la mémoire ----------
// Fichier JSON téléchargé ; les clés API ne sont PAS incluses, sauf si Monsieur coche la case.
const Backup = {
  SECRET: ['groqkey', 'geminikey'],
  SKIP: ['quotaDay', 'deadModels2', 'screenMs'],          // états techniques temporaires
  data(withKeys) {
    const out = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith('jarvis.')) continue;
      const name = k.slice(7);
      if (this.SKIP.includes(name) || (!withKeys && this.SECRET.includes(name))) continue;
      try { out[name] = JSON.parse(localStorage.getItem(k)); } catch (e) { /* ignoré */ }
    }
    return { app: 'jarvis', version: typeof VERSION !== 'undefined' ? VERSION : '', date: new Date().toISOString(), withKeys: !!withKeys, data: out };
  },
  export(withKeys) {
    const json = JSON.stringify(this.data(withKeys), null, 2);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    a.download = 'jarvis-sauvegarde-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    return Object.keys(this.data(withKeys).data).length;
  },
  // Renvoie le nombre de réglages restaurés ; lève une erreur claire si le fichier n'est pas une sauvegarde Jarvis
  restore(text) {
    let d; try { d = JSON.parse(text); } catch (e) { throw new Error('ce fichier n’est pas du JSON valide'); }
    if (!d || d.app !== 'jarvis' || typeof d.data !== 'object') throw new Error('ce fichier n’est pas une sauvegarde de Jarvis');
    let n = 0;
    for (const [k, v] of Object.entries(d.data)) {
      if (!/^[\w.-]{1,40}$/.test(k) || this.SKIP.includes(k)) continue;
      if (this.SECRET.includes(k) && (typeof v !== 'string' || !v)) continue;
      Store.set(k, v); n++;
    }
    return n;
  },
  pick() {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,application/json';
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      try {
        const n = this.restore(await f.text());
        HUD.toast(`${n} réglages restaurés. Redémarrage…`, 2500);
        Voice.speak('Sauvegarde restaurée, Monsieur. Je redémarre.');
        setTimeout(() => location.reload(), 2200);
      } catch (e) { Problems.show('Restauration', 'Impossible de restaurer : ' + e.message + '.'); }
    };
    inp.click();
  }
};
