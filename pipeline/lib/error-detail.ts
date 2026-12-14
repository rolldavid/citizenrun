/**
 * What a log line says of a thrown error beyond its class. Node gives its system, stream and zlib
 * errors the class `Error` (a reset socket is `Error: aborted` with the code `ECONNRESET`, a cut
 * gzip body `Error: unexpected end of file` with `Z_BUF_ERROR`), so the class alone does not say
 * what failed.
 *
 * The message is logged with its values masked, because no row content, address or coordinate is
 * ever logged (00 §12, D-116): every quoted span becomes `[value]` (a parser or a database quotes
 * the value it refuses), every decimal number with two or more places becomes `[number]` (a
 * coordinate, however it is separated), and every run shaped like a street address or a post
 * office box becomes `[address]`. Lines are joined and the text is cut to ERROR_MESSAGE_MAX
 * characters. The logger's `redact()` then masks emails, keys and network addresses (CTL-38).
 */
export type ErrorDetail = {
  /** The error's own `code` when it is a bare upper-case identifier (`ECONNRESET`, `Z_BUF_ERROR`). */
  readonly errorCode?: string;
  /** The error's message, masked as above; empty when it has none. */
  readonly errorMessage?: string;
  /** The class of the error's `cause`, when that is an error. */
  readonly causeClass?: string;
  /** The code of the error's `cause`, under the rule of `errorCode`. */
  readonly causeCode?: string;
};

/** The longest message a log line carries, the cut mark included. */
export const ERROR_MESSAGE_MAX = 200;
// Only this much of a message is read, which bounds the work of the masks on a long one.
const READ_MAX = 4000;

const CODE = /^[A-Z0-9][A-Z0-9_]{0,63}$/;
const CLASS = /^[A-Za-z][A-Za-z0-9_]{0,99}$/;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const DOUBLE_QUOTES = new Set(['"', '`', '“', '”']);
const SINGLE_QUOTES = new Set(["'", '‘', '’']);

// A decimal with two or more places that is not part of a dotted run (a version or an IP address,
// which redact() masks).
const DECIMAL = /(?<![\d.])-?\d+\.\d{2,}(?![\d.]*\d)/g;
const STREET_SUFFIX =
  'street|st|avenue|ave|road|rd|boulevard|blvd|drive|dr|lane|ln|court|ct|circle|cir|way|place|pl|' +
  'parkway|pkwy|highway|hwy|terrace|ter|trail|trl|route|rte';
const STREET_ADDRESS = new RegExp(
  `\\b\\d+[a-z]?(?:\\s+[\\w.'-]+){1,5}?\\s+(?:${STREET_SUFFIX})\\b\\.?`,
  'gi',
);
const PO_BOX = /\bp\.?\s?o\.?\s+box\s+\d+/gi;

function codeOf(value: object): string | undefined {
  const code: unknown = Reflect.get(value, 'code');
  return typeof code === 'string' && CODE.test(code) ? code : undefined;
}

function classOf(value: Error): string {
  const name: unknown = value.name;
  return typeof name === 'string' && CLASS.test(name) ? name : 'Error';
}

// A single quote opens a value only where no letter or digit comes before it, and closes one only
// where none comes after it, so the apostrophe of `state's` is neither.
function opensValue(text: string, index: number): boolean {
  const mark = text.charAt(index);
  if (DOUBLE_QUOTES.has(mark)) {
    return true;
  }
  return SINGLE_QUOTES.has(mark) && !LETTER_OR_DIGIT.test(text.charAt(index - 1));
}

function closesValue(text: string, index: number): boolean {
  const mark = text.charAt(index);
  if (DOUBLE_QUOTES.has(mark)) {
    return true;
  }
  return SINGLE_QUOTES.has(mark) && !LETTER_OR_DIGIT.test(text.charAt(index + 1));
}

// Everything from the first opening quote to the last closing quote after it, so a quoted value
// that holds quotes of its own (a JSON snippet) is masked whole; to the end when nothing closes it.
function maskQuoted(text: string): string {
  let open = -1;
  for (let index = 0; index < text.length; index += 1) {
    if (opensValue(text, index)) {
      open = index;
      break;
    }
  }
  if (open === -1) {
    return text;
  }
  let close = -1;
  for (let index = text.length - 1; index > open; index -= 1) {
    if (closesValue(text, index)) {
      close = index;
      break;
    }
  }
  return `${text.slice(0, open)}[value]${close === -1 ? '' : text.slice(close + 1)}`;
}

/** The message of an error as a log line may carry it (see the module comment). */
export function maskErrorMessage(message: string): string {
  const masked = maskQuoted(message.slice(0, READ_MAX).replace(/\s+/g, ' ').trim())
    .replace(DECIMAL, '[number]')
    .replace(STREET_ADDRESS, '[address]')
    .replace(PO_BOX, '[address]');
  return masked.length <= ERROR_MESSAGE_MAX ? masked : `${masked.slice(0, ERROR_MESSAGE_MAX - 1)}…`;
}

/**
 * The fields a failure line adds to its `errorClass`: the code, the masked message, and the class
 * and code of the cause. Empty for a thrown value that is not an error. Never throws: a field whose
 * reading throws is left out.
 */
export function errorDetail(error: unknown): ErrorDetail {
  if (!(error instanceof Error)) {
    return {};
  }
  try {
    const message: unknown = error.message;
    const errorCode = codeOf(error);
    const cause: unknown = error.cause;
    const causeCode = cause instanceof Error ? codeOf(cause) : undefined;
    return {
      ...(errorCode === undefined ? {} : { errorCode }),
      errorMessage: typeof message === 'string' ? maskErrorMessage(message) : '',
      ...(cause instanceof Error ? { causeClass: classOf(cause) } : {}),
      ...(causeCode === undefined ? {} : { causeCode }),
    };
  } catch {
    return {};
  }
}
