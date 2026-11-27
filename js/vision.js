// Vision : « qu'est-ce que je tiens ? » → photo webcam envoyée au modèle vision gratuit de Groq.
const Vision = {
  // Modèle vision actuel de Groq (novembre 2026). Si Groq le retire, on cherche automatiquement un autre modèle vision.
  MODELS: ['qwen/qwen3.8-27b'],
  discovered: false,

  async discover(key) {
    if (this.discovered) return [];
    this.discovered = true;
    try {
      const r = await fetch('https://api.groq.com/openai/v1/models', { headers: { authorization: 'Bearer ' + key } });
      const ids = ((await r.json()).data || []).map((m) => m.id);
      return ids.filter((id) => /vision|qwen3\.\d+|llama-4|maverick|scout|-vl|muse/i.test(id) && !this.MODELS.includes(id));
    } catch (e) { return []; }
  },

  async describe(question) {
    const key = Store.get('groqkey', '');
    if (!key) throw new Error('NO_KEY');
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
    const body = (model) => JSON.stringify({
      model, temperature: 0.5, max_tokens: 1200,
      messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: img } }] }]
    });

    let models = this.MODELS.slice(), res, txt = '';
    for (let i = 0; i < models.length; i++) {
      res = await fetch(Brain.URL, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key }, body: body(models[i]) });
      if (res.ok) break;
      txt = await res.text();
      if (res.status === 404 || /model_not_found|decommissioned|does not exist|not support/i.test(txt)) {
        if (i === models.length - 1) models = models.concat(await this.discover(key));
        continue;
      }
      break;
    }
    if (!res.ok) throw new Error(groqError(res.status, txt));
    const data = await res.json();
    let out = (data.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/[*#_`]/g, '').trim();
    return out || 'Je vois, Monsieur… mais je préfère ne pas me prononcer.';
  }
};
