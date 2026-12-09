export function measurementId(value: unknown): string | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  const id = value.trim();
  if (!/^G-[A-Z0-9]{4,16}$/.test(id)) {
    throw new Error(`VITE_GA_MEASUREMENT_ID must look like G-XXXXXXXXXX, not "${id}"`);
  }
  return id;
}

export const MEASUREMENT_ID: string | null = measurementId(import.meta.env.VITE_GA_MEASUREMENT_ID);
