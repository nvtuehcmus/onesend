import type { ActName } from "./acts";
import { ACTS } from "./acts";
import type { Say, Topic } from "./talk";
import { BITS, dealer } from "./talk";

/*
 * The dog's life, apart from the page so that it can be tested: it comes in,
 * greets the visitor, and goes on doing one trick after another, talking all
 * the while, until nobody has stirred for so long that it falls asleep.
 */

/** How long after the page is there it comes in. */
const ARRIVES_MS = 1_200;

/** How long it seems to be typing a message, and how long the message stays up. */
const TYPING_MS = 650;
const STAYS_MS = 5_400;

/** How many messages are up at once; the oldest makes room. */
const MOST = 3;

/** How long it rests between tricks: hardly at all at first, then longer, and longest where there is work to do. */
const EAGER = 6;
const EAGER_MS = 1_500;
const REST_MS = 4_500;
const CALM_MS = 14_000;

/** With nobody stirring for this long, it goes to sleep. */
const DOZES_MS = 60_000;

/** The second message of two, where the trick has no turn to say it at. */
const SECOND_MS = 1_900;

/** The trick that goes with what the visitor does. */
const ON_OCCASION: Partial<Record<Topic, ActName>> = {
  drop: "cheer",
  open: "wink",
  close: "wave",
  back: "hop",
};

export interface Message {
  id: number;
  /** Nothing yet: the dog is still typing. */
  text: string | null;
}

/** What the page does for it. */
export interface Stage {
  /** Has the dog do a trick; done when the trick is over, or cut short. */
  perform(act: ActName, signal: AbortSignal): Promise<void>;
  /** Shows what the dog is saying, the oldest first. */
  show(messages: readonly Message[]): void;
  /** Puts the dog to sleep, or wakes it. */
  sleep(asleep: boolean): void;
  /** Everything it could say, in the visitor's language. */
  says(): Record<Topic, readonly Say[]>;
  /** Whether this is no time for clowning: the visitor is typing, say. */
  busy(): boolean;
  /** Whether the page is one to work on, where it keeps more to itself. */
  calm(): boolean;
}

/** Waits, unless cut short: then it fails. */
function rest(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const cut = () => {
      clearTimeout(timer);
      reject(new Error("cut short"));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cut);
      resolve();
    }, ms);
    if (signal.aborted) cut();
    signal.addEventListener("abort", cut, { once: true });
  });
}

function ignore(): void {
  // Cut short: something else is on.
}

export class DogLife {
  private readonly over = new AbortController();
  /** What is on now; nothing, once it has ended. */
  private scene: AbortController | null = null;
  private messages: readonly Message[] = [];
  private sent = 0;
  private stirredAt = Date.now();
  private wake: (() => void) | null = null;
  private readonly nextBit: () => (typeof BITS)[number];
  private readonly nextSay = new Map<readonly Say[], () => Say>();

  constructor(
    private readonly stage: Stage,
    private readonly random: () => number = Math.random,
  ) {
    this.nextBit = dealer(BITS, random);
  }

  /** From its coming in, for as long as the page is there. */
  start(): void {
    this.live().catch(ignore);
  }

  end(): void {
    this.over.abort();
    this.scene?.abort();
  }

  /** The visitor did something: there is somebody to be awake for. */
  stir(): void {
    this.stirredAt = Date.now();
    this.wake?.();
  }

  /** Breaks off whatever is on, and takes back what was said. */
  quiet(): void {
    this.scene?.abort();
    this.put([]);
  }

  /** Says something on the topic and does the trick that goes with it, breaking off whatever else is on. */
  async play(topic: Topic): Promise<void> {
    if (this.over.signal.aborted) return;
    this.scene?.abort();
    const scene = new AbortController();
    this.scene = scene;
    let trick = ON_OCCASION[topic];
    if (topic in ACTS) trick = topic as ActName;
    const parts = [this.say(topic, trick, scene.signal)];
    if (trick) parts.push(this.stage.perform(trick, scene.signal));
    await Promise.allSettled(parts);
    if (this.scene === scene) this.scene = null;
  }

  private async live(): Promise<void> {
    const { signal } = this.over;
    await rest(ARRIVES_MS, signal);
    await this.play("arrive");
    for (let done = 0; ; done += 1) {
      await rest(this.pause(done), signal);
      if (this.scene || this.stage.busy()) continue;
      if (Date.now() - this.stirredAt > DOZES_MS) {
        await this.doze();
      } else {
        await this.play(this.nextBit());
      }
    }
  }

  private pause(done: number): number {
    if (this.stage.calm()) return CALM_MS;
    if (done < EAGER) return EAGER_MS;
    return REST_MS;
  }

  private async doze(): Promise<void> {
    const stirred = this.stirredAt;
    await this.play("yawn");
    if (this.stirredAt !== stirred) return;
    this.stage.sleep(true);
    await new Promise<void>((resolve) => {
      this.wake = resolve;
    });
    this.wake = null;
    this.stage.sleep(false);
    if (!this.stage.busy()) await this.play("start");
  }

  private async say(topic: Topic, trick: ActName | undefined, signal: AbortSignal): Promise<void> {
    const lines = this.stage.says()[topic];
    if (lines.length === 0) return;
    const [first, second] = this.next(lines);
    const began = Date.now();
    await this.send(first, TYPING_MS, signal);
    if (second === undefined) return;
    let at = SECOND_MS;
    if (trick) {
      const { ms, turn } = ACTS[trick] as { ms: number; turn?: number };
      if (turn !== undefined) at = ms * turn;
    }
    await rest(Math.max(0, began + at - Date.now()), signal);
    await this.send(second, 0, signal);
  }

  private next(lines: readonly Say[]): Say {
    let next = this.nextSay.get(lines);
    if (!next) {
      next = dealer(lines, this.random);
      this.nextSay.set(lines, next);
    }
    return next();
  }

  /** Puts a message up, after typing it for a while, and takes it down when it has been read. */
  private async send(text: string, typing: number, signal: AbortSignal): Promise<void> {
    this.sent += 1;
    const id = this.sent;
    const others = () => this.messages.filter((message) => message.id !== id);
    if (typing > 0) {
      this.put([...others(), { id, text: null }]);
      try {
        await rest(typing, signal);
      } catch (error) {
        this.put(others());
        throw error;
      }
    }
    this.put([...others(), { id, text }]);
    setTimeout(() => this.put(others()), STAYS_MS);
  }

  private put(messages: readonly Message[]): void {
    if (this.over.signal.aborted) return;
    this.messages = messages.slice(-MOST);
    this.stage.show(this.messages);
  }
}
