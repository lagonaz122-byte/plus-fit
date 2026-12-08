'use strict';

const GROUPS = [
  ['chest', 'Грудь'], ['back', 'Спина'], ['shoulders', 'Плечи'],
  ['biceps', 'Бицепс'], ['triceps', 'Трицепс'], ['forearms', 'Предплечья'],
  ['core', 'Пресс / кор'], ['legs', 'Ноги'],
];
const GROUP_NAMES = new Map(GROUPS);
const ACTIVITY = { low: 1.2, light: 1.375, medium: 1.55, high: 1.725, veryHigh: 1.9 };
const GOAL = { lose: .85, maintain: 1, gain: 1.1 };
const THEMES = ['auto', 'light', 'dark'];
const TABS = ['today', 'training', 'progress', 'profile'];
const STORAGE_KEY = 'plus-fit:v1';
const DRAFT_KEY = 'plus-fit:drafts:v1';
const HOUR = 60 * 60 * 1000;
const MAX_EXERCISE_LENGTH = 80;
const UNSPECIFIED_EXERCISE = 'Упражнение не указано';
const DEFAULT_STEP_GOAL = 8000;
const MAX_STEPS = 999999;
const MAX_NOTE_LENGTH = 1000;

function emptyState() {
  return { version: 1, profile: null, nutrition: [], sets: [], weights: [], active: null,
    settings: { theme: 'auto', sound: true, stepGoal: DEFAULT_STEP_GOAL },
    lastCheckIn: null, notes: {}, presets: [], steps: {} };
}

function localDay(value = Date.now()) {
  const date = new Date(value);
  return [String(date.getFullYear()).padStart(4, '0'),
    String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

function dateFromDay(day) {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date, 12);
}

function shiftDay(day, offset) {
  const date = dateFromDay(day);
  date.setDate(date.getDate() + offset);
  return localDay(date);
}

function weekStart(day) {
  return shiftDay(day, -((dateFromDay(day).getDay() + 6) % 7));
}

function numeric(value) {
  const normalized = String(value).trim().replace(',', '.');
  return /^\d+(?:\.\d+)?$/.test(normalized) ? Number(normalized) : NaN;
}

function numberIn(value, minimum, maximum, integer = false) {
  return Number.isFinite(value) && value >= minimum && value <= maximum
    && (!integer || Number.isInteger(value));
}

function validDay(day) {
  return typeof day === 'string' && /^[1-9]\d{3}-\d{2}-\d{2}$/.test(day)
    && localDay(dateFromDay(day)) === day;
}

function validTimestamp(value) {
  return numberIn(value, 0, 253402300799999, true);
}

function validId(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
}

function validProfile(profile) {
  return profile && ['female', 'male'].includes(profile.sex) && numberIn(profile.age, 18, 120, true)
    && numberIn(profile.height, 80, 250) && numberIn(profile.weight, 25, 400)
    && Object.hasOwn(ACTIVITY, profile.activity) && Object.hasOwn(GOAL, profile.goal)
    && ['upper', 'whole'].includes(profile.focus) && basalMetabolism(profile) > 0
    && (!Object.hasOwn(profile, 'calorieAdjustment') || Number.isFinite(profile.calorieAdjustment))
    && (!Object.hasOwn(profile, 'priorities') || (Array.isArray(profile.priorities)
      && profile.priorities.length <= 2 && new Set(profile.priorities).size === profile.priorities.length
      && profile.priorities.every(group => GROUP_NAMES.has(group))));
}

function validEntries(rows, validate) {
  if (!Array.isArray(rows)) return false;
  const ids = new Set();
  return rows.every(row => {
    if (!row || !validId(row.id) || ids.has(row.id) || !validDay(row.day) ||
        !validTimestamp(row.at) || !validate(row)) return false;
    ids.add(row.id);
    return true;
  });
}

function validMap(value, validate) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.entries(value).every(([key, entry]) => validate(key, entry));
}

function validFood(row) {
  return numberIn(row.calories, 0, 20000, true) && numberIn(row.protein, 0, 1000)
    && row.calories + row.protein > 0;
}

function validFoodName(name) {
  return typeof name === 'string' && name.trim().length > 0 && name.length <= 80;
}

function validState(data) {
  if (!data || data.version !== 1 || (data.profile !== null && !validProfile(data.profile))) return false;
  const { nutrition, sets, weights, active, settings } = data;
  return settings && THEMES.includes(settings.theme) && typeof settings.sound === 'boolean'
    && (!Object.hasOwn(settings, 'stepGoal') || numberIn(settings.stepGoal, 1, MAX_STEPS, true))
    && (!Object.hasOwn(data, 'lastCheckIn') || data.lastCheckIn === null || validDay(data.lastCheckIn))
    && (!Object.hasOwn(data, 'notes') || validMap(data.notes, (key, value) =>
      GROUP_NAMES.has(key) && typeof value === 'string' && value.length <= MAX_NOTE_LENGTH))
    && (!Object.hasOwn(data, 'steps') || validMap(data.steps, (key, value) =>
      validDay(key) && numberIn(value, 0, MAX_STEPS, true)))
    && (!Object.hasOwn(data, 'presets') || validEntries(data.presets, row => validFood(row) && validFoodName(row.name)))
    && validEntries(nutrition, row => validFood(row) && (!Object.hasOwn(row, 'name') || validFoodName(row.name)))
    && validEntries(sets, row => validId(row.session) && GROUP_NAMES.has(row.group)
      && numberIn(row.weight, 0, 1000) && numberIn(row.reps, 1, 200, true) && numberIn(row.rir, 0, 3, true)
      && (row.exercise == null || (typeof row.exercise === 'string' && row.exercise.length <= MAX_EXERCISE_LENGTH)))
    && validEntries(weights, row => numberIn(row.weight, 25, 400))
    && (active === null || (active && validId(active.id) && validTimestamp(active.startedAt)
      && (active.timerEnd === null || validTimestamp(active.timerEnd))));
}

function stateWithDefaults(data) {
  if (!validState(data)) throw new Error('Invalid Plus Fit data');
  return { ...emptyState(), ...data, settings: { stepGoal: DEFAULT_STEP_GOAL, ...data.settings },
    profile: data.profile ? { calorieAdjustment: 0, priorities: [], ...data.profile } : null };
}

function basalMetabolism(profile) {
  const offset = profile.sex === 'male' ? 5 : -161;
  return 10 * profile.weight + 6.25 * profile.height - 5 * profile.age + offset;
}

function targets(profile) {
  const baseline = Math.round(basalMetabolism(profile) * ACTIVITY[profile.activity] * GOAL[profile.goal]);
  return { calories: Math.max(1, baseline + (profile.calorieAdjustment ?? 0)),
    protein: Math.round(profile.weight * 1.8) };
}

function visibleGroups(profile) {
  return profile?.focus === 'upper' ? GROUPS.filter(([id]) => id !== 'legs') : GROUPS;
}

function visibleSets(data) {
  return data.profile?.focus === 'upper' ? data.sets.filter(row => row.group !== 'legs') : data.sets;
}

function volumeGoal(profile, group) {
  return profile?.priorities?.includes(group) ? { low: 16, high: 20 } : { low: 8, high: 12 };
}

function exerciseName(value = '') {
  return (value ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
}

function exerciseKey(name) {
  return exerciseName(name).toLocaleLowerCase('ru-RU');
}

function exerciseCatalog(rows) {
  const exercises = new Map();
  for (const row of rows) {
    const name = exerciseName(row.exercise);
    if (name) exercises.set(exerciseKey(name), name);
  }
  return exercises;
}

function aggregateWeek(rows, day) {
  const start = weekStart(day);
  const end = shiftDay(start, 6);
  const counts = new Map();
  for (const row of rows) {
    if (row.day >= start && row.day <= end) {
      counts.set(row.group, (counts.get(row.group) ?? 0) + 1);
    }
  }
  return counts;
}

function countStreak(days, day) {
  let date = days.has(day) ? day : shiftDay(day, -1);
  let length = 0;
  while (days.has(date)) {
    length++;
    date = shiftDay(date, -1);
  }
  return length;
}

function restSeconds(reps) {
  if (reps <= 6) return 180;
  if (reps <= 12) return 120;
  return 75;
}

function timeLeft(end, now = Date.now()) {
  return end === null ? 0 : Math.max(0, Math.ceil((end - now) / 1000));
}

function lastSession(rows) {
  const last = rows.reduce((latest, row) => latest === null || row.at >= latest.at ? row : latest, null);
  return last ? rows.filter(row => row.session === last.session) : [];
}

function metrics(rows) {
  let peak = 0;
  let tonnage = 0;
  for (const row of rows) {
    peak = Math.max(peak, row.weight);
    tonnage += row.weight * row.reps;
  }
  return { peak, tonnage };
}

function completedGroupSessions(data, group) {
  const sessions = new Map();
  for (const row of data.sets) {
    if (row.group !== group || row.session === data.active?.id) continue;
    if (!sessions.has(row.session)) sessions.set(row.session, []);
    sessions.get(row.session).push(row);
  }
  return [...sessions.values()].map(rows => ({
    ...metrics(rows),
    last: rows.reduce((time, row) => Math.max(time, row.at), 0),
    hard: rows.some(row => row.rir <= 1),
  })).sort((a, b) => b.last - a.last);
}

function hasPlateau(sessions) {
  const latest = sessions.slice(0, 3);
  return latest.length === 3 && latest.every((session, index) => {
    const preceding = latest[index + 1];
    return session.hard && (!preceding ||
      (session.peak <= preceding.peak && session.tonnage <= preceding.tonnage + 1e-7));
  });
}

function beatsGroupRecord(data, nextSet) {
  const history = completedGroupSessions(data, nextSet.group);
  if (!history.length) return false;
  const current = metrics(data.sets.filter(row => row.session === nextSet.session && row.group === nextSet.group));
  const past = history.reduce((record, item) => ({ peak: Math.max(record.peak, item.peak),
    tonnage: Math.max(record.tonnage, item.tonnage) }), current);
  return nextSet.weight > past.peak || current.tonnage + nextSet.weight * nextSet.reps > past.tonnage + 1e-7;
}

function weightByDay(weights) {
  const daily = new Map();
  for (const row of weights) {
    if (!daily.has(row.day) || daily.get(row.day).at <= row.at) daily.set(row.day, row);
  }
  return [...daily.values()];
}

function comparisonWindow(weights, rows, end, days) {
  const recentStart = shiftDay(end, 1 - days);
  const previousStart = shiftDay(end, 1 - 2 * days);
  const period = date => date >= recentStart && date <= end ? 1 : date >= previousStart && date < recentStart ? 0 : -1;
  const weighIns = [[], []];
  const training = [0, 0];
  for (const row of weightByDay(weights)) {
    const index = period(row.day);
    if (index >= 0) weighIns[index].push(row.weight);
  }
  if (weighIns.some(values => values.length < 2)) return null;
  for (const row of rows) {
    const index = period(row.day);
    if (index >= 0) training[index] += row.weight * row.reps;
  }
  const [before, after] = weighIns.map(values => values.reduce((sum, weight) => sum + weight, 0) / values.length);
  return { before, after, tonnage: training };
}

function weeklyCheckIn(data, date) {
  if (!data.profile) return { status: 'profile' };
  const comparison = comparisonWindow(data.weights, [], date, 7);
  if (!comparison) return { status: 'insufficient' };
  const change = (comparison.after - comparison.before) / comparison.before * 100;
  const nextDate = data.lastCheckIn ? shiftDay(data.lastCheckIn, 7) : null;
  const locked = nextDate !== null && date < nextDate;
  const delta = data.profile.goal === 'lose' && change > -.25 + 1e-9 ? -150
    : data.profile.goal === 'gain' && change < .15 - 1e-9 ? 150 : 0;
  const canApply = targets(data.profile).calories + delta > 0;
  return { status: 'ready', ...comparison, change, nextDate, locked, delta, canApply };
}

function compositionTrend(data, date) {
  for (const days of [14, 7]) {
    const comparison = comparisonWindow(data.weights, visibleSets(data), date, days);
    if (!comparison || comparison.tonnage.some(value => value <= 0)) continue;
    const change = ((comparison.after / comparison.before) ** (7 / days) - 1) * 100;
    const [before, after] = comparison.tonnage;
    const tonnageChange = (after / before - 1) * 100;
    let status = 'Смешанная динамика';
    if (change < -1 - 1e-9 && tonnageChange < -1e-9) status = 'Риск перетренированности / дефицит слишком жёсткий';
    else if (tonnageChange > 1e-9) status = change > .15 + 1e-9 ? 'Качественный набор мышечной массы'
      : 'Рекомпозиция тела (жир уходит, сила растёт)';
    return { status, days: days * 2, change, tonnageChange };
  }
  return null;
}
function progression(rows) {
  if (!rows.length) return null;
  const { peak, tonnage } = metrics(rows);
  const peakSets = rows.filter(row => row.weight === peak);
  if (peak + 2.5 <= 1000 && peakSets.every(row => row.reps >= 12 && row.rir >= 2)) {
    const weight = peak + 2.5;
    const goalVolume = rows.reduce((volume, row) => volume + (row.weight === peak ? weight * 7 : row.weight * row.reps), 0);
    return { peak, tonnage, weight, reps: 7, goalVolume, delta: goalVolume - tonnage, action: 'raise' };
  }
  const comparable = peakSets.filter(row => row.reps < 12 && row.rir >= 2)
    .sort((a, b) => b.reps - a.reps)[0];
  const strongest = peakSets.reduce((best, row) => row.reps > best.reps ? row : best);
  const reps = comparable ? comparable.reps + 1 : strongest.reps;
  const delta = comparable ? peak : 0;
  return { peak, tonnage, weight: peak, reps, goalVolume: tonnage + delta, delta,
    action: comparable ? 'reps' : 'hold' };
}

function recovery(rows, group, weekly, now, goal) {
  const recent = lastSession(rows.filter(row => row.group === group));
  const last = recent.reduce((latest, row) => Math.max(latest, row.at), 0);
  const recentlyTrained = recent.length && now - last <
    (recent.length < 4 ? 24 : recent.length < 8 ? 48 : 72) * HOUR;
  if (recentlyTrained) return ['Восстанавливается', 'wait', 2];
  return weekly < goal ? ['Нужен стимул', 'ready', 0] : ['Восстановлена', 'recovered', 1];
}

// Interface and platform APIs
const $ = selector => document.querySelector(selector);
const ru = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const pretty = value => ru.format(value);
const dayTitle = new Intl.DateTimeFormat('ru-RU', { weekday: 'short', day: 'numeric', month: 'long' });
const shortDay = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });
const accessibilityDay = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
const timeLabel = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' });
const dateLabel = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric' });
const themeMedia = matchMedia('(prefers-color-scheme: dark)');

let state = emptyState();
let storageDamaged = false;
let drafts = {};
let tab = 'today';
let day = localDay();
let calendarOffset = 0;
let toastTimeout;
let persistRequested = false;
let registration;
let lastUpdateCheck = 0;
let wakeLock;
let wakeRequest;
let audioContext;
let pendingBeep = false;
let importedState;
let checkInOpen = false;
let recordBadgeGroup = null;

function icon(name) {
  return '<svg class="icon" aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
}

function reportStorage(message = '') {
  const notice = $('#storage-error');
  notice.textContent = message;
  notice.hidden = !message;
}

function toast(message) {
  clearTimeout(toastTimeout);
  $('#toast').textContent = message;
  toastTimeout = setTimeout(() => { $('#toast').textContent = ''; }, 3300);
}

function requestPersistence() {
  if (persistRequested || !navigator.storage?.persist) return;
  persistRequested = true;
  navigator.storage.persist().catch(() => {});
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    state = stateWithDefaults(JSON.parse(raw));
  } catch {
    storageDamaged = true;
    reportStorage('Не удалось прочитать данные. Попробуйте импортировать резервную копию JSON.');
  }
}

function commit(change, replacing = false) {
  if (storageDamaged && !replacing) return false;
  try {
    // Read the latest state before writing, including changes made in another open tab.
    const raw = replacing ? null : localStorage.getItem(STORAGE_KEY);
    const latest = raw ? stateWithDefaults(JSON.parse(raw)) : state;
    const next = change(latest);
    if (!next) return false;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    state = next;
    storageDamaged = false;
    reportStorage();
    requestPersistence();
    return true;
  } catch {
    reportStorage('Не удалось сохранить данные. Проверьте доступность хранилища и свободное место.');
    return false;
  }
}

function loadDrafts() {
  try {
    const choice = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || '{}');
    if (choice && typeof choice === 'object') drafts = choice;
  } catch {}
  if (TABS.includes(drafts.tab)) tab = drafts.tab;
}

function persistDrafts() {
  try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify(drafts)); } catch {}
}

function formId(form) {
  return form.id;
}

function saveDraft(form) {
  const values = Object.fromEntries(new FormData(form));
  for (const field of form.querySelectorAll('input[type="checkbox"][name]')) {
    values[field.name] = field.checked;
  }
  drafts[formId(form)] = values;
  persistDrafts();
}

function clearDraft(form) {
  delete drafts[formId(form)];
  persistDrafts();
}

function fillForm(form, values) {
  for (const field of form.elements) {
    if (!field.name || !Object.hasOwn(values, field.name)) continue;
    const value = values[field.name];
    if (field.type === 'checkbox') {
      field.checked = value === true;
      continue;
    }
    if (typeof value !== 'string' && typeof value !== 'number') continue;
    if (field.type === 'radio') field.checked = field.value === String(value);
    else field.value = value;
  }
}

function formError(form, message = '') {
  const error = form.querySelector('.form-error');
  if (!error) return;
  error.textContent = message;
  error.hidden = !message;
}

function id() {
  return typeof crypto.randomUUID === 'function' ? crypto.randomUUID() :
    Date.now().toString(36) + '-' + Array.from(crypto.getRandomValues(new Uint32Array(2)), n => n.toString(36)).join('-');
}

function entry(now) {
  return { id: id(), day: localDay(now), at: now };
}

function setTheme() {
  const dark = state.settings.theme === 'dark' || (state.settings.theme === 'auto' && themeMedia.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  $('meta[name="theme-color"]').content = dark ? '#141722' : '#f5f5f0';
}

function renderDate() {
  const label = $('#today-date');
  label.dateTime = day;
  label.textContent = dayTitle.format(dateFromDay(day));
}

function show(next, focus = false) {
  tab = next;
  drafts.tab = tab;
  persistDrafts();
  for (const section of document.querySelectorAll('.screen')) section.hidden = section.id !== 'screen-' + tab;
  $('#tabbar').hidden = false;
  for (const button of document.querySelectorAll('[data-tab]')) {
    if (button.dataset.tab === tab) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  render();
  if (focus) {
    window.scrollTo(0, 0);
    $('#screen-' + tab + ' h1').focus({ preventScroll: true });
  }
}

function render() {
  renderDate();
  if (tab === 'today') renderToday();
  if (tab === 'training') renderTraining();
  if (tab === 'progress') renderProgress();
  if (tab === 'profile') renderProfile();
}

function signed(value) {
  if (value === 0) return '0';
  return (value > 0 ? '+' : '−') + pretty(Math.abs(value));
}

function renderRing(element, { heading, now, target, unit, volume = false }) {
  if (target === null) {
    element.innerHTML = '<div class="goal-total"><h2>' + heading + '</h2><strong class="ring-number">'
      + pretty(now) + '</strong><p>' + unit + ' сегодня</p></div>';
    return;
  }
  const ratio = target ? Math.max(0, Math.min(1, now / target)) : 0;
  const fraction = Math.round(ratio * 100);
  element.innerHTML = '<div class="ring-box' + (volume ? ' ring-volume' : '') + '">'
    + '<svg viewBox="0 0 100 100" aria-hidden="true"><circle class="ring-track" cx="50" cy="50" r="44"/>'
    + '<circle class="ring-value" cx="50" cy="50" r="44" pathLength="100" stroke-dasharray="' + fraction
    + ' 100"' + (fraction ? '' : ' visibility="hidden"') + '/></svg>'
    + '<span class="ring-number">' + (volume ? fraction + '%' : pretty(now)) + '</span></div>'
    + '<h2>' + heading + '</h2><p>' + (volume ? pretty(now) + ' / ' : 'из ') + pretty(target) + ' ' + unit + '</p>';
}

function emptyMessage(message) {
  return '<p class="empty-message">' + message + '</p>';
}

function htmlText(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function foodValues(row) {
  return pretty(row.calories) + ' ккал' + (row.protein ? ' · ' + pretty(row.protein) + ' г белка' : '');
}

function renderPresets() {
  $('#preset-list').innerHTML = state.presets.length ? '<ul class="item-list">' + state.presets.map(row =>
    '<li class="item-row"><button type="button" class="button secondary preset-label" data-action="use-preset" data-id="'
    + row.id + '">' + icon('plus') + '<span>' + htmlText(row.name) + '<br><small>' + foodValues(row)
    + '</small></span></button><button type="button" class="button quiet square" aria-label="Удалить пресет" data-action="delete-preset" data-id="'
    + row.id + '">' + icon('trash') + '</button></li>').join('') + '</ul>'
    : emptyMessage('Сохраните блюда, которые часто добавляете.');
}

function renderSteps() {
  const count = state.steps[day] ?? 0;
  const goal = state.settings.stepGoal;
  $('#steps-summary').textContent = pretty(count) + ' / ' + pretty(goal) + ' шагов';
  $('#steps-progress').max = goal;
  $('#steps-progress').value = Math.min(count, goal);
}

function renderToday() {
  const rows = visibleSets(state);
  const setsToday = rows.filter(row => row.day === day);
  const sessions = new Set(setsToday.map(row => row.session)).size;
  $('#today-summary').textContent = sessions
    ? 'Тренировок сегодня: ' + sessions + ' · Подходов: ' + setsToday.length
    : 'Подходов сегодня пока нет.';
  $('#start-label').textContent = state.active ? 'Продолжить тренировку' : 'Начать тренировку';
  const food = state.nutrition.filter(row => row.day === day).sort((a, b) => b.at - a.at);
  const totals = food.reduce((sum, row) => ({ calories: sum.calories + row.calories,
    protein: sum.protein + row.protein }), { calories: 0, protein: 0 });
  const goal = state.profile ? targets(state.profile) : null;
  const groups = visibleGroups(state.profile);
  const weekly = aggregateWeek(rows, day);
  let weeklyTotal = 0;
  let weeklyTarget = 0;
  for (const [group] of groups) {
    const { low } = volumeGoal(state.profile, group);
    weeklyTotal += Math.min(weekly.get(group) ?? 0, low);
    weeklyTarget += low;
  }
  renderRing($('#calorie-ring'), { heading: 'Калории', now: totals.calories, target: goal?.calories ?? null, unit: 'ккал' });
  renderRing($('#volume-ring'), { heading: 'Объём за неделю', now: weeklyTotal, target: weeklyTarget,
    unit: 'подх.', volume: true });
  $('#protein-summary').textContent = 'Белок: ' + pretty(totals.protein) + (goal ? ' / ' + pretty(goal.protein) : '') + ' г';
  $('#nutrition-goals').hidden = !!goal;

  $('#nutrition-list').innerHTML = food.length ? '<ul class="item-list">' + food.map(row =>
    '<li class="item-row"><div><strong>' + (row.name ? htmlText(row.name) + ' · ' : '') + foodValues(row)
    + '</strong><small>' + timeLabel.format(row.at)
    + '</small></div><button type="button" class="button quiet square" data-action="delete-food" data-id="'
    + row.id + '" aria-label="Удалить запись о питании">' + icon('trash') + '</button></li>').join('') + '</ul>'
    : emptyMessage('Записей о питании сегодня пока нет.');
  const now = Date.now();
  const readiness = groups.map(([group, name]) => {
    const count = weekly.get(group) ?? 0;
    const goal = volumeGoal(state.profile, group);
    const [label, style, order] = recovery(rows, group, count, now, goal.low);
    return { name, count, label, style, order, priority: goal.low === 16 };
  }).sort((a, b) => a.order - b.order || Number(b.priority) - Number(a.priority) || a.count - b.count);
  $('#recovery-list').innerHTML = '<ul class="item-list">' + readiness.map(row =>
    '<li class="item-row"><div><strong>' + row.name + (row.priority ? ' <span class="badge priority">Приоритет</span>' : '')
    + '</strong><small>' + row.count + ' подх. за неделю</small>'
    + '</div><span class="badge ' + row.style + '">' + row.label + '</span></li>').join('') + '</ul>';
  renderPresets();
  renderSteps();
}

function updateGroupSelect(select, choice) {
  const groups = visibleGroups(state.profile);
  const options = groups.map(([group, name]) => '<option value="' + group + '">' + name + '</option>').join('');
  if (select.dataset.options !== options) {
    select.innerHTML = options;
    select.dataset.options = options;
  }
  if (groups.some(([group]) => group === choice)) select.value = choice;
}

function renderExerciseChoices(rows) {
  const select = $('#training-exercise');
  const exercises = exerciseCatalog(rows);
  const names = [...exercises].sort((a, b) => a[1].localeCompare(b[1], 'ru'));
  const optionsKey = JSON.stringify(names);
  const choice = drafts['set-form']?.exercise ?? select.value;
  if (select.dataset.options !== optionsKey) {
    select.replaceChildren(new Option('Новое упражнение', ''),
      ...names.map(([key, name]) => new Option(name, key)));
    select.dataset.options = optionsKey;
  }
  select.value = exercises.has(choice) ? choice : '';
  $('#exercise-name-field').hidden = !!select.value;
  $('#exercise-name').disabled = !!select.value;
}

function setLoad(row) {
  return pretty(row.weight) + ' кг × ' + row.reps + ' повт.';
}

function renderExerciseAdvice() {
  const key = $('#training-exercise').value || exerciseKey($('#exercise-name').value);
  const advice = $('#training-advice');
  advice.hidden = !key;
  if (!key) return;
  const last = lastSession(visibleSets(state).filter(row => row.session !== state.active?.id
    && exerciseKey(row.exercise) === key)).sort((a, b) => a.at - b.at);
  const suggested = progression(last);
  if (!suggested) {
    advice.textContent = 'Для этого упражнения пока нет завершённых тренировок.';
    return;
  }
  const { peak, tonnage, weight, reps, goalVolume, delta } = suggested;
  advice.innerHTML = '<strong>Последняя тренировка · ' + shortDay.format(dateFromDay(last.at(-1).day))
    + '</strong><p>' + last.map(setLoad).join(' · ') + '</p><p>Пиковый вес ' + pretty(peak)
    + ' кг · тоннаж ' + pretty(tonnage) + ' кг</p><p>Цель: ' + setLoad({ weight, reps })
    + ' · тоннаж ' + pretty(goalVolume) + ' кг (' + signed(delta) + ' кг)</p>';
}

function renderSets(container, rows, deletable = false) {
  if (!rows.length) {
    container.innerHTML = emptyMessage('Подходов пока нет.');
    return;
  }
  const list = document.createElement('ul');
  list.className = 'item-list';
  for (const row of rows) {
    const item = document.createElement('li');
    item.className = 'item-row';
    const details = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = exerciseName(row.exercise) || UNSPECIFIED_EXERCISE;
    const load = document.createElement('small');
    load.textContent = GROUP_NAMES.get(row.group) + ' · ' + setLoad(row) + ' · RIR ' + (row.rir === 3 ? '3+' : row.rir);
    details.append(name, load);
    item.append(details);
    if (deletable) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'button quiet square';
      remove.dataset.action = 'delete-set';
      remove.dataset.id = row.id;
      remove.setAttribute('aria-label', 'Удалить подход');
      remove.innerHTML = icon('trash');
      item.append(remove);
    }
    list.append(item);
  }
  container.replaceChildren(list);
}

function renderTraining() {
  const active = state.active;
  $('#training-empty').hidden = !!active;
  $('#training-active').hidden = !active;
  $('#training-summary').textContent = active ? 'Начало в ' + timeLabel.format(active.startedAt)
    : 'Подходы по мышечным группам и отдых между ними.';
  if (!active) return;

  const select = $('#training-group');
  updateGroupSelect(select, drafts['set-form']?.group || select.value);
  const rows = visibleSets(state);
  renderExerciseChoices(rows);
  renderExerciseAdvice();
  $('#training-plateau').hidden = !hasPlateau(completedGroupSessions(state, select.value));
  $('#record-badge').hidden = recordBadgeGroup !== select.value;
  const note = $('#group-note');
  const savedNote = state.notes[select.value] ?? '';
  if (note.value !== savedNote) note.value = savedNote;
  renderSets($('#sets-list'), rows.filter(row => row.session === active.id).sort((a, b) => b.at - a.at), true);
  renderTimer();
}

function renderTimer(seconds = timeLeft(state.active?.timerEnd ?? null)) {
  const running = state.active?.timerEnd != null;
  const text = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  if ($('#timer-value').textContent !== text) $('#timer-value').textContent = text;
  const caption = running ? 'Идёт отдых' : 'Запустится после подхода';
  if ($('#timer-caption').textContent !== caption) $('#timer-caption').textContent = caption;
  $('#cancel-timer').hidden = !running;
}

function renderCalendar(days) {
  const now = dateFromDay(day);
  const date = new Date(now.getFullYear(), now.getMonth() + calendarOffset, 1, 12);
  $('#calendar-month').textContent = dateLabel.format(date);
  $('#next-month').disabled = calendarOffset >= 0;
  const offset = (date.getDay() + 6) % 7;
  const thisMonth = date.getMonth();
  const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
  let cells = weekdays.map(name => '<span class="calendar-weekday" aria-hidden="true">' + name + '</span>').join('');
  cells += '<span aria-hidden="true"></span>'.repeat(offset);
  while (date.getMonth() === thisMonth) {
    const key = localDay(date);
    const active = days.has(key);
    cells += '<time class="calendar-day' + (active ? ' active' : '') + (key === day ? ' current' : '')
      + '" datetime="' + key + '"' + (key === day ? ' aria-current="date"' : '') + '><span aria-hidden="true">'
      + date.getDate() + '</span><span class="visually-hidden">' + accessibilityDay.format(date)
      + (active ? ', была тренировка' : '') + '</span></time>';
    date.setDate(date.getDate() + 1);
  }
  $('#calendar-grid').innerHTML = cells;
}

function chart(title, unit, values, minDay, maxDay, baseline = false) {
  const last = values.at(-1);
  const header = '<figure class="chart"><figcaption>' + title + (last ? '<small>' + pretty(last.value)
    + ' ' + unit + '</small>' : '') + '</figcaption>';
  if (!last) return header + emptyMessage('Нет записей за этот период.') + '</figure>';
  const all = values.map(point => point.value);
  let low = baseline ? 0 : Math.min(...all);
  let high = Math.max(...all);
  if (high === low) {
    high += Math.max(1, Math.abs(high) * .06);
    low = baseline ? 0 : Math.max(0, low - Math.max(1, Math.abs(low) * .06));
  }
  const dateSpan = dateFromDay(maxDay) - dateFromDay(minDay);
  const x = value => dateSpan > 0 ? 53 + (dateFromDay(value) - dateFromDay(minDay)) / dateSpan * 237 : 171.5;
  const y = value => (88 - (value - low) / (high - low) * 70).toFixed(2);
  const points = values.map(point => [x(point.day).toFixed(2), y(point.value)]);
  const grid = [high, (low + high) / 2, low].map(value =>
    '<path class="chart-gridline" d="M50 ' + y(value) + 'H296"/>'
    + '<text class="chart-label" x="0" y="' + (Number(y(value)) + 3) + '">' + pretty(value) + '</text>').join('');
  const circles = points.map(([px, py], index) => '<circle class="chart-point" cx="' + px + '" cy="' + py
    + '" r="3"><title>' + accessibilityDay.format(dateFromDay(values[index].day)) + ', '
    + pretty(values[index].value) + ' ' + unit + '</title></circle>').join('');
  const labels = '<text class="chart-label" x="50" y="106">' + shortDay.format(dateFromDay(minDay)) + '</text>'
    + (minDay === maxDay ? '' : '<text class="chart-label" text-anchor="end" x="296" y="106">'
      + shortDay.format(dateFromDay(maxDay)) + '</text>');
  return header + '<svg role="img" aria-label="' + title + ', значений ' + values.length
    + ', последнее ' + pretty(last.value) + ' ' + unit + '" viewBox="0 0 308 111">' + grid
    + '<polyline class="chart-line" points="' + points.map(point => point.join(',')).join(' ')
    + '"/>' + circles + labels + '</svg></figure>';
}

function pointsFrom(map) {
  return [...map.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([date, value]) => ({ day: date, value }));
}

function renderHistory(rows, days) {
  const select = $('#history-date');
  const dates = [...days].sort().reverse();
  const choice = days.has(select.value) ? select.value : dates[0];
  $('#history-date-field').hidden = !dates.length;
  select.replaceChildren(...dates.map(date => new Option(accessibilityDay.format(dateFromDay(date)), date)));
  if (choice) select.value = choice;
  renderSets($('#history-list'), rows.filter(row => row.day === choice).sort((a, b) => b.at - a.at));
}

function renderCheckIn() {
  $('[data-action="check-in"]').setAttribute('aria-expanded', String(checkInOpen));
  $('#check-in-result').hidden = !checkInOpen;
  if (!checkInOpen) return;
  const check = weeklyCheckIn(state, day);
  const summary = $('#check-in-summary');
  const why = $('#check-in-why');
  const explanation = $('#check-in-explanation');
  const apply = $('#check-in-apply');
  $('#check-in-profile').hidden = check.status !== 'profile';
  why.hidden = explanation.hidden = apply.hidden = true;
  if (check.status === 'profile') {
    summary.textContent = 'Для расчёта новой нормы заполните профиль.';
  } else if (check.status === 'insufficient') {
    summary.textContent = 'Для точной автокоррекции взвешивайтесь минимум 2–3 раза в неделю';
  } else {
    summary.textContent = 'Средний вес: ' + pretty(check.before) + ' → ' + pretty(check.after)
      + ' кг (' + signed(check.change) + '%).';
    why.hidden = explanation.hidden = false;
    const basis = 'Сравниваем средние за две недели, чтобы сгладить суточные колебания веса. ';
    if (check.locked) {
      explanation.textContent = basis + 'Следующее изменение доступно с ' + shortDay.format(dateFromDay(check.nextDate)) + '.';
    } else if (!check.canApply) {
      explanation.textContent = basis + 'Пересчитайте исходную цель в профиле перед новой коррекцией.';
    } else if (check.delta) {
      const direction = check.delta < 0 ? 'Снижение оказалось меньше 0,25%.' : 'Рост оказался меньше 0,15%.';
      explanation.textContent = basis + direction + ' Предлагаем ' + signed(check.delta)
        + ' ккал: новая цель ' + pretty(targets(state.profile).calories + check.delta) + ' ккал в день.';
      apply.hidden = false;
    } else {
      explanation.textContent = basis + 'По цели и динамике веса менять норму на этой неделе не требуется.';
    }
  }
}

function renderComposition() {
  const trend = compositionTrend(state, day);
  const container = $('#composition-result');
  if (!trend) {
    container.innerHTML = '<p>Для сравнения нужны взвешивания и записанный тоннаж в обеих частях периода.</p>';
    return;
  }
  container.innerHTML = '<h3>' + trend.status + '</h3><p>За ' + trend.days + ' дн.: вес '
    + signed(trend.change) + '% в неделю · тоннаж ' + signed(trend.tonnageChange)
    + '% между периодами.</p><p>Статус отражает совместную динамику веса и нагрузки. Состав тела этими данными не измеряется.</p>';
}

function renderProgress() {
  const rows = visibleSets(state);
  const days = new Set(rows.map(row => row.day));
  const streak = countStreak(days, day);
  const start = weekStart(day);
  $('#progress-summary').textContent = 'Серия: ' + streak + ' дн. · Неделя с ' + shortDay.format(dateFromDay(start));
  renderCalendar(days);
  renderHistory(rows, days);
  renderCheckIn();
  renderComposition();
  const weekly = aggregateWeek(rows, day);
  const groups = visibleGroups(state.profile);
  $('#weekly-list').innerHTML = '<div class="weekly">' + groups.map(([group, name]) => {
    const count = weekly.get(group) ?? 0;
    const { low, high } = volumeGoal(state.profile, group);
    const band = count < low ? 'low' : count > high ? 'high' : '';
    return '<div class="weekly-line"><div class="weekly-label"><strong>' + name
      + (low === 16 ? ' <span class="badge priority">Приоритет</span>' : '') + '</strong>'
      + '<span class="badge ' + band + '">' + count + ' подх. · цель ' + low + '–' + high + '</span></div>'
      + '<div class="weekly-rail" aria-hidden="true" style="--goal-start:' + low / high * 100
      + '%"><span class="weekly-fill ' + band + '" style="width:'
      + Math.min(100, count / high * 100) + '%"></span></div></div>';
  }).join('') + '</div>';

  const select = $('#chart-group');
  updateGroupSelect(select, drafts.chartGroup || select.value);
  const minDay = shiftDay(day, -29);
  const inRange = row => row.day >= minDay && row.day <= day;
  const peak = new Map();
  const tonnage = new Map();
  for (const row of rows.filter(row => row.group === select.value && inRange(row))) {
    peak.set(row.day, Math.max(peak.get(row.day) ?? 0, row.weight));
    tonnage.set(row.day, (tonnage.get(row.day) ?? 0) + row.weight * row.reps);
  }
  const weight = new Map();
  for (const row of state.weights.filter(inRange).sort((a, b) => a.at - b.at)) {
    weight.set(row.day, row.weight);
  }
  const food = new Map();
  for (const row of state.nutrition.filter(inRange)) {
    food.set(row.day, (food.get(row.day) ?? 0) + row.calories);
  }
  $('#strength-charts').innerHTML = chart('Пиковый вес', 'кг', pointsFrom(peak), minDay, day)
    + chart('Тоннаж', 'кг', pointsFrom(tonnage), minDay, day, true);
  $('#body-charts').innerHTML = chart('Вес тела', 'кг', pointsFrom(weight), minDay, day)
    + chart('Калории', 'ккал', pointsFrom(food), minDay, day, true);
}

function renderProfile() {
  const goal = state.profile ? targets(state.profile) : null;
  $('#profile-summary').textContent = goal ? 'Цели, настройки и резервная копия.'
    : 'Заполните профиль, чтобы рассчитать цели по калориям и белку.';
  $('#profile-targets').hidden = !goal;
  $('#profile-targets').innerHTML = goal ? '<div class="card target-card"><p>Калории в день</p><strong>'
    + pretty(goal.calories) + ' ккал</strong></div><div class="card target-card"><p>Белок в день</p><strong>'
    + pretty(goal.protein) + ' г</strong></div>' : '';
  for (const radio of document.querySelectorAll('[name="theme"]')) radio.checked = radio.value === state.settings.theme;
  $('#sound').checked = state.settings.sound;
  fillForm($('#step-goal-form'), { goal: state.settings.stepGoal, ...drafts['step-goal-form'] });
  const adjustment = state.profile?.calorieAdjustment ?? 0;
  $('#adaptation-controls').hidden = !adjustment;
  $('#adaptation-summary').textContent = 'Адаптация нормы: ' + signed(adjustment) + ' ккал в день';
}

function updatePriorityOptions(form) {
  const active = new Set(visibleGroups({ focus: form.elements.focus.value }).map(([group]) => group));
  const options = [...form.querySelectorAll('[data-priority]')];
  const count = options.filter(input => active.has(input.dataset.priority) && input.checked).length;
  for (const input of options) {
    const visible = active.has(input.dataset.priority);
    input.parentElement.hidden = !visible;
    input.disabled = !visible || (count >= 2 && !input.checked);
  }
}

function refreshProfileForm() {
  const form = $('#profile-fields').content.firstElementChild.cloneNode(true);
  form.id = 'profile-data';
  if (!state.profile) form.querySelector('button').textContent = 'Сохранить и рассчитать цели';
  form.querySelector('.priority-options').innerHTML = GROUPS.map(([group, name]) =>
    '<label class="priority-option"><input type="checkbox" name="priority-' + group
    + '" data-priority="' + group + '"><span>' + name + '</span></label>').join('');
  $('#profile-form').replaceChildren(form);
  fillForm(form, state.profile || {});
  for (const group of state.profile?.priorities ?? []) form.elements.namedItem('priority-' + group).checked = true;
  fillForm(form, drafts[form.id] || {});
  updatePriorityOptions(form);
}

function saveProfile(form) {
  const fields = Object.fromEntries(new FormData(form));
  const priorities = visibleGroups({ focus: fields.focus }).map(([group]) => group)
    .filter(group => Object.hasOwn(fields, 'priority-' + group));
  const profile = { sex: fields.sex, age: numeric(fields.age), height: numeric(fields.height), weight: numeric(fields.weight),
    activity: fields.activity, goal: fields.goal, focus: fields.focus, priorities };
  if (priorities.length > 2) {
    formError(form, 'Выберите не более двух приоритетных групп.');
    return;
  }
  if (!validProfile(profile)) {
    formError(form, 'Выберите пол и проверьте значения: возраст 18–120 лет, рост 80–250 см, вес 25–400 кг.');
    return;
  }
  const first = !state.profile;
  const now = Date.now();
  if (!commit(latest => {
    const changed = latest.profile?.weight !== profile.weight;
    const weights = changed ? [...latest.weights, { ...entry(now), weight: profile.weight }] : latest.weights;
    return { ...latest, profile: { ...latest.profile, ...profile,
      calorieAdjustment: latest.profile?.calorieAdjustment ?? 0 }, weights };
  })) return;

  clearDraft(form);
  refreshProfileForm();
  if (first) show('today', true);
  else render();
  toast(first ? 'Профиль готов' : 'Профиль сохранён');
}

function addNutrition(calories, protein, name) {
  if (!validFood({ calories, protein })) return false;
  const row = { ...entry(Date.now()), calories, protein };
  if (name) row.name = name;
  if (!commit(latest => ({ ...latest, nutrition: [...latest.nutrition, row] }))) return false;
  syncDay();
  renderToday();
  toast('Запись добавлена');
  return true;
}

function submitNutrition(form) {
  const { calories, protein } = Object.fromEntries(new FormData(form));
  const kcal = numeric(calories);
  const grams = protein.trim() ? numeric(protein) : 0;
  if (!validFood({ calories: kcal, protein: grams })) {
    formError(form, 'Введите целое число калорий (0–20 000) и, если нужно, белок (0–1000 г).');
    return;
  }
  if (addNutrition(kcal, grams)) {
    form.reset();
    clearDraft(form);
    formError(form);
  }
}

function savePreset(form) {
  const fields = Object.fromEntries(new FormData(form));
  const preset = { ...entry(Date.now()), name: fields.name.trim(), calories: numeric(fields.calories),
    protein: fields.protein.trim() ? numeric(fields.protein) : 0 };
  if (!validFoodName(preset.name) || !validFood(preset)) {
    formError(form, 'Введите название, целое число калорий и, если нужно, количество белка.');
    return;
  }
  if (!commit(latest => ({ ...latest, presets: [...latest.presets, preset] }))) return;
  form.reset();
  clearDraft(form);
  $('#preset-details').open = false;
  $('#preset-details summary').focus();
  renderPresets();
  toast('Пресет сохранён');
}

function recordSteps(value, increment = false) {
  const date = localDay();
  if (!numberIn(value, 0, MAX_STEPS, true)) return false;
  const saved = commit(latest => {
    const steps = increment ? (latest.steps[date] ?? 0) + value : value;
    if (steps > MAX_STEPS) return null;
    return { ...latest, steps: { ...latest.steps, [date]: steps } };
  });
  if (saved) {
    syncDay();
    renderSteps();
  }
  return saved;
}

function submitSteps(form) {
  const value = numeric(form.elements.steps.value);
  if (!numberIn(value, 0, MAX_STEPS, true)) {
    formError(form, 'Введите целое число шагов за сегодня.');
    return;
  }
  if (!recordSteps(value)) return;
  form.reset();
  clearDraft(form);
  toast('Шаги записаны');
}

function saveStepGoal(form) {
  const stepGoal = numeric(form.elements.goal.value);
  if (!numberIn(stepGoal, 1, MAX_STEPS, true)) {
    formError(form, 'Введите дневную цель целым числом больше нуля.');
    return;
  }
  if (!commit(latest => ({ ...latest, settings: { ...latest.settings, stepGoal } }))) return;
  clearDraft(form);
  renderProfile();
  toast('Цель по шагам сохранена');
}

function saveWeighIn(form) {
  const weight = numeric(form.elements.weight.value);
  if (!numberIn(weight, 25, 400)) {
    formError(form, 'Введите вес от 25 до 400 кг.');
    return;
  }
  if (!commit(latest => ({ ...latest, weights: [...latest.weights, { ...entry(Date.now()), weight }] }))) return;
  form.reset();
  clearDraft(form);
  syncDay();
  renderProgress();
  toast('Вес записан');
}

function applyCheckIn() {
  const date = localDay();
  if (!commit(latest => {
    const check = weeklyCheckIn(latest, date);
    if (check.status !== 'ready' || check.locked || !check.delta || !check.canApply) return null;
    return { ...latest, lastCheckIn: date, profile: { ...latest.profile,
      calorieAdjustment: latest.profile.calorieAdjustment + check.delta } };
  })) return;
  syncDay();
  renderCheckIn();
  toast('Новая норма: ' + pretty(targets(state.profile).calories) + ' ккал в день');
}

function startTraining() {
  if (!state.active && !commit(latest => latest.active ? latest : ({
    ...latest, active: { id: id(), startedAt: Date.now(), timerEnd: null },
  }))) return;
  show('training', true);
  updateWakeLock();
}

function finishTraining() {
  const session = state.active?.id;
  if (!session || !commit(latest => latest.active?.id === session ? { ...latest, active: null } : null)) return;
  pendingBeep = false;
  recordBadgeGroup = null;
  updateWakeLock();
  show('today', true);
  toast('Тренировка завершена');
}

function saveSet(form) {
  if (!state.active) return;
  const fields = Object.fromEntries(new FormData(form));
  const weight = numeric(fields.weight);
  const reps = numeric(fields.reps);
  const rir = numeric(fields.rir);
  const exercises = exerciseCatalog(visibleSets(state));
  const name = fields.exercise ? exercises.get(fields.exercise) : exerciseName(fields.exerciseName);
  if (!name || name.length > MAX_EXERCISE_LENGTH) {
    formError(form, 'Выберите упражнение или введите название до 80 символов.');
    $('#exercise-name').disabled ? $('#training-exercise').focus() : $('#exercise-name').focus();
    return;
  }
  if (!numberIn(weight, 0, 1000) || !numberIn(reps, 1, 200, true) || !numberIn(rir, 0, 3, true)
      || !visibleGroups(state.profile).some(([group]) => group === fields.group)) {
    formError(form, 'Проверьте вес (0–1000 кг), повторения (1–200) и запас повторений.');
    return;
  }
  const session = state.active.id;
  const now = Date.now();
  const key = exerciseKey(name);
  let newRecord = false;
  if (!commit(latest => {
    if (latest.active?.id !== session || !visibleGroups(latest.profile).some(([group]) => group === fields.group)) return null;
    const exercise = exerciseCatalog(visibleSets(latest)).get(key) || name;
    const row = { ...entry(now), session, group: fields.group, exercise, weight, reps, rir };
    newRecord = beatsGroupRecord(latest, row);
    return { ...latest, sets: [...latest.sets, row], active: { ...latest.active, timerEnd: now + restSeconds(reps) * 1000 } };
  })) return;
  if (newRecord) recordBadgeGroup = fields.group;
  pendingBeep = false;
  $('#exercise-name').value = '';
  drafts[form.id] = { ...fields, exercise: key, exerciseName: '' };
  persistDrafts();
  formError(form);
  syncDay();
  renderTraining();
  if (newRecord && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    $('#record-badge').animate([{ opacity: .2, transform: 'scale(.94)' }, { opacity: 1, transform: 'scale(1)' }],
      { duration: 230, easing: 'ease-out' });
  }
  toast(newRecord ? '🏆 Новый рекорд (PR)!' : 'Подход записан');
}

function setTimer(seconds) {
  const session = state.active?.id;
  const end = seconds === null ? null : Date.now() + seconds * 1000;
  if (session && commit(latest => latest.active?.id === session
    ? { ...latest, active: { ...latest.active, timerEnd: end } } : null)) {
    pendingBeep = false;
    renderTimer();
  }
}

function tryBeep() {
  if (!pendingBeep || !state.settings.sound || audioContext?.state !== 'running' || document.hidden) return;
  pendingBeep = false;
  const start = audioContext.currentTime;
  const tone = audioContext.createOscillator();
  const volume = audioContext.createGain();
  tone.type = 'sine';
  tone.frequency.setValueAtTime(660, start);
  tone.frequency.setValueAtTime(880, start + .15);
  volume.gain.setValueAtTime(.0001, start);
  volume.gain.exponentialRampToValueAtTime(.18, start + .04);
  volume.gain.exponentialRampToValueAtTime(.0001, start + .34);
  tone.connect(volume).connect(audioContext.destination);
  tone.start(start);
  tone.stop(start + .35);
}

function unlockAudio(fromGesture = false) {
  if (!state.settings.sound) return;
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (!Audio) return;
  try {
    if (!audioContext && fromGesture) audioContext = new Audio();
    if (audioContext?.state === 'running') tryBeep();
    else if (audioContext && (fromGesture || pendingBeep)) audioContext.resume().then(tryBeep).catch(() => {});
  } catch {}
}

function syncDay() {
  const current = localDay();
  if (day === current) return;
  day = current;
  render();
}

function tick() {
  syncDay();
  const active = state.active;
  const end = active?.timerEnd;
  if (end == null) return;
  const seconds = timeLeft(end);
  if (tab === 'training') renderTimer(seconds);
  if (seconds > 0) return;
  if (commit(latest => latest.active?.id === active.id && latest.active.timerEnd === end
    ? { ...latest, active: { ...latest.active, timerEnd: null } } : null)) {
    if (tab === 'training') renderTimer();
    pendingBeep = state.settings.sound;
    unlockAudio();
    toast('Отдых завершён');
  }
}

function updateWakeLock() {
  if (!navigator.wakeLock?.request) return;
  if (!state.active || document.hidden) {
    if (wakeLock && !wakeLock.released) wakeLock.release().catch(() => {});
    return;
  }
  if ((wakeLock && !wakeLock.released) || wakeRequest) return;
  wakeRequest = navigator.wakeLock.request('screen').then(lock => {
    wakeLock = lock;
    if (!state.active || document.hidden) return lock.release();
  }).catch(() => {}).finally(() => { wakeRequest = null; });
}

function exportData() {
  const backup = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const href = URL.createObjectURL(backup);
  const link = document.createElement('a');
  link.href = href;
  link.download = 'plus-fit-' + localDay() + '.json';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 15000);
}

async function prepareImport(file) {
  if (!file) return;
  try {
    if (file.size > 5 * 1024 * 1024) throw new Error();
    const candidate = stateWithDefaults(JSON.parse(await file.text()));
    const dialog = $('#import-confirm');
    if (typeof dialog.showModal === 'function') {
      importedState = candidate;
      dialog.returnValue = 'cancel';
      if (!dialog.open) dialog.showModal();
    } else if (window.confirm('Заменить текущие данные записями из файла?')) {
      applyImport(candidate);
    }
  } catch {
    toast('Не удалось импортировать. Выберите действительную копию Plus Fit в JSON.');
  }
}

function applyImport(candidate) {
  if (!commit(() => candidate, true)) return;
  drafts = {};
  persistDrafts();
  pendingBeep = false;
  recordBadgeGroup = null;
  checkInOpen = false;
  calendarOffset = 0;
  for (const form of document.querySelectorAll('main form')) form.reset();
  refreshProfileForm();
  setTheme();
  show('today', true);
  tick();
  updateWakeLock();
  toast('Данные восстановлены');
}

function installAppleIcon() {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 180;
    const context = canvas.getContext('2d');
    if (!context) return;
    context.fillStyle = '#29345e';
    context.fillRect(0, 0, 180, 180);
    context.strokeStyle = '#deff68';
    context.lineWidth = 18;
    context.lineCap = 'round';
    context.beginPath();
    context.moveTo(64, 90);
    context.lineTo(116, 90);
    context.moveTo(90, 64);
    context.lineTo(90, 116);
    context.stroke();
    $('link[rel="apple-touch-icon"]').href = canvas.toDataURL('image/png');
  } catch {}
}

function checkRelease(force = false) {
  const now = Date.now();
  if (!registration || !navigator.onLine || (!force && now - lastUpdateCheck < 30000)) return;
  lastUpdateCheck = now;
  registration.update().catch(() => {});
}

function registerWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    persistDrafts();
    window.location.reload();
  });
  navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' }).then(worker => {
    registration = worker;
    checkRelease(true);
  }).catch(() => {});
}

function onStorage(event) {
  if (event.key !== STORAGE_KEY && event.key !== null) return;
  try {
    const latest = event.newValue ? stateWithDefaults(JSON.parse(event.newValue)) : emptyState();
    const profileChanged = JSON.stringify(latest.profile) !== JSON.stringify(state.profile);
    state = latest;
    storageDamaged = false;
    reportStorage();
    setTheme();
    if (profileChanged) refreshProfileForm();
    render();
    updateWakeLock();
  } catch {}
}

function onClick(event) {
  const button = event.target.closest('button');
  if (!button) return;
  if (TABS.includes(button.dataset.tab)) {
    if (tab !== button.dataset.tab) show(button.dataset.tab, true);
    return;
  }
  const { action, value, id: recordId } = button.dataset;
  switch (action) {
    case 'start': startTraining(); break;
    case 'finish': finishTraining(); break;
    case 'nutrition-goals': show('profile', true); break;
    case 'calories': addNutrition(Number(value), 0); break;
    case 'use-preset': {
      const preset = state.presets.find(row => row.id === recordId);
      if (preset) addNutrition(preset.calories, preset.protein, preset.name);
      break;
    }
    case 'delete-preset':
      if (commit(latest => ({ ...latest, presets: latest.presets.filter(row => row.id !== recordId) }))) {
        renderPresets();
        toast('Пресет удалён');
      }
      break;
    case 'add-steps':
      if (!recordSteps(Number(value), true)) formError($('#steps-form'), 'Общее число шагов должно быть не больше 999 999.');
      else formError($('#steps-form'));
      break;
    case 'check-in':
      checkInOpen = !checkInOpen;
      renderCheckIn();
      break;
    case 'apply-check-in': applyCheckIn(); break;
    case 'reset-adjustment':
      if (commit(latest => latest.profile ? { ...latest, profile: { ...latest.profile, calorieAdjustment: 0 } } : null)) {
        renderProfile();
        toast('Адаптация сброшена');
      }
      break;
    case 'delete-food':
      if (commit(latest => ({ ...latest, nutrition: latest.nutrition.filter(row => row.id !== recordId) }))) {
        renderToday();
        toast('Запись удалена');
      }
      break;
    case 'delete-set':
      if (commit(latest => latest.active ? { ...latest, sets: latest.sets.filter(row =>
        row.id !== recordId || row.session !== latest.active.id) } : null)) {
        recordBadgeGroup = null;
        renderTraining();
        toast('Подход удалён');
      }
      break;
    case 'weight': {
      const field = $('#set-weight');
      const weight = numeric(field.value);
      field.value = Math.max(0, Math.min(1000, Math.round(((Number.isFinite(weight) ? weight : 0) + Number(value)) * 100) / 100));
      saveDraft(field.form);
      break;
    }
    case 'timer': setTimer(Number(value)); break;
    case 'cancel-timer': setTimer(null); break;
    case 'calendar':
      calendarOffset = Math.min(0, calendarOffset + Number(value));
      renderProgress();
      break;
    case 'export': exportData(); break;
    case 'import': $('#import-file').click(); break;
  }
}

function onChange(event) {
  const field = event.target;
  if (field.id === 'import-file') {
    const file = field.files[0];
    field.value = '';
    void prepareImport(file);
  } else if (field.id === 'chart-group') {
    drafts.chartGroup = field.value;
    persistDrafts();
    renderProgress();
  } else if (field.id === 'history-date') {
    renderSets($('#history-list'), visibleSets(state).filter(row => row.day === field.value).sort((a, b) => b.at - a.at));
  } else if (field.id === 'training-group' || field.id === 'training-exercise') {
    saveDraft(field.form);
    renderTraining();
  } else if (field.form?.id === 'profile-data' && (field.name === 'focus' || field.dataset.priority)) {
    updatePriorityOptions(field.form);
    saveDraft(field.form);
  } else if (field.name === 'theme' || field.id === 'sound') {
    const settings = field.name === 'theme' ? { theme: field.value } : { sound: field.checked };
    if (commit(latest => ({ ...latest, settings: { ...latest.settings, ...settings } }))) {
      setTheme();
      if (!state.settings.sound) pendingBeep = false;
      else if (field.id === 'sound') unlockAudio(true);
    }
    renderProfile();
  }
}

function onSubmit(event) {
  const form = event.target;
  if (form.method === 'dialog') return;
  event.preventDefault();
  unlockAudio(true);
  formError(form);
  if (form.classList.contains('profile-form')) saveProfile(form);
  else if (form.id === 'nutrition-form') submitNutrition(form);
  else if (form.id === 'set-form') saveSet(form);
  else if (form.id === 'preset-form') savePreset(form);
  else if (form.id === 'steps-form') submitSteps(form);
  else if (form.id === 'step-goal-form') saveStepGoal(form);
  else if (form.id === 'weigh-in-form') saveWeighIn(form);
}

function becameVisible() {
  if (document.hidden) {
    updateWakeLock();
    return;
  }
  tick();
  unlockAudio();
  updateWakeLock();
  checkRelease();
  render();
}

loadState();
loadDrafts();
refreshProfileForm();
setTheme();
fillForm($('#nutrition-form'), drafts['nutrition-form'] || {});
for (const formId of ['preset-form', 'steps-form', 'weigh-in-form']) fillForm($('#' + formId), drafts[formId] || {});
updateGroupSelect($('#training-group'), drafts['set-form']?.group);
fillForm($('#set-form'), drafts['set-form'] || {});
installAppleIcon();
show(tab);
tick();
updateWakeLock();
registerWorker();

document.addEventListener('click', onClick);
document.addEventListener('change', onChange);
document.addEventListener('submit', onSubmit);
document.addEventListener('input', ({ target }) => {
  if (target.form?.id) saveDraft(target.form);
  if (target.id === 'exercise-name') renderExerciseAdvice();
  if (target.id === 'group-note' && state.active) {
    const group = $('#training-group').value;
    const note = target.value.slice(0, MAX_NOTE_LENGTH);
    if (GROUP_NAMES.has(group)) commit(latest => ({ ...latest, notes: { ...latest.notes, [group]: note } }));
  }
});
document.addEventListener('pointerdown', () => unlockAudio(true), { passive: true });
document.addEventListener('keydown', () => unlockAudio(true));
document.addEventListener('visibilitychange', becameVisible);
window.addEventListener('pageshow', becameVisible);
window.addEventListener('online', () => checkRelease(true));
window.addEventListener('storage', onStorage);
themeMedia.addEventListener('change', setTheme);
$('#import-confirm').addEventListener('close', event => {
  if (event.target.returnValue === 'replace' && importedState) applyImport(importedState);
  importedState = undefined;
});
setInterval(() => { if (!document.hidden) tick(); }, 500);
