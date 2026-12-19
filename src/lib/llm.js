import { DISH_BY_ID } from '@/data/dishes';
import { loadHistory, weekdayLabel, yesterdayStr, isRestDay } from './storage';

// 只传最小必要上下文：日期/步骤/已问次数/当前槽位/画像摘要/餐次/最近对话
export function buildLLMContext(state, recentMessages = []) {
  const history = loadHistory();
  const todayMeals = history.filter((m) => m.date === state.date);
  const yMain = history.filter((m) => m.date === yesterdayStr(state.date)).map((m) => m.mainDish);
  const avoid = [...new Set([...(state.profile?.avoid || []), ...(state.slots?.avoid || [])])];
  const cuisinePrefs = Object.entries(state.profile?.cuisines || {})
    .filter(([, n]) => n >= 3)
    .sort((a, b) => b[1] - a[1])
    .map(([c]) => c);

  const currentDish = state.lastDishId && DISH_BY_ID[state.lastDishId]
    ? {
        name: DISH_BY_ID[state.lastDishId].name,
        mainDish: DISH_BY_ID[state.lastDishId].mainDish,
        cuisine: DISH_BY_ID[state.lastDishId].cuisine,
        price: DISH_BY_ID[state.lastDishId].price,
        oil: DISH_BY_ID[state.lastDishId].oil,
      }
    : null;

  return {
    date: state.date,
    weekday: weekdayLabel(state.date),
    restDay: isRestDay(state.date),
    step: state.step,
    asked: state.asked,
    askCount: Object.values(state.asked || {}).filter(Boolean).length,
    currentDish,
    slots: {
      cuisine: state.slots?.cuisine || null,
      avoid,
      budget: typeof state.slots?.budget === 'number' ? state.slots.budget : state.slots?.budget === null ? '不限' : null,
      lightOil: Boolean(state.slots?.lightOil),
      needStaple: Boolean(state.slots?.needStaple),
    },
    profile: {
      avoid: state.profile?.avoid || [],
      avoidDeclared: Boolean(state.profile?.avoidDeclared),
      budget: state.profile?.budget ?? null,
      lightOil: Boolean(state.profile?.lightOil),
      needStaple: Boolean(state.profile?.needStaple),
      cuisinePrefs,
      favorites: state.profile?.favorites || [],
    },
    todayMeals: todayMeals.map((m) => ({ dishId: m.dishId, mainDish: m.mainDish, price: m.price })),
    yesterdayMainDishes: yMain,
    recentMessages: (recentMessages || []).slice(-6).map((m) => ({ role: m.role, text: String(m.text || '').slice(0, 120) })),
  };
}

// 推荐值由模型给出：客户端把通过硬过滤的候选套餐交给 /api/rank 打分
export async function rankWithAI(payload) {
  if (typeof fetch === 'undefined') return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch('/api/rank', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data?.ok || !Array.isArray(data.scores)) return null;
    return { scores: data.scores, source: 'llm', latencyMs: data.latencyMs || 0 };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// 通用 SSE 流式调用：逐 token 回调，结束时返回 result 事件
async function streamPost(url, body, onToken, timeoutMs = 12000) {
  if (typeof fetch === 'undefined') return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok || !res.body) return null;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let result = null;
    let failed = false;
    const consumeEvent = (chunk) => {
      for (const line of chunk.split(/\r?\n/)) {
        const t = line.trim();
        if (!t.startsWith('data:')) continue;
        const data = t.slice(5).trim();
        if (!data) continue;
        let obj;
        try {
          obj = JSON.parse(data);
        } catch {
          continue;
        }
        if (obj.type === 'token' && obj.content) {
          onToken?.(obj.content);
        } else if (obj.type === 'result' && obj.ok) {
          result = obj;
        } else if (obj.type === 'error') {
          failed = true;
        }
      }
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let match = buf.match(/\r?\n\r?\n/);
      while (match) {
        const chunk = buf.slice(0, match.index);
        buf = buf.slice(match.index + match[0].length);
        consumeEvent(chunk);
        match = buf.match(/\r?\n\r?\n/);
      }
    }
    if (buf.trim()) consumeEvent(buf);
    if (failed || !result) return null;
    return result;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// 流式意图解析：onToken 收到模型原始 JSON token（用于思考过程流式展示）
export async function interpretStream(query, state, recentMessages, onToken) {
  const data = await streamPost(
    '/api/interpret/stream',
    { query, context: buildLLMContext(state, recentMessages) },
    onToken
  );
  if (!data?.ok || !data.result) return null;
  return { ...data.result, _source: 'llm', _latencyMs: data.latencyMs || 0 };
}

// 流式推荐值：onToken 收到模型评分 JSON token
export async function rankStream(payload, onToken) {
  const data = await streamPost('/api/rank/stream', payload, onToken);
  if (!data?.ok || !Array.isArray(data.scores) || !data.scores.length) return null;
  return { scores: data.scores, source: 'llm', latencyMs: data.latencyMs || 0 };
}

export async function interpretWithAI(query, state, recentMessages) {
  if (typeof fetch === 'undefined') return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch('/api/interpret', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, context: buildLLMContext(state, recentMessages) }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data?.ok || !data.result) return null;
    return { ...data.result, _source: 'llm', _latencyMs: data.latencyMs };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
