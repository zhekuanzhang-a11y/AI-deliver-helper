import { useState } from 'react';
import { Sparkles, ChevronDown, ChevronUp } from 'lucide-react';

// 已完成环节：默认折叠；点击展开细节（与最终 TracePanel 风格一致）
const DoneStage = ({ stage, index, last }) => {
  const [open, setOpen] = useState(false);
  const detail = (stage.detail || []).filter(Boolean);
  return (
    <div className="relative flex gap-2">
      <div className="flex flex-col items-center shrink-0">
        <span className="w-5 h-5 rounded-full text-[9px] font-bold flex items-center justify-center border shrink-0 bg-orange-100 text-orange-600 border-[#e6dac8]">
          {index + 1}
        </span>
        {!last && <span className="flex-1 w-px bg-[#e6dac8] my-0.5" />}
      </div>
      <div className="flex-1 min-w-0 pb-1.5">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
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
          <span className="text-[9px] text-stone-300 shrink-0 mt-0.5 group-hover:text-stone-500">
            {open ? '收起' : '展开'}
          </span>
          {open ? (
            <ChevronUp size={12} className="text-stone-400 shrink-0 mt-0.5" />
          ) : (
            <ChevronDown size={12} className="text-stone-300 shrink-0 mt-0.5 group-hover:text-stone-500" />
          )}
        </button>
        {open && detail.length > 0 && (
          <div className="mt-1.5 rounded-lg bg-white/85 border border-[#efe6d9] px-2.5 py-2 space-y-1">
            {detail.map((d, i) => (
              <p key={i} className="text-[10px] text-stone-500 leading-relaxed break-words whitespace-pre-wrap">
                {d}
              </p>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

// 流式中的环节：常开，显示已输出的细节与模型原始 token 流
const ActiveStage = ({ stage, index, last }) => {
  const detail = (stage.detail || []).filter(Boolean);
  return (
    <div className="relative flex gap-2">
      <div className="flex flex-col items-center shrink-0">
        <span className="w-5 h-5 rounded-full text-[9px] font-bold flex items-center justify-center shrink-0 bg-[#4f4a43] text-[#fbf9f4]">
          {index + 1}
        </span>
        {!last && <span className="flex-1 w-px bg-[#e6dac8] my-0.5" />}
      </div>
      <div className="flex-1 min-w-0 pb-1.5">
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-stone-800">
          {stage.title}
          <span className="inline-flex items-center gap-0.5">
            <span className="w-1 h-1 rounded-full bg-[#8f8574] animate-bounce" />
            <span className="w-1 h-1 rounded-full bg-[#8f8574] animate-bounce [animation-delay:120ms]" />
            <span className="w-1 h-1 rounded-full bg-[#8f8574] animate-bounce [animation-delay:240ms]" />
          </span>
        </div>
        {stage.summary && (
          <p className="text-[10px] text-stone-500 mt-0.5 leading-4">{stage.summary}</p>
        )}
        {detail.length > 0 && (
          <div className="mt-1.5 rounded-lg bg-white/85 border border-[#efe6d9] px-2.5 py-2 space-y-1">
            {detail.map((d, i) => (
              <p key={i} className="text-[10px] text-stone-500 leading-relaxed break-words whitespace-pre-wrap">
                {d}
              </p>
            ))}
          </div>
        )}
        {stage.streamText && (
          <div className="mt-1.5 rounded-lg bg-white/80 border border-[#efe6d9] px-2.5 py-1.5">
            <p className="text-[9px] text-stone-400 mb-0.5">AI 实时输出</p>
            <p className="text-[10px] text-stone-500 leading-relaxed break-words whitespace-pre-wrap max-h-20 overflow-hidden">
              {String(stage.streamText).slice(-360)}
              <span className="inline-block w-1.5 h-3 bg-stone-400 ml-0.5 align-middle animate-pulse" />
            </p>
          </div>
        )}
      </div>
    </div>
  );
};

// 流式思考过程：环节逐个出现、实时输出，完成即自动折叠
const LiveThinking = ({ stages = [] }) => {
  const doneCount = stages.filter((s) => s.status === 'done').length;
  return (
    <div className="flex justify-start mb-3">
      <div className="w-full max-w-[92%] rounded-xl bg-[#f7f2ea]/90 border border-[#eee5d8] p-2.5 shadow-sm">
        <div className="flex items-center gap-2 mb-2">
          <span className="w-6 h-6 rounded-lg bg-[#ece3d6] flex items-center justify-center shrink-0">
            <Sparkles size={13} className="text-[#6f685c] animate-pulse" />
          </span>
          <div className="flex-1 min-w-0">
            <p className="text-[11px] font-semibold text-stone-700 leading-3">AI 正在思考…</p>
            <p className="text-[9px] text-stone-400 mt-0.5">
              每个环节输出完成后自动折叠，点击已折叠环节可展开
            </p>
          </div>
          {stages.length > 0 && (
            <span className="text-[9px] text-stone-400 shrink-0">
              {doneCount}/{stages.length}
            </span>
          )}
        </div>
        {stages.length === 0 ? (
          <p className="text-[10px] text-stone-400 py-1">正在准备…</p>
        ) : (
          <div>
            {stages.map((s, i) =>
              s.status === 'streaming' ? (
                <ActiveStage key={`${s.key}-streaming`} stage={s} index={i} last={i === stages.length - 1} />
              ) : (
                <DoneStage key={`${s.key}-done-${i}`} stage={s} index={i} last={i === stages.length - 1} />
              )
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default LiveThinking;
