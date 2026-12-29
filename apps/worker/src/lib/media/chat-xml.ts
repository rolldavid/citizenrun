import { isUtf8 } from 'node:buffer';

// The parts of a document sent in a chat, read as XML just far enough to find an element, its attributes
// and its words. Each reading passes over the text once, whatever is in it, and what two programs could
// read in two ways is not read at all.

/** Text that is no XML, or that says one thing here and another elsewhere. */
export class XmlError extends Error {
  override readonly name = 'XmlError';

  constructor() {
    super('The part cannot be read.');
  }
}

export type XmlElement = {
  /** Without its prefix. */
  name: string;
  /** By their names as they are written. */
  attributes: ReadonlyMap<string, string>;
  /** What stands between its tags; empty unless it was asked for. */
  words: string;
};

/**
 * Whether a part says one thing only, whoever reads it: in UTF-8, with a head that names no other
 * encoding, and without a document type, which could bring entities of its own.
 */
export function isPlainXml(bytes: Buffer): boolean {
  if (!isUtf8(bytes) || bytes.includes(0)) {
    return false;
  }
  for (let at = bytes.indexOf('<!'); at >= 0; at = bytes.indexOf('<!', at + 2)) {
    // A comment or a section of plain text begins like this too.
    if (bytes[at + 2] !== 0x2d && bytes[at + 2] !== 0x5b) {
      return false;
    }
  }
  const head = bytes.toString('utf8', 0, 1024).replace(/^\uFEFF/u, '');
  return !/^\s*<\?xml\s/iu.test(head) || HEAD.test(head);
}

const HEAD =
  /^<\?xml\s+version\s*=\s*["']1\.\d["'](?:\s+encoding\s*=\s*["']utf-8["'])?(?:\s+standalone\s*=\s*["'](?:yes|no)["'])?\s*\?>/iu;

const NAMED: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

function plain(value: string): string {
  return value.replace(/&(?:#x([0-9a-f]+)|#([0-9]+)|([a-z]+));/giu, (whole, hex, dec, name) => {
    if (typeof name === 'string') {
      return NAMED[name] ?? whole;
    }
    const code = typeof hex === 'string' ? parseInt(hex, 16) : Number(dec);
    return code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });
}

const localName = (name: string): string => name.slice(name.lastIndexOf(':') + 1);

/** The place behind `end`, which has to come. */
function behind(xml: string, end: string, from: number): number {
  const at = xml.indexOf(end, from);
  if (at < 0) {
    throw new XmlError();
  }
  return at + end.length;
}

/** No element of a real document has nearly as many. */
const ATTRIBUTES_MAX = 256;
const TAG_NAME = /[^\s/<>]*/uy;
const ATTRIBUTE = /\s+([^\s=/>"'<]+)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/uy;
const TAG_END = /\s*(\/?)>/uy;

function matchAt(pattern: RegExp, xml: string, at: number): RegExpExecArray | null {
  pattern.lastIndex = at;
  return pattern.exec(xml);
}

/** The attributes from `at` on to the end of the tag. */
function readTag(
  xml: string,
  at: number,
): { attributes: Map<string, string>; empty: boolean; end: number } {
  const attributes = new Map<string, string>();
  let from = at;
  for (;;) {
    const found = matchAt(ATTRIBUTE, xml, from);
    if (found === null) {
      break;
    }
    const [whole, key = '', double, single] = found;
    if (attributes.has(key) || attributes.size >= ATTRIBUTES_MAX) {
      throw new XmlError();
    }
    attributes.set(key, plain(double ?? single ?? ''));
    from += whole.length;
  }
  const end = matchAt(TAG_END, xml, from);
  if (end === null) {
    throw new XmlError();
  }
  return { attributes, empty: end[1] === '/', end: from + end[0].length };
}

type Open = { name: string; attributes: Map<string, string>; words: string };

/**
 * The elements of these names, or all of them, with or without a prefix, in their order. One of
 * `withWords` comes once it is closed, with its words; any other as soon as it is opened. One of them may
 * hold one other, as the rules of a table hold their formula; each comes with its own words.
 */
export function* xmlElements(
  xml: string,
  names: ReadonlySet<string> | null,
  withWords: ReadonlySet<string> = new Set(),
): Generator<XmlElement> {
  const opened: Open[] = [];
  let at = 0;
  for (;;) {
    const open = opened.at(-1);
    const next = xml.indexOf('<', at);
    if (open !== undefined) {
      open.words += plain(xml.slice(at, next < 0 ? xml.length : next));
    }
    if (next < 0) {
      if (open !== undefined) {
        throw new XmlError();
      }
      return;
    }
    if (xml.startsWith('<!--', next)) {
      at = behind(xml, '-->', next + 4);
    } else if (xml.startsWith('<![CDATA[', next)) {
      at = behind(xml, ']]>', next + 9);
      if (open !== undefined) {
        open.words += xml.slice(next + 9, at - 3);
      }
    } else if (xml.startsWith('<?', next)) {
      at = behind(xml, '?>', next + 2);
    } else if (xml.startsWith('</', next)) {
      if (open !== undefined) {
        const name = localName(matchAt(TAG_NAME, xml, next + 2)?.[0] ?? '');
        if (open.name !== name) {
          throw new XmlError();
        }
        yield open;
        opened.pop();
      }
      at = next + 2;
    } else {
      const written = matchAt(TAG_NAME, xml, next + 1)?.[0] ?? '';
      const name = localName(written);
      if (
        opened.length > 1 ||
        open?.name === name ||
        (open !== undefined && !withWords.has(name))
      ) {
        // What is read for its words holds nothing else.
        throw new XmlError();
      }
      if (names !== null && !names.has(name)) {
        at = next + 1;
        continue;
      }
      const { attributes, empty, end } = readTag(xml, next + 1 + written.length);
      at = end;
      if (empty || !withWords.has(name)) {
        yield { name, attributes, words: '' };
      } else {
        opened.push({ name, attributes, words: '' });
      }
    }
  }
}

/** The value of an attribute, whatever its prefix; an empty text when there is none. */
export function attributeOf({ attributes }: XmlElement, name: string): string {
  const found = [...attributes].filter(([key]) => localName(key) === name);
  if (found.length > 1) {
    throw new XmlError();
  }
  return found[0]?.[1] ?? '';
}
