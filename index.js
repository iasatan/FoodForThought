const app = document.getElementById('app');

function formatDate(dateStr) {
  const [y, m, d] = dateStr.split('-');
  return `${y}. ${m}. ${d}.`;
}

function todayStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function offsetDate(n) {
  const dt = new Date();
  dt.setDate(dt.getDate() + n);
  return `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}-${String(dt.getDate()).padStart(2,'0')}`;
}

function dayLabel(n) {
  if (n === 0) return 'Ma';
  if (n === 1) return 'Holnap';
  if (n === -1) return 'Tegnap';
  const [, m, d] = offsetDate(n).split('-').map(Number);
  const HU_MONTHS = ['jan.','febr.','márc.','ápr.','máj.','jún.','júl.','aug.','szept.','okt.','nov.','dec.'];
  return `${HU_MONTHS[m-1]} ${d}.`;
}

let activeType = localStorage.getItem('mealType') || 'lunch';
let dayOffset = 0;
let includeAllIngredients = '';
let includeAnyIngredients = '';
let excludeIngredient = '';

function getDataset() {
  return activeType === 'lunch' ? FOODS_DATA : BREAKFAST_DATA;
}

function normalizeText(value) {
  return value.toLocaleLowerCase('hu-HU').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function matchesIngredient(meal, searchTerm) {
  if (!searchTerm) return true;
  const ingredients = (meal.ingredients || []).map(normalizeText);
  return ingredients.some(ingredient => ingredient.includes(normalizeText(searchTerm)));
}

function ingredientTerms(value) {
  return value.split(',').map(term => term.trim()).filter(Boolean);
}

function getFilteredDataset() {
  const includeAllTerms = ingredientTerms(includeAllIngredients);
  const includeAnyTerms = ingredientTerms(includeAnyIngredients);
  const excludeTerms = ingredientTerms(excludeIngredient);
  return getDataset().filter(meal => {
    return includeAllTerms.every(term => matchesIngredient(meal, term))
      && (!includeAnyTerms.length || includeAnyTerms.some(term => matchesIngredient(meal, term)))
      && excludeTerms.every(term => !matchesIngredient(meal, term));
  });
}

function dislikedKey() {
  return 'disliked-' + activeType;
}

function loadDisliked() {
  return new Set(JSON.parse(sessionStorage.getItem(dislikedKey()) || '[]'));
}

// Disliked IDs are tracked per meal type, session only
let disliked = loadDisliked();

function saveDisliked() {
  sessionStorage.setItem(dislikedKey(), JSON.stringify([...disliked]));
}

function pickRandom() {
  const pool = getFilteredDataset().filter(m => !disliked.has(m.id));
  if (!pool.length) return null;
  return pool[Math.floor(Math.random() * pool.length)];
}

function render(meal) {
  if (!meal) {
    const filteredData = getFilteredDataset();
    const exhausted = filteredData.length > 0 && filteredData.every(m => disliked.has(m.id));
    if (exhausted) {
      app.innerHTML = `<div class="all-disliked">Minden ételt elutasítottál. <button onclick="resetDisliked()" style="color:#464feb;background:none;border:none;cursor:pointer;font-size:inherit;text-decoration:underline;">Újrakezdés</button></div>`;
    } else if (filteredData.length === 0) {
      app.innerHTML = '<div class="no-meal">Nincs az összetevőfeltételeknek megfelelő étel.</div>';
    } else {
      app.innerHTML = '<div class="no-meal"><strong>Ma nincs tervezett étel.</strong> Nézd meg a <a href="shopping.html">bevásárlólistát</a> a közelgő napokhoz.</div>';
    }
    return;
  }

  const imgUrl = `https://source.unsplash.com/560x240/?${encodeURIComponent(meal.name)},food`;

  const ingredientsHtml = meal.ingredients && meal.ingredients.length
    ? `<h3>Hozzávalók</h3><ul class="ingredient-list">${meal.ingredients.map(i => `<li>${i}</li>`).join('')}</ul>`
    : '';

  const dislikeBtnHtml = dayOffset === 0 ? `
    <button class="dislike-btn" onclick="dislikeCurrent(${meal.id})">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M20 7v5h-5"/>
        <path d="M4 17v-5h5"/>
        <path d="M5.64 9A8 8 0 0 1 19 7l1 5"/>
        <path d="M18.36 15A8 8 0 0 1 5 17l-1-5"/>
      </svg>
      Másik ételt kérek
    </button>` : '';

  app.innerHTML = `
    <p class="date-label">${formatDate(meal.date)}</p>
    <div class="meal-card">
      <img class="meal-img" src="${imgUrl}" alt="${meal.name}" onerror="this.style.display='none'" />
      <h2>${meal.name}</h2>
      ${ingredientsHtml}
    </div>
    <section class="meal-actions" aria-label="Visszajelzés az ételről">
      ${dislikeBtnHtml}${learningHtml(meal)}
    </section>`;
}

function learningHtml(meal) {
  if (!Learning.enabled()) return '';
  const rec = Learning.find(meal, activeType);
  const status = rec
    ? `<p class="learning-status">Rögzítve: ${rec.made ? 'elkészült ✅' : 'nem készült – ' + REASONS[rec.reason]}</p>`
    : '';
  return `<div class="learning-box">
    <strong>Elkészült ez az étel?</strong>
    ${status}
    <div class="learning-actions">
      <button type="button" class="made-btn" onclick="answerMade(${meal.id}, true)">Elkészült</button>
      <button type="button" class="not-made-btn" onclick="showReasonForm(${meal.id})">Nem készült el</button>
    </div>
  </div>`;
}

function mealById(id) {
  return getDataset().find(m => m.id === id);
}

window.answerMade = function(id, made) {
  const meal = mealById(id);
  if (!meal) return;
  const reason = made ? null : document.getElementById('not-made-reason').value;
  if (!made && !reason) return;
  const unwanted = made ? [] : checkedUnwanted();
  if (needsIngredients(reason) && !unwanted.length) return;
  Learning.record(meal, activeType, made, reason, unwanted);
  if (!made && needsIngredients(reason)) addToExclude(unwanted);
  render(made ? meal : recommendAlternative(meal) || meal);
};

function recommendAlternative(meal) {
  const pool = getFilteredDataset().filter(m => m.id !== meal.id && !disliked.has(m.id));
  if (!pool.length) return null;
  return Learning.recommend(pool, activeType, 1)[0].meal;
}

window.showReasonForm = function(id) {
  const actions = document.querySelector('.learning-actions');
  if (!actions) return;
  actions.innerHTML = `
    <label class="reason-field">
      <span>Miért nem készült el?</span>
      <select id="not-made-reason">
        <option value="" selected disabled>Válassz okot</option>
        ${reasonOptions()}
      </select>
    </label>
    <div id="unwanted-box" hidden>${unwantedHtml(mealById(id))}</div>
    <div class="reason-buttons">
      <button type="button" class="made-btn" id="save-reason" disabled onclick="answerMade(${id}, false)">Mentés</button>
      <button type="button" class="not-made-btn" onclick="cancelReason(${id})">Vissza</button>
    </div>`;
  document.getElementById('not-made-reason').addEventListener('change', event => {
    updateReasonUI('not-made-reason', 'save-reason');
  });
  document.getElementById('unwanted-box').addEventListener('change', () => updateReasonUI('not-made-reason', 'save-reason'));
};

function needsIngredients(reason) {
  return reason === 'unwanted' || reason === 'ingredients';
}

function ingredientName(item) {
  return String(item)
    .replace(/\(.*?\)/g, '')
    .replace(/^[\d\s.,/½¼¾-]+/, '')
    .replace(/^(g|dkg|kg|ml|cl|dl|l|db|ek|tk|kk|csipet|gerezd|szelet|csomag|doboz|marék|szál|fej|csokor|kis|nagy|közepes)\.?\s+/i, '')
    .trim();
}

function addToExclude(items) {
  const input = document.getElementById('exclude-ingredient');
  const terms = ingredientTerms(input.value);
  const known = terms.map(normalizeText);
  items.map(ingredientName).filter(Boolean).forEach(name => {
    if (!known.includes(normalizeText(name))) {
      known.push(normalizeText(name));
      terms.push(name);
    }
  });
  input.value = terms.join(', ');
  excludeIngredient = input.value.trim();
  updateDayNav();
}

function unwantedHtml(meal) {
  const items = (meal && meal.ingredients) || [];
  return `<p class="learning-status" id="unwanted-prompt">Melyik összetevőt nem kívántad / melyik hiányzott?</p>` + items.map((i, n) =>
    `<label class="unwanted-item"><input type="checkbox" class="unwanted-cb" value="${String(i).replace(/"/g, '&quot;')}" /> ${i}</label>`).join('');
}

function checkedUnwanted() {
  return [...document.querySelectorAll('.unwanted-cb:checked')].map(c => c.value);
}

function updateReasonUI(selectId, btnId) {
  const reason = document.getElementById(selectId).value;
  document.getElementById('unwanted-box').hidden = !needsIngredients(reason);
  document.getElementById('unwanted-prompt').textContent = reason === 'ingredients' ? 'Melyik hozzávaló hiányzott?' : 'Melyik összetevőt nem kívántad?';
  document.getElementById(btnId).disabled = !reason || (needsIngredients(reason) && !checkedUnwanted().length);
}

window.cancelReason = function(id) {
  const meal = mealById(id);
  if (meal) render(meal);
};

window.recommendFood = function() {
  const pool = getFilteredDataset().filter(m => !disliked.has(m.id));
  const box = document.getElementById('recommendations');
  if (!pool.length) { box.innerHTML = ''; return; }
  const top = Learning.recommend(pool, activeType, 3);
  box.innerHTML = '<h3>Ajánlott ételek</h3>' + top.map(({ meal, score }) =>
    `<button type="button" class="rec-item" onclick="showMeal(${meal.id})">
      <span>${meal.name}</span><small>${Math.round(score * 100)}%</small></button>`).join('');
};

window.showMeal = function(id) {
  const meal = mealById(id);
  if (meal) render(meal);
};

window.clearLearning = function() {
  if (confirm('Biztosan törlöd az összes tanulási adatot?')) Learning.clear();
  render(loadMealForType());
};

function updateLearningUI() {
  const on = Learning.enabled();
  document.getElementById('learning-mode').checked = on;
  document.getElementById('learning-tools').hidden = !on;
  if (!on) document.getElementById('recommendations').innerHTML = '';
}

document.getElementById('learning-mode').addEventListener('change', e => {
  Learning.setEnabled(e.target.checked);
  updateLearningUI();
  render(loadMealForType());
});

document.getElementById('learning-import').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  try { alert(Learning.importJson(await file.text()) + ' rekord importálva'); }
  catch (err) { alert('Import hiba: ' + err.message); }
  e.target.value = '';
  render(loadMealForType());
});

function updateToggleUI() {
  document.getElementById('btn-lunch').classList.toggle('active', activeType === 'lunch');
  document.getElementById('btn-breakfast').classList.toggle('active', activeType === 'breakfast');
}

function updateDayNav() {
  const dates = getFilteredDataset().map(m => m.date).sort();
  const lbl = document.getElementById('day-label');
  lbl.textContent = dayLabel(dayOffset);
  lbl.className = 'day-nav-label' + (dayOffset === 0 ? ' today' : '');
  document.getElementById('btn-prev').disabled = !dates.length || offsetDate(dayOffset - 1) < dates[0];
  document.getElementById('btn-next').disabled = !dates.length || offsetDate(dayOffset + 1) > dates[dates.length - 1];
}

function loadMealForType() {
  const data = getFilteredDataset();
  const targetDate = offsetDate(dayOffset);
  if (dayOffset !== 0) {
    return data.find(item => item.date === targetDate) || null;
  }
  const day = new Date().getDate(); // 1–31
  const fallbackId = Math.min(day, data.length);
  return data.find(item => item.date === targetDate && !disliked.has(item.id))
      || data.find(item => item.id === fallbackId && !disliked.has(item.id))
      || pickRandom();
}

window.setType = function(type) {
  activeType = type;
  localStorage.setItem('mealType', type);
  disliked = loadDisliked();
  updateToggleUI();
  updateDayNav();
  render(loadMealForType());
};

window.stepDay = function(delta) {
  dayOffset += delta;
  updateDayNav();
  render(loadMealForType());
};

function reasonOptions() {
  return Object.entries(REASONS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
}

window.dislikeCurrent = function(id) {
  const meal = mealById(id);
  if (Learning.enabled() && meal) {
    const box = document.querySelector('.dislike-btn');
    box.outerHTML = `<div class="learning-box">
      <strong>Miért nem ezt kéred?</strong>
      <div class="learning-actions">
        <select id="dislike-reason" onchange="document.getElementById('unwanted-box').hidden = !needsIngredients(this.value)">${reasonOptions()}</select>
        <div id="unwanted-box" hidden>${unwantedHtml(meal)}</div>
        <button type="button" onclick="confirmDislike(${id}, true)">Mentés</button>
        <button type="button" onclick="confirmDislike(${id}, false)">Kihagyom</button>
      </div>
    </div>`;
    return;
  }
  applyDislike(id);
};

window.confirmDislike = function(id, save) {
  const meal = mealById(id);
  if (save && meal) {
    const reason = document.getElementById('dislike-reason').value;
    const unwanted = checkedUnwanted();
    if (needsIngredients(reason) && !unwanted.length) return;
    Learning.record(meal, activeType, false, reason, unwanted);
    if (needsIngredients(reason)) addToExclude(unwanted);
  }
  applyDislike(id);
};

function applyDislike(id) {
  disliked.add(id);
  saveDisliked();
  render(pickRandom());
}

window.resetDisliked = function() {
  disliked.clear();
  saveDisliked();
  render(pickRandom());
};

function updateIngredientFilters() {
  includeAllIngredients = document.getElementById('include-all-ingredients').value.trim();
  includeAnyIngredients = document.getElementById('include-any-ingredients').value.trim();
  excludeIngredient = document.getElementById('exclude-ingredient').value.trim();
  dayOffset = 0;
  updateDayNav();
  render(loadMealForType());
}

document.getElementById('include-all-ingredients').addEventListener('input', updateIngredientFilters);
document.getElementById('include-any-ingredients').addEventListener('input', updateIngredientFilters);
document.getElementById('exclude-ingredient').addEventListener('input', updateIngredientFilters);

updateToggleUI();
updateLearningUI();
updateDayNav();
render(loadMealForType());
