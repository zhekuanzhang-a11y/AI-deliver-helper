import { useEffect, useRef } from 'react';
import Bubble from './Bubble';
import OptionChips from './OptionChips';
import LiveThinking from './LiveThinking';

// 首屏 sug query：越短越好，点一下就能开口
const SUGGESTIONS = ['少油少盐', '不吃辣', '30以内', '要主食', '随便'];

// 聊天流：自动滚动到底部；思考过程流式展示；仅在最后一条机器人消息下渲染 chips
const ChatWindow = ({
  messages,
  chips,
  pending,
  liveStages = [],
  readOnly = false,
  showSuggestions = false,
  refreshingId = null,
  onPick,
  onAction,
}) => {
  const ref = useRef(null);
  useEffect(() => {
    ref.current?.scrollTo({ top: ref.current.scrollHeight, behavior: 'smooth' });
  }, [messages, pending, liveStages]);
  return (
    <div ref={ref} className="flex-1 overflow-y-auto px-4 py-4">
      {messages.map((m, i) => (
        <Bubble
          key={m.id}
          m={m}
          onAction={onAction}
          active={!readOnly && i === messages.length - 1}
          refreshing={refreshingId === m.id}
        />
      ))}
      {showSuggestions && !pending && (
        <div className="mt-1 px-1">
          <OptionChips chips={SUGGESTIONS} onPick={onPick} label="试试这样问" />
        </div>
      )}
      {pending && <LiveThinking stages={liveStages} />}
      {!pending && !readOnly && chips && <OptionChips chips={chips} onPick={onPick} />}
    </div>
  );
};

export default ChatWindow;
