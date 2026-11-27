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

  hourText(d) {
    const h = d.getHours(), m = d.getMinutes();
    const hh = h === 0 ? 'minuit' : h === 12 ? 'midi' : h + (h > 1 ? ' heures' : ' heure');
    return m ? `${hh} ${m < 10 ? '0' + m : m}` : hh;
  },

  // « dans 10 minutes », « à 18h30 », « à 18 heures », « à midi », « demain à 8h » → timestamp
  parseWhen(t) {
    const now = new Date();
    let m;
    if ((m = t.match(/dans\s+(.+)$/))) { const sec = this.parseDuration(m[1]); if (sec) return Date.now() + sec * 1000; }
    if ((m = t.match(/(?:à|a|vers)\s+(\d{1,2})\s*(?:h|heures?|:)\s*(\d{1,2})?/)) || (m = t.match(/(?:à|a|vers)\s+(midi|minuit)(?:\s+(?:et\s+)?(\d{1,2}))?/))) {
      let h = m[1] === 'midi' ? 12 : m[1] === 'minuit' ? 0 : +m[1];
      const min = m[2] ? +m[2] : 0;
      if (/soir|après-midi|apres-midi/.test(t) && h < 12) h += 12;
      const d = new Date(now); d.setHours(h, min, 0, 0);
      if (/demain/.test(t) || d <= now) d.setDate(d.getDate() + 1);
      return d.getTime();
    }
    return null;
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

    // ----- Hologrammes 3D -----
    if ((m = t.match(/(?:quelle heure (?:est[- ]il |il est )?|l'heure (?:qu'il est )?|il est quelle heure )(?:à|a|au|aux|en) (.+)$/))) {
      const c = Holo.findCity(m[1]);
      if (c) { const d = Holo.dateIn(c.tz); return { reponse: `À ${c.name}, il est ${this.hourText(d)}, Monsieur.`, actions: [A('holo_ville', c.name)] }; }
    }
    if ((m = t.match(/^(?:montre|affiche|trouve|localise)[- ]moi (.+?) sur (?:le|la) (?:globe|carte)$|^(?:o[uù] (?:est|se trouve)) (.+?)(?: sur le globe)?$/))) {
      const c = Holo.findCity(m[1] || m[2]);
      if (c) return { reponse: `Voici ${c.name}, Monsieur.`, actions: [A('holo_ville', c.name)] };
    }
    if (/(affiche|montre|ouvre|lance)[- ]?(moi )?(le |un |l')?(globe|hologramme|plan[eè]te|terre en 3d)|^globe( 3d)?$|^hologramme$/.test(t)) {
      const k = /r[ée]acteur/.test(t) ? 'reacteur' : /noyau|atome/.test(t) ? 'noyau' : /adn|h[ée]lice/.test(t) ? 'adn' : 'globe';
      return { reponse: k === 'globe' ? 'Le globe, Monsieur. Pincez-le pour le faire tourner.' : `Hologramme affiché, Monsieur.`, actions: [A('holo', k)] };
    }
    if (/(affiche|montre|ouvre)[- ]?(moi )?(le |la |un |une |l')?(r[ée]acteur|noyau|atome|adn|double h[ée]lice)( en 3d| en hologramme)?$/.test(t)) {
      const k = /r[ée]acteur/.test(t) ? 'reacteur' : /noyau|atome/.test(t) ? 'noyau' : 'adn';
      return { reponse: 'Hologramme affiché, Monsieur.', actions: [A('holo', k)] };
    }
    if (/ferme (le |l')?(globe|hologramme)/.test(t)) return { reponse: 'Hologramme rangé, Monsieur.', actions: [A('holo_fermer')] };
    if (/calibr(e|er|ez|ation)( (mes|les))? ?(gestes|mains?|la main)?$/.test(t) && /calibr/.test(t)) return { reponse: '', actions: [A('calibrer')] };

    if (/(exporte|sauvegarde)[rz]? (mes |les )?(r[ée]glages|param[eè]tres|donn[ée]es|m[ée]moire)/.test(t)) return { reponse: 'Sauvegarde téléchargée, Monsieur, sans vos clés API.', actions: [A('export')] };
    if ((m = t.match(/^(?:aide|help|comment (?:on fait |faire )?(?:pour )?|qu'est[- ]ce que (?:tu sais faire|je peux dire) (?:avec|pour|sur) (?:les |le |la |l')?)\s*(?:(?:sur|pour|avec|les|le|la|l')\s*)*(gestes?|mains?|hologrammes?|globe|onglets?|extension|protocoles?|mails?|e-?mails?|calculs?|conversions?|dict[ée]e|briefing|vision|[ée]cran|musique|radio|minuteurs?|rappels?|notes?|t[âa]ches?)\s*\??$/))) return { reponse: Help.topic(m[1]), actions: [A('aide')] };

    if ((m = raw.replace(/[’`]/g, "'").match(/^\s*(?:retiens|souviens[- ]toi|n'oublie pas|m[ée]morise)\s+(?:bien\s+)?(?:que|qu')\s*(.+?)[.!]*$/i)))
      return { reponse: this.pick(['C’est retenu, Monsieur.', 'Je m’en souviendrai, Monsieur.', 'Gravé dans ma mémoire, Monsieur.']), actions: [A('memoriser', 'Monsieur : ' + m[1])] };

    // ----- Assistant du quotidien -----
    if (/^(fais[- ]moi |donne[- ]moi |lance |je veux )?(un |le |mon )?(briefing|brief|point du jour|r[ée]sum[ée] de (la|ma) journ[ée]e|programme du jour)( complet| du jour| du matin)?$/.test(t)) return { reponse: '', actions: [A('briefing')] };
    if (/^(mode dict[ée]e|(je vais |je veux )?dicter|(lance|commence|d[ée]marre)[sz]? (une |la )?dict[ée]e|prends? (une note )?en dict[ée]e|dict[ée]e)( une note)?$/.test(t)) return { reponse: '', actions: [A('dictee')] };
    if (/^(?:[ée]cris|r[ée]dige|pr[ée]pare|envoie|fais)[sz]?[- ]?(?:moi )?(?:un |une )?(?:mail|e-?mail|courriel|message ?mail)\b/.test(t)) return { reponse: '', actions: [A('mail', raw)] };
    if ((m = t.match(/^(?:traduis|traduire|traduisez|comment (?:on )?dit[- ]on|comment dire)\s+(?:moi\s+)?[«"]?(.+?)[»"]?\s+(?:en|in)\s+([a-zéè]+)$/))) {
      const lang = Translate.LANGS[norm(m[2])];
      if (lang) return { reponse: '', actions: [A('traduction', m[1] + '|' + lang)] };
    }
    if (Convert.parse(t)) return { reponse: '', actions: [A('conversion', t)] };
    if (Calc.toExpr(t)) return { reponse: '', actions: [A('calcul', t)] };

    // ----- Signaler un bug -----
    if (/il y a (un|des) (bug|probl[eè]me|souci)|signale[rz]? (un |le )?(bug|probl[eè]me)|rapport de bug|[cç]a (ne )?marche pas|ça bug|ca bug/.test(t))
      return { reponse: '', actions: [A('bug')] };

    // ----- Aide -----
    if (/qu'est[- ]ce que tu sais faire|que sais[- ]tu faire|tu sais faire quoi|quelles sont tes (commandes|fonctions)|liste des commandes|^aide$|^help$/.test(t))
      return { reponse: Help.spoken, actions: [A('aide')] };

    // ----- Écran -----
    if (/regarde (mon|l'|cet|cette|le) ?[ée]cran|qu'est[- ]ce qu'il y a (sur|à) (mon |l')?[ée]cran|analyse (mon |l'|cet )?[ée]cran|explique[- ]moi (mon |cet |l')?[ée]cran|lis (mon |l')?[ée]cran|regarde (cette|la|ma) page|lis (cette|la) page|regarde (cet|cette|mon|l') ?(exercice|erreur|message d'erreur)|aide[- ]moi (avec|sur) (cet|cette|mon) (exercice|erreur|[ée]cran)|que (vois|lis)[- ]tu (sur|à) (mon )?[ée]cran/.test(t))
      return { reponse: '', actions: [A('ecran', raw)] };

    // ----- Vision -----
    if (/qu'est[- ]ce que (je tiens|tu vois|j'ai (dans|en) (la|les) mains?|je porte)|que (vois|tiens)[- ]tu|tu vois quoi|je tiens quoi|regarde (ça|ca|ceci|ce que je)|décris ce que tu vois|decris ce que tu vois|qu'est[- ]ce que c'est que (ça|ca|cet objet|ce truc)$|c'est quoi (ça|ca|cet objet|ce truc)$/.test(t))
      return { reponse: '', actions: [A('vision', raw)] };

    // ----- Protocoles -----
    if (/^(cr[ée]e|cr[ée]er|ajoute|enregistre|fabrique|programme)[sz]?[- ]?(moi )?(un|le|une) (nouveau )?protocole/.test(t)) return { reponse: '', actions: [A('protocole_creer', raw)] };
    if ((m = t.match(/^(?:supprime|efface|oublie)[sz]? (?:le )?protocole (.+)$/))) return { reponse: '', actions: [A('protocole_suppr', m[1])] };
    if (/(liste|quels sont|donne[- ]moi|montre[- ]moi)( la liste de)? (mes|les|tes) protocoles/.test(t)) return { reponse: '', actions: [A('protocoles_liste')] };
    if (/(fin|arr[eê]te|d[ée]sactive|annule|stop)( du| le)? protocole/.test(t)) return { reponse: '', actions: [A('protocole', 'fin')] };
    if ((m = t.match(/protocole\s+(.+)/))) return { reponse: '', actions: [A('protocole', m[1])] };

    // ----- Thèmes -----
    if ((m = t.match(/(?:th[èe]me|mode|couleurs?|passe en)\s+(rouge(?: et or)?|or|armure|bleu|arc(?: reactor)?)/)))
      return { reponse: '', actions: [A('theme', m[1])] };

    // ----- Onglets et fenêtres (extension Chrome) -----
    if (/^(liste|montre|affiche|donne)[- ]?(moi )?(mes |les )?onglets|combien (d'|de )onglets|quels (sont les )?onglets|^mes onglets$/.test(t)) return { reponse: '', actions: [A('onglets_liste')] };
    if ((m = t.match(/^(?:va|vas|passe|bascule|retourne|reviens|affiche|montre)(?:[- ]moi)?\s+(?:sur |à |a |vers )?(?:l'onglet|l’onglet|onglet)\s+(?:de |du |des |d')?(.+)$/))) return { reponse: '', actions: [A('onglet_aller', m[1])] };
    if (/(ferme|supprime) (les )?(onglets en )?doublons|onglets en double/.test(t)) return { reponse: '', actions: [A('onglets_doublons')] };
    if (/^ferme (cet onglet|l'onglet actuel|l'onglet courant|l'onglet)$/.test(t)) return { reponse: '', actions: [A('onglet_fermer', '')] };
    if ((m = t.match(/^ferme\s+(tous les onglets|les onglets|l'onglet)\s+(?:de |du |des |d')?(.+)$/))) return { reponse: '', actions: [{ type: 'onglet_fermer', texte: m[2], url: /tous|les onglets/.test(m[1]) ? 'tous' : '', secondes: 0 }] };
    if (/(range|trie|réorganise|reorganise|organise|classe) (mes |les )?onglets/.test(t)) return { reponse: '', actions: [A('onglets_ranger')] };
    if ((m = t.match(/(?:cherche|trouve|recherche) dans (?:mes |les )?onglets\s+(.+)$/))) return { reponse: '', actions: [A('onglets_chercher', m[1])] };
    if ((m = t.match(/^(?:ouvre|lance|mets)(?:[- ]moi)?\s+(.+?)\s+dans une nouvelle fen[eê]tre$/))) {
      const name = m[1].replace(/^(le site |la page )/, '').trim();
      const key = Object.keys(Sites.MAP).find((k) => name === k || name.includes(k));
      const url = key ? Sites.MAP[key] : (/\.[a-z]{2,}$/.test(name.replace(/\s+/g, '')) ? 'https://' + name.replace(/\s+/g, '') : 'https://www.google.com/search?q=' + encodeURIComponent(name));
      return { reponse: `J'ouvre ${key || name} dans une nouvelle fenêtre, Monsieur.`, actions: [{ type: 'fenetre_ouvrir', url, texte: '', secondes: 0 }] };
    }
    if (/(mets|met|fais) (la |cette )?(vid[ée]o|youtube|film|s[ée]rie|netflix) en pause|pause (la |sur )?(vid[ée]o|youtube|netflix)|^stop (la )?vid[ée]o/.test(t)) return { reponse: '', actions: [A('video', 'pause')] };
    if (/(relance|reprends|reprend|remets|redémarre|redemarre|lance) (la |cette )?(vid[ée]o|lecture de la vid[ée]o|youtube|netflix)|(vid[ée]o|youtube) en lecture/.test(t)) return { reponse: '', actions: [A('video', 'play')] };
    if (/^(fais|prends|fait)[- ]?(moi )?une capture|^capture (l'onglet|la page|cet onglet)|^capture d'[ée]cran( de l'onglet)?$/.test(t)) {
      const q = (t.match(/de l'onglet\s+(?:de |du )?(.+)$/) || [])[1];
      return { reponse: '', actions: [A('capture_onglet', q || '')] };
    }

    // ----- Musique -----
    if (/^(stop|arr[eê]te|coupe|éteins|eteins)( la)? (musique|radio)|^silence musique/.test(t)) return { reponse: 'Musique arrêtée, Monsieur.', actions: [A('musique', 'stop')] };
    // « Mets en pause » : la radio si elle joue, sinon la vidéo de l'onglet (extension)
    if (/^(mets|fais) (la musique )?(en )?pause|^pause$/.test(t)) return { reponse: '', actions: [(!Radio.isOn() && Ext.ready && !/musique/.test(t)) ? A('video', 'pause') : A('musique', 'pause')] };
    if (/^(reprends|reprend|relance|play|lecture)$/.test(t)) return { reponse: '', actions: [(!Radio.audio.src && Ext.ready) ? A('video', 'play') : A('musique', 'reprendre')] };
    if (/(radio|station) suivante|change (de )?(radio|station)|autre (radio|station)/.test(t)) return { reponse: 'Station suivante.', actions: [A('musique', 'suivante')] };
    if ((m = t.match(/volume (?:à|a)?\s*(\d+)/))) return { reponse: '', actions: [A('musique', m[1])] };
    if (/^(monte|augmente)( le)? (son|volume)|^plus fort$|^(monte|augmente) la musique/.test(t)) return { reponse: 'Bien, Monsieur.', actions: [A('musique', 'plus')] };
    if (/^(baisse|diminue)( le)? (son|volume)|^moins fort$|^(baisse|diminue) la musique/.test(t)) return { reponse: 'Bien, Monsieur.', actions: [A('musique', 'moins')] };
    if ((m = t.match(/^(?:mets|lance|joue|allume)(?:[- ]moi)? (?:une |la |de la )?(?:radio|musique)\s*(.*)$/)))
      return { reponse: '', actions: [A('radio', m[1].replace(/^(de |du |d'|des )/, '') || 'pop')] };
    if ((m = t.match(/^(?:mets|lance|joue)(?:[- ]moi)? (?:du |de la |des |de l')(.+)$/)))
      return { reponse: '', actions: [A('radio', m[1])] };

    // ----- Politesse & congé -----
    if (/^(merci[, ]*)?(ce sera tout|c'est tout|bonne nuit|repos|tu peux disposer|à plus tard|a plus tard)$/.test(t))
      return { reponse: this.pick(['Bien, Monsieur. Je reste à portée de voix.', 'À votre service, Monsieur. Je me fais discret.']), actions: [A('veille')] };
    if (/^(merci( beaucoup| jarvis)?|parfait|super|génial|genial)$/.test(t)) return { reponse: this.pick(['Je vous en prie, Monsieur.', 'Toujours un plaisir, Monsieur.', 'C’est la moindre des choses.']), actions: [] };
    if (/^(bonjour|salut|hello|coucou|bonsoir)$/.test(t)) return { reponse: (new Date().getHours() < 18 ? 'Bonjour' : 'Bonsoir') + ', Monsieur. Que puis-je pour vous ?', actions: [] };
    if (/^(oublie tout|efface (ta|la) mémoire|efface ta memoire)$/.test(t)) return { reponse: 'Mémoire effacée, Monsieur. Je repars d’une page blanche.', actions: [A('oublier')] };

    // ----- Heure & date -----
    if (/quelle heure|l'heure qu'il est|il est quelle heure|^l'heure$/.test(t)) return { reponse: `Il est ${this.hourText(new Date())}, Monsieur.`, actions: [] };
    if (/quel jour|quelle date|on est le combien|nous sommes le combien|on est quel jour/.test(t))
      return { reponse: `Nous sommes le ${new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}, Monsieur.`, actions: [] };

    // ----- Minuteurs -----
    if (/(annule|arr[eê]te|supprime|stoppe)( tous)? (les |le |mes |mon )?(minuteurs?|chronos?|timers?)/.test(t)) return { reponse: 'Minuteurs annulés, Monsieur.', actions: [A('annuler_minuteurs')] };
    if (/minuteur|chrono|compte à rebours|compte a rebours|timer/.test(t) || /^(réveille|reveille|préviens|previens)[- ]moi dans/.test(t)) {
      const sec = this.parseDuration(t);
      if (sec) {
        const lm = t.match(/pour ((?:les |le |la |l'|mes |mon |ma )?)(.+)$/);
        const label = lm ? lm[2].replace(/\d+.*$/, '').trim() : '';
        return { reponse: `Minuteur de ${fmtDuration(sec)} lancé${label ? ' pour ' + lm[1] + label : ''}, Monsieur.`, actions: [A('minuteur', label, sec)] };
      }
    }

    // ----- Rappels -----
    if ((m = t.match(/^(?:rappelle[- ]moi|fais[- ]moi penser à|fais[- ]moi penser a)\s+(?:de |d'|que |qu')?(.+)$/)) || (m = t.match(/^(?:dans .+|à .+|a .+),? rappelle[- ]moi\s+(?:de |d'|que )?(.+)$/))) {
      const at = this.parseWhen(t);
      if (at) {
        const what = m[1].replace(/\s+(dans|à|a|vers|demain)\s+.*$/, '').trim();
        const d = new Date(at), today = new Date().toDateString() === d.toDateString();
        return { reponse: `Je vous le rappellerai ${today ? '' : 'demain '}à ${this.hourText(d)}, Monsieur.`, actions: [A('rappel', what, Math.round((at - Date.now()) / 1000))] };
      }
    }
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

    // ----- Notes -----
    if ((m = t.match(/^(?:note|notez|prends note|prenez note|note bien)\s*(?:que|qu'|:)?\s+(.+)$/))) {
      const txt = raw.replace(/^\s*(note|notez|prends note|prenez note|note bien)\s*(que|qu'|:)?\s*/i, '').replace(/[.!?]+$/, '');
      return { reponse: this.pick(['C’est noté, Monsieur.', 'Noté, Monsieur.', 'Consigné, Monsieur.']), actions: [A('note', txt || m[1])] };
    }
    if ((m = t.match(/(?:supprime|efface)\s+(?:la\s+)?note\s+(?:numéro\s+|numero\s+)?(\d+)/))) return { reponse: `Note ${m[1]} supprimée, Monsieur.`, actions: [A('supprimer_note', m[1])] };
    if (/(?:supprime|efface)\s+(?:toutes\s+)?(?:les|mes)\s+notes/.test(t)) return { reponse: 'Toutes vos notes sont effacées, Monsieur.', actions: [A('supprimer_note', 'toutes')] };
    if (/(lis|lire|quelles sont|rappelle[- ]moi|montre[- ]moi)\s+(mes|les)\s+notes/.test(t))
      return { reponse: Notes.list.length ? `Vous avez ${Notes.list.length} note${Notes.list.length > 1 ? 's' : ''} : ` + Notes.list.map((n) => n.text).join(' ; ') + '.' : 'Aucune note, Monsieur.', actions: [A('ouvrir_panneau', 'panel-notes')] };

    // ----- Météo -----
    if (/m[ée]t[ée]o|quel temps|il fait (chaud|froid|beau|combien)|quelle température|quelle temperature|va[- ]t[- ]il pleuvoir|il va pleuvoir|besoin d'un parapluie/.test(t)) {
      const cm = raw.match(/(?:à|a|sur|pour|de)\s+([A-ZÀ-Ý][\wÀ-ſ'\- ]+?)\s*\??$/);
      let city = cm && cm[1].trim();
      if (!city) { const lm = t.match(/(?:à|a|sur|pour)\s+([a-zà-ÿ'\- ]{3,30}?)\s*\??$/); if (lm && !/^(demain|aujourd'hui|maintenant|midi|ce soir|la maison|l'extérieur|l'exterieur|dehors)$/.test(lm[1])) city = lm[1]; }
      const mine = norm(Store.get('city', ''));
      if (city && norm(city) !== mine && !/^(Monsieur|Jarvis)$/i.test(city)) return { reponse: '', actions: [A('meteo', city)] };
      const w = Weather.data;
      if (!w) return { reponse: '', actions: [A('meteo')] };
      if (/demain/.test(t)) return { reponse: `Demain à ${w.city} : ${w.tomorrow.desc}, entre ${w.tomorrow.min} et ${w.tomorrow.max} degrés${w.tomorrow.rain >= 40 ? `, ${w.tomorrow.rain} pour cent de risque de pluie` : ''}, Monsieur.`, actions: [A('ouvrir_panneau', 'panel-weather')] };
      return { reponse: Weather.sentence(w), actions: [A('ouvrir_panneau', 'panel-weather')] };
    }

    // ----- Sites & recherche -----
    if ((m = t.match(/^(?:cherche|recherche|google)(?:[- ]moi)?\s+(?:sur youtube|sur you tube)\s+(.+)$/)))
      return { reponse: 'Je lance la recherche sur YouTube, Monsieur.', actions: [{ type: 'ouvrir_site', url: 'https://www.youtube.com/results?search_query=' + encodeURIComponent(m[1]), secondes: 0, texte: '' }] };
    if ((m = t.match(/^(?:cherche|recherche|google)(?:[- ]moi)?\s+(?:sur google\s+|sur internet\s+)?(.+)$/)))
      return { reponse: 'Je lance la recherche, Monsieur.', actions: [A('recherche', m[1])] };
    if ((m = t.match(/^(?:ouvre|ouvrir|lance|va sur|affiche|mets)(?:[- ]moi)?\s+(?:le site\s+|la page\s+)?(?:de\s+|d')?(.+)$/))) {
      const name = m[1].replace(/[.!?]+$/, '').trim();
      const key = Object.keys(Sites.MAP).find((k) => name === k || name.startsWith(k + ' ') || name.endsWith(' ' + k));
      const domain = !key && /^[a-z0-9-]+(\.[a-z0-9-]+)*\.(com|fr|net|org|io|tv|be|ch|ca|eu|ai|dev)$/.test(name.replace(/\s+/g, '')) ? 'https://' + name.replace(/\s+/g, '') : null;
      const NAMES = { youtube: 'YouTube', github: 'GitHub', linkedin: 'LinkedIn', 'le monde': 'Le Monde', wikipédia: 'Wikipédia', wikipedia: 'Wikipédia' };
      const shown = key ? (NAMES[key] || key.charAt(0).toUpperCase() + key.slice(1)) : name;
      if (key || domain) return { reponse: `J'ouvre ${shown}, Monsieur.`, actions: [{ type: 'ouvrir_site', url: key ? Sites.MAP[key] : domain, secondes: 0, texte: '' }] };
    }

    // ----- Actualité / recherche web (sources gratuites) -----
    if (/(actualit|\bactus?\b|quoi de neuf|nouvelles du jour|derni[eè]res nouvelles|derni[eè]res infos|infos du jour|les infos\b|les news|flash info|qu'est[- ]ce qui se passe|que se passe[- ]t[- ]il|qui a gagn[ée]|r[ée]sultats? (du|de la|des) (match|[ée]lection|course|tournoi)|score (du|de la) match)/.test(t)
        || /^(renseigne[- ]toi|informe[- ]toi|fais une recherche|que dit internet|cherche sur le web|recherche sur le web|cherche en ligne)\b/.test(t))
      return { reponse: '', actions: [A('recherche_web', raw)] };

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
