// Hologrammes 3D (Three.js) : globe terrestre interactif (heure et météo des villes) et objets à manipuler.
// Léger : rendu seulement quand le panneau est visible, résolution et détails réduits en mode Performance.
const Holo = {
  THREE_URL: 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.min.js',
  EARTH_MAP: 'https://cdn.jsdelivr.net/gh/mrdoob/three.js@r160/examples/textures/planets/earth_specular_2048.jpg',   // océans clairs, terres sombres
  CITIES: [
    { name: 'Paris', lat: 48.85, lon: 2.35, tz: 'Europe/Paris', alias: /paris/ },
    { name: 'Londres', lat: 51.51, lon: -0.13, tz: 'Europe/London', alias: /londres|london/ },
    { name: 'New York', lat: 40.71, lon: -74.0, tz: 'America/New_York', alias: /new[- ]?york/ },
    { name: 'Los Angeles', lat: 34.05, lon: -118.24, tz: 'America/Los_Angeles', alias: /los angeles|californie/ },
    { name: 'Montréal', lat: 45.5, lon: -73.57, tz: 'America/Toronto', alias: /montreal|quebec|canada/ },
    { name: 'Rio', lat: -22.91, lon: -43.17, tz: 'America/Sao_Paulo', alias: /\brio\b|bresil/ },
    { name: 'Le Caire', lat: 30.04, lon: 31.24, tz: 'Africa/Cairo', alias: /caire|egypte/ },
    { name: 'Moscou', lat: 55.76, lon: 37.62, tz: 'Europe/Moscow', alias: /moscou|russie/ },
    { name: 'Dubaï', lat: 25.2, lon: 55.27, tz: 'Asia/Dubai', alias: /dubai/ },
    { name: 'Bombay', lat: 19.08, lon: 72.88, tz: 'Asia/Kolkata', alias: /bombay|mumbai|inde|delhi/ },
    { name: 'Pékin', lat: 39.9, lon: 116.4, tz: 'Asia/Shanghai', alias: /pekin|beijing|chine|shanghai/ },
    { name: 'Tokyo', lat: 35.68, lon: 139.69, tz: 'Asia/Tokyo', alias: /tokyo|japon/ },
    { name: 'Sydney', lat: -33.87, lon: 151.21, tz: 'Australia/Sydney', alias: /sydney|australie/ }
  ],
  KINDS: { globe: 'Globe terrestre', reacteur: 'Réacteur', noyau: 'Noyau', adn: 'Double hélice' },
  T: null, ready: false, kind: 'globe', running: false,
  rot: { x: 0.35, y: -0.6 }, vel: { x: 0, y: 0.0025 }, zoom: 1, focus: null, temps: {},

  async load() {
    if (this.T) return this.T;
    this.T = await import(this.THREE_URL);
    return this.T;
  },

  // Ouvre le panneau et affiche un hologramme
  async open(kind = 'globe') {
    this.kind = this.KINDS[kind] ? kind : 'globe';
    $('#holo-title').textContent = this.KINDS[this.kind];
    $('#holo-kind').value = this.kind;
    Panels.open('panel-holo');
    try {
      await this.init();
      this.build();
      this.start();
      if (this.kind === 'globe') this.loadTemps();
    } catch (e) {
      Diag.error('hologramme', e.message);
      throw new JarvisError('HOLO', { detail: e.message });
    }
  },

  async init() {
    if (this.ready) return;
    const T = await this.load();
    const canvas = $('#holo-canvas');
    const perf = typeof HandControl !== 'undefined' && HandControl.perf;
    this.renderer = new T.WebGLRenderer({ canvas, antialias: !perf, alpha: true, powerPreference: 'low-power' });
    this.renderer.setPixelRatio(perf ? 1 : Math.min(devicePixelRatio, 1.5));
    this.scene = new T.Scene();
    this.camera = new T.PerspectiveCamera(40, 1, 0.1, 100);
    this.camera.position.set(0, 0, 3.4);
    this.root = new T.Group(); this.scene.add(this.root);
    this.labels = $('#holo-labels');
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    // Souris : glisser = tourner, molette = zoom
    let drag = null;
    canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); e.stopPropagation(); });
    canvas.addEventListener('pointermove', (e) => { if (!drag) return; this.rotateBy(e.clientX - drag.x, e.clientY - drag.y); drag = { x: e.clientX, y: e.clientY }; });
    canvas.addEventListener('pointerup', () => { drag = null; });
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); this.zoomBy(e.deltaY < 0 ? 1.1 : 0.9); }, { passive: false });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && this.running && !this._looping) this.loop(); });
    this.ready = true;
  },

  resize() {
    const c = $('#holo-canvas'); if (!c || !this.renderer) return;
    const w = c.parentElement.clientWidth || 380, h = Math.round(w * 0.72);
    this.renderer.setSize(w, h, false); c.style.width = w + 'px'; c.style.height = h + 'px';
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  },

  color() { return new this.T.Color(getComputedStyle(document.body).getPropertyValue('--cyan').trim() || '#3fe0ff'); },
  segs(n) { return (typeof HandControl !== 'undefined' && HandControl.perf) ? Math.max(12, Math.round(n / 2)) : n; },

  // Construit l'objet demandé (on vide la scène d'abord)
  build() {
    const T = this.T, col = this.color();
    while (this.root.children.length) { const o = this.root.children.pop(); o.traverse && o.traverse((x) => { x.geometry && x.geometry.dispose(); x.material && x.material.dispose && x.material.dispose(); }); }
    this.labels.innerHTML = ''; this.markers = [];
    const line = (geo, op = 0.35) => new T.LineSegments(new T.WireframeGeometry(geo), new T.LineBasicMaterial({ color: col, transparent: true, opacity: op }));
    if (this.kind === 'globe') {
      // Continents en hologramme : la carte « océans clairs / terres sombres » sert de masque, avec un liseré lumineux au bord
      const tex = new T.TextureLoader().load(this.EARTH_MAP);
      const mat = new T.ShaderMaterial({
        transparent: true, depthWrite: false,
        uniforms: { map: { value: tex }, color: { value: col } },
        vertexShader: 'varying vec2 vUv; varying vec3 vN; varying vec3 vV; void main(){ vUv=uv; vN=normalize(normalMatrix*normal); vec4 mv=modelViewMatrix*vec4(position,1.0); vV=normalize(-mv.xyz); gl_Position=projectionMatrix*mv; }',
        fragmentShader: 'uniform sampler2D map; uniform vec3 color; varying vec2 vUv; varying vec3 vN; varying vec3 vV; void main(){ float land = 1.0 - texture2D(map, vUv).r; float rim = pow(1.0 - max(dot(vN, vV), 0.0), 2.5); float a = land * 0.75 + 0.06 + rim * 0.55; gl_FragColor = vec4(color * (0.55 + land * 0.8 + rim), a); }'
      });
      this.root.add(new T.Mesh(new T.SphereGeometry(1, this.segs(64), this.segs(48)), mat));
      // Méridiens et parallèles
      const grid = new T.Group();
      for (let i = 0; i < 12; i++) { const c = new T.EllipseCurve(0, 0, 1.005, 1.005); const g = new T.BufferGeometry().setFromPoints(c.getPoints(64)); const l = new T.Line(g, new T.LineBasicMaterial({ color: col, transparent: true, opacity: 0.18 })); l.rotation.y = i * Math.PI / 12; grid.add(l); }
      for (let k = -2; k <= 2; k++) { const r = Math.cos(k * Math.PI / 6) * 1.005; const c = new T.EllipseCurve(0, 0, r, r); const g = new T.BufferGeometry().setFromPoints(c.getPoints(64)); const l = new T.Line(g, new T.LineBasicMaterial({ color: col, transparent: true, opacity: 0.18 })); l.rotation.x = Math.PI / 2; l.position.y = Math.sin(k * Math.PI / 6); grid.add(l); }
      this.root.add(grid);
      // Villes
      this.CITIES.forEach((c) => {
        const m = new T.Mesh(new T.SphereGeometry(0.018, 8, 8), new T.MeshBasicMaterial({ color: 0xffc845 }));
        m.position.copy(this.toVec(c.lat, c.lon, 1.01)); this.root.add(m);
        const el = document.createElement('div'); el.className = 'holo-city'; this.labels.appendChild(el);
        this.markers.push({ c, m, el });
      });
      this.mine();
    } else if (this.kind === 'reacteur') {
      const g = new T.Group();
      [[1, 0.03], [0.82, 0.05], [0.6, 0.02]].forEach(([r, t], i) => { const m = new T.Mesh(new T.TorusGeometry(r, t, 8, this.segs(64)), new T.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.85 - i * 0.2 })); m.userData.spin = (i % 2 ? -1 : 1) * (0.004 + i * 0.003); g.add(m); });
      for (let i = 0; i < 10; i++) { const s = new T.Mesh(new T.BoxGeometry(0.12, 0.22, 0.06), new T.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.7 })); const a = i * Math.PI / 5; s.position.set(Math.cos(a) * 0.71, Math.sin(a) * 0.71, 0); s.rotation.z = a; g.add(s); }
      g.add(new T.Mesh(new T.SphereGeometry(0.28, 24, 24), new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 })));
      g.add(line(new T.IcosahedronGeometry(0.42, 1), 0.5));
      this.root.add(g);
    } else if (this.kind === 'noyau') {
      this.root.add(line(new T.IcosahedronGeometry(1, 1), 0.6));
      this.root.add(line(new T.IcosahedronGeometry(0.6, 0), 0.9));
      this.root.add(new T.Mesh(new T.SphereGeometry(0.25, 20, 20), new T.MeshBasicMaterial({ color: col })));
    } else if (this.kind === 'adn') {
      const g = new T.Group(), n = this.segs(48);
      for (let i = 0; i < n; i++) {
        const t = i / n * Math.PI * 4, y = (i / n - 0.5) * 2.4;
        const a = new T.Vector3(Math.cos(t) * 0.5, y, Math.sin(t) * 0.5), b = new T.Vector3(-Math.cos(t) * 0.5, y, -Math.sin(t) * 0.5);
        [a, b].forEach((p, k) => { const s = new T.Mesh(new T.SphereGeometry(0.045, 8, 8), new T.MeshBasicMaterial({ color: k ? 0xffc845 : col })); s.position.copy(p); g.add(s); });
        if (i % 3 === 0) g.add(new T.Line(new T.BufferGeometry().setFromPoints([a, b]), new T.LineBasicMaterial({ color: col, transparent: true, opacity: 0.5 })));
      }
      this.root.add(g);
    }
  },

  toVec(lat, lon, r) {
    const phi = (90 - lat) * Math.PI / 180, th = (lon + 180) * Math.PI / 180;
    return new this.T.Vector3(-r * Math.sin(phi) * Math.cos(th), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(th));
  },

  // Ville de Monsieur (si la météo l'a géolocalisée)
  mine() {
    const w = Weather.data;
    if (!w || w.lat == null || this.CITIES.some((c) => norm(c.name) === norm(w.city))) return;
    const c = { name: w.city, lat: w.lat, lon: w.lon, tz: w.tz, mine: true };
    const m = new this.T.Mesh(new this.T.SphereGeometry(0.024, 8, 8), new this.T.MeshBasicMaterial({ color: 0xffffff }));
    m.position.copy(this.toVec(c.lat, c.lon, 1.012)); this.root.add(m);
    const el = document.createElement('div'); el.className = 'holo-city mine'; this.labels.appendChild(el);
    this.markers.push({ c, m, el });
  },

  // Températures de toutes les villes en UNE requête Open-Meteo (gratuit)
  async loadTemps() {
    if (Date.now() - (this.tempsAt || 0) < 15 * 60000) return;
    this.tempsAt = Date.now();
    try {
      const lat = this.CITIES.map((c) => c.lat).join(','), lon = this.CITIES.map((c) => c.lon).join(',');
      const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code`);
      const d = await r.json();
      (Array.isArray(d) ? d : [d]).forEach((x, i) => { if (x && x.current) this.temps[this.CITIES[i].name] = Math.round(x.current.temperature_2m); });
    } catch (e) { this.tempsAt = 0; }
  },

  dateIn(tz) {
    try {
      const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
      const d = new Date(); d.setHours(+p.hour, +p.minute, 0, 0); return d;
    } catch (e) { return new Date(); }
  },
  cityTime(c) { try { return new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: c.tz }); } catch (e) { return ''; } },
  findCity(text) { const t = norm(text); return this.CITIES.find((c) => c.alias.test(t)) || null; },

  // Tourne le globe pour montrer une ville
  focusCity(c) {
    this.focus = c;
    this.rot.y = -(c.lon + 90) * Math.PI / 180;
    this.rot.x = c.lat * Math.PI / 180 * 0.9;
    this.vel = { x: 0, y: 0 };
  },

  // Manipulation (main ou souris) : dx, dy en pixels
  rotateBy(dx, dy) {
    this.rot.y += dx * 0.008; this.rot.x = clamp(this.rot.x + dy * 0.008, -1.3, 1.3);
    this.vel = { x: dy * 0.0015, y: dx * 0.0015 };
    this.focus = null; this.lastTouch = performance.now();
  },
  zoomBy(f) { this.zoom = clamp(this.zoom * f, 0.5, 2.6); this.lastTouch = performance.now(); },

  start() { this.running = true; if (!this._looping) this.loop(); },
  stop() { this.running = false; },

  loop() {
    let last = 0;
    this._looping = true;
    const step = (now) => {
      if (!this.running || !Panels.isOpen('panel-holo')) { this._looping = false; this.running = false; return; }
      if (document.hidden || View.current === 'sleep') { setTimeout(() => requestAnimationFrame(step), 500); return; }   // en pause, presque gratuit
      this.frames = (this.frames || 0) + 1;
      const perf = typeof HandControl !== 'undefined' && HandControl.perf;
      if (perf && now - last < 33) { requestAnimationFrame(step); return; }   // 30 i/s suffisent en mode Performance
      last = now;
      // Inertie puis lente rotation automatique
      const idle = !this.lastTouch || now - this.lastTouch > 1500;
      this.vel.x *= 0.94; this.vel.y = idle && !this.focus ? this.vel.y * 0.94 + 0.0025 * 0.06 : this.vel.y * 0.94;
      this.rot.x = clamp(this.rot.x + this.vel.x, -1.3, 1.3); this.rot.y += this.vel.y;
      this.root.rotation.set(this.rot.x, this.rot.y, 0);
      this.root.children.forEach((o) => o.children && o.children.forEach((c) => { if (c.userData.spin) c.rotation.z += c.userData.spin; }));
      this.camera.position.z = 3.4 / this.zoom;
      this.renderer.render(this.scene, this.camera);
      if (this.kind === 'globe') this.placeLabels();
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  },

  placeLabels() {
    const T = this.T, c = this.renderer.domElement, w = c.clientWidth, h = c.clientHeight;
    const camDir = new T.Vector3();
    this.markers.forEach(({ c: city, m, el }) => {
      const p = m.getWorldPosition(new T.Vector3());
      camDir.copy(this.camera.position).sub(p);
      const facing = p.clone().normalize().dot(camDir.normalize()) > 0.15;
      const v = p.project(this.camera);
      el.style.display = facing ? '' : 'none';
      if (!facing) return;
      el.style.transform = `translate(${(v.x * 0.5 + 0.5) * w}px, ${(-v.y * 0.5 + 0.5) * h}px)`;
      const t = this.temps[city.name];
      const txt = `${city.name} ${city.tz ? this.cityTime(city) : ''}${t != null ? ' · ' + t + '°' : ''}`;
      if (el.textContent !== txt) el.textContent = txt;
      el.classList.toggle('focus', this.focus === city);
    });
  }
};
