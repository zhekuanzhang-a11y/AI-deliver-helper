import { DISHES, DISH_BY_ID, comboTitle, SPICE_LABELS } from '@/data/dishes';
import { parseRuleInterpretation, formatUnderstood } from './slots';
import { recommend, buildRelaxOptions } from './engine';
import { POLICY } from './policy';

const W = POLICY.ranking.weights;
import {
  loadProfile,
  saveProfile,
  loadHistory,
  saveHistory,
  loadDaily,
  saveDaily,
  todayStr,
  yesterdayStr,
  isRestDay,
  addDays,
  clearAllMemory,
} from './storage';

let uid = 0;
const msg = (role, text, extra = {}) => ({ id: `m${Date.now()}_${++uid}`, role, text, ...extra });

const QUESTIONS = {
  askAvoid: {
    text: '有没有不吃的东西？忌口我会直接避开。',
    chips: ['没有', '直接推荐'],
  },
  askBudget: {
    text: '预算大概多少？超出的我会先排掉。',
    chips: ['20以内', '30以内', '40以内', '不限', '直接推荐'],
  },
};

export const HERO_TEXT = '想吃啥，直接问就行';
const GREETING = HERO_TEXT;

function createFreshState(profile = loadProfile(), date = todayStr()) {
  const prefill = {
    cuisine: null,
    avoid: [...(profile.avoid || [])],
    budget: typeof profile.budget === 'number' ? profile.budget : undefined,
    lightOil: Boolean(profile.lightOil),
    needStaple: Boolean(profile.needStaple),
  };
  const answered = {
    avoid: Boolean(profile.avoidDeclared) || (profile.avoid || []).length > 0,
    budget: typeof profile.budget === 'number',
  };
  return {
    date,
    step: 'askAvoid',
    slots: prefill,
    answered,
    asked: { avoid: false, budget: false },
    profile,
    excludeIds: [],
    lastRecIds: [],
    lastDishId: null,
    badcases: [],
    assumption: false,
  };
}

function persist(state) {
  const { profile, ...rest } = state;
  saveDaily({ date: state.date, state: rest });
}

export function createInitialState() {
  const profile = loadProfile();
  const today = todayStr();
  const daily = loadDaily(today);
  if (daily?.state) {
    const s = daily.state;
    return {
      ...createFreshState(profile, today),
      ...s,
      date: today,
      profile,
      slots: { ...createFreshState(profile, today).slots, ...(s.slots || {}) },
      answered: { ...createFreshState(profile, today).answered, ...(s.answered || {}) },
      asked: { avoid: false, budget: false, ...(s.asked || {}) },
    };
  }
  return createFreshState(profile, today);
}

function getAvoidLabels(state) {
  return [...new Set([...(state.profile?.avoid || []), ...(state.slots?.avoid || [])])];
}

function getRepeatMains(state) {
  const history = loadHistory();
  const yesterday = yesterdayStr(state.date);
  const mains = new Set(
    history.filter((m) => m.date === yesterday || m.date === state.date).map((m) => m.mainDish)
  );
  return mains;
}

function getActiveCuisines(state) {
  if (state.slots?.cuisine) return [state.slots.cuisine];
  if (state.profile?.preferredCuisine) return [state.profile.preferredCuisine];
  return Object.entries(state.profile?.cuisines || {})
    .filter(([, n]) => n >= POLICY.memory.cuisinePrefThreshold)
    .sort((a, b) => b[1] - a[1])
    .map(([c]) => c);
}

function engineOpts(state) {
  return {
    excludeIds: state.excludeIds || [],
    avoidLabels: getAvoidLabels(state),
    repeatMains: getRepeatMains(state),
    profile: state.profile || {},
    activeCuisines: getActiveCuisines(state),
    restDay: isRestDay(state.date),
  };
}

export function getRecommendation(state) {
  return recommend(null, state.slots, engineOpts(state));
}

// 去规则：只要有合法的 LLM 结果就完全信任模型；规则仅在模型不可用时兜底
function mergeParsed(ai, rule) {
  if (ai) {
    return {
      intent: ai.intent || 'order',
      confidence: ai.confidence ?? 0.8,
      slots: ai.slots || {},
      feedback: ai.feedback || null,
      relax: ai.relax || null,
      reply: ai.reply || null,
    };
  }
  return rule;
}

function applyBareSlots(state, parsed) {
  const s = parsed.slots || {};
  const profile = {
    ...(state.profile || {}),
    avoid: [...(state.profile?.avoid || [])],
    favorites: [...(state.profile?.favorites || [])],
    cuisines: { ...(state.profile?.cuisines || {}) },
  };
  const changes = [];
  let dirty = false;

  if (s.proceed) {
    state.forceRecommend = true;
    changes.push('直接按当前条件推荐（跳过剩余追问）');
  }
  if (s.lowCal === true) {
    state.slots.lowCal = true;
    changes.push('低卡优先（≤500 千卡加分）');
  } else if (s.lowCal === false) {
    state.slots.lowCal = false;
  }
  if (s.anotherBatch === true && (state.lastListIds || []).length) {
    const prevIds = state.lastListIds;
    state.excludeIds = [...new Set([...(state.excludeIds || []), ...prevIds])];
    changes.push(`另推一批：避开上一组 ${prevIds.length} 道`);
    state.lastListIds = [];
  }

  const deferEffective = s.defer === true && !s.proceed;
  const avoidMentioned =
    s.avoidMentioned === true ||
    s.avoidClear === true ||
    (s.avoidLabels && s.avoidLabels.length > 0) ||
    (deferEffective && state.step === 'askAvoid');
  if (avoidMentioned) {
    state.answered.avoid = true;
    const labels = s.avoidLabels || [];
    if (s.avoidClear) {
      state.slots.avoid = [];
      profile.avoid = [];
      profile.avoidDeclared = true;
      dirty = true;
      changes.push('清空忌口（无忌口）');
    } else if (deferEffective) {
      // 模型标记「随便/都行/你定」：只推进本轮，不写长期画像
      state.slots.avoid = [...(state.slots.avoid || [])];
      changes.push('随便/都行：本轮跳过忌口，不写长期画像');
    } else {
      const prev = state.slots.avoid || [];
      state.slots.avoid = [...new Set([...prev, ...labels])];
      const added = labels.filter((l) => !prev.includes(l));
      profile.avoid = [...state.slots.avoid];
      profile.avoidDeclared = true;
      dirty = true;
      changes.push(added.length ? `忌口 +${added.join('、')}` : '忌口未变化');
    }
  }

  if (s.cuisine) {
    state.slots.cuisine = s.cuisine;
    changes.push(`菜系偏好：${s.cuisine}（软加分 +30）`);
  }

  if (typeof s.spicyLevel === 'number' && s.spicyLevel >= 0 && s.spicyLevel <= 3) {
    if (s.spicyLevel > 0) {
      state.slots.spicyLevel = s.spicyLevel;
      changes.push(`想要${SPICE_LABELS[s.spicyLevel] || '辣'}（按辣度打分，不绑定菜系）`);
    } else {
      state.slots.spicyLevel = null;
    }
  }

  if (Array.isArray(s.wantIngredients) && s.wantIngredients.length) {
    const prevWants = state.slots.wantIngredients || [];
    state.slots.wantIngredients = [...new Set([...prevWants, ...s.wantIngredients])].slice(0, 3);
    changes.push(`想吃 ${state.slots.wantIngredients.join('、')}（食材偏好加分）`);
  }

  if (typeof s.budget === 'number') {
    state.slots.budget = s.budget;
    state.answered.budget = true;
    profile.budget = s.budget;
    dirty = true;
    changes.push(`预算 ≤ ¥${s.budget}`);
  } else if (s.budgetUnlimited || (deferEffective && state.step === 'askBudget')) {
    state.slots.budget = null;
    state.answered.budget = true;
    changes.push('本轮预算不限（不写画像）');
  }

  if (typeof s.lightOil === 'boolean') {
    state.slots.lightOil = s.lightOil;
    profile.lightOil = s.lightOil;
    dirty = true;
    changes.push(`少油少炸：${s.lightOil ? '开启' : '关闭'}`);
  }
  if (typeof s.needStaple === 'boolean') {
    state.slots.needStaple = s.needStaple;
    profile.needStaple = s.needStaple;
    dirty = true;
    changes.push(`要有主食：${s.needStaple ? '开启' : '关闭'}`);
  }
  if (s.avoidRepeat) {
    state.avoidRepeatToday = true;
    changes.push('提醒避免重复：按主菜比对昨日/今日餐次');
  }

  state.profile = profile;
  if (dirty) saveProfile(profile);
  if (changes.length) {
    state.rankPages = null;
    state.rankPage = 0;
    state.pagingNoMore = false;
  }
  return { changes, profileChanged: dirty };
}

function attachTrace(messages, trace) {
  if (trace && trace.length && messages[0]) messages[0].trace = trace;
}

function ask(state, which, messages, meta, echo, trace) {
  state.step = which;
  const field = which === 'askAvoid' ? 'avoid' : 'budget';
  state.asked = { ...(state.asked || {}), [field]: true };
  const q = QUESTIONS[which];
  const askedCount = Object.values(state.asked || {}).filter(Boolean).length;
  const remembered = echo || formatUnderstood({ ...state.slots, avoid: getAvoidLabels(state) });
  if (trace) {
    trace.push({
      key: 'ask',
      title: '缺口判断与追问',
      summary: `追问「${field === 'avoid' ? '忌口' : '预算'}」（第 ${askedCount}/2 问，只补缺口）`,
      detail: [
        `问题：${q.text}`,
        remembered ? `已记住：${remembered.replace(/^已理解：/, '')}` : '当前还没有可回显的条件',
        '规则：只补缺口、一次一问、全局上限 2 次；菜系/少油/主食不追问',
      ],
      ms: null,
    });
  }
  messages.push(msg('bot', q.text, { chips: q.chips, meta: meta || undefined, understood: echo || undefined }));
  return state;
}

function pushFilterTrace(trace, state, rec) {
  if (!trace) return;
  const repeatList = [...getRepeatMains(state)];
  trace.push({
    key: 'filter',
    title: '五道硬闸过滤',
    summary: `${DISHES.length} 道 → 剩 ${rec.ranked.length} 道（共排掉 ${rec.totalRemoved} 道）`,
    detail: [
      ...rec.gates.map((g) => `${g.label}：${g.active ? `排除 ${g.removed} 道` : '未启用'}`),
      `当日已换掉/排除：${rec.excludedCount} 道`,
      `主菜避重集合：${repeatList.length ? repeatList.join('、') : '无'}`,
      '过滤顺序：忌口 → 预算 → 少油少炸 → 要有主食 → 主菜避重；忌口永不放宽',
    ],
    ms: null,
  });
}

function makeRankPayload(state, rec, rawQuery) {
  const slots = state.slots || {};
  const profile = state.profile || {};
  const history = loadHistory();
  const candidates = rec.ranked.slice(0, POLICY.ranking.modelCandidateWindow);
  return {
    candidates,
    payload: {
      query: rawQuery || '',
      context: {
        date: state.date,
        restDay: isRestDay(state.date),
        requirements: {
          avoid: getAvoidLabels(state),
          budget: typeof slots.budget === 'number' ? slots.budget : '不限',
          lightOil: Boolean(slots.lightOil),
          needStaple: Boolean(slots.needStaple),
          cuisine: slots.cuisine || '不限',
          spicyLevel: typeof slots.spicyLevel === 'number' ? slots.spicyLevel : null,
          wantIngredients: slots.wantIngredients || [],
          lowCal: Boolean(slots.lowCal),
          avoidRepeat: true,
        },
        profile: {
          favorites: profile.favorites || [],
          cuisinePrefs: getActiveCuisines(state),
        },
        todayMeals: history.filter((m) => m.date === state.date).map((m) => m.name || m.mainDish),
        yesterdayMainDishes: history
          .filter((m) => m.date === yesterdayStr(state.date))
          .map((m) => m.mainDish),
      },
      candidates: candidates.map((r) => ({
        id: r.dish.id,
        name: r.dish.name,
        combo: r.dish.combo,
        shop: r.dish.shop,
        rating: r.dish.shopRating,
        cuisine: r.dish.cuisine,
        spiceLabel: r.dish.spiceLabel,
        price: r.dish.price,
        oil: r.dish.oil,
        fried: r.dish.fried,
        staple: r.dish.staple,
        spicy: r.dish.spicy,
        kcal: r.dish.kcal,
        ingredients: r.dish.ingredients,
      })),
    },
  };
}

function eventsPushRelax(trace, state, opts, text, chips) {
  if (!trace) return;
  trace.push({
    key: 'rank',
    title: '空集判定与放宽收益',
    summary: '没有同时满足硬条件的菜，跳过推荐值打分',
    detail: [
      '候选池为空，无法进入推荐值排序',
      opts.length
        ? `放宽收益：${opts.map((o) => `${o.label} 可多 ${o.gain} 道`).join('；')}`
        : '当前没有可放宽的预算/少油/主食项（忌口永不放宽）',
      '不返回「暂无结果」，而是给下一步动作',
    ],
    ms: null,
  });
  trace.push({
    key: 'deliver',
    title: '交付空集兜底',
    summary: opts[0] ? `建议「${opts[0].label}」(+${opts[0].gain} 道)` : '建议调整条件',
    detail: [
      `文案：${text}`,
      `可点选项：${chips.join(' / ')}`,
      `当前忌口仍保持：${getAvoidLabels(state).join('、') || '无'}`,
    ],
    ms: null,
  });
}

// 每个 query 的推荐都走同一条策略管线：硬闸过滤 → 候选预排 → 交给模型打推荐值（由 finalizeRanking 完成交付）
function prepareList(state, messages, meta, { prefix = '', echo = '', assumption = false, trace = null, rawQuery = '', intro = '' } = {}) {
  state.step = 'recommend';
  state.assumption = assumption;
  state.rankPages = null;
  state.rankPage = 0;
  state.pagingNoMore = false;
  const rec = getRecommendation(state);
  pushFilterTrace(trace, state, rec);

  if (!rec.ranked.length) {
    const opts = buildRelaxOptions(state.slots, {
      excludeIds: state.excludeIds || [],
      avoidLabels: getAvoidLabels(state),
      repeatMains: getRepeatMains(state),
    });
    const best = opts[0];
    const text = best
      ? `${prefix}按这些条件实在挑不出来了 😢 放宽「${best.label}」能多 ${best.gain} 道，要试试吗？`
      : `${prefix}按这些条件实在挑不出来了 😢 可以换个说法或去掉一些限制再试试。`;
    const chips = opts.slice(0, 3).map((o) => o.label);
    eventsPushRelax(trace, state, opts, text, chips);
    messages.push(
      msg('bot', text, {
        chips: chips.length ? [...new Set(chips)] : undefined,
        meta: meta || undefined,
        understood: echo || undefined,
      })
    );
    state.lastRecIds = [];
    state.lastListIds = [];
    return { pendingRank: null };
  }

  const { payload, candidates } = makeRankPayload(state, rec, rawQuery);
  return {
    pendingRank: {
      payload,
      candidates,
      meta,
      prefix,
      intro,
      echo,
      assumption,
      trace,
      placement: {
        totalDishes: DISHES.length,
        totalRemoved: rec.totalRemoved,
        poolSize: rec.ranked.length,
        excludedCount: rec.excludedCount,
        gates: rec.gates,
      },
    },
  };
}

// 收到模型推荐值后完成排序与交付；模型不可用时按本地候选名次折算推荐值兜底
export function finalizeRanking(result, rankResult) {
  const pending = result?.pendingRank;
  if (!pending) return { state: result.state, messages: result.messages || [] };
  const base = result.state;
  const state = {
    ...base,
    slots: { ...(base.slots || {}) },
    answered: { ...(base.answered || {}) },
    asked: { ...(base.asked || {}) },
    excludeIds: [...(base.excludeIds || [])],
    profile: {
      ...(base.profile || {}),
      cuisines: { ...(base.profile?.cuisines || {}) },
    },
  };
  const { candidates, meta, prefix, intro, echo, assumption, trace } = pending;
  const scores = Array.isArray(rankResult?.scores) ? rankResult.scores : [];
  const map = new Map(scores.map((s) => [s.id, s]));
  const usedLLM = rankResult?.source === 'llm' && map.size > 0;

  const scored = candidates.map((c) => {
    const model = map.get(c.dish.id);
    const modelValue = model ? Number(model.value) : NaN;
    const recommendValue = Number.isFinite(modelValue)
      ? Math.max(0, Math.min(100, Math.round(modelValue)))
      : Math.max(
          POLICY.ranking.fallbackValueMin,
          POLICY.ranking.fallbackValueBase - (c.rank - 1) * POLICY.ranking.fallbackValueStep
        );
    return {
      ...c,
      recommendValue,
      comment: usedLLM && model?.comment ? String(model.comment).slice(0, 30) : '',
    };
  });
  scored.sort((a, b) => b.recommendValue - a.recommendValue || a.rank - b.rank);

  const existingPages = Array.isArray(pending.appendPages) ? pending.appendPages : [];
  const existingCount = existingPages.reduce((n, p) => n + p.length, 0);
  const entries = scored.map((c, idx) => ({
    dishId: c.dish.id,
    reasons: c.reasons,
    base: c.base,
    recommendValue: c.recommendValue,
    comment: c.comment,
    rank: existingCount + idx + 1,
  }));
  const newPages = [];
  for (let i = 0; i < entries.length; i += POLICY.ranking.listSize) {
    newPages.push(entries.slice(i, i + POLICY.ranking.listSize));
  }
  const allPages = [...existingPages, ...newPages];
  const pageIndex = existingPages.length;
  state.rankPages = allPages;
  state.rankPage = pageIndex;
  state.pagingNoMore = false;

  const pageEntries = allPages[pageIndex] || [];
  const chosen = pageEntries
    .map((e) => {
      const dish = DISH_BY_ID[e.dishId];
      return dish
        ? {
            dish,
            reasons: e.reasons || [],
            base: e.base,
            recommendValue: e.recommendValue,
            comment: e.comment || '',
            rank: e.rank,
          }
        : null;
    })
    .filter(Boolean);
  const firstRank = chosen[0]?.rank ?? existingCount + 1;
  const lastRank = chosen[chosen.length - 1]?.rank ?? firstRank;

  const flavor = [];
  if (state.slots.lowCal) flavor.push('低卡');
  if (Array.isArray(state.slots.wantIngredients) && state.slots.wantIngredients.length) {
    flavor.push(...state.slots.wantIngredients);
  }
  if (state.slots.spicyLevel >= 2) flavor.push('够辣');
  else if (state.slots.spicyLevel === 1) flavor.push('微辣');

  let lead;
  if (intro) {
    lead = `${intro} 第 ${firstRank}–${lastRank} 名的 ${chosen.length} 家套餐给你 👇 `;
  } else if (prefix) {
    lead = `${prefix}第 ${firstRank}–${lastRank} 名也合适 👇 `;
  } else if (flavor.length) {
    lead = `按你想要的${flavor.join(' · ')}，挑了第 ${firstRank}–${lastRank} 名的 ${chosen.length} 家 👇 `;
  } else {
    lead = `给你挑了第 ${firstRank}–${lastRank} 名的 ${chosen.length} 家店，换着吃不重样 👇 `;
  }
  const text = `${lead}点「选这个」直接定；可以用「上一批 / 下一批」来回翻看排名前后的套餐。`;

  const messages = [];
  if (trace) {
    trace.push({
      key: 'rank',
      title: '推荐值与列表排序',
      summary: `推荐值${usedLLM ? '由模型给出' : '由本地兜底'}（${rankResult?.latencyMs || 0}ms）· 第 ${firstRank}–${lastRank} 名`,
      detail: [
        usedLLM
          ? '推荐值来源：AI 模型评估（deepseek-v4.1-flash-fast / /api/rank，0-100）'
          : '推荐值来源：本地兜底（模型不可用，按本地基础分名次折算 60-98）',
        `候选池：${candidates.length} 道套餐已通过全部硬约束，模型只对候选打分排序，不做过滤；按推荐值降序分成每批 ${POLICY.ranking.listSize} 个页面`,
        ...chosen.map(
          (it) =>
            `第 ${it.rank} 名：${it.dish.shop} · ${it.dish.combo?.name || it.dish.name} · ¥${it.dish.price} · 辣度 ${it.dish.spiceLabel || SPICE_LABELS[it.dish.spicy] || '不辣'} · 推荐值 ${it.recommendValue}${it.comment ? `（${it.comment}）` : ''}｜本地理由：${it.reasons
              .map((r) => `${r.label}${typeof r.delta === 'number' ? ` +${r.delta}` : ''}`)
              .join('；')}`
        ),
        `本地候选预排权重：菜系 ${W.cuisine} / 油度 ${W.oilBase}×(4-oil) / 预算 ${W.budgetMax} / 主食 ${W.staple} / 周末 ${W.weekendOil} / 收藏 ${W.favorite} / 店铺评分 ${W.shopRatingBase}×(rating-4) / 想吃食材 +35 / 辣度匹配 +25 / 低卡 +${W.lowCal}~${W.lowCalNear} / 随机 0~${W.randomMax}`,
        '硬过滤与理由保持本地可核验；推荐值只对已通过硬约束的候选重排',
      ],
      ms: rankResult?.latencyMs || null,
    });
    trace.push({
      key: 'deliver',
      title: '交付推荐列表',
      summary: `${chosen.length} 家店套餐 · 第 ${pageIndex + 1}/${allPages.length} 批（第 ${firstRank}–${lastRank} 名）`,
      detail: [
        `推荐列表：${chosen.map((it) => `${it.dish.shop}·${it.dish.combo?.name || it.dish.name}（推荐值 ${it.recommendValue}）`).join(' / ')}`,
        `排除明细：${DISHES.length} 道里排掉 ${pending.placement?.totalRemoved ?? 0} 道${(pending.placement?.gates || []).filter((g) => g.removed > 0).length ? `（${pending.placement.gates.filter((g) => g.removed > 0).map((g) => `${g.label} ${g.removed}`).join(' · ')}）` : ''}`,
        '交互：卡片内「选这个」直接写入餐次；「上一批 / 下一批」在本气泡内分页浏览，可通过排除/反馈重新排序',
        echo ? `槽位回显：${echo}` : null,
        assumption ? '假设：预算未回答，按默认 30 元推荐' : null,
      ].filter(Boolean),
      ms: null,
    });
  }

  messages.push(
    msg('bot', text, {
      dishItems: chosen,
      listMode: true,
      paging: { pageIndex, totalPages: allPages.length },
      placement: pending.placement,
      meta: meta || undefined,
      understood: echo || undefined,
    })
  );

  const ids = chosen.map((it) => it.dish.id);
  state.lastRecIds = ids;
  state.lastListIds = ids;
  state.lastDishId = ids[0];
  attachTrace(messages, trace);
  persist(state);
  return { state, messages };
}

function cloneStateForMutation(base) {
  return {
    ...base,
    slots: { ...(base.slots || {}) },
    answered: { ...(base.answered || {}) },
    asked: { ...(base.asked || {}) },
    excludeIds: [...(base.excludeIds || [])],
    profile: {
      ...(base.profile || {}),
      cuisines: { ...(base.profile?.cuisines || {}) },
    },
  };
}

function pageItemsFromEntries(entries) {
  return (entries || [])
    .map((e) => {
      const dish = DISH_BY_ID[e.dishId];
      return dish
        ? {
            dish,
            reasons: e.reasons || [],
            base: e.base,
            recommendValue: e.recommendValue,
            comment: e.comment || '',
            rank: e.rank,
          }
        : null;
    })
    .filter(Boolean);
}

function buildPageMessage(state, pageIndex, meta = null) {
  const pages = state.rankPages || [];
  if (pageIndex < 0 || pageIndex >= pages.length) return null;
  const items = pageItemsFromEntries(pages[pageIndex]);
  if (!items.length) return null;
  const rec = getRecommendation(state);
  const placement = {
    totalDishes: DISHES.length,
    totalRemoved: rec.totalRemoved,
    poolSize: rec.ranked.length,
    excludedCount: rec.excludedCount,
    gates: rec.gates,
  };
  const firstRank = items[0].rank;
  const lastRank = items[items.length - 1].rank;
  const text = `已切到第 ${pageIndex + 1}/${pages.length} 批：第 ${firstRank}–${lastRank} 名（按推荐值排名依次展示）👇 点「选这个」直接定；还能继续翻「上一批 / 下一批」。`;
  const trace = [
    {
      key: 'understand',
      title: '切换推荐批次',
      summary: `查看第 ${pageIndex + 1}/${pages.length} 批（第 ${firstRank}–${lastRank} 名）`,
      detail: [
        '复用本批推荐值排名队列，不重新打分',
        '上一批 / 下一批可来回切换，不会丢失已看过的批次',
      ],
      ms: null,
    },
    {
      key: 'rank',
      title: '推荐值与列表排序',
      summary: `按推荐值排名：第 ${firstRank}–${lastRank} 名`,
      detail: items.map(
        (it) =>
          `第 ${it.rank} 名：${it.dish.shop} · ${it.dish.combo?.name || it.dish.name} · ¥${it.dish.price} · 辣度 ${it.dish.spiceLabel || SPICE_LABELS[it.dish.spicy] || '不辣'} · 推荐值 ${it.recommendValue}${it.comment ? `（${it.comment}）` : ''}`
      ),
      ms: null,
    },
    {
      key: 'deliver',
      title: '交付推荐列表',
      summary: `${items.length} 家店套餐 · 第 ${pageIndex + 1}/${pages.length} 批`,
      detail: [
        `当前批次：${items.map((it) => `${it.dish.shop}·${it.dish.combo?.name || it.dish.name}（推荐值 ${it.recommendValue}）`).join(' / ')}`,
        '列表分页展示：上一批 / 下一批；选这个直接写入餐次',
      ],
      ms: null,
    },
  ];
  state.rankPage = pageIndex;
  const ids = items.map((it) => it.dish.id);
  state.lastRecIds = ids;
  state.lastListIds = ids;
  state.lastDishId = ids[0];
  return msg('bot', text, {
    dishItems: items,
    listMode: true,
    paging: { pageIndex, totalPages: pages.length },
    placement,
    trace,
    meta: { ...(meta || {}), source: 'refresh', latencyMs: 0 },
    chips: undefined,
  });
}

// 列表分页：在已有推荐值排名页之间切换（上一批 / 下一批）
export function renderRecommendationPage(prevState, pageIndex, meta = null) {
  const state = cloneStateForMutation(prevState);
  const message = buildPageMessage(state, pageIndex, meta);
  if (!message) return null;
  persist(state);
  return { state, messages: [message] };
}

// 已展示完当前评分批次时，继续对剩余候选调用模型评估下一批并追加页面
export function prepareNextPageBatch(prevState, meta = null) {
  const pages = prevState.rankPages || [];
  const usedIds = pages.flat().map((e) => e.dishId);
  const baseState = {
    ...cloneStateForMutation(prevState),
    excludeIds: [...new Set([...(prevState.excludeIds || []), ...usedIds])],
    rankPages: null,
    rankPage: 0,
  };
  const rec = getRecommendation(baseState);
  if (!rec.ranked.length) return { state: prevState, pendingRank: null, noMore: true };
  const { payload, candidates } = makeRankPayload(baseState, rec, '');
  const trace = [];
  pushFilterTrace(trace, baseState, rec);
  return {
    state: prevState,
    pendingRank: {
      payload,
      candidates,
      meta,
      prefix: '',
      intro: '',
      echo: '',
      assumption: false,
      trace,
      appendPages: pages,
      placement: {
        totalDishes: DISHES.length,
        totalRemoved: rec.totalRemoved,
        poolSize: rec.ranked.length,
        excludedCount: rec.excludedCount,
        gates: rec.gates,
      },
    },
  };
}

function finishTurn(state, messages, meta, opts = {}) {
  if (state.forceRecommend || state.skipClarify) {
    if (state.forceRecommend) {
      state.skipClarify = true;
      state.forceRecommend = false;
    }
    let assumption = false;
    if (!state.answered?.budget) {
      if (typeof state.slots.budget !== 'number' && state.slots.budget !== null) {
        state.slots.budget = POLICY.clarification.defaultBudget;
        assumption = true;
      }
      state.answered = { ...(state.answered || {}), budget: true };
    }
    if (state.slots.budget === undefined) state.slots.budget = null;
    return prepareList(state, messages, meta, { ...opts, assumption });
  }
  if (!state.answered?.avoid && !state.asked?.avoid) {
    ask(state, 'askAvoid', messages, meta, opts.echo, opts.trace);
    return { pendingRank: null };
  }
  if (!state.answered?.budget && !state.asked?.budget) {
    ask(state, 'askBudget', messages, meta, opts.echo, opts.trace);
    return { pendingRank: null };
  }
  let assumption = false;
  if (!state.answered?.budget) {
    state.answered = { ...(state.answered || {}), budget: true };
    if (typeof state.slots.budget !== 'number') {
      state.slots.budget = POLICY.clarification.defaultBudget;
      assumption = true;
    }
  }
  if (state.slots.budget === undefined) state.slots.budget = null;
  return prepareList(state, messages, meta, { ...opts, assumption });
}

function handleConfirm(state, messages, meta, trace) {
  const id = state.lastRecIds?.[0] || state.lastDishId;
  const dish = id ? DISH_BY_ID[id] : null;
  if (!dish) {
    if (trace) {
      trace.push({
        key: 'confirm',
        title: '确认写回',
        summary: '还没有推荐结果，无法确认',
        detail: ['提示用户先获取推荐，不写入餐次'],
        ms: null,
      });
    }
    messages.push(msg('bot', '好呀，先让我挑一道再确认吧～', { meta }));
    return state;
  }
  const history = loadHistory();
  const exists = history.some((h) => h.date === state.date && h.dishId === id);
  if (!exists) {
    history.push({
      date: state.date,
      dishId: dish.id,
      mainDish: dish.mainDish,
      name: dish.name,
      price: dish.price,
      cuisine: dish.cuisine,
      feedback: '就这个',
      ts: Date.now(),
    });
    saveHistory(history);
    const profile = {
      ...(state.profile || {}),
      favorites: [...(state.profile?.favorites || [])],
      cuisines: { ...(state.profile?.cuisines || {}) },
    };
    profile.cuisines[dish.cuisine] = (profile.cuisines[dish.cuisine] || 0) + 1;
    if (!profile.favorites.includes(dish.id)) profile.favorites.push(dish.id);
    state.profile = profile;
    saveProfile(profile);
    state.lastDishId = dish.id;
    state.lastRecIds = [dish.id];
    state.lastListIds = [];
    state.rankPages = null;
    state.rankPage = 0;
    state.pagingNoMore = false;
    if (trace) {
      trace.push({
        key: 'confirm',
        title: '反馈写回（就这个）',
        summary: `写入餐次：${comboTitle(dish)}（主菜：${dish.mainDish}）`,
        detail: [
          `套餐搭配：${(dish.combo?.includes || [dish.name]).join(' + ')}`,
          `幂等键：date=${state.date} + dishId=${dish.id}`,
          `明日主菜避重将排除：${dish.mainDish}`,
          `长期画像：菜系「${dish.cuisine}」计数 +1（当前 ${profile.cuisines[dish.cuisine]}）；收藏 ${dish.id}`,
          `餐次历史共 ${history.length} 条，存 localStorage`,
        ],
        ms: null,
      });
    }
    messages.push(
      msg('bot', `记下了：${comboTitle(dish)}。明天会避开同主菜（${dish.mainDish}），给你换一道～`, {
        meta,
      })
    );
  } else {
    state.lastRecIds = [dish.id];
    state.lastListIds = [];
    state.rankPages = null;
    state.rankPage = 0;
    state.pagingNoMore = false;
    if (trace) {
      trace.push({
        key: 'confirm',
        title: '反馈写回（就这个）',
        summary: `幂等命中：今日已记录「${comboTitle(dish)}」`,
        detail: ['同一 date + dishId 已存在，不重复写餐次'],
        ms: null,
      });
    }
    messages.push(msg('bot', `已经记下「${comboTitle(dish)}」了，明天换一道～`, { meta }));
  }
  return state;
}

function handleNegative(state, parsed, messages, meta, trace) {
  const id = state.lastRecIds?.[0] || state.lastDishId;
  const dish = id ? DISH_BY_ID[id] : null;
  const fb = parsed.feedback;

  // 换一道 / 换一批：按推荐值排名翻到下一批；翻完当前批次后再评估剩余候选
  if (fb === '换一道') {
    const pages = Array.isArray(state.rankPages) ? state.rankPages : [];
    if (pages.length) {
      const nextPage = (state.rankPage || 0) + 1;
      if (nextPage < pages.length) {
        const pageMsg = buildPageMessage(state, nextPage, meta);
        if (pageMsg) {
          messages.push(pageMsg);
          return { pendingRank: null, pageHandled: true };
        }
      }
      return prepareNextPageBatch(state, meta);
    }
    const shown =
      state.lastListIds && state.lastListIds.length ? state.lastListIds : id ? [id] : [];
    state.excludeIds = [...new Set([...(state.excludeIds || []), ...shown])];
    const shownNames = shown.map((x) => (DISH_BY_ID[x] ? comboTitle(DISH_BY_ID[x]) : '')).filter(Boolean);
    if (trace) {
      trace.push({
        key: 'feedback',
        title: '反馈处理（换一道）',
        summary: shown.length
          ? `将 ${shown.length} 家已展示套餐加入当日排除集：${shownNames.join('、')}`
          : '无已展示套餐，直接重排',
        detail: [
          `当日排除集：${(state.excludeIds || []).length} 道`,
          '换一道只做当日排除，不改长期画像',
          '随后全量重跑五道硬闸 + 本地候选预排 + 模型推荐值，展示下一组 3 家店套餐',
        ],
        ms: null,
      });
    }
    const prefix = shown.length > 1 ? '好，换一批。' : '好，换一道。';
    return prepareList(state, messages, meta, { prefix, trace });
  }

  if (dish) {
    state.excludeIds = [...new Set([...(state.excludeIds || []), dish.id])];
    if (['偏油', '偏贵', '不合适'].includes(fb)) {
      state.badcases = [
        ...(state.badcases || []),
        { dishId: dish.id, label: fb, date: state.date, ts: Date.now() },
      ];
    }
  }
  if (trace) {
    trace.push({
      key: 'feedback',
      title: `反馈处理（${fb}）`,
      summary: `${dish ? `${comboTitle(dish)} 加入当日排除集` : '无当前套餐，直接重排'}${['偏油', '偏贵', '不合适'].includes(fb) ? ` · 记录 badcase「${fb}」` : ''}`,
      detail: [
        `当日排除集：${(state.excludeIds || []).length} 道`,
        '吐槽写入 badcase 标签，供后续人工回流；不改长期画像',
        '重跑五道硬闸 + 本地预排 + 模型推荐值，继续展示推荐列表',
      ],
      ms: null,
    });
  }
  const prefix =
    fb === '偏油'
      ? '记下了，这道偏油，换一道更清爽的。'
      : fb === '偏贵'
      ? '记下了，这道偏贵，换一道更划算的。'
      : '好，这道排除，换一道。';
  return prepareList(state, messages, meta, { prefix, trace });
}

function handleRelax(state, key, messages, meta, trace) {
  let prefix = '好，重新挑。';
  let detailText = '';
  if (key === '预算') {
    state.slots.budget = null;
    state.answered = { ...(state.answered || {}), budget: true };
    prefix = '好，本轮预算不限，重新挑。';
    detailText = '本轮预算设为不限（不写长期画像）';
  } else if (key === '少油') {
    state.slots.lightOil = false;
    prefix = '好，本轮先不管少油，重新挑。';
    detailText = '本轮关闭少油少炸硬闸（不写长期画像）';
  } else if (key === '主食') {
    state.slots.needStaple = false;
    prefix = '好，本轮去掉主食要求，重新挑。';
    detailText = '本轮关闭要有主食硬闸（不写长期画像）';
  }
  if (trace) {
    trace.push({
      key: 'relax',
      title: `接受放宽（${key}）`,
      summary: detailText,
      detail: ['放宽只影响本轮会话', '忌口不在可放宽范围内，永不妥协', '随后重跑硬闸 + 候选预排 + 模型推荐值'],
      ms: null,
    });
  }
  return prepareList(state, messages, meta, { prefix, trace });
}

export function boot() {
  const state = createInitialState();
  const messages = [msg('bot', GREETING, { hero: true })];
  let pendingRank = null;
  // 开屏只留一句「中午想吃啥」，不预设问题/选项；等用户先开口再总结偏好
  if (state.answered?.avoid && state.answered?.budget) {
    const prep = prepareList(state, messages, null, { trace: [] });
    pendingRank = prep.pendingRank;
  } else {
    state.step = 'askAvoid';
    state.asked = { avoid: false, budget: false };
  }
  if (!pendingRank) persist(state);
  return { state, messages, pendingRank };
}

export function resetAll() {
  clearAllMemory();
  const state = createFreshState(loadProfile(), todayStr());
  state.step = 'askAvoid';
  state.asked = { avoid: false, budget: false };
  const messages = [msg('bot', GREETING, { hero: true })];
  persist(state);
  return { state, messages };
}

export function respond(prevState, rawText, aiResult = null, metaExtra = {}) {
  const rule = aiResult ? null : parseRuleInterpretation(rawText, prevState);
  const parsed = mergeParsed(aiResult, rule);
  const meta = {
    source: metaExtra.source || (aiResult ? 'llm' : 'rules'),
    latencyMs: Math.round(metaExtra.latencyMs ?? aiResult?._latencyMs ?? 0),
    confidence: parsed.confidence ?? null,
  };
  const sourceLabel = meta.source === 'refresh' ? '列表刷新' : aiResult ? 'AI 解析' : '规则兜底';
  const trace = [];
  const slotKeys = Object.keys(parsed.slots || {});
  const slotCount = slotKeys.filter((k) => parsed.slots[k] !== undefined && parsed.slots[k] !== false).length;
  trace.push({
    key: 'understand',
    title: '意图识别与槽位抽取',
    summary: `${sourceLabel} · ${meta.latencyMs}ms · 意图 ${parsed.intent}${slotCount ? ` · 抽到 ${slotCount} 项槽位` : ' · 无槽位增量'}`,
    detail: [
      meta.source === 'refresh'
        ? '操作来源：卡片内部「换一批」（复用当前条件，排除上一组后重排）'
        : `用户输入："${String(rawText).slice(0, 80)}"`,
      meta.source === 'refresh'
        ? '解析来源：本地状态机直接处理（UI 操作）'
        : `解析来源：${aiResult ? 'AI 解析（deepseek-v4.1-flash-fast，经服务端 /api/interpret）' : '规则兜底（模型不可用 / 超时 / 输出非法）'}`,
      `意图：${parsed.intent}（置信度 ${parsed.confidence ?? '—'}）`,
      parsed.feedback ? `反馈动作：${parsed.feedback}` : null,
      parsed.relax ? `放宽动作：${parsed.relax}` : null,
      parsed.reply ? `闲聊回复：${parsed.reply}` : null,
      slotKeys.length ? `槽位增量：${JSON.stringify(parsed.slots)}` : '本轮没有抽取到槽位增量',
    ].filter(Boolean),
    ms: meta.latencyMs || null,
  });

  const historySnap = loadHistory();
  const todayMealsSnap = historySnap.filter((m) => m.date === prevState.date);
  const yMainSnap = historySnap.filter((m) => m.date === yesterdayStr(prevState.date)).map((m) => m.mainDish);
  const repeatSnap = [...getRepeatMains(prevState)];
  const profileSnap = prevState.profile || loadProfile();
  trace.push({
    key: 'memory',
    title: '读取上下文与记忆',
    summary: `画像：${profileSnap.avoid?.length ? `忌 ${profileSnap.avoid.join('、')}` : '忌口未记录'} · 预算 ${typeof profileSnap.budget === 'number' ? `≤¥${profileSnap.budget}` : '未记录'} · 昨日主菜 ${yMainSnap.length ? yMainSnap.join('、') : '无'}`,
    detail: [
      `当前步骤：${prevState.step}；已问：${Object.entries(prevState.asked || {}).filter(([, v]) => v).map(([k]) => k).join('/') || '无'}；已回答：${Object.entries(prevState.answered || {}).filter(([, v]) => v).map(([k]) => k).join('/') || '无'}`,
      `会话槽位：${JSON.stringify(prevState.slots || {})}`,
      `长期画像：忌口 ${JSON.stringify(profileSnap.avoid || [])}；预算 ${profileSnap.budget ?? '未设'}；少油 ${Boolean(profileSnap.lightOil)}；主食 ${Boolean(profileSnap.needStaple)}；菜系计数 ${JSON.stringify(profileSnap.cuisines || {})}`,
      `今日已吃：${todayMealsSnap.map((m) => m.name || m.mainDish).join('、') || '无'}；昨日主菜：${yMainSnap.join('、') || '无'}；避重集合：${repeatSnap.join('、') || '无'}`,
    ],
    ms: null,
  });

  let state = {
    ...prevState,
    slots: { ...(prevState.slots || {}) },
    answered: { ...(prevState.answered || {}) },
    asked: { ...(prevState.asked || {}) },
    excludeIds: [...(prevState.excludeIds || [])],
    profile: {
      ...(prevState.profile || loadProfile()),
      cuisines: { ...(prevState.profile?.cuisines || {}) },
    },
  };
  const messages = [];
  let pendingRank = null;

  if (parsed.relax) {
    const out = handleRelax(state, parsed.relax, messages, meta, trace);
    pendingRank = out?.pendingRank || null;
  } else if (parsed.feedback === '就这个') {
    handleConfirm(state, messages, meta, trace);
  } else if (['换一道', '偏油', '偏贵', '不合适'].includes(parsed.feedback)) {
    const out = handleNegative(state, parsed, messages, meta, trace);
    pendingRank = out?.pendingRank || null;
  } else if (parsed.intent === 'smalltalk') {
    trace.push({
      key: 'deliver',
      title: '闲聊响应',
      summary: '意图 smalltalk：不抽槽位、不进入推荐',
      detail: [
        `回复：${parsed.reply || '我在的，直接说想吃什么就行～'}`,
        state.step === 'askAvoid' || state.step === 'askBudget'
          ? `保持当前追问：${QUESTIONS[state.step].text}`
          : '保持当前状态与已有推荐',
      ],
      ms: null,
    });
    messages.push(msg('bot', parsed.reply || '我在的，直接说想吃什么就行～', { meta }));
    if (state.step === 'askAvoid' || state.step === 'askBudget') {
      const q = QUESTIONS[state.step];
      messages.push(msg('bot', q.text, { chips: q.chips }));
    }
  } else {
    const applied = applyBareSlots(state, parsed);
    trace.push({
      key: 'decide',
      title: '需求写回与下一动作',
      summary: applied.changes.length ? applied.changes.join('；') : '本轮没有需要写回的槽位',
      detail: [
        `长期画像：${applied.profileChanged ? '已更新并写入 localStorage' : '未修改'}`,
        `合并后槽位：${JSON.stringify(state.slots)}`,
        `回答状态：${JSON.stringify(state.answered)}`,
      ],
      ms: null,
    });
    const echo = formatUnderstood({ ...state.slots, avoid: getAvoidLabels(state) });
    const out = finishTurn(state, messages, meta, {
      echo,
      trace,
      rawQuery: rawText,
      intro: parsed.reply || '',
    });
    pendingRank = out?.pendingRank || null;
  }

  if (!pendingRank) {
    if (messages.length && !messages[0].trace) attachTrace(messages, trace);
    persist(state);
  }
  return { state, messages, pendingRank };
}

// 查看历史日期时使用的初始 state（不写入当日存储）
export function createDateState(date = todayStr()) {
  return createFreshState(loadProfile(), date);
}

// 在「个性化口味」面板里手动编辑偏好：同时写回长期画像、当前会话槽位、当日状态
export function applyManualPreferences(prevState, prefs = {}) {
  const profile = {
    ...(prevState.profile || loadProfile()),
    avoid: [...new Set(prefs.avoid || [])],
    avoidDeclared: true,
    budget: typeof prefs.budget === 'number' ? prefs.budget : null,
    lightOil: Boolean(prefs.lightOil),
    needStaple: Boolean(prefs.needStaple),
    preferredCuisine: prefs.cuisine || null,
    cuisines: { ...(prevState.profile?.cuisines || {}) },
    favorites: [...(prevState.profile?.favorites || [])],
  };
  saveProfile(profile);
  const state = {
    ...prevState,
    slots: {
      ...(prevState.slots || {}),
      avoid: [...profile.avoid],
      budget: typeof prefs.budget === 'number' ? prefs.budget : null,
      lightOil: profile.lightOil,
      needStaple: profile.needStaple,
      cuisine: prefs.cuisine || null,
    },
    answered: { ...(prevState.answered || {}), avoid: true, budget: true },
    rankPages: null,
    rankPage: 0,
    pagingNoMore: false,
    profile,
  };
  persist(state);
  return state;
}

// 用户在推荐列表里点「选这个」：UI 直接事件，不走模型解析，直接写回餐次
export function selectDish(prevState, dishId) {
  const dish = DISH_BY_ID[dishId];
  if (!dish) return { state: prevState, messages: [] };
  const trace = [
    {
      key: 'understand',
      title: '从推荐列表选菜',
      summary: `点击「选这个」：${dish.name} · ¥${dish.price}`,
      detail: [
        '选择来源：推荐列表卡片按钮（UI 直接事件，无需模型解析）',
        `菜品：${dish.name}（${dish.id}）｜${dish.shop}｜${dish.cuisine}｜¥${dish.price}｜油度 ${dish.oil}/3｜辣度 ${dish.spicy}`,
        `主菜：${dish.mainDish}`,
      ],
      ms: null,
    },
    {
      key: 'memory',
      title: '读取上下文与记忆',
      summary: `画像：${prevState.profile?.avoid?.length ? `忌 ${prevState.profile.avoid.join('、')}` : '忌口未记录'} · 预算 ${typeof prevState.profile?.budget === 'number' ? `≤¥${prevState.profile.budget}` : '未记录'}`,
      detail: [
        `候选列表：${(prevState.lastListIds || []).map((x) => DISH_BY_ID[x]?.name).filter(Boolean).join(' / ') || dish.name}`,
        `长期画像：忌口 ${JSON.stringify(prevState.profile?.avoid || [])}；收藏 ${JSON.stringify(prevState.profile?.favorites || [])}`,
      ],
      ms: null,
    },
  ];
  const state = {
    ...prevState,
    slots: { ...(prevState.slots || {}) },
    answered: { ...(prevState.answered || {}) },
    asked: { ...(prevState.asked || {}) },
    excludeIds: [...(prevState.excludeIds || [])],
    lastRecIds: [dish.id],
    lastDishId: dish.id,
    lastListIds: [],
    profile: {
      ...(prevState.profile || loadProfile()),
      cuisines: { ...(prevState.profile?.cuisines || {}) },
    },
  };
  const messages = [];
  const meta = { source: 'ui', latencyMs: 0, confidence: null };
  handleConfirm(state, messages, meta, trace);
  attachTrace(messages, trace);
  persist(state);
  return { state, messages };
}

// 记忆可视化面板的数据汇总
export function buildMemorySummary(state) {
  const history = loadHistory();
  const profile = state.profile || loadProfile();
  const meals = history.filter((h) => h && h.dishId);
  const days = new Set(meals.map((m) => m.date));
  const avgPrice = meals.length
    ? Math.round(meals.reduce((sum, m) => sum + (m.price || 0), 0) / meals.length)
    : 0;

  const cuisineCounts = {};
  meals.forEach((m) => {
    if (m.cuisine) cuisineCounts[m.cuisine] = (cuisineCounts[m.cuisine] || 0) + 1;
  });
  const cuisineBars = Object.entries(cuisineCounts)
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => ({ name, count }));

  const topCuisines = Object.entries(profile.cuisines || {})
    .filter(([, n]) => n >= POLICY.memory.cuisinePrefThreshold)
    .sort((a, b) => b[1] - a[1]);

  const constraints = [];
  if (profile.avoid?.length) constraints.push(`忌 ${profile.avoid.join('、')}`);
  if (typeof profile.budget === 'number') constraints.push(`预算≤${profile.budget}`);
  if (profile.lightOil) constraints.push('少油少炸');
  if (profile.needStaple) constraints.push('要有主食');
  if (profile.preferredCuisine) constraints.push(`偏好 ${profile.preferredCuisine}`);
  topCuisines.forEach(([c, n]) => constraints.push(`偏好 ${c}×${n}`));

  const today = state.date || todayStr();
  const week = [];
  for (let i = 6; i >= 0; i--) {
    const ds = addDays(today, -i);
    const [y, m, d] = ds.split('-').map(Number);
    const wd = new Date(y, m - 1, d).getDay();
    const meal = [...meals].reverse().find((x) => x.date === ds);
    week.push({
      date: ds,
      label: `${m}/${d}`,
      weekday: ['日', '一', '二', '三', '四', '五', '六'][wd],
      rest: wd === 0 || wd === 6,
      today: i === 0,
      mealName: meal?.name || meal?.mainDish || null,
    });
  }

  const repeatMap = {};
  meals.forEach((m) => {
    const k = m.mainDish || m.name;
    if (k) repeatMap[k] = (repeatMap[k] || 0) + 1;
  });
  const repeats = Object.entries(repeatMap)
    .filter(([, n]) => n >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([name, count]) => ({ name, count }));

  const longTermCount =
    (profile.avoid?.length || 0) +
    (typeof profile.budget === 'number' ? 1 : 0) +
    (profile.lightOil ? 1 : 0) +
    (profile.needStaple ? 1 : 0) +
    (topCuisines.length ? 1 : 0);

  return {
    days: days.size,
    meals: meals.length,
    avgPrice,
    cuisineBars,
    constraints,
    week,
    repeats,
    badgeCount: longTermCount + meals.length,
  };
}

// 面向用户的需求清单：把当前生效的硬约束/软偏好/流程约束逐条摆出来
export function buildRequirementList(state) {
  const slots = state.slots || {};
  const profile = state.profile || {};
  const answered = state.answered || {};
  const avoid = [...new Set([...(profile.avoid || []), ...(slots.avoid || [])])];
  const repeatCount = getRepeatMains(state).size;
  const hasBudget = typeof slots.budget === 'number';

  const items = [
    {
      key: 'avoid',
      label: '忌口',
      value: answered.avoid ? (avoid.length ? avoid.join('、') : '无忌口') : '待确认',
      done: Boolean(answered.avoid),
      sources: ['你说的', '长期记忆'],
    },
    {
      key: 'budget',
      label: '预算',
      value: hasBudget ? `≤¥${slots.budget}` : answered.budget ? '不限' : '待确认',
      done: Boolean(answered.budget) || hasBudget,
      sources: ['你说的', '长期记忆'],
    },
    { key: 'lightOil', label: '少油少炸', value: slots.lightOil ? '要' : '不限', done: true },
    { key: 'staple', label: '要有主食', value: slots.needStaple ? '要' : '不限', done: true },
    { key: 'cuisine', label: '菜系', value: slots.cuisine || '不限', done: true },
    {
      key: 'taste',
      label: '口味偏好',
      value:
        [
          typeof slots.spicyLevel === 'number' && slots.spicyLevel > 0
            ? `想要${SPICE_LABELS[slots.spicyLevel] || '辣'}`
            : null,
          (slots.wantIngredients || []).length
            ? `想吃 ${slots.wantIngredients.join('、')}`
            : null,
          slots.lowCal ? '低卡优先' : null,
        ]
          .filter(Boolean)
          .join(' · ') || '不限',
      done: true,
    },
    {
      key: 'repeat',
      label: '不重复',
      value: repeatCount ? `已避开 ${repeatCount} 道` : '开启',
      done: true,
    },
  ];

  return {
    items,
    excludeCount: (state.excludeIds || []).length,
  };
}
