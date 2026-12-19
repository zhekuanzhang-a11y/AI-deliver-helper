import { useState } from 'react';
import { Sparkles, ChevronDown, ChevronUp } from 'lucide-react';

const TraceStep = ({ stage, index, last, open, onToggle }) => {
  const details = (stage.detail || []).filter(Boolean);
  return (
    <div className="relative flex gap-2">
      <div className="flex flex-col items-center shrink-0">
        <span
          className={`w-5 h-5 rounded-full text-[9px] font-bold flex items-center justify-center border shrink-0 transition ${
            open
              ? 'bg-[#4f4a43] text-[#fbf9f4] border-[#4f4a43]'
              : 'bg-orange-100 text-orange-600 border-[#e6dac8]'
          }`}
        >
          {index + 1}
        </span>
        {!last && <span className="flex-1 w-px bg-[#e6dac8] my-0.5" />}
      </div>
      <div className="flex-1 min-w-0 pb-1.5">
        <button
          type="button"
          onClick={onToggle}
          className="w-full flex items-start gap-1.5 text-left group"
        >
          <span className="flex-1 min-w-0">
            <span className="flex items-center flex-wrap gap-1.5 text-[11px] font-medium text-stone-700">
              {stage.title}
              {typeof stage.ms === 'number' && stage.ms > 0 && (
                <span className="px-1 py-px rounded bg-white/80 border border-[#efe6d9] text-[9px] text-stone-400 font-normal">
                  {stage.ms}ms
                </span>
              )}
            </span>
            <span className="block text-[10px] text-stone-400 leading-4 mt-0.5 break-words">
              {stage.summary}
            </span>
          </span>
          <span className="text-[9px] text-stone-300 shrink-0 mt-0.5 group-hover:text-stone-500 transition">
            {open ? '收起' : '展开'}
          </span>
          {open ? (
            <ChevronUp size={12} className="text-stone-400 shrink-0 mt-0.5" />
          ) : (
            <ChevronDown size={12} className="text-stone-300 shrink-0 mt-0.5 group-hover:text-stone-500" />
          )}
        </button>
        {open && details.length > 0 && (
          <div className="mt-1.5 rounded-lg bg-white/85 border border-[#efe6d9] px-2.5 py-2 space-y-1">
            {details.map((d, i) => (
              <p
                key={i}
                className="text-[10px] text-stone-500 leading-relaxed break-words whitespace-pre-wrap"
              >
                {d}
              </p>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

// 一个回合的决策过程：所有环节完成后默认折叠；支持单步展开与一键展开/收起
const TracePanel = ({ stages = [] }) => {
  const [openMap, setOpenMap] = useState({});
  const allOpen = stages.length > 0 && stages.every((_, i) => openMap[i]);

  const toggle = (i) => setOpenMap((m) => ({ ...m, [i]: !m[i] }));
  const toggleAll = () => {
    if (allOpen) {
      setOpenMap({});
    } else {
      const next = {};
      stages.forEach((_, i) => {
        next[i] = true;
      });
      setOpenMap(next);
    }
  };

  return (
    <div className="mb-2 rounded-xl bg-[#f7f2ea]/90 border border-[#eee5d8] p-2.5">
      <div className="flex items-center gap-2 mb-2">
        <span className="w-6 h-6 rounded-lg bg-[#ece3d6] flex items-center justify-center shrink-0">
          <Sparkles size={13} className="text-[#6f685c]" />
        </span>
        <div className="flex-1 min-w-0">
          <p className="text-[11px] font-semibold text-stone-700 leading-3">AI 思考过程</p>
          <p className="text-[9px] text-stone-400 mt-0.5">
            {stages.length} 个环节 · 已完成并折叠，点击展开
          </p>
        </div>
        {stages.length > 0 && (
          <button
            type="button"
            onClick={toggleAll}
            className="text-[10px] text-stone-500 px-2 py-0.5 rounded-full bg-white/80 border border-[#efe6d9] hover:bg-white shrink-0 transition"
          >
            {allOpen ? '收起全部' : '展开全部'}
          </button>
        )}
      </div>
      <div>
        {stages.map((s, i) => (
          <TraceStep
            key={`${s.key}-${i}`}
            stage={s}
            index={i}
            last={i === stages.length - 1}
            open={Boolean(openMap[i])}
            onToggle={() => toggle(i)}
          />
        ))}
      </div>
    </div>
  );
};

export default TracePanel;
