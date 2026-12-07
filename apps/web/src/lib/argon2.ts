import type { Argon2id } from "@onesend/shared/protocol";

/**
 * Argon2id for the protocol package, backed by hash-wasm (WebAssembly compiled
 * from the reference C implementation). Loaded on first use: only sessions
 * with a password need it.
 */
export const argon2id: Argon2id = async (input) => {
  const { argon2id: run } = await import("hash-wasm");
  const out = await run({
    password: input.password,
    salt: input.salt,
    memorySize: input.memoryKiB,
    iterations: input.passes,
    parallelism: input.parallelism,
    hashLength: input.outputBytes,
    outputType: "binary",
  });
  return new Uint8Array(out);
};
