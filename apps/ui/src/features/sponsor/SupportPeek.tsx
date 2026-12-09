import type { ConfigResponse } from "@onesend/server/contract";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { cx } from "../../shared/components/ui";
import { useConfig } from "../../shared/lib/config";
import { useI18n } from "../../shared/lib/i18n";
import { prefersReducedMotion } from "../../shared/lib/motion";
import type { SellingConfig } from "../upgrade/parts";
import { UpgradeDialog } from "../upgrade/UpgradeDialog";
import type { Point } from "./jump";
import { jumpKeyframes, lookAt, placeOver } from "./jump";
import { EYE_LEVEL, PuppyHead, PuppyPaws, PuppySitting, PuppyTail, SITTING } from "./Puppy";
import { SupportDialog } from "./SupportDialog";

const OUT_MS = 720;
const HOME_MS = 660;

const THANKS_MS = 2600;

const QUIET_MS = 20_000;
const VERSE_MS = 3_600;
const RHYME = ["support.rhyme1", "support.rhyme2", "support.rhyme3"] as const;

const SHOW: Keyframe[] = [
  { opacity: 0, transform: "scale(0.94)" },
  { opacity: 1, transform: "none" },
];

const HIDE: Keyframe[] = [
  { opacity: 1, transform: "none" },
  { opacity: 0, transform: "scale(0.94)" },
];

let arrived = false;

type Phase = "idle" | "out" | "open" | "back";

function offersSupport(config: ConfigResponse): boolean {
  const { donation, sponsor, contact } = config.sponsorship;
  return Boolean(donation ?? sponsor ?? contact ?? config.upgrade);
}

function canJump(): boolean {
  return !prefersReducedMotion() && "showPopover" in HTMLElement.prototype;
}

function fadeBackdrop(
  dialog: HTMLDialogElement,
  opacity: number[],
  timing: KeyframeAnimationOptions,
): Animation | null {
  try {
    return dialog.animate({ opacity }, { ...timing, pseudoElement: "::backdrop" });
  } catch {
    return null;
  }
}

function ignore(): void {}

export function SupportPeek() {
  const { t } = useI18n();
  const config = useConfig();
  const [settled] = useState(() => arrived);
  const [greeting, setGreeting] = useState(() => !arrived);
  const [phase, setPhase] = useState<Phase>("idle");
  const [travelled, setTravelled] = useState(false);
  const [thanks, setThanks] = useState(false);
  const [verse, setVerse] = useState(-1);
  const [begging, setBegging] = useState(false);
  const [upgrading, setUpgrading] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const frame = useRef<HTMLSpanElement>(null);
  const head = useRef<SVGSVGElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const jumper = useRef<SVGSVGElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const seat = useRef<SVGSVGElement>(null);

  useEffect(() => {
    arrived = true;
  }, []);

  useEffect(() => {
    const element = root.current;
    const face = button.current;
    if (!element || !face || prefersReducedMotion()) return;
    let next = 0;
    let pointer: Point | null = null;
    const look = () => {
      next = 0;
      if (!pointer) return;
      const box = face.getBoundingClientRect();
      const eyes = { x: box.left + box.width / 2, y: box.top + box.height * EYE_LEVEL };
      const toward = lookAt(eyes, pointer);
      element.style.setProperty("--look-x", toward.x.toFixed(3));
      element.style.setProperty("--look-y", toward.y.toFixed(3));
    };
    const follow = (event: PointerEvent) => {
      pointer = { x: event.clientX, y: event.clientY };
      if (!next) next = requestAnimationFrame(look);
    };
    window.addEventListener("pointermove", follow, { passive: true });
    window.addEventListener("pointerdown", follow, { passive: true });
    return () => {
      window.removeEventListener("pointermove", follow);
      window.removeEventListener("pointerdown", follow);
      cancelAnimationFrame(next);
    };
  }, []);

  useEffect(() => {
    if (!thanks) return;
    const timer = window.setTimeout(() => setThanks(false), THANKS_MS);
    return () => window.clearTimeout(timer);
  }, [thanks]);

  useEffect(() => {
    if (phase !== "idle") return;
    let ms = QUIET_MS;
    let next = 0;
    if (begging) {
      ms = VERSE_MS;
      next = verse + 1;
    }
    const timer = window.setTimeout(() => {
      setGreeting(false);
      setBegging(next < RHYME.length);
      if (next < RHYME.length) setVerse(next);
    }, ms);
    return () => window.clearTimeout(timer);
  }, [phase, begging, verse]);

  useLayoutEffect(() => {
    if (phase !== "out" && phase !== "back") return;
    const top = layer.current;
    const puppy = jumper.current;
    const box = dialog.current;
    const chair = seat.current;
    const face = head.current;
    const window_ = frame.current;
    if (!top || !puppy || !box || !chair || !face || !window_) return;

    const home = placeOver(face.getBoundingClientRect(), SITTING);
    const edge = window_.getBoundingClientRect().bottom;
    const place = chair.getBoundingClientRect();
    const sheet = box.getBoundingClientRect();
    const seated = placeOver(
      { left: place.left, top: Math.max(place.top, sheet.top), width: place.width },
      SITTING,
    );
    const originX = Math.round(seated.x - sheet.left);
    const originY = Math.round(seated.y - sheet.top);
    box.style.transformOrigin = `${originX}px ${originY}px`;
    if (!top.matches(":popover-open")) top.showPopover();

    let from = home;
    let to = seated;
    let behind: "start" | "end" = "start";
    let duration = OUT_MS;
    if (phase === "back") {
      from = seated;
      to = home;
      behind = "end";
      duration = HOME_MS;
    }
    const jump = jumpKeyframes(from, to, { size: SITTING, edge, behind });
    const timing: KeyframeAnimationOptions = { duration, easing: "linear", fill: "forwards" };
    const flight = puppy.animate(jump.puppy, timing);
    const animations = [flight, top.animate(jump.layer, timing)];

    if (phase === "out") {
      animations.push(
        box.animate(SHOW, {
          duration: 380,
          delay: 150,
          easing: "cubic-bezier(0.2, 0.8, 0.3, 1)",
          fill: "backwards",
        }),
      );
      const dim = fadeBackdrop(box, [0, 1], { duration: 420, fill: "backwards" });
      if (dim) animations.push(dim);
      flight.finished.then(() => setPhase("open"), ignore);
    } else {
      const fade = box.animate(HIDE, {
        duration: 260,
        delay: 110,
        easing: "cubic-bezier(0.5, 0, 0.75, 0)",
        fill: "forwards",
      });
      const dim = fadeBackdrop(box, [1, 0], { duration: 360, delay: 110, fill: "forwards" });
      animations.push(fade);
      if (dim) animations.push(dim);
      const close = () => {
        if (box.open) box.close();
      };
      Promise.all([fade.finished, dim?.finished]).then(close, ignore);
      flight.finished.then(() => {
        close();
        setPhase("idle");
        setThanks(true);
      }, ignore);
    }
    return () => {
      for (const animation of animations) animation.cancel();
    };
  }, [phase]);

  if (config && !offersSupport(config)) return null;

  const launch = () => {
    if (phase !== "idle") return;
    setThanks(false);
    setBegging(false);
    setGreeting(false);
    setTravelled(true);
    if (canJump()) {
      setPhase("out");
    } else {
      setPhase("open");
    }
  };

  const requestClose = () => {
    const box = dialog.current;
    if (phase !== "open" || !box) return;
    if (canJump()) {
      setPhase("back");
    } else {
      box.close();
    }
  };

  const closed = () => {
    if (phase === "back") return;
    setPhase("idle");
    setThanks(true);
  };

  const away = phase !== "idle";
  let mood: string | undefined;
  if (away) {
    mood = "excited";
  } else if (thanks) {
    mood = "thanks";
  } else if (begging) {
    mood = "begging";
  }
  let say = t("support.hi");
  const begged = RHYME[verse];
  if (begged) say = t(begged);
  if (thanks) say = t("support.thanks");
  let selling: SellingConfig | null = null;
  if (config?.upgrade) selling = config as SellingConfig;

  return (
    <div
      ref={root}
      data-mood={mood}
      className={cx(
        "pup",
        settled && "pup-settled",
        greeting && "pup-greet",
        travelled && "pup-home",
        away && "pup-away",
      )}
    >
      <button
        ref={button}
        type="button"
        aria-haspopup="dialog"
        aria-label={t("support.button")}
        title={t("support.button")}
        data-testid="support-button"
        onClick={launch}
        className="pup-button"
      >
        <span ref={frame} className="pup-window">
          <PuppyHead ref={head} />
        </span>
        <PuppyPaws />
        <span key={verse} aria-hidden className="pup-bubble">
          {say}
        </span>
      </button>
      <span className="pup-tail-window">
        <PuppyTail />
      </span>
      {(phase === "out" || phase === "back") &&
        createPortal(
          <div ref={layer} popover="manual" aria-hidden className="pup-jumper-layer">
            <PuppySitting ref={jumper} className="pup-jumper" />
          </div>,
          document.body,
        )}
      {away && (
        <SupportDialog
          ref={dialog}
          seat={seat}
          seated={phase === "open"}
          onRequestClose={requestClose}
          onClosed={closed}
          onUpgrade={() => {
            setPhase("idle");
            setUpgrading(true);
          }}
        />
      )}
      {upgrading && selling && (
        <UpgradeDialog
          config={selling}
          onClose={() => {
            setUpgrading(false);
            button.current?.focus();
          }}
        />
      )}
    </div>
  );
}
