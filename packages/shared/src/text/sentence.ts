// The words of a source as a value: how they begin, and where their first sentence ends.

/** Endings of a short form after which a sentence goes on, so its stop is not the end of one. */
const SHORT_FORMS: ReadonlySet<string> = new Set(
  (
    'art ave bldg blvd ch co dept dist div dr fl ft gov hon inc jr mr mrs ms mt no nos rd rep rev ' +
    'rm sec sen sr st stat ste supp vs'
  ).split(' '),
);

/**
 * The text with a capital at its start, where its first word is written in small letters. A word
 * with a capital of its own ("eFiling") is left as its owner writes it.
 */
export function capitalized(text: string): string {
  return /^\p{Ll}+(?!\p{L})/u.test(text) ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

/** The first sentence of a text; the whole text where it holds one, or where its end is not sure. */
export function firstSentence(text: string): string {
  for (const stop of text.matchAll(/([\p{L}\d.]*)[.!?]["”')\]]*(?=\s+["“'(]?[\p{Lu}\d])/gu)) {
    const word = stop[1] ?? '';
    // An initial or a run of them ("U.S."), or a short form.
    const goesOn = /(?:^|\.)\p{L}$/u.test(word) || SHORT_FORMS.has(word.toLowerCase());
    if (!goesOn) {
      return text.slice(0, stop.index + stop[0].length);
    }
  }
  return text;
}
