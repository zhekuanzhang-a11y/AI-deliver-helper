import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Heart, Ban, Utensils, Trash2, Pencil } from 'lucide-react';
import { AVOID_LABELS, CUISINES } from '@/lib/slots';

const Stat = ({ label, value, unit }) => (
  <div className="flex-1 rounded-lg bg-orange-50/70 border border-orange-100 py-2 text-center">
    <p className="text-base font-bold text-orange-600">
      {value}
      <span className="text-[10px] font-normal text-orange-400 ml-0.5">{unit}</span>
    </p>
    <p className="text-[11px] text-gray-500">{label}</p>
  </div>
);

const ToggleGroup = ({ value, onChange, options }) => (
  <div className="flex rounded-lg bg-[#f3ece2] p-0.5">
    {options.map((opt) => (
      <button
        key={opt.label}
        type="button"
        onClick={() => onChange(opt.value)}
        className={`flex-1 h-7 rounded-md text-[11px] font-medium transition ${
          value === opt.value
            ? 'bg-[#4f4a43] text-[#fbf9f4] shadow-sm'
            : 'text-stone-500 hover:text-stone-700'
        }`}
      >
        {opt.label}
      </button>
    ))}
  </div>
);

// 个性化口味：展示口味记忆；可点「高级设置」自行配置（同步长期画像/会话/本地存储）
const MemoryPanel = ({
  open,
  onOpenChange,
  summary,
  onClear,
  onSave,
  preferences,
  canEdit = true,
}) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({
    avoid: [],
    budget: '',
    lightOil: false,
    needStaple: false,
    cuisine: '',
  });

  useEffect(() => {
    if (open) setEditing(false);
  }, [open]);

  const startEdit = () => {
    setDraft({
      avoid: [...(preferences?.avoid || [])],
      budget: typeof preferences?.budget === 'number' ? String(preferences.budget) : '',
      lightOil: Boolean(preferences?.lightOil),
      needStaple: Boolean(preferences?.needStaple),
      cuisine: preferences?.cuisine || '',
    });
    setEditing(true);
  };

  const toggleAvoid = (label) => {
    setDraft((d) => ({
      ...d,
      avoid: d.avoid.includes(label) ? d.avoid.filter((x) => x !== label) : [...d.avoid, label],
    }));
  };

  const saveEdit = () => {
    const num = parseInt(draft.budget, 10);
    const budget = Number.isFinite(num) && num > 0 ? Math.min(500, num) : null;
    onSave?.({
      avoid: draft.avoid,
      budget,
      lightOil: draft.lightOil,
      needStaple: draft.needStaple,
      cuisine: draft.cuisine || null,
    });
    setEditing(false);
    onOpenChange?.(false);
  };

  const s = summary || {
    days: 0,
    meals: 0,
    avgPrice: 0,
    cuisineBars: [],
    constraints: [],
    week: [],
    repeats: [],
  };
  const maxCuisine = Math.max(1, ...s.cuisineBars.map((c) => c.count));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100vw-24px)] max-w-sm max-h-[82vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>个性化口味记忆 🧠</DialogTitle>
        </DialogHeader>

        {editing ? (
          <div className="space-y-3">
            <div>
              <p className="text-xs font-semibold text-stone-700 mb-1.5">忌口（可多选，不选即无忌口）</p>
              <div className="flex flex-wrap gap-1.5">
                {Object.keys(AVOID_LABELS).map((label) => {
                  const active = draft.avoid.includes(label);
                  return (
                    <button
                      key={label}
                      type="button"
                      onClick={() => toggleAvoid(label)}
                      className={`px-2.5 py-1 rounded-full text-[11px] border transition ${
                        active
                          ? 'bg-[#4f4a43] text-[#fbf9f4] border-[#4f4a43]'
                          : 'bg-white text-stone-600 border-[#e6dac8] hover:bg-[#f7f2ea]'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <p className="text-xs font-semibold text-stone-700 mb-1.5">预算上限（元，留空为不限）</p>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min="0"
                  max="500"
                  value={draft.budget}
                  onChange={(e) => setDraft((d) => ({ ...d, budget: e.target.value }))}
                  placeholder="不限"
                  className="w-20 h-8 px-2 rounded-lg border border-[#e6dac8] bg-white text-xs text-stone-700 outline-none focus:border-[#bfb199]"
                />
                {[20, 30, 40].map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setDraft((d) => ({ ...d, budget: String(v) }))}
                    className={`h-8 px-2 rounded-lg text-[11px] border ${
                      draft.budget === String(v)
                        ? 'bg-[#4f4a43] text-[#fbf9f4] border-[#4f4a43]'
                        : 'bg-white text-stone-600 border-[#e6dac8]'
                    }`}
                  >
                    {v}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setDraft((d) => ({ ...d, budget: '' }))}
                  className={`h-8 px-2 rounded-lg text-[11px] border ${
                    draft.budget === ''
                      ? 'bg-[#4f4a43] text-[#fbf9f4] border-[#4f4a43]'
                      : 'bg-white text-stone-600 border-[#e6dac8]'
                  }`}
                >
                  不限
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <p className="text-xs font-semibold text-stone-700 mb-1.5">少油少炸</p>
                <ToggleGroup
                  value={draft.lightOil}
                  onChange={(v) => setDraft((d) => ({ ...d, lightOil: v }))}
                  options={[
                    { label: '要', value: true },
                    { label: '不限', value: false },
                  ]}
                />
              </div>
              <div>
                <p className="text-xs font-semibold text-stone-700 mb-1.5">要有主食</p>
                <ToggleGroup
                  value={draft.needStaple}
                  onChange={(v) => setDraft((d) => ({ ...d, needStaple: v }))}
                  options={[
                    { label: '要', value: true },
                    { label: '不限', value: false },
                  ]}
                />
              </div>
            </div>

            <div>
              <p className="text-xs font-semibold text-stone-700 mb-1.5">菜系偏好</p>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setDraft((d) => ({ ...d, cuisine: '' }))}
                  className={`px-2.5 py-1 rounded-full text-[11px] border ${
                    draft.cuisine === ''
                      ? 'bg-[#4f4a43] text-[#fbf9f4] border-[#4f4a43]'
                      : 'bg-white text-stone-600 border-[#e6dac8]'
                  }`}
                >
                  不限
                </button>
                {CUISINES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setDraft((d) => ({ ...d, cuisine: c }))}
                    className={`px-2.5 py-1 rounded-full text-[11px] border ${
                      draft.cuisine === c
                        ? 'bg-[#4f4a43] text-[#fbf9f4] border-[#4f4a43]'
                        : 'bg-white text-stone-600 border-[#e6dac8]'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="flex-1 h-9 rounded-lg border border-[#e6dac8] bg-white text-xs text-stone-600"
              >
                取消
              </button>
              <button
                type="button"
                onClick={saveEdit}
                className="flex-1 h-9 rounded-lg bg-[#4f4a43] text-[#fbf9f4] text-xs font-medium hover:bg-[#3f3a34]"
              >
                保存到口味记忆
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2 -mt-1">
              <p className="text-[11px] text-gray-400 flex-1">
                偏好来自你说过的话，记录来自你点过的餐。
              </p>
              {canEdit && (
                <button
                  type="button"
                  onClick={startEdit}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#4f4a43] text-[#fbf9f4] text-[11px] font-medium shrink-0 hover:bg-[#3f3a34] active:scale-[0.98] transition"
                >
                  <Pencil size={11} /> 高级设置
                </button>
              )}
            </div>

            <div className="flex gap-2 mt-1">
              <Stat label="记录天数" value={s.days} unit="天" />
              <Stat label="已记餐次" value={s.meals} unit="餐" />
              <Stat label="平均单价" value={s.avgPrice || '—'} unit={s.avgPrice ? '元' : ''} />
            </div>

            <div className="mt-3">
              <p className="text-sm font-semibold text-gray-700 mb-2 flex items-center gap-1.5">
                <Heart size={14} /> 喜欢吃什么
              </p>
              {s.cuisineBars.length ? (
                <div className="space-y-1.5">
                  {s.cuisineBars.map((c) => (
                    <div key={c.name} className="flex items-center gap-2 text-xs">
                      <span className="w-10 text-gray-500 shrink-0">{c.name}</span>
                      <div className="flex-1 h-2 rounded-full bg-orange-50 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#b9ab94]"
                          style={{ width: `${Math.round((c.count / maxCuisine) * 100)}%` }}
                        />
                      </div>
                      <span className="w-6 text-right text-gray-400">{c.count}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-gray-400">还没有记录，推荐后点「选这个」试试</p>
              )}
            </div>

            <div className="mt-3">
              <p className="text-sm font-semibold text-gray-700 mb-2 flex items-center gap-1.5">
                <Ban size={14} /> 当前硬约束
              </p>
              <div className="flex flex-wrap gap-2">
                {s.constraints.length ? (
                  s.constraints.map((t) => (
                    <span
                      key={t}
                      className="px-2.5 py-1 text-xs rounded-full bg-orange-50 text-orange-600 border border-orange-100"
                    >
                      {t}
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-gray-400">暂无非默认约束</span>
                )}
              </div>
            </div>

            <div className="mt-3">
              <p className="text-sm font-semibold text-gray-700 mb-2 flex items-center gap-1.5">
                <Utensils size={14} /> 最近 7 天
              </p>
              <div className="grid grid-cols-7 gap-1">
                {s.week.map((d) => (
                  <div
                    key={d.date}
                    title={d.mealName || '无记录'}
                    className={`rounded-md py-1.5 px-0.5 text-center border ${
                      d.rest ? 'bg-orange-50 border-orange-100' : 'bg-amber-50/40 border-gray-100'
                    } ${d.today ? 'ring-2 ring-[#8f8574] ring-offset-1' : ''}`}
                  >
                    <p className="text-[10px] text-gray-400">周{d.weekday}</p>
                    <p className="text-[11px] font-medium text-gray-600">{d.label}</p>
                    <p className="text-[10px] text-gray-500 truncate mt-0.5">
                      {d.mealName ? d.mealName.slice(0, 4) : '·'}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            {s.repeats.length > 0 && (
              <div className="mt-3">
                <p className="text-sm font-semibold text-gray-700 mb-2">重复点过 Top3</p>
                <div className="flex flex-wrap gap-2">
                  {s.repeats.map((r) => (
                    <span
                      key={r.name}
                      className="px-2.5 py-1 text-xs rounded-full bg-orange-100 text-orange-700"
                    >
                      {r.name} × {r.count}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <button
              onClick={onClear}
              className="mt-3 w-full h-9 rounded-lg bg-gray-100 text-gray-500 text-sm flex items-center justify-center gap-1.5 hover:bg-gray-200"
            >
              <Trash2 size={14} /> 清空记忆
            </button>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default MemoryPanel;
