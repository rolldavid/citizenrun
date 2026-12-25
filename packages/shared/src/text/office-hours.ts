/**
 * An office's hours as lines of text. The words stay the source's own, because a source that says
 * "by appointment" or "first Tuesday" fits no table of times: only the breaks between its parts and
 * the space around them are tidied, and each line starts with a capital.
 */
export function officeHoursLines(value: string): string[] {
  return value
    .split(/\s*(?:[;|\n]|,\s*(?=and closed\b|closed\b))\s*/i)
    .map((line) =>
      line
        .replace(/\s+/g, ' ')
        .replace(/ ?[‐‑‒–—-] ?(?=\S)/g, (dash, at: number, whole: string) =>
          // A dash inside a word ("walk-in") is no range.
          /[\p{L}]/u.test(whole[at - 1] ?? '') && dash.trim() === dash ? dash : ' – ',
        )
        .trim()
        .replace(/^\p{Ll}/u, (letter) => letter.toUpperCase()),
    )
    .filter((line) => line !== '');
}
