// The pattern alone, so the app entry can export it without the key builders the server uses (D-974).

/** The pattern every feed item key matches (L-item-key). */
export const ITEM_KEY_PATTERN =
  /^((post|share|office|result|deadline|candidacy):[0-9a-f-]{36}|spotlight:[a-z0-9]+(-[a-z0-9]+)*|paid:(districts|state|nation)|story:[a-z0-9]+(-[a-z0-9]+)*:[0-9]{4}|suggestions|set_location|confirm_districts)$/;
export const ITEM_KEY_MAX = 128; // L-item-key
