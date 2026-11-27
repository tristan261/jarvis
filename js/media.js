// Musique (radios en direct via radio-browser.info) et résumés Wikipédia.

const Radio = {
  SERVERS: ['de1', 'de2', 'fi1', 'nl1', 'at1'].map((s) => `https://${s}.api.radio-browser.info`),
  // Styles en français → tags radio-browser
  TAGS: [
    [/jazz/, 'jazz'], [/lo.?fi/, 'lofi'], [/chill|detente|calme|relax/, 'chillout'], [/classique|classical/, 'classical'],
    [/electro|electronique/, 'electronic'], [/techno/, 'techno'], [/house/, 'house'], [/dance|fete|party/, 'dance'],
    [/rap|hip.?hop/, 'hip-hop'], [/rnb|r&b|r n b/, 'rnb'], [/rock/, 'rock'], [/metal/, 'metal'], [/pop/, 'pop'], [/reggae/, 'reggae'],
    [/blues/, 'blues'], [/soul/, 'soul'], [/funk/, 'funk'], [/country/, 'country'], [/latin|salsa/, 'latin'],
    [/annees 80|80s|eighties/, '80s'], [/annees 90|90s/, '90s'], [/noel|christmas/, 'christmas'], [/ambient|ambiance/, 'ambient'],
    [/info|actualite|news/, 'news'], [/sport/, 'sport'], [/francais|chanson/, 'chanson'], [/k.?pop/, 'k-pop'], [/piano/, 'piano']
  ],
  audio: new Audio(),
  stations: [], idx: 0, style: '',
  volume: Store.get('radioVol', 0.6),
  duck: 1,
  playing: false,

  init() {
    this.audio.preload = 'none';
    this.audio.addEventListener('playing', () => { this.playing = true; this.render(); });
    this.audio.addEventListener('pause', () => { this.playing = false; this.render(); });
    this.audio.addEventListener('error', () => { if (this.playing) this.next(); });
    this.applyVolume();
    $('#pl-toggle').onclick = () => this.toggle();
    $('#pl-next').onclick = () => this.next();
    $('#pl-prev').onclick = () => this.prev();
    $('#pl-stop').onclick = () => this.stop();
    $('#pl-up').onclick = () => this.setVolume(this.volume + 0.1);
    $('#pl-down').onclick = () => this.setVolume(this.volume - 0.1);
    $$('[data-radio]').forEach((b) => (b.onclick = () => this.play(b.dataset.radio).catch((e) => HUD.toast(e.message))));
    this.render();
  },

  tagFor(style) {
    const s = norm(style);
    for (const [re, tag] of this.TAGS) if (re.test(s)) return tag;
    return s.replace(/\b(radio|musique|de|du|la|le|des|une|un|station)\b/g, '').trim() || 'pop';
  },

  async search(style) {
    const tag = this.tagFor(style);
    const q = `tag=${encodeURIComponent(tag)}&hidebroken=true&order=clickcount&reverse=true&limit=60` + (tag === 'news' || tag === 'chanson' ? '&countrycode=FR' : '');
    for (const srv of this.SERVERS) {
      try {
        const r = await fetch(`${srv}/json/stations/search?${q}`, { signal: AbortSignal.timeout(6000) });
        if (!r.ok) continue;
        const seen = new Set();
        // Le site est en HTTPS : seuls les flux HTTPS sont lisibles
        const list = (await r.json()).filter((s) => /^https:/.test(s.url_resolved || '') && !seen.has(s.name.trim()) && seen.add(s.name.trim()));
        return { tag, list };
      } catch (e) { /* serveur suivant */ }
    }
    throw new Error('Le service de radios ne répond pas');
  },

  async play(style) {
    const { tag, list } = await this.search(style || 'pop');
    if (!list.length) throw new Error(`aucune radio « ${style} » trouvée`);
    this.stations = list; this.idx = 0; this.style = tag;
    Panels.open('panel-player');
    return this.startCurrent();
  },

  // Essaie les stations une par une jusqu'à ce qu'une démarre
  async startCurrent(tries = 6) {
    for (let i = 0; i < tries && this.stations.length; i++) {
      const st = this.stations[this.idx];
      this.audio.src = st.url_resolved;
      this.render(st, 'connexion…');
      try {
        await Promise.race([this.audio.play(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))]);
        this.current = st; this.render();
        return st;
      } catch (e) {
        this.idx = (this.idx + 1) % this.stations.length;
      }
    }
    this.stop();
    throw new Error('aucune station ne répond');
  },

  next() { if (!this.stations.length) return; this.idx = (this.idx + 1) % this.stations.length; return this.startCurrent(); },
  prev() { if (!this.stations.length) return; this.idx = (this.idx - 1 + this.stations.length) % this.stations.length; return this.startCurrent(); },
  toggle() { if (!this.audio.src) return this.play('pop'); this.audio.paused ? this.audio.play() : this.audio.pause(); },
  stop() { this.audio.pause(); this.audio.removeAttribute('src'); this.audio.load(); this.playing = false; this.current = null; this.render(); },

  setVolume(v) { this.volume = clamp(Math.round(v * 100) / 100, 0, 1); Store.set('radioVol', this.volume); this.applyVolume(); this.render(); },
  applyVolume() { this.audio.volume = clamp(this.volume * this.duck, 0, 1); },
  // Baisse la musique quand Jarvis écoute ou parle
  onState(s) { this.duck = s === 'speaking' ? 0.2 : (s === 'listening' || s === 'thinking') ? 0.4 : 1; this.applyVolume(); },
  isOn() { return this.playing && !this.audio.paused; },

  // Commandes vocales : stop, pause, reprendre, suivante, précédente, plus, moins, nombre
  command(t) {
    t = norm(t);
    if (/stop|arrete|coupe|eteins/.test(t)) { const was = this.isOn(); this.stop(); return was ? '' : 'Il n’y avait pas de musique, Monsieur. Le silence est déjà d’or.'; }
    if (/pause/.test(t)) { this.audio.pause(); return ''; }
    if (/reprend|play|relance/.test(t)) { this.audio.src ? this.audio.play() : this.play('pop'); return ''; }
    if (/suivant|change|autre/.test(t)) { this.next(); return ''; }
    if (/precedent/.test(t)) { this.prev(); return ''; }
    const n = t.match(/(\d+)/);
    if (n) { this.setVolume(+n[1] / 100); return `Volume à ${Math.round(this.volume * 100)} pour cent.`; }
    if (/plus|monte|augmente|fort/.test(t)) { this.setVolume(this.volume + 0.15); return ''; }
    if (/moins|baisse|diminue|doucement/.test(t)) { this.setVolume(this.volume - 0.15); return ''; }
    return '';
  },

  render(st = this.current, status) {
    $('#player-name').textContent = st ? st.name.trim() : 'Aucune station';
    $('#player-tags').textContent = status || (st ? (st.tags || this.style).split(',').slice(0, 4).join(' · ') + (st.country ? ' — ' + st.country : '') : 'Dites « mets une radio jazz »');
    const logo = $('#player-logo');
    if (st && st.favicon && /^https:/.test(st.favicon)) { logo.src = st.favicon; logo.hidden = false; logo.onerror = () => (logo.hidden = true); } else logo.hidden = true;
    $('#pl-toggle').textContent = this.isOn() ? '⏸' : '▶';
    $('#pl-vol').style.width = (this.volume * 100) + '%';
  },

  contextText() { return this.isOn() && this.current ? `en lecture : ${this.current.name.trim()} (volume ${Math.round(this.volume * 100)} %)` : 'aucune musique'; }
};

const Wiki = {
  API: 'https://fr.wikipedia.org/w/api.php',
  async lookup(q) {
    q = (q || '').replace(/[?!.]+$/, '').trim();
    if (!q) throw new Error('sujet manquant');
    const summary = async (title) => {
      const r = await fetch('https://fr.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(title.replace(/ /g, '_')));
      if (!r.ok) return null;
      const d = await r.json();
      return d.type !== 'disambiguation' && d.extract ? d : null;
    };
    let titles = [];
    try {
      const s = await fetch(`${this.API}?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=4&format=json&origin=*`).then((r) => r.json());
      titles = ((s.query && s.query.search) || []).map((h) => h.title);
    } catch (e) { /* recherche indisponible : on tente le titre exact */ }
    if (!titles.length) {
      const base = q.replace(/^(le |la |les |l'|un |une )/i, '');
      titles = [base.replace(/^./, (c) => c.toUpperCase()), base.replace(/(^|\s)\S/g, (c) => c.toUpperCase())];
    }
    for (const t of titles) { const d = await summary(t).catch(() => null); if (d) return d; }
    throw new Error(`je ne trouve rien sur « ${q} » dans Wikipédia`);
  },
  spoken(d) {
    const clean = d.extract.replace(/\s*\([^)]*\)/g, '').replace(/\s+/g, ' ');
    const sentences = clean.match(/[^.!?]+[.!?]+/g) || [clean];
    let out = '';
    for (const s of sentences) { if ((out + s).length > 380 && out) break; out += s; }
    return out.trim();
  },
  show(d) {
    $('#wiki-title').textContent = d.title;
    $('#wiki-text').textContent = d.extract;
    const img = $('#wiki-img');
    if (d.thumbnail && d.thumbnail.source) { img.src = (d.originalimage && d.originalimage.width < 1200 ? d.originalimage.source : d.thumbnail.source); img.hidden = false; } else img.hidden = true;
    const a = $('#wiki-link');
    if (d.content_urls) { a.href = d.content_urls.desktop.page; a.hidden = false; } else a.hidden = true;
    Panels.open('panel-wiki');
  }
};
