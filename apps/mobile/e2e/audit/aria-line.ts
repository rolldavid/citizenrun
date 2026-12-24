// The accessible name of a Tab stop, as the walk reads it. It stands apart from the walk because the
// walk is typed against the browser's DOM, which the scripts that test this are not.

const ARIA_LINE = /^- ([a-z][a-z-]*)(?: "((?:[^"\\]|\\.)*)")?/;
/** A line whose key YAML must quote, such as a name that holds a colon and a space. */
const QUOTED_KEY = /^- '((?:[^']|'')*)'/;

/** Role and name from the first line of a Playwright aria snapshot, such as `- button "Run for this office"`. */
export function parseAriaLine(snapshot: string): { role: string; name: string } {
  const first = snapshot.split('\n', 1)[0] ?? '';
  const key = QUOTED_KEY.exec(first)?.[1];
  const match = ARIA_LINE.exec(key === undefined ? first : `- ${key.replaceAll("''", "'")}`);
  if (match?.[1] === undefined) {
    return { role: 'generic', name: '' };
  }
  return { role: match[1], name: (match[2] ?? '').replace(/\\(["\\])/g, '$1') };
}
