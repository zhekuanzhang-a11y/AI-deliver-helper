// sug / 追问选项：每个占一行，文字与箭头 → 用浅色 span 包裹
const OptionChips = ({ chips, onPick, label }) => (
  <div className="mb-4 pl-1">
    {label && <p className="text-[10px] tracking-[0.12em] text-stone-400 mb-2">{label}</p>}
    <div className="flex flex-col items-start gap-1.5">
      {chips.map((c) => (
        <button
          key={c}
          type="button"
          onClick={() => onPick(c)}
          className="group block w-fit max-w-full text-left active:scale-[0.98] transition"
        >
          <span className="inline-flex items-center gap-2 rounded-xl bg-[#f3ece2]/85 border border-[#ece3d6] px-3 py-1.5 text-xs text-stone-600 shadow-[0_1px_2px_rgba(79,74,67,0.04)] group-hover:bg-[#fffdf9] group-hover:border-[#d9cbb8] group-hover:text-stone-800 transition">
            <span>{c}</span>
            <span className="text-[#a99b85] group-hover:text-[#6f685c] transition">→</span>
          </span>
        </button>
      ))}
    </div>
  </div>
);

export default OptionChips;
