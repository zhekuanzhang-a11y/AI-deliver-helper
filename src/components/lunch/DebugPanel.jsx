import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Bug, Database, Trash2, Copy, Check } from 'lucide-react';
import { listAppCache, todayStr } from '@/lib/storage';

const fmtBytes = (n) => (n > 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`);

// 调试工具包：查看缓存占用 / 状态快照，并支持一键清空缓存数据
const DebugPanel = ({ open, onOpenChange, state, onClearCache }) => {
  const [cache, setCache] = useState([]);
  const [confirming, setConfirming] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open) {
      setCache(listAppCache());
      setConfirming(false);
      setCopied(false);
    }
  }, [open]);

  const totalBytes = cache.reduce((sum, item) => sum + item.bytes, 0);
  const snapshot = {
    date: state?.date || todayStr(),
    step: state?.step,
    slots: state?.slots,
    answered: state?.answered,
    asked: state?.asked,
    excludeIds: state?.excludeIds,
    lastListIds: state?.lastListIds,
    profile: state?.profile,
  };

  const copySnapshot = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify({ state: snapshot, cache }, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100vw-24px)] max-w-sm max-h-[82vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Bug size={16} className="text-[#4f4a43]" /> 调试工具包
          </DialogTitle>
        </DialogHeader>
        <p className="text-[11px] text-gray-400 -mt-1">
          仅用于本地调试：查看缓存与状态，或清空全部缓存重新开始
        </p>

        <div className="mt-2 rounded-xl border border-[#eadfd0] bg-[#fffdf9] p-3">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-stone-700 flex items-center gap-1.5">
              <Database size={13} className="text-[#6f685c]" /> 缓存数据
            </span>
            <span className="text-[10px] text-stone-400">
              {cache.length} 项 · {fmtBytes(totalBytes)}
            </span>
          </div>
          {cache.length ? (
            <ul className="space-y-1 max-h-32 overflow-y-auto">
              {cache.map((item) => (
                <li key={item.key} className="flex items-center justify-between gap-2 text-[10px]">
                  <span className="text-stone-500 truncate font-mono">{item.key}</span>
                  <span className="text-stone-400 shrink-0">{fmtBytes(item.bytes)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[11px] text-stone-400">暂无缓存数据</p>
          )}
        </div>

        <div className="mt-2 rounded-xl border border-[#eadfd0] bg-[#fffdf9] p-3">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-xs font-semibold text-stone-700">当前状态快照</span>
            <button
              onClick={copySnapshot}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#f3ece2] text-[10px] text-stone-500 hover:bg-[#ece3d6]"
            >
              {copied ? <Check size={11} /> : <Copy size={11} />}
              {copied ? '已复制' : '复制 JSON'}
            </button>
          </div>
          <pre className="text-[10px] leading-relaxed text-stone-500 bg-[#f7f2ea] rounded-lg p-2 max-h-32 overflow-auto whitespace-pre-wrap break-words">
            {JSON.stringify(snapshot, null, 2)}
          </pre>
        </div>

        <div className="mt-3">
          {!confirming ? (
            <button
              onClick={() => setConfirming(true)}
              className="w-full h-9 rounded-lg bg-[#8c5a50] text-[#fffaf5] text-xs font-medium flex items-center justify-center gap-1.5 hover:bg-[#7a4b43] transition"
            >
              <Trash2 size={14} /> 清空缓存数据
            </button>
          ) : (
            <div className="rounded-xl border border-[#e2c9c2] bg-[#fdf5f2] p-3">
              <p className="text-xs text-[#7a4b43] text-center mb-2">
                确认清空全部缓存？将删除偏好、餐次、历史对话并回到开屏
              </p>
              <div className="flex gap-2">
                <button
                  onClick={() => setConfirming(false)}
                  className="flex-1 h-8 rounded-lg bg-white border border-[#eadfd0] text-xs text-stone-600"
                >
                  取消
                </button>
                <button
                  onClick={onClearCache}
                  className="flex-1 h-8 rounded-lg bg-[#8c5a50] text-[#fffaf5] text-xs font-medium hover:bg-[#7a4b43]"
                >
                  确认清空
                </button>
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default DebugPanel;
