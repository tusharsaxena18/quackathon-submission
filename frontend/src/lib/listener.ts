// Turns speech into text with the browser's own speech recognition.

interface RecognitionResultEvent {
  resultIndex: number;
  results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
}

interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: RecognitionResultEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
}

type RecognitionClass = new () => Recognition;

function recognitionClass(): RecognitionClass | undefined {
  const w = window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

export const canListen = (): boolean => !!recognitionClass();

export interface ListenerEvents {
  /** Everything heard so far. */
  onText: (text: string) => void;
  /** Nothing has been heard for a while. Listening goes on. */
  onSilence: () => void;
  /** Listening stopped for good; the message is for the founder. */
  onFail: (message: string) => void;
}

const FAILURES: Record<string, string> = {
  'not-allowed': 'Your microphone is blocked. Allow it in your browser, or type.',
  'service-not-allowed': 'Your microphone is blocked. Allow it in your browser, or type.',
  'audio-capture': 'No microphone was found. You can type instead.',
};
/** These end a round but not the listening: silence, and our own stop. */
const HARMLESS = ['no-speech', 'aborted'];
const MAX_FAILURES_IN_A_ROW = 3;
/** Browsers report silence after about 8 seconds. Once may just be thinking time. */
const SILENCES_BEFORE_HINT = 2;

/** Keeps listening until stopped. Browsers end recognition after a silence, so it starts again and keeps the text. */
export class Listener {
  private current: Recognition | null = null;
  private kept = '';
  private heard = '';
  private failures = 0;
  private silences = 0;

  constructor(private readonly events: ListenerEvents) {}

  start(text = '') {
    this.stop();
    this.kept = text.trim();
    this.failures = 0;
    this.silences = 0;
    this.listen();
  }

  /** Words already heard are kept by the caller through onText. */
  stop() {
    const old = this.current;
    this.current = null;
    old?.abort();
  }

  private listen() {
    const Recognizer = recognitionClass();
    if (!Recognizer) return;
    const recognition = new Recognizer();
    this.current = recognition;
    this.heard = '';
    recognition.lang = 'en-IN';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onresult = (event) => {
      if (this.current !== recognition) return;
      this.failures = 0;
      this.silences = 0;
      this.heard = Array.from(event.results, (result) => result[0].transcript).join('');
      this.events.onText(this.text());
    };
    recognition.onerror = ({ error }) => {
      if (this.current !== recognition) return;
      if (error === 'no-speech' && ++this.silences === SILENCES_BEFORE_HINT && !this.text()) this.events.onSilence();
      if (HARMLESS.includes(error)) return;
      this.failures += 1;
      const message = FAILURES[error] ?? (this.failures >= MAX_FAILURES_IN_A_ROW ? 'Speech isn’t working in this browser. You can type instead.' : null);
      if (!message) return;
      this.stop();
      this.events.onFail(message);
    };
    recognition.onend = () => {
      if (this.current !== recognition) return;
      this.kept = this.text();
      // A short pause, so a browser that keeps ending at once is not restarted in a tight loop.
      setTimeout(() => this.current === recognition && this.listen(), 250);
    };
    recognition.start();
  }

  private text(): string {
    return [this.kept, this.heard.trim()].filter(Boolean).join(' ');
  }
}
