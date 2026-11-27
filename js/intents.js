// Commandes locales : reconnues instantanément, sans appeler l'IA (et donc sans consommer le quota Groq).
// Tout ce qui n'est pas reconnu ici part vers le cerveau Groq.
const A = (type, texte = '', secondes = 0) => ({ type, url: '', secondes, texte });

const Intents = {
  parseDuration(t) {
    let sec = 0;
    const h = t.match(/(\d+(?:[.,]\d+)?)\s*(?:h\b|heures?)/); const m = t.match(/(\d+)\s*(?:min|minutes?)/); const s = t.match(/(\d+)\s*(?:s\b|sec|secondes?)/);
    if (h) sec += parseFloat(h[1].replace(',', '.')) * 3600; if (m) sec += +m[1] * 60; if (s) sec += +s[1];
    if (/une heure/.test(t) && !h) sec += 3600;
    if (/une demi.heure/.test(t)) sec = 1800;
    if (/un quart d.heure/.test(t)) sec = 900;
    return Math.round(sec);
  },

  match(raw) {
    const t = raw.toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, ' ').trim().replace(/[.!?]+$/, '');
    let m;

    // ----- Affichage -----
    if (/^(active|activate|activez|activation|active[- ]toi|mode (ar|hologramme|realite augmentee|réalité augmentée)|passe en (mode )?(ar|réalité augmentée|realite augmentee))$/.test(t))
      return { reponse: 'Mode réalité augmentée activé, Monsieur.', actions: [A('mode_ar')] };
    if (/^(d[ée]sactive|deactivate|désactivez|desactivez|désactivation|desactivation|d[ée]sactive[- ]toi|mets[- ]toi en veille)$/.test(t))
      return { reponse: 'Désactivation. Je reste à portée de voix, Monsieur.', actions: [A('desactiver')] };
    if (/^(quitte|sors du|arr[eê]te le) mode (ar|réalité augmentée|realite augmentee|hologramme)/.test(t))
      return { reponse: 'Retour à l’affichage standard, Monsieur.', actions: [A('quitter_ar')] };

    // ----- Aide -----
    if (/qu'est[- ]ce que tu sais faire|que sais[- ]tu faire|tu sais faire quoi|quelles sont tes (commandes|fonctions)|liste des commandes|^aide$|^help$/.test(t))
      return { reponse: Help.spoken, actions: [A('aide')] };

    // ----- Vision -----
    if (/qu'est[- ]ce que (je tiens|tu vois|j'ai (dans|en) (la|les) mains?|je porte)|que (vois|tiens)[- ]tu|tu vois quoi|je tiens quoi|regarde (ça|ca|ceci|ce que je)|décris ce que tu vois|decris ce que tu vois|qu'est[- ]ce que c'est que (ça|ca|cet objet|ce truc)$|c'est quoi (ça|ca|cet objet|ce truc)$/.test(t))
      return { reponse: '', actions: [A('vision', raw)] };

    // ----- Protocoles -----
    if (/(fin|arr[eê]te|d[ée]sactive|annule|stop)( du| le)? protocole/.test(t)) return { reponse: '', actions: [A('protocole', 'fin')] };
    if ((m = t.match(/protocole\s+(.+)/))) return { reponse: '', actions: [A('protocole', m[1])] };

    // ----- Thèmes -----
    if ((m = t.match(/(?:th[èe]me|mode|couleurs?|passe en)\s+(rouge(?: et or)?|or|armure|bleu|arc(?: reactor)?)/)))
      return { reponse: '', actions: [A('theme', m[1])] };

    // ----- Musique -----
    if (/^(stop|arr[eê]te|coupe|éteins|eteins)( la)? (musique|radio)|^silence musique/.test(t)) return { reponse: 'Musique arrêtée, Monsieur.', actions: [A('musique', 'stop')] };
    if (/^(mets|fais) (la musique )?(en )?pause/.test(t)) return { reponse: '', actions: [A('musique', 'pause')] };
    if (/(radio|station) suivante|change (de )?(radio|station)|autre (radio|station)/.test(t)) return { reponse: 'Station suivante.', actions: [A('musique', 'suivante')] };
    if ((m = t.match(/volume (?:à|a)?\s*(\d+)/))) return { reponse: '', actions: [A('musique', m[1])] };
    if (/^(monte|augmente)( le)? (son|volume)|^plus fort$|^(monte|augmente) la musique/.test(t)) return { reponse: 'Bien, Monsieur.', actions: [A('musique', 'plus')] };
    if (/^(baisse|diminue)( le)? (son|volume)|^moins fort$|^(baisse|diminue) la musique/.test(t)) return { reponse: 'Bien, Monsieur.', actions: [A('musique', 'moins')] };
    if ((m = t.match(/^(?:mets|lance|joue|allume)(?:[- ]moi)? (?:une |la |de la )?(?:radio|musique)\s*(.*)$/)))
      return { reponse: '', actions: [A('radio', m[1].replace(/^(de |du |d'|des )/, '') || 'pop')] };
    if ((m = t.match(/^(?:mets|lance|joue)(?:[- ]moi)? (?:du |de la |des |de l')(.+)$/)))
      return { reponse: '', actions: [A('radio', m[1])] };

    // ----- Tâches en cours (chronométrées) -----
    if ((m = t.match(/^(?:lance|démarre|demarre|commence)(?: une| la| ma)? t[âa]che\s*:?\s*(.+)$/))) {
      const sec = this.parseDuration(m[1]) || 30 * 60;
      const label = m[1].replace(/[,;]?\s*(?:pendant|durée|duree|de|pour)?\s*(?:\d+(?:[.,]\d+)?\s*(?:h\b|heures?|min|minutes?|s\b|sec|secondes?)\s*(?:et\s*)?)+.*$/, '').replace(/[,;:\s]+$/, '') || 'Tâche';
      return { reponse: '', actions: [A('tache_en_cours', label, sec)] };
    }

    // ----- Liste de tâches -----
    if (/(lis|lire|relis|donne[- ]moi|rappelle[- ]moi|qu'est[- ]ce qu'il y a sur|qu'y a[- ]t[- ]il sur|montre)[- ](moi )?(ma|la|mes) (liste|tâches|taches|to.?do)/.test(t))
      return { reponse: '', actions: [A('lire_taches')] };
    if (/^(vide|efface)( ma| la)? liste/.test(t)) { Todo.clear(); return { reponse: 'Liste effacée, Monsieur. Table rase.', actions: [] }; }
    if ((m = t.match(/^(?:c'est fait|j'ai fini|j'ai terminé|j'ai termine|terminé|termine|coche)\s*:?\s*(?:de |d')?(.*)$/))) {
      const what = m[1];
      const job = what && Jobs.findByText(what);
      if (job) return { reponse: `Tâche « ${job.label} » terminée en avance. Impressionnant, Monsieur.`, actions: [A('tache_fait', what)] };
      const done = Todo.complete(what);
      if (done) return { reponse: this.pick([`Bravo, Monsieur. « ${done.text} » est coché.`, `« ${done.text} » : fait. Votre productivité m’émeut.`]), actions: [] };
      return { reponse: what ? 'Je ne trouve pas cette tâche dans votre liste, Monsieur.' : 'Laquelle, Monsieur ? Précisez la tâche terminée.', actions: [] };
    }
    if ((m = t.match(/^(?:ajoute|rajoute|mets|inscris|note)\s+(.+?)\s+(?:à|a|dans|sur)\s+(?:ma|la|mes)\s+(?:liste|tâches|taches|liste de tâches|to.?do)(?: list)?$/)) ||
        (m = t.match(/^(?:ajoute|rajoute)(?: à ma liste| a ma liste)?\s*:?\s+(?!un rappel|une note|un minuteur|une alarme)(.+)$/)))
      return { reponse: this.pick(['Ajouté à votre liste, Monsieur.', 'C’est inscrit, Monsieur.', 'Noté sur la liste. Elle s’allonge.']), actions: [A('tache_ajout', m[1])] };

    // ----- Wikipédia -----
    if ((m = t.match(/^(?:dis[- ]moi |sais[- ]tu |tu sais )?(?:c'est qui|qui est|qui était|qui etait|qui sont|qui étaient|c'est quoi|qu'est[- ]ce que c'est que|qu'est[- ]ce qu'(?:un|une)|parle[- ]moi de|parle[- ]moi d')\s*(.+)$/))) {
      const subject = (/qu'est[- ]ce qu'(un|une)/.test(t) ? t.match(/qu'est[- ]ce qu'(un|une)/)[1] + ' ' : '') + m[1];
      return { reponse: '', actions: [A('wikipedia', subject)] };
    }

    // ----- Système -----
    if (/batterie|état du système|etat du systeme|statut du système|rapport système|rapport systeme|état du réseau|connexion internet/.test(t))
      return { reponse: Status.spoken(), actions: [] };

    // ----- Panneaux -----
    const PANELS = [[/m[ée]t[ée]o/, 'panel-weather'], [/notes?/, 'panel-notes'], [/t[âa]ches?/, 'panel-tasks'], [/minuteurs?|rappels?/, 'panel-timer'], [/radio|musique|lecteur/, 'panel-player'], [/recherche/, 'panel-search'], [/wikip[ée]dia/, 'panel-wiki'], [/aide/, 'panel-help']];
    if ((m = t.match(/^(ouvre|affiche|montre|ferme|cache|masque)( moi)? (le |la |les )?(panneau |fenêtre |fenetre )?(.+)$/))) {
      const p = PANELS.find(([re]) => re.test(m[5]));
      if (p) { const close = /ferme|cache|masque/.test(m[1]); return { reponse: '', actions: [A(close ? 'fermer_panneau' : 'ouvrir_panneau', p[1])] }; }
    }
    return null;
  },
  pick(a) { return a[Math.floor(Math.random() * a.length)]; }
};
