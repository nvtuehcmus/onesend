import type { ActName } from "./acts";
import { ACTS } from "./acts";
import type { Say, Topic } from "./talk";
import { BITS, dealer } from "./talk";

const ARRIVES_MS = 1_200;

const TYPING_MS = 650;
const STAYS_MS = 5_400;

const MOST = 3;

const EAGER = 6;
const EAGER_MS = 1_500;
const REST_MS = 4_500;
const CALM_MS = 14_000;

const DOZES_MS = 60_000;

const SECOND_MS = 1_900;

const ON_OCCASION: Partial<Record<Topic, ActName>> = {
  drop: "cheer",
  open: "wink",
  close: "wave",
  back: "hop",
};

export interface Message {
  id: number;
  text: string | null;
}

export interface Stage {
  perform(act: ActName, signal: AbortSignal): Promise<void>;
  show(messages: readonly Message[]): void;
  sleep(asleep: boolean): void;
  says(): Record<Topic, readonly Say[]>;
  busy(): boolean;
  calm(): boolean;
}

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

function ignore(): void {}

export class DogLife {
  private readonly over = new AbortController();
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

  start(): void {
    this.live().catch(ignore);
  }

  end(): void {
    this.over.abort();
    this.scene?.abort();
  }

  stir(): void {
    this.stirredAt = Date.now();
    this.wake?.();
  }

  quiet(): void {
    this.scene?.abort();
    this.put([]);
  }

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
