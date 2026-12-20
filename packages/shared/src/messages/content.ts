import { MESSAGE_BODY_MAX_CODE_POINTS } from './constants.ts';

// L-message-content: the one normalisation of a message body, and the preview cut of its text.

export type MessageBodyRefusal = 'invalid_format' | 'too_long';

/** Thrown by normalizeMessageBody; code is the field code of the refusal. */
export class MessageBodyError extends Error {
  readonly code: MessageBodyRefusal;

  constructor(code: MessageBodyRefusal) {
    super('message body refused');
    this.name = 'MessageBodyError';
    this.code = code;
  }
}

/** Unicode code points, so an emoji is one. */
export function codePointLength(text: string): number {
  return Array.from(text).length;
}

/** The four steps of L-message-content in order; null means no body. Throws MessageBodyError. */
export function normalizeMessageBody(raw: string): string | null {
  const nfc = raw.normalize('NFC');
  if (nfc.includes('\u0000')) throw new MessageBodyError('invalid_format');
  const trimmed = nfc.trim();
  if (trimmed === '') return null;
  if (codePointLength(trimmed) > MESSAGE_BODY_MAX_CODE_POINTS) {
    throw new MessageBodyError('too_long');
  }
  return trimmed;
}

/** The first maxCodePoints code points after line breaks become spaces; never splits a surrogate pair. */
export function previewText(
  body: string,
  maxCodePoints: number,
  breaks: 'collapse' | 'each',
): string {
  const spaced =
    breaks === 'collapse'
      ? body.replace(/(?:\r\n|[\n\r\u2028\u2029])+/g, ' ')
      : body.replace(/\r\n|[\n\r\u2028\u2029]/g, ' ');
  return Array.from(spaced).slice(0, maxCodePoints).join('');
}
