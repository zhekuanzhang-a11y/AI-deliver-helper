// 上下文工程：把「用户这一句话 + 会话/画像/日期/历史」组装成 LLM 可判定的结构化解析请求。
// LLM 只负责 S2 意图识别 + S3 槽位抽取；推荐、过滤、打分、文案模板全部留在本地规则引擎。

export const CUISINES = ['川菜', '湘菜', '粤菜', '面食', '西北', '日料', '轻食', '家常', '快餐'];

export const AVOID_LABELS = {
  花生: ['花生'],
  香菜: ['香菜'],
  牛肉: ['牛肉', '牛腩', '肥牛', '牛排'],
  虾蟹海鲜: ['虾', '蟹', '鱼', '三文鱼', '海鲜', '鱿鱼', '贝'],
  动物内脏: ['肝', '肚', '肠', '腰', '心', '肺'],
  鸡蛋: ['鸡蛋', '蛋'],
  辣椒麻辣: ['辣', '辣椒', '剁椒', '花椒', '麻辣'],
  葱姜蒜: ['葱', '姜', '蒜'],
  羊肉: ['羊肉'],
  猪肉: ['猪肉', '五花肉', '排骨', '猪排', '瘦肉', '肉丝', '肉末', '猪脚', '卤肉'],
};

const OUTPUT_SCHEMA = `{
  "intent": "order | modify | feedback | smalltalk",
  "confidence": 0.0,
  "slots": {
    "cuisine": "菜系枚举之一",
    "spicyLevel": 0,
    "wantIngredients": ["想吃的食材"],
    "avoidLabels": ["忌口标签"],
    "avoidMentioned": false,
    "avoidClear": false,
    "defer": false,
    "proceed": false,
    "budget": 0,
    "budgetUnlimited": false,
    "lightOil": false,
    "needStaple": false,
    "avoidRepeat": false,
    "lowCal": false,
    "anotherBatch": false
  },
  "feedback": "就这个 | 换一道 | 偏油 | 偏贵 | 不合适",
  "relax": "预算 | 少油 | 主食",
  "reply": "给用户的简短自然回应（≤35字，可为 null，闲聊必须给）"
}`;

const FEW_SHOTS = [
  {
    context: { step: 'askAvoid', slots: {}, profile: { avoid: [] } },
    query: '别太油，不吃花生，30 以内',
    output: {
      intent: 'order',
      confidence: 0.98,
      slots: { avoidMentioned: true, avoidLabels: ['花生'], budget: 30, lightOil: true },
      feedback: null,
      relax: null,
      reply: null,
    },
  },
  {
    context: { step: 'askAvoid', slots: {}, profile: { avoid: [] } },
    query: '随便，你帮我定',
    output: {
      intent: 'order',
      confidence: 0.9,
      slots: { avoidMentioned: true, avoidLabels: [], defer: true },
      feedback: null,
      relax: null,
      reply: null,
    },
  },
  {
    context: { step: 'askAvoid', slots: { avoid: ['香菜'] } },
    query: '无忌口',
    output: {
      intent: 'order',
      confidence: 0.97,
      slots: { avoidMentioned: true, avoidLabels: [], avoidClear: true },
      feedback: null,
      relax: null,
      reply: null,
    },
  },
  {
    context: { step: 'askBudget', slots: {} },
    query: '20元以内',
    output: {
      intent: 'order',
      confidence: 0.98,
      slots: { budget: 20 },
      feedback: null,
      relax: null,
      reply: null,
    },
  },
  {
    context: { step: 'askBudget', slots: {} },
    query: '不限',
    output: {
      intent: 'order',
      confidence: 0.95,
      slots: { budgetUnlimited: true, defer: true },
      feedback: null,
      relax: null,
      reply: null,
    },
  },
  {
    context: { step: 'recommend' },
    query: '换一道',
    output: {
      intent: 'feedback',
      confidence: 0.99,
      slots: {},
      feedback: '换一道',
      relax: null,
      reply: null,
    },
  },
  {
    context: { step: 'recommend' },
    query: '放宽预算',
    output: {
      intent: 'feedback',
      confidence: 0.98,
      slots: {},
      feedback: null,
      relax: '预算',
      reply: null,
    },
  },
  {
    context: { step: 'askAvoid' },
    query: '我想吃一些比较辣的牛肉，30以内',
    output: {
      intent: 'order',
      confidence: 0.97,
      slots: { spicyLevel: 2, wantIngredients: ['牛肉'], budget: 30 },
      feedback: null,
      relax: null,
      reply: null,
    },
  },
  {
    context: { step: 'recommend', slots: { avoid: ['辣椒麻辣'], budget: 30 } },
    query: '另外推荐给我一批低卡的食物',
    output: {
      intent: 'modify',
      confidence: 0.96,
      slots: { lowCal: true, anotherBatch: true },
      feedback: null,
      relax: null,
      reply: '好嘞，给你换一批更轻负担的低卡套餐～',
    },
  },
  {
    context: { step: 'askAvoid' },
    query: '香菜免了，别放葱',
    output: {
      intent: 'modify',
      confidence: 0.95,
      slots: { avoidMentioned: true, avoidLabels: ['香菜', '葱姜蒜'] },
      feedback: null,
      relax: null,
      reply: null,
    },
  },
  {
    context: { step: 'recommend' },
    query: '这个太油了',
    output: {
      intent: 'feedback',
      confidence: 0.96,
      slots: {},
      feedback: '偏油',
      relax: null,
      reply: null,
    },
  },
  {
    context: { step: 'recommend' },
    query: '就这个了',
    output: {
      intent: 'feedback',
      confidence: 0.99,
      slots: {},
      feedback: '就这个',
      relax: null,
      reply: null,
    },
  },
  {
    context: { step: 'askAvoid' },
    query: '你好呀',
    output: {
      intent: 'smalltalk',
      confidence: 0.95,
      slots: {},
      feedback: null,
      relax: null,
      reply: '你好呀！说一句想吃什么，我来帮你挑。',
    },
  },
];

const SYSTEM_PROMPT = `你是外卖「午饭助手」的语义解析器，只负责 S2 意图识别 + S3 槽位填充。你不负责推荐菜品，也不写推荐理由。

# 任务
所有用户输入（包括按钮式短句："换一道"、"就这个了"、"20元以内"、"无忌口"、"不限"、"太油了"、"放宽预算"）都由你解析成严格 JSON，不要依赖外部关键词规则。用户可能在回答追问、补充条件、改条件、反馈或闲聊。
- 点餐/改条件：抽取用户本轮明确说出的槽位增量（不要重复 context.slots 里已有的值）。
- 反馈 feedback：换一道、偏油、偏贵、不合适、就这个。用户点「换一道/换一批/再换几道/看看别的/不想要这道」→ feedback="换一道"；「太油/有点腻」→ "偏油"；「太贵」→ "偏贵"；「不合适/没胃口」→ "不合适"；「就这个/就吃这个/好吃/定了」→ "就这个"。
- 放宽 relax：用户接受放宽条件时返回 "预算" | "少油" | "主食"（「放宽预算/预算不限」→ 预算；「放宽少油/不用少油」→ 少油；「去掉主食要求」→ 主食）。
- 闲聊：给一句不超过 30 字的 reply，不抽槽位。
- reply（个性化回应）：给用户的简短自然回应，不超过 35 字，口语化、像朋友推荐，可结合用户本轮条件/食材/辣度/预算/低卡；点餐或改条件时应尽量给一句有人情味、不套模板的开场（可为 null，客户端会兜底）；闲聊必须给 reply；反馈/放宽可为 null。不要使用「作为 AI」「很高兴为您服务」等套话。
- 低卡偏好 lowCal：「低卡/低热量/低卡路里/热量低/减脂」→ lowCal=true（优先 ≤500 千卡的套餐）。
- 另推一批 anotherBatch：「另外推荐/再推荐一批/再来一批/别的/其他的/换个口味」结合新条件一起返回 anotherBatch=true（保留已有条件、排除上一组再推一批；不要因此单独返回 feedback）。
- 不确定就降低 confidence，不要编造。

# 槽位词典
菜系 cuisine 只能取：${CUISINES.join(' / ')}。
忌口 avoidLabels 只能取这些标签：
${Object.entries(AVOID_LABELS).map(([k, v]) => `${k}（${v.join('、')}）`).join('；')}。
忌口判定口径：只认「否定词 + 食材词」窗口，如「不吃香菜」「香菜免了」「别放葱」；「花生炖猪蹄」没有否定词，不是忌口。说「不吃辣/不要辣/不辣」→ 辣椒麻辣；「不能吃猪肉/不要五花肉」→ 猪肉。
- 「无忌口/没有忌口/不忌口/现在啥都吃」→ avoidMentioned=true, avoidLabels=[], avoidClear=true（清空之前记住的忌口）。
- 只是说出新的忌口食材（如「不吃花生」「香菜免了」）→ avoidMentioned=true, avoidLabels=[...]（不要 avoidClear）。
- 回答追问但表示「随便/都行/你定/无所谓/不挑」→ defer=true（客户端只推进本轮，不写入长期偏好）。
- 在忌口追问阶段回答「没有/没有的/没忌口/没有啊」→ avoidMentioned=true, avoidLabels=[], avoidClear=true（等同于无忌口）。
- 用户说「直接推荐/按条件推荐/先给我推荐/直接给推荐/不用问了/别问了」→ proceed=true（跳过剩余追问，直接按当前已有条件推荐，不要编造槽位）。
预算 budget：单位元，是上限语义；「30 以内/不超过 30/预算 30/三十」都解析为 30；「别太贵」解析为 22；中文数字必须换算成阿拉伯数字。「不限/随便/无所谓」→ budgetUnlimited=true。
少油少炸 lightOil：「少油/少盐/少炸/清淡/别太油/低脂/健康点」→ true；「不用少油/今天想吃重口/油一点也行」→ false。
要有主食 needStaple：「要有主食/吃饱/米饭/吃面」→ true；「不要主食/低碳」→ false。
避免重复 avoidRepeat：「不想连着吃/别重复/不想吃昨天那个」→ true。
菜名里的食材不算忌口。口味偏好与菜系分开处理：
- 辣度偏好 spicyLevel（0 不辣、1 微辣、2 中辣/比较辣、3 特辣/很辣）：用户说「想吃辣/比较辣/辣的」→ 2，「很辣/特辣/重辣」→ 3，「微辣」→ 1；这是口味偏好不是忌口（只有「不吃辣/不要辣/不辣」才放入 avoidLabels: ["辣椒麻辣"]）。
- 想吃食材 wantIngredients：用户明确想吃某食材（如「比较辣的牛肉」→ spicyLevel=2, wantIngredients=["牛肉"]；「想吃鸡肉」→ ["鸡肉"]），只填 1-3 个食材词。
- 菜系 cuisine 只在用户明确说出菜系名（川菜/湘菜/粤菜/面食/西北/日料/轻食/家常/快餐）时填写；不要因为想吃辣或某种食材就推断菜系。
无效闲聊不要抽任何槽位。

# 输出 schema（只输出 JSON，不要 markdown、不要解释）
${OUTPUT_SCHEMA}
说明：未提及的 slots 字段直接省略；feedback/relax/reply 没命中时填 null。context.step 为 recommend 时才可能出现 feedback；context.step 为 askAvoid/askBudget 时用户是在回答问题，一般不要返回 feedback。

# 当前上下文
${'{context}'}

# 最近对话
${'{history}'}

# 示例
`;

export function buildMessages(payload) {
  const { query, context } = payload || {};
  const history = context?.recentMessages || [];
  const messages = [
    {
      role: 'system',
      content: SYSTEM_PROMPT
        .replace('{context}', JSON.stringify(context || {}, null, 2))
        .replace('{history}', JSON.stringify(history, null, 2)),
    },
  ];

  // 少样本：同一套 system，context/query 用 JSON 对齐，降低格式漂移。
  for (const ex of FEW_SHOTS) {
    messages.push({
      role: 'user',
      content: JSON.stringify({ context: ex.context, history: [], query: ex.query }),
    });
    messages.push({ role: 'assistant', content: JSON.stringify(ex.output) });
  }

  messages.push({
    role: 'user',
    content: JSON.stringify({ context: context || {}, history, query: query || '' }),
  });
  return messages;
}

const RANK_SYSTEM_PROMPT = `你是外卖「午饭助手」的推荐官。候选套餐已经通过全部硬约束过滤（忌口、预算、少油、主食、主菜避重），你不需要重新过滤，只负责给每个候选打一个 0-100 的「推荐值」。

# 评分要求
- 综合用户当前需求、长期偏好、时间场景（工作日/休息日）与套餐搭配的真实感打分；越贴合用户当前想吃法与偏好的越高。
- 店铺评分 rating（满分 5）是重要参考：同等条件下优先评分更高的门店；分数要有区分度，不要全部同分，建议集中在 60-99 区间。
- 尊重用户本轮口味偏好：context.requirements 中的 spicyLevel（0-3）、wantIngredients 与 lowCal 是软偏好，优先给匹配辣度/食材/低卡的套餐更高推荐值；lowCal=true 时优先 ≤500 千卡、其次 ≤600 千卡的套餐；菜系不是硬约束。
- 在分数接近时，优先不同门店/不同菜系，避免推荐列表全是同店同菜系。
- 必须且只能给候选列表中出现的 id 打分，不要编造新菜品。
- 可以为每道菜写一句不超过 20 字的推荐理由 comment（只写口味/搭配建议，不要重复硬约束字段）。

# 输出 JSON（只输出 JSON，不要 markdown、不要解释）
{"scores":[{"id":"候选id","value":0,"comment":"不超过20字"}]}`;

export function buildRankMessages(payload) {
  const context = payload?.context || {};
  const candidates = Array.isArray(payload?.candidates) ? payload.candidates : [];
  return [
    { role: 'system', content: RANK_SYSTEM_PROMPT },
    {
      role: 'user',
      content: JSON.stringify({
        context,
        candidates: candidates.map((c) => ({
          id: c.id,
          name: c.name,
          combo: c.combo,
          shop: c.shop,
          rating: c.rating ?? c.shopRating,
          cuisine: c.cuisine,
          spiceLabel: c.spiceLabel,
          price: c.price,
          oil: c.oil,
          fried: c.fried,
          staple: c.staple,
          spicy: c.spicy,
          kcal: c.kcal,
          ingredients: c.ingredients,
        })),
      }),
    },
  ];
}

export function sanitizeRankResult(raw, candidates = []) {
  const validIds = new Set(candidates.map((c) => c.id));
  const list = Array.isArray(raw?.scores) ? raw.scores : [];
  const scores = [];
  for (const item of list) {
    if (!item || !validIds.has(item.id)) continue;
    const value = Number(item.value);
    if (!Number.isFinite(value)) continue;
    scores.push({
      id: item.id,
      value: Math.max(0, Math.min(100, Math.round(value))),
      comment: typeof item.comment === 'string' ? item.comment.slice(0, 30) : '',
    });
  }
  return scores;
}

export function sanitizeResult(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const intents = ['order', 'modify', 'feedback', 'smalltalk'];
  const feedbacks = ['就这个', '换一道', '偏油', '偏贵', '不合适'];
  const relaxes = ['预算', '少油', '主食'];
  const out = {
    intent: intents.includes(raw.intent) ? raw.intent : 'order',
    confidence: typeof raw.confidence === 'number' ? Math.max(0, Math.min(1, raw.confidence)) : 0.6,
    slots: {},
    feedback: feedbacks.includes(raw.feedback) ? raw.feedback : null,
    relax: relaxes.includes(raw.relax) ? raw.relax : null,
    reply: typeof raw.reply === 'string' ? raw.reply.slice(0, 60) : null,
  };
  const s = raw.slots && typeof raw.slots === 'object' ? raw.slots : {};
  if (CUISINES.includes(s.cuisine)) out.slots.cuisine = s.cuisine;
  if (typeof s.spicyLevel === 'number' && Number.isFinite(s.spicyLevel)) {
    const v = Math.round(s.spicyLevel);
    if (v >= 0 && v <= 3) out.slots.spicyLevel = v;
  }
  if (Array.isArray(s.wantIngredients)) {
    const wants = [
      ...new Set(
        s.wantIngredients
          .filter((x) => typeof x === 'string' && x.trim())
          .map((x) => x.trim().slice(0, 6))
      ),
    ].slice(0, 3);
    if (wants.length) out.slots.wantIngredients = wants;
  }
  if (Array.isArray(s.avoidLabels)) {
    const labels = [...new Set(s.avoidLabels.filter((x) => Object.prototype.hasOwnProperty.call(AVOID_LABELS, x)))];
    out.slots.avoidLabels = labels;
  }
  if (s.avoidMentioned === true) out.slots.avoidMentioned = true;
  if (s.avoidClear === true) out.slots.avoidClear = true;
  if (s.defer === true) out.slots.defer = true;
  if (s.proceed === true) out.slots.proceed = true;
  if (s.lowCal === true) out.slots.lowCal = true;
  if (s.anotherBatch === true) out.slots.anotherBatch = true;
  if (typeof s.budget === 'number' && Number.isFinite(s.budget) && s.budget > 0 && s.budget <= 500) {
    out.slots.budget = Math.round(s.budget);
  }
  if (s.budgetUnlimited === true) out.slots.budgetUnlimited = true;
  if (typeof s.lightOil === 'boolean') out.slots.lightOil = s.lightOil;
  if (typeof s.needStaple === 'boolean') out.slots.needStaple = s.needStaple;
  if (s.avoidRepeat === true) out.slots.avoidRepeat = true;
  return out;
}
