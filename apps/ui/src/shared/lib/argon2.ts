import type { Argon2id } from "@onesend/server/protocol";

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
