// What the bar of a thread decides about its words: when there is something to send, where an emoji
// goes and what the Enter key does. Pure, so each rule has its own cases.

/** Where the caret stands in a text, or what is selected of it: indexes of the text. */
export type Selection = { start: number; end: number };

/**
 * Characters that draw nothing by themselves, from the first to the last of each run: spaces and
 * controls, joiners and other format characters, variation selectors, the frame of a keycap, tags
 * and the empty letters of some scripts. They are written out because not every phone's engine
 * knows the names Unicode gives such groups.
 */
const DRAWS_NOTHING: readonly (readonly [number, number])[] = [
  [0x0000, 0x0020],
  [0x007f, 0x00a0],
  [0x00ad, 0x00ad],
  [0x034f, 0x034f],
  [0x061c, 0x061c],
  [0x115f, 0x1160],
  [0x1680, 0x1680],
  [0x17b4, 0x17b5],
  [0x180b, 0x180f],
  [0x2000, 0x200f],
  [0x2028, 0x202f],
  [0x205f, 0x206f],
  [0x20e3, 0x20e3],
  [0x2800, 0x2800],
  [0x3000, 0x3000],
  [0x3164, 0x3164],
  [0xfe00, 0xfe0f],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xfff0, 0xfffb],
  [0xe0000, 0xe0fff],
];

function drawsNothing(character: string): boolean {
  const code = character.codePointAt(0) ?? 0;
  return DRAWS_NOTHING.some(([first, last]) => code >= first && code <= last);
}

/** True where a text holds a letter, a sign or an emoji: something the other side would see. */
export function hasMeaning(text: string): boolean {
  for (const character of text) {
    if (!drawsNothing(character)) return true;
  }
  return false;
}

/** By how many characters a text is longer than `most`, as the server counts them; 0 while it fits. */
export function charactersOver(text: string, most: number): number {
  return Math.max(0, Array.from(text.trim()).length - most);
}

/** The text with `piece` in place of what was selected, and where the caret stands after it. */
export function insertAt(
  text: string,
  { start, end }: Selection,
  piece: string,
): { text: string; caret: number } {
  const from = Math.min(Math.max(0, Math.min(start, end)), text.length);
  const to = Math.min(Math.max(from, Math.max(start, end)), text.length);
  return {
    text: text.slice(0, from) + piece + text.slice(to),
    caret: from + piece.length,
  };
}

/**
 * What a key press says of itself. A browser's key event says which modifier keys were down and
 * whether an input method is at work; a phone's says the key and nothing more.
 */
export type KeyNews = { key: string; shiftKey?: unknown; isComposing?: unknown; keyCode?: unknown };

/** The code a browser gives every key an input method is still using. */
const WITH_INPUT_METHOD = 229;

/**
 * True where Enter sends: on a real keyboard, without Shift, and not while an input method is
 * choosing a word. A phone's return key makes a line, in the app and in its browser.
 */
export function sendsOnKey(news: KeyNews, realKeyboard: boolean): boolean {
  return (
    news.key === 'Enter' &&
    realKeyboard &&
    news.shiftKey === false &&
    news.isComposing !== true &&
    news.keyCode !== WITH_INPUT_METHOD
  );
}
