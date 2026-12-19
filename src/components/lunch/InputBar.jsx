import { useEffect, useRef, useState } from 'react';
import { Send, Mic, Square } from 'lucide-react';

// 底部输入栏：文字输入 + 语音（点击开始录音，再点麦克风/结束按钮停止并识别）
const InputBar = ({ onSend, disabled, encourageVoice = false }) => {
  const [value, setValue] = useState('');
  const [listening, setListening] = useState(false);
  const [liveText, setLiveText] = useState('');
  const [hint, setHint] = useState('');

  const recRef = useRef(null);
  const finalTextRef = useRef('');
  const interimTextRef = useRef('');
  const stopRequestedRef = useRef(false);
  const cancelledRef = useRef(false);
  const endTimerRef = useRef(null);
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

  const clearEndTimer = () => {
    if (endTimerRef.current) {
      clearTimeout(endTimerRef.current);
      endTimerRef.current = null;
    }
  };

  const resetTranscript = () => {
    finalTextRef.current = '';
    interimTextRef.current = '';
    setLiveText('');
  };

  const finishWithText = (text) => {
    resetTranscript();
    stopRequestedRef.current = false;
    cancelledRef.current = false;
    const t = String(text || '').trim();
    if (t) {
      showHint('', 0);
      submit(t);
    } else {
      showHint('没听清，再试一次或直接打字');
    }
  };

  const getSR = () =>
    typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null;

  const startRecognition = () => {
    if (disabled || listening) return;
    if (typeof window !== 'undefined' && window.isSecureContext === false) {
      showHint('手机语音需要在 HTTPS 页面使用，请用 https 链接打开或直接打字', 5000);
      return;
    }
    const SR = getSR();
    if (!SR) {
      showHint('当前浏览器不支持语音识别，请用 Chrome / Safari 打开，或直接打字', 5000);
      return;
    }
    try {
      const rec = new SR();
      rec.lang = 'zh-CN';
      // continuous 在 iOS / 微信 WebView 上兼容性差，这里用单段识别 + 实时中间结果；
      // 用户再点麦克风可提前结束，浏览器自动结束时也会提交已识别的文字。
      rec.continuous = false;
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      resetTranscript();
      stopRequestedRef.current = false;
      cancelledRef.current = false;
      recRef.current = rec;

      rec.onstart = () => {
        setListening(true);
        setHint('');
      };

      rec.onresult = (e) => {
        let finalText = finalTextRef.current;
        let interim = '';
        for (let i = e.resultIndex || 0; i < e.results.length; i += 1) {
          const res = e.results[i];
          const transcript = res?.[0]?.transcript || '';
          if (res.isFinal) finalText += transcript;
          else interim += transcript;
        }
        finalTextRef.current = finalText;
        interimTextRef.current = interim;
        setLiveText(`${finalText}${interim}`.trim());
      };

      rec.onerror = (e) => {
        if (e?.error === 'aborted') return;
        if (e?.error === 'not-allowed' || e?.error === 'service-not-allowed') {
          showHint('麦克风权限被拒绝，请允许麦克风权限后重试', 5000);
        } else if (e?.error === 'audio-capture') {
          showHint('没有检测到可用的麦克风，请直接打字', 5000);
        } else if (e?.error === 'no-speech') {
          showHint('没听到声音，再试一次或直接打字');
        } else if (e?.error === 'network') {
          showHint('语音识别需要联网，请检查网络或直接打字', 5000);
        } else if (e?.error === 'language-not-supported') {
          showHint('当前浏览器不支持中文语音识别，请直接打字', 5000);
        } else {
          showHint('语音识别没成功，请再试一次或直接打字');
        }
        // 某些 WebView 出错后不触发 onend，兜底复位，避免录音条卡住
        setTimeout(() => {
          if (recRef.current === rec) {
            recRef.current = null;
            clearEndTimer();
            setListening(false);
            stopRequestedRef.current = false;
            resetTranscript();
          }
        }, 800);
      };

      rec.onend = () => {
        if (recRef.current !== rec) return;
        recRef.current = null;
        clearEndTimer();
        setListening(false);
        if (cancelledRef.current) {
          cancelledRef.current = false;
          stopRequestedRef.current = false;
          resetTranscript();
          return;
        }
        const text = `${finalTextRef.current}${interimTextRef.current}`.trim();
        const hadStop = stopRequestedRef.current;
        if (text) {
          finishWithText(text);
        } else if (hadStop) {
          finishWithText('');
        } else {
          stopRequestedRef.current = false;
          resetTranscript();
          showHint('没听到声音，点击麦克风重新录音');
        }
      };

      rec.start();
      // 乐观进入录音态：移动端弹权限框时用户不会重复点击导致启动两次
      setListening(true);
      showHint('');
    } catch {
      recRef.current = null;
      setListening(false);
      showHint('语音启动失败，请直接打字或重新点击麦克风', 5000);
    }
  };

  const stopAndRecognize = () => {
    const rec = recRef.current;
    if (!rec) return;
    stopRequestedRef.current = true;
    showHint('正在识别…', 0);
    try {
      rec.stop();
    } catch {
      // 如果 stop 不可用，直接按当前已采集的文字收尾
      recRef.current = null;
      setListening(false);
      const text = `${finalTextRef.current}${interimTextRef.current}`.trim();
      finishWithText(text);
      return;
    }
    clearEndTimer();
    endTimerRef.current = setTimeout(() => {
      if (recRef.current !== rec) return;
      recRef.current = null;
      try {
        rec.abort();
      } catch {
        // ignore
      }
      setListening(false);
      const text = `${finalTextRef.current}${interimTextRef.current}`.trim();
      finishWithText(text);
    }, 1600);
  };

  const cancelRecording = () => {
    const rec = recRef.current;
    recRef.current = null;
    cancelledRef.current = true;
    stopRequestedRef.current = false;
    clearEndTimer();
    try {
      rec?.abort?.();
    } catch {
      // ignore
    }
    setListening(false);
    resetTranscript();
    showHint('已取消录音', 2000);
    setTimeout(() => {
      cancelledRef.current = false;
    }, 120);
  };

  const handleMicClick = () => {
    if (disabled) return;
    if (listening) {
      stopAndRecognize();
    } else {
      startRecognition();
    }
  };

  useEffect(
    () => () => {
      clearEndTimer();
      if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
      const rec = recRef.current;
      recRef.current = null;
      try {
        rec?.abort?.();
      } catch {
        // ignore
      }
    },
    []
  );

  return (
    <div className="bg-[#fbf8f3] border-t border-[#eadfd0]">
      {listening && (
        <div className="mx-3 mt-2 rounded-xl border border-orange-300 bg-orange-50 px-3 py-2.5">
          <div className="flex items-center gap-2 text-xs text-orange-700">
            <span className="w-2 h-2 rounded-full bg-[#a05a45] animate-pulse shrink-0" />
            <span className="flex-1">正在录音…再点麦克风或「结束录音并识别」</span>
            <span className="flex items-center gap-0.5 shrink-0">
              <span className="w-1 h-1 rounded-full bg-[#a99b85] animate-bounce" />
              <span className="w-1 h-1 rounded-full bg-[#a99b85] animate-bounce [animation-delay:120ms]" />
              <span className="w-1 h-1 rounded-full bg-[#a99b85] animate-bounce [animation-delay:240ms]" />
            </span>
          </div>
          {liveText && (
            <p className="mt-1.5 text-xs text-stone-600 leading-relaxed break-words">{liveText}</p>
          )}
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={cancelRecording}
              className="flex-1 h-8 rounded-lg border border-[#e6dac8] bg-white/80 text-xs text-stone-600 hover:bg-white"
            >
              取消
            </button>
            <button
              type="button"
              onClick={stopAndRecognize}
              className="flex-[1.4] h-8 rounded-lg bg-orange-500 text-white text-xs font-medium hover:bg-orange-600 inline-flex items-center justify-center gap-1.5"
            >
              <Square size={11} fill="currentColor" /> 结束录音并识别
            </button>
          </div>
        </div>
      )}

      {hint && <p className="px-4 pt-1.5 text-[11px] text-gray-400">{hint}</p>}

      <div className="p-3 flex items-center gap-2">
        <button
          onClick={handleMicClick}
          disabled={disabled}
          title={listening ? '点击停止录音并识别' : '点击开始录音'}
          className={`w-9 h-9 shrink-0 rounded-full flex items-center justify-center transition ${
            listening
              ? 'bg-orange-500 text-white ring-2 ring-[#d9cbb8]'
              : encourageVoice
              ? 'bg-orange-500 text-white ring-4 ring-[#ece3d6]'
              : 'bg-orange-100 text-orange-600'
          } disabled:opacity-50`}
        >
          {listening ? <Square size={14} fill="currentColor" /> : <Mic size={18} />}
        </button>
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit(value)}
          disabled={disabled}
          placeholder={listening ? '正在录音，再点麦克风结束并识别…' : '说说你想吃啥～'}
          className="flex-1 min-w-0 h-9 px-3 rounded-full border border-gray-200 text-sm outline-none focus:border-orange-300 disabled:bg-gray-50"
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
