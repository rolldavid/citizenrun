/** Bytes written as escapes, side by side. */
const ESCAPED_RUN = /(?:%[0-9a-f]{2})+/gi;
/** An escaped sign of plain text. */
const ESCAPED_SIGN = /%([2-7][0-9a-f])/gi;
/** What is left of an escape that spells nothing. */
const BROKEN_ESCAPE = /%\w{0,2}/g;
/** The dashes a page may write for a hyphen. */
const DASHES = /[\u2010-\u2015\u2212]/g;

/** What a run of escapes spells; its plain signs alone where it is not valid text. */
function spelled(run: string): string {
  try {
    return decodeURIComponent(run);
  } catch {
    return run.replace(ESCAPED_SIGN, (_, code: string) =>
      String.fromCharCode(Number.parseInt(code, 16)),
    );
  }
}

/** The address as a reader understands it: unescaped, and wide or styled signs as plain ones. */
export function plainText(address: string): string {
  let text = address;
  let next = text.replace(ESCAPED_RUN, spelled);
  // An escape may itself be escaped; the text gets shorter each time.
  while (next !== text) {
    text = next;
    next = text.replace(ESCAPED_RUN, spelled);
  }
  return text.replace(BROKEN_ESCAPE, ' ').normalize('NFKC').replace(DASHES, '-');
}
