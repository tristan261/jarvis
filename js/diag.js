// Diagnostic intégré : journal des événements, messages d'erreur clairs (oral + écran), rapport de bug.
// Chargé en premier : il enregistre tout ce qui se passe, y compris les erreurs de la console et du réseau.
const VERSION = '2026.11.28-lot5';

// Masque toute clé ou jeton dans un texte (le rapport ne doit JAMAIS contenir de clé API)
function scrub(text) {
  return String(text == null ? '' : text)
    .replace(/gsk_[A-Za-z0-9]{8,}/g, '[clé Groq masquée]')
    .replace(/AIza[0-9A-Za-z_\-]{20,}/g, '[clé Gemini masquée]')
    .replace(/sk-[A-Za-z0-9_\-]{12,}/g, '[clé masquée]')
    .replace(/(Bearer|x-goog-api-key|key=)\s*[^\s&"',]+/gi, '$1 [masqué]');
}

const Diag = {
  START: Date.now(),
  heard: [],     // phrases entendues / envoyées
  replies: [],   // réponses de Jarvis
  commands: [],  // ce que Monsieur a demandé
  errors: [],    // toutes les erreurs (console, réseau, IA, caméra, micro…)
  t() { return new Date().toLocaleTimeString('fr-FR'); },
  push(list, item, max) { list.push(item); while (list.length > max) list.shift(); },
  hear(text, state) { this.push(this.heard, `${this.t()} [${state}] ${text}`, 20); },
  reply(text) { this.push(this.replies, `${this.t()} ${text}`, 20); },
  command(text) { this.push(this.commands, `${this.t()} ${text}`, 20); },
  NOISE: /^(INFO:|W\d{4}|I\d{4}|E\d{4} .*gl_context)|gl_context|XNNPACK|inference_feedback|OpenGL error checking|Graph successfully started|GL Driver Message/,
  error(where, msg) {
    if ((where === 'console' || where === 'avertissement') && this.NOISE.test(String(msg))) return;   // journaux internes de MediaPipe
    const line = `${this.t()} [${where}] ${scrub(msg)}`;
    if (this.errors.length && this.errors[this.errors.length - 1].endsWith(scrub(msg)) && this.errors[this.errors.length - 1].includes('[' + where + ']')) return;
    this.push(this.errors, line, 60);
  },

  // Capture des erreurs de la page, de la console et du réseau
  install() {
    window.addEventListener('error', (e) => this.error('page', `${e.message} (${(e.filename || '').split('/').pop()}:${e.lineno})`));
    window.addEventListener('unhandledrejection', (e) => this.error('promesse', e.reason && (e.reason.stack || e.reason.message) || String(e.reason)));
    const ce = console.error.bind(console), cw = console.warn.bind(console);
    console.error = (...a) => { this.error('console', a.map((x) => (x && x.message) || String(x)).join(' ')); ce(...a); };
    console.warn = (...a) => { this.error('avertissement', a.map((x) => (x && x.message) || String(x)).join(' ')); cw(...a); };
    const f = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = String(input && input.url || input);
      const short = url.replace(/^https?:\/\//, '').split('?')[0].slice(0, 90);
      try {
        const res = await f(input, init);
        if (!res.ok) {
          let body = '';
          try { body = (await res.clone().text()).slice(0, 220).replace(/\s+/g, ' '); } catch (e) {}
          this.error('réseau', `${res.status} ${short} ${body}`);
        }
        return res;
      } catch (err) {
        if (err.name !== 'AbortError') this.error('réseau', `échec ${short} : ${err.message}`);
        throw err;
      }
    };
  },

  async permissions() {
    const out = [];
    for (const name of ['microphone', 'camera', 'notifications', 'clipboard-write']) {
      try { out.push(`${name} : ${(await navigator.permissions.query({ name })).state}`); } catch (e) { out.push(`${name} : ?`); }
    }
    return out.join(' · ');
  },

  async report() {
    const n = navigator, c = n.connection || {};
    const H = typeof HandControl !== 'undefined' ? HandControl : {};
    const V = typeof Voice !== 'undefined' ? Voice : {};
    const lines = [];
    const sec = (title) => lines.push('', '— ' + title + ' —');
    lines.push('=== RAPPORT DE BUG J.A.R.V.I.S. ===', `Version ${VERSION} · ${new Date().toLocaleString('fr-FR')} · ouvert depuis ${Math.round((Date.now() - this.START) / 60000)} min`, `Adresse : ${location.origin + location.pathname}`);
    sec('Appareil');
    lines.push(`Navigateur : ${n.userAgent}`);
    lines.push(`Plateforme : ${(n.userAgentData && n.userAgentData.platform) || n.platform} · langue ${n.language} · écran ${screen.width}×${screen.height} (fenêtre ${innerWidth}×${innerHeight}, ×${devicePixelRatio}) · ${n.hardwareConcurrency || '?'} cœurs · ${n.deviceMemory || '?'} Go`);
    lines.push(`Réseau : ${n.onLine ? 'en ligne' : 'HORS LIGNE'} ${c.effectiveType || ''} ${c.downlink ? c.downlink + ' Mb/s' : ''} · GPU réel : ${typeof MP !== 'undefined' ? MP.hasRealGPU() : '?'}`);
    lines.push(`Permissions : ${await this.permissions()}`);
    if (typeof Status !== 'undefined' && Status.battery) lines.push(`Batterie : ${Math.round(Status.battery.level * 100)} %${Status.battery.charging ? ' (en charge)' : ''}`);
    sec('État de Jarvis');
    try {
      lines.push(`Vue : ${View.current} · mode ${Jarvis.mode} · occupé ${Jarvis.busy} · parle ${!!V.speaking} · thème ${Themes.current()} · protocole ${Protocols.contextText()}`);
      lines.push(`Clés : Groq ${Store.get('groqkey', '') ? 'présente' : 'absente'} · Gemini ${Store.get('geminikey', '') ? 'présente' : 'absente'} (valeurs jamais incluses)`);
      lines.push(`IA : dernier ${Brain.lastProvider || '—'} ${Brain.lastModel || ''} · au repos : ${Object.keys(Providers.cooldown).filter((p) => Providers.resting(p)).join(', ') || 'aucun'} · modèles retirés : ${Brain.dead().join(', ') || 'aucun'} · ignorés cette session : ${[...Brain.skip].join(', ') || 'aucun'}`);
      if (this.keyTest) lines.push('Dernier test des clés : ' + this.keyTest.join(' | '));
      lines.push(`Voix : ${V.voice ? V.voice.name + ' (' + V.voice.lang + (V.voice.localService ? ', locale' : ', en ligne') + ')' : 'aucune'} · ${(V.voices || []).length} voix FR · vitesse ${V.rate} · douce ${!!V.soft}`);
      lines.push(`Écoute : micro ${Ears.enabled ? 'actif' : 'inactif'} · silence ${Ears.silenceMs()} ms · interruption ${Ears.bargeEnabled() ? 'oui' : 'non'} · sous-titres ${Store.get('showHearing', false) ? 'oui' : 'non'}`);
      lines.push(`Main : ${H.enabled ? 'active' : 'inactive'} · mode Performance ${H.perf ? 'OUI' : 'non'} (réglage ${H.setting ? H.setting() : '?'}, mesure ${H.benchRate ? H.benchRate.toFixed(1) + '/s' : '—'}) · ${H.rate ? H.rate.toFixed(0) : 0} analyses/s · ${H.lastMs ? H.lastMs.toFixed(0) : '—'} ms · ${H.delegate || '?'} · modèle ${H.model || '?'} · vitesse curseur ${Store.get('handSens', 2)}`);
      lines.push(`Visage : ${Presence.enabled ? 'actif' : 'inactif'} · Caméra : ${Cam.stream ? 'ouverte (' + [...Cam.users].join(', ') + ')' : 'fermée'} · Extension Chrome : ${typeof Ext !== 'undefined' && Ext.ready ? 'installée v' + Ext.version : 'absente'}`);
    } catch (e) { lines.push('(état partiel : ' + e.message + ')'); }
    sec('Quotas par modèle');
    try { lines.push(...Budget.reportLines()); } catch (e) { lines.push('(indisponible)'); }
    sec('Chrono (dernières réponses)');
    try {
      (Debug.history || []).forEach((h) => lines.push(`${(h.recog - h.end).toFixed(0)} ms → réponse ${h.reply != null ? (h.reply - h.recog).toFixed(0) + ' ms (' + h.src + ')' : '—'} → voix ${h.voice != null ? (h.voice - (h.reply || h.recog)).toFixed(0) + ' ms' : '—'} « ${h.text} »`));
    } catch (e) {}
    sec('20 dernières phrases entendues / envoyées');
    lines.push(...(this.heard.length ? this.heard : ['(aucune)']));
    sec('Demandes');
    lines.push(...(this.commands.length ? this.commands : ['(aucune)']));
    sec('Réponses de Jarvis');
    lines.push(...(this.replies.length ? this.replies : ['(aucune)']));
    sec('Erreurs (console, réseau, IA, caméra, micro…)');
    lines.push(...(this.errors.length ? this.errors : ['(aucune)']));
    return scrub(lines.join('\n'));
  },

  // Copie le rapport ; si le presse-papiers est refusé, l'affiche pour une copie manuelle
  async copy() {
    const text = await this.report();
    this.lastReport = text;
    try { await navigator.clipboard.writeText(text); this.showReport(text, true); return true; }
    catch (e) { this.showReport(text, false); return false; }
  },

  showReport(text, copied) {
    const box = $('#bug-report');
    box.querySelector('textarea').value = text;
    box.querySelector('.br-state').textContent = copied ? '✅ Rapport copié dans le presse-papiers : collez-le (Ctrl+V) dans votre message.' : 'Copiez ce rapport (bouton ci-dessous) puis collez-le dans votre message.';
    box.classList.remove('hidden');
  },

  download() {
    const blob = new Blob([this.lastReport || ''], { type: 'text/plain' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'rapport-jarvis.txt'; a.click();
  }
};
Diag.install();

// ---------- Erreurs expliquées clairement (oral + écran) ----------
// Erreur enrichie : code, fournisseur, modèle, statut HTTP, message exact
class JarvisError extends Error {
  constructor(code, info = {}) { super(code); this.code = code; Object.assign(this, info); }
}

const Problems = {
  WHERE: {
    conversation: 'Conversation', vision: 'Vision', ecran: 'Analyse d’écran', meteo: 'Météo', radio: 'Radio', wikipedia: 'Wikipédia',
    recherche_web: 'Recherche web', camera: 'Caméra', micro: 'Micro', main: 'Contrôle à la main', presence: 'Détection de présence',
    extension: 'Extension Chrome', mail: 'Mail', protocole: 'Protocole', notification: 'Notifications', hologramme: 'Hologramme 3D', holo: 'Hologramme 3D', holo_ville: 'Hologramme 3D', calibrer: 'Calibration', conversion: 'Conversion', traduction: 'Traduction', briefing: 'Briefing', protocole_creer: 'Protocole'
  },

  // Renvoie { speech, screen } : une phrase courte à dire et une explication à afficher
  describe(e, where) {
    const m = (e && (e.code || e.message)) || String(e);
    const prov = e && e.provider ? (Providers[e.provider] ? Providers[e.provider].name : e.provider) : '';
    const detail = e && e.detail ? ` (${prov}${e.model ? ' · ' + e.model : ''} : ${e.status ? e.status + ' – ' : ''}${scrub(e.detail).slice(0, 180)})` : '';
    const name = e && e.name;
    if (m === 'NO_KEY') return { speech: 'Il me faut une clé gratuite Groq ou Gemini pour cela, Monsieur. Ajoutez-la dans les réglages.', screen: 'Aucune clé d’IA enregistrée. Ouvrez ⚙ et collez une clé gratuite Groq (console.groq.com) ou Gemini (aistudio.google.com).' };
    if (m === 'RATE_LIMIT') {
      const s = Math.max(5, Math.ceil(((e && e.wait) || 30000) / 5000) * 5);
      const speech = s <= 120 ? `Accordez-moi ${s} secondes, Monsieur.` : `Mes quotas gratuits sont épuisés pour environ ${Math.ceil(s / 60)} minutes, Monsieur.`;
      return { speech, screen: `Tous les modèles gratuits sont saturés${e && e.kind ? ' (limite : ' + e.kind + ')' : ''}. Prochaine disponibilité estimée : ${s} s.` + (e && e.tried ? ' Détail : ' + scrub(e.tried) : '') + (Store.get('geminikey', '') ? '' : ' Ajoutez une clé Gemini gratuite dans ⚙ pour un secours automatique.') };
    }
    if (m === 'FALLBACK_FAILED') return { speech: 'Groq est saturé et le secours Gemini a échoué, Monsieur. La raison est affichée.', screen: `Groq : quota atteint. Gemini : ${e.inner || 'erreur'}${e.status ? ' ' + e.status : ''} — ${scrub(e.detail || '')}${e.model ? ' (modèle ' + e.model + ')' : ''}. Utilisez ⚙ → « Tester mes clés » pour vérifier.` + (e.tried ? ' Détail : ' + scrub(e.tried) : '') };
    if (m === 'BAD_KEY') return { speech: `Votre clé ${prov || 'API'} semble invalide, Monsieur.`, screen: `Clé ${prov || 'API'} refusée${detail}. Vérifiez-la dans ⚙ (copiez-la à nouveau depuis le site du fournisseur).` };
    if (m === 'MODEL_TERMS') return { speech: 'Ce modèle demande d’accepter ses conditions d’utilisation, Monsieur. Les détails sont affichés.', screen: `Le modèle ${e.model || ''} exige d’accepter ses conditions sur console.groq.com (Playground → choisir le modèle → accepter)${detail}.` };
    if (m === 'NO_MODEL') return { speech: where === 'vision' ? 'Aucun modèle de vision gratuit ne répond pour le moment, Monsieur. Les détails sont affichés.' : 'Aucun de mes modèles n’est disponible pour le moment, Monsieur.', screen: (where === 'vision' ? 'Aucun modèle de vision n’a accepté l’image' : 'Aucun modèle disponible') + (e.tried ? ' — essais : ' + scrub(e.tried) : detail) + (where === 'vision' && !Store.get('geminikey', '') ? '. Ajoutez une clé Gemini gratuite dans ⚙ : Gemini voit les images gratuitement.' : '.') };
    if (m === 'TOO_LARGE') return { speech: 'L’image est trop lourde pour mon service, Monsieur.', screen: 'Image refusée car trop lourde' + detail + '.' };
    if (name === 'NotAllowedError' || /Permission|NotAllowed/i.test(m)) return { speech: where === 'micro' ? 'Je n’ai pas accès au micro, Monsieur.' : where === 'ecran' ? 'Le partage d’écran a été refusé, Monsieur.' : 'Je n’ai pas accès à la caméra, Monsieur.', screen: (where === 'ecran' ? 'Partage d’écran refusé ou annulé.' : 'Accès refusé par Chrome. Cliquez sur l’icône à gauche de la barre d’adresse et autorisez ' + (where === 'micro' ? 'le micro.' : 'la caméra.')) };
    if (name === 'NotFoundError' || /Requested device not found|NotFound/i.test(m)) return { speech: 'Je ne trouve aucun périphérique, Monsieur.', screen: 'Aucune ' + (where === 'micro' ? 'micro' : 'caméra') + ' détectée. Vérifiez qu’elle est branchée et qu’aucune autre application ne l’utilise.' };
    if (name === 'NotReadableError') return { speech: 'La caméra est déjà utilisée ailleurs, Monsieur.', screen: 'La caméra est occupée par une autre application ou un autre onglet (Meet, Zoom…). Fermez-le puis réessayez.' };
    if (name === 'TypeError' || m === 'NETWORK') return { speech: 'Je n’arrive pas à joindre le service, Monsieur. Vérifiez la connexion.', screen: 'Connexion impossible' + (where ? ' (' + (this.WHERE[where] || where) + ')' : '') + ' : réseau coupé, site bloqué ou service en panne.' };
    if (m === 'NO_EXTENSION') return { speech: 'Il me faut l’extension Chrome de Jarvis pour cela, Monsieur. Je vous affiche comment l’installer.', screen: 'Extension Chrome Jarvis non installée. Cliquez sur « Installer l’extension » (⚙) et suivez le guide : 2 minutes, sans aucune commande.' };
    if (m === 'HOLO') return { speech: 'Je n’ai pas pu afficher l’hologramme, Monsieur. La raison est affichée.', screen: 'Hologramme 3D : ' + (e.detail || 'erreur') + '. Il faut une connexion Internet au premier affichage (moteur 3D chargé depuis jsDelivr) et WebGL activé dans Chrome.' };
    if (m === 'NO_SHARE') return { speech: 'Je n’ai pas pu voir votre écran, Monsieur. ' + (/annul/.test(e.detail || '') ? 'Le partage a été annulé.' : 'Il faut cliquer sur « Partager mon écran ».'), screen: 'Analyse d’écran : ' + (e.detail || 'partage non effectué') + '. Astuce : avec l’extension Chrome Jarvis (⚙), « regarde mon écran » fonctionne sans aucun clic.' };
    if (m === 'EXT_ERROR') return { speech: 'L’extension Chrome n’a pas pu le faire, Monsieur. La raison est affichée.', screen: 'Extension Chrome : ' + scrub(e.detail || 'erreur') + '.' };
    if (m === 'SERVER') return { speech: 'Le service rencontre une panne passagère, Monsieur.', screen: 'Service en panne passagère' + detail + '. Réessayez dans un instant.' };
    return { speech: 'Petit contretemps, Monsieur. Les détails sont affichés.', screen: scrub(e && e.detail ? m + detail : m) };
  },

  // Signale un échec : journal + message à l'écran ; renvoie la phrase à dire
  explain(where, e) {
    const d = this.describe(e, where);
    Diag.error(where, (e && (e.code || e.message)) + (e && e.detail ? ' — ' + e.detail : '') + (e && e.tried ? ' — ' + e.tried : ''));
    this.show(this.WHERE[where] || where, d.screen);
    return d.speech;
  },

  show(title, text) {
    const box = $('#problem');
    if (!box) return;
    box.querySelector('.pb-title').textContent = '⚠ ' + title;
    box.querySelector('.pb-text').textContent = text;
    box.classList.remove('hidden');
    clearTimeout(this._t); this._t = setTimeout(() => box.classList.add('hidden'), 12000);
  }
};
