import { useEffect, useRef, useState, type RefObject } from 'react';
import { useT } from '../i18n';

/** 開始の指示が macOS に届く前に終えると止まらないため、最低これだけ間を空ける */
const MIN_DURATION_MS = 600;
/** 止める直前に話した言葉が文字になるのを待つ時間 */
const TAIL_MS = 400;
/** 入力欄のフォーカスを外しておく時間。macOS が入力の終わりに気づくのに必要 */
const BLUR_MS = 250;

/** 押すたびに、`inputRef` の入力欄への macOS の音声入力を開始・停止するボタン。 */
export default function DictationButton({ inputRef }: { inputRef: RefObject<HTMLTextAreaElement> }) {
  const t = useT();
  const [active, setActive] = useState(false);
  const startedAt = useRef<number | null>(null);
  const stopTimer = useRef<number | undefined>(undefined);

  const start = () => {
    if (startedAt.current !== null) return;
    window.clearTimeout(stopTimer.current);
    startedAt.current = Date.now();
    setActive(true);
    // 音声入力はフォーカス中の入力欄のカーソル位置に入る
    inputRef.current?.focus();
    void window.api.shell.startDictation();
  };
  const stop = () => {
    if (startedAt.current === null) return;
    const wait = Math.max(TAIL_MS, startedAt.current + MIN_DURATION_MS - Date.now());
    startedAt.current = null;
    setActive(false);
    stopTimer.current = window.setTimeout(() => {
      const input = inputRef.current;
      // すでに別の場所へ移っていれば、音声入力はその時点で終わっている
      if (!input || document.activeElement !== input) return;
      input.blur();
      stopTimer.current = window.setTimeout(() => {
        if (document.activeElement === document.body) input.focus();
      }, BLUR_MS);
    }, wait);
  };

  const stopRef = useRef(stop);
  stopRef.current = stop;
  // 入力欄やウィンドウを離れると macOS が音声入力を終えるため、表示も合わせる。
  // 送信 (Enter) と Esc でも止め、送った後の入力欄に続きの言葉が入らないようにする。
  useEffect(() => {
    const input = inputRef.current;
    const end = () => stopRef.current();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey)) end();
    };
    input?.addEventListener('blur', end);
    input?.addEventListener('keydown', onKeyDown);
    return () => {
      input?.removeEventListener('blur', end);
      input?.removeEventListener('keydown', onKeyDown);
      end();
    };
  }, [inputRef]);

  return (
    <button
      type="button"
      className={`ai-chat__mic${active ? ' is-active' : ''}`}
      // 入力欄のフォーカスとカーソル位置を保つ
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => (startedAt.current === null ? start : stop)()}
      title={active ? t.aiChat.dictateStopTitle : t.aiChat.dictateTitle}
      aria-label={t.aiChat.dictate}
      aria-pressed={active}
    >
      <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="5.75" y="1.5" width="4.5" height="8" rx="2.25" />
        <path d="M3.25 7.5a4.75 4.75 0 0 0 9.5 0M8 12.25v2.25M5.75 14.5h4.5" />
      </svg>
    </button>
  );
}
