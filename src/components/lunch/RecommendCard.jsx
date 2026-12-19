import { useState } from 'react';
import { ChevronDown, ChevronUp, Check } from 'lucide-react';
import { DISH_BY_ID, SPICE_LABELS } from '@/data/dishes';

// 套餐推荐卡：简洁信息层级 + 推荐值进度条；只展示店铺评分，不展示食物评分
const RecommendCard = ({
  d,
  reasons = [],
  rank = null,
  recommendValue = null,
  comment = '',
  onSelect = null,
}) => {
  const [imgError, setImgError] = useState(false);
  const [showReasons, setShowReasons] = useState(rank === null);
  const comboName = d.combo?.name || d.name;
  const comboIncludes = (d.combo?.includes || [d.name]).join(' + ');
  const latest = DISH_BY_ID[d.id];
  const rawRating = Number(d.shopRating ?? latest?.shopRating);
  const shopRating = Number.isFinite(rawRating) && rawRating > 0 ? rawRating : 4.5;
  const spiceLabel = d.spiceLabel || latest?.spiceLabel || SPICE_LABELS[d.spicy] || '不辣';

  return (
    <div className="rounded-xl border border-[#eadfd0] bg-[#fffdf9] p-3 shadow-[0_2px_10px_rgba(79,74,67,0.05)] hover:shadow-[0_4px_16px_rgba(79,74,67,0.08)] transition">
      <div className="flex items-start gap-3">
        {imgError ? (
          <div className="w-14 h-14 rounded-lg bg-orange-50 flex items-center justify-center text-2xl shrink-0">
            🍱
          </div>
        ) : (
          <img
            src={`https://nocode.meituan.com/photo/search?keyword=${encodeURIComponent(d.ingredients[0])},美食&width=120&height=120`}
            alt={d.name}
            onError={() => setImgError(true)}
            className="w-14 h-14 rounded-lg object-cover shrink-0"
          />
        )}
        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <p className="font-semibold text-stone-800 text-sm truncate flex items-center gap-1.5">
              {rank !== null && (
                <span className="w-5 h-5 rounded-full text-[10px] font-bold flex items-center justify-center shrink-0 bg-orange-500 text-white">
                  {rank}
                </span>
              )}
              <span className="truncate">{comboName}</span>
            </p>
            <div className="text-right shrink-0">
              {recommendValue !== null && (
                <div className="mb-0.5 px-1.5 py-0.5 rounded-md bg-[#ece3d6] text-[#4f4a43] text-[10px] font-semibold whitespace-nowrap">
                  推荐值 {recommendValue}
                </div>
              )}
              <span className="text-orange-500 font-bold">¥{d.price}</span>
            </div>
          </div>
          <p className="text-[11px] text-stone-500 mt-0.5 truncate">
            {d.shop} · {d.cuisine}
            <span className="text-[#8f7a56] font-medium"> · 店铺评分 ★ {shopRating.toFixed(1)}</span>
          </p>
          <p className="text-[11px] text-stone-500 mt-1 leading-4 line-clamp-2">套餐：{comboIncludes}</p>
          <p className="text-[11px] text-stone-500 mt-1 leading-4 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <span className={d.spicy > 0 ? 'text-[#a05a45] font-medium' : 'text-stone-500'}>
              辣度 {spiceLabel}
              {d.spicy ? ` ${'🌶'.repeat(d.spicy)}` : ''}
            </span>
            <span className="text-stone-300">·</span>
            <span>{d.kcal}千卡</span>
            <span className="text-stone-300">·</span>
            <span>油量{'🛢'.repeat(d.oil)}</span>
            {d.fried ? <span className="text-stone-300">· 油炸</span> : null}
            <span className="text-stone-300">·</span>
            <span>{d.staple ? '有主食' : '无主食'}</span>
          </p>
          {recommendValue !== null && (
            <div className="mt-2 h-1 rounded-full bg-[#f3ece2] overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#c9bba6] to-[#8f8574]"
                style={{ width: `${Math.max(4, Math.min(100, recommendValue))}%` }}
              />
            </div>
          )}
        </div>
      </div>

      {comment && (
        <p className="mt-2 text-[11px] text-[#7d7361] leading-relaxed">模型推荐：{comment}</p>
      )}

      {reasons.length > 0 && (
        <div className="mt-2">
          <button
            type="button"
            onClick={() => setShowReasons((v) => !v)}
            className="inline-flex items-center gap-1 text-[10px] text-stone-400 hover:text-stone-600 transition"
          >
            {showReasons ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
            推荐理由（{reasons.length}）
          </button>
          {showReasons && (
            <ul className="mt-1.5 pt-1.5 border-t border-orange-50 space-y-1">
              {reasons.map((r, i) => (
                <li key={`${r.key}-${i}`} className="text-xs text-gray-600 flex items-start gap-1.5">
                  <span className="text-[#a99b85] mt-px">•</span>
                  <span className="flex-1">{r.label}</span>
                  {typeof r.delta === 'number' && (
                    <span className="text-[#7d7361] font-medium shrink-0">+{r.delta}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {onSelect && (
        <button
          onClick={onSelect}
          className="mt-2.5 w-full h-9 rounded-lg bg-orange-500 text-white text-xs font-medium hover:bg-orange-600 active:scale-[0.99] transition inline-flex items-center justify-center gap-1.5"
        >
          <Check size={14} /> 选这个
        </button>
      )}
    </div>
  );
};

export default RecommendCard;
