// Météo via Open-Meteo (gratuit, sans clé).
const Weather = {
  data: null,   // dernière météo de la ville de Monsieur
  CODES: {
    0: ['ciel dégagé', '☀️'], 1: ['plutôt dégagé', '🌤️'], 2: ['partiellement nuageux', '⛅'], 3: ['couvert', '☁️'],
    45: ['brouillard', '🌫️'], 48: ['brouillard givrant', '🌫️'],
    51: ['bruine légère', '🌦️'], 53: ['bruine', '🌦️'], 55: ['bruine dense', '🌧️'], 56: ['bruine verglaçante', '🌧️'], 57: ['bruine verglaçante', '🌧️'],
    61: ['pluie faible', '🌧️'], 63: ['pluie', '🌧️'], 65: ['forte pluie', '🌧️'], 66: ['pluie verglaçante', '🌧️'], 67: ['pluie verglaçante', '🌧️'],
    71: ['neige faible', '🌨️'], 73: ['neige', '🌨️'], 75: ['forte neige', '❄️'], 77: ['grains de neige', '🌨️'],
    80: ['averses', '🌦️'], 81: ['averses', '🌧️'], 82: ['violentes averses', '⛈️'], 85: ['averses de neige', '🌨️'], 86: ['averses de neige', '❄️'],
    95: ['orage', '⛈️'], 96: ['orage avec grêle', '⛈️'], 99: ['orage avec grêle', '⛈️']
  },

  async fetchCity(city) {
    const g = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=fr&format=json`).then((r) => r.json());
    if (!g.results || !g.results.length) throw new Error('Ville introuvable : ' + city);
    const p = g.results[0];
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${p.latitude}&longitude=${p.longitude}` +
      `&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m` +
      `&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code&timezone=auto&forecast_days=2`;
    const w = await fetch(url).then((r) => r.json());
    if (w.error || !w.current) throw new Error(w.reason || 'service météo indisponible');
    const c = w.current, d = w.daily;
    const code = this.CODES[c.weather_code] || ['conditions inconnues', '🌡️'];
    const codeTomorrow = this.CODES[d.weather_code[1]] || ['?', ''];
    return {
      city: p.name, lat: p.latitude, lon: p.longitude, tz: w.timezone,
      temp: Math.round(c.temperature_2m),
      feels: Math.round(c.apparent_temperature),
      humidity: c.relative_humidity_2m,
      wind: Math.round(c.wind_speed_10m),
      desc: code[0], icon: code[1],
      min: Math.round(d.temperature_2m_min[0]), max: Math.round(d.temperature_2m_max[0]),
      rain: d.precipitation_probability_max[0],
      tomorrow: { min: Math.round(d.temperature_2m_min[1]), max: Math.round(d.temperature_2m_max[1]), desc: codeTomorrow[0], rain: d.precipitation_probability_max[1] },
      at: Date.now()
    };
  },

  async refresh() {
    const city = Store.get('city', '');
    if (!city) { $('#weather-body').innerHTML = '<div class="muted">Indiquez votre ville dans les réglages ⚙</div>'; return null; }
    try {
      this.data = await this.fetchCity(city);
      this.render();
    } catch (e) {
      $('#weather-body').innerHTML = '';
      $('#weather-body').textContent = 'Météo indisponible : ' + e.message;
    }
    return this.data;
  },

  render() {
    const w = this.data; if (!w) return;
    $('#weather-body').innerHTML = `
      <div class="wx-city"></div>
      <div class="wx-main"><div class="wx-icon">${w.icon}</div><div class="wx-temp">${w.temp}°</div><div class="wx-desc"></div></div>
      <div class="wx-grid">
        <span>Ressenti <b>${w.feels}°</b></span><span>Vent <b>${w.wind} km/h</b></span>
        <span>Min / Max <b>${w.min}° / ${w.max}°</b></span><span>Pluie <b>${w.rain ?? 0}%</b></span>
        <span>Humidité <b>${w.humidity}%</b></span><span>Demain <b>${w.tomorrow.min}° / ${w.tomorrow.max}°</b></span>
      </div>`;
    $('#weather-body .wx-city').textContent = w.city;
    $('#weather-body .wx-desc').textContent = w.desc;
  },

  sentence(w) {
    if (!w) return '';
    let s = `À ${w.city}, il fait actuellement ${w.temp} degrés, ${w.desc}, avec des températures entre ${w.min} et ${w.max} degrés aujourd'hui.`;
    if (w.rain >= 50) s += ` Risque de pluie de ${w.rain} pour cent : un parapluie serait judicieux.`;
    return s;
  },

  contextText() {
    const w = this.data;
    if (!w) return 'Météo : indisponible.';
    return `Météo actuelle à ${w.city} : ${w.temp}°C (ressenti ${w.feels}°C), ${w.desc}, vent ${w.wind} km/h, humidité ${w.humidity}%. ` +
      `Aujourd'hui min ${w.min}°C max ${w.max}°C, probabilité de pluie ${w.rain}%. ` +
      `Demain : ${w.tomorrow.desc}, min ${w.tomorrow.min}°C max ${w.tomorrow.max}°C, pluie ${w.tomorrow.rain}%.`;
  }
};
