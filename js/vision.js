// Vision : « qu'est-ce que je tiens ? » → photo webcam envoyée au modèle vision gratuit de Groq.
const Vision = {
  // Modèles vision : Providers.groq.VISION (Qwen) puis Providers.gemini.VISION (Gemini Flash), voir brain.js
  async describe(question) {
    if (!Providers.available().length) throw new Error('NO_KEY');
    const fresh = !Cam.stream;
    await Cam.acquire('vision');
    if (fresh) await new Promise((r) => setTimeout(r, 900)); // laisse la caméra régler l'exposition
    let img;
    try { img = Cam.snapshot(); } finally { Cam.release('vision'); }

    // Effet « capture » + vignette dans le dialogue
    HUD.flash(); Sound.blip(1400);
    const thumb = document.createElement('img'); thumb.src = img; thumb.className = 'snap';
    HUD.log('sys', 'Analyse visuelle…', thumb);

    const prompt = `Vous êtes J.A.R.V.I.S., le majordome numérique de Monsieur. Ceci est l'image de sa webcam ; Monsieur est face à la caméra (sa main droite apparaît à gauche de l'image). Sa question : « ${question} »
Répondez en français, en une à trois phrases courtes destinées à être lues à voix haute, en l'appelant « Monsieur » et en le vouvoyant, avec une touche d'humour britannique pince-sans-rire. Décrivez précisément l'objet tenu ou ce qui est visible. Pas de markdown, pas de liste.`;
    const messages = [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: img } }] }];
    // Groq (Qwen vision) d'abord, Google Gemini en secours (quota, modèle indisponible, réseau)
    const res = await Brain.withFallback((prov) => Brain.open(prov, Providers[prov].VISION, messages, 1200, false));
    const data = await res.json();
    let out = (data.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/[*#_`]/g, '').trim();
    return out || 'Je vois, Monsieur… mais je préfère ne pas me prononcer.';
  }
};
