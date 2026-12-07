import type { ChunkUploader } from "../transfer";
import { ApiClient, TransferError } from "../transfer";

/**
 * Uploads a chunk with XMLHttpRequest, because `fetch` cannot report how much
 * of a request body has been sent and a progress bar needs exactly that.
 *
 * The signal belongs to the whole file's upload and outlives every chunk, so
 * the abort listener comes off it when the request ends. Left on, it kept the
 * request and the chunk it carried until the last chunk was sent: a 2 GB file
 * held most of its 2 GB in the page.
 */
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

/** The one API client of the app. Same origin, so no base URL. */
export const api = new ApiClient({ uploader: xhrUploader });
