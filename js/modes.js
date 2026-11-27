// Protocoles vocaux, thèmes, batterie & réseau, aide.

// ---------- Protocoles ----------
// Pour ajouter un protocole : ajoutez une entrée dans « list » avec
//   label (nom affiché), keywords (expression reconnue après « protocole »),
//   start() qui renvoie la phrase de Jarvis, et stop().
const Protocols = {
  active: null,
  list: {
    fete: {
      label: 'FÊTE',
      keywords: /f[eê]te|party|soiree|danse/,
      start() {
        document.body.classList.add('proto-fete');
        Radio.play('dance').catch(() => Radio.play('pop').catch(() => {}));
        return 'Protocole fête activé, Monsieur. J’ai monté le son et baissé mes standards.';
      },
      stop() { document.body.classList.remove('proto-fete'); Radio.stop(); }
    },
    concentration: {
      label: 'CONCENTRATION',
      keywords: /concentration|focus|travail|pomodoro|etude/,
      start() {
        document.body.classList.add('proto-focus');
        Timers.removeKind('pomodoro'); Timers.removeKind('pause');
        Timers.add(25 * 60, 'Pomodoro', 'pomodoro');
        Panels.open('panel-timer');
        return 'Protocole concentration activé. Pomodoro de vingt-cinq minutes lancé, Monsieur. Je retiens les distractions à la porte.';
      },
      stop() { document.body.classList.remove('proto-focus'); Timers.removeKind('pomodoro'); Timers.removeKind('pause'); }
    },
    nuit: {
      label: 'NUIT',
      keywords: /nuit|night|sommeil|dodo/,
      start() {
        document.body.classList.add('proto-nuit');
        Voice.soft = true;
        this._vol = Radio.volume; if (Radio.volume > 0.25) Radio.setVolume(0.25);
        return 'Protocole nuit activé. Je baisse la voix et les lumières, Monsieur.';
      },
      stop() { document.body.classList.remove('proto-nuit'); Voice.soft = false; if (this._vol) Radio.setVolume(this._vol); }
    }
  },

  find(text) {
    const t = norm(text);
    return Object.keys(this.list).find((k) => this.list[k].keywords.test(t)) || null;
  },
  activateByText(text) {
    const k = this.find(text);
    if (!k) return 'Je ne connais pas ce protocole, Monsieur. Je dispose des protocoles ' + Object.values(this.list).map((p) => p.label.toLowerCase()).join(', ') + '.';
    return this.activate(k);
  },
  activate(k) {
    if (this.active) this.stopCurrent();
    this.active = k;
    const msg = this.list[k].start();
    HUD.indicator('proto', false);
    const b = $('#proto-badge'); b.textContent = 'PROTOCOLE ' + this.list[k].label; b.classList.remove('hidden');
    return msg;
  },
  stopCurrent() { if (!this.active) return; this.list[this.active].stop(); this.active = null; $('#proto-badge').classList.add('hidden'); },
  deactivate() {
    if (!this.active) return 'Aucun protocole n’est actif, Monsieur.';
    const name = this.list[this.active].label.toLowerCase();
    this.stopCurrent();
    return `Protocole ${name} désactivé, Monsieur.`;
  },
  contextText() { return this.active ? this.list[this.active].label.toLowerCase() : 'aucun'; }
};

// ---------- Thèmes ----------
const Themes = {
  list: { arc: 'bleu arc reactor', armure: 'rouge et or' },
  apply(name) {
    if (!this.list[name]) name = 'arc';
    document.body.dataset.theme = name;
    Store.set('theme', name);
    const meta = document.querySelector('meta[name=theme-color]');
    if (meta) meta.content = name === 'armure' ? '#2a0709' : '#02070d';
  },
  applyByText(text) {
    const t = norm(text);
    const name = /rouge|or\b|armure|mark|gold/.test(t) ? 'armure' : 'arc';
    this.apply(name);
    return name === 'armure' ? 'Thème rouge et or appliqué, Monsieur. Très… armure.' : 'Retour au bleu arc reactor, Monsieur. Un classique.';
  },
  current() { return document.body.dataset.theme || 'arc'; }
};

// ---------- Batterie & réseau ----------
const Status = {
  battery: null,
  warned: false,
  async init() {
    const net = () => {
      const c = navigator.connection;
      const extra = c && c.effectiveType ? ' ' + c.effectiveType.toUpperCase() : '';
      HUD.indicator('net', navigator.onLine ? true : 'err', navigator.onLine ? 'EN LIGNE' + extra : 'HORS LIGNE');
    };
    net();
    window.addEventListener('online', () => { net(); if (Jarvis.mode !== 'offline') Jarvis.announce('Connexion rétablie, Monsieur.'); });
    window.addEventListener('offline', () => { net(); if (Jarvis.mode !== 'offline') Jarvis.announce('Nous avons perdu la connexion Internet, Monsieur. Mes capacités sont réduites.'); });
    if (navigator.connection) navigator.connection.addEventListener('change', net);

    if (navigator.getBattery) {
      try {
        const b = await navigator.getBattery();
        this.battery = b;
        const upd = () => {
          const pct = Math.round(b.level * 100);
          HUD.indicator('batt', pct <= 15 && !b.charging ? 'err' : pct <= 30 && !b.charging ? 'warn' : true, (b.charging ? '⚡ ' : '') + pct + ' %');
          $('#ind-batt').classList.remove('hidden');
          if (b.charging) this.warned = false;
          else if (pct <= 15 && !this.warned && Jarvis.mode !== 'offline') { this.warned = true; Jarvis.announce(`Monsieur, la batterie n’est plus qu’à ${pct} pour cent. Je suggère un chargeur avant que je ne m’évanouisse.`); }
        };
        ['levelchange', 'chargingchange'].forEach((ev) => b.addEventListener(ev, upd));
        upd();
      } catch (e) { /* non disponible */ }
    }
  },
  spoken() {
    let s = navigator.onLine ? 'Nous sommes en ligne' : 'Nous sommes hors ligne';
    const c = navigator.connection;
    if (navigator.onLine && c && c.downlink) s += `, débit estimé ${Math.round(c.downlink)} mégabits par seconde`;
    s += '.';
    if (this.battery) {
      const b = this.battery;
      s += ` Batterie à ${Math.round(b.level * 100)} pour cent` + (b.charging ? ', en charge.' : '.');
    } else s += ' Je n’ai pas accès à la batterie sur cet appareil.';
    return s;
  },
  contextText() {
    return (navigator.onLine ? 'en ligne' : 'hors ligne') + (this.battery ? `, batterie ${Math.round(this.battery.level * 100)} %${this.battery.charging ? ' en charge' : ''}` : '');
  }
};

// ---------- Aide ----------
const Help = {
  SECTIONS: [
    ['Réveil & affichage', ['Double clap ou « Jarvis » : démarrage', '« Jarvis, active » : mode réalité augmentée (webcam)', '« Jarvis, désactive » : retour en veille', '« Thème rouge » / « thème bleu »']],
    ['Vision & présence', ['« Qu’est-ce que je tiens ? » / « Qu’est-ce que tu vois ? »', '« Regarde mon écran » / « Aide-moi avec cet exercice » / « Explique cette erreur »', 'Retour après 5 min d’absence : « Bon retour, Monsieur »']],
    ['Tâches', ['« Lance une tâche : réviser, 20 minutes »', '« Ajoute acheter du pain à ma liste »', '« C’est fait acheter du pain »', '« Lis ma liste »']],
    ['Temps', ['« Minuteur de 10 minutes pour les pâtes »', '« Rappelle-moi d’appeler maman à 18 h »', '« Quelle heure est-il ? »']],
    ['Notes & mémoire', ['« Note que… »', '« Supprime la note 2 »', '« Retiens que j’aime le jazz »']],
    ['Musique', ['« Mets une radio jazz / lofi / rock / info »', '« Monte le son » / « baisse le son » / « volume à 30 »', '« Radio suivante » / « stop la musique »']],
    ['Actualité & web', ['« Quelles sont les actualités du jour ? » / « Quoi de neuf ? »', '« Qui a gagné le match ? » / « Renseigne-toi sur… »', 'Jarvis cherche aussi tout seul quand il ne sait pas']],
    ['Conversation', ['Parlez-lui pendant qu’il parle : il se tait et vous écoute (« attends », « stop »)', '« Retiens que… » : il s’en souviendra', 'Il résume tout seul vos anciennes conversations']],
    ['Savoir', ['« C’est qui Marie Curie ? » / « C’est quoi un trou noir ? »', '« Météo » / « Quel temps à Lyon ? »', '« Ouvre YouTube » / « Cherche… »']],
    ['Protocoles', ['« Protocole fête » : radio + HUD multicolore', '« Protocole concentration » : pomodoro 25 min', '« Protocole nuit » : HUD sombre, voix douce', '« Fin du protocole »']],
    ['Au quotidien', ['« Fais-moi un briefing » (météo, rappels, tâches, actus, batterie)', '« Crée un protocole matin qui donne la météo et lance la radio jazz »', '« Protocole matin » / « Liste mes protocoles » / « Supprime le protocole matin »', '« Écris un mail à Paul pour lui dire que… » (brouillon lu, puis ouvert dans Gmail)', '« Traduis bonjour en espagnol »', '« Combien font 12 fois 7 ? » / « 15 % de 80 »', '« Convertis 10 km en miles » / « 50 euros en dollars »', '« Mode dictée » … « fin de la dictée »', 'Notifications même en arrière-plan · rappel 5 min avant · pause après 1 h']],
    ['Hologrammes 3D et gestes', ['« Affiche le globe » / « Affiche le réacteur »', '« Quelle heure est-il à Tokyo ? » (le globe tourne vers la ville)', '« Montre-moi Sydney sur le globe »', 'Pincer dans l’hologramme = tourner · deux mains = zoom', 'Pincer un panneau = le déplacer · le lancer vers le bord = le fermer', 'Main ouverte 1 s = menu · poing = silence · balayage = panneau suivant', '« Calibre mes gestes »']],
    ['Onglets (extension Chrome)', ['« Liste mes onglets » / « Va sur l’onglet YouTube »', '« Ferme cet onglet » / « Ferme l’onglet météo » / « Ferme les doublons »', '« Range mes onglets » / « Cherche dans mes onglets… »', '« Mets la vidéo en pause » / « Relance la vidéo »', '« Fais une capture » / « Ouvre YouTube dans une nouvelle fenêtre »']],
    ['Sauvegarde', ['⚙ → « Exporter mes réglages » : fichier de sauvegarde (sans les clés API)', '⚙ → « Importer » : tout restaurer', '« Aide sur les gestes » / « Aide sur les protocoles »…']],
    ['Problème ?', ['« Jarvis, il y a un bug » : copie un rapport complet à coller dans votre message', '⚙ → « Tester mes clés » : vérifie Groq et Gemini modèle par modèle', '⚙ → « Afficher ce que Jarvis entend » : sous-titres en direct']],
    ['Système', ['« État du système » : batterie et réseau', '« Merci, ce sera tout » : veille']],
    ['Gestes de la main', ['Le réticule se place entre le pouce et l’index : visez, puis pincez (il ne bouge pas pendant le pincement)', 'Pointer 1 s ou pincer : activer un bouton (les boutons du dock « aimantent » le réticule)', 'Vitesse du curseur réglable dans ⚙ (1 = très précis, 5 = très rapide)', 'Pincer un panneau : l’attraper, relâcher : le poser', 'Deux mains pincées qu’on écarte : agrandir', 'Lancer un panneau vers le bord : le fermer', 'Main ouverte 1 s : menu radial', 'Poing fermé : Jarvis se tait', 'Balayage gauche / droite : panneau suivant / précédent']]
  ],
  render() {
    $('#help-body').innerHTML = this.SECTIONS.map(([t, items]) =>
      `<h4>${t.toUpperCase()}</h4><ul>${items.map((i) => `<li>${i.replace(/(« [^»]+ »)/g, '<b>$1</b>').replace(/ : (.+)$/, ' <i>: $1</i>')}</li>`).join('')}</ul>`).join('');
  },
  show() { Panels.open('panel-help'); },
  // « Aide sur les gestes » : lit les commandes d'une rubrique
  topic(w) {
    const k = norm(w);
    const map = [[/geste|main/, 'Gestes de la main'], [/holo|globe/, 'Hologrammes 3D et gestes'], [/onglet|extension/, 'Onglets (extension Chrome)'], [/protocole/, 'Protocoles'], [/mail|calcul|conversion|dict|briefing/, 'Au quotidien'], [/vision|ecran/, 'Vision & présence'], [/musique|radio/, 'Musique'], [/minuteur|rappel/, 'Temps'], [/note/, 'Notes & mémoire'], [/tache/, 'Tâches']];
    const name = (map.find(([re]) => re.test(k)) || [, 'Au quotidien'])[1];
    const items = (this.SECTIONS.find((s) => s[0] === name) || [, []])[1];
    return `${name}, Monsieur : ` + items.slice(0, 5).map((i) => i.replace(/[«»]/g, '').replace(/\s+/g, ' ')).join(' ; ') + '. Le reste est affiché.';
  },
  spoken: 'Je peux voir ce que vous tenez et lire votre écran, gérer vos onglets avec l’extension, afficher le globe en hologramme, faire un briefing, rédiger vos mails, calculer, convertir, traduire, prendre une dictée, gérer minuteurs, rappels, notes et tâches, mettre la radio, chercher l’actualité, et créer vos propres protocoles. Dites par exemple « aide sur les gestes ». Le détail est affiché, Monsieur.'
};
