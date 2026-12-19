import { useState } from 'react';
import { ListChecks, ChevronDown, ChevronUp, Check } from 'lucide-react';

const HIDE_IN_SUMMARY = ['待确认', '不限', '开启'];

// 我的需求卡片：默认收起；头部展示状态与摘要 chips，展开为 2 列小卡片
const RequirementsBar = ({ data }) => {
  const [open, setOpen] = useState(false);
  const { items = [], excludeCount = 0 } = data || {};
  const pendingCount = items.filter((i) => !i.done).length;
  const doneCount = items.filter((i) => i.done).length;
  const summary = items.filter((i) => !HIDE_IN_SUMMARY.includes(i.value));

  return (
    <div className="mx-4 mt-3 mb-2 rounded-2xl border border-[#eadfd0] bg-gradient-to-br from-[#fffdf9] to-[#f6f0e6] shadow-[0_6px_20px_rgba(79,74,67,0.07)] overflow-hidden">
      <button
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center gap-2.5 px-3 py-2.5 text-left"
      >
        <span className="relative w-8 h-8 rounded-xl bg-[#4f4a43] text-[#fbf9f4] flex items-center justify-center shrink-0 shadow-sm">
          <ListChecks size={15} />
          {pendingCount === 0 && (
            <span className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full bg-[#b9ab94] text-white flex items-center justify-center border border-[#fffdf9]">
              <Check size={10} />
            </span>
          )}
        </span>
        <span className="flex-1 min-w-0 flex items-center gap-2">
          <span className="text-sm font-semibold text-stone-800">我的需求</span>
          <span
            className={`px-1.5 py-px rounded-full text-[10px] font-medium ${
              pendingCount
                ? 'bg-[#f0e6d7] text-[#877c68]'
                : 'bg-[#ece3d6] text-[#4f4a43]'
            }`}
          >
            {pendingCount ? `待确认 ${pendingCount} 项` : `${doneCount}/${items.length} 已就绪`}
          </span>
        </span>
        {excludeCount > 0 && (
          <span className="px-2 py-0.5 rounded-full bg-white/80 text-[10px] text-stone-400 border border-[#efe6d9] shrink-0">
            排除 {excludeCount}
          </span>
        )}
        <span
          className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 transition ${
            open
              ? 'bg-[#4f4a43] text-[#fbf9f4]'
              : 'bg-white/80 text-stone-500 border border-[#efe6d9]'
          }`}
        >
          {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </span>
      </button>

      {open ? (
        <div className="px-3 pb-3">
          <div className="grid grid-cols-2 gap-1.5">
            {items.map((it) => (
              <div
                key={it.key}
                className={`rounded-xl border px-2.5 py-2 bg-white/85 ${
                  it.done ? 'border-[#efe6d9]' : 'border-[#e2d3bd]'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] text-stone-400">{it.label}</span>
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      it.done ? 'bg-[#b9ab94]' : 'bg-[#c9bba6]'
                    }`}
                  />
                </div>
                <p
                  className={`mt-1 text-xs font-medium truncate ${
                    it.done ? 'text-stone-800' : 'text-[#8a7a5f]'
                  }`}
                  title={it.value}
                >
                  {it.value}
                </p>
                {(it.sources || []).length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {it.sources.map((src) => (
                      <span
                        key={src}
                        className="px-1.5 py-px rounded-md bg-[#f3ece2] text-[9px] text-stone-400"
                      >
                        {src}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="px-3 pb-2.5">
          {summary.length ? (
            <div className="flex flex-wrap gap-1.5">
              {summary.map((it) => (
                <span
                  key={it.key}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/85 border border-[#efe6d9] text-[10px] text-stone-600 shadow-[0_1px_2px_rgba(79,74,67,0.04)]"
                >
                  <span className="text-stone-400">{it.label}</span>
                  <span className="font-medium">{it.value}</span>
                </span>
              ))}
            </div>
          ) : (
            <div className="flex flex-wrap gap-1.5 text-[10px] text-stone-400">
              <span className="px-2 py-1 rounded-lg bg-white/70 border border-dashed border-[#e4d8c7]">
                说说忌口
              </span>
              <span className="px-2 py-1 rounded-lg bg-white/70 border border-dashed border-[#e4d8c7]">
                预算
              </span>
              <span className="px-2 py-1 rounded-lg bg-white/70 border border-dashed border-[#e4d8c7]">
                想吃的口味
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default RequirementsBar;
