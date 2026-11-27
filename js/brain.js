// Cerveau de Jarvis : API Groq (gratuite, compatible OpenAI) appelée depuis la page + mémoire.

// ---------- Mémoire (localStorage) ----------
const Memory = {
  MAX_MESSAGES: 40,      // filet de sécurité ; normalement l'historique est résumé bien avant
  COMPACT_AT: 20,        // au-delà de 20 messages, les plus anciens sont résumés (en une seule fois)
  KEEP: 6,               // on garde toujours les 6 derniers messages tels quels
  history() { return Store.get('history', []); },
  facts() { return Store.get('facts', []); },
  summary() { return Store.get('convSummary', ''); },
  addExchange(user, assistant) {
    const h = this.history();
    h.push({ role: 'user', content: user }, { role: 'assistant', content: assistant });
    while (h.length > this.MAX_MESSAGES) h.splice(0, 2);
    Store.set('history', h);
    // Résumé en arrière-plan, 3 s après la réponse et seulement si Jarvis est inactif (ne gêne ni la voix ni le quota)
    // Résumé en arrière-plan : rare (au plus toutes les 15 min), 20 s après la dernière réponse, Jarvis inactif
    if (h.length > this.COMPACT_AT) { clearTimeout(this._t); this._t = setTimeout(() => this.compactIfQuiet(), 20000); }
  },
  addFact(f) {
    f = String(f || '').trim().replace(/\.$/, '');
    if (f.length < 3) return;
    const facts = this.facts();
    const n = norm(f);
    // pas de doublon (même sens à peu près)
    if (facts.some((x) => { const m = norm(x); return m === n || m.includes(n) || n.includes(m) || similarity(x, f) > 0.8; })) return;
    facts.push(f);
    while (facts.length > 60) facts.shift();
    Store.set('facts', facts);
  },
  removeFact(i) { const f = this.facts(); f.splice(i, 1); Store.set('facts', f); },
  clear() { Store.del('history'); Store.del('facts'); Store.del('convSummary'); },

  // Ne lance le résumé que si rien ne presse : pas de conversation en cours, et un modèle a largement de quota
  compactIfQuiet() {
    if (typeof Jarvis !== 'undefined' && (Jarvis.busy || Voice.speaking)) return;
    if (Date.now() - Store.get('lastCompact', 0) < 15 * 60000) return;
    const roomy = Providers.available().some((p) => Providers[p].FAST.some((m) => !Brain.dead().includes(m) && Budget.fits(p, m, 4000)
      && Budget.usedTokens(m) < (Budget.LIMITS[p].tpm || 1e9) * 0.4));
    if (!roomy) return;                                  // quota trop entamé : on réessaiera plus tard
    Store.set('lastCompact', Date.now());
    this.compact();
  },

  // Résumé automatique : condense les anciens échanges et en extrait les faits durables sur Monsieur
  async compact() {
    const h = this.history();
    if (h.length <= this.COMPACT_AT || this._busy) return;
    this._busy = true;
    try {
      const old = h.slice(0, h.length - this.KEEP);
      const transcript = old.map((m) => (m.role === 'user' ? 'Monsieur' : 'Jarvis') + ' : ' + m.content).join('\n');
      const txt = await Brain.complete([
        { role: 'system', content: 'Tu condenses la mémoire d’un assistant vocal. Réponds UNIQUEMENT avec un objet JSON : {"resume": "...", "faits": ["..."]}. « resume » : résumé factuel en français, 600 caractères maximum, qui fusionne l’ancien résumé et la conversation, utile pour la suite. « faits » : informations DURABLES sur Monsieur (prénom, goûts, habitudes, proches, travail, projets, santé, préférences), une courte phrase par entrée ; tableau vide s’il n’y en a pas. N’invente rien.' },
        { role: 'user', content: `Ancien résumé : ${this.summary() || '(aucun)'}\nFaits déjà connus : ${this.facts().join(' ; ') || '(aucun)'}\nConversation à condenser :\n${transcript}` }
      ], { maxTokens: 600 });
      const j = JSON.parse(txt.match(/\{[\s\S]*\}/)[0]);
      if (j.resume) Store.set('convSummary', String(j.resume).slice(0, 900));
      (Array.isArray(j.faits) ? j.faits : []).forEach((f) => this.addFact(f));
      // ne retire que ce qui a été résumé (la conversation a pu continuer pendant l'appel)
      Store.set('history', this.history().slice(old.length));
    } catch (e) { /* quota ou réseau : on réessaiera au prochain échange */ }
    finally { this._busy = false; }
  }
};

// Traduit une erreur HTTP de Groq en code compris par Jarvis
function groqError(status, txt) { return classifyError(status, txt).code; }

// Classe une réponse d'erreur HTTP d'un fournisseur.
//  scope 'model'    : seul ce modèle est en cause → on essaie le modèle / le fournisseur suivant
//  scope 'provider' : tout le fournisseur est en cause (clé, quota, panne)
function classifyError(status, txt) {
  const t = String(txt || '');
  if (status === 401 || /invalid[_ ]api[_ ]key|API key not valid|API_KEY_INVALID|API key expired/i.test(t)) return { code: 'BAD_KEY', scope: 'provider' };
  if (/terms|model_terms_required|accept the/i.test(t)) return { code: 'MODEL_TERMS', scope: 'model' };
  if (status === 404 || /model_not_found|decommissioned|does not exist|deprecated|no longer supported|not found for API version|is not found/i.test(t)) return { code: 'NO_MODEL', scope: 'model', dead: true };
  if (status === 429 || /RESOURCE_EXHAUSTED|rate[_ ]limit|quota/i.test(t)) return { code: 'RATE_LIMIT', scope: 'provider' };
  if (status === 413 || /too large|request entity/i.test(t)) return { code: 'TOO_LARGE', scope: 'model' };
  // 403 : chez Groq, c'est presque toujours un modèle non autorisé pour le compte (pas la clé) ;
  // chez Gemini, PERMISSION_DENIED vise la clé ou le projet.
  if (status === 403) return /PERMISSION_DENIED|API key|SERVICE_DISABLED|has not been used/i.test(t) ? { code: 'BAD_KEY', scope: 'provider' } : { code: 'NO_MODEL', scope: 'model' };
  if (status === 400 && /image|vision|multimodal|content.*type|not support|unsupported|modalit/i.test(t)) return { code: 'NO_MODEL', scope: 'model' };
  if (status >= 500) return { code: 'SERVER', scope: 'provider' };
  return { code: 'API', scope: 'model' };
}
// Message d'erreur lisible (le texte JSON du fournisseur est souvent verbeux)
function errorDetail(txt) {
  try { const j = JSON.parse(txt); const e = Array.isArray(j) ? j[0].error : j.error; return (e && (e.message || e.status)) || String(txt); } catch (e) { return String(txt || ''); }
}

// ---------- Appel à Groq en streaming (API gratuite, compatible OpenAI) ----------
Store.del('deadModels');

// ---------- Fournisseurs gratuits (API compatibles OpenAI, appelées depuis le navigateur) ----------
// Groq en principal, avec ROTATION entre ses modèles gratuits (chacun a son propre quota) ;
// Google Gemini (clé gratuite AI Studio) en secours quand tous les modèles Groq sont saturés.
const Providers = {
  groq: {
    name: 'Groq', url: 'https://api.groq.com/openai/v1/chat/completions', list: 'https://api.groq.com/openai/v1/models',
    key: () => Store.get('groqkey', ''),
    // Modèles gratuits actuels (les Llama ont été arrêtés pour les comptes gratuits le 16/08/2026)
    FAST: ['openai/gpt-oss-20b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-120b'],
    SMART: ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'],
    VISION: ['qwen/qwen3.8-27b'],                        // seul modèle vision gratuit chez Groq (nov. 2026)
    minOut: 0,
    extras(model) {
      if (/gpt-oss/.test(model)) return { reasoning_effort: 'low', include_reasoning: false };
      if (/qwen/.test(model)) return { reasoning_format: 'hidden', reasoning_effort: 'none' };   // réponse directe, sans longue réflexion
      return {};
    }
  },
  gemini: {
    name: 'Gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', list: 'https://generativelanguage.googleapis.com/v1beta/openai/models',
    key: () => Store.get('geminikey', ''),
    // Gratuits (nov. 2026) : 3.5 Flash-Lite = le plus rapide et le plus gros quota ; 3.8 Flash = le plus intelligent
    FAST: ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen'],
    SMART: ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
    VISION: ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen'],
    minOut: 1500,           // la réflexion de Gemini 3 compte dans la limite de sortie : il lui faut de la marge
    extras() { return { reasoning_effort: 'low' }; }
  },
  cooldown: {},
  available() { return ['groq', 'gemini'].filter((p) => this[p].key()); },
  rest(p, ms = 60000) { this.cooldown[p] = Date.now() + ms; },
  resting(p) { return (this.cooldown[p] || 0) > Date.now(); },
  order() { const a = this.available(); return a.filter((p) => !this.resting(p)).concat(a.filter((p) => this.resting(p))); }
};

// ---------- Budget : suivi des quotas par modèle, pour éviter les refus au lieu de les subir ----------
// Limites gratuites Groq constatées (par modèle) : 8 000 tokens/minute, 30 requêtes/minute, 1 000 requêtes/jour.
const Budget = {
  LIMITS: { groq: { tpm: 8000, rpm: 30, rpd: 1000 }, gemini: { tpm: 250000, rpm: 15, rpd: 1000 } },
  win: {},                       // modèle → [{ t, tokens }] sur la dernière minute
  rest: {},                      // modèle → fin du repos (ms)
  refusals: {},                  // modèle → dernier refus { kind, wait, msg, at }
  usage: {},                     // modèle → dernière consommation réelle (renvoyée par le fournisseur)
  day() { const d = Store.get('quotaDay', {}); const k = new Date().toISOString().slice(0, 10); if (d.k !== k) return { k, n: {} }; return d; },
  countDay(model) { const d = this.day(); d.n[model] = (d.n[model] || 0) + 1; Store.set('quotaDay', d); },
  today(model) { return this.day().n[model] || 0; },

  // Estimation des tokens d'une requête : texte (~3,2 caractères par token) + images (2 048 chacune) + réponse max
  estimate(messages, maxTokens) {
    let chars = 0, images = 0;
    messages.forEach((m) => {
      if (typeof m.content === 'string') chars += m.content.length;
      else (m.content || []).forEach((c) => { if (c.type === 'image_url') images++; else chars += (c.text || '').length; });
    });
    return Math.round(chars / 3.2) + images * 2048 + maxTokens;
  },
  prune(model) { const now = Date.now(); this.win[model] = (this.win[model] || []).filter((x) => now - x.t < 60000); return this.win[model]; },
  usedTokens(model) { return this.prune(model).reduce((a, x) => a + x.tokens, 0); },
  usedReqs(model) { return this.prune(model).length; },
  record(model, tokens) { this.prune(model).push({ t: Date.now(), tokens }); this.countDay(model); },
  // Corrige l'estimation avec la consommation réelle renvoyée par le fournisseur
  correct(model, real) {
    const w = this.prune(model); if (!w.length || !real) return;
    w[w.length - 1].tokens = real.total_tokens || ((real.prompt_tokens || 0) + (real.completion_tokens || 0)) || w[w.length - 1].tokens;
    this.usage[model] = real;
  },
  resting(model) { return (this.rest[model] || 0) > Date.now(); },
  waitMs(model) { return Math.max(0, (this.rest[model] || 0) - Date.now()); },
  // Ce modèle peut-il prendre cette requête sans dépasser son quota ?
  fits(prov, model, need) {
    if (this.resting(model)) return false;
    const L = this.LIMITS[prov] || {};
    if (L.rpd && this.today(model) >= L.rpd) return false;
    if (L.rpm && this.usedReqs(model) >= L.rpm - 1) return false;
    if (L.tpm && this.usedTokens(model) + need > L.tpm * 0.92) return false;
    return true;
  },
  // Temps estimé avant que ce modèle puisse reprendre une requête de cette taille
  waitFor(prov, model, need) {
    let w = this.waitMs(model);
    const L = this.LIMITS[prov] || {}, win = this.prune(model);
    if (L.tpm && win.length && this.usedTokens(model) + need > L.tpm * 0.92) {
      let acc = this.usedTokens(model);
      for (const x of win) { acc -= x.tokens; if (acc + need <= L.tpm * 0.92) { w = Math.max(w, x.t + 60000 - Date.now()); break; } }
    }
    if (L.rpm && win.length >= L.rpm - 1) w = Math.max(w, win[0].t + 60000 - Date.now());
    return w;
  },
  // Lit le refus du fournisseur : type de limite et délai (« Please try again in 7.66s », « 2m59.5s »…)
  refuse(model, txt) {
    const t = String(txt || '');
    const kind = /tokens per minute|TPM/i.test(t) ? 'tokens/minute' : /requests per minute|RPM/i.test(t) ? 'requêtes/minute'
      : /requests per day|RPD/i.test(t) ? 'requêtes/jour' : /tokens per day|TPD/i.test(t) ? 'tokens/jour' : /PerDay|per_day|daily/i.test(t) ? 'quota du jour' : 'débit';
    let wait = 0;
    const m = t.match(/(?:try again in|retry in|retryDelay"?:?\s*"?)\s*((?:\d+h)?(?:\d+m(?!s))?(?:[\d.]+s)?(?:[\d.]+ms)?)/i);
    if (m && m[1]) {
      const g = (re) => { const x = m[1].match(re); return x ? parseFloat(x[1]) : 0; };
      wait = g(/(\d+)h/) * 3600000 + g(/(\d+)m(?!s)/) * 60000 + g(/([\d.]+)s/) * 1000 + g(/([\d.]+)ms/);
    }
    if (!wait) wait = /jour|day/.test(kind) ? 3600000 : 20000;
    const lim = t.match(/Limit\s*(\d+)[, ]+Used\s*(\d+)[, ]+Requested\s*(\d+)/i);
    this.refusals[model] = { kind, wait, at: Date.now(), limit: lim ? `limite ${lim[1]}, utilisé ${lim[2]}, demandé ${lim[3]}` : '', msg: errorDetail(t).slice(0, 200) };
    this.rest[model] = Date.now() + Math.ceil(wait * 1.1) + 300;
    return this.refusals[model];
  },
  // Résumé pour le rapport de bug
  reportLines() {
    const lines = [];
    Providers.available().forEach((p) => {
      [...new Set([...Providers[p].FAST, ...Providers[p].SMART, ...Providers[p].VISION])].forEach((m) => {
        const r = this.refusals[m], u = this.usage[m], L = this.LIMITS[p];
        lines.push(`${Providers[p].name} ${m} : ${this.usedReqs(m)}/${L.rpm} req/min · ~${this.usedTokens(m)}/${L.tpm} tokens/min · ${this.today(m)}/${L.rpd} req aujourd'hui`
          + (this.resting(m) ? ` · AU REPOS encore ${Math.ceil(this.waitMs(m) / 1000)} s` : '')
          + (Brain.dead().includes(m) ? ' · RETIRÉ' : Brain.skip.has(m) ? ' · ignoré (refusé)' : '')
          + (u ? ` · dernière réponse ${u.prompt_tokens || '?'}+${u.completion_tokens || '?'} tokens` : '')
          + (r ? ` · dernier refus ${new Date(r.at).toLocaleTimeString('fr-FR')} : ${r.kind}${r.limit ? ' (' + r.limit + ')' : ''}, attente ${Math.round(r.wait / 1000)} s — ${r.msg}` : ''));
      });
    });
    lines.push('En-têtes x-ratelimit de Groq : envoyés par Groq mais NON lisibles par une page web (Groq ne les expose pas au navigateur). Les chiffres ci-dessus viennent du suivi de Jarvis et des messages de refus de Groq.');
    return lines;
  }
};

const switchable = (e) => e && e.name !== 'AbortError';   // toute autre erreur : on essaie l'autre fournisseur

const Brain = {
  ACTIONS: ['ouvrir_site', 'recherche', 'minuteur', 'annuler_minuteurs', 'rappel', 'supprimer_rappels', 'note', 'supprimer_note', 'meteo', 'memoriser', 'oublier', 'veille',
    'vision', 'wikipedia', 'radio', 'musique', 'protocole', 'theme', 'tache_ajout', 'tache_fait', 'lire_taches', 'tache_en_cours', 'ouvrir_panneau', 'fermer_panneau', 'mode_ar', 'quitter_ar', 'desactiver', 'aide', 'ecouter', 'recherche_web',
    'onglets_liste', 'onglet_aller', 'onglet_fermer', 'onglets_ranger', 'onglets_chercher', 'fenetre_ouvrir', 'video', 'capture_onglet', 'ecran'],
  lastModel: '', lastProvider: '', notice: '', lastNoticeAt: 0,
  skip: new Set(),        // modèles refusés pendant cette session (non autorisés, image refusée…)
  get URL() { return Providers.groq.url; },            // compatibilité (tests)
  set URL(v) { Providers.groq.url = v; },
  get FAST() { return Providers.groq.FAST; },
  get SMART() { return Providers.groq.SMART; },

  // Modèles retirés : uniquement sur un vrai refus « modèle inexistant / arrêté », oublié au bout de 7 jours
  dead() {
    const d = Store.get('deadModels2', {}); const now = Date.now();
    return Object.keys(d).filter((m) => now - d[m] < 7 * 86400000);
  },
  markDead(m) { const d = Store.get('deadModels2', {}); d[m] = Date.now(); Store.set('deadModels2', d); },
  candidates(list) { const d = this.dead(); return list.filter((m) => !d.includes(m)); },

  isComplex(text) {
    const words = text.trim().split(/\s+/).length;
    return words > 22 || text.length > 140 ||
      /\b(explique|expliquer|pourquoi|comment (ça|ca|fonctionne|marche|faire)|analyse|compare|comparer|différence|difference|détail|detail|en détail|développe|developpe|résume|resume|rédige|redige|écris|ecris|calcule|traduis|code|programme|plan|stratégie|strategie|conseille|avantages|inconvénients|inconvenients|histoire de)\b/i.test(text);
  },
  wantsDetails(text) { return /\b(détail|detail|développe|developpe|explique|en long|plus d'infos|plus d’infos|précisément|precisement)/i.test(text); },

  // Ouvre les connexions dès le démarrage (sans jamais rayer un modèle : seule une vraie erreur 404 le fait)
  async warmup() {
    await Promise.all(Providers.available().map(async (p) => {
      try { await fetch(Providers[p].list, { headers: { authorization: 'Bearer ' + Providers[p].key() } }); } catch (e) { /* hors ligne */ }
    }));
  },

  // ---------- Consigne système COURTE et adaptée à la question (économise le quota) ----------
  needsTools(q) { return /([ée]cran|exercice|onglet|vid[ée]o|capture|fen[eê]tre|mets|met |lance|ouvre|ferme|rappel|minuteur|chrono|note|ajoute|supprime|efface|joue|radio|musique|son\b|volume|protocole|th[eè]me|active|d[ée]sactive|t[aâ]che|cherche|m[ée]t[ée]o|regarde|vois|tiens|wikip|retiens|oublie|panneau|mode|veille|aide|pause|stop)/i.test(q); },
  relevantFacts(q) {
    const facts = Memory.facts();
    const always = facts.filter((f) => /appelle|prénom|prenom|nom est|vouvoie|tutoie/i.test(f)).slice(0, 2);
    // Mots significatifs seulement (4 lettres ou plus, hors mots très courants) : « est », « il »… ne comptent pas
    const COMMON = new Set('monsieur jarvis quelle quel quels quelles comment pourquoi quand combien estce cest avoir etre faire fait sont etait peux peut veux veut dois doit vous nous elle elles leur leurs avec dans pour mais plus moins tres bien tout tous toute cette celle ceux aussi alors donc quoi rien encore deja'.split(' '));
    const kw = (t) => new Set(norm(t).split(' ').filter((w) => w.length >= 4 && !COMMON.has(w)).map((w) => w.replace(/s$/, '')));
    const qk = kw(q);
    const scored = facts.filter((f) => !always.includes(f)).map((f) => { const fk = kw(f); let s = 0; qk.forEach((w) => { if (fk.has(w)) s++; }); return { f, s }; })
      .filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 4).map((x) => x.f);
    return always.concat(scored);
  },
  systemPrompt(details, extra, q = '') {
    const now = new Date();
    const lines = [
      'Vous êtes J.A.R.V.I.S., majordome numérique britannique de Monsieur : poli, calme, pince-sans-rire. Vouvoyez-le, appelez-le « Monsieur ».',
      `Réponses lues à voix haute : ${details ? '4 à 6 phrases maximum' : 'UNE à DEUX phrases courtes'}, sans markdown, liste, emoji ni URL.`,
      `Nous sommes le ${now.toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}. Ville : ${Store.get('city', 'inconnue')}.`,
      'Actualité ou fait récent incertain : dites « Je consulte mes sources, Monsieur. » puis la ligne §§[{"type":"recherche_web","texte":"<question>"}]. Info durable sur Monsieur : ajoutez §§[{"type":"memoriser","texte":"<fait>"}].'
    ];
    if (this.needsTools(q)) lines.push('Pour agir, terminez par une ligne « §§ » + tableau JSON [{"type":…,"texte":…,"secondes":…,"url":…}]. Types : ouvrir_site(url), recherche(texte), minuteur(secondes,texte), rappel(secondes depuis maintenant,texte), note(texte), meteo(texte=ville), radio(texte=style), musique(stop/pause/plus/moins), protocole(nom|fin), theme(armure|arc), tache_ajout, tache_fait, lire_taches, tache_en_cours(texte,secondes), vision(texte), wikipedia(texte), mode_ar, desactiver, veille, aide, onglet_aller(texte), onglet_fermer(texte), onglets_liste, video(pause|play), capture_onglet, ecran(texte = sa demande sur ce qui est affiché à l’écran).');
    // Contexte : seulement ce qui concerne la question
    if (/m[ée]t[ée]o|temps qu|pluie|pleuv|froid|chaud|degr|parapluie|soleil|neige|vent|dehors|sortir|habill|manteau/i.test(q)) lines.push(Weather.contextText());
    if (/note/i.test(q)) lines.push('Notes : ' + Notes.contextText());
    if (/rappel|agenda|programme|journ[ée]e|aujourd|demain|planning/i.test(q)) lines.push('Rappels : ' + Reminders.contextText());
    if (/minuteur|chrono|timer/i.test(q)) lines.push('Minuteurs : ' + Timers.contextText());
    if (/t[aâ]che|liste|faire|todo/i.test(q)) lines.push('À faire : ' + Todo.contextText() + ' ; en cours : ' + Jobs.contextText());
    if (/musique|radio|chanson|son\b/i.test(q)) lines.push('Musique : ' + Radio.contextText());
    if (/batterie|r[ée]seau|syst[eè]me|connexion/i.test(q)) lines.push('Système : ' + Status.contextText());
    const facts = this.relevantFacts(q);
    if (facts.length) lines.push('Ce que vous savez de Monsieur : ' + facts.join(' ; ') + '.');
    const summary = Memory.summary();
    if (summary) lines.push('Échanges précédents (résumé) : ' + summary.slice(0, 320));
    if (extra) lines.push('', extra);
    return lines.join('\n');
  },

  noExtras(model) { return Store.get('noExtras', []).includes(model); },

  // Requête HTTP vers un fournisseur (réessaie sans paramètres optionnels si le modèle les refuse)
  async request(prov, model, messages, maxTokens, stream, signal) {
    const P = Providers[prov];
    const ex = this.noExtras(model) ? {} : P.extras(model);
    const body = { model, messages, stream, temperature: 0.6, max_tokens: Math.max(maxTokens, P.minOut || 0), ...ex };
    const res = await fetch(P.url, { method: 'POST', signal, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + P.key() }, body: JSON.stringify(body) });
    if (res.status === 400 && Object.keys(ex).length) {
      const txt = await res.text();
      if (/reasoning|include_reasoning|unsupported|not supported|unknown|invalid.*(field|param|argument)|property/i.test(txt)) {
        const no = Store.get('noExtras', []); no.push(model); Store.set('noExtras', no);
        return this.request(prov, model, messages, maxTokens, stream, signal);
      }
      return { ok: false, status: 400, headers: res.headers, text: async () => txt };
    }
    return res;
  },

  // Essaie les modèles d'un fournisseur, en sautant ceux dont le quota est (presque) plein.
  // Lève une JarvisError détaillée (code, fournisseur, modèle, statut, message, attente estimée).
  async open(prov, list, messages, maxTokens, stream, signal) {
    const tried = [];
    let lastErr = null, minWait = Infinity;
    const need = Budget.estimate(messages, Math.max(maxTokens, Providers[prov].minOut || 0));
    for (const model of this.candidates(list).filter((m) => !this.skip.has(m))) {
      if (!Budget.fits(prov, model, need)) {
        const w = Budget.waitFor(prov, model, need); minWait = Math.min(minWait, w || 1000);
        tried.push(`${Providers[prov].name} ${model} : quota presque plein, évité (libre dans ~${Math.ceil((w || 1000) / 1000)} s)`);
        lastErr = lastErr || new JarvisError('RATE_LIMIT', { provider: prov, model, detail: 'quota local presque plein' });
        continue;
      }
      let res;
      Budget.record(model, need);
      try { res = await this.request(prov, model, messages, maxTokens, stream, signal); }
      catch (e) { if (e.name === 'AbortError') throw e; Providers.rest(prov, 15000); throw new JarvisError('NETWORK', { provider: prov, model, detail: e.message, name: 'TypeError' }); }
      if (res.ok) { this.lastModel = model; this.lastProvider = prov; return res; }
      const txt = await res.text();
      const c = classifyError(res.status, txt);
      const detail = errorDetail(txt).slice(0, 240);
      tried.push(`${Providers[prov].name} ${model} : ${res.status} ${detail}`);
      lastErr = new JarvisError(c.code, { provider: prov, model, status: res.status, detail });
      if (c.code === 'RATE_LIMIT') {                       // quota de CE modèle : on passe au modèle suivant
        const r = Budget.refuse(model, txt);
        lastErr.kind = r.kind; minWait = Math.min(minWait, r.wait);
        continue;
      }
      if (c.scope === 'model') { c.dead ? this.markDead(model) : this.skip.add(model); continue; }
      throw lastErr;
    }
    const code = lastErr ? (lastErr.code === 'API' ? 'NO_MODEL' : lastErr.code) : 'NO_MODEL';
    const e = new JarvisError(code, { provider: prov, model: lastErr && lastErr.model, status: lastErr && lastErr.status, detail: lastErr ? lastErr.detail : 'aucun modèle disponible pour ce compte', kind: lastErr && lastErr.kind });
    e.tried = tried.join(' | ');
    if (code === 'RATE_LIMIT') e.wait = isFinite(minWait) ? minWait : 30000;
    throw e;
  },

  // Bascule automatique entre fournisseurs ; annonce quand Gemini prend le relais.
  async withFallback(fn) {
    const order = Providers.order();
    if (!order.length) throw new JarvisError('NO_KEY');
    const errs = [];
    for (const prov of order) {
      try {
        const r = await fn(prov);
        if (errs.length && prov === 'gemini' && Date.now() - this.lastNoticeAt > 5 * 60000) {
          this.notice = 'Groq est saturé, je passe sur Gemini, Monsieur.'; this.lastNoticeAt = Date.now();
        }
        return r;
      } catch (e) {
        if (e.name === 'AbortError') throw e;
        errs.push(e);
        if (e.code === 'BAD_KEY') { Providers.rest(prov, 10 * 60000); Problems.show('Clé ' + Providers[prov].name, `Clé ${Providers[prov].name} refusée${e.detail ? ' : ' + scrub(e.detail) : ''}. Vérifiez-la dans ⚙ (bouton « Tester mes clés »).`); }
        Diag.error('ia', `${Providers[prov].name} : ${e.code || e.message}${e.detail ? ' — ' + e.detail : ''}${e.tried ? ' — ' + e.tried : ''}`);
      }
    }
    // Tout a échoué : on garde chaque raison, et on choisit le message le plus utile
    const all = errs.map((e) => e.tried || `${e.provider ? Providers[e.provider].name : ''} ${e.code}${e.detail ? ' : ' + e.detail : ''}`).join(' | ');
    const nonQuota = errs.find((e) => e.code !== 'RATE_LIMIT');
    const quota = errs.filter((e) => e.code === 'RATE_LIMIT');
    let best;
    if (quota.length === errs.length) {                 // tout est saturé : on donne le temps d'attente le plus court
      best = quota.sort((a, b) => (a.wait || 30000) - (b.wait || 30000))[0];
    } else if (quota.length && nonQuota) {             // Groq saturé ET le secours a échoué pour une autre raison
      best = new JarvisError('FALLBACK_FAILED', { provider: nonQuota.provider, model: nonQuota.model, status: nonQuota.status, detail: nonQuota.detail, inner: nonQuota.code });
    } else best = nonQuota;
    best.tried = all + (Providers.available().includes('gemini') ? '' : ' | Gemini : pas de clé (secours désactivé)');
    throw best;
  },

  takeNotice() { const n = this.notice; this.notice = ''; return n; },

  // Pose la question en streaming. cb.onFirst(modèle) au 1er mot, cb.onSentence(phrase) à chaque phrase.
  async ask(userText, cb = {}, opts = {}) {
    const complex = opts.complex != null ? opts.complex : this.isComplex(userText), details = this.wantsDetails(userText);
    // 6 derniers messages au plus, chacun raccourci : l'essentiel du contexte, une fraction des tokens
    const hist = opts.noHistory ? [] : Memory.history().slice(-6).map((m) => ({ role: m.role, content: String(m.content).slice(0, 300) }));
    const messages = [{ role: 'system', content: this.systemPrompt(details, opts.extra, userText) }].concat(hist, [{ role: 'user', content: userText }]);
    const maxTokens = details ? 600 : complex ? 400 : 220;
    const res = await this.withFallback((prov) => this.open(prov, complex ? Providers[prov].SMART : Providers[prov].FAST, messages, maxTokens, true, opts.signal));
    HUD.indicator('ai', true);
    const n = this.takeNotice();
    if (n && cb.onSentence) cb.onSentence(n);
    return this.readStream(res, cb);
  },

  // Appel simple sans streaming (résumés de mémoire, recherche) : renvoie le texte
  async complete(messages, { maxTokens = 400, smart = false, signal } = {}) {
    const res = await this.withFallback((prov) => this.open(prov, smart ? Providers[prov].SMART : Providers[prov].FAST, messages, maxTokens, false, signal));
    const data = await res.json();
    if (data.usage) Budget.correct(this.lastModel, data.usage);
    return String((data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  },

  // Test réel des clés (bouton de ⚙) : liste des modèles + mini-question à chaque modèle, erreur exacte affichée
  async testKeys(onLine) {
    const out = [];
    const say = (l) => { out.push(l); onLine && onLine(l); };
    for (const p of ['groq', 'gemini']) {
      const P = Providers[p];
      if (!P.key()) { say(`${P.name} : pas de clé enregistrée.`); continue; }
      try {
        const r = await fetch(P.list, { headers: { authorization: 'Bearer ' + P.key() } });
        const txt = await r.text();
        say(`${P.name} — liste des modèles : ${r.status === 200 ? 'OK' : r.status + ' ' + errorDetail(txt).slice(0, 160)}`);
      } catch (e) { say(`${P.name} — liste des modèles : échec réseau (${e.message})`); }
      for (const model of [...new Set([...P.FAST, ...P.VISION])]) {
        const t0 = performance.now();
        try {
          const res = await this.request(p, model, [{ role: 'user', content: 'Réponds juste : OK' }], 20, false);
          const txt = await res.text();
          if (res.ok) {
            let ans = ''; try { const j = JSON.parse(txt); ans = j.choices[0].message.content || '(réponse vide)'; if (j.usage) Budget.usage[model] = j.usage; } catch (e) { ans = '(réponse illisible)'; }
            say(`✅ ${P.name} ${model} : répond en ${Math.round(performance.now() - t0)} ms — « ${scrub(ans).slice(0, 40)} »`);
            this.skip.delete(model);
          } else {
            const c = classifyError(res.status, txt);
            if (c.code === 'RATE_LIMIT') Budget.refuse(model, txt);
            say(`❌ ${P.name} ${model} : ${res.status} ${c.code} — ${scrub(errorDetail(txt)).slice(0, 220)}`);
          }
        } catch (e) { say(`❌ ${P.name} ${model} : échec réseau — ${e.message}`); }
      }
    }
    Diag.error('test des clés', out.join(' | '));
    return out;
  },

  async readStream(res, cb) {
    const reader = res.body.getReader(), dec = new TextDecoder();
    let raw = '', sse = '', said = 0, first = true, jsonMode = null, inThink = false;
    const speakable = () => {
      let t = raw;
      t = t.replace(/<think>[\s\S]*?(<\/think>|$)/g, '');
      const cut = t.indexOf('§'); if (cut >= 0) t = t.slice(0, cut);
      return t;
    };
    // Envoie chaque phrase terminée dès qu'elle est complète
    const emit = (final) => {
      if (jsonMode) return;
      const t = speakable();
      let rest = t.slice(said);
      for (;;) {
        const m = rest.match(/^([\s\S]*?[.!?…]+)(["»)]?)(\s+)/);
        let piece = null;
        if (m && m[1].trim().length >= 3) piece = m[1] + m[2];
        else if (!m && rest.length > 150 && rest.lastIndexOf(', ') > 40) piece = rest.slice(0, rest.lastIndexOf(', ') + 1);
        if (!piece) break;
        said += rest.indexOf(piece) + piece.length;
        cb.onSentence && cb.onSentence(clean(piece));
        rest = t.slice(said);
      }
      if (final && rest.trim()) { said = t.length; cb.onSentence && cb.onSentence(clean(rest)); }
    };
    const clean = (x) => x.replace(/[*#_`]/g, '').replace(/\s+/g, ' ').trim();

    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      sse += dec.decode(value, { stream: true });
      const lines = sse.split('\n'); sse = lines.pop();
      for (const line of lines) {
        const l = line.trim();
        if (!l.startsWith('data:')) continue;
        const data = l.slice(5).trim();
        if (data === '[DONE]') continue;
        let j; try { j = JSON.parse(data); } catch (e) { continue; }
        if (j.error) { const r = Budget.refuse(this.lastModel, JSON.stringify(j.error)); throw new JarvisError('RATE_LIMIT', { provider: this.lastProvider, model: this.lastModel, detail: r.msg, wait: r.wait }); }
        const use = (j.x_groq && j.x_groq.usage) || j.usage;
        if (use) Budget.correct(this.lastModel, use);
        const delta = j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content;
        if (!delta) continue;
        if (first) { first = false; cb.onFirst && cb.onFirst(Providers[this.lastProvider] ? Providers[this.lastProvider].name + ' · ' + this.lastModel : this.lastModel); }
        raw += delta;
        if (jsonMode === null && raw.trim()) jsonMode = raw.trim().startsWith('{');   // ancien format JSON : on attend la fin
        emit(false);
      }
    }
    // Fin du flux
    let spoken = '', actions = [];
    if (jsonMode) {
      try { const o = this.normalize(JSON.parse(raw.match(/\{[\s\S]*\}/)[0])); spoken = o.reponse; actions = o.actions; } catch (e) { spoken = raw.replace(/[{}"]/g, ''); }
      if (spoken) cb.onSentence && cb.onSentence(spoken);
    } else {
      emit(true);
      spoken = speakable().replace(/[*#_`]/g, '').trim();
      const i = raw.indexOf('§');
      if (i >= 0) {
        const m = raw.slice(i).match(/\[[\s\S]*\]/);
        try { actions = this.normalize({ reponse: spoken, actions: JSON.parse(m[0]) }).actions; } catch (e) { actions = []; }
      }
    }
    return { spoken, actions };
  },

  normalize(out) {
    if (!out || typeof out !== 'object') return null;
    const actions = Array.isArray(out.actions) ? out.actions : [];
    return {
      reponse: String(out.reponse || out.response || '').trim(),
      actions: actions.filter((a) => a && this.ACTIONS.includes(a.type)).map((a) => ({
        type: a.type, url: String(a.url || ''), secondes: Math.max(0, parseInt(a.secondes, 10) || 0), texte: String(a.texte ?? '')
      }))
    };
  }
};

// ---------- Secours local (sans IA : pas de clé, hors ligne, erreur) ----------
const LocalBrain = {
  parseDuration(t) {
    let sec = 0;
    const h = t.match(/(\d+)\s*(h|heure)/); const m = t.match(/(\d+)\s*(min|minute)/); const s = t.match(/(\d+)\s*(s\b|sec|seconde)/);
    if (h) sec += +h[1] * 3600; if (m) sec += +m[1] * 60; if (s) sec += +s[1];
    if (!sec) { const n = t.match(/(\d+)/); if (n) sec = +n[1] * 60; }
    return sec;
  },
  handle(text) {
    const t = text.toLowerCase();
    let m;
    if ((m = t.match(/(?:ouvre|ouvrir|lance|va sur|affiche)\s+(?:moi\s+)?(?:le site\s+)?(?:de\s+|d')?(.+)/))) {
      const name = m[1].replace(/[.!?]/g, '').trim();
      const url = Sites.MAP[name] || Object.entries(Sites.MAP).find(([k]) => name.includes(k))?.[1];
      if (url) return { reponse: `J'ouvre ${name}, Monsieur.`, actions: [{ type: 'ouvrir_site', url }] };
    }
    if (/minuteur|chrono|timer/.test(t)) {
      const sec = this.parseDuration(t);
      if (sec) return { reponse: `Minuteur de ${fmtDuration(sec)} lancé, Monsieur.`, actions: [{ type: 'minuteur', secondes: sec, texte: '' }] };
    }
    if ((m = t.match(/(?:note|noter|prends note)\s*(?:que|:)?\s*(.+)/))) return { reponse: 'C’est noté, Monsieur.', actions: [{ type: 'note', texte: m[1] }] };
    if (/m[ée]t[ée]o|temps qu'il fait|température/.test(t)) return { reponse: Weather.sentence(Weather.data) || 'La météo est indisponible, Monsieur.', actions: [] };
    if (/quelle heure|l'heure/.test(t)) return { reponse: 'Il est ' + new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }).replace(':', ' heures ') + ', Monsieur.', actions: [] };
    if ((m = t.match(/(?:cherche|recherche)\s+(.+)/))) return { reponse: 'Je lance la recherche, Monsieur.', actions: [{ type: 'recherche', texte: m[1] }] };
    return null;
  }
};
