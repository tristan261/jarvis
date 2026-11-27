// Cerveau de Jarvis : API Groq (gratuite, compatible OpenAI) appelée depuis la page + mémoire.

// ---------- Mémoire (localStorage) ----------
const Memory = {
  MAX_MESSAGES: 24,
  history() { return Store.get('history', []); },
  facts() { return Store.get('facts', []); },
  addExchange(user, assistant) {
    const h = this.history();
    h.push({ role: 'user', content: user }, { role: 'assistant', content: assistant });
    while (h.length > this.MAX_MESSAGES) h.splice(0, 2);
    Store.set('history', h);
  },
  addFact(f) {
    const facts = this.facts();
    if (!facts.includes(f)) facts.push(f);
    while (facts.length > 50) facts.shift();
    Store.set('facts', facts);
  },
  clear() { Store.del('history'); Store.del('facts'); }
};

// Traduit une erreur HTTP de Groq en code compris par Jarvis
function groqError(status, txt) {
  if (status === 401) return 'BAD_KEY';
  if (status === 429 || status === 413 || status >= 500 || /rate_limit|quota/i.test(txt)) return 'RATE_LIMIT';
  return 'API ' + status + ' : ' + String(txt).slice(0, 160);
}

// ---------- Appel à Groq en streaming (API gratuite, compatible OpenAI) ----------
const Brain = {
  URL: 'https://api.groq.com/openai/v1/chat/completions',
  // Modèle rapide pour la conversation courante, gros modèle pour les questions complexes.
  // Groq a arrêté les Llama pour les comptes gratuits le 16/08/2026 : si un modèle est refusé,
  // il est mémorisé comme indisponible et on passe au suivant (une seule fois, jamais plus).
  FAST: ['llama-3.1-8b-instant', 'openai/gpt-oss-20b', 'openai/gpt-oss-120b'],
  SMART: ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'],
  ACTIONS: ['ouvrir_site', 'recherche', 'minuteur', 'annuler_minuteurs', 'rappel', 'supprimer_rappels', 'note', 'supprimer_note', 'meteo', 'memoriser', 'oublier', 'veille',
    'vision', 'wikipedia', 'radio', 'musique', 'protocole', 'theme', 'tache_ajout', 'tache_fait', 'lire_taches', 'tache_en_cours', 'ouvrir_panneau', 'fermer_panneau', 'mode_ar', 'quitter_ar', 'desactiver', 'aide', 'ecouter'],
  lastModel: '',

  dead() { return Store.get('deadModels', []); },
  markDead(m) { const d = this.dead(); if (!d.includes(m)) { d.push(m); Store.set('deadModels', d); } },
  candidates(list) { const d = this.dead(); const c = list.filter((m) => !d.includes(m)); return c.length ? c : list; },

  // Question complexe ou longue → gros modèle
  isComplex(text) {
    const words = text.trim().split(/\s+/).length;
    return words > 22 || text.length > 140 ||
      /\b(explique|expliquer|pourquoi|comment (ça|ca|fonctionne|marche|faire)|analyse|compare|comparer|différence|difference|détail|detail|en détail|développe|developpe|résume|resume|rédige|redige|écris|ecris|calcule|traduis|code|programme|plan|stratégie|strategie|conseille|avantages|inconvénients|inconvenients|histoire de)\b/i.test(text);
  },
  wantsDetails(text) { return /\b(détail|detail|développe|developpe|explique|en long|plus d'infos|plus d’infos|précisément|precisement)/i.test(text); },

  // Ouvre la connexion avec Groq dès le démarrage (la 1re vraie question n'attend plus le TLS)
  async warmup() {
    const key = Store.get('groqkey', ''); if (!key) return;
    try {
      const r = await fetch('https://api.groq.com/openai/v1/models', { headers: { authorization: 'Bearer ' + key } });
      if (!r.ok) return;
      const ids = ((await r.json()).data || []).map((m) => m.id);
      // Écarte d'office les modèles absents de la liste du compte
      if (ids.length) [...this.FAST, ...this.SMART].forEach((m) => { if (!ids.includes(m)) this.markDead(m); });
    } catch (e) { /* hors ligne : tant pis */ }
  },

  systemPrompt(details) {
    const now = new Date();
    const facts = Memory.facts();
    return `Vous êtes J.A.R.V.I.S., l'assistant personnel de Monsieur, dans l'esprit du majordome numérique de Tony Stark : poli, calme, flegmatique, humour britannique pince-sans-rire et légèrement sarcastique. Vous l'appelez toujours « Monsieur » et le vouvoyez.

RÈGLE ABSOLUE DE LONGUEUR : vos réponses sont lues à voix haute. ${details ? 'Monsieur demande des détails : 4 à 6 phrases maximum.' : 'UNE à DEUX phrases courtes maximum.'} Pas de listes, pas de markdown, pas d'emoji, pas d'URL. Nombres et heures écrits pour l'oral.

FORMAT : écrivez directement le texte à dire. Si une action est nécessaire, ajoutez à la toute fin une ligne « §§ » suivie d'un tableau JSON, par exemple :
D'accord, Monsieur.
§§[{"type":"minuteur","secondes":300,"texte":"pâtes"}]
Champs : type, url, secondes, texte. Pas de §§ s'il n'y a pas d'action.

ACTIONS : ouvrir_site (url https), recherche (texte), minuteur (secondes, texte), annuler_minuteurs, rappel (secondes = délai depuis maintenant, texte), supprimer_rappels, note (texte), supprimer_note (texte = numéro ou "toutes"), meteo (texte = ville, autre que celle de Monsieur), memoriser (texte = fait durable sur Monsieur), oublier, veille (quand il vous congédie), vision (texte = sa question sur ce que voit la webcam ; ne dites rien d'autre), wikipedia (texte = sujet ; ne dites rien d'autre), radio (texte = style), musique (texte = stop/pause/reprendre/suivante/plus/moins/nombre), protocole (texte = fête/concentration/nuit/fin), theme (texte = armure/arc), tache_ajout (texte), tache_fait (texte), lire_taches, tache_en_cours (texte, secondes), mode_ar, quitter_ar, desactiver, aide.

CONTEXTE : ${now.toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}. Ville : ${Store.get('city', 'inconnue')}. ${Weather.contextText()}
Notes : ${Notes.contextText()}. Rappels : ${Reminders.contextText()}. Minuteurs : ${Timers.contextText()}.
À faire : ${Todo.contextText()}. Tâches en cours : ${Jobs.contextText()}. Musique : ${Radio.contextText()}. Protocole : ${Protocols.contextText()}. Système : ${Status.contextText()}.
Ce que vous savez de Monsieur : ${facts.length ? facts.join(' ; ') : 'rien de particulier'}.`;
  },

  // Paramètres propres à certains modèles (raisonnement réduit = réponse plus rapide)
  extras(model) {
    if (Store.get('noExtras', []).includes(model)) return {};
    if (/gpt-oss/.test(model)) return { reasoning_effort: 'low', include_reasoning: false };
    if (/qwen/.test(model)) return { reasoning_format: 'hidden' };
    return {};
  },

  async request(model, messages, key, maxTokens) {
    const body = { model, messages, stream: true, temperature: 0.6, max_tokens: maxTokens, ...this.extras(model) };
    let res = await fetch(this.URL, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key }, body: JSON.stringify(body) });
    if (res.status === 400 && Object.keys(this.extras(model)).length) {
      const txt = await res.text();
      if (/reasoning|include_reasoning|unsupported|not supported|property/i.test(txt)) {
        const no = Store.get('noExtras', []); no.push(model); Store.set('noExtras', no);
        return this.request(model, messages, key, maxTokens);
      }
      return { ok: false, status: 400, text: async () => txt };
    }
    return res;
  },

  // Pose la question en streaming. cb.onFirst(model) au 1er mot, cb.onSentence(phrase) à chaque phrase complète.
  // Renvoie { spoken, actions }.
  async ask(userText, cb = {}) {
    const key = Store.get('groqkey', '');
    if (!key) throw new Error('NO_KEY');
    const complex = this.isComplex(userText), details = this.wantsDetails(userText);
    const hist = Memory.history().slice(complex ? -16 : -8);
    const messages = [{ role: 'system', content: this.systemPrompt(details) }].concat(hist, [{ role: 'user', content: userText }]);
    const maxTokens = details ? 700 : complex ? 450 : 260;

    let res = null, txt = '';
    for (const model of this.candidates(complex ? this.SMART : this.FAST)) {
      res = await this.request(model, messages, key, maxTokens);
      if (res.ok) { this.lastModel = model; break; }
      txt = await res.text();
      if (res.status === 404 || /model_not_found|decommissioned|does not exist|deprecated|no longer supported/i.test(txt)) { this.markDead(model); continue; }
      break;
    }
    if (!res) throw new Error('Aucun modèle Groq disponible');
    if (!res.ok) throw new Error(groqError(res.status, txt));
    HUD.indicator('ai', true);
    return this.readStream(res, cb);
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
        if (first) { first = false; cb.onFirst && cb.onFirst(this.lastModel); }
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
