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

// ---------- Appel à Groq (API gratuite, compatible OpenAI) ----------
const Brain = {
  URL: 'https://api.groq.com/openai/v1/chat/completions',
  MODELS: ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b'], // le 2e sert de secours si le 1er est retiré
  ACTIONS: ['ouvrir_site', 'recherche', 'minuteur', 'annuler_minuteurs', 'rappel', 'supprimer_rappels', 'note', 'supprimer_note', 'meteo', 'memoriser', 'oublier', 'veille',
    'vision', 'wikipedia', 'radio', 'musique', 'protocole', 'theme', 'tache_ajout', 'tache_fait', 'lire_taches', 'tache_en_cours', 'ouvrir_panneau', 'fermer_panneau', 'mode_ar', 'quitter_ar', 'desactiver', 'aide', 'ecouter'],

  systemPrompt() {
    const now = new Date();
    const facts = Memory.facts();
    return `Vous êtes J.A.R.V.I.S., l'assistant personnel de votre utilisateur, dans l'esprit du majordome numérique de Tony Stark.

PERSONNALITÉ
- Vous appelez toujours l'utilisateur « Monsieur » et vous le vouvoyez.
- Poli, calme, flegmatique, avec un humour britannique pince-sans-rire et légèrement sarcastique — jamais méchant, jamais lourd.
- Vos réponses sont LUES À VOIX HAUTE : une ou deux phrases courtes. Pas de listes, pas de markdown, pas d'emoji, pas d'URL dans la réponse. Écrivez les heures et les nombres de façon naturelle à l'oral.
- Si une action est effectuée, confirmez-la brièvement (avec éventuellement une pointe d'esprit).

FORMAT DE RÉPONSE : répondez UNIQUEMENT avec un objet JSON valide, sans texte autour, de la forme :
{"reponse": "ce que vous dites à voix haute", "actions": [{"type": "...", "url": "", "secondes": 0, "texte": ""}]}

ACTIONS (champ "actions" ; tableau vide [] s'il n'y en a pas ; pour les champs inutilisés mettez url "", secondes 0, texte "")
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
- vision : texte = la question de Monsieur sur ce que voit la webcam (« qu'est-ce que je tiens », « regarde ça »). Laissez "reponse" vide : la description sera ajoutée.
- wikipedia : texte = le sujet (personne, lieu, notion) quand Monsieur demande « c'est qui / c'est quoi / parle-moi de ». Laissez "reponse" vide : le résumé sera lu.
- radio : texte = style musical ou thème (jazz, lofi, rock, info…). Laissez "reponse" vide.
- musique : texte = "stop", "pause", "reprendre", "suivante", "précédente", "plus", "moins" ou un volume en pourcentage ("30").
- protocole : texte = "fête", "concentration", "nuit", ou "fin" pour désactiver. Laissez "reponse" vide.
- theme : texte = "armure" (rouge et or) ou "arc" (bleu). Laissez "reponse" vide.
- tache_ajout : texte = la tâche à ajouter à la liste à faire.
- tache_fait : texte = la tâche terminée.
- lire_taches : lire la liste à faire. Laissez "reponse" vide.
- tache_en_cours : texte = nom de la tâche, secondes = durée (« lance une tâche : réviser, 20 minutes »). Laissez "reponse" vide.
- ouvrir_panneau / fermer_panneau : texte = un de panel-weather, panel-notes, panel-tasks, panel-timer, panel-player, panel-search, panel-wiki, panel-help.
- mode_ar : passer en réalité augmentée (« active », « activate »). quitter_ar : revenir à l'affichage normal.
- desactiver : « désactive » / « deactivate » : les hologrammes se replient et vous passez en veille.
- aide : quand Monsieur demande ce que vous savez faire.
- ecouter : rester à l'écoute.

CONTEXTE ACTUEL
- Date et heure : ${now.toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })}
- Ville de Monsieur : ${Store.get('city', 'inconnue')}
- ${Weather.contextText()}
- Notes : ${Notes.contextText()}
- Rappels à venir : ${Reminders.contextText()}
- Minuteurs actifs : ${Timers.contextText()}
- Liste à faire : ${Todo.contextText()}
- Tâches en cours : ${Jobs.contextText()}
- Musique : ${Radio.contextText()}
- Protocole actif : ${Protocols.contextText()} ; thème : ${Themes.current()} ; affichage : ${View.current}
- Système : ${Status.contextText()}
- Ce que vous savez de Monsieur : ${facts.length ? facts.join(' ; ') : 'rien de particulier pour l’instant'}`;
  },

  async call(model, messages, key) {
    return fetch(this.URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
      body: JSON.stringify({ model, messages, temperature: 0.6, max_tokens: 800, response_format: { type: 'json_object' } })
    });
  },

  // Nettoie la réponse JSON du modèle
  normalize(out) {
    if (!out || typeof out !== 'object') return null;
    const actions = Array.isArray(out.actions) ? out.actions : [];
    return {
      reponse: String(out.reponse || out.response || '').trim(),
      actions: actions.filter((a) => a && this.ACTIONS.includes(a.type)).map((a) => ({
        type: a.type, url: String(a.url || ''), secondes: Math.max(0, parseInt(a.secondes, 10) || 0), texte: String(a.texte ?? '')
      }))
    };
  },

  async ask(userText) {
    const key = Store.get('groqkey', '');
    if (!key) throw new Error('NO_KEY');
    const messages = [{ role: 'system', content: this.systemPrompt() }]
      .concat(Memory.history(), [{ role: 'user', content: userText }]);

    let res, txt = '';
    for (const model of this.MODELS) {
      res = await this.call(model, messages, key);
      if (res.ok) break;
      txt = await res.text();
      // Réponse JSON mal formée : on réessaie une fois avec le même modèle
      if (res.status === 400 && /json_validate_failed/.test(txt)) {
        res = await this.call(model, messages, key);
        if (res.ok) break;
        txt = await res.text();
      }
      // Modèle retiré ou introuvable : on passe au modèle de secours
      if (!(res.status === 404 || /model_not_found|decommissioned|does not exist/i.test(txt))) break;
    }
    if (!res.ok) throw new Error(groqError(res.status, txt));
    const data = await res.json();
    HUD.indicator('ai', true);
    const content = (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '';
    let out = null;
    try { out = this.normalize(JSON.parse(content)); }
    catch (e) {
      const m = content.match(/\{[\s\S]*\}/);
      try { out = m && this.normalize(JSON.parse(m[0])); } catch (e2) { out = null; }
    }
    if (!out || (!out.reponse && !out.actions.length)) out = { reponse: content.replace(/[{}"]/g, '').trim() || 'Je n\u2019ai pas saisi, Monsieur.', actions: out ? out.actions : [] };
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
