// The text of a fetched body, decoded by the character encoding it declares. A page served as
// windows-1252 or ISO-8859-1 decoded as UTF-8 turns its single-byte characters (a no-break space,
// a curly quote) into U+FFFD, and a quote that crosses one no longer grounds.

/** How far into an HTML body a `<meta>` declaration is looked for, as browsers do. */
const META_SCAN_BYTES = 1024;

const HEADER_CHARSET = /;\s*charset\s*=\s*(?:"([^"]*)"|([^;\s]+))/i;
const COMMENT = /<!--[\s\S]*?-->/g;
const META = /<meta\b[^>]*>/gi;
const CONTENT = /\scontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;
const CHARSET_ATTRIBUTE =
  /[\s/"']charset\s*=\s*(?:"\s*([^"]*?)\s*"|'\s*([^']*?)\s*'|([^\s"'>/]+))/i;
const HTTP_EQUIV_CONTENT_TYPE = /\shttp-equiv\s*=\s*["']?\s*content-type\b/i;
const CHARSET_IN_CONTENT = /charset\s*=\s*["']?\s*([^\s"';]+)/i;

type Decoder = InstanceType<typeof TextDecoder>;

/** The decoder for an encoding label, or null when the label names no encoding Node knows. */
function decoderFor(label: string | null | undefined): Decoder | null {
  const trimmed = label?.trim() ?? '';
  if (trimmed === '') {
    return null;
  }
  try {
    return new TextDecoder(trimmed);
  } catch {
    return null;
  }
}

/** The encoding a byte order mark names, which outranks every declaration. */
function bomDecoder(bytes: Uint8Array): Decoder | null {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8');
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be');
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le');
  }
  return null;
}

/** The `charset` parameter of a Content-Type header, or null. */
export function headerCharset(contentType: string | null | undefined): string | null {
  const match = HEADER_CHARSET.exec(contentType ?? '');
  const label = (match?.[1] ?? match?.[2] ?? '').trim();
  return label === '' ? null : label;
}

/**
 * The encoding a `<meta charset>` or `<meta http-equiv="Content-Type" content="…; charset=…">` in
 * the first bytes of the page declares, or null.
 */
export function metaCharset(bytes: Uint8Array): string | null {
  // Every encoding a page can declare in a meta element agrees with ASCII on the markup.
  const head = new TextDecoder('windows-1252')
    .decode(bytes.subarray(0, META_SCAN_BYTES))
    .replace(COMMENT, '');
  for (const [tag] of head.matchAll(META)) {
    const content = CONTENT.exec(tag);
    const attributes = content === null ? tag : tag.replace(content[0], ' ');
    const own = CHARSET_ATTRIBUTE.exec(attributes);
    const ownLabel = own?.[1] ?? own?.[2] ?? own?.[3];
    if (ownLabel !== undefined && decoderFor(ownLabel) !== null) {
      return ownLabel.trim();
    }
    if (content !== null && HTTP_EQUIV_CONTENT_TYPE.test(attributes)) {
      const value = content[1] ?? content[2] ?? content[3] ?? '';
      const label = CHARSET_IN_CONTENT.exec(value)?.[1];
      if (label !== undefined && decoderFor(label) !== null) {
        return label;
      }
    }
  }
  return null;
}

/** A meta declaration of UTF-16 means UTF-8 (the page could not have been read otherwise). */
function fromMeta(label: string | null): Decoder | null {
  const decoder = decoderFor(label);
  if (decoder === null) {
    return null;
  }
  if (decoder.encoding === 'utf-16le' || decoder.encoding === 'utf-16be') {
    return new TextDecoder('utf-8');
  }
  if (decoder.encoding === 'x-user-defined') {
    return new TextDecoder('windows-1252');
  }
  return decoder;
}

/**
 * The encoding an HTML body is read in: a byte order mark, else the Content-Type's charset, else a
 * `<meta>` declaration in the first 1024 bytes, else UTF-8. An unknown label is passed over.
 */
export function htmlEncoding(bytes: Uint8Array, contentType: string | null | undefined): string {
  const decoder =
    bomDecoder(bytes) ??
    decoderFor(headerCharset(contentType)) ??
    fromMeta(metaCharset(bytes)) ??
    new TextDecoder('utf-8');
  return decoder.encoding;
}

/** An HTML body as text, decoded by {@link htmlEncoding}. */
export function decodeHtml(bytes: Uint8Array, contentType: string | null | undefined): string {
  return new TextDecoder(htmlEncoding(bytes, contentType)).decode(bytes);
}

/** A plain-text body as text: a byte order mark, else the Content-Type's charset, else UTF-8. */
export function decodeText(bytes: Uint8Array, contentType: string | null | undefined): string {
  const decoder =
    bomDecoder(bytes) ?? decoderFor(headerCharset(contentType)) ?? new TextDecoder('utf-8');
  return decoder.decode(bytes);
}
