// 记忆系统四层存储（全部 localStorage，Demo 不做账号与跨设备）：
// 1) 会话内槽位/追问状态  2) 餐次记录  3) 长期偏好  4) 当日负反馈/排除集

// v5：清空旧版 v2/v3/v4 的预置/测试数据，保证首次打开没有预制偏好与历史会话
const PROFILE_KEY = 'lunch_profile_v5';
const HISTORY_KEY = 'lunch_history_v5';
const DAILY_KEY = 'lunch_daily_v5';
const CONV_KEY = 'lunch_conversations_v5';
const OLD_KEY = 'lunch_demo_v1';
const LEGACY_KEYS = [
  'lunch_profile_v4',
  'lunch_history_v4',
  'lunch_daily_v4',
  'lunch_conversations_v4',
  'lunch_profile_v3',
  'lunch_history_v3',
  'lunch_daily_v3',
  'lunch_conversations_v3',
  'lunch_profile_v2',
  'lunch_history_v2',
  'lunch_daily_v2',
  'lunch_conversations_v2',
  OLD_KEY,
];

let legacyCleaned = false;
function cleanLegacyOnce() {
  if (legacyCleaned) return;
  legacyCleaned = true;
  const s = store();
  if (!s) return;
  try {
    if (!s.getItem(PROFILE_KEY)) {
      LEGACY_KEYS.forEach((k) => s.removeItem(k));
    }
  } catch {
    // ignore
  }
}

const DEFAULT_PROFILE = {
  avoid: [],
  avoidDeclared: false,
  budget: null,
  lightOil: false,
  needStaple: false,
  cuisines: {},
  favorites: [],
};

function store() {
  return typeof localStorage !== 'undefined' ? localStorage : null;
}

function read(key, fallback) {
  const s = store();
  if (!s) return fallback;
  try {
    const raw = s.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  const s = store();
  if (!s) return;
  try {
    s.setItem(key, JSON.stringify(value));
  } catch {
    // 忽略配额/隐私模式错误
  }
}

export function pad2(n) {
  return String(n).padStart(2, '0');
}

export function dateStr(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function todayStr() {
  return dateStr(new Date());
}

export function addDays(dateString, delta) {
  const [y, m, d] = dateString.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + delta);
  return dateStr(dt);
}

export function yesterdayStr(date = todayStr()) {
  return addDays(date, -1);
}

export function isRestDay(date = todayStr()) {
  const [y, m, d] = date.split('-').map(Number);
  const w = new Date(y, m - 1, d).getDay();
  return w === 0 || w === 6;
}

export function weekdayLabel(date = todayStr()) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' });
}

export function loadProfile() {
  cleanLegacyOnce();
  const p = read(PROFILE_KEY, null);
  const merged = { ...DEFAULT_PROFILE, ...(p || {}) };
  merged.avoid = Array.isArray(merged.avoid) ? merged.avoid : [];
  merged.favorites = Array.isArray(merged.favorites) ? merged.favorites : [];
  merged.cuisines = merged.cuisines && typeof merged.cuisines === 'object' ? merged.cuisines : {};
  return merged;
}

export function saveProfile(profile) {
  write(PROFILE_KEY, profile);
}

export function loadHistory() {
  const h = read(HISTORY_KEY, []);
  return Array.isArray(h) ? h : [];
}

export function saveHistory(history) {
  write(HISTORY_KEY, history);
}

export function loadDaily(date = todayStr()) {
  const d = read(DAILY_KEY, null);
  if (d && d.date === date) return d;
  return null;
}

export function saveDaily(daily) {
  write(DAILY_KEY, daily);
}

export function clearDaily() {
  const s = store();
  if (s) s.removeItem(DAILY_KEY);
}

// 按日期保存对话快照，供顶部日期切换查看历史会话
export function loadConversations() {
  const all = read(CONV_KEY, {});
  return all && typeof all === 'object' ? all : {};
}

export function loadConversation(date) {
  const all = loadConversations();
  return all[date] || null;
}

export function saveConversation(date, snapshot) {
  if (!date) return;
  const all = loadConversations();
  all[date] = {
    state: snapshot.state,
    messages: Array.isArray(snapshot.messages) ? snapshot.messages.slice(-60) : [],
    updatedAt: Date.now(),
  };
  const dates = Object.keys(all).sort().slice(-7);
  const trimmed = {};
  dates.forEach((d) => {
    trimmed[d] = all[d];
  });
  write(CONV_KEY, trimmed);
}

export function listConversationDates() {
  return Object.keys(loadConversations()).sort().reverse();
}

export function clearProfile() {
  const s = store();
  if (s) s.removeItem(PROFILE_KEY);
}

export function clearHistory() {
  const s = store();
  if (s) s.removeItem(HISTORY_KEY);
}

export function clearAllMemory() {
  const s = store();
  if (!s) return;
  s.removeItem(PROFILE_KEY);
  s.removeItem(HISTORY_KEY);
  s.removeItem(DAILY_KEY);
  s.removeItem(CONV_KEY);
  LEGACY_KEYS.forEach((k) => s.removeItem(k));
}

export function readOldProfile() {
  return read(OLD_KEY, null);
}

// 调试工具包：列出本应用在 localStorage 中的缓存项与体积
export function listAppCache() {
  const s = store();
  if (!s) return [];
  const keys = [];
  try {
    for (let i = 0; i < s.length; i += 1) {
      const k = s.key(i);
      if (k && (k.startsWith('lunch_') || LEGACY_KEYS.includes(k))) keys.push(k);
    }
  } catch {
    return [];
  }
  return keys
    .map((key) => {
      const value = s.getItem(key) || '';
      return { key, bytes: value.length };
    })
    .sort((a, b) => b.bytes - a.bytes);
}

// 调试工具包：清空本应用的全部缓存（当前版本 + 历史遗留 + 旧 demo 数据 + sessionStorage）
export function clearAllAppCache() {
  const s = store();
  if (s) {
    try {
      const keys = [];
      for (let i = 0; i < s.length; i += 1) {
        const k = s.key(i);
        if (k && (k.startsWith('lunch_') || LEGACY_KEYS.includes(k))) keys.push(k);
      }
      keys.forEach((k) => s.removeItem(k));
      LEGACY_KEYS.forEach((k) => s.removeItem(k));
    } catch {
      // ignore
    }
  }
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.clear();
  } catch {
    // ignore
  }
}
