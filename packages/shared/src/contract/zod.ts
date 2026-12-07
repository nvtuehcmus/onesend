import { z } from "zod";

// Neither place these schemas run lets code be made from strings: the web
// app's Content-Security-Policy forbids it, and Workers refuse it. Without
// this, zod tries `new Function` once, when the first object schema is built,
// and the browser reports the refused try as a policy violation even though
// zod catches it. Every schema of the contract imports `z` from here, so this
// runs before any of them is built. package.json lists this file under
// `sideEffects`: it only passes `z` on, and a bundler would otherwise leave it out.
z.config({ jitless: true });

export { z };
