// Learning mode: records what was cooked (or why not) in localStorage,
// exports it, and recommends meals with a small fuzzy-logic scorer.
const LEARN_KEY = 'learning-records';
const LEARN_MODE_KEY = 'learning-mode';

const REASONS = {
  taste: 'Nem kívántuk / nem ízlik',
  time: 'Nem volt időnk',
  effort: 'Túl bonyolult / sok munka',
  unwanted: 'Nem kívántam valamelyik összetevőt',
  ingredients: 'Hiányzott hozzávaló',
  cost: 'Túl drága',
  other: 'Egyéb'
};

const Learning = {
  enabled() { return localStorage.getItem(LEARN_MODE_KEY) !== '0'; },
  setEnabled(on) { localStorage.setItem(LEARN_MODE_KEY, on ? '1' : '0'); },

  load() {
    try { return JSON.parse(localStorage.getItem(LEARN_KEY) || '[]'); }
    catch { return []; }
  },
  save(records) { localStorage.setItem(LEARN_KEY, JSON.stringify(records)); },

  // One record per meal/date/type; re-answering replaces the old one.
  record(meal, type, made, reason, unwanted = []) {
    const date = meal.date;
    const records = this.load().filter(r => !(r.mealId === meal.id && r.type === type && r.date === date));
    records.push({
      mealId: meal.id, type, date, name: meal.name,
      ingredients: meal.ingredients || [],
      made, reason: made ? null : reason,
      unwanted: !made && (reason === 'unwanted' || reason === 'ingredients') ? unwanted : [],
      answeredAt: new Date().toISOString()
    });
    this.save(records);
  },

  find(meal, type) {
    return this.load().find(r => r.mealId === meal.id && r.type === type && r.date === meal.date);
  },

  clear() { localStorage.removeItem(LEARN_KEY); },

  exportJson() {
    return JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), records: this.load() }, null, 2);
  },

  exportCsv() {
    const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [['mealId', 'type', 'date', 'name', 'made', 'reason', 'unwanted', 'answeredAt']];
    this.load().forEach(r => rows.push([r.mealId, r.type, r.date, r.name, r.made, r.reason, (r.unwanted || []).join('; '), r.answeredAt]));
    return rows.map(row => row.map(esc).join(',')).join('\n');
  },

  download(format) {
    const isCsv = format === 'csv';
    const blob = new Blob([isCsv ? this.exportCsv() : this.exportJson()],
      { type: isCsv ? 'text/csv' : 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `foodforthought-learning.${isCsv ? 'csv' : 'json'}`;
    a.click();
    URL.revokeObjectURL(a.href);
  },

  importJson(text) {
    const data = JSON.parse(text);
    const incoming = Array.isArray(data) ? data : data.records;
    if (!Array.isArray(incoming)) throw new Error('Érvénytelen fájl');
    const key = r => `${r.mealId}|${r.type}|${r.date}`;
    const merged = new Map(this.load().map(r => [key(r), r]));
    incoming.forEach(r => { if (r && r.mealId != null) merged.set(key(r), r); });
    this.save([...merged.values()]);
    return incoming.length;
  },

  // ---- Fuzzy recommendation ----
  ingredientKey(text) {
    return text.toLocaleLowerCase('hu-HU').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/^[\d.,/\s]+(kg|g|dkg|ml|dl|l|ek|tk|db|csipet|gerezd|fej|szal|csokor|doboz)?\b\s*/, '')
      .trim();
  },

  // Membership helpers (0..1)
  tri(x, a, b, c) {
    if (x <= a || x >= c) return x === b ? 1 : 0;
    return x < b ? (x - a) / (b - a) : (c - x) / (c - b);
  },
  rampUp(x, a, b) { return Math.min(1, Math.max(0, (x - a) / (b - a))); },
  rampDown(x, a, b) { return 1 - this.rampUp(x, a, b); },

  buildProfile(records) {
    const ing = new Map();
    const lastMade = new Map();
    const tried = new Set();
    let timeEffort = 0, cost = 0;
    const bump = (r, delta, list = r.ingredients) => {
      (list || []).forEach(i => {
        const k = this.ingredientKey(i);
        if (!k) return;
        const e = ing.get(k) || { sum: 0, n: 0 };
        e.sum += delta; e.n += 1;
        ing.set(k, e);
      });
    };
    records.forEach(r => {
      tried.add(`${r.type}|${r.mealId}`);
      if (r.made) {
        bump(r, 1);
        const key = `${r.type}|${r.mealId}`;
        if (!lastMade.has(key) || r.date > lastMade.get(key)) lastMade.set(key, r.date);
        return;
      }
      if (r.reason === 'taste') bump(r, -1);
      else if (r.reason === 'unwanted') bump(r, -1, r.unwanted && r.unwanted.length ? r.unwanted : r.ingredients);
      else if (r.reason === 'ingredients') bump(r, -0.3);
      else if (r.reason === 'time' || r.reason === 'effort') timeEffort++;
      else if (r.reason === 'cost') cost++;
    });
    const total = Math.max(records.length, 1);
    return { ing, lastMade, tried, timeEffort: timeEffort / total, cost: cost / total };
  },

  // Returns score in 0..1 (0.5 = neutral).
  score(meal, type, profile, today = new Date()) {
    const items = (meal.ingredients || []).map(i => this.ingredientKey(i)).filter(Boolean);
    let affinity = 0;
    if (items.length) {
      affinity = items.reduce((s, k) => {
        const e = profile.ing.get(k);
        return s + (e ? e.sum / (e.n + 1) : 0);
      }, 0) / items.length;
      affinity = Math.max(-1, Math.min(1, affinity * 3));
    }
    const likes = this.rampUp(affinity, 0, 0.6);
    const dislikes = this.rampUp(-affinity, 0, 0.6);

    const n = items.length;
    const complex = this.rampUp(n, 9, 14);
    const simple = this.rampDown(n, 6, 10);
    const expensive = this.rampUp(n, 10, 16);

    const key = `${type}|${meal.id}`;
    const last = profile.lastMade.get(key);
    const days = last ? (today - new Date(last)) / 86400000 : Infinity;
    const recent = last ? this.rampDown(days, 7, 28) : 0;
    const fresh = profile.tried.has(key) ? 0 : 1;

    const timeSens = Math.min(1, profile.timeEffort * 3);
    const costSens = Math.min(1, profile.cost * 3);

    // Rules: [activation (AND = min), output value]
    const rules = [
      [likes, 1],
      [dislikes, 0],
      [Math.min(complex, timeSens), 0.1],
      [Math.min(simple, timeSens), 0.85],
      [Math.min(expensive, costSens), 0.15],
      [recent * 2, 0.05],
      [fresh * 0.4, 0.7],
      [0.2, 0.5] // baseline keeps the output defined
    ];
    const w = rules.reduce((s, r) => s + r[0], 0);
    return rules.reduce((s, r) => s + r[0] * r[1], 0) / w;
  },

  recommend(meals, type, count = 3) {
    const profile = this.buildProfile(this.load());
    return meals
      .map(m => ({ meal: m, score: this.score(m, type, profile) + Math.random() * 0.02 }))
      .sort((a, b) => b.score - a.score)
      .slice(0, count);
  }
};
