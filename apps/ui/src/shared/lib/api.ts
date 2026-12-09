import type { ChunkUploader } from "../../modules/transfer";
import { ApiClient, TransferError } from "../../modules/transfer";

export const xhrUploader: ChunkUploader = (url, headers, body, { signal, onProgress }) =>
  new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    xhr.open("PUT", url);
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (event) => onProgress?.(event.loaded);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) onProgress?.(body.length);
      resolve({ status: xhr.status, text: xhr.responseText });
    };
    xhr.onerror = () => reject(new TransferError("network", "the chunk could not be sent"));
    xhr.ontimeout = () => reject(new TransferError("network", "sending the chunk timed out"));
    xhr.onabort = () => reject(new TransferError("aborted", "the upload was cancelled"));
    xhr.onloadend = () => signal?.removeEventListener("abort", abort);
    signal?.addEventListener("abort", abort, { once: true });
    xhr.send(body);
  });

export const api = new ApiClient({ uploader: xhrUploader });
