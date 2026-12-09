import type { Bytes } from "@onesend/server/protocol";

import { VIEW_ORIGIN } from "../../../config/origins";
import { openView, VIEW_SANDBOX } from "../../../modules/pdf-viewer";
import { deviceBudget } from "../../../modules/transfer";
import { deviceHints } from "../../../shared/lib/device";
import { smallJpeg, thumbSize } from "../../../shared/lib/small-jpeg";
import { showable } from "../showable";

const PATIENCE_MS = 2_000;

const IMAGE_ROOM = 4;

const FRAME_MS = 200;

const FRAME_PIXELS = 1280;

const PAPER = "#faf8f2";

function oneByOne(): <T>(job: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return (job) => {
    const mine = last.then(job);
    last = mine.catch(() => undefined);
    return mine;
  };
}

const drawing = oneByOne();
const drawingPdfs = oneByOne();

export async function makeThumb(file: File): Promise<Bytes | null> {
  const preview = showable(file.name, file.size);
  if (!preview || preview.mime === "image/svg+xml") return null;
  if (preview.kind === "pdf") return drawingPdfs(() => ofPdf(file));
  const blob = file.slice(0, file.size, preview.mime);
  if (preview.kind === "image") return drawing(() => inTime((signal) => ofImage(blob, signal)));
  if (preview.kind === "video") return drawing(() => inTime((signal) => ofVideo(blob, signal)));
  return null;
}

async function inTime(
  draw: (signal: AbortSignal) => Promise<HTMLCanvasElement | null>,
): Promise<Bytes | null> {
  const signal = AbortSignal.timeout(PATIENCE_MS);
  const late = new Promise<null>((resolve) => {
    signal.addEventListener("abort", () => resolve(null), { once: true });
  });
  const canvas = await Promise.race([draw(signal).catch(() => null), late]);
  if (!canvas) return null;
  const jpeg = await smallJpeg(canvas);
  if (!jpeg) return null;
  return new Uint8Array(jpeg);
}

function until(element: HTMLElement, event: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error(`no ${event}`));
    element.addEventListener(event, () => resolve(), { once: true, signal });
    element.addEventListener("error", fail, { once: true, signal });
    signal.addEventListener("abort", fail, { once: true });
  });
}

function paper(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("no canvas");
  context.fillStyle = PAPER;
  context.fillRect(0, 0, width, height);
  return [canvas, context];
}

async function drawSmall(whole: ImageBitmap | HTMLCanvasElement): Promise<HTMLCanvasElement> {
  const { width, height } = thumbSize(whole.width, whole.height);
  const small = await createImageBitmap(whole, {
    resizeWidth: width,
    resizeHeight: height,
    resizeQuality: "high",
  });
  const [canvas, context] = paper(width, height);
  context.drawImage(small, 0, 0);
  small.close();
  return canvas;
}

async function ofImage(blob: Blob, signal: AbortSignal): Promise<HTMLCanvasElement | null> {
  const url = URL.createObjectURL(blob);
  const image = new Image();
  try {
    image.src = url;
    await until(image, "load", signal);
  } finally {
    URL.revokeObjectURL(url);
  }
  const memory = image.naturalWidth * image.naturalHeight * 4;
  if (memory > IMAGE_ROOM * deviceBudget(deviceHints())) return null;
  const whole = await createImageBitmap(blob);
  const canvas = await drawSmall(whole);
  whole.close();
  return canvas;
}

async function ofVideo(blob: Blob, signal: AbortSignal): Promise<HTMLCanvasElement | null> {
  const url = URL.createObjectURL(blob);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  try {
    video.src = url;
    await until(video, "loadedmetadata", signal);
    if (video.videoWidth === 0) return null;
    const there = until(video, "seeked", signal);
    const frame = nextFrame(video);
    video.currentTime = Math.min(1, video.duration / 2);
    await there;
    await Promise.race([frame, new Promise((resolve) => setTimeout(resolve, FRAME_MS))]);
    const { videoWidth: width, videoHeight: height } = video;
    const scale = Math.min(1, FRAME_PIXELS / Math.max(width, height));
    const [whole, context] = paper(Math.ceil(width * scale), Math.ceil(height * scale));
    context.drawImage(video, 0, 0, whole.width, whole.height);
    return await drawSmall(whole);
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

function nextFrame(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve) => {
    if ("requestVideoFrameCallback" in video) video.requestVideoFrameCallback(() => resolve());
    else resolve();
  });
}

function ofPdf(file: File): Promise<Bytes | null> {
  return new Promise((resolve) => {
    const frame = document.createElement("iframe");
    let late: ReturnType<typeof setTimeout> | undefined;
    const end = (jpeg: Bytes | null) => {
      clearTimeout(late);
      view.close();
      frame.remove();
      resolve(jpeg);
    };
    const view = openView(
      frame,
      {
        size: file.size,
        read: async (start, stop) => new Uint8Array(await file.slice(start, stop).arrayBuffer()),
      },
      { task: "picture", words: { password: "", wrongPassword: "", open: "" } },
      {
        onReady: () => {
          late = setTimeout(() => end(null), PATIENCE_MS);
        },
        onSaid: (said) => {
          if (said.type === "picture") end(new Uint8Array(said.jpeg));
          else if (said.type === "unshowable") end(null);
        },
        onError: () => end(null),
      },
    );
    frame.setAttribute("sandbox", VIEW_SANDBOX);
    frame.referrerPolicy = "no-referrer";
    frame.className = "pointer-events-none fixed top-0 left-0 size-px opacity-0";
    frame.tabIndex = -1;
    frame.setAttribute("aria-hidden", "true");
    frame.src = `${VIEW_ORIGIN}/`;
    document.body.append(frame);
  });
}
