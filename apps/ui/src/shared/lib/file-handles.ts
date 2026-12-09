import { TransferError } from "../../modules/transfer";

const HANDLES_FROM_VERSION = 158;
const HANDLE_BRANDS = new Set(["Google Chrome", "Microsoft Edge"]);

interface BrandingNavigator {
  userAgentData?: { mobile: boolean; brands: readonly { brand: string; version: string }[] };
}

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

const handles = new WeakMap<File, Promise<FileSystemFileHandle | null>>();

export function handleOf(file: File): Promise<FileSystemFileHandle | null> {
  return handles.get(file) ?? Promise.resolve(null);
}

export function carriesFiles(data: DataTransfer): boolean {
  return data.types.includes("Files");
}

export function droppedFiles(data: DataTransfer): File[] {
  const files = [...data.files];
  if (!keepsFileHandles()) return files;
  const items = Array.from(data.items).filter((item) => item.kind === "file");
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
    } catch {}
  }
  return files;
}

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
