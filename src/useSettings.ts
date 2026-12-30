import { getSettings } from "./db";
import { useVisibleQuery } from "./useVisibleQuery";

/** Undefined until the database has loaded. */
export const useSettings = () => useVisibleQuery(getSettings, "settings");
