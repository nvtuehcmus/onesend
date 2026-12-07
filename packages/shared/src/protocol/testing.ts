/**
 * Deterministic variants for known-answer tests. They take the nonce from the
 * caller; using them outside tests would allow nonce reuse, which breaks
 * AES-GCM. Nothing here is exported from the package entry point.
 */
export { sealChunkWithNonce } from "./chunk";
export { sealMetaWithNonce } from "./meta";
export { sealNoteWithNonce } from "./note";
export { wrapSessionKeyWithNonce } from "./slot";
export { sealThumbWithNonce } from "./thumb";
