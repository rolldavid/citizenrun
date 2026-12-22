// The switch for the public pages' visible summary: the server-written `#os-hero` block, its
// stylesheet and its image's preload. The head's title, description, canonical and share tags and
// the page data are written either way.

/**
 * Whether the four public pages write their visible summary (read by `publicPageResult`). Off: the
 * summary turns on when the app removes it after it takes over the page; until then it would stay
 * above the app.
 */
export const PUBLIC_HERO_SUMMARY_ON = false;
