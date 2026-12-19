import { Sparkles, RefreshCw } from 'lucide-react';
import RecommendCard from './RecommendCard';
import TracePanel from './TracePanel';

const sourceLabel = (meta) => {
  if (!meta) return null;
  const src =
    meta.source === 'llm'
      ? 'AI 解析'
      : meta.source === 'ui'
      ? '列表选择'
      : meta.source === 'manual'
      ? '手动编辑'
      : meta.source === 'refresh'
      ? '列表刷新'
      : '规则兜底';
  const ms = meta.latencyMs ? ` · ${meta.latencyMs}ms` : '';
  return `${src}${ms}`;
};

// 开屏大字：衬线展示字体 + 底纹高亮 + 副句箭头
const HeroMessage = ({ text }) => {
  const [title, ...rest] = String(text || '').split('，');
  const sub = rest.join('，');
  return (
    <div className="relative mt-4 mb-6 px-1">
      <div className="pointer-events-none absolute -left-4 -top-5 w-28 h-28 rounded-full bg-[radial-gradient(circle,rgba(201,187,166,0.28),transparent_70%)]" />
      <div className="relative inline-block isolate">
        <h2 className="hero-display text-[34px] leading-[1.15]">{title}</h2>
        <Sparkles
          size={14}
          strokeWidth={1.5}
          className="absolute -right-5 -top-1.5 text-[#c2b49d]"
        />
        <span className="absolute left-0 bottom-1 h-2 w-[68%] -z-10 rounded-full bg-gradient-to-r from-[#e8dccd] to-transparent" />
      </div>
      {sub && (
        <div className="mt-2.5 flex items-center gap-2">
          <span className="text-[13px] text-[#7d7361] tracking-[0.16em] font-medium">{sub}</span>
          <span className="text-[#a99b85] text-sm">→</span>
        </div>
      )}
    </div>
  );
};

const placementText = (p) => {
  if (!p) return '';
  const parts = (p.gates || [])
    .filter((g) => g.removed > 0)
    .map((g) => `${g.label} ${g.removed}`);
  if (p.excludedCount > 0) parts.push(`已换掉 ${p.excludedCount}`);
  const detail = parts.length ? `（${parts.join(' · ')}）` : '';
  return `${p.totalDishes} 道里排掉 ${p.totalRemoved} 道${detail}`;
};

// 单条消息气泡：用户/机器人区分；机器人消息可带推荐卡、理由、排除明细与动作
const Bubble = ({ m, onAction, active = false, refreshing = false }) => (
  m.hero ? (
    <HeroMessage text={m.text} />
  ) : (
  <div className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'} mb-3`}>
    <div
      className={`max-w-[88%] px-3.5 py-2.5 rounded-2xl text-sm leading-relaxed ${
        m.role === 'user'
          ? 'bg-orange-500 text-white rounded-br-sm'
          : 'bg-[#fffdf9] text-gray-800 border border-[#eadfd0] shadow-sm rounded-bl-sm'
      }`}
    >
      {m.trace && <TracePanel stages={m.trace} />}

      <p className="whitespace-pre-wrap">{m.text}</p>

      {m.understood && (
        <div className="mt-1.5 inline-flex items-center px-2 py-0.5 rounded-full bg-orange-50 text-orange-600 text-[11px] border border-orange-100">
          {m.understood}
        </div>
      )}

      {m.dishes && (
        <div className="mt-2 space-y-2">
          {m.placement && (
            <p className="text-[11px] text-gray-400">{placementText(m.placement)}</p>
          )}
          {m.dishes.map((d) => (
            <RecommendCard key={d.id} d={d} reasons={m.reasons || []} />
          ))}
        </div>
      )}

      {m.dishItems && (
        <div className="mt-2">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-semibold text-stone-700">
              推荐列表 · {m.dishItems.length} 家店套餐
            </span>
            <span className="text-[10px] text-stone-400">
              {m.paging
                ? `第 ${m.paging.pageIndex + 1}/${m.paging.totalPages} 批 · 按推荐值排序`
                : '按推荐值排序'}
            </span>
          </div>
          {m.placement && (
            <p className="text-[10px] text-stone-400 mb-2">{placementText(m.placement)}</p>
          )}
          <div className={`space-y-2 transition-opacity ${refreshing ? 'opacity-50 pointer-events-none' : ''}`}>
            {m.dishItems.map((item) => (
              <RecommendCard
                key={item.dish.id}
                d={item.dish}
                reasons={item.reasons || []}
                rank={item.rank}
                recommendValue={item.recommendValue}
                comment={item.comment}
                onSelect={
                  active && !refreshing && onAction
                    ? () => onAction({ type: 'selectDish', dishId: item.dish.id })
                    : null
                }
              />
            ))}
          </div>
          {active && !refreshing && onAction && (
            <div className="mt-2.5 flex gap-2">
              <button
                type="button"
                disabled={!m.paging || m.paging.pageIndex <= 0}
                onClick={() => onAction({ type: 'pageList', messageId: m.id, direction: 'prev' })}
                className="flex-1 h-9 rounded-xl border border-[#e6dac8] bg-white/75 text-xs font-medium text-stone-600 hover:bg-white hover:text-stone-800 disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center justify-center gap-1.5 active:scale-[0.99] transition"
              >
                上一批
              </button>
              <button
                type="button"
                disabled={Boolean(m.pagingNoMore)}
                onClick={() => onAction({ type: 'pageList', messageId: m.id, direction: 'next' })}
                className="flex-1 h-9 rounded-xl border border-[#e6dac8] bg-white/75 text-xs font-medium text-stone-600 hover:bg-white hover:text-stone-800 disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center justify-center gap-1.5 active:scale-[0.99] transition"
              >
                下一批
              </button>
            </div>
          )}
          {refreshing && (
            <div className="mt-2.5 w-full h-9 rounded-xl border border-[#e6dac8] bg-white/60 text-xs font-medium text-stone-500 inline-flex items-center justify-center gap-1.5">
              <RefreshCw size={13} className="animate-spin" /> 正在加载下一批…
            </div>
          )}
        </div>
      )}

      {m.actions && active && (
        <div className="mt-2.5 flex gap-2">
          <button
            onClick={() => onAction?.('换一道')}
            className="flex-1 h-8 rounded-lg border border-orange-200 text-orange-600 text-xs font-medium hover:bg-orange-50"
          >
            换一道
          </button>
          <button
            onClick={() => onAction?.('就这个了')}
            className="flex-1 h-8 rounded-lg bg-orange-500 text-white text-xs font-medium hover:bg-orange-600"
          >
            就吃这个
          </button>
        </div>
      )}

      {m.meta && (
        <p className="mt-1.5 text-[10px] text-gray-300">{sourceLabel(m.meta)}</p>
      )}
    </div>
  </div>
  )
);

export default Bubble;
