/**
 * The Google Analytics 4 property a build measures its public pages into,
 * named at build time by VITE_GA_MEASUREMENT_ID (for onesend.click, in
 * apps/web/.env.production.local, which git ignores), or null. A build
 * without it has no analytics at all and the strict policy on every page;
 * a copy of the source sends nothing to anyone's property.
 */
export function measurementId(value: unknown): string | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  const id = value.trim();
  // A typo would load Google's tag for nothing: the build refuses it (src/prerender.tsx imports this).
  if (!/^G-[A-Z0-9]{4,16}$/.test(id)) {
    throw new Error(`VITE_GA_MEASUREMENT_ID must look like G-XXXXXXXXXX, not "${id}"`);
  }
  return id;
}

export const MEASUREMENT_ID: string | null = measurementId(import.meta.env.VITE_GA_MEASUREMENT_ID);
