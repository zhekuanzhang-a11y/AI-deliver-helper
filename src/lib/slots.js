// 槽位枚举 + 紧急兜底解析器（仅当 LLM 不可用/超时/输出非法时启用；主链路全部由 LLM 做语义解析）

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

export const CUISINE_WORDS = {
  川菜: ['川菜', '川味', '四川'],
  湘菜: ['湘菜', '湖南', '小炒'],
  粤菜: ['粤菜', '粤式', '广东', '炖汤'],
  西北: ['西北', '肉夹馍', '凉皮', '大盘鸡', '臊子面', '羊肉饭'],
  日料: ['日料', '日本', '寿司', '刺身', '便当', '乌冬', '咖喱'],
  轻食: ['轻食', '沙拉', '低卡', '减脂', '健康餐'],
  家常: ['家常菜', '家常'],
  快餐: ['快餐', '汉堡', '炸鸡', '薯条', '可乐'],
  面食: ['面食', '面条', '拉面', '面馆', '吃面', '拌面', '炸酱面'],
};

const CN_DIGITS = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
export const SPICE_TEXT = ['不辣', '微辣', '中辣', '特辣'];
const WANT_INGREDIENT_WORDS = [
  '牛肉', '肥牛', '牛腩', '猪肉', '鸡肉', '鸡胸肉', '羊肉', '鸭肉', '鱼', '虾',
  '鸡蛋', '豆腐', '面条', '米饭', '土豆', '茄子', '番茄', '西兰花', '咖喱', '沙拉',
  '排骨', '粉',
];

function extractWantedIngredients(text) {
  const negEnds = [...text.matchAll(/不吃|不要|不能吃|别吃|别放|忌口|忌|过敏|不加/g)].map(
    (m) => m.index + m[0].length
  );
  const found = [];
  for (const w of WANT_INGREDIENT_WORDS) {
    let i = text.indexOf(w);
    while (i !== -1) {
      const negated = negEnds.some((end) => i >= end && i - end <= 5);
      if (!negated) {
        const norm = w === '肥牛' || w === '牛腩' ? '牛肉' : w === '鸡胸肉' ? '鸡肉' : w;
        if (!found.includes(norm)) found.push(norm);
        break;
      }
      i = text.indexOf(w, i + 1);
    }
  }
  return found.slice(0, 3);
}

export function cnToNum(str) {
  if (/^\d+$/.test(str)) return parseInt(str, 10);
  let section = 0;
  let num = 0;
  for (const ch of str) {
    if (Object.prototype.hasOwnProperty.call(CN_DIGITS, ch)) {
      num = CN_DIGITS[ch];
    } else if (ch === '十') {
      section += (num || 1) * 10;
      num = 0;
    } else if (ch === '百') {
      section += (num || 1) * 100;
      num = 0;
    }
  }
  return section + num;
}

// S1：去标点、中文数字换算、压缩空白
export function normalizeInput(raw) {
  let t = String(raw || '').trim();
  t = t.replace(/[，。！？,.!?、；;：:]/g, ' ');
  t = t.replace(/([一二两三四五六七八九十百]+)(?=\s*(?:块|元|以内|以下|左右|之内|上限))/g, (m) => String(cnToNum(m)));
  t = t.replace(/(预算\s*)([一二两三四五六七八九十百]+)/g, (m, p1, p2) => p1 + cnToNum(p2));
  return t.replace(/\s+/g, ' ').trim();
}

const NEGATOR_RE = /不吃|不要|不能吃|别放|别吃|别给我|别加|忌口|忌|过敏|不加|不能碰|去掉/g;
const POST_NEG_RE = /^(?:不要|不吃|免了|别放|别加|去掉|不行|过敏)/;

function extractAvoidLabels(text) {
  const negs = [...text.matchAll(NEGATOR_RE)].map((m) => m.index + m[0].length);
  const labels = new Set();
  if (negs.length) {
    for (const [label, words] of Object.entries(AVOID_LABELS)) {
      for (const w of words) {
        let i = text.indexOf(w);
        while (i !== -1) {
          if (!(w === '鱼' && text.slice(i, i + 2) === '鱼香')) {
            const before = negs.some((end) => i >= end && i - end <= 5);
            const after = POST_NEG_RE.test(text.slice(i + w.length, i + w.length + 4));
            if (before || after) {
              labels.add(label);
              break;
            }
          }
          i = text.indexOf(w, i + 1);
        }
        if (labels.has(label)) break;
      }
    }
  }
  // 「香菜免了」「葱不要」这种后置否定
  for (const [label, words] of Object.entries(AVOID_LABELS)) {
    if (labels.has(label)) continue;
    for (const w of words) {
      const i = text.indexOf(w);
      if (i === -1) continue;
      if (POST_NEG_RE.test(text.slice(i + w.length, i + w.length + 4))) {
        labels.add(label);
        break;
      }
    }
  }
  return [...labels];
}

function detectCuisine(text) {
  const cleaned = text.replace(/(?:不吃|不要|不能吃|别放|别吃|忌口|忌|过敏)[^ ]{0,6}/g, ' ');
  for (const [cuisine, words] of Object.entries(CUISINE_WORDS)) {
    if (words.some((w) => cleaned.includes(w))) return cuisine;
  }
  return undefined;
}

function detectBudget(text) {
  const m =
    text.match(/(?:预算|不超过|最多|上限)\s*(\d+)/) ||
    text.match(/(\d+)\s*(?:块|元|rmb|¥|￥)/i) ||
    text.match(/(\d+)\s*(?:以内|以下|之内|左右|内)/);
  if (m) return parseInt(m[1], 10);
  if (/别太贵|不要太贵|便宜点|实惠点|省着点/.test(text)) return 22;
  return undefined;
}

const isDefer = (t) => /^(随便|都行|都可以|你定|你帮我定|不挑|随意|无所谓|听你的|看你|都随便|你看着办)[呀啊呢吧！!。~ ]*$/.test(t);
const isNoAvoid = (t) => /无忌口|没有忌口|不忌口|啥都吃|什么都吃|都能吃|没有不吃|没什么忌口|不挑食/.test(t);
const isUnlimitedBudget = (t) => /预算不限|不限预算|没有预算|不设预算|预算无所谓|预算随便/.test(t) || /^(不限|无所谓|随便|都行|都可以)$/.test(t);

const SMALLTALK_RE = /^(你好|您好|hi|hello|嗨|哈喽|在吗|谢谢|多谢|哈哈|嗯|好的|ok|你是谁|早上好|中午好|下午好)[呀啊呢吧！!。~ ]*$/i;

export function parseRuleInterpretation(rawText, state = {}) {
  const text = normalizeInput(rawText);
  const slots = {};
  const res = { intent: 'order', confidence: 0.72, slots, feedback: null, relax: null, reply: null };

  // 直接推荐：跳过剩余追问，按当前条件推荐
  if (/^(直接推荐|按条件推荐|先推荐|直接给推荐|不用问了|别问了)[呀啊呢吧！!。~\s]*$/.test(text)) {
    slots.proceed = true;
    res.confidence = 0.95;
    return res;
  }

  // 明确反馈 / 放宽（这些动作用固定词表，优先于槽位抽取）
  if (/放宽预算|预算放宽|可以超预算|预算不限/.test(text)) {
    res.relax = '预算';
    res.intent = 'feedback';
    return res;
  }
  if (/放宽少油|少油放宽|不用少油|油一点也行/.test(text)) {
    res.relax = '少油';
    res.intent = 'feedback';
    return res;
  }
  if (/去掉主食|主食不限|不要主食要求|放宽主食/.test(text)) {
    res.relax = '主食';
    res.intent = 'feedback';
    return res;
  }
  if (state.step === 'recommend') {
    if (/就这个|就吃这个|就它|定这个|选它|吃这个|好吃/.test(text)) {
      res.feedback = '就这个';
      res.intent = 'feedback';
      return res;
    }
    if (/太油|有点油|偏油|太腻|太油腻/.test(text)) {
      res.feedback = '偏油';
      res.intent = 'feedback';
      return res;
    }
    if (/太贵|有点贵|偏贵|吃不起/.test(text)) {
      res.feedback = '偏贵';
      res.intent = 'feedback';
      return res;
    }
    if (/不合适|不想吃这个|没胃口|看着不行/.test(text)) {
      res.feedback = '不合适';
      res.intent = 'feedback';
      return res;
    }
    if (/换一道|换一批|换一个|换一个吧|换个别的|再换|别的|其他的|不喜欢这道|再来几道|换几道|看看别的/.test(text)) {
      res.feedback = '换一道';
      res.intent = 'feedback';
      return res;
    }
  }

  // 槽位
  if (isNoAvoid(text)) {
    slots.avoidMentioned = true;
    slots.avoidLabels = [];
    slots.avoidClear = true;
  } else if (/不吃辣|不要辣|不能吃辣|忌辣|不辣|别放辣|不要麻辣/.test(text)) {
    slots.avoidMentioned = true;
    slots.avoidLabels = extractAvoidLabels(text).includes('辣椒麻辣')
      ? extractAvoidLabels(text)
      : [...extractAvoidLabels(text), '辣椒麻辣'];
  } else {
    const labels = extractAvoidLabels(text);
    if (labels.length) {
      slots.avoidMentioned = true;
      slots.avoidLabels = labels;
    }
  }

  const cuisine = detectCuisine(text);
  if (cuisine) slots.cuisine = cuisine;

  if (!/不吃辣|不要辣|不能吃辣|忌辣|不辣|别放辣|不要麻辣/.test(text)) {
    if (/特辣|很辣|重辣|变态辣/.test(text)) slots.spicyLevel = 3;
    else if (/微辣/.test(text)) slots.spicyLevel = 1;
    else if (/比较辣|想吃辣|吃辣|辣的|辣一点|来点辣|麻辣/.test(text)) slots.spicyLevel = 2;
  }
  const wants = extractWantedIngredients(text);
  if (wants.length) slots.wantIngredients = wants;

  if (/低卡|低热量|低卡路里|热量低|减脂/.test(text)) slots.lowCal = true;
  if (/另外|再来一批|再推荐|别的|其他的|换个口味/.test(text)) slots.anotherBatch = true;

  const budget = detectBudget(text);
  if (budget !== undefined) slots.budget = budget;
  else if (isUnlimitedBudget(text) && (state.step === 'askBudget' || /预算/.test(text))) {
    slots.budgetUnlimited = true;
  }

  if (/不用少油|不要太清淡|想吃重口|重口味|不用管油/.test(text)) slots.lightOil = false;
  else if (/少油|少盐|低盐|少炸|清淡|别太油|不要太油|不要太油腻|不油腻|低油|低脂|减脂|健康点|轻一点/.test(text)) slots.lightOil = true;

  if (/不要主食|不吃主食|低碳|不要饭|无主食|不吃碳水/.test(text)) slots.needStaple = false;
  else if (/主食|吃饱|要有饭|配饭|吃面|米饭|面条/.test(text)) slots.needStaple = true;

  if (/不想重复|别重复|别连着|不要昨天|别又是|不重复|换着吃/.test(text)) slots.avoidRepeat = true;

  // 回答追问时的「没有 / 随便 / 无忌口」
  if (
    state.step === 'askAvoid' &&
    /^(没有|没有的|没|没啥忌口|没有啊|无)[呀啊呢吧！!。~\s]*$/.test(text)
  ) {
    slots.avoidMentioned = true;
    slots.avoidLabels = [];
    slots.avoidClear = true;
  }
  if (state.step === 'askAvoid' && isDefer(text) && !slots.avoidMentioned) {
    slots.avoidMentioned = true;
    slots.avoidLabels = [];
    slots.defer = true;
  }
  if (state.step === 'askBudget' && isDefer(text) && slots.budget === undefined) {
    slots.budgetUnlimited = true;
    slots.defer = true;
  }

  const hasSlot = Object.keys(slots).length > 0;
  if (SMALLTALK_RE.test(text) && !hasSlot) {
    res.intent = 'smalltalk';
    res.reply = '你好呀！我在的，直接说今天想吃什么就行～';
    return res;
  }
  if (state.step === 'recommend' && hasSlot) res.intent = 'modify';
  res.confidence = hasSlot || state.step === 'askAvoid' || state.step === 'askBudget' ? 0.85 : 0.55;
  return res;
}

// 面向用户的槽位回显：已理解：忌 花生 · 预算≤30 · 少油 · 要主食
export function formatUnderstood(slots = {}) {
  const parts = [];
  if (slots.avoid && slots.avoid.length) parts.push(`忌 ${slots.avoid.join('、')}`);
  if (slots.cuisine) parts.push(`${slots.cuisine}`);
  if (typeof slots.spicyLevel === 'number' && slots.spicyLevel > 0) {
    parts.push(`想要${SPICE_TEXT[slots.spicyLevel] || '辣'}`);
  }
  if (slots.wantIngredients && slots.wantIngredients.length) {
    parts.push(`想吃 ${slots.wantIngredients.join('、')}`);
  }
  if (slots.lowCal) parts.push('低卡优先');
  if (typeof slots.budget === 'number') parts.push(`预算≤${slots.budget}`);
  else if (slots.budget === null) parts.push('预算不限');
  if (slots.lightOil) parts.push('少油少炸');
  if (slots.needStaple) parts.push('要有主食');
  return parts.length ? `已理解：${parts.join(' · ')}` : '';
}
