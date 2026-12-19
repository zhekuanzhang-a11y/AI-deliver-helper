import { DISHES, SPICE_LABELS } from '@/data/dishes';
import { AVOID_LABELS } from './slots';
import { POLICY } from './policy';

const W = POLICY.ranking.weights;

// 忌口标签 → 菜品命中：只查 ingredients；辣椒麻辣额外按辣度兜底（不吃辣=0 辣）
function hitsAvoidLabel(label, d) {
  if (label === '辣椒麻辣' && d.spicy >= 1) return true;
  const words = AVOID_LABELS[label] || [];
  for (const kw of words) {
    for (const ing of d.ingredients) {
      if (kw === '葱' && ing === '洋葱') continue;
      if (kw === '鱼' && ing.startsWith('鱼香')) continue;
      if (ing.includes(kw)) return true;
    }
  }
  return false;
}

// 五道硬闸顺序执行：忌口 → 预算 → 少油少炸 → 要有主食 → 主菜避重
export function evaluatePool(slots, opts = {}) {
  const { excludeIds = [], avoidLabels = [], repeatMains = new Set() } = opts;
  const excluded = new Set(excludeIds);
  let pool = DISHES.filter((d) => !excluded.has(d.id));

  const defs = [
    {
      key: 'avoid',
      label: '忌口',
      active: avoidLabels.length > 0,
      test: (d) => !avoidLabels.some((l) => hitsAvoidLabel(l, d)),
    },
    {
      key: 'budget',
      label: '预算',
      active: typeof slots.budget === 'number',
      test: (d) => d.price <= slots.budget,
    },
    {
      key: 'oil',
      label: '少油少炸',
      active: Boolean(slots.lightOil),
      test: (d) => !d.fried && d.oil < 3,
    },
    {
      key: 'staple',
      label: '要有主食',
      active: Boolean(slots.needStaple),
      test: (d) => d.staple,
    },
    {
      key: 'repeat',
      label: '主菜避重',
      active: true,
      test: (d) => !repeatMains.has(d.mainDish),
    },
  ];

  const gates = [];
  for (const g of defs) {
    let removed = 0;
    if (g.active) {
      const before = pool.length;
      pool = pool.filter(g.test);
      removed = before - pool.length;
    }
    gates.push({ key: g.key, label: g.label, active: g.active, removed });
  }

  return {
    pool,
    gates,
    excludedCount: excluded.size,
    totalRemoved: DISHES.length - pool.length,
  };
}

function budgetScore(price, budget) {
  if (typeof budget !== 'number') return W.budgetDefault;
  return Math.round(W.budgetMax * Math.max(0, 1 - Math.abs(price - budget) / budget));
}

// 加法打分：每一项都能说出口；同分靠 0–12 的随机项打散
export function scoreDish(d, slots, opts = {}) {
  const { profile = {}, activeCuisines = [], restDay = false, poolSize = 0, rank = 0 } = opts;
  const reasons = [];

  const cuisineHit = activeCuisines.includes(d.cuisine);
  if (cuisineHit) reasons.push({ key: 'cuisine', label: `口味偏好：${d.cuisine}`, delta: W.cuisine });

  const oilDelta = W.oilBase * (4 - d.oil);
  reasons.push({ key: 'oil', label: `油度 ${d.oil}/3${d.oil === 1 ? '，清淡不腻' : ''}`, delta: oilDelta });

  const bDelta = budgetScore(d.price, slots.budget);
  if (typeof slots.budget === 'number') {
    reasons.push({ key: 'budget', label: `¥${d.price}，贴合 ¥${slots.budget} 预算`, delta: bDelta });
  } else {
    reasons.push({ key: 'budget', label: '预算未设，给基础分', delta: W.budgetDefault });
  }

  let stapleDelta = 0;
  if (slots.needStaple && d.staple) {
    stapleDelta = W.staple;
    reasons.push({ key: 'staple', label: '带主食，吃得饱', delta: W.staple });
  }

  let restDelta = 0;
  if (restDay && d.oil >= POLICY.ranking.weekendOilThreshold) {
    restDelta = W.weekendOil;
    reasons.push({ key: 'rest', label: '周末不赶时间，重一点也吃得下', delta: W.weekendOil });
  }

  const fav = (profile.favorites || []).includes(d.id);
  const favDelta = fav ? W.favorite : 0;
  if (fav) reasons.push({ key: 'fav', label: '你收藏过的口味', delta: W.favorite });

  const rating = Number(d.shopRating) || 4;
  const ratingDelta = Math.round(Math.max(0, rating - 4) * W.shopRatingBase);
  if (ratingDelta > 0) {
    reasons.push({ key: 'rating', label: `店铺评分 ${rating.toFixed(1)}`, delta: ratingDelta });
  }

  // 想吃食材偏好（如「辣的牛肉」→ 匹配含牛肉的菜）
  const wants = Array.isArray(slots.wantIngredients) ? slots.wantIngredients : [];
  const wantAliases = {
    牛肉: ['牛肉', '肥牛', '牛腩'],
    鸡肉: ['鸡肉', '鸡胸肉', '鸡腿肉'],
    猪肉: ['猪肉', '五花肉', '排骨', '猪排', '肉丝', '肉末', '腊肉'],
    鱼: ['鱼', '三文鱼', '金枪鱼', '鲈鱼', '鱼头', '鳗鱼'],
    虾: ['虾'],
    鸡蛋: ['鸡蛋', '蛋'],
  };
  let wantDelta = 0;
  for (const w of wants) {
    const words = wantAliases[w] || [w];
    const hit = d.ingredients.some((ing) => words.some((x) => ing.includes(x)));
    if (hit) {
      wantDelta += 35;
      reasons.push({ key: `want-${w}`, label: `想吃${w}，食材命中`, delta: 35 });
    }
  }

  // 辣度偏好（如「比较辣」→ 中辣/特辣加分；不按菜系推断）
  const desiredSpice = typeof slots.spicyLevel === 'number' ? slots.spicyLevel : 0;
  let spicyDelta = 0;
  if (desiredSpice > 0) {
    if (desiredSpice >= 2) {
      if (d.spicy >= desiredSpice) spicyDelta = 25;
      else if (d.spicy === desiredSpice - 1) spicyDelta = 10;
    } else if (desiredSpice === 1) {
      if (d.spicy === 1) spicyDelta = 18;
      else if (d.spicy >= 2) spicyDelta = 8;
    }
    if (spicyDelta > 0) {
      reasons.push({
        key: 'spicy',
        label: `辣度 ${SPICE_LABELS[d.spicy] || '不辣'}（想要${SPICE_LABELS[desiredSpice]}）`,
        delta: spicyDelta,
      });
    }
  }

  // 低卡偏好
  let lowCalDelta = 0;
  if (slots.lowCal) {
    if (d.kcal <= 500) {
      lowCalDelta = W.lowCal;
      reasons.push({ key: 'lowCal', label: `低卡 ${d.kcal} 千卡`, delta: W.lowCal });
    } else if (d.kcal <= 600) {
      lowCalDelta = W.lowCalNear;
      reasons.push({ key: 'lowCal', label: `热量适中 ${d.kcal} 千卡`, delta: W.lowCalNear });
    }
  }

  const base =
    (cuisineHit ? W.cuisine : 0) +
    oilDelta +
    bDelta +
    stapleDelta +
    restDelta +
    favDelta +
    ratingDelta +
    wantDelta +
    spicyDelta +
    lowCalDelta;
  const total = base + Math.random() * W.randomMax;

  const sortedReasons = reasons.filter((r) => r.delta > 0).sort((a, b) => b.delta - a.delta).slice(0, 3);
  if (sortedReasons.length < 3) {
    sortedReasons.push({
      key: 'rank',
      label: poolSize ? `合格候选第 ${rank} 名（共 ${poolSize} 道）` : '通过全部硬条件筛选',
      delta: null,
    });
  }
  return { dish: d, base, total, reasons: sortedReasons };
}

export function rankResults(pool, slots, opts = {}) {
  const { profile = {}, activeCuisines = [], restDay = false } = opts;
  const poolSize = pool.length;
  const scored = pool.map((d) => ({ d, base: scoreDish(d, slots, { profile, activeCuisines, restDay, poolSize }).base }));
  // 先按基础分排，再在组内用随机项决定顺序（同分分组可复现，换一道时随机重抽）
  scored.sort((a, b) => b.base - a.base || Math.random() - 0.5);
  return scored.map((item, idx) => {
    const full = scoreDish(item.d, slots, { profile, activeCuisines, restDay, poolSize, rank: idx + 1 });
    return { ...full, base: item.base, rank: idx + 1 };
  });
}

export function recommend(_, slots, opts = {}) {
  const { excludeIds = [], avoidLabels = [], repeatMains = new Set(), profile = {}, activeCuisines = [], restDay = false } = opts;
  const evalRes = evaluatePool(slots, { excludeIds, avoidLabels, repeatMains });
  const ranked = rankResults(evalRes.pool, slots, { profile, activeCuisines, restDay });
  return { ...evalRes, ranked };
}

// 空集兜底：只允许放宽预算/少油/主食，忌口永不参与；只展示确实能多出菜品的选项
export function buildRelaxOptions(slots, opts = {}) {
  const { excludeIds = [], avoidLabels = [], repeatMains = new Set() } = opts;
  const current = evaluatePool(slots, { excludeIds, avoidLabels, repeatMains }).pool.length;
  const candidates = [
    { key: 'budget', label: '放宽预算', active: typeof slots.budget === 'number', next: { ...slots, budget: null } },
    { key: 'oil', label: '放宽少油', active: Boolean(slots.lightOil), next: { ...slots, lightOil: false } },
    { key: 'staple', label: '去掉主食要求', active: Boolean(slots.needStaple), next: { ...slots, needStaple: false } },
  ];
  return candidates
    .filter((c) => c.active)
    .map((c) => {
      const n = evaluatePool(c.next, { excludeIds, avoidLabels, repeatMains }).pool.length;
      return { key: c.key, label: c.label, gain: n - current };
    })
    .filter((c) => c.gain > 0)
    .sort((a, b) => b.gain - a.gain);
}
