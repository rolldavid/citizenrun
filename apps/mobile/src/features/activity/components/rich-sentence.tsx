import type { JSX } from 'react';

import { Text } from '@/ui/components/text';

/** Stands before a name inside a translated sentence. A private-use character no catalog holds. */
export const NAME_START = '\uE000';
/** Stands after a name inside a translated sentence. */
export const NAME_END = '\uE001';

export type SentencePart = { text: string; strong: boolean };

const MARKERS = /[\uE000\uE001]/g;

/** A data value (a handle, an office title) wrapped so splitMarked finds it; any marker already in it is removed. */
export function markName(value: string): string {
  return `${NAME_START}${value.replace(MARKERS, '')}${NAME_END}`;
}

/**
 * A sentence in its parts: what stands between a start and an end marker is a strong part, the
 * rest plain parts. No part is empty and none holds a marker.
 */
export function splitMarked(sentence: string): SentencePart[] {
  const parts: SentencePart[] = [];
  let strong = false;
  let text = '';
  const close = (): void => {
    if (text === '') {
      return;
    }
    const last = parts.at(-1);
    if (last?.strong === strong) {
      // A marker with no partner changes nothing: the words on both sides are one part.
      last.text += text;
    } else {
      parts.push({ text, strong });
    }
    text = '';
  };
  for (const character of sentence) {
    if (character === NAME_START) {
      close();
      strong = true;
    } else if (character === NAME_END) {
      close();
      strong = false;
    } else {
      text += character;
    }
  }
  close();
  return parts;
}

/** Ends the sentence's line: what follows starts a line of its own in the same text. */
const NEW_LINE = '\n';
/**
 * Ends the quoted words. A comment is quoted without a full stop at its end, and the age stands
 * right after it: with this, what is drawn reads as the row's name says it, "a long line 6h".
 */
const WORD_END = ' ';

export type RichSentenceProps = {
  parts: readonly SentencePart[];
  /** Words quoted under the sentence, on a line of their own: the start of a comment. */
  under?: string | null;
};

/**
 * The parts as children of the caller's C-Text: marked parts in a nested C-Text bodyStrong. It
 * draws its first part and then itself for the rest, so a list cell holds no array (D-178). What
 * is given as `under` follows the last part on a new line, in a nested C-Text caption: it is part
 * of the same text, so the caller's limit of lines cuts it.
 */
export function RichSentence({ parts, under = null }: RichSentenceProps): JSX.Element | null {
  const [first, ...rest] = parts;
  if (first === undefined) {
    return under === null || under === '' ? null : (
      <>
        {NEW_LINE}
        <Text role="caption" tone="secondary">
          {under}
        </Text>
        {WORD_END}
      </>
    );
  }
  return (
    <>
      {first.strong ? (
        <Text role="bodyStrong" tone="inherit">
          {first.text}
        </Text>
      ) : (
        first.text
      )}
      <RichSentence parts={rest} under={under} />
    </>
  );
}
