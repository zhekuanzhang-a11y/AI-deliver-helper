import { useEffect, useRef, useState } from 'react';
import { Send, Mic } from 'lucide-react';

const LONG_PRESS_MS = 350;

// 底部输入栏：文字输入 + 语音（点击麦克风）；APP/触屏端长按输入框按住说话，松开发送
const InputBar = ({ onSend, disabled, encourageVoice = false }) => {
  const [value, setValue] = useState('');
  const [listening, setListening] = useState(false);
  const [holding, setHolding] = useState(false);
  const [hint, setHint] = useState('');

  const recRef = useRef(null);
  const inputRef = useRef(null);
  const pressTimerRef = useRef(null);
  const longPressRef = useRef(false);
  const hintTimerRef = useRef(null);

  const showHint = (text, ms = 3000) => {
    setHint(text);
    if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
    if (ms > 0) hintTimerRef.current = setTimeout(() => setHint(''), ms);
  };

  const submit = (text) => {
    const t = String(text || '').trim();
    if (!t || disabled) return;
    onSend(t);
    setValue('');
  };

  const getSR = () =>
    typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null;

  const startRecognition = () => {
    const SR = getSR();
    if (!SR) {
      showHint('当前浏览器不支持语音识别，请直接打字');
      return null;
    }
    try {
      const rec = new SR();
      rec.lang = 'zh-CN';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.continuous = false;
      recRef.current = rec;
      rec.onstart = () => {
        setListening(true);
        setHint('');
      };
      rec.onresult = (e) => {
        const t = e.results?.[0]?.[0]?.transcript || '';
        if (t) {
          setHint('');
          submit(t);
        } else {
          showHint('没听清，再说一次或直接打字');
        }
      };
      rec.onerror = (e) => {
        if (e?.error === 'aborted') return;
        if (e?.error === 'not-allowed' || e?.error === 'service-not-allowed') {
          showHint('麦克风未授权，请在浏览器允许麦克风后重试');
        } else if (e?.error === 'no-speech') {
          showHint('没听清，再说一次或直接打字');
        } else {
          showHint('没听清，直接打字也行');
        }
      };
      rec.onend = () => {
        setListening(false);
        setHolding(false);
        recRef.current = null;
      };
      rec.start();
      return rec;
    } catch {
      showHint('语音不可用，请直接打字');
      return null;
    }
  };

  const stopRecognition = () => {
    try {
      recRef.current?.stop?.();
    } catch {
      // ignore
    }
  };

  const handleMicClick = () => {
    if (disabled) return;
    if (listening) {
      stopRecognition();
      return;
    }
    startRecognition();
  };

  const clearPressTimer = () => {
    if (pressTimerRef.current) {
      clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
  };

  const onInputPointerDown = (e) => {
    if (disabled || listening) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    // 触屏/手写笔：阻止默认聚焦与长按菜单，改为 350ms 后进入按住说话
    if (e.pointerType !== 'mouse') e.preventDefault();
    longPressRef.current = false;
    clearPressTimer();
    pressTimerRef.current = setTimeout(() => {
      longPressRef.current = true;
      setHolding(true);
      try {
        inputRef.current?.blur?.();
      } catch {
        // ignore
      }
      const rec = startRecognition();
      if (!rec) {
        setHolding(false);
        longPressRef.current = false;
      }
    }, LONG_PRESS_MS);
  };

  const finishPress = (e) => {
    clearPressTimer();
    const wasLong = longPressRef.current;
    if (wasLong) {
      longPressRef.current = false;
      setHolding(false);
      stopRecognition();
      if (e?.pointerType !== 'mouse') e?.preventDefault?.();
    }
    return wasLong;
  };

  const onInputPointerUp = (e) => {
    const wasLong = finishPress(e);
    // 触屏快速点按：手动聚焦，正常弹出键盘
    if (!wasLong && e.pointerType !== 'mouse') {
      try {
        inputRef.current?.focus?.();
      } catch {
        // ignore
      }
    }
  };

  const onInputPointerCancel = (e) => {
    finishPress(e);
  };

  const onInputPointerLeave = (e) => {
    // 鼠标按住移出输入框时取消/结束；触屏不用 leave 结束，避免误停
    if (e.pointerType === 'mouse') finishPress(e);
  };

  useEffect(
    () => () => {
      clearPressTimer();
      if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
      try {
        recRef.current?.abort?.();
      } catch {
        // ignore
      }
    },
    []
  );

  return (
    <div className="bg-[#fbf8f3] border-t border-[#eadfd0]">
      {(listening || holding) && (
        <div className="mx-3 mt-2 rounded-xl border border-orange-300 bg-orange-50 px-3 py-2 flex items-center gap-2 text-xs text-orange-700">
          <Mic size={14} className="animate-pulse shrink-0" />
          <span className="flex-1">
            {holding
              ? listening
                ? '长按说话中…松开结束并发送'
                : '正在准备麦克风…'
              : '正在听…说完自动识别'}
          </span>
          <span className="flex items-center gap-0.5">
            <span className="w-1 h-1 rounded-full bg-[#a99b85] animate-bounce" />
            <span className="w-1 h-1 rounded-full bg-[#a99b85] animate-bounce [animation-delay:120ms]" />
            <span className="w-1 h-1 rounded-full bg-[#a99b85] animate-bounce [animation-delay:240ms]" />
          </span>
        </div>
      )}

      {hint && (
        <p className="px-4 pt-1.5 text-[11px] text-gray-400">{hint}</p>
      )}

      <div className="p-3 flex items-center gap-2">
        <button
          onClick={handleMicClick}
          disabled={disabled}
          title={listening ? '正在听…点击结束' : '语音输入'}
          className={`w-9 h-9 shrink-0 rounded-full flex items-center justify-center transition ${
            listening
              ? 'bg-orange-500 text-white ring-2 ring-[#d9cbb8]'
              : encourageVoice
              ? 'bg-orange-500 text-white ring-4 ring-[#ece3d6]'
              : 'bg-orange-100 text-orange-600'
          } disabled:opacity-50`}
        >
          <Mic size={18} />
        </button>
        <input
          ref={inputRef}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit(value)}
          onPointerDown={onInputPointerDown}
          onPointerUp={onInputPointerUp}
          onPointerCancel={onInputPointerCancel}
          onPointerLeave={onInputPointerLeave}
          onContextMenu={(e) => e.preventDefault()}
          disabled={disabled}
          placeholder={holding ? '松开发送…' : '中午想吃啥～（长按说话）'}
          style={{ WebkitTouchCallout: 'none', WebkitUserSelect: 'none' }}
          className="flex-1 min-w-0 h-9 px-3 rounded-full border border-gray-200 text-sm outline-none focus:border-orange-300 disabled:bg-gray-50 select-none touch-none"
        />
        <button
          onClick={() => submit(value)}
          disabled={disabled}
          className="w-9 h-9 shrink-0 rounded-full bg-orange-500 text-white flex items-center justify-center disabled:opacity-50"
        >
          <Send size={16} />
        </button>
      </div>
    </div>
  );
};

export default InputBar;
