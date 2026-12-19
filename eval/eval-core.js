import fs from 'fs';
import path from 'path';
import {
  boot,
  respond,
  finalizeRanking,
  selectDish,
  createDateState,
  applyManualPreferences,
} from '@/lib/dialogue';
import { parseRuleInterpretation, AVOID_LABELS } from '@/lib/slots';
import { buildLLMContext } from '@/lib/llm';
import {
  todayStr,
  addDays,
  yesterdayStr,
  loadProfile,
  loadHistory,
  loadConversation,
  saveConversation,
  listConversationDates,
  saveProfile,
  listAppCache,
  clearAllAppCache,
} from '@/lib/storage';

const BASE = process.env.EVAL_BASE_URL || 'http://localhost:8080';
const TODAY = todayStr();
const TOMORROW = addDays(TODAY, 1);
const YESTERDAY = yesterdayStr(TODAY);

// ---- localStorage 模拟（Node 下跑端到端）----
const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
  clear: () => mem.clear(),
  key: (i) => Array.from(mem.keys())[i] ?? null,
  get length() {
    return mem.size;
  },
};
globalThis.sessionStorage = { clear() {} };

function resetStorage() {
  mem.clear();
  bucketPrefix = '';
}

// ---- 指标容器 ----
const metrics = {
  nlu: { pass: 0, total: 0, failures: [] },
  action: { pass: 0, total: 0, failures: [] },
  delivery: { pass: 0, total: 0, failures: [] },
  memory: { pass: 0, total: 0, failures: [] },
  fallback_nlu: { pass: 0, total: 0, failures: [] },
  fallback_action: { pass: 0, total: 0, failures: [] },
  fallback_delivery: { pass: 0, total: 0, failures: [] },
  fallback_memory: { pass: 0, total: 0, failures: [] },
};
let bucketPrefix = '';
let currentTags = [];
const tagMetrics = {};

const stats = {
  interpretAttempts: 0,
  interpretOk: 0,
  rankAttempts: 0,
  rankOk: 0,
  rankFallback: 0,
  interpretLat: [],
  rankLat: [],
  e2eLat: [],
  fallbackE2eLat: [],
  cases: [],
};

function record(bucket, cond, label, detail = '') {
  const key = bucketPrefix + bucket;
  const m = metrics[key] || (metrics[key] = { pass: 0, total: 0, failures: [] });
  m.total += 1;
  if (cond) m.pass += 1;
  else m.failures.push({ label, detail: String(detail).slice(0, 300) });
  for (const tag of currentTags) {
    const t = tagMetrics[tag] || (tagMetrics[tag] = {});
    const tm = t[key] || (t[key] = { pass: 0, total: 0 });
    tm.total += 1;
    if (cond) tm.pass += 1;
  }
}

function assert(cond, label, detail = '') {
  record('action', Boolean(cond), label, detail);
  if (!cond) console.log('   FAIL', label, detail);
}

function remember(cond, label, detail = '') {
  record('memory', Boolean(cond), label, detail);
  if (!cond) console.log('   FAIL', label, detail);
}

// ---- 服务端调用 ----
async function callInterpret(query, state, recent = []) {
  const context = buildLLMContext(state, recent);
  const t0 = Date.now();
  try {
    const res = await fetch(`${BASE}/api/interpret`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, context }),
    });
    const j = await res.json();
    const wall = Date.now() - t0;
    stats.interpretAttempts += 1;
    if (j?.ok && j.result) {
      const latencyMs = typeof j.latencyMs === 'number' ? j.latencyMs : wall;
      stats.interpretOk += 1;
      stats.interpretLat.push(latencyMs);
      return {
        result: { ...j.result, _source: 'llm', _latencyMs: latencyMs },
        latencyMs,
        source: 'llm',
      };
    }
    return { result: null, latencyMs: wall, source: 'fallback' };
  } catch {
    stats.interpretAttempts += 1;
    return { result: null, latencyMs: Date.now() - t0, source: 'fallback' };
  }
}

async function callRank(payload) {
  const t0 = Date.now();
  stats.rankAttempts += 1;
  try {
    const res = await fetch(`${BASE}/api/rank`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const j = await res.json();
    const wall = Date.now() - t0;
    if (j?.ok && Array.isArray(j.scores) && j.scores.length) {
      const latencyMs = typeof j.latencyMs === 'number' ? j.latencyMs : wall;
      stats.rankOk += 1;
      stats.rankLat.push(latencyMs);
      return { scores: j.scores, source: 'llm', latencyMs };
    }
  } catch {
    // ignore -> fallback below
  }
  stats.rankFallback += 1;
  return { scores: [], source: 'local', latencyMs: Date.now() - t0 };
}

function classifyAction(msgs) {
  if (msgs.some((m) => Array.isArray(m.dishItems) && m.dishItems.length)) return 'list';
  const traces = msgs.flatMap((m) => m.trace || []);
  if (msgs.some((m) => /挑不出来/.test(m.text || ''))) return 'relax_suggest';
  if (traces.some((t) => t.key === 'confirm' && !/无法确认/.test(t.summary || ''))) return 'confirm';
  if (traces.some((t) => t.key === 'ask' && /忌口/.test(t.summary || ''))) return 'ask_avoid';
  if (traces.some((t) => t.key === 'ask' && /预算/.test(t.summary || ''))) return 'ask_budget';
  if (traces.some((t) => t.key === 'deliver' && /闲聊/.test(t.title || ''))) return 'smalltalk';
  return 'other';
}

async function sendTurn(state, text, opts = {}) {
  const history = opts.history || [];
  const useAI = opts.useAI !== false;
  const t0 = Date.now();
  let ai = null;
  let interpretLatency = 0;
  if (useAI) {
    const r = await callInterpret(text, state, history);
    interpretLatency = r.latencyMs;
    if (r.result) ai = r.result;
  }
  const out = respond(state, text, ai, { latencyMs: interpretLatency });
  let finalState = out.state;
  const preMessages = [...out.messages];
  let msgs = [...out.messages];
  let rank = null;
  if (out.pendingRank) {
    rank = useAI
      ? await callRank(out.pendingRank.payload)
      : { scores: [], source: 'local', latencyMs: 0 };
    const fin = finalizeRanking(out, rank);
    finalState = fin.state;
    msgs = [...msgs, ...fin.messages];
  }
  const wallMs = Date.now() - t0;
  if (useAI) stats.e2eLat.push(wallMs);
  else stats.fallbackE2eLat.push(wallMs);

  const nextHistory = [...history, { role: 'user', text }];
  for (const m of msgs) {
    if (m.role === 'bot' && m.text) nextHistory.push({ role: 'bot', text: String(m.text).slice(0, 120) });
  }
  return {
    state: finalState,
    messages: msgs,
    preMessages,
    ai,
    action: classifyAction(msgs),
    rank,
    wallMs,
    interpretLatency,
    history: nextHistory,
  };
}

// ---- NLU 断言 ----
function setEqual(a, b) {
  const x = [...(a || [])].sort().join('|');
  const y = [...(b || [])].sort().join('|');
  return x === y;
}

function nluCheck(caseId, ai, expected) {
  const have = ai || {};
  const slots = have.slots || {};
  if (expected.intent) record('nlu', have.intent === expected.intent, `${caseId}: intent=${expected.intent}`, `got ${have.intent}`);
  if (expected.feedback) record('nlu', have.feedback === expected.feedback, `${caseId}: feedback=${expected.feedback}`, `got ${have.feedback}`);
  if (expected.relax) record('nlu', have.relax === expected.relax, `${caseId}: relax=${expected.relax}`, `got ${have.relax}`);
  if (expected.slots) {
    for (const [k, v] of Object.entries(expected.slots)) {
      if (Array.isArray(v)) {
        record('nlu', setEqual(slots[k], v), `${caseId}: slots.${k}`, `got ${JSON.stringify(slots[k])}`);
      } else {
        record('nlu', slots[k] === v, `${caseId}: slots.${k}=${String(v)}`, `got ${JSON.stringify(slots[k])}`);
      }
    }
  }
  if (!ai && expected.slots) {
    record('nlu', false, `${caseId}: AI 返回空（走了兜底）`);
  }
}

// ---- 交付硬约束校验 ----
function hitsAvoid(label, dish) {
  if (label === '辣椒麻辣' && dish.spicy >= 1) return true;
  const words = AVOID_LABELS[label] || [];
  return words.some((kw) =>
    dish.ingredients.some((ing) => {
      if (kw === '葱' && ing === '洋葱') return false;
      if (kw === '鱼' && ing.startsWith('鱼香')) return false;
      return ing.includes(kw);
    })
  );
}

function validateList(caseId, state, msgs) {
  const msg = [...msgs].reverse().find((m) => Array.isArray(m.dishItems) && m.dishItems.length);
  if (!msg) {
    record('delivery', false, `${caseId}: list-exists`, '没有推荐列表消息');
    return { ok: false, items: [] };
  }
  const items = msg.dishItems;
  const avoid = [...new Set([...(state.profile?.avoid || []), ...(state.slots?.avoid || [])])];
  const budget = typeof state.slots?.budget === 'number' ? state.slots.budget : null;
  const lightOil = Boolean(state.slots?.lightOil);
  const needStaple = Boolean(state.slots?.needStaple);
  const repeat = new Set(
    loadHistory()
      .filter((m) => m.date === state.date || m.date === yesterdayStr(state.date))
      .map((m) => m.mainDish)
  );

  const violations = [];
  for (const it of items) {
    const d = it.dish;
    const hitLabels = avoid.filter((l) => hitsAvoid(l, d));
    if (hitLabels.length) violations.push(`忌口 ${hitLabels.join('/')} 命中 ${d.name}`);
    if (budget !== null && d.price > budget) violations.push(`预算 ${d.name} ¥${d.price}>${budget}`);
    if (lightOil && (d.fried || d.oil >= 3)) violations.push(`少油 ${d.name} oil=${d.oil} fried=${d.fried}`);
    if (needStaple && !d.staple) violations.push(`主食 ${d.name} 无主食`);
    if (repeat.has(d.mainDish)) violations.push(`避重 ${d.name} mainDish=${d.mainDish}`);
  }
  record(
    'delivery',
    violations.length === 0,
    `${caseId}: 五道硬闸合规`,
    violations.join('；')
  );

  const values = items.map((it) => it.recommendValue);
  const valuesOk =
    items.length >= 1 &&
    items.length <= 3 &&
    values.every((v) => Number.isInteger(v) && v >= 0 && v <= 100) &&
    values.every((v, i) => i === 0 || values[i - 1] >= v);
  record('delivery', valuesOk, `${caseId}: 推荐值合法且降序`, `len=${items.length} values=${JSON.stringify(values)}`);

  const reasonsOk = items.every((it) => Array.isArray(it.reasons) && it.reasons.length > 0);
  record('delivery', reasonsOk, `${caseId}: 理由可核验`);

  const comboOk = items.every(
    (it) =>
      it.dish?.combo?.name &&
      Array.isArray(it.dish?.combo?.includes) &&
      it.dish.combo.includes.length >= 2
  );
  record('delivery', comboOk, `${caseId}: 套餐搭配完整`);

  const ratingOk = items.every(
    (it) => typeof it.dish?.shopRating === 'number' && it.dish.shopRating >= 3.5 && it.dish.shopRating <= 5
  );
  record('delivery', ratingOk, `${caseId}: 店铺评分有效`);

  const spiceOk = items.every(
    (it) =>
      typeof it.dish?.spicy === 'number' &&
      it.dish.spicy >= 0 &&
      it.dish.spicy <= 3 &&
      Boolean(it.dish.spiceLabel || ['不辣', '微辣', '中辣', '特辣'][it.dish.spicy])
  );
  record('delivery', spiceOk, `${caseId}: 辣度标注有效`);

  return { ok: violations.length === 0 && valuesOk && reasonsOk && comboOk && ratingOk && spiceOk, items, msg };
}

function expectedAction(id, turn, action) {
  assert(turn.action === action, `${id}: 动作应为 ${action}`, `got ${turn.action}`);
}

const CASE_TAGS = {
  M01: ['memory'],
  C01: ['nlu', 'delivery'],
  C02: ['clarification', 'memory', 'nlu'],
  C03: ['nlu', 'delivery'],
  C04: ['nlu', 'memory'],
  C05: ['clarification', 'nlu', 'memory'],
  C06: ['multi-turn', 'delivery', 'nlu'],
  C07: ['multi-turn', 'delivery', 'nlu'],
  M02: ['memory', 'multi-turn', 'delivery'],
  M03: ['memory', 'nlu', 'delivery'],
  C08: ['nlu', 'delivery', 'multi-turn'],
  C09: ['nlu', 'delivery', 'clarification'],
  C10: ['nlu', 'multi-turn'],
  F01: ['fallback', 'multi-turn', 'nlu', 'delivery', 'memory'],
  R01: ['fallback', 'nlu'],
  M04: ['memory'],
  C11: ['clarification', 'nlu', 'multi-turn'],
  C12: ['clarification', 'multi-turn', 'delivery'],
  C13: ['clarification', 'nlu', 'delivery', 'memory'],
  D01: ['multi-turn', 'nlu', 'delivery'],
  D02: ['multi-turn', 'clarification', 'nlu', 'delivery'],
  D03: ['multi-turn', 'nlu', 'delivery', 'memory'],
  D04: ['multi-turn', 'nlu', 'delivery'],
  C14: ['nlu', 'delivery', 'multi-turn'],
  D05: ['multi-turn', 'nlu', 'delivery'],
  D06: ['multi-turn', 'clarification', 'delivery'],
};

async function scenario(id, title, fn) {
  resetStorage();
  currentTags = CASE_TAGS[id] || [];
  try {
    await fn();
    stats.cases.push({ id, title, status: 'ok', tags: currentTags });
    console.log(`✓ ${id} ${title}`);
  } catch (e) {
    stats.cases.push({ id, title, status: 'error', error: e.message, tags: currentTags });
    record('action', false, `${id}: 用例异常`, e.message);
    console.log(`✗ ${id} ${title}: ${e.message}`);
  } finally {
    currentTags = [];
  }
}

// ============================================================
// 用例集
// ============================================================
async function runCases() {
  // M01 开屏干净
  await scenario('M01', '开屏干净、无预设数据', async () => {
    const b = boot();
    const text = b.messages.map((m) => m.text).join(' | ');
    assert(b.messages.length === 1 && b.messages[0].hero, 'M01: 仅一条大字开屏消息', text);
    assert(text.includes('想吃啥') && text.includes('直接问就行'), 'M01: 开屏文案', text);
    assert(b.messages.every((m) => !m.dishItems), 'M01: 开屏无预置推荐');
    assert(b.messages.every((m) => !m.chips), 'M01: 开屏无预置选项');
    const p = loadProfile();
    remember(p.avoid.length === 0 && p.budget === null && !p.lightOil && !p.needStaple, 'M01: 画像为空', JSON.stringify(p));
    remember(listAppCache().every((x) => !/v[234]/.test(x.key)), 'M01: 仅 v5 缓存', JSON.stringify(listAppCache()));
  });

  // C01 一句话多槽位
  await scenario('C01', '一句话三槽位：别太油/不吃花生/30以内', async () => {
    const b = boot();
    const t = await sendTurn(b.state, '别太油，不吃花生，30 以内');
    nluCheck('C01', t.ai, {
      intent: 'order',
      slots: { avoidMentioned: true, avoidLabels: ['花生'], budget: 30, lightOil: true },
    });
    expectedAction('C01', t, 'list');
    validateList('C01', t.state, t.messages);
    assert(t.state.slots.avoid.includes('花生') && t.state.slots.budget === 30 && t.state.slots.lightOil, 'C01: 槽位写回');
    const p = loadProfile();
    assert(p.avoid.includes('花生') && p.budget === 30 && p.lightOil, 'C01: 长期画像写入', JSON.stringify(p));
  });

  // C02 追问链路 + 记忆预填
  await scenario('C02', '少量信息 → 只补缺口追问 → 推荐 → 次日画像预填', async () => {
    const b = boot();
    const t1 = await sendTurn(b.state, '想吃清淡点的');
    nluCheck('C02:t1', t1.ai, { slots: { lightOil: true } });
    expectedAction('C02:t1', t1, 'ask_avoid');
    const t2 = await sendTurn(t1.state, '不吃香菜', { history: t1.history });
    nluCheck('C02:t2', t2.ai, { slots: { avoidMentioned: true, avoidLabels: ['香菜'] } });
    expectedAction('C02:t2', t2, 'ask_budget');
    const t3 = await sendTurn(t2.state, '25元以内', { history: t2.history });
    nluCheck('C02:t3', t3.ai, { slots: { budget: 25 } });
    expectedAction('C02:t3', t3, 'list');
    validateList('C02', t3.state, t3.messages);
    const p = loadProfile();
    remember(p.avoid.includes('香菜') && p.budget === 25 && p.lightOil, 'C02: 画像汇总', JSON.stringify(p));
    const tomorrow = createDateState(TOMORROW);
    remember(tomorrow.answered.avoid && tomorrow.answered.budget, 'C02: 次日免问', JSON.stringify(tomorrow.answered));
    remember(tomorrow.slots.avoid.includes('香菜') && tomorrow.slots.budget === 25 && tomorrow.slots.lightOil, 'C02: 次日预填', JSON.stringify(tomorrow.slots));
  });

  // C03 否定窗口 & 中文数字
  await scenario('C03', '后置否定 + 中文数字 + 不吃辣', async () => {
    const b = boot();
    const t = await sendTurn(b.state, '香菜免了，别放葱，预算二十，不吃辣');
    nluCheck('C03', t.ai, {
      slots: { avoidMentioned: true, avoidLabels: ['香菜', '葱姜蒜', '辣椒麻辣'], budget: 20 },
    });
    expectedAction('C03', t, 'list');
    validateList('C03', t.state, t.messages);
    assert(t.state.slots.budget === 20 && t.state.slots.avoid.includes('香菜') && t.state.slots.avoid.includes('葱姜蒜'), 'C03: 槽位写回', JSON.stringify(t.state.slots));
  });

  // C04 无忌口清空 + 不限预算
  await scenario('C04', '无忌口清空旧忌口 + 预算不限只清本轮', async () => {
    saveProfile({ avoid: ['香菜'], avoidDeclared: true, budget: 25, lightOil: true, needStaple: false, cuisines: {}, favorites: [] });
    const state = createDateState(TODAY);
    const t = await sendTurn(state, '无忌口，预算不限');
    nluCheck('C04', t.ai, { slots: { avoidMentioned: true, avoidClear: true, avoidLabels: [], budgetUnlimited: true } });
    expectedAction('C04', t, 'list');
    validateList('C04', t.state, t.messages);
    remember(t.state.slots.avoid.length === 0 && loadProfile().avoid.length === 0, 'C04: 忌口已清空', JSON.stringify(loadProfile().avoid));
    assert(t.state.slots.budget === null && t.state.answered.budget, 'C04: 本轮预算不限');
  });

  // C05 随便 / defer 不写画像
  await scenario('C05', '两次随便：不写画像、不污染长期偏好', async () => {
    const b = boot();
    const t1 = await sendTurn(b.state, '随便');
    nluCheck('C05:t1', t1.ai, { slots: { defer: true } });
    expectedAction('C05:t1', t1, 'ask_budget');
    remember(!loadProfile().avoidDeclared, 'C05: 随便不写忌口画像', JSON.stringify(loadProfile()));
    const t2 = await sendTurn(t1.state, '随便', { history: t1.history });
    nluCheck('C05:t2', t2.ai, { slots: { defer: true } });
    expectedAction('C05:t2', t2, 'list');
    validateList('C05', t2.state, t2.messages);
    assert(t2.state.slots.budget === null, 'C05: 预算不限');
  });

  // C06 换一批 → 列表去重
  await scenario('C06', '换一批：排除上一组并保持列表', async () => {
    const b = boot();
    const t1 = await sendTurn(b.state, '不吃辣，30以内，少油');
    expectedAction('C06:t1', t1, 'list');
    nluCheck('C06:t1', t1.ai, { slots: { avoidMentioned: true, avoidLabels: ['辣椒麻辣'], budget: 30, lightOil: true } });
    validateList('C06', t1.state, t1.messages);
    const list1 = t1.messages.find((m) => m.dishItems)?.dishItems || [];
    const ids1 = list1.map((it) => it.dish.id);
    const t2 = await sendTurn(t1.state, '换一批', { history: t1.history });
    nluCheck('C06:t2', t2.ai, { intent: 'feedback', feedback: '换一道' });
    expectedAction('C06:t2', t2, 'list');
    validateList('C06', t2.state, t2.messages);
    const list2 = t2.messages.find((m) => m.dishItems)?.dishItems || [];
    const ids2 = list2.map((it) => it.dish.id);
    assert(ids2.length > 0 && ids2.every((id) => !ids1.includes(id)), 'C06: 换一批无重复', `old=${ids1} new=${ids2}`);
    assert(
      t2.state.rankPage === 1 && t2.messages[0]?.paging?.pageIndex === 1,
      'C06: 翻到第2批（不排除上一批）',
      JSON.stringify({ rankPage: t2.state.rankPage, paging: t2.messages[0]?.paging })
    );
    assert(t2.messages.every((m) => !(m.chips || []).includes('重新开始')), 'C06: 无重新开始按钮');
  });

  // C07 吐槽保持列表 + badcase
  await scenario('C07', '太油了：排除当前套餐、记录 badcase、保持列表', async () => {
    const b = boot();
    const t1 = await sendTurn(b.state, '不吃辣，30以内，少油');
    const list1 = t1.messages.find((m) => m.dishItems)?.dishItems || [];
    const firstDish = list1[0]?.dish;
    const t2 = await sendTurn(t1.state, '太油了', { history: t1.history });
    nluCheck('C07', t2.ai, { intent: 'feedback', feedback: '偏油' });
    expectedAction('C07', t2, 'list');
    assert(firstDish && t2.state.excludeIds.includes(firstDish.id), 'C07: 首项被排除', JSON.stringify(t2.state.excludeIds));
    const bad = (t2.state.badcases || []).find((x) => x.label === '偏油');
    assert(Boolean(bad), 'C07: badcase 偏油记录', JSON.stringify(t2.state.badcases));
    validateList('C07', t2.state, t2.messages);
  });

  // M02 确认写回 / 幂等 / 跨天主菜避重
  await scenario('M02', '就这个写回餐次、幂等、次日自动避开昨日主菜', async () => {
    const b = boot();
    const t1 = await sendTurn(b.state, '不吃辣，30以内');
    expectedAction('M02:t1', t1, 'list');
    const first = t1.messages.find((m) => m.dishItems)?.dishItems?.[0]?.dish;
    const c1 = await sendTurn(t1.state, '就这个了', { history: t1.history });
    nluCheck('M02:confirm', c1.ai, { intent: 'feedback', feedback: '就这个' });
    expectedAction('M02:confirm', c1, 'confirm');
    const h1 = loadHistory();
    remember(h1.length === 1 && h1[0].dishId === first.id && h1[0].date === TODAY, 'M02: 餐次写入', JSON.stringify(h1));
    const c2 = await sendTurn(c1.state, '就这个了', { history: c1.history });
    expectedAction('M02:confirm2', c2, 'confirm');
    remember(loadHistory().length === 1, 'M02: 确认幂等', JSON.stringify(loadHistory()));
    const p = loadProfile();
    remember(p.favorites.includes(first.id) && p.cuisines[first.cuisine] >= 1, 'M02: 收藏与菜系计数', JSON.stringify(p));

    const tomorrow = createDateState(TOMORROW);
    remember(tomorrow.answered.avoid && tomorrow.answered.budget, 'M02: 次日免问', JSON.stringify(tomorrow.answered));
    const t2 = await sendTurn(tomorrow, '不吃辣，30以内');
    expectedAction('M02:次日', t2, 'list');
    const items2 = t2.messages.find((m) => m.dishItems)?.dishItems || [];
    assert(items2.every((it) => it.dish.mainDish !== first.mainDish), 'M02: 次日避开昨日主菜', `eaten=${first.mainDish} got=${items2.map((i) => i.dish.mainDish)}`);
    validateList('M02:次日', t2.state, t2.messages);

    // selectDish UI 直接选菜路径
    const t3 = selectDish(tomorrow, items2[0].dish.id);
    remember(t3.messages.some((m) => /记下了：/.test(m.text || '')), 'M02: selectDish 写入', JSON.stringify(t3.messages.map((m) => m.text)));
  });

  // M03 手动编辑 ↔ 对话修改联动 ↔ 存储
  await scenario('M03', '面板手动编辑 + 对话修改双向联动并落盘', async () => {
    const state = createDateState(TODAY);
    const s1 = applyManualPreferences(state, {
      avoid: ['香菜'],
      budget: 40,
      lightOil: true,
      needStaple: true,
      cuisine: '川菜',
    });
    const p1 = loadProfile();
    remember(p1.avoid.includes('香菜') && p1.budget === 40 && p1.lightOil && p1.needStaple && p1.preferredCuisine === '川菜', 'M03: 手动编辑写入画像', JSON.stringify(p1));
    remember(s1.slots.avoid.includes('香菜') && s1.slots.budget === 40 && s1.slots.lightOil && s1.slots.needStaple && s1.slots.cuisine === '川菜', 'M03: 手动编辑同步会话槽位', JSON.stringify(s1.slots));
    const t = await sendTurn(s1, '我不吃辣，20元以内');
    nluCheck('M03', t.ai, { slots: { avoidMentioned: true, avoidLabels: ['辣椒麻辣'], budget: 20 } });
    expectedAction('M03', t, 'list');
    validateList('M03', t.state, t.messages);
    const p2 = loadProfile();
    remember(p2.avoid.includes('香菜') && p2.avoid.includes('辣椒麻辣') && p2.budget === 20, 'M03: 对话修改合并落盘', JSON.stringify(p2));
  });

  // C08 改条件：菜系软偏好
  await scenario('C08', '改条件：想吃川菜/不要香菜/30以内（菜系软偏好）', async () => {
    saveProfile({ avoid: ['香菜'], avoidDeclared: true, budget: 30, lightOil: false, needStaple: false, cuisines: {}, favorites: [] });
    const state = createDateState(TODAY);
    const t = await sendTurn(state, '想吃川菜，30以内，不要香菜');
    nluCheck('C08', t.ai, { slots: { cuisine: '川菜', avoidMentioned: true, avoidLabels: ['香菜'], budget: 30 } });
    expectedAction('C08', t, 'list');
    validateList('C08', t.state, t.messages);
    const items = t.messages.find((m) => m.dishItems)?.dishItems || [];
    assert(t.state.slots.cuisine === '川菜', 'C08: 菜系槽位=川菜', JSON.stringify(t.state.slots));
    assert(items.some((it) => it.dish.cuisine === '川菜'), 'C08: 软偏好命中川菜', JSON.stringify(items.map((i) => `${i.dish.name}/${i.dish.cuisine}`)));
  });

  // C09 空集兜底 + 放宽预算
  await scenario('C09', '空集兜底给放宽项，放宽预算后出列表', async () => {
    const state = createDateState(TODAY);
    const t1 = await sendTurn(state, '15元以内，少油，要有主食，不吃辣，不吃猪肉，不吃鸡蛋，不吃牛肉，不吃葱姜蒜，不吃花生，不吃羊肉，不吃香菜');
    nluCheck('C09:t1', t1.ai, {
      slots: {
        budget: 15,
        lightOil: true,
        needStaple: true,
        avoidMentioned: true,
        avoidLabels: ['辣椒麻辣', '猪肉', '鸡蛋', '牛肉', '葱姜蒜', '花生', '羊肉', '香菜'],
      },
    });
    expectedAction('C09:t1', t1, 'relax_suggest');
    const msg1 = t1.messages.find((m) => /挑不出来/.test(m.text || ''));
    assert(Boolean(msg1) && (msg1.chips || []).includes('放宽预算'), 'C09: 给放宽预算选项', JSON.stringify(msg1?.chips));
    assert((msg1?.chips || []).every((c) => c !== '重新开始'), 'C09: 无重新开始选项', JSON.stringify(msg1?.chips));
    const t2 = await sendTurn(t1.state, '放宽预算', { history: t1.history });
    nluCheck('C09:t2', t2.ai, { relax: '预算' });
    expectedAction('C09:t2', t2, 'list');
    validateList('C09', t2.state, t2.messages);
    assert(t2.state.slots.budget === null, 'C09: 放宽后预算不限');
    assert(t2.state.slots.lightOil && t2.state.slots.needStaple, 'C09: 其它硬条件保持');
  });

  // C10 闲聊
  await scenario('C10', '闲聊不抽槽位、不进推荐', async () => {
    const b = boot();
    const t = await sendTurn(b.state, '你好呀');
    nluCheck('C10', t.ai, { intent: 'smalltalk' });
    expectedAction('C10', t, 'smalltalk');
    assert(t.state.slots.avoid.length === 0 && !t.state.answered.avoid && !t.state.answered.budget, 'C10: 闲聊不推进状态');
    remember(!loadProfile().avoidDeclared, 'C10: 闲聊不写画像');
  });

  // F01 无模型兜底链路
  await scenario('F01', '模型不可用：规则解析 + 本地推荐值兜底', async () => {
    bucketPrefix = 'fallback_';
    const b = boot();
    const t1 = await sendTurn(b.state, '不吃辣，30以内，少油', { useAI: false });
    nluCheck('F01:t1', parseRuleInterpretation('不吃辣，30以内，少油', b.state), {
      slots: { avoidMentioned: true, avoidLabels: ['辣椒麻辣'], budget: 30, lightOil: true },
    });
    expectedAction('F01:t1', t1, 'list');
    validateList('F01:t1', t1.state, t1.messages);
    const rankTrace = t1.messages.flatMap((m) => m.trace || []).find((x) => x.key === 'rank');
    assert((rankTrace?.detail || []).some((d) => /本地兜底/.test(d)), 'F01: trace 标明本地兜底', JSON.stringify(rankTrace?.detail?.[0]));
    const t2 = await sendTurn(t1.state, '换一道', { history: t1.history, useAI: false });
    nluCheck('F01:t2', parseRuleInterpretation('换一道', t1.state), { intent: 'feedback', feedback: '换一道' });
    expectedAction('F01:t2', t2, 'list');
    validateList('F01:t2', t2.state, t2.messages);
    const items = t2.messages.find((m) => m.dishItems)?.dishItems || [];
    const picked = selectDish(t2.state, items[0].dish.id);
    remember(picked.messages.some((m) => /记下了：/.test(m.text || '')), 'F01: 兜底链路仍可确认');
    bucketPrefix = '';
  });

  // R01 规则兜底 NLU 回归（不依赖网络）
  await scenario('R01', '规则兜底解析器 NLU 回归', async () => {
    bucketPrefix = 'fallback_';
    const cases = [
      { text: '别太油，不吃花生，30以内', state: {}, exp: { slots: { lightOil: true, budget: 30, avoidLabels: ['花生'] } } },
      { text: '香菜免了，别放葱', state: {}, exp: { slots: { avoidMentioned: true, avoidLabels: ['香菜', '葱姜蒜'] } } },
      { text: '无忌口', state: {}, exp: { slots: { avoidMentioned: true, avoidClear: true, avoidLabels: [] } } },
      { text: '不吃辣', state: {}, exp: { slots: { avoidMentioned: true, avoidLabels: ['辣椒麻辣'] } } },
      { text: '随便', state: { step: 'askAvoid' }, exp: { slots: { avoidMentioned: true, avoidLabels: [], defer: true } } },
      { text: '不限', state: { step: 'askBudget' }, exp: { slots: { budgetUnlimited: true } } },
      { text: '换一道', state: { step: 'recommend' }, exp: { intent: 'feedback', feedback: '换一道' } },
      { text: '太油了', state: { step: 'recommend' }, exp: { intent: 'feedback', feedback: '偏油' } },
      { text: '就这个了', state: { step: 'recommend' }, exp: { intent: 'feedback', feedback: '就这个' } },
      { text: '放宽预算', state: { step: 'recommend' }, exp: { relax: '预算' } },
    ];
    for (const c of cases) {
      const parsed = parseRuleInterpretation(c.text, c.state);
      nluCheck(`R01[${c.text}]`, parsed, c.exp);
    }
    bucketPrefix = '';
  });

  // M04 对话快照 / 日期列表 / 清空缓存
  await scenario('M04', '按日期保存会话、日期列表与清空缓存', async () => {
    const b = boot();
    const t = await sendTurn(b.state, '不吃辣，30以内，少油');
    saveConversation(TODAY, { state: b.state, messages: [...b.messages, ...t.messages] });
    const saved = loadConversation(TODAY);
    remember(Boolean(saved) && saved.messages.length >= 2, 'M04: 今日快照可恢复', JSON.stringify(saved?.messages?.length));
    remember(listConversationDates().includes(TODAY), 'M04: 日期列表包含今天');
    saveConversation(YESTERDAY, { state: createDateState(YESTERDAY), messages: [{ id: 'y1', role: 'bot', text: '昨天记录' }] });
    remember(listConversationDates().includes(YESTERDAY), 'M04: 历史日期可列出');
    remember(listAppCache().some((x) => x.key.includes('conversations_v5')), 'M04: 缓存列表有对话');
    clearAllAppCache();
    remember(listAppCache().length === 0, 'M04: 清空缓存后无 lunch_ 键', JSON.stringify(listAppCache()));
    remember(loadConversation(TODAY) === null, 'M04: 清空后对话不可恢复');
    const p = loadProfile();
    remember(p.avoid.length === 0 && p.budget === null, 'M04: 清空后画像复位');
  });

  // ---- 需求澄清（Clarification）----
  await scenario('C11', '需求澄清：先给预算再补忌口，缺口自适应', async () => {
    const b = boot();
    const t1 = await sendTurn(b.state, '30元以内');
    nluCheck('C11:t1', t1.ai, { slots: { budget: 30 } });
    expectedAction('C11:t1', t1, 'ask_avoid');
    assert(!t1.messages.some((m) => /预算大概多少/.test(m.text || '')), 'C11: 已有预算不再问预算');
    assert(t1.state.asked.avoid === true && !t1.state.asked.budget, 'C11: 只问了忌口', JSON.stringify(t1.state.asked));
    const t2 = await sendTurn(t1.state, '不吃辣', { history: t1.history });
    nluCheck('C11:t2', t2.ai, { slots: { avoidMentioned: true, avoidLabels: ['辣椒麻辣'] } });
    expectedAction('C11:t2', t2, 'list');
    validateList('C11', t2.state, t2.messages);
    assert(t2.state.slots.budget === 30 && t2.state.slots.avoid.includes('辣椒麻辣'), 'C11: 预算保留 + 忌口补齐', JSON.stringify(t2.state.slots));
    const askedTotal = Object.values(t2.state.asked || {}).filter(Boolean).length;
    assert(askedTotal <= 2, 'C11: 追问总数不超上限', JSON.stringify(t2.state.asked));
  });

  await scenario('C12', '需求澄清：两问用尽后走默认 30 元假设并声明', async () => {
    const b = boot();
    const t1 = await sendTurn(b.state, '想吃清淡点的');
    expectedAction('C12:t1', t1, 'ask_avoid');
    const t2 = await sendTurn(t1.state, '无忌口', { history: t1.history });
    nluCheck('C12:t2', t2.ai, { slots: { avoidMentioned: true, avoidClear: true, avoidLabels: [] } });
    expectedAction('C12:t2', t2, 'ask_budget');
    const t3 = await sendTurn(t2.state, '那就按你推荐的来吧', { history: t2.history });
    expectedAction('C12:t3', t3, 'list');
    validateList('C12', t3.state, t3.messages);
    assert(t3.state.slots.budget === 30, 'C12: 默认预算 30', JSON.stringify(t3.state.slots));
    assert(t3.state.asked.avoid && t3.state.asked.budget, 'C12: 澄清两问已用尽', JSON.stringify(t3.state.asked));
    assert(
      t3.messages.some((m) => (m.trace || []).some((st) => /按默认 30 元/.test(JSON.stringify(st.detail || [])))),
      'C12: 明确声明默认预算假设'
    );
  });

  await scenario('C13', '需求澄清：一句话给全信息则零追问', async () => {
    const b = boot();
    const t = await sendTurn(b.state, '不吃辣，预算25以内，少油，要有主食');
    nluCheck('C13', t.ai, {
      slots: { avoidMentioned: true, avoidLabels: ['辣椒麻辣'], budget: 25, lightOil: true, needStaple: true },
    });
    expectedAction('C13', t, 'list');
    validateList('C13', t.state, t.messages);
    const traces = t.messages.flatMap((m) => m.trace || []);
    assert(!traces.some((x) => x.key === 'ask'), 'C13: 没有追问环节', JSON.stringify(traces.map((x) => x.key)));
    const p = loadProfile();
    remember(p.avoid.includes('辣椒麻辣') && p.budget === 25 && p.lightOil && p.needStaple, 'C13: 画像一次写全', JSON.stringify(p));
  });

  // ---- 多轮对话（Multi-turn）----
  await scenario('D01', '多轮对话：补条件 → 换一批 → 吐槽偏贵', async () => {
    const b = boot();
    const t1 = await sendTurn(b.state, '不吃辣，30以内');
    expectedAction('D01:t1', t1, 'list');
    validateList('D01:t1', t1.state, t1.messages);

    const t2 = await sendTurn(t1.state, '再加个要有主食，少油', { history: t1.history });
    nluCheck('D01:t2', t2.ai, { slots: { needStaple: true, lightOil: true } });
    expectedAction('D01:t2', t2, 'list');
    validateList('D01:t2', t2.state, t2.messages);
    assert(
      t2.state.slots.needStaple && t2.state.slots.lightOil && t2.state.slots.budget === 30 && t2.state.slots.avoid.includes('辣椒麻辣'),
      'D01: 多轮槽位累积',
      JSON.stringify(t2.state.slots)
    );

    const list2 = t2.messages.find((m) => m.dishItems)?.dishItems || [];
    const ids2 = list2.map((it) => it.dish.id);
    const t3 = await sendTurn(t2.state, '换一批', { history: t2.history });
    nluCheck('D01:t3', t3.ai, { feedback: '换一道' });
    expectedAction('D01:t3', t3, 'list');
    validateList('D01:t3', t3.state, t3.messages);
    const list3 = t3.messages.find((m) => m.dishItems)?.dishItems || [];
    const ids3 = list3.map((it) => it.dish.id);
    assert(ids3.length > 0 && ids3.every((id) => !ids2.includes(id)), 'D01: 换一批与上一组不重复', `old=${ids2} new=${ids3}`);

    const first3 = list3[0]?.dish;
    const t4 = await sendTurn(t3.state, '有点贵', { history: t3.history });
    nluCheck('D01:t4', t4.ai, { intent: 'feedback', feedback: '偏贵' });
    expectedAction('D01:t4', t4, 'list');
    validateList('D01:t4', t4.state, t4.messages);
    assert(first3 && t4.state.excludeIds.includes(first3.id), 'D01: 吐槽首项被排除', JSON.stringify(t4.state.excludeIds));
    assert((t4.state.badcases || []).some((x) => x.label === '偏贵'), 'D01: badcase 偏贵记录', JSON.stringify(t4.state.badcases));
  });

  await scenario('D02', '多轮对话：澄清中改口补预算与主食', async () => {
    const b = boot();
    const t1 = await sendTurn(b.state, '想吃清淡点的');
    expectedAction('D02:t1', t1, 'ask_avoid');
    const t2 = await sendTurn(t1.state, '香菜不要', { history: t1.history });
    nluCheck('D02:t2', t2.ai, { slots: { avoidMentioned: true, avoidLabels: ['香菜'] } });
    expectedAction('D02:t2', t2, 'ask_budget');
    const t3 = await sendTurn(t2.state, '算了，30元以内吧，要主食', { history: t2.history });
    nluCheck('D02:t3', t3.ai, { slots: { budget: 30, needStaple: true } });
    expectedAction('D02:t3', t3, 'list');
    validateList('D02', t3.state, t3.messages);
    assert(
      t3.state.slots.budget === 30 && t3.state.slots.needStaple && t3.state.slots.lightOil && t3.state.slots.avoid.includes('香菜'),
      'D02: 多轮条件合并',
      JSON.stringify(t3.state.slots)
    );
  });

  await scenario('D03', '多轮对话：确认后再改口味继续推荐', async () => {
    const b = boot();
    const t1 = await sendTurn(b.state, '不吃辣，30以内');
    expectedAction('D03:t1', t1, 'list');
    const picked = t1.messages.find((m) => m.dishItems)?.dishItems?.[0]?.dish;
    const c = await sendTurn(t1.state, '就这个了', { history: t1.history });
    expectedAction('D03:confirm', c, 'confirm');
    remember(loadHistory().length === 1 && loadHistory()[0].dishId === picked?.id, 'D03: 确认写回餐次', JSON.stringify(loadHistory()));
    const t2 = await sendTurn(c.state, '换个口味，清淡点，20元以内', { history: c.history });
    nluCheck('D03:t2', t2.ai, { slots: { lightOil: true, budget: 20 } });
    expectedAction('D03:t2', t2, 'list');
    validateList('D03', t2.state, t2.messages);
    assert(
      t2.state.slots.lightOil && t2.state.slots.budget === 20 && t2.state.slots.avoid.includes('辣椒麻辣'),
      'D03: 确认后条件继续累积',
      JSON.stringify(t2.state.slots)
    );
    remember(loadHistory().length === 1, 'D03: 继续对话不重复写餐次', JSON.stringify(loadHistory()));
    const p = loadProfile();
    remember(p.lightOil && p.budget === 20, 'D03: 新条件写入画像', JSON.stringify(p));
  });

  await scenario('C14', '口味偏好：比较辣的牛肉不按菜系选，按辣度与食材匹配', async () => {
    const b = boot();
    const t1 = await sendTurn(b.state, '我想吃一些比较辣的牛肉，30以内');
    nluCheck('C14:t1', t1.ai, { slots: { spicyLevel: 2, wantIngredients: ['牛肉'], budget: 30 } });
    expectedAction('C14:t1', t1, 'ask_avoid');
    const t2 = await sendTurn(t1.state, '没有', { history: t1.history });
    nluCheck('C14:t2', t2.ai, { slots: { avoidMentioned: true, avoidLabels: [] } });
    expectedAction('C14:t2', t2, 'list');
    validateList('C14', t2.state, t2.messages);
    const items = t2.messages.find((m) => m.dishItems)?.dishItems || [];
    assert(!t2.state.slots.cuisine, 'C14: 不因想吃辣而强制菜系', JSON.stringify(t2.state.slots.cuisine));
    assert(
      items.some(
        (it) =>
          it.dish.spicy >= 2 &&
          it.dish.ingredients.some((ing) => ing.includes('牛肉') || ing.includes('肥牛') || ing.includes('牛腩'))
      ),
      'C14: 命中辣味牛肉',
      JSON.stringify(items.map((i) => `${i.dish.name}/${i.dish.spicy}/${i.dish.ingredients.join('+')}`))
    );
    assert(
      items.every((it) => it.dish.spiceLabel === ['不辣', '微辣', '中辣', '特辣'][it.dish.spicy]),
      'C14: 每道菜有辣度标注',
      JSON.stringify(items.map((i) => `${i.dish.name}:${i.dish.spiceLabel}`))
    );
  });

  await scenario('D05', '多轮追加：另外推荐一批低卡食物（排除上一组 + 个性化回复）', async () => {
    const b = boot();
    const t1 = await sendTurn(b.state, '不吃辣，30以内');
    expectedAction('D05:t1', t1, 'list');
    validateList('D05:t1', t1.state, t1.messages);
    const ids1 = (t1.messages.find((m) => m.dishItems)?.dishItems || []).map((it) => it.dish.id);
    const t2 = await sendTurn(t1.state, '另外推荐给我一批低卡的食物', { history: t1.history });
    nluCheck('D05:t2', t2.ai, { intent: 'modify', slots: { lowCal: true, anotherBatch: true } });
    expectedAction('D05:t2', t2, 'list');
    validateList('D05', t2.state, t2.messages);
    const items = t2.messages.find((m) => m.dishItems)?.dishItems || [];
    assert(t2.state.slots.lowCal === true, 'D05: 低卡槽位写入', JSON.stringify(t2.state.slots));
    assert(
      items.every((it) => !ids1.includes(it.dish.id)),
      'D05: 另推一批避开上一组',
      `old=${ids1} new=${items.map((i) => i.dish.id)}`
    );
    assert(
      items.every((it) => it.dish.kcal <= 620),
      'D05: 优先低卡(≤620千卡)',
      JSON.stringify(items.map((i) => `${i.dish.name}:${i.dish.kcal}`))
    );
    assert(
      items.filter((it) => it.dish.kcal <= 500).length >= 2,
      'D05: 多数≤500千卡',
      JSON.stringify(items.map((i) => `${i.dish.name}:${i.dish.kcal}`))
    );
    const text = t2.messages.find((m) => m.dishItems)?.text || '';
    assert(/低卡|轻盈|清爽|热量|轻负担|减脂/.test(text), 'D05: 回复结合低卡语境', text);
  });

  await scenario('D06', '多轮对话：减脂低卡 → 澄清后推荐低卡列表', async () => {
    const b = boot();
    const t1 = await sendTurn(b.state, '最近在减脂，推荐点低卡的');
    nluCheck('D06:t1', t1.ai, { slots: { lowCal: true } });
    expectedAction('D06:t1', t1, 'ask_avoid');
    const t2 = await sendTurn(t1.state, '没有，30以内吧', { history: t1.history });
    expectedAction('D06:t2', t2, 'list');
    validateList('D06', t2.state, t2.messages);
    assert(
      t2.state.slots.lowCal === true && t2.state.slots.budget === 30,
      'D06: 低卡 + 预算保留',
      JSON.stringify(t2.state.slots)
    );
    const items = t2.messages.find((m) => m.dishItems)?.dishItems || [];
    assert(
      items.every((it) => it.dish.kcal <= 620) && items.filter((it) => it.dish.kcal <= 500).length >= 2,
      'D06: 低卡列表',
      JSON.stringify(items.map((i) => `${i.dish.name}:${i.dish.kcal}`))
    );
    const text = t2.messages.find((m) => m.dishItems)?.text || '';
    assert(/低卡|减脂|轻|清爽|热量/.test(text), 'D06: 回复结合减脂语境', text);
  });

  await scenario('D04', '多轮对话：闲聊打断不丢状态，后续仍可推荐', async () => {
    const b = boot();
    const t1 = await sendTurn(b.state, '你好呀');
    nluCheck('D04:t1', t1.ai, { intent: 'smalltalk' });
    expectedAction('D04:t1', t1, 'smalltalk');
    assert(t1.state.step === 'askAvoid' && !t1.state.answered.avoid, 'D04: 闲聊不推进状态', JSON.stringify({ step: t1.state.step, answered: t1.state.answered }));
    const t2 = await sendTurn(t1.state, '不吃辣，30以内', { history: t1.history });
    nluCheck('D04:t2', t2.ai, { slots: { avoidMentioned: true, avoidLabels: ['辣椒麻辣'], budget: 30 } });
    expectedAction('D04:t2', t2, 'list');
    validateList('D04', t2.state, t2.messages);
    assert(t2.state.slots.avoid.includes('辣椒麻辣') && t2.state.slots.budget === 30, 'D04: 后续需求正常生效', JSON.stringify(t2.state.slots));
  });
}

// ============================================================
// 报告
// ============================================================
function pct(b) {
  return b.total ? Math.round((b.pass / b.total) * 1000) / 10 : 0;
}
function percentile(arr, p) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
  return Math.round(s[idx]);
}
function avg(arr) {
  return arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : null;
}

function buildSummary() {
  const failures = [];
  for (const [k, m] of Object.entries(metrics)) {
    m.failures.forEach((f) => failures.push({ bucket: k, ...f }));
  }
  const ai = {
    interpretSuccessRate: stats.interpretAttempts ? Math.round((stats.interpretOk / stats.interpretAttempts) * 1000) / 10 : 0,
    rankSuccessRate: stats.rankAttempts ? Math.round((stats.rankOk / stats.rankAttempts) * 1000) / 10 : 0,
    rankFallbackCount: stats.rankFallback,
  };
  const latency = {
    interpret: { avg: avg(stats.interpretLat), p50: percentile(stats.interpretLat, 50), p95: percentile(stats.interpretLat, 95), n: stats.interpretLat.length },
    rank: { avg: avg(stats.rankLat), p50: percentile(stats.rankLat, 50), p95: percentile(stats.rankLat, 95), n: stats.rankLat.length },
    e2e: { avg: avg(stats.e2eLat), p50: percentile(stats.e2eLat, 50), p95: percentile(stats.e2eLat, 95), n: stats.e2eLat.length },
    fallbackE2e: { avg: avg(stats.fallbackE2eLat), p50: percentile(stats.fallbackE2eLat, 50), p95: percentile(stats.fallbackE2eLat, 95), n: stats.fallbackE2eLat.length },
  };
  const byTag = {};
  for (const [tag, buckets] of Object.entries(tagMetrics)) {
    let pass = 0;
    let total = 0;
    const detail = {};
    for (const [k, v] of Object.entries(buckets)) {
      pass += v.pass;
      total += v.total;
      detail[k] = { pass: v.pass, total: v.total, pct: pct(v) };
    }
    byTag[tag] = { pass, total, pct: total ? Math.round((pass / total) * 1000) / 10 : 0, buckets: detail };
  }
  return {
    generatedAt: new Date().toISOString(),
    baseUrl: BASE,
    cases: stats.cases,
    metrics: Object.fromEntries(Object.entries(metrics).map(([k, m]) => [k, { pass: m.pass, total: m.total, pct: pct(m), failures: m.failures.length }])),
    byTag,
    ai,
    latency,
    failures,
  };
}

function writeReports(summary) {
  const evalDir = path.resolve(process.cwd(), 'eval');
  fs.mkdirSync(evalDir, { recursive: true });
  fs.writeFileSync(path.join(evalDir, 'report.json'), JSON.stringify({ summary, metrics, stats }, null, 2));

  const row = (name, m) => `| ${name} | ${m.pass}/${m.total} | ${pct(m)}% |`;
  const tagNames = { clarification: '需求澄清', 'multi-turn': '多轮对话', nlu: 'NLU 理解', delivery: '交付质量', memory: '记忆系统', fallback: '兜底链路' };
  const tagRows = Object.entries(summary.byTag)
    .map(([tag, t]) => `| ${tagNames[tag] || tag}（${tag}） | ${t.pass}/${t.total} | ${t.pct}% |`)
    .join('\n');
  const caseRows = summary.cases
    .map((c) => `| ${c.id} | ${c.title} | ${(c.tags || []).join(', ')} | ${c.status === 'ok' ? '完成' : `异常：${c.error}`} |`)
    .join('\n');
  const failLines = summary.failures.length
    ? summary.failures.map((f, i) => `${i + 1}. **[${f.bucket}]** ${f.label}${f.detail ? ` — ${f.detail}` : ''}`).join('\n')
    : '无';

  const md = `# 午饭助手 · Query 评测报告

- 生成时间：${summary.generatedAt}
- 被测服务：${summary.baseUrl}（真实 LLM：/api/interpret + /api/rank）
- 会话日期：${TODAY}（跨天模拟：${TOMORROW}）
- 用例数：${summary.cases.length}（异常 ${summary.cases.filter((c) => c.status !== 'ok').length}）

## 一、核心指标

| 指标 | 通过/检查 | 通过率 |
|---|---:|---:|
${row('NLU 解析准确率（意图/槽位/反馈/放宽）', metrics.nlu)}
${row('动作/状态准确率（追问/列表/确认/放宽/闲聊）', metrics.action)}
${row('交付准确率（五道硬闸/推荐值/理由/套餐完整性）', metrics.delivery)}
${row('记忆准确率（画像/跨天/会话/缓存/联动）', metrics.memory)}
${row('兜底 NLU 准确率（无模型）', metrics.fallback_nlu)}
${row('兜底动作准确率（无模型）', metrics.fallback_action)}
${row('兜底交付准确率（无模型）', metrics.fallback_delivery)}

## 一点五、分类维度（需求澄清 / 多轮对话等）

| 维度 | 通过/检查 | 通过率 |
|---|---:|---:|
${tagRows}

## 一点六、用例清单

| ID | 场景 | 标签 | 状态 |
|---|---|---|---|
${caseRows}

## 二、稳定性与时延

| 项目 | 值 |
|---|---|
| /api/interpret 成功率 | ${summary.ai.interpretSuccessRate}%（${stats.interpretOk}/${stats.interpretAttempts}） |
| /api/rank 成功率 | ${summary.ai.rankSuccessRate}%（${stats.rankOk}/${stats.rankAttempts}） |
| 推荐值本地兜底次数 | ${summary.ai.rankFallbackCount} |
| interpret 时延 avg / P50 / P95 | ${summary.latency.interpret.avg} / ${summary.latency.interpret.p50} / ${summary.latency.interpret.p95} ms（n=${summary.latency.interpret.n}） |
| rank 时延 avg / P50 / P95 | ${summary.latency.rank.avg} / ${summary.latency.rank.p50} / ${summary.latency.rank.p95} ms（n=${summary.latency.rank.n}） |
| 端到端回合 avg / P50 / P95 | ${summary.latency.e2e.avg} / ${summary.latency.e2e.p50} / ${summary.latency.e2e.p95} ms（n=${summary.latency.e2e.n}） |
| 兜底端到端 avg / P50 / P95 | ${summary.latency.fallbackE2e.avg} / ${summary.latency.fallbackE2e.p50} / ${summary.latency.fallbackE2e.p95} ms（n=${summary.latency.fallbackE2e.n}） |

## 三、未通过项

${failLines}

## 四、迭代点（由评测结果与走查记录整理）

1. **时延**：每轮推荐依赖 interpret + rank 两次串行模型调用，端到端 P95 偏高，建议合并调用/缓存推荐值/规则预排直出后异步补齐推荐值。
2. **NLU 边界**：关注失败列表中的槽位/扩展字段（avoidClear / defer / budgetUnlimited）与多重否定组合，补充 few-shot 或结构化约束；评测已覆盖但语气/表述变化仍需扩充。
3. **交付一致性**：模型推荐值仅对通过硬闸的候选排序，当前失败项若涉及推荐值格式/排序/硬约束需优先修复；建议将评测脚本接入 CI，对每次 prompt/模型变更做回归。
4. **记忆联动**：手动编辑与对话修改已双向写回同一画像，但编辑保存后不会自动重排当前推荐；可在保存后触发一次重排或提示「换一批」。
5. **兜底稳定性**：无模型链路仍能完成动作与硬约束，但推荐值仅按本地名次折算；需保持 fallback 用例常绿并提供可见降级标识。
6. **可观测性**：将 report.json 指标（通过率、P95 时延、AI 失败率）接入定时任务/看板，按版本记录趋势。
`;
  fs.writeFileSync(path.join(evalDir, 'report.md'), md);
}

async function main() {
  console.log(`▶ 开始端到端评测：${BASE}  today=${TODAY}`);
  const ping = await fetch(`${BASE}/api/health`).then((r) => r.json()).catch(() => null);
  if (!ping?.ok) {
    console.error('服务不可用，请先启动 dev server（npm run dev）');
    process.exit(1);
  }
  console.log('health:', JSON.stringify(ping));
  await runCases();
  const summary = buildSummary();
  writeReports(summary);

  console.log('\n================ 评测汇总 ================');
  for (const [k, m] of Object.entries(summary.metrics)) {
    console.log(`${k.padEnd(18)} ${String(m.pass).padStart(3)}/${String(m.total).padEnd(3)} ${String(m.pct).padStart(5)}%`);
  }
  console.log('分类维度：');
  for (const tag of ['clarification', 'multi-turn', 'nlu', 'delivery', 'memory', 'fallback']) {
    const t = summary.byTag[tag];
    if (t) console.log(`  ${tag.padEnd(14)} ${String(t.pass).padStart(3)}/${String(t.total).padEnd(3)} ${String(t.pct).padStart(5)}%`);
  }
  console.log(
    `AI：interpret ${summary.ai.interpretSuccessRate}%  rank ${summary.ai.rankSuccessRate}%（本地兜底 ${summary.ai.rankFallbackCount}）`
  );
  console.log(
    `时延：interpret P95=${summary.latency.interpret.p95}ms  rank P95=${summary.latency.rank.p95}ms  e2e P50=${summary.latency.e2e.p50}ms P95=${summary.latency.e2e.p95}ms`
  );
  if (summary.failures.length) {
    console.log(`\n未通过项（${summary.failures.length}）：`);
    summary.failures.forEach((f, i) => console.log(`  ${i + 1}. [${f.bucket}] ${f.label}${f.detail ? ` — ${f.detail}` : ''}`));
  } else {
    console.log('\n全部检查通过 ✅');
  }
  console.log('\n报告已写入 eval/report.md 与 eval/report.json');
}

main().catch((e) => {
  console.error('评测执行失败', e);
  process.exit(1);
});
