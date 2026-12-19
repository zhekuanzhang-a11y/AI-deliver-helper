import { useEffect, useMemo, useRef, useState } from 'react';
import { Bug } from 'lucide-react';
import HeaderBar from '@/components/lunch/HeaderBar';
import RequirementsBar from '@/components/lunch/RequirementsBar';
import ChatWindow from '@/components/lunch/ChatWindow';
import InputBar from '@/components/lunch/InputBar';
import MemoryPanel from '@/components/lunch/MemoryPanel';
import DateDialog from '@/components/lunch/DateDialog';
import DebugPanel from '@/components/lunch/DebugPanel';
import {
  boot,
  respond,
  resetAll,
  selectDish,
  finalizeRanking,
  renderRecommendationPage,
  prepareNextPageBatch,
  createDateState,
  applyManualPreferences,
  buildMemorySummary,
  buildRequirementList,
  HERO_TEXT,
} from '@/lib/dialogue';
import { interpretStream, rankStream } from '@/lib/llm';
import { DISH_BY_ID } from '@/data/dishes';
import {
  todayStr,
  loadProfile,
  loadConversation,
  saveConversation,
  listConversationDates,
  clearAllAppCache,
} from '@/lib/storage';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function refreshDish(dish) {
  if (!dish) return dish;
  const latest = DISH_BY_ID[dish.id];
  if (!latest) return dish;
  return {
    ...latest,
    ...dish,
    shopRating: latest.shopRating,
    combo: dish.combo?.includes?.length ? dish.combo : latest.combo,
  };
}

function refreshMessage(m, idx) {
  let next = idx === 0 && m.hero ? { ...m, text: HERO_TEXT } : m;
  if (Array.isArray(next.dishItems)) {
    next = {
      ...next,
      dishItems: next.dishItems.map((it) => ({ ...it, dish: refreshDish(it.dish) })),
    };
  }
  if (Array.isArray(next.dishes)) {
    next = { ...next, dishes: next.dishes.map(refreshDish) };
  }
  return next;
}

function restoreStateForDate(date) {
  const base = createDateState(date);
  const saved = loadConversation(date);
  if (!saved?.messages?.length || !saved.state) return null;
  return {
    state: {
      ...base,
      ...saved.state,
      date,
      profile: loadProfile(),
      slots: { ...base.slots, ...(saved.state.slots || {}) },
      answered: { ...base.answered, ...(saved.state.answered || {}) },
      asked: { ...base.asked, ...(saved.state.asked || {}) },
    },
    messages: saved.messages.map(refreshMessage),
  };
}

const Index = () => {
  const today = todayStr();
  const [init] = useState(() => {
    const restored = restoreStateForDate(today);
    if (restored) return { ...restored, pendingRank: null };
    const b = boot();
    return { state: b.state, messages: b.messages, pendingRank: b.pendingRank };
  });

  const [state, setState] = useState(init.state);
  const [messages, setMessages] = useState(init.messages);
  const [activeDate, setActiveDate] = useState(today);
  const [pending, setPending] = useState(Boolean(init.pendingRank));
  const [liveStages, setLiveStages] = useState([]);
  const [refreshingId, setRefreshingId] = useState(null);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [dateOpen, setDateOpen] = useState(false);
  const [debugOpen, setDebugOpen] = useState(false);

  const stateRef = useRef(init.state);
  const messagesRef = useRef(init.messages);
  const pendingRef = useRef(Boolean(init.pendingRank));
  const initRef = useRef(init);
  const mountedRef = useRef(false);
  const runIdRef = useRef(0);

  const viewingHistory = activeDate !== today;

  const commit = (nextState, nextMessages) => {
    stateRef.current = nextState;
    messagesRef.current = nextMessages;
    setState(nextState);
    setMessages(nextMessages);
  };

  // 每个自然日的对话快照写入本地，供顶部日期切换查看（思考中不落盘）
  useEffect(() => {
    if (activeDate !== today || pending) return;
    const { profile: _profile, ...stateNoProfile } = state;
    saveConversation(today, { state: stateNoProfile, messages });
  }, [state, messages, activeDate, today, pending]);

  const finalizeUnderstand = (stage) => {
    if (!stage) return;
    const done = {
      key: stage.key,
      title: stage.title,
      summary: stage.summary || '',
      detail: (stage.detail || []).filter(Boolean),
      status: 'done',
      ms: stage.ms ?? null,
      streamText: '',
    };
    setLiveStages((prev) => {
      if (prev.length && prev[prev.length - 1].status === 'streaming') {
        return [...prev.slice(0, -1), done];
      }
      return [...prev, done];
    });
  };

  // 逐环节流式展示：细节逐行输出 → 输出完自动折叠
  const animateStages = async (stages, runId, { replaceLast = false } = {}) => {
    let first = true;
    for (const s of stages) {
      if (runId !== runIdRef.current) return false;
      const lines = (s.detail || []).filter(Boolean);
      const doReplace = replaceLast && first;
      first = false;
      setLiveStages((prev) => {
        const base = doReplace ? prev.slice(0, -1) : prev;
        return [
          ...base,
          {
            key: s.key,
            title: s.title,
            summary: s.summary || '',
            detail: [],
            status: 'streaming',
            ms: s.ms ?? null,
            streamText: '',
          },
        ];
      });
      for (let i = 0; i < lines.length; i += 1) {
        await wait(lines.length >= 4 ? 28 : 42);
        if (runId !== runIdRef.current) return false;
        setLiveStages((prev) => {
          if (!prev.length) return prev;
          const last = prev[prev.length - 1];
          if (last.status !== 'streaming') return prev;
          return [
            ...prev.slice(0, -1),
            { ...last, detail: [...last.detail, lines[i]], streamText: '' },
          ];
        });
      }
      await wait(lines.length ? 85 : 150);
      if (runId !== runIdRef.current) return false;
      setLiveStages((prev) => {
        if (!prev.length) return prev;
        const last = prev[prev.length - 1];
        return [
          ...prev.slice(0, -1),
          {
            ...last,
            status: 'done',
            summary: s.summary || last.summary,
            detail: lines,
            ms: s.ms ?? last.ms,
            streamText: '',
          },
        ];
      });
    }
    return true;
  };

  const resolveInitialPendingRank = async () => {
    const b = initRef.current;
    const pr = b.pendingRank;
    if (!pr) return;
    const runId = ++runIdRef.current;
    pendingRef.current = true;
    setPending(true);
    let buf = '';
    let timer = null;
    const flush = () => {
      timer = null;
      const snapshot = buf;
      setLiveStages((prev) => {
        if (!prev.length) return prev;
        const last = prev[prev.length - 1];
        if (last.status !== 'streaming') return prev;
        return [...prev.slice(0, -1), { ...last, streamText: snapshot }];
      });
    };
    setLiveStages([
      {
        key: 'rank',
        title: '读取画像与推荐条件',
        summary: '正在筛选候选套餐并计算推荐值…',
        detail: [],
        status: 'streaming',
        ms: null,
        streamText: '',
      },
    ]);
    const started = now();
    let rankRes = null;
    try {
      rankRes = await rankStream(pr.payload, (chunk) => {
        buf += chunk;
        if (!timer) timer = setTimeout(flush, 50);
      });
    } catch {
      rankRes = null;
    }
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (runId !== runIdRef.current) return;
    const effective = rankRes || { scores: [], source: 'local', latencyMs: Math.round(now() - started) };
    const final = finalizeRanking(b, effective);
    const finalTrace = final.messages.flatMap((m) => m.trace || []);
    setLiveStages([]);
    const ok = await animateStages(finalTrace, runId);
    if (!ok || runId !== runIdRef.current) return;
    commit(final.state, [...b.messages, ...final.messages]);
    pendingRef.current = false;
    setPending(false);
    setLiveStages([]);
  };

  // 开屏时若长期画像已完整，直接走推荐列表（需要模型给推荐值）
  useEffect(() => {
    if (mountedRef.current) return;
    mountedRef.current = true;
    if (initRef.current.pendingRank) resolveInitialPendingRank();
  }, []);

  const send = async (rawText) => {
    const text = String(rawText || '').trim();
    if (!text || pendingRef.current || viewingHistory) return;
    const runId = ++runIdRef.current;
    pendingRef.current = true;
    setPending(true);

    const userMsg = { id: `u${Date.now()}_${Math.random()}`, role: 'user', text };
    const baseMessages = [...messagesRef.current, userMsg];
    messagesRef.current = baseMessages;
    setMessages(baseMessages);

    // 阶段 0：流式理解（onToken 节流刷新）
    let tokenBuf = '';
    let tokenTimer = null;
    const flushInterpretTokens = () => {
      tokenTimer = null;
      const snapshot = tokenBuf;
      setLiveStages((prev) => {
        if (!prev.length) return prev;
        const last = prev[prev.length - 1];
        if (last.status !== 'streaming') return prev;
        return [...prev.slice(0, -1), { ...last, streamText: snapshot }];
      });
    };
    const onInterpretToken = (chunk) => {
      tokenBuf += chunk;
      if (!tokenTimer) tokenTimer = setTimeout(flushInterpretTokens, 50);
    };
    setLiveStages([
      {
        key: 'understand',
        title: '意图识别与槽位抽取',
        summary: '正在理解你的话…',
        detail: [],
        status: 'streaming',
        ms: null,
        streamText: '',
      },
    ]);

    const started = now();
    let aiResult = null;
    try {
      aiResult = await interpretStream(text, stateRef.current, baseMessages.slice(-7, -1), onInterpretToken);
    } catch {
      aiResult = null;
    }
    if (tokenTimer) {
      clearTimeout(tokenTimer);
      tokenTimer = null;
    }
    if (runId !== runIdRef.current) return;
    const latencyMs = Math.round(now() - started);

    const resp = respond(stateRef.current, text, aiResult, { latencyMs });
    const gatherTrace = (msgs) => msgs.flatMap((m) => m.trace || []);

    if (resp.pendingRank) {
      const baseTrace = resp.pendingRank.trace || [];
      const baseCount = baseTrace.length;
      if (baseTrace[0]) finalizeUnderstand(baseTrace[0]);

      // 推荐值流式打分（与本地环节动画并行）
      let rankBuf = '';
      let rankTimer = null;
      let rankVisible = false;
      const flushRankTokens = () => {
        rankTimer = null;
        setLiveStages((prev) => {
          if (!rankVisible || !prev.length) return prev;
          const last = prev[prev.length - 1];
          if (last.status !== 'streaming' || last.key !== 'rank') return prev;
          return [...prev.slice(0, -1), { ...last, streamText: rankBuf }];
        });
      };
      const onRankToken = (chunk) => {
        rankBuf += chunk;
        if (!rankTimer) rankTimer = setTimeout(flushRankTokens, 50);
      };
      const rankPromise = rankStream(resp.pendingRank.payload, onRankToken).catch(() => null);

      const okBase = await animateStages(baseTrace.slice(1), runId);
      if (!okBase || runId !== runIdRef.current) return;

      rankVisible = true;
      setLiveStages((prev) => [
        ...prev,
        {
          key: 'rank',
          title: '推荐值与列表排序',
          summary: '正在综合推荐值…',
          detail: [],
          status: 'streaming',
          ms: null,
          streamText: rankBuf,
        },
      ]);
      let rankRes = null;
      try {
        rankRes = await rankPromise;
      } catch {
        rankRes = null;
      }
      if (rankTimer) {
        clearTimeout(rankTimer);
        rankTimer = null;
      }
      if (runId !== runIdRef.current) return;
      const effectiveRank = rankRes || { scores: [], source: 'local', latencyMs: Math.round(now() - started) };
      const final = finalizeRanking(resp, effectiveRank);
      const finalTrace = gatherTrace(final.messages);
      rankVisible = false;
      const remaining = finalTrace.slice(baseCount);
      const okRest = await animateStages(remaining, runId, { replaceLast: true });
      if (!okRest || runId !== runIdRef.current) return;
      commit(final.state, [...baseMessages, ...final.messages]);
    } else {
      const trace = gatherTrace(resp.messages);
      if (trace.length) {
        finalizeUnderstand(trace[0]);
        const ok = await animateStages(trace.slice(1), runId);
        if (!ok || runId !== runIdRef.current) return;
      } else {
        setLiveStages([]);
      }
      commit(resp.state, [...baseMessages, ...resp.messages]);
    }

    pendingRef.current = false;
    setPending(false);
    setLiveStages([]);
  };

  const replaceListMessage = (nextState, fresh, messageId, latencyMs = 0) => {
    if (!fresh) return;
    const updated = messagesRef.current.map((m) =>
      m.id === messageId
        ? {
            ...m,
            text: fresh.text ?? m.text,
            dishItems: fresh.dishItems,
            placement: fresh.placement,
            trace: fresh.trace,
            paging: fresh.paging,
            pagingNoMore: false,
            meta: {
              ...(fresh.meta || {}),
              source: 'refresh',
              latencyMs: fresh.meta?.latencyMs ?? latencyMs,
            },
            chips: undefined,
          }
        : m
    );
    commit(nextState, updated);
  };

  // 列表分页：上一批 / 下一批在同一个气泡内切换；翻完已评批次再请求模型继续评估
  const handlePageChange = async (messageId, direction) => {
    if (pendingRef.current || viewingHistory) return;
    const st = stateRef.current;
    const pages = Array.isArray(st.rankPages) ? st.rankPages : [];
    const current = st.rankPage || 0;
    const target = direction === 'prev' ? current - 1 : current + 1;
    if (target < 0) return;
    const runId = ++runIdRef.current;
    pendingRef.current = true;

    if (target < pages.length) {
      const pageRes = renderRecommendationPage(st, target, { source: 'refresh' });
      if (pageRes) {
        replaceListMessage(pageRes.state, pageRes.messages[0], messageId);
        pendingRef.current = false;
        return;
      }
    }
    if (direction === 'prev') {
      pendingRef.current = false;
      return;
    }

    setRefreshingId(messageId);
    const prep = prepareNextPageBatch(st, null);
    if (prep.noMore) {
      const updated = messagesRef.current.map((m) =>
        m.id === messageId ? { ...m, pagingNoMore: true } : m
      );
      commit(st, updated);
      pendingRef.current = false;
      setRefreshingId(null);
      return;
    }
    const started = now();
    let rankRes = null;
    try {
      rankRes = await rankStream(prep.pendingRank.payload);
    } catch {
      rankRes = null;
    }
    if (runId !== runIdRef.current) return;
    const effective = rankRes || {
      scores: [],
      source: 'local',
      latencyMs: Math.round(now() - started),
    };
    const final = finalizeRanking(
      { state: prep.state, messages: [], pendingRank: prep.pendingRank },
      effective
    );
    const fresh = final.messages.find((m) => Array.isArray(m.dishItems) && m.dishItems.length);
    if (fresh) {
      replaceListMessage(final.state, fresh, messageId, effective.latencyMs || 0);
    } else {
      commit(final.state, messagesRef.current);
    }
    pendingRef.current = false;
    setRefreshingId(null);
  };

  // 推荐列表里点「选这个」：直接写回餐次，不走模型
  const handleAction = (action) => {
    if (pendingRef.current || viewingHistory) return;
    if (action && typeof action === 'object' && action.type === 'selectDish') {
      const r = selectDish(stateRef.current, action.dishId);
      if (r.messages.length) {
        commit(r.state, [...messagesRef.current, ...r.messages]);
      }
      return;
    }
    if (action && typeof action === 'object' && action.type === 'pageList') {
      handlePageChange(action.messageId, action.direction);
      return;
    }
    send(action);
  };

  const selectDate = (date) => {
    if (!date) return;
    setDateOpen(false);
    if (date === activeDate || pendingRef.current) return;
    if (date === today) {
      const restored = restoreStateForDate(today);
      if (restored) {
        commit(restored.state, restored.messages);
      } else {
        const b = boot();
        commit(b.state, b.messages);
      }
      setActiveDate(today);
    } else {
      const restored = restoreStateForDate(date);
      if (restored) {
        commit(restored.state, restored.messages);
      } else {
        commit(createDateState(date), [
          { id: `empty-${date}`, role: 'bot', text: '这一天还没有对话记录～' },
        ]);
      }
      setActiveDate(date);
    }
    setMemoryOpen(false);
  };

  const cancelLive = () => {
    runIdRef.current += 1;
    pendingRef.current = false;
    setPending(false);
    setLiveStages([]);
    setRefreshingId(null);
  };

  const clearMemory = () => {
    cancelLive();
    const r = resetAll();
    commit(r.state, r.messages);
    setActiveDate(today);
    setMemoryOpen(false);
  };

  // 个性化口味面板手动编辑：同步长期画像 + 当前会话 + 需求清单 + 本地存储
  const savePreferences = (prefs) => {
    if (viewingHistory) return;
    const nextState = applyManualPreferences(stateRef.current, prefs);
    const req = buildRequirementList(nextState);
    const savedSummary = req.items
      .filter((i) => i.done && !['待确认', '不限', '开启'].includes(i.value))
      .map((i) => `${i.label} ${i.value}`)
      .join(' · ');
    const botMsg = {
      id: `m${Date.now()}_manual`,
      role: 'bot',
      text: '已更新个性化口味，后续推荐和需求清单会按新偏好生效。',
      meta: { source: 'manual', latencyMs: 0, confidence: null },
      understood: savedSummary ? `已保存：${savedSummary}` : undefined,
    };
    commit(nextState, [...messagesRef.current, botMsg]);
    setMemoryOpen(false);
  };

  // 调试工具包：清空全部缓存并回到开屏
  const clearAllCache = () => {
    cancelLive();
    clearAllAppCache();
    const r = resetAll();
    commit(r.state, r.messages);
    setActiveDate(today);
    setMemoryOpen(false);
    setDateOpen(false);
    setDebugOpen(false);
  };

  const last = messages[messages.length - 1];
  const chips = last && last.role === 'bot' && last.chips && !last.dishItems ? last.chips : null;
  const hasUserMessage = messages.some((m) => m.role === 'user');
  const encourageVoice = !hasUserMessage;
  const showSuggestions = !viewingHistory && !hasUserMessage && !pending;

  const memorySummary = useMemo(() => buildMemorySummary(state), [state, messages]);
  const requirements = useMemo(() => buildRequirementList(state), [state, messages]);
  const hasPreferences = Boolean(
    state.answered?.avoid ||
      state.answered?.budget ||
      state.slots?.cuisine ||
      state.profile?.preferredCuisine ||
      state.slots?.lightOil ||
      state.slots?.needStaple ||
      state.profile?.avoid?.length ||
      typeof state.profile?.budget === 'number' ||
      state.profile?.lightOil ||
      state.profile?.needStaple
  );
  const preferences = useMemo(() => {
    const avoid = [...new Set([...(state.profile?.avoid || []), ...(state.slots?.avoid || [])])];
    return {
      avoid,
      budget: typeof state.slots?.budget === 'number' ? state.slots.budget : null,
      lightOil: Boolean(state.slots?.lightOil),
      needStaple: Boolean(state.slots?.needStaple),
      cuisine: state.slots?.cuisine || state.profile?.preferredCuisine || '',
    };
  }, [state]);
  const savedDates = listConversationDates();

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#faf7f2] via-[#f6f1e8] to-[#f1e9dd] flex justify-center">
      <div className="relative w-full max-w-md flex flex-col h-screen bg-[#fbf9f4]/70 shadow-[0_0_40px_rgba(80,74,66,0.06)]">
        <HeaderBar
          date={activeDate}
          isToday={!viewingHistory}
          badgeCount={memorySummary.badgeCount}
          onOpenMemory={() => setMemoryOpen(true)}
          onOpenDate={() => setDateOpen(true)}
        />
        {hasPreferences && <RequirementsBar data={requirements} />}
        {viewingHistory && (
          <div className="px-4 py-1.5 bg-[#f3ece2] border-b border-[#e6dac9] flex items-center justify-between text-[11px] text-stone-600">
            <span>正在查看 {activeDate} 的历史对话（只读）</span>
            <button
              onClick={() => selectDate(today)}
              className="px-2 py-0.5 rounded-full bg-white text-stone-700 border border-[#e0d3c0]"
            >
              回到今天
            </button>
          </div>
        )}
        <ChatWindow
          messages={messages}
          chips={viewingHistory ? null : chips}
          pending={pending}
          liveStages={liveStages}
          readOnly={viewingHistory}
          showSuggestions={showSuggestions}
          refreshingId={refreshingId}
          onPick={send}
          onAction={handleAction}
        />
        <InputBar
          onSend={send}
          disabled={pending || Boolean(refreshingId) || viewingHistory}
          encourageVoice={!viewingHistory && encourageVoice}
        />
        <MemoryPanel
          open={memoryOpen}
          onOpenChange={setMemoryOpen}
          summary={memorySummary}
          onClear={clearMemory}
          onSave={savePreferences}
          preferences={preferences}
          canEdit={!viewingHistory}
        />
        <DateDialog
          open={dateOpen}
          onOpenChange={setDateOpen}
          currentDate={activeDate}
          today={today}
          savedDates={savedDates}
          onSelect={selectDate}
        />
        <DebugPanel
          open={debugOpen}
          onOpenChange={setDebugOpen}
          state={state}
          onClearCache={clearAllCache}
        />
        {/* 调试工具包入口：悬浮在手机容器内，移动端也始终可见 */}
        <button
          onClick={() => {
            if (!pendingRef.current) setDebugOpen(true);
          }}
          title="调试工具包"
          className="absolute right-3 z-30 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#4f4a43]/85 text-[#fbf9f4] text-[11px] font-medium shadow-lg backdrop-blur-sm hover:bg-[#4f4a43] active:scale-95 transition"
          style={{ bottom: 'calc(74px + env(safe-area-inset-bottom, 0px))' }}
        >
          <Bug size={13} /> 调试
        </button>
      </div>
    </div>
  );
};

export default Index;
