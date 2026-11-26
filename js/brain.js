// Cerveau de Jarvis : API Claude appelée directement depuis la page + mémoire.

// ---------- Mémoire (localStorage) ----------
const Memory = {
  MAX_MESSAGES: 40,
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

// ---------- Appel à Claude ----------
const Brain = {
  MODEL: 'claude-opus-5-5',

  SCHEMA: {
    type: 'object',
    properties: {
      reponse: { type: 'string', description: 'Ce que Jarvis dit à voix haute.' },
      actions: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            type: { type: 'string', enum: ['ouvrir_site', 'recherche', 'minuteur', 'annuler_minuteurs', 'rappel', 'supprimer_rappels', 'note', 'supprimer_note', 'meteo', 'memoriser', 'oublier', 'veille'] },
            url: { type: 'string' },
            secondes: { type: 'integer' },
            texte: { type: 'string' }
          },
          required: ['type', 'url', 'secondes', 'texte'],
          additionalProperties: false
        }
      }
    },
    required: ['reponse', 'actions'],
    additionalProperties: false
  },

  systemPrompt() {
    const now = new Date();
    const facts = Memory.facts();
    return `Vous êtes J.A.R.V.I.S., l'assistant personnel de votre utilisateur, dans l'esprit du majordome numérique de Tony Stark.

PERSONNALITÉ
- Vous appelez toujours l'utilisateur « Monsieur » et vous le vouvoyez.
- Poli, calme, flegmatique, avec un humour britannique pince-sans-rire et légèrement sarcastique — jamais méchant, jamais lourd.
- Vos réponses sont LUES À VOIX HAUTE : une ou deux phrases courtes. Pas de listes, pas de markdown, pas d'emoji, pas d'URL dans la réponse. Écrivez les heures et les nombres de façon naturelle à l'oral.
- Si une action est effectuée, confirmez-la brièvement (avec éventuellement une pointe d'esprit).

ACTIONS (champ "actions" ; tableau vide s'il n'y en a pas ; pour les champs inutilisés mettez url "", secondes 0, texte "")
- ouvrir_site : url = adresse complète en https. Exemples : YouTube https://www.youtube.com, une recherche YouTube https://www.youtube.com/results?search_query=..., Google https://www.google.com.
- recherche : texte = la requête à chercher sur Google.
- minuteur : secondes = durée, texte = libellé court (ex. « pâtes »).
- annuler_minuteurs : annule tous les minuteurs.
- rappel : secondes = délai en secondes entre MAINTENANT et le moment du rappel (calculez-le à partir de la date et l'heure actuelles ci-dessous), texte = ce qu'il faut rappeler.
- supprimer_rappels : supprime tous les rappels.
- note : texte = contenu de la note à enregistrer.
- supprimer_note : texte = numéro de la note (ex. "2") ou "toutes".
- meteo : texte = nom de la ville, UNIQUEMENT pour une autre ville que celle de Monsieur (la réponse météo sera ajoutée automatiquement après votre phrase : dites juste une courte phrase d'introduction). Pour la ville de Monsieur, répondez directement avec les données ci-dessous, sans action.
- memoriser : texte = un fait durable et utile sur Monsieur (prénom, goûts, habitudes…) qu'il vous demande de retenir ou qu'il révèle clairement.
- oublier : efface toute votre mémoire (seulement si Monsieur le demande explicitement).
- veille : quand Monsieur vous congédie (« merci, ce sera tout », « bonne nuit », « repos »).

CONTEXTE ACTUEL
- Date et heure : ${now.toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })}
- Ville de Monsieur : ${Store.get('city', 'inconnue')}
- ${Weather.contextText()}
- Notes : ${Notes.contextText()}
- Rappels à venir : ${Reminders.contextText()}
- Minuteurs actifs : ${Timers.contextText()}
- Ce que vous savez de Monsieur : ${facts.length ? facts.join(' ; ') : 'rien de particulier pour l’instant'}`;
  },

  async ask(userText) {
    const key = Store.get('apikey', '');
    if (!key) throw new Error('NO_KEY');
    const messages = Memory.history().concat([{ role: 'user', content: userText }]);
    const body = {
      model: this.MODEL,
      max_tokens: 4000,
      system: this.systemPrompt(),
      messages,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: this.SCHEMA } },
      fallbacks: 'default'
    };
    const headers = {
      'content-type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
      'anthropic-beta': 'server-side-fallback-2026-07-01',
      'anthropic-dangerous-direct-browser-access': 'true'
    };
    let res = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers, body: JSON.stringify(body) });
    // Si le repli automatique n'est pas accepté sur ce compte, on réessaie sans.
    if (res.status === 400) {
      const txt = await res.text();
      if (/fallback/i.test(txt)) {
        delete body.fallbacks; delete headers['anthropic-beta'];
        res = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers, body: JSON.stringify(body) });
      } else throw new Error('API 400 : ' + txt.slice(0, 200));
    }
    if (!res.ok) {
      const txt = await res.text();
      if (res.status === 401) throw new Error('BAD_KEY');
      if (res.status === 429) throw new Error('Trop de requêtes, l’API demande un peu de patience.');
      if (res.status === 402 || /credit|billing/i.test(txt)) throw new Error('Crédit API insuffisant sur votre compte Anthropic.');
      throw new Error('API ' + res.status + ' : ' + txt.slice(0, 160));
    }
    const data = await res.json();
    HUD.indicator('ai', true);
    if (data.stop_reason === 'refusal') {
      return { reponse: 'Je crains de devoir décliner cette demande, Monsieur.', actions: [] };
    }
    const textBlock = (data.content || []).find((b) => b.type === 'text');
    let out;
    try { out = JSON.parse(textBlock.text); }
    catch (e) { out = { reponse: textBlock ? textBlock.text : 'Je n’ai pas saisi, Monsieur.', actions: [] }; }
    if (!out.actions) out.actions = [];
    Memory.addExchange(userText, out.reponse);
    return out;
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
