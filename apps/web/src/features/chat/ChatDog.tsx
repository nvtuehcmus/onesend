import { useEffect, useRef, useState } from "react";

import { cx } from "../../components/ui";
import { getLocale, useI18n } from "../../lib/i18n";
import { prefersReducedMotion } from "../../lib/motion";
import { lookAt } from "../sponsor/jump";
import type { ActName } from "./acts";
import { ACTS, play } from "./acts";
import "./chat.css";
import { ChatPanel } from "./ChatPanel";
import { Dog } from "./Dog";
import type { Message } from "./life";
import { DogLife } from "./life";
import { LABELS, SAYS } from "./talk";

/** The dog keeps quiet for this long after a key is pressed: somebody is writing. */
const WRITING_MS = 4_000;

/** Back after this long away from the page, the visitor is welcomed again. */
const AWAY_MS = 20_000;

/** It speaks up at being petted this often at most. */
const PETTED_MS = 8_000;

const PANEL_ID = "dog-chat";

/** A trick, until it is over or cut short; with less motion wanted, nothing. */
async function perform(root: HTMLElement, act: ActName, signal: AbortSignal): Promise<void> {
  if (prefersReducedMotion() || signal.aborted) return;
  const animations = play(root, ACTS[act]);
  const cut = () => {
    for (const animation of animations) animation.cancel();
  };
  signal.addEventListener("abort", cut, { once: true });
  await Promise.allSettled(animations.map((animation) => animation.finished));
  signal.removeEventListener("abort", cut);
}

/** What the dog is saying: to look at, like the rest of it, so nothing is read out over the page. */
function Talk({ messages }: { messages: readonly Message[] }) {
  return (
    <div aria-hidden className="dog-talk">
      {messages.map(({ id, text }) => (
        <p key={id} className="dog-said">
          {text}
          {text === null && (
            <span className="dog-typing">
              <i />
              <i />
              <i />
            </span>
          )}
        </p>
      ))}
    </div>
  );
}

/**
 * The dog in the corner, beside itself that somebody has come: it does its
 * tricks and talks without end (life.ts), and watches the pointer. Pressed, it
 * opens the chat.
 */
export function ChatDog() {
  const { locale } = useI18n();
  const labels = LABELS[locale];
  const root = useRef<HTMLElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const life = useRef<DogLife | null>(null);
  const pettedAt = useRef(0);
  const [messages, setMessages] = useState<readonly Message[]>([]);
  const [asleep, setAsleep] = useState(false);
  const [glad, setGlad] = useState(false);
  // It comes in with a trick, unless it is to do none.
  const [here, setHere] = useState(prefersReducedMotion);
  // The chat is loaded when it is first opened, and kept from then on.
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const corner = root.current;
    const face = button.current;
    if (!corner || !face) return;
    let wroteAt = 0;
    let leftAt = 0;
    let drawing = 0;
    let dragging = false;

    const dog = new DogLife({
      perform: (act, signal) => {
        setHere(true);
        return perform(corner, act, signal);
      },
      show: setMessages,
      sleep: setAsleep,
      says: () => SAYS[getLocale()],
      busy: () =>
        document.hidden ||
        corner.dataset.quiet !== undefined ||
        Date.now() - wroteAt < WRITING_MS ||
        document.querySelector("dialog[open]") !== null,
      calm: () => location.pathname.startsWith("/s/"),
    });
    life.current = dog;

    const controller = new AbortController();
    const on = { signal: controller.signal, passive: true };
    // The eyes follow the pointer, and a tap on a touch screen.
    const follow = ({ clientX, clientY }: PointerEvent) => {
      dog.stir();
      cancelAnimationFrame(drawing);
      drawing = requestAnimationFrame(() => {
        const box = face.getBoundingClientRect();
        const eyes = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
        const toward = lookAt(eyes, { x: clientX, y: clientY });
        corner.style.setProperty("--look-x", toward.x.toFixed(3));
        corner.style.setProperty("--look-y", toward.y.toFixed(3));
      });
    };
    window.addEventListener("pointermove", follow, on);
    window.addEventListener("pointerdown", follow, on);
    window.addEventListener("scroll", () => dog.stir(), on);
    window.addEventListener(
      "keydown",
      () => {
        wroteAt = Date.now();
        dog.stir();
      },
      on,
    );
    // Files dragged over the page: it offers to catch them.
    window.addEventListener(
      "dragenter",
      ({ dataTransfer }) => {
        dog.stir();
        if (dragging || !dataTransfer?.types.includes("Files")) return;
        dragging = true;
        if (corner.dataset.quiet === undefined) void dog.play("drop");
      },
      on,
    );
    window.addEventListener("dragover", () => dog.stir(), on);
    window.addEventListener("drop", () => (dragging = false), on);
    window.addEventListener(
      "dragleave",
      ({ relatedTarget }) => {
        if (!relatedTarget) dragging = false;
      },
      on,
    );
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.hidden) {
          leftAt = Date.now();
          return;
        }
        dog.stir();
        const away = Date.now() - leftAt;
        if (leftAt && away > AWAY_MS && corner.dataset.quiet === undefined) void dog.play("back");
      },
      on,
    );

    // With less motion wanted it only says hello.
    if (prefersReducedMotion()) void dog.play("arrive");
    else dog.start();
    return () => {
      controller.abort();
      cancelAnimationFrame(drawing);
      dog.end();
    };
  }, []);

  const close = () => {
    setOpen(false);
    // From the chat's frame the focus cannot be taken in Firefox, only given up.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    button.current?.focus();
    void life.current?.play("close");
  };

  const toggle = () => {
    if (open) {
      close();
      return;
    }
    setLoaded(true);
    setOpen(true);
    life.current?.quiet();
    void life.current?.play("open");
  };

  const pet = () => {
    setGlad(true);
    const now = Date.now();
    if (open || asleep || now - pettedAt.current < PETTED_MS) return;
    pettedAt.current = now;
    void life.current?.play("pet");
  };

  let label = labels.open;
  if (open) label = labels.close;
  let controls: string | undefined;
  if (loaded) controls = PANEL_ID;

  return (
    <aside
      ref={root}
      aria-label={labels.open}
      className={cx("dog-corner", open && "dog-corner-open", !here && "dog-corner-away")}
      data-pose={(asleep && "asleep") || undefined}
      data-mood={(glad && "glad") || undefined}
      data-quiet={open || undefined}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) close();
      }}
    >
      {loaded && <ChatPanel id={PANEL_ID} open={open} onClose={close} />}
      {!open && <Talk messages={messages} />}
      <div className="dog-run">
        <button
          ref={button}
          type="button"
          className="dog-button"
          aria-label={label}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={controls}
          data-testid="chat-dog"
          onClick={toggle}
          onPointerEnter={(event) => {
            if (event.pointerType === "mouse") pet();
          }}
          onPointerLeave={() => setGlad(false)}
        >
          <Dog />
        </button>
      </div>
    </aside>
  );
}
