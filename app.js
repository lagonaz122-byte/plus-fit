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

function emptyState() {
  return { version: 1, profile: null, nutrition: [], sets: [], weights: [], active: null,
    settings: { theme: 'auto', sound: true } };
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
    && ['upper', 'whole'].includes(profile.focus) && basalMetabolism(profile) > 0;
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

function validState(data) {
  if (!data || data.version !== 1 || (data.profile !== null && !validProfile(data.profile))) return false;
  const { nutrition, sets, weights, active, settings } = data;
  return settings && THEMES.includes(settings.theme) && typeof settings.sound === 'boolean'
    && validEntries(nutrition, row => numberIn(row.calories, 0, 20000, true)
      && numberIn(row.protein, 0, 1000) && row.calories + row.protein > 0)
    && validEntries(sets, row => validId(row.session) && GROUP_NAMES.has(row.group)
      && numberIn(row.weight, 0, 1000) && numberIn(row.reps, 1, 200, true) && numberIn(row.rir, 0, 3, true))
    && validEntries(weights, row => numberIn(row.weight, 25, 400))
    && (active === null || (active && validId(active.id) && validTimestamp(active.startedAt)
      && (active.timerEnd === null || validTimestamp(active.timerEnd))));
}

function basalMetabolism(profile) {
  const offset = profile.sex === 'male' ? 5 : -161;
  return 10 * profile.weight + 6.25 * profile.height - 5 * profile.age + offset;
}

function targets(profile) {
  return { calories: Math.round(basalMetabolism(profile) * ACTIVITY[profile.activity] * GOAL[profile.goal]),
    protein: Math.round(profile.weight * 1.8) };
}

function visibleGroups(profile) {
  return profile.focus === 'upper' ? GROUPS.filter(([id]) => id !== 'legs') : GROUPS;
}

function visibleSets(data) {
  return data.profile.focus === 'upper' ? data.sets.filter(row => row.group !== 'legs') : data.sets;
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

function lastSession(rows, group, excludedSession = null) {
  const eligible = rows.filter(row => row.group === group && row.session !== excludedSession);
  const last = eligible.reduce((latest, row) => latest === null || row.at >= latest.at ? row : latest, null);
  return last ? eligible.filter(row => row.session === last.session) : [];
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

function recovery(rows, group, weekly, now) {
  const recent = lastSession(rows, group);
  const last = recent.reduce((latest, row) => Math.max(latest, row.at), 0);
  const recentlyTrained = recent.length && now - last <
    (recent.length < 4 ? 24 : recent.length < 8 ? 48 : 72) * HOUR;
  if (recentlyTrained) return ['Восстанавливается', 'wait', 2];
  return weekly < 10 ? ['Нужен стимул', 'ready', 0] : ['Восстановлена', 'recovered', 1];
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
    const stored = JSON.parse(raw);
    if (!validState(stored)) throw new Error();
    state = stored;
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
    const latest = raw ? JSON.parse(raw) : state;
    if (!replacing && !validState(latest)) throw new Error();
    const next = change(latest);
    if (!next) return false;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    state = next;
    storageDamaged = false;
    reportStorage();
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
  drafts[formId(form)] = Object.fromEntries(new FormData(form));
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
  tab = state.profile ? next : 'onboarding';
  drafts.tab = tab;
  persistDrafts();
  for (const section of document.querySelectorAll('.screen')) section.hidden = section.id !== 'screen-' + tab;
  $('#tabbar').hidden = !state.profile;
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
  const goal = targets(state.profile);
  const groups = visibleGroups(state.profile);
  const weekly = aggregateWeek(rows, day);
  const weeklyTotal = groups.reduce((sum, [group]) => sum + Math.min(weekly.get(group) ?? 0, 10), 0);
  renderRing($('#calorie-ring'), { heading: 'Калории', now: totals.calories, target: goal.calories, unit: 'ккал' });
  renderRing($('#volume-ring'), { heading: 'Объём за неделю', now: weeklyTotal, target: groups.length * 10,
    unit: 'подх.', volume: true });
  $('#protein-summary').textContent = 'Белок: ' + pretty(totals.protein) + ' / ' + pretty(goal.protein) + ' г';

  $('#nutrition-list').innerHTML = food.length ? '<ul class="item-list">' + food.map(row =>
    '<li class="item-row"><div><strong>' + pretty(row.calories) + ' ккал'
    + (row.protein ? ' · ' + pretty(row.protein) + ' г белка' : '') + '</strong><small>' + timeLabel.format(row.at)
    + '</small></div><button type="button" class="button quiet square" data-action="delete-food" data-id="'
    + row.id + '" aria-label="Удалить запись о питании">' + icon('trash') + '</button></li>').join('') + '</ul>'
    : emptyMessage('Записей о питании сегодня пока нет.');
  const now = Date.now();
  const readiness = groups.map(([group, name]) => {
    const count = weekly.get(group) ?? 0;
    const [label, style, order] = recovery(rows, group, count, now);
    return { name, count, label, style, order };
  }).sort((a, b) => a.order - b.order || a.count - b.count);
  $('#recovery-list').innerHTML = '<ul class="item-list">' + readiness.map(row =>
    '<li class="item-row"><div><strong>' + row.name + '</strong><small>' + row.count + ' подх. за неделю</small>'
    + '</div><span class="badge ' + row.style + '">' + row.label + '</span></li>').join('') + '</ul>';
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

function renderTraining() {
  const active = state.active;
  $('#training-empty').hidden = !!active;
  $('#training-active').hidden = !active;
  $('#training-summary').textContent = active ? 'Начало в ' + timeLabel.format(active.startedAt)
    : 'Подходы по мышечным группам и отдых между ними.';
  if (!active) return;

  const select = $('#training-group');
  updateGroupSelect(select, drafts['set-form']?.group || select.value);
  const suggested = progression(lastSession(visibleSets(state), select.value, active.id));
  const advice = $('#training-advice');
  if (suggested) {
    const { peak, tonnage, weight, reps, goalVolume, delta, action } = suggested;
    const adviceText = action === 'raise' ? 'Новый цикл с большим весом'
      : action === 'reps' ? 'Добавьте одно повторение при том же весе' : 'Повторите прошлую нагрузку';
    advice.innerHTML = '<strong>' + adviceText + '</strong><p>Прошлая сессия: пик ' + pretty(peak)
      + ' кг · тоннаж ' + pretty(tonnage) + ' кг</p><p>Цель: ' + pretty(weight) + ' кг × ' + reps
      + ' повт. · тоннаж ' + pretty(goalVolume) + ' кг (' + signed(delta) + ' кг)</p>';
  } else {
    advice.textContent = 'Запишите первый рабочий подход. Цель появится после завершённой тренировки по этой группе.';
  }
  const rows = visibleSets(state).filter(row => row.session === active.id).sort((a, b) => b.at - a.at);
  $('#sets-list').innerHTML = rows.length ? '<ul class="item-list">' + rows.map(row =>
    '<li class="item-row"><div><strong>' + GROUP_NAMES.get(row.group) + '</strong><small>'
    + pretty(row.weight) + ' кг × ' + row.reps + ' · RIR ' + (row.rir === 3 ? '3+' : row.rir)
    + '</small></div><button type="button" class="button quiet square" data-action="delete-set" data-id="'
    + row.id + '" aria-label="Удалить подход">' + icon('trash') + '</button></li>').join('') + '</ul>'
    : emptyMessage('Подходов пока нет.');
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

function renderProgress() {
  const rows = visibleSets(state);
  const days = new Set(rows.map(row => row.day));
  const streak = countStreak(days, day);
  const start = weekStart(day);
  $('#progress-summary').textContent = 'Серия: ' + streak + ' дн. · Неделя с ' + shortDay.format(dateFromDay(start));
  renderCalendar(days);
  const weekly = aggregateWeek(rows, day);
  const groups = visibleGroups(state.profile);
  $('#weekly-list').innerHTML = '<div class="weekly">' + groups.map(([group, name]) => {
    const count = weekly.get(group) ?? 0;
    const band = count < 10 ? 'low' : count > 20 ? 'high' : '';
    const description = band === 'low' ? 'Ниже ориентира' : band === 'high' ? 'Выше ориентира' : 'В диапазоне';
    return '<div class="weekly-line"><div class="weekly-label"><strong>' + name + '</strong>'
      + '<span class="badge ' + band + '">' + count + ' подх. · ' + description + '</span></div>'
      + '<div class="weekly-rail" aria-hidden="true"><span class="weekly-fill ' + band + '" style="width:'
      + Math.min(100, count * 4) + '%"></span></div></div>';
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
  const goal = targets(state.profile);
  $('#profile-targets').innerHTML = '<div class="card target-card"><p>Калории в день</p><strong>'
    + pretty(goal.calories) + ' ккал</strong></div><div class="card target-card"><p>Белок в день</p><strong>'
    + pretty(goal.protein) + ' г</strong></div>';
  for (const radio of document.querySelectorAll('[name="theme"]')) radio.checked = radio.value === state.settings.theme;
  $('#sound').checked = state.settings.sound;
}

function makeProfileForm(container, name) {
  const form = $('#profile-fields').content.firstElementChild.cloneNode(true);
  form.id = name;
  if (name === 'onboarding-data') form.querySelector('button').textContent = 'Начать пользоваться';
  container.replaceChildren(form);
  fillForm(form, state.profile || {});
  fillForm(form, drafts[name] || {});
  return form;
}

function refreshProfileForms() {
  makeProfileForm($('#onboarding-form'), 'onboarding-data');
  makeProfileForm($('#profile-form'), 'profile-data');
}

function saveProfile(form) {
  const fields = Object.fromEntries(new FormData(form));
  const profile = { ...fields, age: numeric(fields.age), height: numeric(fields.height), weight: numeric(fields.weight) };
  if (!validProfile(profile)) {
    formError(form, 'Выберите пол и проверьте значения: возраст 18–120 лет, рост 80–250 см, вес 25–400 кг.');
    return;
  }
  const first = !state.profile;
  const now = Date.now();
  if (!commit(latest => {
    const changed = latest.profile?.weight !== profile.weight;
    const weights = changed ? [...latest.weights, { ...entry(now), weight: profile.weight }] : latest.weights;
    return { ...latest, profile, weights };
  })) return;

  requestPersistence();
  clearDraft(form);
  refreshProfileForms();
  if (first) show('today', true);
  else render();
  toast(first ? 'Профиль готов' : 'Профиль сохранён');
}

function addNutrition(calories, protein) {
  if (!numberIn(calories, 0, 20000, true) || !numberIn(protein, 0, 1000) || calories + protein === 0) return false;
  const row = { ...entry(Date.now()), calories, protein };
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
  if (!numberIn(kcal, 0, 20000, true) || !numberIn(grams, 0, 1000) || kcal + grams === 0) {
    formError(form, 'Введите целое число калорий (0–20 000) и, если нужно, белок (0–1000 г).');
    return;
  }
  if (addNutrition(kcal, grams)) {
    form.reset();
    clearDraft(form);
    formError(form);
  }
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
  if (!numberIn(weight, 0, 1000) || !numberIn(reps, 1, 200, true) || !numberIn(rir, 0, 3, true)
      || !visibleGroups(state.profile).some(([group]) => group === fields.group)) {
    formError(form, 'Проверьте вес (0–1000 кг), повторения (1–200) и запас повторений.');
    return;
  }
  const session = state.active.id;
  const now = Date.now();
  const row = { ...entry(now), session, group: fields.group, weight, reps, rir };
  if (!commit(latest => {
    if (latest.active?.id !== session || !visibleGroups(latest.profile).some(([group]) => group === row.group)) return null;
    return { ...latest, sets: [...latest.sets, row], active: { ...latest.active, timerEnd: now + restSeconds(reps) * 1000 } };
  })) return;
  pendingBeep = false;
  saveDraft(form);
  formError(form);
  syncDay();
  renderTraining();
  toast('Подход записан');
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
    const candidate = JSON.parse(await file.text());
    if (!validState(candidate)) throw new Error();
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
  requestPersistence();
  drafts = {};
  persistDrafts();
  pendingBeep = false;
  calendarOffset = 0;
  $('#nutrition-form').reset();
  $('#set-form').reset();
  refreshProfileForms();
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
    const latest = event.newValue ? JSON.parse(event.newValue) : emptyState();
    if (!validState(latest)) return;
    const profileChanged = JSON.stringify(latest.profile) !== JSON.stringify(state.profile);
    state = latest;
    storageDamaged = false;
    reportStorage();
    setTheme();
    if (profileChanged) refreshProfileForms();
    if (state.profile && tab === 'onboarding') show('today');
    else if (!state.profile) show('onboarding');
    else render();
    updateWakeLock();
  } catch {}
}

function onClick(event) {
  const button = event.target.closest('button');
  if (!button) return;
  if (TABS.includes(button.dataset.tab) && state.profile) {
    if (tab !== button.dataset.tab) show(button.dataset.tab, true);
    return;
  }
  const { action, value, id: recordId } = button.dataset;
  switch (action) {
    case 'start': startTraining(); break;
    case 'finish': finishTraining(); break;
    case 'calories': addNutrition(Number(value), 0); break;
    case 'delete-food':
      if (commit(latest => ({ ...latest, nutrition: latest.nutrition.filter(row => row.id !== recordId) }))) {
        renderToday();
        toast('Запись удалена');
      }
      break;
    case 'delete-set':
      if (commit(latest => latest.active ? { ...latest, sets: latest.sets.filter(row =>
        row.id !== recordId || row.session !== latest.active.id) } : null)) {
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
  } else if (field.id === 'training-group') {
    saveDraft(field.form);
    renderTraining();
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
refreshProfileForms();
setTheme();
fillForm($('#nutrition-form'), drafts['nutrition-form'] || {});
if (state.profile) updateGroupSelect($('#training-group'), drafts['set-form']?.group);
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
