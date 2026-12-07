/**
 * Path prefix the service worker answers with a streamed download. Replaced at
 * build time (see vite.config.ts) rather than imported, because the service
 * worker must be one self-contained file: a shared module would turn into an
 * import statement, which a classic service worker cannot have.
 */
declare const __DOWNLOAD_PATH__: string;

/**
 * Where the PDF viewer's page finds pdf.js's own files (character maps, fonts,
 * decoders). Replaced at build time (see vite.view.config.ts).
 */
declare const __PDF_FILES__: string;
