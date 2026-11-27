// Vision : webcam (« qu'est-ce que je tiens ? ») et écran (« regarde mon écran »).
// Modèles vision gratuits : Providers.groq.VISION (Qwen 3.8) puis Providers.gemini.VISION (Gemini Flash), voir brain.js.
const Vision = {
  // Analyse une image avec la vision gratuite (Groq puis Gemini). Réponse vide → modèle suivant.
  async analyze(img, prompt, maxTokens = 1200) {
    if (!Providers.available().length) throw new JarvisError('NO_KEY');
    const messages = [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: img } }] }];
    const empties = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await Brain.withFallback((prov) => Brain.open(prov, Providers[prov].VISION, messages, maxTokens, false));
      const data = await res.json();
      if (data.usage) Budget.correct(Brain.lastModel, data.usage);
      const out = String((data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '')
        .replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/[*#_`]/g, '').trim();
      if (out) { Diag.reply(`(vision ${Brain.lastProvider} ${Brain.lastModel})`); return out; }
      empties.push(`${Brain.lastProvider} ${Brain.lastModel}`);
      Brain.skip.add(Brain.lastModel);              // ce modèle a renvoyé une réponse vide : on essaie le suivant
    }
    throw new JarvisError('NO_MODEL', { detail: 'réponses vides', tried: 'réponse vide de ' + empties.join(', ') });
  },

  // Vignette dans le dialogue
  showThumb(img, label, mirror) {
    HUD.flash(); Sound.blip(1400);
    const thumb = document.createElement('img'); thumb.src = img; thumb.className = 'snap' + (mirror ? '' : ' capture');
    HUD.log('sys', label, thumb);
  },

  // Webcam
  async describe(question) {
    if (!Providers.available().length) throw new JarvisError('NO_KEY');
    const fresh = !Cam.stream;
    await Cam.acquire('vision');
    if (fresh) await new Promise((r) => setTimeout(r, 900)); // laisse la caméra régler l'exposition
    let img;
    try { img = Cam.snapshot(); } finally { Cam.release('vision'); }
    this.showThumb(img, 'Analyse visuelle…', true);
    const prompt = `Vous êtes J.A.R.V.I.S., le majordome numérique de Monsieur. Ceci est l'image de sa webcam ; Monsieur est face à la caméra (sa main droite apparaît à gauche de l'image). Sa question : « ${question} »
Répondez en français, en une à trois phrases courtes destinées à être lues à voix haute, en l'appelant « Monsieur » et en le vouvoyant, avec une touche d'humour britannique pince-sans-rire. Décrivez précisément l'objet tenu ou ce qui est visible. Pas de markdown, pas de liste.`;
    return this.analyze(img, prompt);
  },

  // Écran : avec l'extension, capture de la page consultée ; sinon, partage d'écran (un clic requis par Chrome)
  async screen(question) {
    if (!Providers.available().length) throw new JarvisError('NO_KEY');
    let img, title = '';
    if (typeof Ext !== 'undefined' && Ext.ready) {
      const r = await Ext.call('capture', {}, 12000);
      img = await this.shrink(r.dataUrl, 1400); title = r.tab.title || r.tab.host || '';
    } else {
      img = await ScreenShare.grab();
    }
    this.showThumb(img, 'Analyse de l’écran' + (title ? ' : ' + title.slice(0, 50) : '') + '…');
    const details = Brain.wantsDetails(question);
    const prompt = `Vous êtes J.A.R.V.I.S., le majordome numérique de Monsieur. Voici une capture de son écran${title ? ' (page « ' + title + ' »)' : ''}. Sa demande : « ${question} ».
Répondez en français, à l'oral, en ${details ? '4 à 6' : '2 à 4'} phrases courtes, en l'appelant « Monsieur » et en le vouvoyant, sans markdown ni liste.
- S'il s'agit d'un exercice ou d'une question : expliquez la démarche, puis donnez la réponse.
- S'il s'agit d'un message d'erreur : dites ce qu'il signifie et comment le corriger.
- Sinon : résumez ce qui est affiché et l'essentiel à retenir.
Lisez attentivement le texte visible ; n'inventez rien qui n'y figure pas.`;
    return this.analyze(img, prompt, 1600);
  },

  // Réduit une image (data URL) pour économiser le quota, en gardant le texte lisible
  shrink(dataUrl, maxW) {
    return new Promise((res) => {
      const im = new Image();
      im.onload = () => {
        const k = Math.min(1, maxW / im.width);
        if (k === 1) return res(dataUrl);
        const c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
        res(c.toDataURL('image/jpeg', 0.82));
      };
      im.onerror = () => res(dataUrl);
      im.src = dataUrl;
    });
  }
};

// Partage d'écran sans extension : Chrome exige un vrai clic → Jarvis affiche un bouton et attend
const ScreenShare = {
  grab() {
    return new Promise((resolve, reject) => {
      const box = $('#share-ask');
      box.classList.remove('hidden');
      const done = (fn) => { box.classList.add('hidden'); clearTimeout(timer); fn(); };
      const timer = setTimeout(() => done(() => reject(new JarvisError('NO_SHARE', { detail: 'aucun clic sur « Partager mon écran » en 40 s' }))), 40000);
      $('#share-cancel').onclick = () => done(() => reject(new JarvisError('NO_SHARE', { detail: 'partage annulé' })));
      $('#share-go').onclick = async () => {
        try {
          const stream = await navigator.mediaDevices.getDisplayMedia({ video: { width: { ideal: 1920 } }, audio: false });
          const v = document.createElement('video'); v.srcObject = stream; v.muted = true; await v.play();
          await new Promise((r) => setTimeout(r, 400));     // première image stable
          const k = Math.min(1, 1400 / v.videoWidth);
          const c = document.createElement('canvas'); c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
          c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
          stream.getTracks().forEach((t) => t.stop());      // le partage s'arrête aussitôt
          done(() => resolve(c.toDataURL('image/jpeg', 0.82)));
        } catch (e) { done(() => reject(e)); }
      };
    });
  }
};
