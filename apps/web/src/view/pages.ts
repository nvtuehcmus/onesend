import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist";
import { TextLayer } from "pdfjs-dist/legacy/build/pdf.mjs";

import { pdfZoom } from "./protocol";

/** How wide a page is drawn, in the window's pixels, where the window is wide enough. */
const PAGE_WIDTH = 640;

/** A page that lies on its side is wider by as much as a sheet of A4 is. */
const SIDEWAYS = Math.SQRT2;

/** The most pixels one page is drawn with: what a canvas can hold in every browser. */
const MAX_PIXELS = 2 ** 24;

/** After the last change of size, the pages are drawn anew. Until then they are stretched. */
const SETTLE_MS = 150;

/** A page of the PDF: its place in the window, and its picture while it is near. */
interface Sheet {
  readonly number: number;
  readonly element: HTMLElement;
  page: PDFPageProxy | null;
  /** As the PDF gives it; the first page's until its own is known. */
  size: { width: number; height: number };
  canvas: HTMLCanvasElement | null;
  text: HTMLElement | null;
  /** How fine the picture was drawn: the pixels of the screen it is wide. */
  drawn: number;
  /** It could not be drawn: it stays white. */
  failed: boolean;
}

interface Point {
  x: number;
  y: number;
}

/** What the pages tell of. */
interface PagesEvents {
  /** The page in the middle of the window is now this one. */
  onAt: (page: number) => void;
  /** The reader enlarged them here. */
  onZoom: (zoom: number) => void;
}

/**
 * The pages of a PDF, one under the other. Only those in the window and next
 * to it are drawn, one at a time, so a long PDF needs no more memory than a
 * short one and only the parts that are looked at are read.
 */
export class Pages {
  private readonly sheets: Sheet[] = [];
  /** To be drawn, the first one first. */
  private wanted: Sheet[] = [];
  private zoom = 1;
  private at = 0;
  private working = false;
  private drawing: { sheet: Sheet; task: RenderTask } | null = null;
  private settling: ReturnType<typeof setTimeout> | null = null;

  constructor(
    root: HTMLElement,
    private readonly pdf: PDFDocumentProxy,
    first: PDFPageProxy,
    private readonly events: PagesEvents,
  ) {
    const { width, height } = first.getViewport({ scale: 1 });
    for (let number = 1; number <= pdf.numPages; number += 1) {
      const element = document.createElement("div");
      element.className = "page";
      this.sheets.push({
        number,
        element,
        page: null,
        size: { width, height },
        canvas: null,
        text: null,
        drawn: 0,
        failed: false,
      });
    }
    this.sheets[0]!.page = first;
    this.fit(this.sheets);
    root.replaceChildren(...this.sheets.map((sheet) => sheet.element));
    window.addEventListener("scroll", () => this.look(), { passive: true });
    window.addEventListener("resize", () => this.resize());
    window.addEventListener("wheel", (event) => this.pinch(event), { passive: false });
    this.look();
  }

  /** Enlarges the pages, from their size in the window. What is at `around` stays where it is. */
  setZoom(zoom: number, around?: Point): void {
    const next = pdfZoom(zoom);
    if (next === this.zoom) return;
    this.zoom = next;
    this.resize(around);
  }

  /** Two fingers on a trackpad reach the page as a wheel with the control key. */
  private pinch(event: WheelEvent): void {
    if (!event.ctrlKey) return;
    event.preventDefault();
    const around = { x: event.clientX, y: event.clientY };
    this.setZoom(this.zoom * Math.exp(-event.deltaY / 100), around);
    this.events.onZoom(this.zoom);
  }

  /** Gives every page its size again: the window's has changed, or the zoom. */
  private resize(around: Point = middle()): void {
    const sheet = this.sheetAt(window.scrollY + around.y);
    const before = sheet.element.getBoundingClientRect();
    this.fit(this.sheets);
    const after = sheet.element.getBoundingClientRect();
    const across = (around.x - before.left) / before.width;
    const down = (around.y - before.top) / before.height;
    window.scrollBy(
      after.left + across * after.width - around.x,
      after.top + down * after.height - around.y,
    );
    this.drawing?.task.cancel();
    this.wanted = [];
    if (this.settling) clearTimeout(this.settling);
    this.settling = setTimeout(() => {
      this.settling = null;
      this.look();
    }, SETTLE_MS);
  }

  /** Gives pages their size in the window. */
  private fit(sheets: readonly Sheet[]): void {
    const root = document.documentElement;
    const side = parseFloat(getComputedStyle(root).getPropertyValue("--side"));
    const room = root.clientWidth - 2 * side;
    for (const { element, size, page } of sheets) {
      let most = PAGE_WIDTH;
      if (size.width > size.height) most *= SIDEWAYS;
      const width = Math.round(Math.min(room, most) * this.zoom);
      element.style.width = `${width}px`;
      element.style.height = `${Math.round((width * size.height) / size.width)}px`;
      // What the words over the picture measure themselves by.
      const scale = (width / size.width) * (page?.userUnit ?? 1);
      element.style.setProperty("--total-scale-factor", String(scale));
    }
  }

  /** The page at a height of the document, or the nearest one above it. */
  private sheetAt(y: number): Sheet {
    let low = 0;
    let high = this.sheets.length - 1;
    while (low < high) {
      const half = Math.ceil((low + high) / 2);
      if (this.sheets[half]!.element.offsetTop <= y) low = half;
      else high = half - 1;
    }
    return this.sheets[low]!;
  }

  /** Looks at what is in the window: what to draw, what to put away, and which page it is at. */
  private look(): void {
    if (this.settling) return;
    const top = window.scrollY;
    const height = window.innerHeight;
    const place = (y: number) => this.sheetAt(y).number - 1;
    const first = place(top);
    const last = place(top + height);
    this.wanted = [
      ...this.sheets.slice(first, last + 1),
      ...this.sheets.slice(last + 1, place(top + 2 * height) + 1),
      ...this.sheets.slice(place(top - height), first).reverse(),
    ];
    const near = new Set(this.wanted);
    for (const sheet of this.sheets) {
      if (sheet.canvas && !near.has(sheet)) putAway(sheet);
    }
    if (this.drawing && !near.has(this.drawing.sheet)) this.drawing.task.cancel();

    const at = place(top + height / 2) + 1;
    if (at !== this.at) {
      this.at = at;
      this.events.onAt(at);
    }
    void this.work();
  }

  /** Draws what is wanted, until all of it is drawn. */
  private async work(): Promise<void> {
    if (this.working) return;
    this.working = true;
    for (let sheet = this.next(); sheet; sheet = this.next()) await this.draw(sheet);
    this.working = false;
  }

  private next(): Sheet | undefined {
    return this.wanted.find((sheet) => !sheet.failed && sheet.drawn !== fineness(sheet));
  }

  /** A page turns out to have a size of its own. What is in the window stays where it is. */
  private learnSize(sheet: Sheet, page: PDFPageProxy): void {
    const { width, height } = page.getViewport({ scale: 1 });
    const { element } = sheet;
    const before = element.offsetHeight;
    sheet.page = page;
    sheet.size = { width, height };
    this.fit([sheet]);
    if (element.offsetTop < window.scrollY) window.scrollBy(0, element.offsetHeight - before);
  }

  private async draw(sheet: Sheet): Promise<void> {
    const canvas = document.createElement("canvas");
    try {
      const page = sheet.page ?? (await this.pdf.getPage(sheet.number));
      if (!sheet.page) this.learnSize(sheet, page);
      if (!this.wanted.includes(sheet)) return;
      const width = sheet.element.clientWidth;
      const height = sheet.element.clientHeight;
      const wanted = fineness(sheet);
      const viewport = page.getViewport({ scale: width / sheet.size.width });
      const fine = Math.min(window.devicePixelRatio, Math.sqrt(MAX_PIXELS / (width * height)));
      canvas.width = Math.max(1, Math.floor(width * fine));
      canvas.height = Math.max(1, Math.floor(height * fine));
      // The first time, it is seen as it is drawn.
      if (!sheet.canvas) sheet.element.prepend(canvas);
      const task = page.render({
        canvas,
        viewport,
        transform: [canvas.width / viewport.width, 0, 0, canvas.height / viewport.height, 0, 0],
      });
      this.drawing = { sheet, task };
      await task.promise;
      this.drawing = null;
      if (sheet.canvas) discard(sheet.canvas);
      sheet.canvas = canvas;
      sheet.drawn = wanted;
      sheet.element.prepend(canvas);
      if (!sheet.text) await addText(sheet, page, viewport).catch(() => undefined);
    } catch (error) {
      this.drawing = null;
      if (sheet.canvas !== canvas) discard(canvas);
      // One that was stopped is drawn again if it is still wanted.
      const stopped = error instanceof Error && error.name === "RenderingCancelledException";
      if (!stopped) sheet.failed = true;
    }
  }
}

function middle(): Point {
  return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
}

/** How fine a page is to be drawn: the pixels of the screen it is wide. */
function fineness({ element }: Sheet): number {
  return element.clientWidth * window.devicePixelRatio;
}

/** Gives a picture's memory back at once, not when the browser gets to it. */
function discard(canvas: HTMLCanvasElement): void {
  canvas.remove();
  canvas.width = 0;
  canvas.height = 0;
}

function putAway(sheet: Sheet): void {
  if (sheet.canvas) discard(sheet.canvas);
  sheet.text?.remove();
  sheet.canvas = null;
  sheet.text = null;
  sheet.drawn = 0;
  sheet.page?.cleanup();
}

/** The page's words over its picture, to be selected. A page without any is still a page. */
async function addText(
  sheet: Sheet,
  page: PDFPageProxy,
  viewport: ReturnType<PDFPageProxy["getViewport"]>,
): Promise<void> {
  const container = document.createElement("div");
  container.className = "page-text";
  sheet.text = container;
  const layer = new TextLayer({ textContentSource: page.streamTextContent(), container, viewport });
  await layer.render();
  // Unless it has been put away meanwhile.
  if (sheet.text === container) sheet.element.append(container);
}
