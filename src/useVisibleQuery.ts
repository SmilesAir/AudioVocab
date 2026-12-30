import { useLiveQuery } from "dexie-react-hooks";
import { useRef } from "react";
import { useVisible } from "./openCopies";

/** A live query that leaves the database alone while this copy is hidden, keeping its last result. */
export function useVisibleQuery<T>(query: () => Promise<T>, name: string, initial?: T): T | undefined {
  const visible = useVisible();
  const last = useRef<T | undefined>(initial);
  return useLiveQuery(
    async () => {
      if (!visible) return last.current;
      const result = await query();
      last.current = result;
      return result;
    },
    [name, visible],
    initial,
  );
}
