import { TransferError } from "../transfer";

/**
 * Chrome and Edge on computers give the page a handle to a file the person
 * dropped, or picked through their own file picker, and the page may keep it:
 * after a reload it asks the browser to read the file again, instead of
 * asking the person to pick it. Other browsers give no handle, and their
 * files have none here.
 *
 * Only Chrome and Edge, from version 158, keep handles here. Reading a kept
 * handle back crashes the whole browser in some Chromium builds: Chrome for
 * Testing 153, the Chromium Playwright brings, does (checked 05/12/2026), and
 * Opera users report the same; Google Chrome 158 does not. Other Chromium
 * browsers pick the file again after a reload, as Firefox and Safari do.
 */

/** The oldest Chrome and Edge checked to read a kept handle back without crashing. */
const HANDLES_FROM_VERSION = 158;
const HANDLE_BRANDS = new Set(["Google Chrome", "Microsoft Edge"]);

/** The part of `navigator` that tells which browser this is; only Chromium has it. */
interface BrandingNavigator {
  userAgentData?: { mobile: boolean; brands: readonly { brand: string; version: string }[] };
}

/** Whether this browser keeps handles to files: Chrome or Edge on a computer, version 158 or later. */
export function keepsFileHandles(
  nav: BrandingNavigator | undefined = globalThis.navigator as BrandingNavigator | undefined,
): boolean {
  const data = nav?.userAgentData;
  if (!data || data.mobile) return false;
  return data.brands.some(
    (entry) => HANDLE_BRANDS.has(entry.brand) && Number(entry.version) >= HANDLES_FROM_VERSION,
  );
}

interface HandleItem {
  getAsFileSystemHandle(): Promise<FileSystemHandle | null>;
}

interface OpenFilePicker {
  showOpenFilePicker(options: { multiple: boolean }): Promise<FileSystemFileHandle[]>;
}

interface ReadPermission {
  queryPermission(descriptor: { mode: "read" }): Promise<PermissionState>;
  requestPermission(descriptor: { mode: "read" }): Promise<PermissionState>;
}

function givesHandle(item: DataTransferItem): item is DataTransferItem & HandleItem {
  return "getAsFileSystemHandle" in item;
}

function hasOpenPicker(target: Window): target is Window & OpenFilePicker {
  return "showOpenFilePicker" in target;
}

function hasPermissions(
  handle: FileSystemFileHandle,
): handle is FileSystemFileHandle & ReadPermission {
  return "queryPermission" in handle && "requestPermission" in handle;
}

/** Each file the browser gave a handle with, and that handle, by the file object itself. */
const handles = new WeakMap<File, Promise<FileSystemFileHandle | null>>();

/** The handle the browser gave with a file, or null if it gave none. */
export function handleOf(file: File): Promise<FileSystemFileHandle | null> {
  return handles.get(file) ?? Promise.resolve(null);
}

/** Whether a drag carries files (and not, say, text being moved within the page). */
export function carriesFiles(data: DataTransfer): boolean {
  return data.types.includes("Files");
}

/**
 * The files of a drop. Where the browser gives handles, each file keeps its
 * own. Call it inside the drop event: the handles can be asked for only then.
 */
export function droppedFiles(data: DataTransfer): File[] {
  const files = [...data.files];
  if (!keepsFileHandles()) return files;
  const items = Array.from(data.items).filter((item) => item.kind === "file");
  // The list of files and the list of items name the same files in the same
  // order; if they do not even have the same length, no handle is kept.
  if (items.length !== files.length) return files;
  items.forEach((item, index) => {
    const file = files[index];
    if (!file || !givesHandle(item)) return;
    const handle = item.getAsFileSystemHandle().then(
      (found) => {
        if (found?.kind !== "file" || found.name !== file.name) return null;
        return found as FileSystemFileHandle;
      },
      () => null,
    );
    handles.set(file, handle);
  });
  return files;
}

/**
 * Opens the file picker. Chrome and Edge on computers open their own, which
 * gives handles, and the files picked are returned. Elsewhere, or if that
 * picker is refused, the page's file input opens instead and delivers the
 * files through its change event: then, as when the person cancels, the
 * result is null.
 */
export async function pickFiles(
  input: HTMLInputElement,
  multiple: boolean,
): Promise<File[] | null> {
  if (!keepsFileHandles() || !hasOpenPicker(window)) {
    input.click();
    return null;
  }
  let picked: FileSystemFileHandle[];
  try {
    picked = await window.showOpenFilePicker({ multiple });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return null;
    input.click();
    return null;
  }
  const files: File[] = [];
  for (const handle of picked) {
    try {
      const file = await handle.getFile();
      handles.set(file, Promise.resolve(handle));
      files.push(file);
    } catch {
      // Gone between the pick and now: left out, as if it had not been picked.
    }
  }
  return files;
}

/**
 * The file behind a kept handle, read again. The browser may ask the person
 * first, which needs a click: call it from one. Throws `read_denied` if the
 * browser says no, and `file_changed` if the file is no longer where it was.
 */
export async function readAgain(handle: FileSystemFileHandle): Promise<File> {
  if (hasPermissions(handle)) {
    let state = await handle.queryPermission({ mode: "read" });
    if (state === "prompt") state = await handle.requestPermission({ mode: "read" });
    if (state !== "granted") {
      throw new TransferError("read_denied", "the browser did not let the page read the file");
    }
  }
  try {
    return await handle.getFile();
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotAllowedError") {
      throw new TransferError("read_denied", "the browser did not let the page read the file");
    }
    throw new TransferError("file_changed", "the file is no longer where it was");
  }
}
