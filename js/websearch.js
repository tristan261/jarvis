// Recherche web gratuite pour l'actualité et les questions récentes.
// 1) Outil « browser_search » de Groq (modèles gpt-oss) s'il est accessible sur votre compte gratuit ;
// 2) sinon : articles de presse du jour (GDELT, gratuit) + Wikipédia, synthétisés par l'IA.
// Remarque : groq/compound a été arrêté le 21/09/2026 et la recherche Google de Gemini 3 n'est pas gratuite.
const WebSearch = {
  STOP: new Set('le la les un une des de du d l a au aux et ou en dans sur pour par avec que qui quoi quel quelle quels quelles est sont été c ce cette ces mon ma mes ton ta tes son sa ses je tu il elle on nous vous ils elles y se s qu me te lui leur dit dis moi jarvis monsieur actualite actualites actu actus nouvelles infos info news dernieres derniere dernier quoi neuf aujourd hui jour journee semaine passe passer quelles cherche recherche internet web google sais savoir peux pouvez donne donner parle parler resultat resultats'.split(' ')),

  isGeneralNews(q) { return !this.keywords(q).length; },
  keywords(q) { return norm(q).split(' ').filter((w) => w.length > 2 && !this.STOP.has(w)).slice(0, 6); },

  withTimeout(p, ms) { return Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error('timeout')), ms))]); },

  // 1) Groq browser_search (renvoie null si indisponible sur ce compte)
  async groqBrowser(question, signal) {
    if (!Providers.groq.key() || Providers.resting('groq')) return null;
    const off = Store.get('browserSearchOff', 0);
    if (off && Date.now() - off < 24 * 3600 * 1000) return null;   // refusé récemment : on ne réessaie qu'une fois par jour
    for (const model of Brain.candidates(['openai/gpt-oss-20b', 'openai/gpt-oss-120b'])) {
      const res = await fetch(Providers.groq.url, {
        method: 'POST', signal, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + Providers.groq.key() },
        body: JSON.stringify({ model, reasoning_effort: 'low', tool_choice: 'required', tools: [{ type: 'browser_search' }], max_tokens: 900,
          messages: [{ role: 'system', content: `Nous sommes le ${new Date().toLocaleDateString('fr-FR', { dateStyle: 'full' })}. Cherche sur le web puis réponds en français, en deux ou trois phrases courtes à lire à voix haute, sans liste ni lien.` }, { role: 'user', content: question }] })
      });
      if (res.ok) {
        const d = await res.json();
        const text = (d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content) || '';
        return text.trim() ? { text, model } : null;
      }
      const txt = await res.text();
      if (res.status === 429) { Providers.rest('groq', 30000); return null; }
      if (/decommissioned|model_not_found|does not exist/i.test(txt)) { Brain.markDead(model); continue; }
      Store.set('browserSearchOff', Date.now());   // outil non disponible gratuitement : repli
      return null;
    }
    return null;
  },

  // 2a) Articles de presse récents (GDELT : gratuit, 1 requête toutes les 5 s)
  async gdelt(question) {
    const kw = this.keywords(question);
    const q = kw.length ? kw.map((w) => (w.includes(' ') ? `"${w}"` : w)).join(' ') + ' sourcelang:french' : 'sourcelang:french sourcecountry:FR';
    const url = `https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(q)}&mode=artlist&maxrecords=12&format=json&sort=${kw.length ? 'hybridrel' : 'datedesc'}&timespan=${kw.length ? '7d' : '24h'}`;
    const r = await fetch(url);
    const raw = await r.text();
    let d; try { d = JSON.parse(raw); } catch (e) { throw new Error('gdelt indisponible'); }   // limite de débit : réponse texte
    const seen = new Set();
    return (d.articles || []).filter((a) => a.title && !seen.has(a.title) && seen.add(a.title)).slice(0, 8)
      .map((a) => ({ title: a.title.trim(), url: a.url, source: a.domain, date: a.seendate }));
  },

  // 2b) Wikipédia : résumé du sujet principal
  async wiki(question) {
    const kw = this.keywords(question);
    if (!kw.length) return null;
    const d = await Wiki.lookup(kw.join(' '));
    return { title: d.title, text: Wiki.spoken(d), url: d.content_urls && d.content_urls.desktop.page };
  },

  // Répond à voix haute (cb.onSentence) et affiche les sources. Renvoie le texte prononcé.
  async answer(question, cb = {}, signal) {
    // 1) Recherche web intégrée de Groq
    try {
      const g = await this.withTimeout(this.groqBrowser(question, signal), 15000);
      if (g) {
        const sentences = Voice.clean(g.text).match(/[^.!?]+[.!?]+/g) || [Voice.clean(g.text)];
        const said = sentences.slice(0, 3).join(' ').trim();
        cb.onSentence && cb.onSentence(said);
        HUD.log('sys', 'Source : recherche web Groq (' + g.model + ')');
        return said;
      }
    } catch (e) { if (e.name === 'AbortError') throw e; }

    // 2) Sources gratuites : presse du jour + Wikipédia, en parallèle
    const [news, wk] = await Promise.allSettled([this.withTimeout(this.gdelt(question), 9000), this.withTimeout(this.wiki(question), 8000)]);
    const articles = news.status === 'fulfilled' ? news.value : [];
    const w = wk.status === 'fulfilled' ? wk.value : null;
    if (!articles.length && !w) {
      const msg = 'Mes sources d’actualité ne répondent pas pour le moment, Monsieur. Réessayez dans quelques instants, ou consultez un site d’information.';
      cb.onSentence && cb.onSentence(msg);
      return msg;
    }
    const ctx = [];
    if (articles.length) ctx.push('Titres de presse récents :\n' + articles.map((a) => `- ${a.title} (${a.source}${a.date ? ', ' + a.date.slice(0, 8).replace(/(\d{4})(\d\d)(\d\d)/, '$3/$2/$1') : ''})`).join('\n'));
    if (w) ctx.push(`Wikipédia — ${w.title} : ${w.text}`);
    const extra = `RECHERCHE EFFECTUÉE pour la question de Monsieur. Répondez UNIQUEMENT à partir de ces informations (dates comprises). Si elles ne suffisent pas, dites-le honnêtement. Pour les actualités générales, citez les deux ou trois sujets principaux. Pas d'action §§.\n${ctx.join('\n\n')}`;
    // Sources cliquables dans le dialogue
    const span = document.createElement('span');
    span.appendChild(document.createTextNode(' '));
    [...articles.slice(0, 3).map((a) => ({ t: a.source, u: a.url })), ...(w && w.url ? [{ t: 'Wikipédia', u: w.url }] : [])].forEach((s, i) => {
      const a = document.createElement('a'); a.href = s.u; a.target = '_blank'; a.rel = 'noopener'; a.textContent = s.t;
      if (i) span.appendChild(document.createTextNode(' · '));
      span.appendChild(a);
    });
    HUD.log('sys', 'Sources :', span);
    const r = await Brain.ask(question, { onSentence: cb.onSentence, onFirst: cb.onFirst }, { extra, complex: true, noHistory: true, signal });
    return r.spoken;
  }
};
