import { Brain, CalendarDays, ChevronDown, Sun, Moon } from 'lucide-react';

const formatDateShort = (date) => {
  const [, m, d] = date.split('-').map(Number);
  return `${m}月${d}日`;
};

const getPeriod = () => {
  const h = new Date().getHours();
  if (h >= 5 && h < 9) return '早上';
  if (h >= 9 && h < 11) return '上午';
  if (h >= 11 && h < 14) return '中午';
  if (h >= 14 && h < 17) return '下午';
  if (h >= 17 && h < 21) return '晚上';
  return '宵夜';
};

// 顶栏信息层级：① 日期（可点）+ 时段 + 吃什么 ② 右侧低频工具
// 「休息日」不在这里露出，只在点击日期后的日期面板中按天呈现
const HeaderBar = ({ date, isToday = true, badgeCount = 0, onOpenMemory, onOpenDate }) => {
  const period = getPeriod();
  return (
    <div className="px-4 pt-3 pb-2.5 bg-gradient-to-r from-[#f4ede2] to-[#ede4d6] text-stone-800 shadow-sm border-b border-[#e4d8c7]">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center flex-wrap gap-x-1.5 gap-y-1">
            <button
              onClick={onOpenDate}
              title="点击日期切换会话"
              className="group inline-flex items-center gap-1 rounded-xl bg-white/85 border border-[#e6dac8] px-2 py-1 text-xs font-semibold text-stone-700 shadow-sm hover:bg-white active:scale-[0.98] transition"
            >
              <CalendarDays size={13} className="text-[#6f685c]" />
              <span>{formatDateShort(date)}</span>
              {!isToday && (
                <span className="px-1 py-px rounded bg-[#dccfbd] text-[9px] text-[#4f4a43]">历史</span>
              )}
              <ChevronDown size={12} className="text-stone-400 group-hover:translate-y-px transition" />
            </button>
            <span className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded-full bg-white/55 text-[#6f685c]">
              {period === '晚上' || period === '宵夜' ? <Moon size={11} /> : <Sun size={11} />}
              {period}
            </span>
            <h1 className="hero-display text-[22px] leading-none">吃什么</h1>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={onOpenMemory}
            title="个性化口味"
            className="inline-flex items-center gap-1.5 h-8 pl-2.5 pr-2.5 rounded-full bg-[#4f4a43] text-[#fbf9f4] text-[11px] font-medium shadow-[0_2px_8px_rgba(79,74,67,0.25)] hover:bg-[#3f3a34] active:scale-[0.98] transition"
          >
            <Brain size={14} />
            <span className="ui-serif text-[12px] font-semibold">个性化口味</span>
            {badgeCount > 0 && (
              <span className="min-w-[16px] h-4 px-1 rounded-full bg-[#fbf9f4] text-[#4f4a43] text-[10px] font-bold flex items-center justify-center">
                {badgeCount}
              </span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

export default HeaderBar;
