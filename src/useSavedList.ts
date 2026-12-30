import type { Phrase } from "./db";
import { log } from "./log";
import { useVisibleQuery } from "./useVisibleQuery";

const lastSeen = new Map<string, Phrase[]>();
const SLOW_MS = 1000;

/**
 * A live list that survives switching tabs: it shows what was last on screen
 * while the database is read again. `name` must be unique to the query.
 */
export function useSavedList(name: string, query: () => Promise<Phrase[]>): Phrase[] | undefined {
  return useVisibleQuery(
    async () => {
      const began = Date.now();
      const slow = setTimeout(() => log(`still loading ${name} from the database`), SLOW_MS);
      try {
        const list = await query();
        lastSeen.set(name, list);
        if (Date.now() - began >= SLOW_MS) log(`loaded ${name} after ${Date.now() - began}ms`);
        return list;
      } catch (e) {
        log(`couldn't load ${name}: ${String(e)}`);
        throw e;
      } finally {
        clearTimeout(slow);
      }
    },
    name,
    lastSeen.get(name),
  );
}
