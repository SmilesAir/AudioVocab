import { useLiveQuery } from "dexie-react-hooks";
import { getSettings } from "./db";

/** Undefined until the database has loaded. */
export const useSettings = () => useLiveQuery(getSettings);
