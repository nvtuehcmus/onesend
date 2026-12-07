import { argon2id as hashWasmArgon2id } from "hash-wasm";

import type { Argon2id } from "../kdf";

/** The Argon2id implementation the web app ships, adapted to the protocol's contract. */
export const argon2id: Argon2id = async (input) => {
  const out = await hashWasmArgon2id({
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

/** Cheapest parameters a client still accepts, to keep the test suite fast. */
export const MIN_COST = { memoryKiB: 19 * 1024, passes: 2, parallelism: 1 } as const;
