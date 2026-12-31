// What a visitor with no account reads of Explore (D-1088): short pages and a bounded list, so a
// copy of the whole site is slow. The API applies both; the app tells the end of a list from the
// end of what a visitor sees.

/** The most rows of one page for a visitor. */
export const VISITOR_PAGE_MAX = 24; // D-1088

/** The most rows of one list for a visitor, over all its pages. */
export const VISITOR_LIST_MAX = 480; // D-1088

/** The longest a ZIP code is written: ZIP+4, with its hyphen. */
export const ZIP_TEXT_MAX = 10;

const ZIP_TEXT = /^\s*([0-9]{5})(?:-[0-9]{4})?\s*$/;

/** The five digits of a typed ZIP code (`78701`, `78701-1234`), or null when the text is not one. */
export function zipOf(text: string): string | null {
  return ZIP_TEXT.exec(text)?.[1] ?? null;
}
