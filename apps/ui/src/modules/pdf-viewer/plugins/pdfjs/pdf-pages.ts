import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist";
import { TextLayer } from "pdfjs-dist/legacy/build/pdf.mjs";

import { pdfZoom } from "../../ports/pdf-viewer.port";

const PAGE_WIDTH = 640;

const SIDEWAYS = Math.SQRT2;

const MAX_PIXELS = 2 ** 24;

const SETTLE_MS = 150;

interface Sheet {
  readonly number: number;
  readonly element: HTMLElement;
  page: PDFPageProxy | null;
  size: { width: number; height: number };
  canvas: HTMLCanvasElement | null;
  text: HTMLElement | null;
  drawn: number;
  failed: boolean;
}

interface Point {
  x: number;
  y: number;
}

interface PagesEvents {
  onAt: (page: number) => void;
  onZoom: (zoom: number) => void;
}

export class Pages {
  private readonly sheets: Sheet[] = [];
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

  setZoom(zoom: number, around?: Point): void {
    const next = pdfZoom(zoom);
    if (next === this.zoom) return;
    this.zoom = next;
    this.resize(around);
  }

  private pinch(event: WheelEvent): void {
    if (!event.ctrlKey) return;
    event.preventDefault();
    const around = { x: event.clientX, y: event.clientY };
    this.setZoom(this.zoom * Math.exp(-event.deltaY / 100), around);
    this.events.onZoom(this.zoom);
  }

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
      const scale = (width / size.width) * (page?.userUnit ?? 1);
      element.style.setProperty("--total-scale-factor", String(scale));
    }
  }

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

  private async work(): Promise<void> {
    if (this.working) return;
    this.working = true;
    for (let sheet = this.next(); sheet; sheet = this.next()) await this.draw(sheet);
    this.working = false;
  }

  private next(): Sheet | undefined {
    return this.wanted.find((sheet) => !sheet.failed && sheet.drawn !== fineness(sheet));
  }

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
      const stopped = error instanceof Error && error.name === "RenderingCancelledException";
      if (!stopped) sheet.failed = true;
    }
  }
}

function middle(): Point {
  return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
}

function fineness({ element }: Sheet): number {
  return element.clientWidth * window.devicePixelRatio;
}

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
  if (sheet.text === container) sheet.element.append(container);
}
