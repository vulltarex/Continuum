// Mod demo: răspunsuri AI pre-generate, ca demo-ul să meargă și fără rețea.
// Cum se umple cache-ul: rulezi scenariul local, copiezi din consolă
// răspunsurile bune în src/data/ai-cache.json sub aceeași cheie.
import cache from "@/data/ai-cache.json";

const DEMO = process.env.DEMO_MODE === "1";
type Source = { source: "live" | "cache" };

export async function withCache<T extends object>(
  key: string,
  live: () => Promise<T>,
  timeoutMs = 8000,
): Promise<T & Source> {
  const cached = (cache as Record<string, unknown>)[key] as T | undefined;
  if (DEMO && cached) return { ...cached, source: "cache" };

  try {
    const result = await Promise.race([
      live(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("timeout")), timeoutMs),
      ),
    ]);
    if (process.env.NODE_ENV === "development") {
      console.info(`[ai-cache] "${key}":`, JSON.stringify(result));
    }
    return { ...result, source: "live" };
  } catch (err) {
    if (cached) return { ...cached, source: "cache" };
    throw err;
  }
}
