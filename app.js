'use strict';

const GROUPS = [
  ['chest', 'Грудь'], ['back', 'Спина'], ['shoulders', 'Плечи'],
  ['biceps', 'Бицепс'], ['triceps', 'Трицепс'], ['forearms', 'Предплечья'],
  ['core', 'Пресс'], ['legs', 'Ноги'],
];
const GROUP_NAMES = new Map(GROUPS);
const CORE_ALIASES = new Set(['кор', 'пресс/кор', 'пресс', 'abs']);
const DEFAULT_FREQUENCY = 4;
const MAX_SESSION_SETS = 8;
const TRAINING_SPLITS = {
  3: [
    ['chest', 'back', 'shoulders'],
    ['biceps', 'triceps', 'shoulders'],
    ['chest', 'back', 'biceps', 'triceps', 'core'],
  ],
  4: [
    ['chest', 'back', 'triceps'],
    ['biceps', 'triceps', 'shoulders'],
    ['back', 'chest', 'biceps'],
    ['biceps', 'triceps', 'shoulders', 'core'],
  ],
};
const ACTIVITY = { low: 1.2, light: 1.375, medium: 1.55, high: 1.725, veryHigh: 1.9 };
const GOALS = {
  cut_mild: { calories: -350, protein: 2, weekly: -.4, label: 'Комфортная сушка' },
  cut_aggressive: { calories: -550, protein: 2.2, weekly: -.7, label: 'Активная сушка' },
  maintain: { calories: 0, protein: 1.9, weekly: 0, label: 'Поддержание / Рекомпозиция' },
  bulk_lean: { calories: 250, protein: 1.8, weekly: .25, label: 'Чистый набор массы' },
};
const ADVANCED_BULK = { ...GOALS.bulk_lean, calories: 200, weekly: .175, pace: [.15, .2] };
const LEGACY_GOALS = { cut: 'cut_mild', lose: 'cut_mild', bulk: 'bulk_lean', gain: 'bulk_lean' };
const DEFAULT_EXPERIENCE = 'advanced';
const TRAINING_EXPERIENCES = {
  novice: { label: 'Новичок', priority: [11, 12, 11], base: [8, 10, 9], minimalLegs: [4, 5, 4] },
  intermediate: { label: 'Средний', priority: [14, 15, 15], base: [10, 13, 12], minimalLegs: [4, 6, 5] },
  advanced: { label: 'Опытный', priority: [16, 18, 17], base: [10, 12, 11], minimalLegs: [5, 6, 6] },
};
const FOCUS_MODES = ['whole', 'upper_min_legs', 'upper'];
const MAX_PRIORITIES = 3;
const CALORIE_FLOORS = { male: 1500, female: 1200 };
const REP_RANGES = { '5-8': [5, 8], '6-10': [6, 10], '8-12': [8, 12], '12-20': [12, 20] };
const THEMES = ['auto', 'light', 'dark', 'baki'];
const THEME_COLORS = { light: '#F3F6FA', dark: '#090A0F', baki: '#070709' };
const TABS = ['today', 'training', 'progress', 'profile'];
const STORAGE_KEY = 'plus-fit:v1';
const GEMINI_KEY_STORAGE = 'plusfit_gemini_key';
const BAKI_BG_KEY = 'plusfit_baki_bg';
const BAKI_BG_MAX_LENGTH = 150_000;
const JPEG_DATA_PREFIX = 'data:image/jpeg;base64,';
const MAX_IMAGE_BYTES = 64 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 64_000_000;
const MAX_BACKUP_BYTES = 5 * 1024 * 1024;
const DRAFT_KEY = 'plus-fit:drafts:v1';
const HOUR = 60 * 60 * 1000;
const MAX_EXERCISE_LENGTH = 80;
const DEFAULT_STEP_GOAL = 8000;
const MAX_STEPS = 999999;
const MAX_NOTE_LENGTH = 1000;
const MAX_SET_INPUT_LENGTH = 24;
const MAX_SET_WEIGHT = 1000;
const MAX_CARDIO_MINUTES = 1440;
const MAX_CARDIO_CALORIES = 100000;
// Справочные MET из Adult Compendium 2024: 12020, 01019, 15425, 17190, 02064.
const CARDIO_TYPES = {
  run: { name: 'Бег', met: 7.5 },
  bike: { name: 'Велосипед', met: 5.8 },
  martial: { name: 'Единоборства', met: 5.3 },
  walk: { name: 'Ходьба', met: 3.8 },
  other: { name: 'Другое', met: 3.8 },
};
const REST_SOUND_WINDOW = 15000;
const ADVANCED_VOLUME = {
  back: [14, 16, 15],
  core: [8, 10, 9],
  forearms: [8, 10, 9],
  legs: [14, 16, 15],
};

function emptyState() {
  return { version: 1, profile: null, nutrition: [], sets: [], weights: [], active: null,
    settings: { theme: 'dark', sound: true, stepGoal: DEFAULT_STEP_GOAL, freq: DEFAULT_FREQUENCY, splitDay: 1 },
    completedWorkouts: {}, weekPlan: null,
    lastCheckIn: null, notes: {}, exerciseNames: {}, repRanges: {}, presets: [], steps: {}, cardio: [], barcodeProducts: {} };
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

function normalizeGoal(goal) {
  return Object.hasOwn(LEGACY_GOALS, goal) ? LEGACY_GOALS[goal] : goal;
}

function validProfile(profile) {
  return profile && ['female', 'male'].includes(profile.sex) && numberIn(profile.age, 18, 120, true)
    && numberIn(profile.height, 80, 250) && numberIn(profile.weight, 25, 400)
    && Object.hasOwn(ACTIVITY, profile.activity)
    && typeof profile.goal === 'string' && Object.hasOwn(GOALS, normalizeGoal(profile.goal))
    && (!Object.hasOwn(profile, 'experience') || (typeof profile.experience === 'string'
      && Object.hasOwn(TRAINING_EXPERIENCES, profile.experience)))
    && FOCUS_MODES.includes(profile.focus) && basalMetabolism(profile) > 0
    && (!Object.hasOwn(profile, 'calorieAdjustment') || Number.isFinite(profile.calorieAdjustment))
    && (!Object.hasOwn(profile, 'priorities') || (Array.isArray(profile.priorities)
      && profile.priorities.length <= MAX_PRIORITIES && new Set(profile.priorities).size === profile.priorities.length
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
    && (row.calories + row.protein > 0 || validFoodName(row.name));
}

function validFoodName(name) {
  return typeof name === 'string' && name.trim().length > 0 && name.length <= 80;
}

function validBarcodeCode(code) {
  return typeof code === 'string' && /^\d{6,14}$/.test(code);
}

function validBarcodeProduct(product) {
  return product && validFoodName(product.name) && numberIn(product.calories, 0, 20000)
    && numberIn(product.protein, 0, 1000);
}

function validSetDraft(value) {
  return value && Number.isSafeInteger(value.index) && value.index >= 0
    && ['weight', 'reps'].every(key => typeof value[key] === 'string' && value[key].length <= MAX_SET_INPUT_LENGTH)
    && ['0', '1', '2', '3'].includes(value.rir)
    && (!Object.hasOwn(value, 'warmup') || typeof value.warmup === 'boolean');
}

function validExerciseName(name) {
  return typeof name === 'string' && name.trim().length > 0 && name.length <= MAX_EXERCISE_LENGTH;
}

function exerciseKey(name) {
  return (name ?? '').trim().toLowerCase();
}

function normalizeGroup(group) {
  if (typeof group !== 'string' || GROUP_NAMES.has(group)) return group;
  return CORE_ALIASES.has(exerciseKey(group).replace(/\s*\/\s*/g, '/')) ? 'core' : group;
}

function isCoreName(name) {
  return typeof name === 'string' && normalizeGroup(exerciseKey(name)) === 'core';
}

function exerciseSlot(group, name) {
  const key = exerciseKey(name);
  return !key || key === exerciseKey(GROUP_NAMES.get(group)) || (group === 'core' && isCoreName(key))
    ? group : group + ':' + key;
}

function normalizeSlot(slot) {
  const [group, ...parts] = slot.split(':');
  if (normalizeGroup(group) !== 'core') return slot;
  return exerciseSlot('core', parts.join(':'));
}

function normalizeGroupKeys(map, normalizeKey, merge) {
  if (!map || typeof map !== 'object' || Array.isArray(map)) return map;
  const entries = Object.entries(map);
  if (entries.every(([key]) => key === normalizeKey(key))) return map;
  const normalized = new Map(entries.filter(([key]) => key === normalizeKey(key)));
  for (const [key, value] of entries) {
    const target = normalizeKey(key);
    if (key === target) continue;
    if (!normalized.has(target)) normalized.set(target, value);
    else if (merge) normalized.set(target, merge(normalized.get(target), value));
  }
  return Object.fromEntries(normalized);
}

function normalizeMuscles(data) {
  const result = { ...data };
  if (Array.isArray(data.sets)) result.sets = data.sets.map(row => {
    if (!row) return row;
    const group = normalizeGroup(row.group);
    const exercise = group === 'core' && isCoreName(row.exercise) ? GROUP_NAMES.get(group) : row.exercise;
    return group === row.group && exercise === row.exercise ? row : { ...row, group, exercise };
  });
  if (Array.isArray(data.profile?.priorities)) {
    const priorities = data.profile.priorities.map(normalizeGroup);
    result.profile = { ...data.profile, priorities: priorities.some((group, i) => group !== data.profile.priorities[i])
      ? [...new Set(priorities)] : priorities };
  }
  for (const field of ['notes', 'repRanges']) {
    if (Object.hasOwn(data, field)) result[field] = normalizeGroupKeys(data[field], normalizeSlot);
  }
  if (Object.hasOwn(data, 'exerciseNames')) {
    result.exerciseNames = normalizeGroupKeys(data.exerciseNames, normalizeGroup, (first, second) =>
      Array.isArray(first) && Array.isArray(second) ? [...new Set([...first, ...second])] : null);
  }
  const draft = data.active?.draft;
  if (draft && typeof draft === 'object' && !Array.isArray(draft)) {
    const normalized = { ...draft, group: normalizeGroup(draft.group), inputs: normalizeGroupKeys(draft.inputs, normalizeSlot) };
    if (Object.hasOwn(draft, 'exercises')) {
      normalized.exercises = normalizeGroupKeys(draft.exercises, normalizeGroup);
      if (isCoreName(normalized.exercises?.core)) {
        normalized.exercises = { ...normalized.exercises, core: GROUP_NAMES.get('core') };
      }
    }
    result.active = { ...data.active, draft: normalized };
  }
  return result;
}

function validExerciseSlot(slot) {
  const [group, ...parts] = slot.split(':');
  const name = parts.join(':');
  return GROUP_NAMES.has(group) && (slot === group || (name.length <= 2 * MAX_EXERCISE_LENGTH &&
    exerciseSlot(group, name) === slot));
}

function validTrainingDraft(draft) {
  return draft && GROUP_NAMES.has(draft.group) && validMap(draft.inputs, (slot, value) =>
    validExerciseSlot(slot) && validSetDraft(value))
    && (!Object.hasOwn(draft, 'exercises') || validMap(draft.exercises, (group, name) =>
      GROUP_NAMES.has(group) && validExerciseName(name)));
}

function validCardio(row) {
  return typeof row.type === 'string' && Object.hasOwn(CARDIO_TYPES, row.type)
    && numberIn(row.minutes, 1, MAX_CARDIO_MINUTES, true)
    && (row.calories === null || numberIn(row.calories, 0, MAX_CARDIO_CALORIES, true));
}

function validWeekPlan(plan) {
  if (!plan || !validDay(plan.week) || weekStart(plan.week) !== plan.week || ![3, 4].includes(plan.freq)) return false;
  const { order, additions, freq } = plan;
  return Array.isArray(order) && order.length <= freq && new Set(order).size === order.length
    && order.every(slot => numberIn(slot, 1, freq, true))
    && validMap(additions, (slot, groups) => order.map(String).includes(slot)
      && Array.isArray(groups) && new Set(groups).size === groups.length
      && groups.every(group => GROUP_NAMES.has(group)));
}

function validActivePlan(plan) {
  return plan && validDay(plan.week) && weekStart(plan.week) === plan.week
    && (plan.slot === null || numberIn(plan.slot, 1, 4, true))
    && validMap(plan.targets, (group, count) => GROUP_NAMES.has(group) && numberIn(count, 0, MAX_SESSION_SETS, true));
}

function validState(data) {
  if (!data || data.version !== 1 || (data.profile !== null && !validProfile(data.profile))) return false;
  const { nutrition, sets, weights, active, settings } = data;
  return settings && THEMES.includes(settings.theme) && typeof settings.sound === 'boolean'
    && (!Object.hasOwn(settings, 'stepGoal') || numberIn(settings.stepGoal, 1, MAX_STEPS, true))
    && (!Object.hasOwn(settings, 'freq') || Object.hasOwn(TRAINING_SPLITS, settings.freq)
      && typeof settings.freq === 'number')
    && (!Object.hasOwn(settings, 'splitDay') || numberIn(settings.splitDay, 1, settings.freq ?? DEFAULT_FREQUENCY, true))
    && (!Object.hasOwn(data, 'completedWorkouts') || validMap(data.completedWorkouts,
      (session, date) => validId(session) && validDay(date)))
    && (!Object.hasOwn(data, 'weekPlan') || data.weekPlan === null || validWeekPlan(data.weekPlan))
    && (!Object.hasOwn(data, 'lastCheckIn') || data.lastCheckIn === null || validDay(data.lastCheckIn))
    && (!Object.hasOwn(data, 'notes') || validMap(data.notes, (key, value) =>
      validExerciseSlot(key) && typeof value === 'string' && value.length <= MAX_NOTE_LENGTH))
    && (!Object.hasOwn(data, 'exerciseNames') || validMap(data.exerciseNames, (group, names) =>
      GROUP_NAMES.has(group) && Array.isArray(names) && names.every(validExerciseName)))
    && (!Object.hasOwn(data, 'repRanges') || validMap(data.repRanges, (slot, range) =>
      validExerciseSlot(slot) && typeof range === 'string' && Object.hasOwn(REP_RANGES, range)))
    && (!Object.hasOwn(data, 'steps') || validMap(data.steps, (key, value) =>
      validDay(key) && numberIn(value, 0, MAX_STEPS, true)))
    && (!Object.hasOwn(data, 'presets') || validEntries(data.presets, row => validFood(row) && validFoodName(row.name)))
    && (!Object.hasOwn(data, 'barcodeProducts') || validMap(data.barcodeProducts, (code, product) =>
      validBarcodeCode(code) && validBarcodeProduct(product)))
    && (!Object.hasOwn(data, 'cardio') || validEntries(data.cardio, validCardio))
    && validEntries(nutrition, row => validFood(row) && (!Object.hasOwn(row, 'name') || validFoodName(row.name)))
    && validEntries(sets, row => validId(row.session) && GROUP_NAMES.has(row.group)
      && numberIn(row.weight, 0, MAX_SET_WEIGHT) && numberIn(row.reps, 1, 200, true) && numberIn(row.rir, 0, 3, true)
      && (!Object.hasOwn(row, 'warmup') || typeof row.warmup === 'boolean')
      && (row.exercise == null || (typeof row.exercise === 'string' && row.exercise.length <= MAX_EXERCISE_LENGTH)))
    && validEntries(weights, row => numberIn(row.weight, 25, 400))
    && (active === null || (active && validId(active.id) && validTimestamp(active.startedAt)
      && (active.timerEnd === null || validTimestamp(active.timerEnd))
      && (!Object.hasOwn(active, 'shortWorkout') || typeof active.shortWorkout === 'boolean')
      && (!Object.hasOwn(active, 'plan') || validActivePlan(active.plan))
      && (!Object.hasOwn(active, 'draft') || validTrainingDraft(active.draft))));
}

function stateWithDefaults(saved) {
  if (!saved || saved.version !== 1) throw new Error('Invalid Plus Fit data');
  const data = normalizeMuscles(saved);
  if (!validState(data)) throw new Error('Invalid Plus Fit data');
  const defaults = emptyState();
  return { ...defaults, ...data, settings: { ...defaults.settings, ...data.settings },
    profile: data.profile ? { calorieAdjustment: 0, priorities: [], experience: DEFAULT_EXPERIENCE, ...data.profile,
      goal: normalizeGoal(data.profile.goal) } : null };
}

function basalMetabolism(profile) {
  const offset = profile.sex === 'male' ? 5 : -161;
  return 10 * profile.weight + 6.25 * profile.height - 5 * profile.age + offset;
}

function goalPlan(goal, experience = DEFAULT_EXPERIENCE) {
  const key = normalizeGoal(goal);
  if (key === 'bulk_lean' && experience === 'advanced') return ADVANCED_BULK;
  return Object.hasOwn(GOALS, key) ? GOALS[key] : GOALS.maintain;
}

function goalPace(plan) {
  return plan.pace ? '+' + plan.pace.map(pretty).join('–') : signed(plan.weekly);
}

function unboundedCalories(profile) {
  const plan = goalPlan(profile.goal, profile.experience);
  const tdee = basalMetabolism(profile) * ACTIVITY[profile.activity];
  return Math.round(tdee + plan.calories + (profile.calorieAdjustment ?? 0));
}

function targets(profile) {
  return { calories: Math.max(CALORIE_FLOORS[profile.sex], unboundedCalories(profile)),
    protein: Math.round(profile.weight * goalPlan(profile.goal, profile.experience).protein) };
}

function visibleGroups(profile) {
  return profile?.focus === 'upper' ? GROUPS.filter(([id]) => id !== 'legs') : GROUPS;
}

function visibleSets(data) {
  return data.profile?.focus === 'upper' ? data.sets.filter(row => row.group !== 'legs') : data.sets;
}

function scaledVolume([min, max, baseline], goal) {
  const factor = goal === 'cut_aggressive' ? .8 : goal === 'cut_mild' ? .9 : 1;
  return { low: Math.round(min * factor), high: Math.round(max * factor), target: Math.round(baseline * factor) };
}

function volumeGoal(profile, group) {
  const experience = profile?.experience ?? DEFAULT_EXPERIENCE;
  const level = TRAINING_EXPERIENCES[experience];
  const minimalLegs = group === 'legs' && profile?.focus === 'upper_min_legs';
  const priority = !minimalLegs && (profile?.priorities?.includes(group) ?? false);
  const baseline = minimalLegs ? level.minimalLegs : priority ? level.priority
    : (experience === 'advanced' ? ADVANCED_VOLUME[group] : undefined) ?? level.base;
  return { ...scaledVolume(baseline, normalizeGoal(profile?.goal)), priority };
}

function rangeText({ low, high }) {
  return low + '–' + high;
}

function aggregateWeek(rows, day) {
  const start = weekStart(day);
  const end = shiftDay(start, 6);
  const counts = new Map();
  for (const row of rows) {
    if (!row.warmup && row.day >= start && row.day <= end) {
      counts.set(row.group, (counts.get(row.group) ?? 0) + 1);
    }
  }
  return counts;
}

function workoutVolume(rows, day, session) {
  const start = weekStart(day);
  const end = shiftDay(start, 6);
  const before = new Map();
  const current = new Map();
  const weekly = new Map();
  for (const row of rows) {
    if (row.warmup) continue;
    const active = row.session === session;
    const { group } = row;
    if (active) current.set(group, (current.get(group) ?? 0) + 1);
    if (row.day >= start && row.day <= end) {
      weekly.set(group, (weekly.get(group) ?? 0) + 1);
      if (!active) before.set(group, (before.get(group) ?? 0) + 1);
    }
  }
  return { before, current, weekly };
}

function completedWorkoutsThisWeek(data, day) {
  const start = weekStart(day);
  const end = shiftDay(start, 6);
  const active = data.active?.id;
  const dates = new Map(Object.entries(data.completedWorkouts));
  // В старых копиях дата завершения не записывалась. Берём дату последнего подхода в сессии.
  for (const { session, day: setDay } of data.sets) {
    if (session === active || Object.hasOwn(data.completedWorkouts, session)) continue;
    if (!dates.has(session) || setDay > dates.get(session)) dates.set(session, setDay);
  }
  return [...dates].filter(([session, date]) => session !== active && date >= start && date <= end).length;
}

function splitQueue(data, date, completed = completedWorkoutsThisWeek(data, date)) {
  const week = weekStart(date);
  const { freq, splitDay } = data.settings;
  const count = Math.max(0, freq - completed);
  const saved = data.weekPlan;
  if (saved?.week === week && saved.freq === freq) {
    return withSplitOrder(saved, saved.order.slice(0, count));
  }
  const order = Array.from({ length: count }, (_, index) => (splitDay - 1 + index) % freq + 1);
  return { week, freq, order, additions: {} };
}

function withSplitOrder(queue, order) {
  const additions = Object.fromEntries(order.filter(slot => queue.additions[slot]).map(slot => [slot, queue.additions[slot]]));
  return { ...queue, order, additions };
}

function splitGroups(data, queue, slot) {
  const groups = new Set([...TRAINING_SPLITS[queue.freq][slot - 1], ...(queue.additions[slot] ?? [])]);
  if (data.profile?.focus === 'upper') groups.delete('legs');
  else if (slot === queue.freq) groups.add('legs');
  return [...groups];
}

function allocateSplit(data, queue, order, remaining) {
  const slots = order.map(slot => ({ slot, groups: splitGroups(data, queue, slot), targets: {}, total: 0 }));
  const leftovers = new Map(remaining);
  for (const [group, count] of remaining) {
    const assigned = slots.filter(day => day.groups.includes(group));
    let left = count;
    for (const [index, day] of assigned.entries()) {
      const target = Math.min(MAX_SESSION_SETS, Math.ceil(left / (assigned.length - index)));
      day.targets[group] = target;
      day.total += target;
      left -= target;
    }
    leftovers.set(group, left);
  }
  return { slots, leftovers };
}

function expressTarget(target, shortWorkout) {
  return shortWorkout ? Math.min(target, Math.max(2, Math.round(target * .6))) : target;
}

function weeklySplit(data, date) {
  const completed = completedWorkoutsThisWeek(data, date);
  const queue = splitQueue(data, date, completed);
  const { active } = data;
  const volume = workoutVolume(visibleSets(data), date, active?.id);
  const remaining = new Map(visibleGroups(data.profile).map(([group]) =>
    [group, Math.max(0, volumeGoal(data.profile, group).target - (volume.weekly.get(group) ?? 0))]));

  let current = active?.plan ?? null;
  if (active && !current) {
    const before = new Map([...remaining.keys()].map(group =>
      [group, Math.max(0, volumeGoal(data.profile, group).target - (volume.before.get(group) ?? 0))]));
    const [day] = allocateSplit(data, queue, queue.order, before).slots;
    current = { week: queue.week, slot: day?.slot ?? null, targets: day?.targets ?? {} };
  }

  let order = queue.order;
  if (current?.slot != null) {
    order = order.includes(current.slot) ? order.filter(slot => slot !== current.slot) : order.slice(0, -1);
  }
  if (current?.week === queue.week && current.slot !== null) {
    for (const [group, count] of remaining) {
      const expected = expressTarget(current.targets[group] ?? 0, active.shortWorkout);
      const logged = (volume.weekly.get(group) ?? 0) - (volume.before.get(group) ?? 0);
      remaining.set(group, Math.max(0, count - Math.max(0, expected - logged)));
    }
  }
  const { slots, leftovers } = allocateSplit(data, queue, order, remaining);
  const shortages = [...leftovers].filter(([, count]) => count > 0).map(([group, count]) => {
    const day = slots.filter(slot => !slot.groups.includes(group)).reduce((best, slot) =>
      !best || slot.total < best.total ? slot : best, null);
    return { group, count, slot: day?.slot ?? null };
  });
  return { queue, completed, current, slots, shortages, volume };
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

function restSeconds(group) {
  if (['chest', 'back', 'legs'].includes(group)) return 150;
  if (['biceps', 'triceps'].includes(group)) return 105;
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

function completedExerciseSessions(data, slot) {
  const sessions = new Map();
  for (const row of data.sets) {
    if (row.warmup || exerciseSlot(row.group, row.exercise) !== slot || row.session === data.active?.id) continue;
    if (!sessions.has(row.session)) sessions.set(row.session, []);
    sessions.get(row.session).push(row);
  }
  return [...sessions.values()].map(rows => ({
    ...metrics(rows),
    last: rows.reduce((time, row) => Math.max(time, row.at), 0),
    hard: rows.some(row => row.rir <= 1),
    rows,
  })).sort((a, b) => b.last - a.last);
}

function hasPlateau(sessions, experience = DEFAULT_EXPERIENCE) {
  const advanced = experience === 'advanced';
  const count = advanced ? 4 : 3;
  const latest = sessions.slice(0, count);
  const byLoad = (a, b) => b.weight - a.weight || b.reps - a.reps;
  return latest.length === count && latest.every((session, index) => {
    const preceding = latest[index + 1];
    if (!session.hard) return false;
    if (!preceding) return true;
    if (session.peak > preceding.peak) return false;
    if (!advanced) return session.tonnage <= preceding.tonnage + 1e-7;

    const previous = [...preceding.rows].sort(byLoad);
    const current = [...session.rows].sort(byLoad);
    return !current.some((row, i) => previous[i] && row.weight >= previous[i].weight && row.reps >= previous[i].reps
      && (row.weight > previous[i].weight || row.reps > previous[i].reps));
  });
}

function beatsExerciseRecord(data, nextSet) {
  const slot = exerciseSlot(nextSet.group, nextSet.exercise);
  const history = completedExerciseSessions(data, slot);
  if (!history.length) return false;
  const current = metrics(currentExerciseSets(data, slot).filter(row => !row.warmup));
  const past = recordValues(history, current);
  return nextSet.weight > past.peak || current.tonnage + nextSet.weight * nextSet.reps > past.tonnage + 1e-7;
}

function recordValues(history, initial = { peak: 0, tonnage: 0 }) {
  return history.reduce((record, item) => ({ peak: Math.max(record.peak, item.peak),
    tonnage: Math.max(record.tonnage, item.tonnage) }), initial);
}

function buildWorkoutRecap(data, now) {
  const { active, sets } = data;
  const current = sets.filter(row => row.session === active.id && !row.warmup);
  const duration = now - active.startedAt;
  const elapsed = active.startedAt > 0 && duration >= 0 && duration < 4 * HOUR ? Math.floor(duration / 60000) : null;
  const cutoff = active.startedAt > 0 && active.startedAt <= now ? active.startedAt : now;
  const previous = lastSession(sets.filter(row => row.session !== active.id && row.at <= cutoff));
  const tonnage = metrics(current).tonnage;
  const delta = previous.length ? Math.round((tonnage - metrics(previous.filter(row => !row.warmup)).tonnage) * 100) / 100 : null;
  const logged = new Map();
  for (const row of current) {
    const slot = exerciseSlot(row.group, row.exercise);
    if (!logged.has(slot)) logged.set(slot, []);
    logged.get(slot).push(row);
  }
  const records = [];
  for (const [slot, rows] of logged) {
    const history = completedExerciseSessions(data, slot);
    if (!history.length) continue;
    const past = recordValues(history);
    const result = metrics(rows);
    const achievements = [];
    if (result.peak > past.peak) achievements.push('вес ' + pretty(result.peak) + ' кг');
    if (result.tonnage > past.tonnage + 1e-7) achievements.push('объём ' + pretty(result.tonnage) + ' кг');
    if (achievements.length) {
      const { group, exercise } = rows[0];
      const name = GROUP_NAMES.get(group) + (slot === group ? '' : ' · ' + exercise.trim());
      records.push(name + ' — ' + achievements.join(', '));
    }
  }
  const weekly = aggregateWeek(sets, localDay(now));
  const trained = new Set(current.map(row => row.group));
  const groups = GROUPS.filter(([group]) => trained.has(group)).map(([group, name]) =>
    name + ' — ' + (weekly.get(group) ?? 0) + ' / ' + volumeGoal(data.profile, group).target + ' подх.');
  return { elapsed, workingSets: current.length, tonnage, delta, records, groups };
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
    if (index >= 0 && !row.warmup) training[index] += row.weight * row.reps;
  }
  const [before, after] = weighIns.map(values => values.reduce((sum, weight) => sum + weight, 0) / values.length);
  return { before, after, tonnage: training };
}

function weeklyCheckIn(data, date) {
  if (!data.profile) return { status: 'profile' };
  const comparison = comparisonWindow(data.weights, [], date, 7);
  if (!comparison) return { status: 'insufficient' };
  const { profile } = data;
  const actualWeeklyChange = comparison.after - comparison.before;
  const plan = goalPlan(profile.goal, profile.experience);
  const targetWeeklyChange = plan.weekly;
  const difference = actualWeeklyChange - targetWeeklyChange;
  const nextDate = data.lastCheckIn ? shiftDay(data.lastCheckIn, 7) : null;
  const locked = nextDate !== null && date < nextDate;
  const suggested = Math.abs(difference) > .2 + 1e-9 ? -150 * Math.sign(difference) : 0;
  const currentCalories = targets(profile).calories;
  const nextCalories = Math.max(CALORIE_FLOORS[profile.sex], currentCalories + suggested);
  const delta = nextCalories - currentCalories;
  const adjustment = (profile.calorieAdjustment ?? 0) + nextCalories - unboundedCalories(profile);
  return { status: 'ready', ...comparison, actualWeeklyChange, targetWeeklyChange, targetPace: goalPace(plan),
    nextDate, locked, suggested, delta, nextCalories, adjustment };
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
function defaultRepRange(group) {
  if (['chest', 'back', 'legs'].includes(group)) return '6-10';
  if (['shoulders', 'core'].includes(group)) return '12-20';
  return '8-12';
}

function progression(rows, [min, max]) {
  const previous = rows.map(row => row.reps);
  const rangeComplete = previous.every(reps => reps >= max);
  return { previous, rangeComplete, next: previous.map(reps =>
    rangeComplete ? min : reps < max ? reps + 1 : reps) };
}

function recovery(rows, group, weekly, now, goal) {
  const recent = lastSession(rows.filter(row => row.group === group && !row.warmup));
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
let pendingBeep = 0;
let importedState;
let importRequest = 0;
let checkInOpen = false;
let recordBadgeExercise = null;
let backgroundRequest = 0;
let highlightedSet = null;
let workoutRecap;
let sessionToCancel = null;
let splitTransfer = null;
const CHARTS = {
  weight: ['Вес тела', 'кг'],
  tonnage: ['Силовой тоннаж', 'кг'],
  calories: ['Калории', 'ккал'],
  peak: ['Пиковый вес', 'кг'],
};
const PERIODS = ['7', '30', '90', 'all'];

function icon(name) {
  return '<svg class="icon" aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
}

function completionCheck() {
  return '<svg class="icon completion-check" aria-hidden="true" viewBox="0 0 24 24">'
    + '<path pathLength="1" d="m5 12 4 4L19 6"></path></svg>';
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
    const saved = JSON.parse(raw);
    state = stateWithDefaults(saved);
    const updated = JSON.stringify(state);
    if (updated !== JSON.stringify(saved) && localStorage.getItem(STORAGE_KEY) === raw) {
      try { localStorage.setItem(STORAGE_KEY, updated); } catch {}
    }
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
  const profileDraft = drafts['profile-data'];
  if (typeof profileDraft?.goal === 'string') profileDraft.goal = normalizeGoal(profileDraft.goal);
  if (typeof drafts.chartGroup === 'string') {
    drafts.chartGroup = normalizeGroup(drafts.chartGroup);
    if (typeof drafts.chartExercise === 'string') drafts.chartExercise = normalizeSlot(drafts.chartExercise);
  }
  if (typeof drafts['set-form']?.group === 'string') drafts['set-form'].group = normalizeGroup(drafts['set-form'].group);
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
  const choice = state.settings.theme;
  const theme = choice === 'auto' ? (themeMedia.matches ? 'dark' : 'light') : choice;
  document.documentElement.dataset.theme = theme;
  $('meta[name="theme-color"]').content = THEME_COLORS[theme];
  $('#record-badge').textContent = personalRecordMessage();
  renderBakiBackground();
}

function personalRecordMessage() {
  return state.settings.theme === 'baki' ? '🔥 ПРЕДЕЛ ПРЕОДОЛЁН (PR)!' : '🏆 Новый рекорд (PR)!';
}

function renderBakiBackground() {
  const enabled = state.settings.theme === 'baki';
  $('#baki-backdrop').hidden = !enabled;
  $('#baki-background-controls').hidden = !enabled;
  if (!enabled) return;

  let photo = null;
  try { photo = localStorage.getItem(BAKI_BG_KEY); } catch {}
  const source = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(photo ?? '') ? photo : '';
  displayBakiBackground(source);
  $('[data-action="reset-baki-background"]').disabled = photo === null;
}

function displayBakiBackground(source) {
  const custom = $('#baki-custom-image');
  const thumbnail = $('#baki-background-thumbnail');
  custom.style.backgroundImage = source ? 'url("' + source + '")' : '';
  custom.hidden = !source;
  $('#baki-fighter').toggleAttribute('hidden', !!source);
  thumbnail.hidden = !source;
  if (!source) thumbnail.removeAttribute('src');
  else if (thumbnail.getAttribute('src') !== source) thumbnail.src = source;
}

async function loadImageElement(file) {
  if (file.size > MAX_IMAGE_BYTES) throw new RangeError('Фото больше 64 МБ. Выберите файл меньшего размера.');
  const heifExtension = file.name?.match(/\.(heic|heif)$/i);
  const blob = heifExtension && (!file.type || file.type === 'application/octet-stream')
    ? new Blob([file], { type: 'image/' + heifExtension[1].toLowerCase() }) : file;
  const decode = source => new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      if (image.naturalWidth && image.naturalHeight) resolve(image);
      else reject(new Error('Empty image'));
    };
    image.onerror = () => reject(new Error('Image decode failed'));
    image.src = source;
  });
  let url;
  let image;
  try {
    url = URL.createObjectURL(blob);
    image = await decode(url);
  } catch {
    // The photo picker can deliver a file that only works after it is read.
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
  if (!image) {
    const data = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reader.onabort = () => reject(reader.error ?? new Error('Image read failed'));
      reader.readAsDataURL(blob);
    });
    image = await decode(data);
  }
  if (image.naturalWidth * image.naturalHeight > MAX_IMAGE_PIXELS) {
    throw new RangeError('Разрешение фото превышает 64 Мп. Выберите изображение меньшего размера.');
  }
  return image;
}

function encodeImageJpeg(image, maxSide, quality, background, maxLength = Infinity) {
  const { naturalWidth: width, naturalHeight: height } = image;
  const longestSide = Math.max(width, height);
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas unavailable');
  for (let side = Math.min(maxSide, longestSide); side >= 1; side = Math.floor(side * .8)) {
    const scale = side / longestSide;
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    context.fillStyle = background;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const encoded = canvas.toDataURL('image/jpeg', quality);
    if (!encoded.startsWith(JPEG_DATA_PREFIX)) throw new Error('JPEG encoding failed');
    if (encoded.length <= maxLength) return encoded;
  }
  throw new Error('Image exceeds size limit');
}

function bindImagePicker(input, process) {
  let selection = 0;
  input.addEventListener('change', async () => {
    const file = input.files[0];
    if (!file) return;
    const current = ++selection;
    try {
      await process(file);
    } finally {
      if (selection === current) input.value = '';
    }
  });
}

async function saveBakiBackground(file) {
  if (!file || state.settings.theme !== 'baki') return;
  const request = ++backgroundRequest;
  const status = $('#baki-background-status');
  status.textContent = 'Обработка фото...';
  let encoded;
  try {
    const image = await loadImageElement(file);
    if (request !== backgroundRequest) return;
    encoded = encodeImageJpeg(image, 900, .65, '#070709', BAKI_BG_MAX_LENGTH);
  } catch (error) {
    if (request === backgroundRequest) status.textContent = error instanceof RangeError ? error.message
      : 'Не удалось открыть изображение. Попробуйте JPEG или PNG.';
    return;
  }
  if (request !== backgroundRequest) return;
  try {
    localStorage.setItem(BAKI_BG_KEY, encoded);
    status.textContent = 'Фон сохранён на этом устройстве.';
    renderBakiBackground();
  } catch {
    status.textContent = 'Не удалось сохранить фон. Возможно, хранилище браузера заполнено.';
  }
}

function resetBakiBackground() {
  backgroundRequest++;
  const status = $('#baki-background-status');
  const resetHadFocus = document.activeElement.matches('[data-action="reset-baki-background"]');
  try {
    localStorage.removeItem(BAKI_BG_KEY);
    status.textContent = 'Фон арены восстановлен.';
    renderBakiBackground();
    if (resetHadFocus) $('[data-action="pick-baki-background"]').focus();
  } catch {
    status.textContent = 'Не удалось сбросить фон. Проверьте настройки хранилища.';
  }
}

function renderDate() {
  const label = $('#today-date');
  label.dateTime = day;
  label.textContent = dayTitle.format(dateFromDay(day));
}

function show(next, focus = false) {
  if (next !== tab || focus) $('#app-scroll').scrollTo({ top: 0, behavior: 'instant' });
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
  if (focus) $('#screen-' + tab + ' h1').focus({ preventScroll: true });
}

function render() {
  renderDate();
  if (tab === 'today') renderToday();
  if (tab === 'training') renderTraining();
  if (tab === 'progress') renderProgress();
  if (tab === 'profile') renderProfile();
  renderTimer();
}

function signed(value) {
  if (value === 0) return '0';
  return (value > 0 ? '+' : '−') + pretty(Math.abs(value));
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
  const container = $('#preset-list');
  const currentRail = container.querySelector('.preset-rail');
  const scroll = currentRail?.scrollLeft ?? 0;
  const managing = container.querySelector('.preset-manage')?.open;
  if (!state.presets.length) {
    container.innerHTML = emptyMessage('Добавьте блюдо для быстрого ввода.');
    return;
  }
  container.innerHTML = '<ul class="chip-rail preset-rail" aria-label="Сохранённые блюда">' + state.presets.map(row =>
    '<li class="preset-chip"><div class="preset-chip-top"><span class="preset-icon">' + icon('food')
    + '</span><button type="button" class="button secondary square" data-action="use-preset" data-id="' + row.id
    + '" aria-label="Добавить блюдо: ' + htmlText(row.name).replaceAll('"', '&quot;') + '">'
    + icon('plus') + '</button></div><strong>' + htmlText(row.name) + '</strong><small>' + pretty(row.calories)
    + ' ккал</small></li>').join('') + '</ul>'
    + '<details class="preset-manage"><summary>Управление пресетами</summary><ul class="item-list">'
    + state.presets.map(row => '<li class="item-row"><div><strong>' + htmlText(row.name) + '</strong><small>'
      + foodValues(row) + '</small></div><button type="button" class="button quiet square" aria-label="Удалить пресет" data-action="delete-preset" data-id="'
      + row.id + '">' + icon('trash') + '</button></li>').join('') + '</ul></details>';
  container.querySelector('.preset-rail').scrollLeft = scroll;
  if (managing) container.querySelector('.preset-manage').open = true;
}

function setMeter(element, value, target) {
  element.max = target || 1;
  element.value = target ? Math.min(value, target) : 0;
}

function setArenaRing(element, value, target) {
  element.hidden = !target;
  element.style.setProperty('--ring-progress', (target ? Math.min(value / target, 1) * 100 : 0) + '%');
  element.classList.toggle('ring-complete', !!target && value >= target);
}

function setChecklist(key, done) {
  const button = $('[data-check="' + key + '"]');
  const mark = button.querySelector('.check-mark');
  const status = done ? ' — выполнено' : ' — ещё не выполнено';
  if (button.querySelector('.check-status').textContent === status) return;
  if (!mark.firstElementChild) mark.innerHTML = completionCheck();
  mark.classList.toggle('checked', done);
  mark.setAttribute('aria-hidden', 'true');
  button.querySelector('.check-status').textContent = status;
}

function setGoalCompletion(element, done) {
  const label = element.querySelector('.completion-label');
  if (!label.firstElementChild) label.innerHTML = completionCheck() + 'Цель выполнена';
  element.classList.toggle('goal-done', done);
  label.hidden = !done;
}

function renderSteps() {
  const count = state.steps[day] ?? 0;
  const goal = state.settings.stepGoal;
  const summary = pretty(count) + ' / ' + pretty(goal);
  $('#steps-summary').textContent = summary + ' шагов';
  $('#day-steps-summary').textContent = summary;
  setMeter($('#steps-progress'), count, goal);
  setMeter($('#day-steps-progress'), count, goal);
  setGoalCompletion($('#step-goal-card'), count >= goal);
  setChecklist('steps', count >= goal);
}

function latestWeighIn(data) {
  return data.weights.reduce((latest, row) => !latest || row.at >= latest.at ? row : latest, null);
}

function cardioWeight(data) {
  return latestWeighIn(data)?.weight ?? data.profile?.weight ?? null;
}

function estimateCardioCalories(data, type, minutes) {
  const weight = cardioWeight(data);
  return weight && Object.hasOwn(CARDIO_TYPES, type) && numberIn(minutes, 1, MAX_CARDIO_MINUTES, true)
    ? Math.round(CARDIO_TYPES[type].met * weight * minutes / 60) : null;
}

function updateCardioEstimate(form) {
  const { type, minutes, calories } = form.elements;
  calories.value = estimateCardioCalories(state, type.value, numeric(minutes.value)) ?? '';
}

function renderCardio() {
  const weight = cardioWeight(state);
  $('#cardio-estimate-hint').textContent = weight
    ? 'Оценка по весу ' + pretty(weight) + ' кг. Калории можно поправить.'
    : 'Для оценки добавьте взвешивание или укажите калории вручную.';
  const rows = state.cardio.filter(row => row.day === day).sort((a, b) => b.at - a.at);
  $('#cardio-list').innerHTML = rows.length ? '<ul class="item-list">' + rows.map(row =>
    '<li class="item-row"><div><strong>' + CARDIO_TYPES[row.type].name + '</strong><small>' + row.minutes + ' мин'
    + (row.calories === null ? '' : ' · ' + pretty(row.calories) + ' ккал')
    + '</small></div><button type="button" class="button quiet square" data-action="delete-cardio" data-id="'
    + row.id + '" aria-label="Удалить запись о кардио">' + icon('trash') + '</button></li>').join('') + '</ul>' : '';
}

function renderToday() {
  const rows = visibleSets(state);
  renderSplitPlan($('#today-split'), weeklySplit(state, day));
  $('#start-label').textContent = state.active ? 'Продолжить тренировку' : 'Начать тренировку';
  const food = state.nutrition.filter(row => row.day === day).sort((a, b) => b.at - a.at);
  const totals = food.reduce((sum, row) => ({ calories: sum.calories + row.calories,
    protein: sum.protein + row.protein }), { calories: 0, protein: 0 });
  const goal = state.profile ? targets(state.profile) : null;
  const remaining = goal ? goal.calories - totals.calories : 0;
  $('#calorie-label').textContent = goal ? (remaining >= 0 ? 'Осталось калорий' : 'Сверх цели') : 'Калории сегодня';
  $('#calorie-value').textContent = pretty(goal ? Math.abs(remaining) : totals.calories);
  $('#calorie-caption').textContent = goal ? pretty(totals.calories) + ' / ' + pretty(goal.calories) : '';
  setArenaRing($('#arena-calorie-ring'), totals.calories, goal?.calories);
  $('#protein-summary').textContent = pretty(totals.protein) + (goal ? ' / ' + pretty(goal.protein) : '') + ' г';
  setMeter($('#protein-progress'), totals.protein, goal?.protein);
  setGoalCompletion($('#calorie-goal'), !!goal && totals.calories >= goal.calories);
  setGoalCompletion($('#protein-goal'), !!goal && totals.protein >= goal.protein);
  $('#protein-progress').hidden = !goal;
  $('#nutrition-goals').hidden = !!goal;
  setChecklist('weight', state.weights.some(row => row.day === day));
  setChecklist('food', food.length > 0);
  setChecklist('training', rows.some(row => row.day === day && row.session !== state.active?.id));

  const groups = visibleGroups(state.profile);
  const weekly = aggregateWeek(rows, day);
  let weeklyTotal = 0;
  let weeklyTarget = 0;
  for (const [group] of groups) {
    const { target } = volumeGoal(state.profile, group);
    weeklyTotal += Math.min(weekly.get(group) ?? 0, target);
    weeklyTarget += target;
  }
  $('#weekly-meter-value').textContent = pretty(weeklyTotal) + ' / ' + pretty(weeklyTarget) + ' подх.';
  setMeter($('#weekly-meter'), weeklyTotal, weeklyTarget);
  setArenaRing($('#arena-weekly-ring'), weeklyTotal, weeklyTarget);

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
    return { name, count, label, style, order, priority: goal.priority };
  }).sort((a, b) => a.order - b.order || Number(b.priority) - Number(a.priority) || a.count - b.count);
  $('#recovery-list').innerHTML = '<ul class="item-list">' + readiness.map(row =>
    '<li class="item-row"><div><strong>' + row.name + (row.priority ? ' <span class="badge priority">Приоритет</span>' : '')
    + '</strong><small>' + row.count + ' подх. за неделю</small>'
    + '</div><span class="badge ' + row.style + '">' + row.label + '</span></li>').join('') + '</ul>';
  renderPresets();
  renderSteps();
  renderCardio();
}

function setLoad(row) {
  return pretty(row.weight) + ' кг × ' + row.reps + ' повт.';
}

function renderHistorySets(rows) {
  $('#history-list').innerHTML = rows.length ? '<ul class="item-list">' + rows.map(row => {
    const name = exerciseSlot(row.group, row.exercise) === row.group ? '' : row.exercise.trim();
    return '<li class="item-row"><div><strong class="history-exercise">' + GROUP_NAMES.get(row.group)
      + (name ? ' · ' + htmlText(name) : '') + '</strong><small>' + (row.warmup ? 'Разминка · ' : '') + setLoad(row) + ' · RIR '
      + (row.rir === 3 ? '3+' : row.rir) + '</small></div></li>';
  }).join('') + '</ul>'
    : emptyMessage('Подходов пока нет.');
}

function splitTargetText(groups, targets, shortWorkout = false) {
  return groups.map(group => GROUP_NAMES.get(group) + ' ' + expressTarget(targets[group], shortWorkout)).join(' · ');
}

function renderSplitPlan(panel, plan) {
  const { queue, completed, current, slots, shortages } = plan;
  const next = slots[0];
  const slot = current ? current.slot : next?.slot;
  panel.querySelector('.split-heading').textContent = slot
    ? (current ? 'Сейчас · День ' + slot : 'Следующая · День ' + slot + ' из ' + queue.freq)
    : (current ? 'Дополнительная тренировка' : 'План тренировок выполнен');
  const targets = current?.targets ?? next?.targets;
  const groups = current ? visibleGroups(state.profile).map(([group]) => group)
    .filter(group => Object.hasOwn(current.targets, group)) : next?.groups;
  const summary = groups?.length ? splitTargetText(groups, targets, state.active?.shortWorkout) + ' подх.' : '';
  const label = panel.querySelector('.split-groups');
  if (label.textContent !== summary) label.textContent = summary;
  panel.querySelector('.split-completed').textContent = 'За неделю завершено: ' + completed + ' из ' + queue.freq
    + (current && next ? ' · Следующая: день ' + next.slot : '');

  const days = panel.querySelector('.split-days');
  const dayRows = slots.map(day => '<li><button class="button secondary" type="button" data-action="split-day" data-value="'
    + day.slot + '" aria-pressed="' + (day === next) + '" aria-label="Сделать следующим день ' + day.slot + '">День '
    + day.slot + '</button><span>' + splitTargetText(day.groups, day.targets) + ' подх.</span></li>').join('');
  if (days.dataset.rows !== dayRows) {
    days.innerHTML = dayRows;
    days.dataset.rows = dayRows;
  }
  const detail = panel.querySelector('.split-shortages');
  const shortageRows = shortages.map(({ group, count, slot }) => '<li><span>' + GROUP_NAMES.get(group)
    + ' · вне плана: ' + count + ' подх.</span>' + (slot === null ? ''
      : '<button type="button" class="button secondary" data-action="split-transfer" data-value="' + group
      + '" aria-label="Добавить группу ' + GROUP_NAMES.get(group) + ' в день ' + slot + '">В день ' + slot + '</button>')
    + '</li>').join('');
  if (detail.dataset.rows !== shortageRows) {
    detail.innerHTML = shortageRows;
    detail.dataset.rows = shortageRows;
  }
  const week = panel.querySelector('.split-week');
  week.hidden = !slots.length && !shortages.length;
  week.querySelector('summary').textContent = shortages.length ? 'План недели · есть подходы вне плана' : 'План недели';
}

function renderGroupChips(groups, selected, weekly, planned) {
  const rail = $('#training-groups');
  const key = groups.map(([group]) => group).join(',');
  if (rail.dataset.groups !== key) {
    rail.innerHTML = groups.map(([group, name]) =>
      '<button class="button secondary group-chip goal-track" type="button" data-action="training-group" data-value="'
      + group + '"><strong>' + name + '</strong><small></small><span class="completion-label" hidden></span></button>').join('');
    rail.dataset.groups = key;
  }
  for (const chip of rail.querySelectorAll('button')) {
    const group = chip.dataset.value;
    const inPlan = planned.includes(group);
    chip.setAttribute('aria-pressed', String(group === selected));
    chip.classList.toggle('is-planned', inPlan);
    if (inPlan) chip.setAttribute('aria-description', 'В плане на сегодня');
    else chip.removeAttribute('aria-description');
    const count = weekly.get(group) ?? 0;
    const { target } = volumeGoal(state.profile, group);
    chip.querySelector('small').textContent = count + '/' + target + ' нед.';
    setGoalCompletion(chip, count >= target);
  }
}

function renderSessionPlan(group, volume, current) {
  const { target: weeklyTarget } = volumeGoal(state.profile, group);
  const completed = volume.current.get(group) ?? 0;
  const shortWorkout = state.active.shortWorkout === true;
  const planned = Object.hasOwn(current.targets, group);
  const target = expressTarget(current.targets[group] ?? 0, shortWorkout);
  const weeklyCount = volume.weekly.get(group) ?? 0;
  const sets = $('#session-plan-sets');
  const count = planned ? completed + ' / ' + target : String(completed);
  if (sets.textContent !== count) sets.textContent = count;
  $('#session-plan-week').textContent = 'За неделю: ' + weeklyCount + ' / ' + weeklyTarget + ' подх.';
  const meter = $('#session-plan-meter');
  meter.hidden = !planned;
  setMeter(meter, target ? completed : 1, target || 1);
  meter.closest('.session-plan').classList.toggle('is-complete', planned && completed >= target);
  $('#short-workout').checked = shortWorkout;
  $('#short-workout-hint').hidden = !shortWorkout;
  $('#session-plan-unplanned').hidden = planned;
  $('#session-plan-met').hidden = !planned || target > 0;
  $('#session-plan-tip').hidden = completed <= MAX_SESSION_SETS;
}

function previousSetText(row) {
  return row ? pretty(row.weight) + ' × ' + row.reps : '—';
}

function previousSetButton(row, index) {
  return row ? '<button class="button secondary previous-load" type="button" data-action="fill-set" data-value="'
    + index + '" aria-label="Подставить ' + setLoad(row) + ' из прошлой тренировки">' + previousSetText(row) + '</button>' : '—';
}

function trainingGroup(data, preferred = data.active?.draft?.group) {
  const groups = visibleGroups(data.profile);
  if (groups.some(([group]) => group === preferred)) return preferred;
  const latest = visibleSets(data).filter(row => row.session === data.active?.id).at(-1);
  return latest?.group ?? groups[0][0];
}

function exerciseChoices(data, group) {
  const choices = new Map();
  const add = name => {
    const slot = exerciseSlot(group, name);
    if (slot !== group && !choices.has(slot)) choices.set(slot, name.trim());
  };
  for (const name of data.exerciseNames[group] ?? []) add(name);
  for (const row of data.sets) if (row.group === group) add(row.exercise);
  return choices;
}

function renderExerciseChips(group, selected) {
  const rail = $('#training-exercises');
  if (rail.dataset.group !== group) {
    for (const chip of rail.querySelectorAll('[data-action="training-exercise"]')) chip.remove();
    rail.dataset.group = group;
    rail.scrollLeft = 0;
  }
  const chips = new Map([...rail.querySelectorAll('[data-action="training-exercise"]')]
    .map(chip => [chip.dataset.slot, chip]));
  const choices = exerciseChoices(state, group);
  for (const [slot, name] of choices) {
    let chip = chips.get(slot);
    if (!chip) {
      chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'button secondary exercise-chip';
      chip.dataset.action = 'training-exercise';
      chip.dataset.slot = slot;
      chip.append(document.createElement('span'));
      rail.append(chip);
    }
    chip.firstElementChild.textContent = name;
    chip.title = name;
    chip.dataset.value = name;
    chip.setAttribute('aria-pressed', String(slot === selected));
  }
  for (const [slot, chip] of chips) if (!choices.has(slot)) chip.remove();
}

function currentExerciseSets(data, slot) {
  return data.sets.filter(row => row.session === data.active?.id && exerciseSlot(row.group, row.exercise) === slot)
    .sort((a, b) => a.at - b.at);
}

function previousExerciseSets(data, slot) {
  return lastSession(data.sets.filter(row => !row.warmup && row.session !== data.active?.id &&
    exerciseSlot(row.group, row.exercise) === slot))
    .sort((a, b) => a.at - b.at);
}

function draftValues(form, index) {
  const { weight, reps, rir, warmup } = form.elements;
  return { index, weight: weight.value.slice(0, MAX_SET_INPUT_LENGTH), reps: reps.value.slice(0, MAX_SET_INPUT_LENGTH),
    rir: rir.value, warmup: warmup.checked };
}

function restoreTrainingDraft() {
  if (!state.active || state.active.draft) return;
  const legacy = drafts['set-form'];
  const session = state.active.id;
  const group = trainingGroup(state, legacy?.group);
  const fallback = { index: currentExerciseSets(state, group).length, weight: legacy?.weight, reps: legacy?.reps,
    rir: legacy?.rir };
  const inputs = legacy?.group === group && validSetDraft(fallback) ? { [group]: fallback } : {};
  commit(latest => latest.active?.id === session && !latest.active.draft
    ? { ...latest, active: { ...latest.active, draft: { group, inputs } } } : null);
}

function saveSetDraft(form) {
  const { active } = state;
  if (!active) return;
  const group = form.elements.group.value;
  const slot = exerciseSlot(group, active.draft?.exercises?.[group]);
  const index = currentExerciseSets(state, slot).length;
  const values = draftValues(form, index);
  const before = active.draft?.inputs[slot];
  if (before && Object.keys(values).every(key => before[key] === values[key])) return;
  if (!validSetDraft(values) || !GROUP_NAMES.has(group)) return;
  commit(latest => {
    const draft = latest.active?.draft;
    if (latest.active?.id !== active.id || trainingGroup(latest) !== group ||
        exerciseSlot(group, draft?.exercises?.[group]) !== slot ||
        currentExerciseSets(latest, slot).length !== index) return null;
    return { ...latest, active: { ...latest.active, draft: { ...draft, group,
      inputs: { ...draft?.inputs, [slot]: values } } } };
  });
}

function selectTrainingExercise(value) {
  if (!state.active) return false;
  const group = trainingGroup(state);
  const session = state.active.id;
  const input = $('#training-exercise');
  const typed = value.trim().slice(0, MAX_EXERCISE_LENGTH);
  const slot = exerciseSlot(group, typed);
  const previous = state.active.draft?.exercises?.[group] ?? '';
  if (slot === exerciseSlot(group, previous)) {
    input.value = previous;
    return true;
  }
  if (!commit(latest => {
    if (latest.active?.id !== session || trainingGroup(latest) !== group) return null;
    const draft = latest.active.draft;
    const exercises = { ...draft?.exercises };
    const knownName = exerciseChoices(latest, group).get(slot);
    const exerciseNames = slot === group || knownName ? latest.exerciseNames
      : { ...latest.exerciseNames, [group]: [...(latest.exerciseNames[group] ?? []), typed] };
    if (slot === group) delete exercises[group];
    else exercises[group] = knownName ?? typed;
    return { ...latest, exerciseNames, active: { ...latest.active, draft: {
      ...draft, group, exercises, inputs: draft?.inputs ?? {},
    } } };
  })) return false;
  input.value = state.active.draft.exercises[group] ?? '';
  formError($('#set-form'));
  renderTraining();
  return true;
}

function selectTrainingGroup(group) {
  if (!state.active || !visibleGroups(state.profile).some(([key]) => key === group)) return;
  if (!selectTrainingExercise($('#training-exercise').value)) return;
  const session = state.active.id;
  if (state.active.draft?.group === group || commit(latest => latest.active?.id === session
      && visibleGroups(latest.profile).some(([key]) => key === group)
      ? { ...latest, active: { ...latest.active, draft: { ...latest.active.draft,
        group, inputs: latest.active.draft?.inputs ?? {} } } } : null)) {
    formError($('#set-form'));
    $('#training-exercise').value = state.active.draft?.exercises?.[group] ?? '';
    renderTraining();
  }
}

function updateSetFields(form, group, slot, sets, previous, workCount) {
  const { group: groupField, weight, reps, rir, warmup } = form.elements;
  groupField.value = group;
  const saved = state.active.draft?.inputs[slot];
  const lastWork = sets.filter(row => !row.warmup).at(-1);
  const reference = previous[workCount] ?? lastWork;
  const values = saved?.index === sets.length ? saved : {
    weight: reference?.weight ?? '', reps: reference?.reps ?? '', rir: lastWork?.rir ?? 2,
  };
  for (const field of [weight, reps, rir]) {
    const value = String(values[field.name]);
    if (field.value !== value) field.value = value;
  }
  warmup.checked = values.warmup ?? false;
}

function fillPreviousSet(index) {
  if (!state.active) return;
  const form = $('#set-form');
  const group = form.elements.group.value;
  const row = previousExerciseSets(state, exerciseSlot(group, state.active.draft?.exercises?.[group]))[index];
  if (!row) return;
  form.elements.weight.value = row.weight;
  form.elements.reps.value = row.reps;
  saveSetDraft(form);
  formError(form);
  renderWarmUp();
}

function warmUpSets(weight) {
  return [[50, 8], [70, 4], [85, 2]].map(([percent, reps]) => ({
    percent, reps, weight: Math.round(weight * percent / 250) * 2.5,
  }));
}

function renderWarmUp() {
  const result = $('#warm-up-result');
  if (result.hidden) return;
  const { weight, group } = $('#set-form').elements;
  const previous = previousExerciseSets(state, exerciseSlot(group.value, state.active?.draft?.exercises?.[group.value]));
  const working = weight.value.trim() ? numeric(weight.value) : previous.length ? metrics(previous).peak : NaN;
  result.innerHTML = numberIn(working, 0, 1000) ? '<ul>' + warmUpSets(working).map(row =>
    '<li><span>' + row.percent + '%</span><strong>' + setLoad(row) + '</strong></li>').join('') + '</ul>'
    : 'Укажите рабочий вес';
}

function showWarmUp(open) {
  $('#warm-up-result').hidden = !open;
  $('[data-action="warm-up"]').setAttribute('aria-expanded', String(open));
  renderWarmUp();
}

function weightStep(group, experience = DEFAULT_EXPERIENCE) {
  return experience === 'advanced' && ['biceps', 'triceps', 'shoulders', 'core', 'forearms'].includes(group) ? 1.25 : 2.5;
}

function renderWeightSteps(form, step) {
  for (const button of form.querySelectorAll('[data-action="weight"]')) {
    const decrement = Number(button.dataset.value) < 0;
    button.dataset.value = String(decrement ? -step : step);
    button.textContent = signed(decrement ? -step : step) + ' кг';
    button.setAttribute('aria-label', (decrement ? 'Уменьшить' : 'Увеличить') + ' вес на ' + pretty(step) + ' кг');
  }
}

function trainingAdvice(rows, range, goal, step) {
  const onCut = goal === 'cut_mild' || goal === 'cut_aggressive';
  const note = onCut ? '<p>На дефиците удержание прошлых повторений и веса — уже победа.</p>' : '';
  if (!rows.length) return '<p>Запишите рабочие подходы и завершите тренировку, чтобы получить первую цель.</p>' + note;

  const [min, max] = range;
  const { previous, rangeComplete, next } = progression(rows, range);
  const summary = previous.join(' / ');
  if (rangeComplete) {
    const nextWeight = rows.every(row => row.weight + step <= MAX_SET_WEIGHT)
      ? 'Добавьте ' + signed(step) + ' кг и начните с ≈ ' + min + ' повторений.'
      : 'Прибавка превысит предел записи в 1 000 кг.';
    return '<p><b>Диапазон ' + min + '–' + max + ' закрыт (' + summary + ')!</b> ' + nextWeight + '</p>' + note;
  }
  return '<p>Прошлый раз: ' + summary + ' → <b>Цель сегодня: ' + next.join(' / ')
    + '</b> (дойти до ' + max + ' во всех подходах).</p>' + note;
}

function rirCue(group) {
  if (['chest', 'back'].includes(group)) return 'База: держите 1–3 RIR (в запасе 1–3 повторения)';
  if (['biceps', 'triceps', 'forearms', 'shoulders'].includes(group)) {
    return 'Изоляция: 1–2 RIR, в последнем подходе можно 0–1 RIR';
  }
  return '';
}

function renderTraining() {
  const active = state.active;
  const plan = weeklySplit(state, day);
  renderSplitPlan($('#training-split'), plan);
  $('#training-empty').hidden = !!active;
  $('#training-active').hidden = !active;
  $('#cancel-workout-top').hidden = !active;
  $('#training-summary').textContent = active ? 'Начало в ' + timeLabel.format(active.startedAt)
    : 'Подходы по мышечным группам и отдых между ними.';
  if (!active) return;

  const groups = visibleGroups(state.profile);
  const group = trainingGroup(state);
  const exercise = active.draft?.exercises?.[group] ?? '';
  const slot = exerciseSlot(group, exercise);
  renderGroupChips(groups, group, plan.volume.weekly, Object.keys(plan.current.targets));
  renderSessionPlan(group, plan.volume, plan.current);
  const form = $('#set-form');
  const input = $('#training-exercise');
  if ((document.activeElement !== input || form.elements.group.value !== group) && input.value !== exercise) {
    input.value = exercise;
  }
  renderExerciseChips(group, slot);
  const previous = previousExerciseSets(state, slot);
  const sets = currentExerciseSets(state, slot);
  const range = state.repRanges[slot] ?? defaultRepRange(group);
  $('#rep-range').value = range;
  const step = weightStep(group, state.profile?.experience);
  renderWeightSteps(form, step);
  $('#training-advice').innerHTML = trainingAdvice(previous, REP_RANGES[range], state.profile?.goal, step);
  const cue = $('#training-rir');
  cue.textContent = rirCue(group);
  cue.hidden = !cue.textContent;
  $('#training-plateau').hidden = !hasPlateau(completedExerciseSessions(state, slot), state.profile?.experience);
  $('#record-badge').hidden = recordBadgeExercise !== slot;
  const note = $('#group-note');
  const savedNote = state.notes[slot] ?? '';
  if (note.value !== savedNote) note.value = savedNote;

  let workIndex = 0;
  $('#saved-sets').innerHTML = sets.map((row, index) => {
    const previousCell = row.warmup ? 'Разминка' : previousSetButton(previous[workIndex], workIndex++);
    return '<tr class="set-done' + (row.id === highlightedSet ? ' is-new' : '') + '"><th scope="row">'
      + '<span class="set-number">' + (index + 1) + completionCheck() + '</span></th><td>' + previousCell
      + '</td><td>' + pretty(row.weight) + '</td><td>' + row.reps + '</td><td>' + (row.rir === 3 ? '3+' : row.rir)
      + '</td><td><button type="button" class="button quiet square" data-action="delete-set" data-id="'
      + row.id + '" aria-label="Удалить подход ' + (index + 1) + '">' + icon('trash') + '</button></td></tr>';
  }).join('');
  updateSetFields(form, group, slot, sets, previous, workIndex);
  highlightedSet = null;
  $('#next-set').textContent = sets.length + 1;
  $('#previous-set').innerHTML = previousSetButton(previous[workIndex], workIndex);
  renderWarmUp();
}

function renderTimer(seconds = timeLeft(state.active?.timerEnd ?? null)) {
  const running = state.active?.timerEnd != null && seconds > 0;
  $('#rest-bar').hidden = !running;
  document.body.classList.toggle('with-rest-timer', running);
  const text = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  if ($('#timer-value').textContent !== text) $('#timer-value').textContent = text;
}

function renderCalendar(days, cardioDays) {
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
    const cardio = cardioDays.has(key);
    cells += '<time class="calendar-day' + (active ? ' active' : '') + (cardio ? ' has-cardio' : '') + (key === day ? ' current' : '')
      + '" datetime="' + key + '"' + (key === day ? ' aria-current="date"' : '') + '><span aria-hidden="true">'
      + date.getDate() + '</span><span class="visually-hidden">' + accessibilityDay.format(date)
      + (active ? ', была тренировка' : '') + (cardio ? ', была кардиоактивность' : '') + '</span></time>';
    date.setDate(date.getDate() + 1);
  }
  $('#calendar-grid').innerHTML = cells;
}

function pointsFrom(map) {
  return [...map.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([date, value]) => ({ day: date, value }));
}

function exponentialTrend(points, alpha = .2) {
  let trend;
  return points.map(point => {
    trend = trend === undefined ? point.value : alpha * point.value + (1 - alpha) * trend;
    return { ...point, trend };
  });
}

function chartPoints(metric, sets, group, slot = '') {
  if (metric === 'weight') {
    return exponentialTrend(pointsFrom(new Map(weightByDay(state.weights).map(row => [row.day, row.weight]))));
  }
  const totals = new Map();
  if (metric === 'calories') {
    for (const row of state.nutrition) totals.set(row.day, (totals.get(row.day) ?? 0) + row.calories);
  } else {
    for (const row of sets) {
      if (row.warmup || (group && row.group !== group) || (slot && exerciseSlot(row.group, row.exercise) !== slot)) continue;
      const previous = totals.get(row.day) ?? 0;
      totals.set(row.day, metric === 'peak' ? Math.max(previous, row.weight) : previous + row.weight * row.reps);
    }
  }
  return pointsFrom(totals);
}

function dayNumber(date) {
  return Date.parse(date + 'T00:00:00Z') / (24 * HOUR);
}

function dayAt(number) {
  return new Date(number * 24 * HOUR).toISOString().slice(0, 10);
}

function smoothLine(points) {
  const slopes = points.slice(1).map(([x, y], i) => (y - points[i][1]) / (x - points[i][0]));
  const tangents = points.map((_, i) => {
    if (i === 0) return slopes[0];
    if (i === points.length - 1) return slopes.at(-1);
    const before = slopes[i - 1];
    const after = slopes[i];
    return before * after <= 0 ? 0 : 2 * before * after / (before + after);
  });
  const pointText = (x, y) => x.toFixed(2) + ',' + y.toFixed(2);
  return 'M' + pointText(...points[0]) + points.slice(1).map(([x, y], i) => {
    const [px, py] = points[i];
    const dx = (x - px) / 3;
    const clamp = value => Math.max(Math.min(y, py), Math.min(Math.max(y, py), value));
    return 'C' + pointText(px + dx, clamp(py + tangents[i] * dx)) + ' '
      + pointText(x - dx, clamp(y - tangents[i + 1] * dx)) + ' ' + pointText(x, y);
  }).join('');
}

function chartSvg(points, start, end, metric) {
  const [title, unit] = CHARTS[metric];
  const baseDay = dayNumber(start);
  const endDay = dayNumber(end);
  const plotLeft = 47;
  const plotRight = 353;
  const plotBottom = 148;
  const axis = new Intl.NumberFormat('ru-RU', { notation: 'compact', maximumFractionDigits: 1 });
  let low = Infinity;
  let high = -Infinity;
  for (const point of points) {
    low = Math.min(low, point.value, point.trend ?? point.value);
    high = Math.max(high, point.value, point.trend ?? point.value);
  }
  const margin = Math.max((high - low) / 9, metric === 'weight' ? .15 : 1);
  low = Math.max(0, low - margin);
  high += margin;
  const x = value => plotLeft + (dayNumber(value) - baseDay) / (endDay - baseDay) * (plotRight - plotLeft);
  const y = value => plotBottom - (value - low) / (high - low) * 131;
  const actual = points.map(point => [x(point.day), y(point.value)]);
  const trend = points.map(point => [x(point.day), y(point.trend ?? point.value)]);
  const line = smoothLine(trend);
  const grid = [high, (low + high) / 2, low].map(value =>
    '<path class="chart-gridline" d="M' + plotLeft + ' ' + y(value).toFixed(2) + 'H' + plotRight
    + '"/><text class="chart-label" x="0" y="' + (y(value) + 3).toFixed(2) + '">' + axis.format(value) + '</text>').join('');
  const circles = actual.map(([px, py], index) => '<circle class="chart-dot" cx="' + px.toFixed(2) + '" cy="'
    + py.toFixed(2) + '" r="2.75"><title>' + accessibilityDay.format(dateFromDay(points[index].day)) + ', '
    + pretty(points[index].value) + ' ' + unit + '</title></circle>').join('');
  const datePositions = [...new Set([baseDay, Math.round((baseDay + endDay) / 2), endDay])];
  const ticks = datePositions.map((date, index) => '<text class="chart-label" x="' + x(dayAt(date)).toFixed(2)
    + '" y="168" text-anchor="' + (index === 0 ? 'start' : index === datePositions.length - 1 ? 'end' : 'middle')
    + '">' + shortDay.format(dateFromDay(dayAt(date))) + '</text>').join('');
  const underlay = metric === 'weight'
    ? '<polyline class="chart-guide" points="' + actual.map(point => point.map(n => n.toFixed(2)).join(',')).join(' ') + '"/>'
    : '<defs><linearGradient id="chart-shade" x2="0" y2="1"><stop offset="0" stop-color="currentColor" stop-opacity=".2"/>'
      + '<stop offset="1" stop-color="currentColor" stop-opacity=".01"/></linearGradient></defs><path class="chart-fill" fill="url(#chart-shade)" d="'
      + line + 'L' + trend.at(-1)[0].toFixed(2) + ',' + plotBottom + 'L' + trend[0][0].toFixed(2) + ',' + plotBottom + 'Z"/>';
  return '<svg role="img" aria-label="' + title + ', точек ' + points.length
    + '" viewBox="0 0 360 175"><path class="chart-axis" d="M' + plotLeft + ' ' + plotBottom + 'H' + plotRight + '"/>'
    + grid + underlay + '<path class="chart-trend" d="' + line + '"/>' + circles + ticks + '</svg>';
}

function seriesDelta(points) {
  if (points.length < 2) return null;
  const first = points[0];
  const last = points.at(-1);
  return Math.round(((last.trend ?? last.value) - (first.trend ?? first.value)) * 100) / 100;
}

function deltaClass(delta) {
  return delta > 0 ? 'delta-up' : delta < 0 ? 'delta-down' : '';
}

function renderInsights(points, metric) {
  const box = $('#insight-changes');
  box.dataset.metric = metric;
  const [, unit] = CHARTS[metric];
  box.innerHTML = [3, 7].map(days => {
    const recent = points.filter(point => point.day >= shiftDay(day, 1 - days));
    const delta = seriesDelta(recent);
    let spark = '';
    if (delta !== null) {
      let low = Infinity;
      let high = -Infinity;
      const values = recent.map(point => point.trend ?? point.value);
      for (const value of values) {
        low = Math.min(low, value);
        high = Math.max(high, value);
      }
      const coordinates = values.map((value, i) => [2 + i * 44 / (values.length - 1),
        high === low ? 9 : 15 - (value - low) / (high - low) * 12]);
      spark = '<svg aria-hidden="true" viewBox="0 0 48 18"><path class="spark-axis" d="M2 16H46"/>'
        + '<path d="' + smoothLine(coordinates) + '"/></svg>';
    }
    return '<div class="insight-row"><span>' + days + (days === 3 ? ' дня' : ' дней') + '</span><span>' + spark
      + '</span><strong class="' + deltaClass(delta) + '">' + (delta === null ? '—' : signed(delta) + ' ' + unit)
      + '</strong></div>';
  }).join('');
}

function renderAnalytics(rows = visibleSets(state)) {
  const metric = Object.hasOwn(CHARTS, drafts.chartMetric) ? drafts.chartMetric : 'weight';
  const period = PERIODS.includes(drafts.chartPeriod) ? drafts.chartPeriod : '30';
  const [title, unit] = CHARTS[metric];
  $('#analytics-chart').dataset.metric = metric;
  $('#chart-title').textContent = title;
  for (const button of document.querySelectorAll('[data-action="chart-metric"],[data-action="chart-period"]')) {
    button.setAttribute('aria-pressed', String(button.dataset.value === (button.dataset.action === 'chart-metric' ? metric : period)));
  }
  const groupField = $('#chart-group-field');
  groupField.hidden = metric !== 'peak' && metric !== 'tonnage';
  const select = $('#chart-group');
  const groups = visibleGroups(state.profile);
  const options = [['', 'Все группы'], ...groups];
  const optionKey = options.map(([group]) => group).join(',');
  if (select.dataset.options !== optionKey) {
    select.replaceChildren(...options.map(([group, name]) => new Option(name, group)));
    select.dataset.options = optionKey;
  }
  const choice = drafts.chartGroup;
  select.value = options.some(([group]) => group === choice) ? choice : '';
  const group = groupField.hidden ? '' : select.value;
  const exerciseSelect = $('#chart-exercise');
  $('#chart-exercise-field').hidden = groupField.hidden;
  exerciseSelect.disabled = !group;
  const exercises = [['', 'Все упражнения группы']];
  if (group) {
    if (rows.some(row => row.group === group && exerciseSlot(group, row.exercise) === group)) {
      exercises.push([group, GROUP_NAMES.get(group)]);
    }
    exercises.push(...exerciseChoices(state, group));
  }
  const currentExercises = JSON.stringify(exercises);
  if (exerciseSelect.dataset.options !== currentExercises) {
    exerciseSelect.replaceChildren(...exercises.map(([slot, name]) => new Option(name, slot)));
    exerciseSelect.dataset.options = currentExercises;
  }
  const filter = drafts.chartExercise;
  exerciseSelect.value = exercises.some(([slot]) => slot === filter) ? filter : '';
  const all = chartPoints(metric, rows, group, exerciseSelect.value).filter(point => point.day <= day);
  const start = period === 'all' ? all[0]?.day ?? day : shiftDay(day, 1 - Number(period));
  const points = all.filter(point => point.day >= start);
  const delta = seriesDelta(points);
  const average = delta !== null ? points.reduce((sum, point) => sum + point.value, 0) / points.length : null;
  $('#chart-average').innerHTML = average === null ? '—' : pretty(average) + ' <small>' + unit + '</small>';
  const difference = $('#chart-delta');
  difference.className = deltaClass(delta);
  difference.innerHTML = delta === null ? '—' : signed(delta) + ' <small>' + unit + '</small>';
  $('#chart-range').textContent = start === day ? shortDay.format(dateFromDay(day))
    : shortDay.format(dateFromDay(start)) + ' — ' + shortDay.format(dateFromDay(day));
  $('#chart-plot').innerHTML = points.length < 2 ? '<p class="chart-empty">Для графика нужны хотя бы две записи в разные дни.</p>'
    : chartSvg(points, start, day, metric);
  $('#weight-legend').hidden = metric !== 'weight' || points.length < 2;
  renderInsights(all, metric);
}

function renderHistory(rows, days) {
  const select = $('#history-date');
  const dates = [...days].sort().reverse();
  const choice = days.has(select.value) ? select.value : dates[0];
  $('#history-date-field').hidden = !dates.length;
  select.replaceChildren(...dates.map(date => new Option(accessibilityDay.format(dateFromDay(date)), date)));
  if (choice) select.value = choice;
  renderHistorySets(rows.filter(row => row.day === choice).sort((a, b) => b.at - a.at));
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
      + ' кг. За неделю ' + signed(check.actualWeeklyChange) + ' кг при цели '
      + check.targetPace + ' кг.';
    why.hidden = explanation.hidden = false;
    const basis = 'Сравниваем средние за две недели, чтобы сгладить суточные колебания веса. ';
    if (check.locked) {
      explanation.textContent = basis + 'Следующее изменение доступно с ' + shortDay.format(dateFromDay(check.nextDate)) + '.';
    } else if (check.delta) {
      const direction = check.delta < 0 ? 'Средний вес выше целевого темпа.' : 'Средний вес ниже целевого темпа.';
      explanation.textContent = basis + direction + ' Предлагаем ' + signed(check.delta)
        + ' ккал. Новая цель — ' + pretty(check.nextCalories) + ' ккал в день.'
        + (check.delta !== check.suggested ? ' Изменение ограничено минимальной нормой.' : '');
      apply.hidden = false;
    } else if (check.suggested) {
      explanation.textContent = basis + 'Текущая цель уже на минимальной норме '
        + pretty(check.nextCalories) + ' ккал в день.';
    } else {
      explanation.textContent = basis + 'Темп в пределах ±0,2 кг от цели. Менять норму не требуется.';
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
  renderCalendar(days, new Set(state.cardio.map(row => row.day)));
  renderHistory(rows, days);
  renderCheckIn();
  renderComposition();
  const weekly = aggregateWeek(rows, day);
  const groups = visibleGroups(state.profile);
  const goal = state.profile?.goal ?? 'maintain';
  const experience = state.profile?.experience ?? DEFAULT_EXPERIENCE;
  const level = TRAINING_EXPERIENCES[experience];
  $('#weekly-description').textContent = goalPlan(goal, experience).label + ' · ' + level.label + ' · приоритет '
    + rangeText(scaledVolume(level.priority, goal)) + ' рабочих подходов.';
  const volume = groups.map(([group, name]) => {
    const count = weekly.get(group) ?? 0;
    const { low, high, target, priority } = volumeGoal(state.profile, group);
    return { name, count, low, high, target, priority };
  });
  const weeklyList = $('#weekly-list');
  weeklyList.innerHTML = '<div class="weekly">' + volume.map(({ name, count, low, high, target, priority }) => {
    const band = count < low ? 'low' : count > high ? 'high' : '';
    const completed = count >= target;
    return '<div class="weekly-line goal-track' + (completed ? ' goal-done' : '') + '"><div class="weekly-label"><strong>' + name
      + (priority ? ' <span class="badge priority">Приоритет</span>' : '') + '</strong>'
      + '<span class="badge ' + band + '">' + count + '/' + target + ' · ' + low + '–' + high + '</span></div>'
      + '<div class="weekly-rail" aria-hidden="true"><span class="weekly-fill ' + band + '"></span></div>'
      + (completed ? '<span class="completion-label">' + completionCheck() + 'Цель выполнена</span>' : '') + '</div>';
  }).join('') + '</div>';
  weeklyList.querySelectorAll('.weekly-rail').forEach((rail, index) => {
    const { count, low, high } = volume[index];
    rail.style.setProperty('--goal-start', (low / high * 100) + '%');
    rail.firstElementChild.style.width = Math.min(100, count / high * 100) + '%';
  });

  renderAnalytics(rows);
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
  fillForm($('#profile-data'), { freq: state.settings.freq });
  $('#sound').checked = state.settings.sound;
  renderNotificationSetting();
  fillForm($('#step-goal-form'), { goal: state.settings.stepGoal, ...drafts['step-goal-form'] });
  const adjustment = state.profile?.calorieAdjustment ?? 0;
  $('#adaptation-controls').hidden = !adjustment;
  $('#adaptation-summary').textContent = 'Адаптация нормы: ' + signed(adjustment) + ' ккал в день';
}

function updatePriorityOptions(form) {
  const focus = form.elements.focus.value;
  const active = new Set(visibleGroups({ focus }).map(([group]) => group));
  if (focus === 'upper_min_legs') active.delete('legs');
  const options = [...form.querySelectorAll('[data-priority]')];
  const count = options.filter(input => active.has(input.dataset.priority) && input.checked).length;
  for (const input of options) {
    const visible = active.has(input.dataset.priority);
    input.parentElement.hidden = !visible;
    input.disabled = !visible || (count >= MAX_PRIORITIES && !input.checked);
  }
}

function updateGoalHint(form) {
  const goal = form.elements.goal.value;
  const experience = form.elements.experience.value;
  const bulk = goalPlan('bulk_lean', experience);
  form.querySelector('option[value="bulk_lean"]').textContent = bulk.label + ' (' + goalPace(bulk) + ' кг/нед)';
  const plan = goalPlan(goal, experience);
  const pace = plan.weekly === 0 ? 'Стабильный вес' : 'Ориентир ' + goalPace(plan) + ' кг/нед';
  const context = goal === 'cut_aggressive' ? ' Недельный объём снижен примерно на 20% для восстановления.'
    : goal === 'cut_mild' ? ' Недельный объём снижен примерно на 10% для сохранения силы.' : '';
  form.querySelector('#goal-training-hint').textContent = pace + ' · ' + signed(plan.calories)
    + ' ккал от суточного расхода · белок ' + pretty(plan.protein) + ' г/кг.' + context;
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
  fillForm(form, { freq: state.settings.freq });
  updatePriorityOptions(form);
  updateGoalHint(form);
}

function saveProfile(form) {
  const fields = Object.fromEntries(new FormData(form));
  const priorities = visibleGroups({ focus: fields.focus }).map(([group]) => group)
    .filter(group => Object.hasOwn(fields, 'priority-' + group));
  const profile = { sex: fields.sex, age: numeric(fields.age), height: numeric(fields.height), weight: numeric(fields.weight),
    activity: fields.activity, goal: fields.goal, focus: fields.focus, experience: fields.experience, priorities };
  if (priorities.length > MAX_PRIORITIES) {
    formError(form, 'Выберите не более трёх приоритетных групп.');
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

function storeFood(collection, food, barcodeLink) {
  if (!validFood(food) || (barcodeLink &&
      (!validBarcodeCode(barcodeLink.code) || !validBarcodeProduct(barcodeLink.product)))) return false;
  const row = { ...entry(Date.now()), ...food };
  return commit(latest => ({
    ...latest,
    [collection]: [...latest[collection], row],
    barcodeProducts: barcodeLink ? { ...latest.barcodeProducts, [barcodeLink.code]: barcodeLink.product } : latest.barcodeProducts,
  }));
}

function addNutrition(calories, protein, name, barcodeLink) {
  const food = name ? { calories, protein, name } : { calories, protein };
  if (!storeFood('nutrition', food, barcodeLink)) return false;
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
  const preset = { name: fields.name.trim(), calories: numeric(fields.calories),
    protein: fields.protein.trim() ? numeric(fields.protein) : 0 };
  if (!validFoodName(preset.name) || !validFood(preset)) {
    formError(form, 'Введите название, целое число калорий и, если нужно, количество белка.');
    return;
  }
  if (!storeFood('presets', preset)) return;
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
  if (form.id === 'quick-weigh-form') $('#quick-weigh').close();
  syncDay();
  render();
  toast('Вес записан');
}

function saveCardio(form) {
  const { type, minutes, calories } = form.elements;
  const duration = numeric(minutes.value);
  const row = { ...entry(Date.now()), type: type.value, minutes: duration,
    calories: calories.value.trim() ? numeric(calories.value) : estimateCardioCalories(state, type.value, duration) };
  if (!validCardio(row)) {
    formError(form, 'Укажите вид активности, длительность от 1 до 1 440 мин и целое число калорий.');
    return;
  }
  if (!commit(latest => ({ ...latest, cardio: [...latest.cardio, row] }))) return;
  form.reset();
  clearDraft(form);
  syncDay();
  renderCardio();
  toast('Активность записана');
}

function openQuickWeigh() {
  const dialog = $('#quick-weigh');
  if (typeof dialog.showModal !== 'function') {
    show('progress');
    $('#weigh-in-form').elements.weight.focus();
    return;
  }
  const form = $('#quick-weigh-form');
  const latest = latestWeighIn(state);
  form.elements.weight.value = latest?.weight ?? state.profile?.weight ?? '';
  formError(form);
  if (!dialog.open) dialog.showModal();
  form.elements.weight.select();
}

function applyCheckIn() {
  const date = localDay();
  if (!commit(latest => {
    const check = weeklyCheckIn(latest, date);
    if (check.status !== 'ready' || check.locked || !check.delta) return null;
    return { ...latest, lastCheckIn: date, profile: { ...latest.profile,
      calorieAdjustment: check.adjustment } };
  })) return;
  syncDay();
  renderCheckIn();
  toast('Новая норма: ' + pretty(targets(state.profile).calories) + ' ккал в день');
}

function startTraining() {
  if (!state.active && !commit(latest => {
    if (latest.active) return latest;
    const now = Date.now();
    const { queue, slots: [next] } = weeklySplit(latest, localDay(now));
    const plan = { week: queue.week, slot: next?.slot ?? null, targets: next?.targets ?? {} };
    return { ...latest, weekPlan: queue, active: { id: id(), startedAt: now, timerEnd: null, plan,
      draft: { group: next?.groups[0] ?? trainingGroup(latest), inputs: {} } } };
  })) return;
  show('training', true);
  updateWakeLock();
}

function recapStats(recap) {
  const stats = [
    ['Рабочие подходы', pretty(recap.workingSets)],
    ['Общий объём', pretty(recap.tonnage) + ' кг'],
    ['К прошлой тренировке', recap.delta === null ? '—' : signed(recap.delta) + ' кг'],
  ];
  if (recap.elapsed !== null) stats.unshift(['Длительность', recap.elapsed ? recap.elapsed + ' мин' : 'Меньше минуты']);
  return stats;
}

function showWorkoutRecap(recap) {
  workoutRecap = recap;
  $('#recap-stats').innerHTML = recapStats(recap).map(([label, amount]) =>
    '<div><dt>' + label + '</dt><dd>' + amount + '</dd></div>').join('');
  for (const [section, entries] of [['records', recap.records], ['week', recap.groups]]) {
    $('#recap-' + section + '-section').hidden = !entries.length;
    $('#recap-' + section).innerHTML = entries.map(value => '<li>' + htmlText(value) + '</li>').join('');
  }
  $('#recap-copy-feedback').textContent = '';
  $('#workout-recap').showModal();
}

async function copyWorkoutRecap() {
  const recap = workoutRecap;
  if (!recap) return;
  const lines = ['Тренировка завершена!', ...recapStats(recap).map(([name, value]) => name + ' — ' + value)];
  if (recap.records.length) lines.push('', 'Личные рекорды', ...recap.records);
  if (recap.groups.length) lines.push('', 'За неделю', ...recap.groups);
  let feedback;
  try {
    await navigator.clipboard.writeText(lines.join('\n'));
    feedback = 'Отчёт скопирован';
  } catch {
    feedback = 'Не удалось скопировать отчёт. Можно выделить текст в окне.';
  }
  if (workoutRecap === recap && $('#workout-recap').open) $('#recap-copy-feedback').textContent = feedback;
}

function finishTraining() {
  if (state.active && !selectTrainingExercise($('#training-exercise').value)) return;
  const session = state.active?.id;
  let recap;
  if (!session || !commit(latest => {
    if (latest.active?.id !== session) return null;
    const now = Date.now();
    recap = buildWorkoutRecap(latest, now);
    const { freq, splitDay } = latest.settings;
    const date = localDay(now);
    const queue = splitQueue(latest, date);
    const slot = latest.active.plan ? latest.active.plan.slot : queue.order[0];
    const order = queue.order.includes(slot) ? queue.order.filter(day => day !== slot) : queue.order.slice(0, -1);
    return { ...latest, active: null, weekPlan: withSplitOrder(queue, order),
      completedWorkouts: { ...latest.completedWorkouts, [session]: date },
      settings: { ...latest.settings, splitDay: order[0] ?? (slot ? slot % freq + 1 : splitDay) },
    };
  })) return;
  pendingBeep = 0;
  showWarmUp(false);
  recordBadgeExercise = null;
  updateWakeLock();
  show('today', true);
  showWorkoutRecap(recap);
}

function cancelTraining(session, confirmed = false) {
  if (!session || state.active?.id !== session) return;
  const original = state;
  let needsConfirmation = false;
  if (!commit(latest => {
    if (latest.active?.id !== session) return null;
    const sets = latest.sets.filter(row => row.session !== session);
    const confirmedSets = latest.sets.length - sets.length;
    if (!confirmed && confirmedSets > 0) {
      needsConfirmation = true;
      return null;
    }
    // Disable draft writes before removing the draft from shared storage.
    state = { ...original, active: null };
    return { ...latest, active: null, sets };
  })) {
    state = original;
    if (needsConfirmation) {
      const dialog = $('#cancel-workout-confirm');
      sessionToCancel = session;
      dialog.returnValue = 'continue';
      if (!dialog.open) dialog.showModal();
    }
    return;
  }

  const form = $('#set-form');
  form.reset();
  formError(form);
  clearDraft(form);
  highlightedSet = null;
  recordBadgeExercise = null;
  pendingBeep = 0;
  showWarmUp(false);
  renderTimer();
  updateWakeLock();
  show('training', true);
  toast('Тренировка отменена');
}

function setShortWorkout(enabled) {
  const session = state.active?.id;
  if (!session) return;
  commit(latest => latest.active?.id === session
    ? { ...latest, active: { ...latest.active, shortWorkout: enabled } } : null);
  renderTraining();
}

function setTrainingFrequency(freq) {
  if (!Object.hasOwn(TRAINING_SPLITS, freq)) return;
  commit(latest => {
    if (latest.settings.freq === freq) return null;
    const date = localDay();
    const active = keepActivePlan(latest.active, weeklySplit(latest, date).current);
    return { ...latest, active, weekPlan: null, settings: { ...latest.settings, freq,
      splitDay: Math.min(latest.settings.splitDay, freq) } };
  });
  fillForm($('#profile-data'), { freq: state.settings.freq });
}

function keepActivePlan(active, plan) {
  return active && !active.plan ? { ...active, plan } : active;
}

function selectSplitDay(splitDay, panel) {
  syncDay();
  if (!commit(latest => {
    const { queue, current, slots } = weeklySplit(latest, localDay());
    const pending = slots.map(day => day.slot);
    if (!pending.includes(splitDay) || pending[0] === splitDay) return null;
    const reserved = queue.order.filter(slot => !pending.includes(slot));
    const order = [...reserved, splitDay, ...pending.filter(slot => slot !== splitDay)];
    return { ...latest, active: keepActivePlan(latest.active, current), weekPlan: withSplitOrder(queue, order),
      settings: { ...latest.settings, splitDay: order[0] } };
  })) return;
  render();
  panel?.querySelector('[data-action="split-day"][aria-pressed="true"]')?.focus({ preventScroll: true });
}

function offerSplitTransfer(group) {
  syncDay();
  const { queue, shortages } = weeklySplit(state, day);
  const offer = shortages.find(item => item.group === group && item.slot !== null);
  if (!offer) return;
  const dialog = $('#split-transfer');
  if (dialog.open) return;
  splitTransfer = { ...offer, week: queue.week };
  $('#split-transfer-description').textContent = GROUP_NAMES.get(group) + ' · вне плана: ' + offer.count
    + ' подх. Добавить группу в день ' + offer.slot + '?';
  dialog.returnValue = 'cancel';
  dialog.showModal();
}

function addSplitTransfer(offer) {
  let changed = false;
  if (commit(latest => {
    const { queue, current, shortages } = weeklySplit(latest, localDay());
    const valid = offer.week === queue.week && shortages.some(item =>
      item.group === offer.group && item.slot === offer.slot && item.count === offer.count);
    if (!valid) {
      changed = true;
      return null;
    }
    const additions = { ...queue.additions, [offer.slot]: [...(queue.additions[offer.slot] ?? []), offer.group] };
    return { ...latest, active: keepActivePlan(latest.active, current), weekPlan: { ...queue, additions } };
  })) {
    render();
    toast(GROUP_NAMES.get(offer.group) + ' · добавлено в день ' + offer.slot);
  } else if (changed) {
    render();
    toast('План изменился. Проверьте новое предложение.');
  }
}

function saveRepRange(range) {
  if (!state.active || !Object.hasOwn(REP_RANGES, range)
      || !selectTrainingExercise($('#training-exercise').value)) return;
  const { active } = state;
  const group = trainingGroup(state);
  const slot = exerciseSlot(group, active.draft?.exercises?.[group]);
  commit(latest => latest.active?.id === active.id
    ? { ...latest, repRanges: { ...latest.repRanges, [slot]: range } } : null);
  renderTraining();
}

function saveSet(form) {
  if (!state.active || !selectTrainingExercise($('#training-exercise').value)) return;
  const fields = Object.fromEntries(new FormData(form));
  const weight = numeric(fields.weight);
  const reps = numeric(fields.reps);
  const rir = numeric(fields.rir);
  if (!numberIn(weight, 0, MAX_SET_WEIGHT) || !numberIn(reps, 1, 200, true) || !numberIn(rir, 0, 3, true)
      || !visibleGroups(state.profile).some(([group]) => group === fields.group)) {
    formError(form, 'Проверьте вес (0–1000 кг), повторения (1–200) и запас повторений.');
    return;
  }
  const session = state.active.id;
  const exercise = state.active.draft?.exercises?.[fields.group] ?? GROUP_NAMES.get(fields.group);
  const slot = exerciseSlot(fields.group, exercise);
  const now = Date.now();
  const warmup = form.elements.warmup.checked;
  const row = { ...entry(now), session, group: fields.group, exercise, weight, reps, rir, ...(warmup ? { warmup } : {}) };
  let newRecord = false;
  if (!commit(latest => {
    if (latest.active?.id !== session || !visibleGroups(latest.profile).some(([group]) => group === fields.group)) return null;
    const draft = latest.active.draft;
    newRecord = !warmup && beatsExerciseRecord(latest, row);
    const inputs = { ...draft?.inputs };
    delete inputs[slot];
    const exercises = { ...draft?.exercises };
    if (slot === row.group) delete exercises[row.group];
    else exercises[row.group] = exercise;
    const timerEnd = warmup ? latest.active.timerEnd : now + restSeconds(row.group) * 1000;
    return { ...latest, sets: [...latest.sets, row],
      active: { ...latest.active, timerEnd, draft: { group: row.group, exercises, inputs } } };
  })) return;
  if (newRecord) recordBadgeExercise = slot;
  if (!warmup) pendingBeep = 0;
  highlightedSet = row.id;
  formError(form);
  syncDay();
  renderTraining();
  renderTimer();
  if (newRecord && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    $('#record-badge').animate([{ opacity: .2, transform: 'scale(.94)' }, { opacity: 1, transform: 'scale(1)' }],
      { duration: 230, easing: 'ease-out' });
  }
  toast(newRecord ? personalRecordMessage() : warmup ? 'Разминочный подход записан' : 'Подход записан');
}

function setTimer(seconds) {
  const session = state.active?.id;
  const end = seconds === null ? null : Date.now() + seconds * 1000;
  if (session && commit(latest => latest.active?.id === session
    ? { ...latest, active: { ...latest.active, timerEnd: end } } : null)) {
    pendingBeep = 0;
    renderTimer();
  }
}

function tryBeep() {
  if (pendingBeep && Date.now() > pendingBeep) pendingBeep = 0;
  if (!pendingBeep || !state.settings.sound || audioContext?.state !== 'running' || document.hidden) return;
  pendingBeep = 0;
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

function notificationsAvailable() {
  if (!('Notification' in window) || !('ServiceWorkerRegistration' in window) ||
      typeof ServiceWorkerRegistration.prototype.showNotification !== 'function' ||
      typeof Notification.requestPermission !== 'function' || !('serviceWorker' in navigator)) return false;
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return !ios || navigator.standalone || matchMedia('(display-mode: standalone)').matches;
}

function renderNotificationSetting(message = '') {
  const supported = notificationsAvailable();
  const permission = supported ? Notification.permission : 'unsupported';
  const button = $('[data-action="timer-notifications"]');
  button.disabled = !supported || permission === 'denied' || permission === 'granted';
  const labels = {
    unsupported: 'Доступно после добавления на экран Домой',
    default: 'Разрешите уведомления в этом приложении.',
    denied: 'Уведомления отключены в настройках устройства.',
    granted: 'Уведомления включены.',
  };
  $('#notification-status').textContent = message || labels[permission] || labels.default;
}

async function requestTimerNotifications() {
  if (!notificationsAvailable()) return renderNotificationSetting();
  try {
    await Notification.requestPermission();
    renderNotificationSetting();
  } catch {
    renderNotificationSetting('Разрешение недоступно в текущем режиме.');
  }
}

async function notifyRestFinished(session) {
  if (!notificationsAvailable() || Notification.permission !== 'granted') return;
  try {
    const worker = registration || await navigator.serviceWorker.getRegistration();
    if (state.active?.id !== session) return;
    await worker?.showNotification('Отдых завершён — пора делать подход!', {
      icon: './plus-fit-192.png', tag: 'plus-fit-rest-' + session,
    });
  } catch {}
}

function tick() {
  syncDay();
  const active = state.active;
  const end = active?.timerEnd;
  if (end == null) return;
  const seconds = timeLeft(end);
  renderTimer(seconds);
  if (seconds > 0) return;
  if (commit(latest => latest.active?.id === active.id && latest.active.timerEnd === end
    ? { ...latest, active: { ...latest.active, timerEnd: null } } : null)) {
    renderTimer();
    pendingBeep = state.settings.sound && Date.now() <= end + REST_SOUND_WINDOW ? end + REST_SOUND_WINDOW : 0;
    unlockAudio();
    void notifyRestFinished(active.id);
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
  const backup = new Blob([JSON.stringify(state, (key, value) => key === GEMINI_KEY_STORAGE ? undefined : value, 2)],
    { type: 'application/json' });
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
  const request = ++importRequest;
  if (file.size > MAX_BACKUP_BYTES) {
    toast('Резервная копия больше 5 МБ.');
    return;
  }
  try {
    const content = await file.text();
    if (request !== importRequest) return;
    const candidate = stateWithDefaults(JSON.parse(content));
    const dialog = $('#import-confirm');
    if (typeof dialog.showModal === 'function') {
      importedState = candidate;
      dialog.returnValue = 'cancel';
      if (!dialog.open) dialog.showModal();
    } else if (window.confirm('Заменить текущие данные записями из файла?')) {
      applyImport(candidate);
    }
  } catch {
    if (request === importRequest) toast('Не удалось импортировать. Выберите действительную копию Plus Fit в JSON.');
  }
}

function applyImport(candidate) {
  if (!commit(() => candidate, true)) return;
  drafts = {};
  persistDrafts();
  pendingBeep = 0;
  recordBadgeExercise = null;
  checkInOpen = false;
  calendarOffset = 0;
  for (const form of document.querySelectorAll('main form')) form.reset();
  showWarmUp(false);
  refreshProfileForm();
  setTheme();
  restoreTrainingDraft();
  show(state.active ? 'training' : 'today', true);
  tick();
  updateWakeLock();
  toast('Данные восстановлены');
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
  if (event.key === BAKI_BG_KEY) {
    renderBakiBackground();
    return;
  }
  if (event.key !== STORAGE_KEY && event.key !== null) return;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const latest = raw ? stateWithDefaults(JSON.parse(raw)) : emptyState();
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
    if (tab !== button.dataset.tab) show(button.dataset.tab, event.detail === 0);
    return;
  }
  const { action, value, id: recordId } = button.dataset;
  switch (action) {
    case 'start': startTraining(); break;
    case 'finish': finishTraining(); break;
    case 'cancel-workout': cancelTraining(state.active?.id); break;
    case 'copy-recap': void copyWorkoutRecap(); break;
    case 'go-weigh': openQuickWeigh(); break;
    case 'close-weigh': $('#quick-weigh').close(); break;
    case 'go-food':
    case 'go-steps': {
      const heading = $(action === 'go-food' ? '#nutrition-title' : '#steps-title');
      heading.scrollIntoView({ block: 'center' });
      heading.focus({ preventScroll: true });
      break;
    }
    case 'training-group': selectTrainingGroup(value); break;
    case 'split-day': selectSplitDay(Number(value), button.closest('.split-plan')); break;
    case 'split-transfer': offerSplitTransfer(value); break;
    case 'training-exercise': selectTrainingExercise(value); break;
    case 'new-exercise':
      if (selectTrainingExercise('')) $('#training-exercise').focus();
      break;
    case 'fill-set': fillPreviousSet(Number(value)); break;
    case 'warm-up': showWarmUp($('#warm-up-result').hidden); break;
    case 'pick-baki-background': $('#baki-background-file').click(); break;
    case 'reset-baki-background': resetBakiBackground(); break;
    case 'timer-notifications': void requestTimerNotifications(); break;
    case 'chart-metric':
    case 'chart-period':
      drafts[action === 'chart-metric' ? 'chartMetric' : 'chartPeriod'] = value;
      persistDrafts();
      renderAnalytics();
      break;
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
    case 'delete-cardio':
      if (commit(latest => ({ ...latest, cardio: latest.cardio.filter(row => row.id !== recordId) }))) {
        renderCardio();
        toast('Запись об активности удалена');
      }
      break;
    case 'delete-set':
      if (commit(latest => latest.active ? { ...latest, sets: latest.sets.filter(row =>
        row.id !== recordId || row.session !== latest.active.id) } : null)) {
        recordBadgeExercise = null;
        renderTraining();
        toast('Подход удалён');
      }
      break;
    case 'weight': {
      const field = $('#set-weight');
      const weight = numeric(field.value);
      field.value = Math.max(0, Math.min(MAX_SET_WEIGHT, Math.round(((Number.isFinite(weight) ? weight : 0) + Number(value)) * 100) / 100));
      saveSetDraft(field.form);
      renderWarmUp();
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
    delete drafts.chartExercise;
    persistDrafts();
    renderAnalytics();
  } else if (field.id === 'chart-exercise') {
    drafts.chartExercise = field.value;
    persistDrafts();
    renderAnalytics();
  } else if (field.id === 'history-date') {
    renderHistorySets(visibleSets(state).filter(row => row.day === field.value).sort((a, b) => b.at - a.at));
  } else if (field.id === 'rep-range') {
    saveRepRange(field.value);
  } else if (field.id === 'short-workout') {
    setShortWorkout(field.checked);
  } else if (field.form?.id === 'profile-data' && field.name === 'freq') {
    setTrainingFrequency(Number(field.value));
  } else if (field.form?.id === 'cardio-form' && field.name === 'type') {
    updateCardioEstimate(field.form);
    saveDraft(field.form);
  } else if (field.form?.id === 'set-form') {
    saveSetDraft(field.form);
  } else if (field.form?.id === 'profile-data' && (field.name === 'focus' || field.dataset.priority)) {
    updatePriorityOptions(field.form);
    saveDraft(field.form);
  } else if (field.form?.id === 'profile-data' && (field.name === 'goal' || field.name === 'experience')) {
    updateGoalHint(field.form);
    saveDraft(field.form);
  } else if (field.name === 'theme' || field.id === 'sound') {
    const settings = field.name === 'theme' ? { theme: field.value } : { sound: field.checked };
    if (commit(latest => ({ ...latest, settings: { ...latest.settings, ...settings } }))) {
      setTheme();
      if (!state.settings.sound) pendingBeep = 0;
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
  else if (form.id === 'cardio-form') saveCardio(form);
  else if (form.id === 'step-goal-form') saveStepGoal(form);
  else if (form.id === 'weigh-in-form' || form.id === 'quick-weigh-form') saveWeighIn(form);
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

if (window.top === window.self) {
  bindImagePicker($('#baki-background-file'), saveBakiBackground);
  $('#baki-background-thumbnail').addEventListener('error', ({ target }) => {
    if (target.hasAttribute('src') && !target.naturalWidth) displayBakiBackground('');
  });
  loadState();
  loadDrafts();
  restoreTrainingDraft();
  refreshProfileForm();
  setTheme();
  fillForm($('#nutrition-form'), drafts['nutrition-form'] || {});
  for (const formId of ['preset-form', 'steps-form', 'cardio-form', 'weigh-in-form']) fillForm($('#' + formId), drafts[formId] || {});
  show(state.active ? 'training' : tab);
  tick();
  updateWakeLock();
  registerWorker();

  document.addEventListener('click', onClick);
  document.addEventListener('change', onChange);
  document.addEventListener('submit', onSubmit);
  $('#workout-recap').addEventListener('close', ({ target }) => {
    if (!target.open) workoutRecap = undefined;
  });
  $('#cancel-workout-confirm').addEventListener('close', ({ target }) => {
    if (target.open) return;
    const session = sessionToCancel;
    sessionToCancel = null;
    if (target.returnValue === 'discard') cancelTraining(session, true);
  });
  $('#split-transfer').addEventListener('close', ({ target }) => {
    if (target.open) return;
    const offer = splitTransfer;
    splitTransfer = null;
    if (target.returnValue === 'add' && offer) addSplitTransfer(offer);
  });
  $('#training-exercise').addEventListener('blur', ({ target }) => selectTrainingExercise(target.value));
  $('#training-exercise').addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      event.target.blur();
    }
  });
  document.addEventListener('input', ({ target }) => {
    if (target.form?.hasAttribute('data-food-scan')) return;
    if (target.form?.id === 'profile-data' && target.name === 'freq') return;
    if (target.form?.id === 'cardio-form' && target.name === 'minutes') updateCardioEstimate(target.form);
    if (target.form?.id === 'set-form') {
      saveSetDraft(target.form);
      if (target.name === 'weight') renderWarmUp();
    } else if (target.form?.id && target.form.id !== 'quick-weigh-form') saveDraft(target.form);
    if (target.id === 'group-note' && state.active) {
      const group = $('#set-form').elements.group.value;
      const slot = exerciseSlot(group, state.active.draft?.exercises?.[group]);
      const note = target.value.slice(0, MAX_NOTE_LENGTH);
      if (GROUP_NAMES.has(group)) commit(latest => ({ ...latest, notes: { ...latest.notes, [slot]: note } }));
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
} else {
  $('#embedded-notice').hidden = false;
}
