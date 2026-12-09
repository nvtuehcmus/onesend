import { argon2id as hashWasmArgon2id } from "hash-wasm";

import type { Argon2id } from "../kdf";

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

export const MIN_COST = { memoryKiB: 19 * 1024, passes: 2, parallelism: 1 } as const;
