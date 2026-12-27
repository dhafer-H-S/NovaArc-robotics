import { useCallback, useEffect, useRef, useState } from 'react';
import { convertRecordingToWav } from '~/utils/audioWav';

export interface UseSpeechToTextOptions {
  /**
   * Fired with the cumulative transcript. `isFinal` is false for live interim
   * words while speaking and true for the settled result once the user stops.
   */
  onText?: (text: string, isFinal: boolean) => void;

  /** Fired with a user-facing message when recording or transcription fails. */
  onError?: (message: string) => void;

  /** BCP-47 language tag for recognition; defaults to the browser language. */
  lang?: string;
}

export interface UseSpeechToText {
  /** Whether voice input is available in this browser (live or fallback). */
  isSupported: boolean;

  /**
   * Whether the page is running inside an embedded/in-app webview (e.g. the
   * VS Code Simple Browser) that can never be granted microphone access,
   * regardless of OS or site settings. The user must open a real browser.
   */
  isEmbeddedWebview: boolean;

  /** Whether the microphone is currently recording. */
  isRecording: boolean;

  /** Whether a finished recording is being transcribed (fallback engine only). */
  isTranscribing: boolean;

  /** Last user-facing error message, or `null`. */
  error: string | null;

  /** Begin dictation. No-op if unsupported or already busy. */
  start: () => void;

  /** Stop dictation and emit the final transcript. */
  stop: () => void;
}

// auto-stop so a forgotten recording cannot grow unbounded
const MAX_RECORDING_MS = 60_000;

// blobs smaller than this almost certainly contain no speech
const MIN_AUDIO_BYTES = 1024;

// how often to transcribe the audio captured so far for live feedback (fallback)
const PARTIAL_INTERVAL_MS = 1500;

// timeslice that makes MediaRecorder emit chunks while still recording
const RECORDER_TIMESLICE_MS = 1000;

// small delay before auto-restarting recognition after a natural pause
const RESTART_DELAY_MS = 250;

/**
 * The browser's real-time speech recognition constructor, prefixed on
 * Chromium/WebKit. Undefined in browsers without it (e.g. Firefox), which then
 * fall back to the MediaRecorder + Whisper engine below.
 */
const RECOGNITION_CTOR: SpeechRecognitionConstructor | undefined =
  typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : undefined;

/**
 * Detect embedded/in-app webviews (VS Code Simple Browser and other Electron
 * shells). These cannot prompt for or capture a microphone, so voice input is
 * impossible there regardless of OS/site permission state.
 */
function detectEmbeddedWebview(): boolean {
  if (typeof navigator === 'undefined') {
    return false;
  }

  return /\bElectron\b/i.test(navigator.userAgent || '');
}

function isWebSpeechSupported(): boolean {
  return !!RECOGNITION_CTOR;
}

function isMediaRecordingSupported(): boolean {
  return (
    typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined'
  );
}

/** Concatenate two transcript fragments with a single separating space. */
function joinTranscript(left: string, right: string): string {
  const head = left.replace(/\s+$/, '');
  const tail = right.replace(/^\s+/, '');

  if (!head) {
    return tail;
  }

  if (!tail) {
    return head;
  }

  return `${head} ${tail}`;
}

/** Translate a recognition error code into an actionable, user-facing message. */
function describeSpeechError(code: SpeechRecognitionErrorCode): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed': {
      return 'Microphone access was blocked. Allow it for this site, and on macOS enable your browser under System Settings → Privacy & Security → Microphone, then reload.';
    }

    case 'audio-capture': {
      return 'No microphone was found. Connect one and try again.';
    }

    case 'network': {
      return 'The speech service is unreachable. Check your connection and try again.';
    }

    case 'language-not-supported': {
      return 'This language is not supported for voice input.';
    }

    default: {
      return 'Voice input failed. Please try again.';
    }
  }
}

/**
 * Pick the best recording container the browser supports. Chromium prefers
 * webm/opus, Safari only offers mp4; returning undefined lets MediaRecorder
 * choose its own default.
 */
function pickAudioMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return undefined;
  }

  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];

  return candidates.find((type) => MediaRecorder.isTypeSupported(type));
}

/**
 * Translate a getUserMedia rejection into an actionable, user-facing message.
 */
function describeMicError(err: unknown): string {
  const name = err instanceof DOMException ? err.name : '';

  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError': {
      return 'Microphone access was blocked. Allow it for this site, and on macOS enable your browser under System Settings → Privacy & Security → Microphone, then reload.';
    }

    case 'NotFoundError':
    case 'OverconstrainedError': {
      return 'No microphone was found. Connect one and try again.';
    }

    case 'NotReadableError':
    case 'AbortError': {
      return 'Your microphone is in use by another app. Close it and try again.';
    }

    default: {
      return 'Could not access the microphone. Check your browser and operating-system microphone permissions.';
    }
  }
}

/**
 * POST recorded audio to the transcription endpoint and return the result.
 */
async function requestTranscript(
  upload: Blob,
  filename: string,
): Promise<{ ok: boolean; text: string; message?: string }> {
  const form = new FormData();
  form.append('audio', upload, filename);

  const response = await fetch('/api/transcribe', { method: 'POST', body: form });
  const data = (await response.json().catch(() => null)) as { text?: string; error?: { message?: string } } | null;

  if (!response.ok) {
    return { ok: false, text: '', message: data?.error?.message };
  }

  return { ok: true, text: typeof data?.text === 'string' ? data.text.trim() : '' };
}

/**
 * Map a recording mime type to a sensible upload filename.
 */
function filenameForMime(mimeType: string): string {
  if (mimeType.includes('mp4')) {
    return 'speech.mp4';
  }

  if (mimeType.includes('ogg')) {
    return 'speech.ogg';
  }

  return 'speech.webm';
}

/**
 * Hybrid cross-browser voice dictation.
 *
 * Where the browser supports the Web Speech API (Chrome, Edge, Safari, Arc,
 * Brave, …) it streams words into the field in real time — the same live,
 * word-by-word experience as editor dictation, with no server round-trip.
 * Browsers without it (e.g. Firefox) fall back to recording the microphone with
 * MediaRecorder and transcribing server-side via `/api/transcribe`.
 */
export function useSpeechToText(options: UseSpeechToTextOptions = {}): UseSpeechToText {
  const { onText, onError, lang } = options;

  const onTextRef = useRef(onText);
  const onErrorRef = useRef(onError);
  const langRef = useRef(lang);
  onTextRef.current = onText;
  onErrorRef.current = onError;
  langRef.current = lang;

  // ── Web Speech (real-time) engine refs ───────────────────────────────
  const recognitionRef = useRef<SpeechRecognition | null>(null);
  const wantListeningRef = useRef(false);
  const committedRef = useRef('');
  const sessionFinalRef = useRef('');
  const restartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // set once the mic pre-flight succeeds; a later recognition error is then a
  // speech-service failure (e.g. Edge) rather than a permission block
  const preflightPassedRef = useRef(false);

  // ensures we only transparently fall back from Web Speech to Whisper once
  const didFallbackRef = useRef(false);

  // which engine is currently capturing, so stop() targets the right one
  const activeEngineRef = useRef<'webspeech' | 'whisper'>('webspeech');

  // late-bound Whisper starter so the recognition error handler can invoke it
  const startWhisperRef = useRef<() => void>(() => {});

  // ── MediaRecorder + Whisper (fallback) engine refs ───────────────────
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const usedMimeRef = useRef('audio/webm');
  const autoStopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const partialTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // guards so overlapping or late transcriptions never clobber the live field
  const partialInFlightRef = useRef(false);
  const lastPartialChunkCountRef = useRef(0);
  const finalizingRef = useRef(false);
  const cancelledRef = useRef(false);

  const [webSpeech] = useState(isWebSpeechSupported);
  const [mediaRecording] = useState(isMediaRecordingSupported);
  const [isEmbeddedWebview] = useState(detectEmbeddedWebview);
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isSupported = webSpeech || mediaRecording;

  const clearTimers = useCallback(() => {
    if (autoStopTimerRef.current) {
      clearTimeout(autoStopTimerRef.current);
      autoStopTimerRef.current = null;
    }

    if (partialTimerRef.current) {
      clearInterval(partialTimerRef.current);
      partialTimerRef.current = null;
    }

    if (restartTimerRef.current) {
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
  }, []);

  const releaseStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);

  const fail = useCallback((message: string) => {
    setError(message);
    onErrorRef.current?.(message);
  }, []);

  // ── Web Speech (real-time) engine ────────────────────────────────────

  const stopWebSpeech = useCallback(() => {
    wantListeningRef.current = false;
    clearTimers();

    const recognition = recognitionRef.current;

    if (recognition) {
      try {
        recognition.stop();
      } catch {
        // already stopped
      }
    }
  }, [clearTimers]);

  /** Create and start a fresh recognition session, wiring live-result handlers. */
  const beginRecognitionSession = useCallback(() => {
    if (!RECOGNITION_CTOR) {
      return;
    }

    const recognition = new RECOGNITION_CTOR();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.lang =
      langRef.current || (typeof navigator !== 'undefined' ? navigator.language : 'en-US') || 'en-US';

    recognition.onresult = (event: SpeechRecognitionEvent) => {
      let sessionFinal = '';
      let interim = '';

      for (let i = 0; i < event.results.length; i++) {
        const result = event.results[i];
        const transcript = result[0]?.transcript ?? '';

        if (result.isFinal) {
          sessionFinal = joinTranscript(sessionFinal, transcript);
        } else {
          interim = joinTranscript(interim, transcript);
        }
      }

      sessionFinalRef.current = sessionFinal;

      const spoken = joinTranscript(joinTranscript(committedRef.current, sessionFinal), interim);
      onTextRef.current?.(spoken, false);
    };

    recognition.onerror = (event: SpeechRecognitionErrorEvent) => {
      // benign: silence gaps and programmatic aborts should not surface an error
      if (event.error === 'no-speech' || event.error === 'aborted') {
        return;
      }

      /*
       * The getUserMedia pre-flight already proved microphone access, so a
       * recognition failure here is a speech-service problem — Edge's Web Speech
       * cloud service is frequently unreachable ('network'/'service-not-allowed')
       * even after the mic is allowed. Transparently fall back to the
       * record-and-transcribe engine instead of showing a hard "Mic blocked".
       */
      if (preflightPassedRef.current && !didFallbackRef.current && mediaRecording) {
        didFallbackRef.current = true;
        wantListeningRef.current = false;
        clearTimers();

        try {
          recognition.abort();
        } catch {
          // ignore
        }

        startWhisperRef.current();

        return;
      }

      wantListeningRef.current = false;
      fail(describeSpeechError(event.error));
    };

    recognition.onend = () => {
      // a fallback to Whisper is in progress; ignore this session's teardown
      if (didFallbackRef.current) {
        return;
      }

      // fold this session's final text into the running dictation transcript
      committedRef.current = joinTranscript(committedRef.current, sessionFinalRef.current);
      sessionFinalRef.current = '';

      if (wantListeningRef.current) {
        // recognition ends after a pause; restart to keep dictating live
        restartTimerRef.current = setTimeout(() => {
          try {
            recognition.start();
          } catch {
            // transient start race — ignore
          }
        }, RESTART_DELAY_MS);

        return;
      }

      clearTimers();
      setIsRecording(false);
      onTextRef.current?.(committedRef.current, true);
    };

    recognitionRef.current = recognition;

    try {
      recognition.start();
    } catch {
      // start() throws if called while already running — ignore
    }
  }, [clearTimers, fail, mediaRecording]);

  const startWebSpeech = useCallback(() => {
    setError(null);
    committedRef.current = '';
    sessionFinalRef.current = '';
    wantListeningRef.current = true;
    preflightPassedRef.current = false;
    didFallbackRef.current = false;
    activeEngineRef.current = 'webspeech';
    setIsRecording(true);

    // safety auto-stop in case dictation is left running
    autoStopTimerRef.current = setTimeout(() => stopWebSpeech(), MAX_RECORDING_MS);

    /*
     * Pre-flight the permission prompt: SpeechRecognition.start() can fail
     * instantly with 'not-allowed' WITHOUT prompting when the permission is
     * still in the 'prompt' state, so request the mic first to force the prompt.
     */
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      navigator.mediaDevices
        .getUserMedia({ audio: true })
        .then((stream) => {
          stream.getTracks().forEach((track) => track.stop());

          if (wantListeningRef.current) {
            // mic access is confirmed — a later recognition error can now fall back
            preflightPassedRef.current = true;
            beginRecognitionSession();
          }
        })
        .catch((err: unknown) => {
          wantListeningRef.current = false;
          clearTimers();
          setIsRecording(false);
          fail(describeMicError(err));
        });

      return;
    }

    beginRecognitionSession();
  }, [beginRecognitionSession, clearTimers, fail, stopWebSpeech]);

  // ── MediaRecorder + Whisper (fallback) engine ────────────────────────

  /**
   * Live, best-effort transcription of everything captured so far. Each result
   * is the full cumulative transcript, so consumers replace (not append) the
   * spoken portion. Failures are ignored — the final pass after stop is
   * authoritative.
   */
  const runPartial = useCallback(async () => {
    if (partialInFlightRef.current || finalizingRef.current || cancelledRef.current) {
      return;
    }

    const chunks = chunksRef.current;

    if (chunks.length === 0 || chunks.length === lastPartialChunkCountRef.current) {
      return;
    }

    lastPartialChunkCountRef.current = chunks.length;
    partialInFlightRef.current = true;

    try {
      const blob = new Blob(chunks, { type: usedMimeRef.current });

      if (blob.size < MIN_AUDIO_BYTES) {
        return;
      }

      // send raw cumulative audio — server decoding tolerates a non-finalised webm
      const { ok, text } = await requestTranscript(blob, filenameForMime(usedMimeRef.current));

      if (ok && text && !finalizingRef.current && !cancelledRef.current) {
        onTextRef.current?.(text, false);
      }
    } catch {
      // ignore partial failures
    } finally {
      partialInFlightRef.current = false;
    }
  }, []);

  /**
   * Authoritative transcription of the complete recording after the user stops.
   * Converts to a clean 16 kHz WAV for best accuracy, falling back to the raw
   * recording if decoding fails.
   */
  const finalize = useCallback(
    async (recorded: Blob, mimeType: string) => {
      setIsTranscribing(true);

      try {
        let upload = recorded;
        let filename = filenameForMime(mimeType);

        try {
          upload = await convertRecordingToWav(recorded);
          filename = 'speech.wav';
        } catch {
          // keep the raw recording; the model can still decode it
        }

        const { ok, text, message } = await requestTranscript(upload, filename);

        if (cancelledRef.current) {
          return;
        }

        if (!ok) {
          fail(message ?? 'Transcription failed. Please try again.');

          return;
        }

        if (!text) {
          fail("Didn't catch any speech. Please try again.");

          return;
        }

        setError(null);
        onTextRef.current?.(text, true);
      } catch {
        fail('Transcription failed. Please check your connection and try again.');
      } finally {
        setIsTranscribing(false);
      }
    },
    [fail],
  );

  const stopWhisper = useCallback(() => {
    clearTimers();
    finalizingRef.current = true;

    const recorder = mediaRecorderRef.current;

    if (recorder && recorder.state !== 'inactive') {
      // stop() triggers onstop, which assembles the blob and finalizes it
      recorder.stop();
    }

    setIsRecording(false);
  }, [clearTimers]);

  const startWhisper = useCallback(() => {
    setError(null);
    cancelledRef.current = false;
    finalizingRef.current = false;
    lastPartialChunkCountRef.current = 0;
    activeEngineRef.current = 'whisper';

    navigator.mediaDevices
      .getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } })
      .then((stream) => {
        streamRef.current = stream;

        const mimeType = pickAudioMimeType();
        const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
        usedMimeRef.current = recorder.mimeType || mimeType || 'audio/webm';

        chunksRef.current = [];
        mediaRecorderRef.current = recorder;

        recorder.ondataavailable = (event) => {
          if (event.data && event.data.size > 0) {
            chunksRef.current.push(event.data);
          }
        };

        recorder.onstop = () => {
          clearTimers();
          releaseStream();
          mediaRecorderRef.current = null;

          const recorded = new Blob(chunksRef.current, { type: usedMimeRef.current });
          chunksRef.current = [];

          if (cancelledRef.current) {
            return;
          }

          if (recorded.size < MIN_AUDIO_BYTES) {
            fail("Didn't catch any audio. Hold the mic a little longer.");

            return;
          }

          void finalize(recorded, usedMimeRef.current);
        };

        // a timeslice makes ondataavailable fire while recording for live partials
        recorder.start(RECORDER_TIMESLICE_MS);
        setIsRecording(true);

        partialTimerRef.current = setInterval(() => {
          void runPartial();
        }, PARTIAL_INTERVAL_MS);

        autoStopTimerRef.current = setTimeout(() => {
          stopWhisper();
        }, MAX_RECORDING_MS);
      })
      .catch((err: unknown) => {
        releaseStream();

        const errName = err instanceof DOMException ? err.name : String(err);
        console.warn(`[voice] microphone unavailable — error=${errName}`);

        fail(describeMicError(err));
      });
  }, [releaseStream, clearTimers, fail, finalize, runPartial, stopWhisper]);

  // keep the late-bound ref current so recognition errors can trigger the fallback
  startWhisperRef.current = startWhisper;

  // ── Public start/stop (engine-agnostic) ──────────────────────────────

  const start = useCallback(() => {
    if (!isSupported || isRecording || isTranscribing) {
      return;
    }

    if (webSpeech) {
      startWebSpeech();

      return;
    }

    startWhisper();
  }, [isSupported, isRecording, isTranscribing, webSpeech, startWebSpeech, startWhisper]);

  const stop = useCallback(() => {
    // target whichever engine is actually capturing (Web Speech may have fallen back)
    if (activeEngineRef.current === 'whisper') {
      stopWhisper();

      return;
    }

    stopWebSpeech();
  }, [stopWhisper, stopWebSpeech]);

  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      finalizingRef.current = true;
      wantListeningRef.current = false;
      clearTimers();

      const recognition = recognitionRef.current;

      if (recognition) {
        try {
          recognition.abort();
        } catch {
          // ignore
        }
      }

      const recorder = mediaRecorderRef.current;

      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // ignore
        }
      }

      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, [clearTimers]);

  return { isSupported, isEmbeddedWebview, isRecording, isTranscribing, error, start, stop };
}
