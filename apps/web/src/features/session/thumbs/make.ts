import type { Bytes } from "@onesend/shared/protocol";

import { deviceHints } from "../../../lib/device";
import { smallJpeg, thumbSize } from "../../../lib/small-jpeg";
import { deviceBudget } from "../../../transfer";
import { openView, VIEW_SANDBOX } from "../../../view/frame";
import { VIEW_ORIGIN } from "../../../view/origin";
import { showable } from "../showable";

/** A picture that takes longer than this is not made. */
const PATIENCE_MS = 2_000;

/** The memory an image may take while it is made smaller, in chunk budgets: it is for a moment. */
const IMAGE_ROOM = 4;

/** A video that has gone to a frame has it by now, if it does not tell. */
const FRAME_MS = 200;

/** The longer side a video's frame is first drawn with: a canvas cannot be as large as some videos are. */
const FRAME_PIXELS = 1280;

/** What an image's transparent parts let through: paper, as the stamp it is shown on. */
const PAPER = "#faf8f2";

/** Runs jobs one after another, however each one ends. */
function oneByOne(): <T>(job: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return (job) => {
    const mine = last.then(job);
    last = mine.catch(() => undefined);
    return mine;
  };
}

/** Each takes memory for a moment. The viewer has to load before it draws a PDF: nothing else waits for that. */
const drawing = oneByOne();
const drawingPdfs = oneByOne();

/**
 * A small picture of a file being sent, as a JPEG: of an image, of a moment of
 * a video, or of a PDF's first page. Null when there is nothing to draw, this
 * browser cannot, or it takes too long: the file is then listed without one.
 */
export async function makeThumb(file: File): Promise<Bytes | null> {
  const preview = showable(file.name, file.size);
  if (!preview || preview.mime === "image/svg+xml") return null;
  if (preview.kind === "pdf") return drawingPdfs(() => ofPdf(file));
  // As what its name says it is, whatever the file says.
  const blob = file.slice(0, file.size, preview.mime);
  if (preview.kind === "image") return drawing(() => inTime((signal) => ofImage(blob, signal)));
  if (preview.kind === "video") return drawing(() => inTime((signal) => ofVideo(blob, signal)));
  return null;
}

/** What `draw` draws, as a JPEG; null if it fails or takes too long. */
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

/** Waits until an image or a video says `event`. */
function until(element: HTMLElement, event: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error(`no ${event}`));
    element.addEventListener(event, () => resolve(), { once: true, signal });
    element.addEventListener("error", fail, { once: true, signal });
    signal.addEventListener("abort", fail, { once: true });
  });
}

/** A canvas of paper. */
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

/** Draws a picture as small as a thumbnail is. */
async function drawSmall(whole: ImageBitmap | HTMLCanvasElement): Promise<HTMLCanvasElement> {
  const { width, height } = thumbSize(whole.width, whole.height);
  // In a step of its own: made small as it is decoded, fine print breaks up in
  // Safari, and as it is drawn, in Firefox.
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
    // Tells its size before it is decoded, which takes memory for every pixel.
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
    // It has sound only.
    if (video.videoWidth === 0) return null;
    // Many begin black.
    const there = until(video, "seeked", signal);
    const frame = nextFrame(video);
    video.currentTime = Math.min(1, video.duration / 2);
    await there;
    // Safari is there a little before the frame is: drawing then draws nothing, and stops the page for a second.
    await Promise.race([frame, new Promise((resolve) => setTimeout(resolve, FRAME_MS))]);
    const { videoWidth: width, videoHeight: height } = video;
    const scale = Math.min(1, FRAME_PIXELS / Math.max(width, height));
    // A bitmap of it would not do: in Firefox, one of a video filmed upright lies on its side.
    const [whole, context] = paper(Math.ceil(width * scale), Math.ceil(height * scale));
    context.drawImage(video, 0, 0, whole.width, whole.height);
    return await drawSmall(whole);
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

/** Waits for a video's next frame. It is not told of while the page is in the background. */
function nextFrame(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve) => {
    if ("requestVideoFrameCallback" in video) video.requestVideoFrameCallback(() => resolve());
    // Firefox before 132 does not tell, and needs no waiting for.
    else resolve();
  });
}

/** The PDF viewer's page draws it, in a frame nobody sees. */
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
      // It is only drawn: there is nothing to say to anyone.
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
