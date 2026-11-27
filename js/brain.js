// Cerveau de Jarvis : API Groq (gratuite, compatible OpenAI) appelée depuis la page + mémoire.

// ---------- Mémoire (localStorage) ----------
const Memory = {
  MAX_MESSAGES: 40,      // filet de sécurité ; normalement l'historique est résumé bien avant
  COMPACT_AT: 16,        // au-delà de 16 messages, les plus anciens sont résumés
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
    if (h.length > this.COMPACT_AT) { clearTimeout(this._t); this._t = setTimeout(() => { if (typeof Jarvis === 'undefined' || !Jarvis.busy) this.compact(); }, 3000); }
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
function groqError(status, txt) {
  if (status === 401 || status === 403 || /API key not valid|API_KEY_INVALID|invalid api key/i.test(txt)) return 'BAD_KEY';
  if (/RESOURCE_EXHAUSTED|quota/i.test(txt)) return 'RATE_LIMIT';
  if (status === 429 || status === 413 || status >= 500 || /rate_limit|quota/i.test(txt)) return 'RATE_LIMIT';
  return 'API ' + status + ' : ' + String(txt).slice(0, 160);
}

// ---------- Appel à Groq en streaming (API gratuite, compatible OpenAI) ----------
// ---------- Fournisseurs gratuits (API compatibles OpenAI, appelées depuis le navigateur) ----------
// Groq en principal ; Google Gemini (clé gratuite AI Studio, facultative) en secours quand Groq
// est saturé, hors quota ou injoignable. Un fournisseur en échec est mis de côté 60 s.
const Providers = {
  groq: {
    name: 'Groq', url: 'https://api.groq.com/openai/v1/chat/completions', list: 'https://api.groq.com/openai/v1/models',
    key: () => Store.get('groqkey', ''),
    // Groq a arrêté les Llama pour les comptes gratuits le 16/08/2026 : un modèle refusé est mémorisé.
    FAST: ['llama-3.1-8b-instant', 'openai/gpt-oss-20b', 'openai/gpt-oss-120b'],
    SMART: ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'],
    VISION: ['qwen/qwen3.8-27b'],
    extras(model) {
      if (/gpt-oss/.test(model)) return { reasoning_effort: 'low', include_reasoning: false };
      if (/qwen/.test(model)) return { reasoning_format: 'hidden' };
      return {};
    }
  },
  gemini: {
    name: 'Gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', list: 'https://generativelanguage.googleapis.com/v1beta/openai/models',
    key: () => Store.get('geminikey', ''),
    // Modèles gratuits (novembre 2026) : 3.5 Flash-Lite = le plus rapide ; 3.8 Flash = le plus intelligent
    FAST: ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash'],
    SMART: ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'],
    VISION: ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.6-flash'],
    extras() { return { reasoning_effort: 'low' }; }
  },
  cooldown: {},
  available() { return ['groq', 'gemini'].filter((p) => this[p].key()); },
  rest(p, ms = 60000) { this.cooldown[p] = Date.now() + ms; },
  resting(p) { return (this.cooldown[p] || 0) > Date.now(); },
  // Ordre d'essai : ceux qui ne sont pas « au repos » d'abord
  order() { const a = this.available(); return a.filter((p) => !this.resting(p)).concat(a.filter((p) => this.resting(p))); }
};

// Erreur qui justifie de basculer sur l'autre fournisseur
const switchable = (e) => e && (e.message === 'RATE_LIMIT' || e.message === 'BAD_KEY' || e.message === 'NO_MODEL' || e.name === 'TypeError' || /^API 5|timeout/i.test(e.message));

const Brain = {
  ACTIONS: ['ouvrir_site', 'recherche', 'minuteur', 'annuler_minuteurs', 'rappel', 'supprimer_rappels', 'note', 'supprimer_note', 'meteo', 'memoriser', 'oublier', 'veille',
    'vision', 'wikipedia', 'radio', 'musique', 'protocole', 'theme', 'tache_ajout', 'tache_fait', 'lire_taches', 'tache_en_cours', 'ouvrir_panneau', 'fermer_panneau', 'mode_ar', 'quitter_ar', 'desactiver', 'aide', 'ecouter', 'recherche_web'],
  lastModel: '', lastProvider: '',
  get URL() { return Providers.groq.url; },            // compatibilité (tests, vision)
  set URL(v) { Providers.groq.url = v; },
  get FAST() { return Providers.groq.FAST; },
  get SMART() { return Providers.groq.SMART; },

  dead() { return Store.get('deadModels', []); },
  markDead(m) { const d = this.dead(); if (!d.includes(m)) { d.push(m); Store.set('deadModels', d); } },
  candidates(list) { const d = this.dead(); return list.filter((m) => !d.includes(m)); },

  // Question complexe ou longue → gros modèle
  isComplex(text) {
    const words = text.trim().split(/\s+/).length;
    return words > 22 || text.length > 140 ||
      /\b(explique|expliquer|pourquoi|comment (ça|ca|fonctionne|marche|faire)|analyse|compare|comparer|différence|difference|détail|detail|en détail|développe|developpe|résume|resume|rédige|redige|écris|ecris|calcule|traduis|code|programme|plan|stratégie|strategie|conseille|avantages|inconvénients|inconvenients|histoire de)\b/i.test(text);
  },
  wantsDetails(text) { return /\b(détail|detail|développe|developpe|explique|en long|plus d'infos|plus d’infos|précisément|precisement)/i.test(text); },

  // Ouvre les connexions dès le démarrage et écarte les modèles absents du compte
  async warmup() {
    await Promise.all(Providers.available().map(async (p) => {
      const P = Providers[p];
      try {
        const r = await fetch(P.list, { headers: { authorization: 'Bearer ' + P.key() } });
        if (!r.ok) return;
        const ids = ((await r.json()).data || []).map((m) => String(m.id).replace(/^models\//, ''));
        if (ids.length) [...P.FAST, ...P.SMART, ...(P.VISION || [])].forEach((m) => { if (!ids.includes(m)) this.markDead(m); });
        // nouveaux modèles vision proposés par le compte (si Groq en ajoute)
        if (p === 'groq') ids.filter((id) => /vision|qwen3\.\d+|-vl\b|llama-4/i.test(id) && !P.VISION.includes(id)).forEach((id) => P.VISION.push(id));
      } catch (e) { /* hors ligne : tant pis */ }
    }));
  },

  systemPrompt(details, extra) {
    const now = new Date();
    const facts = Memory.facts();
    const summary = Memory.summary();
    return `Vous êtes J.A.R.V.I.S., le majordome numérique britannique de Monsieur, dans l'esprit de celui de Tony Stark : poli, calme, flegmatique, d'un humour pince-sans-rire légèrement sarcastique, jamais servile ni vulgaire. Vous l'appelez toujours « Monsieur » et le vouvoyez.

RÈGLE ABSOLUE DE LONGUEUR : vos réponses sont lues à voix haute. ${details ? 'Monsieur demande des détails : 4 à 6 phrases maximum.' : 'UNE à DEUX phrases courtes maximum.'} Jamais de listes, de markdown, de titres, d'emoji ni d'URL. Nombres et heures écrits pour l'oral.

FORMAT : écrivez directement le texte à dire. Si une action est nécessaire, ajoutez à la toute fin une ligne « §§ » suivie d'un tableau JSON, par exemple :
D'accord, Monsieur.
§§[{"type":"minuteur","secondes":300,"texte":"pâtes"}]
Champs : type, url, secondes, texte. Pas de §§ s'il n'y a pas d'action.

ACTIONS : ouvrir_site (url https), recherche (texte), minuteur (secondes, texte), annuler_minuteurs, rappel (secondes = délai depuis maintenant, texte), supprimer_rappels, note (texte), supprimer_note (texte = numéro ou "toutes"), meteo (texte = ville, autre que celle de Monsieur), memoriser (texte = fait durable sur Monsieur : prénom, goûts, habitudes, proches, travail), oublier, veille (quand il vous congédie), vision (texte = sa question sur ce que voit la webcam ; ne dites rien d'autre), wikipedia (texte = sujet ; ne dites rien d'autre), radio (texte = style), musique (texte = stop/pause/reprendre/suivante/plus/moins/nombre), protocole (texte = fête/concentration/nuit/fin), theme (texte = armure/arc), tache_ajout (texte), tache_fait (texte), lire_taches, tache_en_cours (texte, secondes), mode_ar, quitter_ar, desactiver, aide, recherche_web (texte = la question).
ACTUALITÉ : si la question porte sur l'actualité, un événement récent, un résultat, un prix ou un fait que vous ne connaissez pas avec certitude, n'inventez RIEN : répondez seulement « Je consulte mes sources, Monsieur. » suivi de l'action recherche_web.
MÉMOIRE : quand Monsieur révèle une information durable sur lui, ajoutez l'action memoriser.

CONTEXTE : ${now.toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}. Ville : ${Store.get('city', 'inconnue')}. ${Weather.contextText()}
Notes : ${Notes.contextText()}. Rappels : ${Reminders.contextText()}. Minuteurs : ${Timers.contextText()}.
À faire : ${Todo.contextText()}. Tâches en cours : ${Jobs.contextText()}. Musique : ${Radio.contextText()}. Protocole : ${Protocols.contextText()}. Système : ${Status.contextText()}.
Ce que vous savez de Monsieur : ${facts.length ? facts.join(' ; ') : 'rien de particulier'}.${summary ? '\nRésumé de vos conversations précédentes : ' + summary : ''}${extra ? '\n\n' + extra : ''}`;
  },

  noExtras(model) { return Store.get('noExtras', []).includes(model); },

  // Requête HTTP vers un fournisseur (réessaie sans paramètres optionnels si le modèle les refuse)
  async request(prov, model, messages, maxTokens, stream, signal) {
    const P = Providers[prov];
    const ex = this.noExtras(model) ? {} : P.extras(model);
    const body = { model, messages, stream, temperature: 0.6, max_tokens: maxTokens, ...ex };
    const res = await fetch(P.url, { method: 'POST', signal, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + P.key() }, body: JSON.stringify(body) });
    if (res.status === 400 && Object.keys(ex).length) {
      const txt = await res.text();
      if (/reasoning|include_reasoning|unsupported|not supported|unknown|invalid.*(field|param|argument)|property/i.test(txt)) {
        const no = Store.get('noExtras', []); no.push(model); Store.set('noExtras', no);
        return this.request(prov, model, messages, maxTokens, stream, signal);
      }
      return { ok: false, status: 400, text: async () => txt };
    }
    return res;
  },

  // Essaie les modèles d'un fournisseur ; lève RATE_LIMIT / BAD_KEY / NO_MODEL / API …
  async open(prov, list, messages, maxTokens, stream, signal) {
    let res = null, txt = '', tried = 0;
    for (const model of this.candidates(list)) {
      tried++;
      res = await this.request(prov, model, messages, maxTokens, stream, signal);
      if (res.ok) { this.lastModel = model; this.lastProvider = prov; return res; }
      txt = await res.text();
      if (res.status === 404 || /model_not_found|decommissioned|does not exist|deprecated|no longer supported|not found for API version|is not found/i.test(txt)) { this.markDead(model); continue; }
      const retry = +(res.headers && res.headers.get && res.headers.get('retry-after')) || 0;
      const code = groqError(res.status, txt);
      if (code === 'RATE_LIMIT') Providers.rest(prov, Math.max(20000, retry * 1000 || 60000));
      throw new Error(code);
    }
    throw new Error(tried ? 'NO_MODEL' : 'NO_MODEL');
  },

  // Bascule automatique entre fournisseurs. fn(prov) fait l'appel ; renvoie son résultat.
  async withFallback(fn) {
    const order = Providers.order();
    if (!order.length) throw new Error('NO_KEY');
    let last = null;
    for (const prov of order) {
      try { return await fn(prov); }
      catch (e) {
        if (e.name === 'AbortError') throw e;
        last = e;
        if (e.message === 'BAD_KEY') { Providers.rest(prov, 10 * 60000); HUD.toast(`Clé ${Providers[prov].name} refusée : vérifiez-la dans ⚙.`, 6000); }
        else if (e.name === 'TypeError') Providers.rest(prov, 15000);
        if (!switchable(e)) throw e;
      }
    }
    throw last;
  },

  // Pose la question en streaming. cb.onFirst(modèle) au 1er mot, cb.onSentence(phrase) à chaque phrase.
  // opts.extra : consignes supplémentaires (ex. résultats de recherche) ; opts.signal : interruption.
  async ask(userText, cb = {}, opts = {}) {
    const complex = opts.complex != null ? opts.complex : this.isComplex(userText), details = this.wantsDetails(userText);
    const hist = opts.noHistory ? [] : Memory.history().slice(complex ? -12 : -6);
    const messages = [{ role: 'system', content: this.systemPrompt(details, opts.extra) }].concat(hist, [{ role: 'user', content: userText }]);
    const maxTokens = details ? 700 : complex ? 450 : 260;
    const res = await this.withFallback((prov) => this.open(prov, complex ? Providers[prov].SMART : Providers[prov].FAST, messages, maxTokens, true, opts.signal));
    HUD.indicator('ai', true);
    return this.readStream(res, cb);
  },

  // Appel simple sans streaming (résumés de mémoire, recherche) : renvoie le texte
  async complete(messages, { maxTokens = 400, smart = false, signal } = {}) {
    const res = await this.withFallback((prov) => this.open(prov, smart ? Providers[prov].SMART : Providers[prov].FAST, messages, maxTokens, false, signal));
    const data = await res.json();
    return String((data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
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
        if (j.error) throw new Error(groqError(429, JSON.stringify(j.error)));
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
