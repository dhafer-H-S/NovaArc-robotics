import { useCallback, useRef, useState } from 'react';
import { useSpeechToText } from '~/lib/hooks';
import { classNames } from '~/utils/classNames';

interface VoiceInputButtonProps {
  /** Current text of the field the dictation writes into. */
  value: string;

  /** Receives the field text with the transcript appended. */
  onChange: (value: string) => void;

  /** Disable the control (e.g. while submitting). */
  disabled?: boolean;

  /** Extra classes for the button element. */
  className?: string;

  /** Called after recording is stopped — handy for refocusing the input. */
  onStop?: () => void;
}

/** Append spoken text to the existing field value, separated by a space. */
function appendText(base: string, spoken: string): string {
  const trimmedBase = base.replace(/\s+$/, '');
  const chunk = spoken.trim();

  if (!trimmedBase) {
    return chunk;
  }

  if (!chunk) {
    return base;
  }

  return `${trimmedBase} ${chunk}`;
}

/**
 * Microphone button that dictates speech into a text field. It records the mic
 * with MediaRecorder (works in every modern browser) and transcribes the audio
 * server-side via Cloudflare Whisper. Click to record, click again to stop; the
 * transcript is appended to the field. Nothing is auto-submitted.
 */
export function VoiceInputButton({ value, onChange, disabled = false, className, onStop }: VoiceInputButtonProps) {
  // keep mutable inputs in refs so the async callbacks never read stale props
  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const onStopRef = useRef(onStop);
  valueRef.current = value;
  onChangeRef.current = onChange;
  onStopRef.current = onStop;

  // field text captured when recording began; live transcripts extend from it
  const baseRef = useRef('');

  // briefly shown after clicking the mic inside the in-app preview (no microphone there)
  const [embeddedHint, setEmbeddedHint] = useState(false);

  const { isSupported, isEmbeddedWebview, isRecording, isTranscribing, error, start, stop } = useSpeechToText({
    onText: (text) => {
      // each transcript is cumulative, so replace (not append) the spoken tail
      onChangeRef.current(appendText(baseRef.current, text));
    },
  });

  const handleToggle = useCallback(() => {
    if (disabled) {
      return;
    }

    /*
     * The in-app preview (VS Code Simple Browser) can never access a microphone.
     * Nudge the user to open the app in a real browser tab instead of failing.
     */
    if (isEmbeddedWebview) {
      setEmbeddedHint(true);
      window.setTimeout(() => setEmbeddedHint(false), 4000);

      return;
    }

    if (!isSupported || isTranscribing) {
      return;
    }

    if (isRecording) {
      stop();
      onStopRef.current?.();

      return;
    }

    // anchor live dictation to whatever is already in the field
    baseRef.current = valueRef.current;
    start();
  }, [disabled, isEmbeddedWebview, isSupported, isTranscribing, isRecording, start, stop]);

  const isDisabled = disabled || isTranscribing || (!isSupported && !isEmbeddedWebview);

  const title = isEmbeddedWebview
    ? "Voice input needs a real browser tab — the in-app preview can't use a microphone. Open the app in your browser to dictate."
    : !isSupported
      ? "Voice input isn't supported in this browser"
      : isTranscribing
        ? 'Transcribing your recording…'
        : isRecording
          ? 'Stop dictation'
          : error
            ? error
            : 'Start voice input — speak to dictate';

  return (
    <button
      type="button"
      onClick={handleToggle}
      disabled={isDisabled}
      title={title}
      aria-label={title}
      aria-pressed={isRecording}
      className={classNames(
        'flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors shrink-0',
        isDisabled && !isTranscribing
          ? 'text-novaArc-elements-textTertiary cursor-not-allowed'
          : isRecording
            ? 'text-red-400 bg-red-500/10'
            : isTranscribing
              ? 'text-novaArc-elements-textSecondary'
              : error
                ? 'text-red-400/90 hover:text-red-300 hover:bg-red-500/10'
                : 'text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive',
        className,
      )}
    >
      {isRecording ? (
        <>
          <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
            <span className="absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-75 animate-ping" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-red-500" />
          </span>
          <span>Listening…</span>
        </>
      ) : isTranscribing ? (
        <>
          <div className="i-svg-spinners:90-ring-with-bg text-sm shrink-0" aria-hidden="true" />
          <span>Transcribing…</span>
        </>
      ) : (
        <>
          <div className="i-ph:microphone-bold text-sm shrink-0" aria-hidden="true" />
          <span>{embeddedHint ? 'Open in a browser tab' : error ? 'Mic blocked' : 'Speak'}</span>
        </>
      )}
    </button>
  );
}
