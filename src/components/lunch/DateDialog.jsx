import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { CalendarDays } from 'lucide-react';
import { addDays, weekdayLabel, isRestDay } from '@/lib/storage';

// 日期选择：点击顶栏日期后打开，可查看最近日期或任意历史日期的对话
const DateDialog = ({ open, onOpenChange, currentDate, today, savedDates = [], onSelect }) => {
  const recent = Array.from({ length: 7 }, (_, i) => addDays(today, -i));
  const dates = [...new Set([...recent, ...savedDates, currentDate])]
    .filter((d) => d && d <= today)
    .sort()
    .reverse()
    .slice(0, 14);
  const savedSet = new Set(savedDates);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <CalendarDays size={16} className="text-[#4f4a43]" /> 选择日期查看对话
          </DialogTitle>
        </DialogHeader>
        <p className="text-[11px] text-gray-400 -mt-1">每个自然日一段独立对话，选中后只读查看</p>

        <div className="mt-1 space-y-1.5">
          {dates.map((d) => {
            const active = d === currentDate;
            const hasRecord = savedSet.has(d);
            return (
              <button
                key={d}
                onClick={() => onSelect(d)}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-lg border text-left text-xs transition ${
                  active
                    ? 'bg-[#ece3d6] border-[#c9bba6] text-[#4f4a43]'
                    : 'bg-[#fffdf9] border-[#eadfd0] text-gray-700 hover:bg-[#f7f2ea]'
                }`}
              >
                <span className="flex items-center gap-2">
                  <span>{weekdayLabel(d)}</span>
                  {d === today && (
                    <span className="px-1.5 py-px rounded bg-[#dccfbd] text-[#4f4a43] text-[10px]">今天</span>
                  )}
                  {isRestDay(d) && (
                    <span className="px-1.5 py-px rounded bg-orange-100 text-orange-700 text-[10px]">休</span>
                  )}
                </span>
                <span className={`text-[10px] ${hasRecord ? 'text-[#877c68]' : 'text-gray-300'}`}>
                  {hasRecord ? '有对话' : '无对话'}
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-3 pt-3 border-t border-orange-100">
          <label className="text-[11px] text-gray-500 block mb-1.5">或选择更早日期</label>
          <input
            type="date"
            max={today}
            value={currentDate}
            onChange={(e) => {
              if (e.target.value) onSelect(e.target.value);
            }}
            className="w-full h-9 px-3 rounded-lg border border-[#e4d8c7] bg-[#fffdf9] text-xs text-gray-700 outline-none focus:border-[#bfb199]"
          />
        </div>

        {currentDate !== today && (
          <button
            onClick={() => onSelect(today)}
            className="mt-2 w-full h-9 rounded-lg bg-orange-500 text-white text-xs font-medium hover:bg-orange-600"
          >
            回到今天
          </button>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default DateDialog;
