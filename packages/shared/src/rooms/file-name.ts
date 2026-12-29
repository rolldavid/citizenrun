import { FILE_EXTENSIONS } from './file-types.ts';
import type { FileContentType } from './file-types.ts';

// The name of a file is what its sender's device called it. It is shown to others and becomes a name
// on their disk, so it is one line of visible characters, without a path, and its ending says what the
// file is and nothing else.

/** Unicode characters in the name of a file, its ending included. */
export const FILE_NAME_MAX = 120;
/** What a request may carry for it, in UTF-16 units. */
export const FILE_NAME_MAX_INPUT_UNITS = 1_000;

// What is drawn as nothing or turns the direction of text: control and format characters, those that
// programs leave out, the empty Braille cell, and unassigned ones.
const HIDDEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Default_Ignorable_Code_Point}\u2800]/gu;
// What some systems do not take in a name.
const RESERVED = /[<>:"|?*]/gu;

/** The name a file is stored and shown under. */
export function fileNameOf(raw: string | undefined, contentType: FileContentType): string {
  const ending = `.${FILE_EXTENSIONS[contentType]}`;
  const last = (raw ?? '').split(/[/\\]/u).at(-1) ?? '';
  const name = last
    .normalize('NFC')
    .replace(/[^\S\uFEFF]+/gu, ' ')
    .replace(HIDDEN, '')
    .replace(RESERVED, '_')
    .trim();
  const stem = (name.toLowerCase().endsWith(ending) ? name.slice(0, -ending.length) : name).replace(
    /^[.\s]+|[.\s]+$/gu,
    '',
  );
  const short = Array.from(stem)
    .slice(0, FILE_NAME_MAX - ending.length)
    .join('')
    .trimEnd();
  return `${short === '' ? 'file' : short}${ending}`;
}
