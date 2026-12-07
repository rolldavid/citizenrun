import { describe, expect, it } from 'vitest';
import { decodeHtml, decodeText, headerCharset, htmlEncoding, metaCharset } from './text-decode.ts';
import { extractHtmlText } from './text-html.ts';

/** Bytes of an ASCII string with single-byte characters spliced in where `\xNN` escapes stand. */
function latin(text: string): Uint8Array {
  return Uint8Array.from(text, (char) => char.charCodeAt(0));
}

// The shape of a Word-filtered administrative code page: the encoding is declared only in an
// unquoted http-equiv meta, and the space after a region's colon is a single 0xA0 byte.
const CODE_PAGE = latin(
  '<html>\r\n<head>\r\n<meta http-equiv=Content-Type content="text/html; charset=windows-1252">\r\n' +
    '<title> </title></head>\r\n<body lang=EN-US><div class=WordSection1>\r\n' +
    '<p class=MsoNormal>Region 31:\xa0Kane County</p>\r\n' +
    '<p class=MsoNormal>\x93Regional superintendent\x94 means the chief officer.</p>\r\n' +
    '</div></body></html>',
);

describe('htmlEncoding', () => {
  it('reads the charset of the Content-Type first', () => {
    const bytes = latin('<meta charset="utf-8"><p>x</p>');
    expect(htmlEncoding(bytes, 'text/html; charset=ISO-8859-1')).toBe('windows-1252');
    expect(htmlEncoding(bytes, 'text/html;charset="windows-1252"')).toBe('windows-1252');
  });

  it('falls back to a meta charset, then to an http-equiv Content-Type meta', () => {
    expect(htmlEncoding(latin('<head><meta charset="iso-8859-1"></head>'), 'text/html')).toBe(
      'windows-1252',
    );
    expect(htmlEncoding(latin("<meta charset='latin1'/>"), null)).toBe('windows-1252');
    expect(htmlEncoding(CODE_PAGE, 'text/html')).toBe('windows-1252');
    expect(
      htmlEncoding(
        latin('<META HTTP-EQUIV="Content-Type" CONTENT="text/html;charset=ISO-8859-2">'),
        null,
      ),
    ).toBe('iso-8859-2');
  });

  it('falls back to UTF-8 with no declaration, an unknown label or a commented-out meta', () => {
    expect(htmlEncoding(latin('<p>plain</p>'), 'text/html')).toBe('utf-8');
    expect(htmlEncoding(latin('<meta charset="no-such-encoding">'), 'text/html')).toBe('utf-8');
    expect(htmlEncoding(latin('<!-- <meta charset="windows-1252"> --><p>x</p>'), null)).toBe(
      'utf-8',
    );
  });

  it('passes over an unknown header label to the meta', () => {
    expect(htmlEncoding(CODE_PAGE, 'text/html; charset=no-such-encoding')).toBe('windows-1252');
  });

  it('ignores a meta past the first 1024 bytes', () => {
    const late = latin(`<head>${' '.repeat(1100)}<meta charset="windows-1252"></head>`);
    expect(htmlEncoding(late, null)).toBe('utf-8');
  });

  it('reads a meta that declares UTF-16 as UTF-8', () => {
    expect(htmlEncoding(latin('<meta charset="utf-16">'), null)).toBe('utf-8');
  });

  it('lets a byte order mark outrank every declaration', () => {
    const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...latin('<p>x</p>')]);
    expect(htmlEncoding(bom, 'text/html; charset=windows-1252')).toBe('utf-8');
  });

  it('does not take a charset from a meta that is not a Content-Type declaration', () => {
    const page = latin('<meta name="description" content="Pages in charset=windows-1252">');
    expect(htmlEncoding(page, null)).toBe('utf-8');
  });
});

describe('decodeHtml', () => {
  it('decodes 0xA0 in a windows-1252 page as a no-break space, not U+FFFD', () => {
    const html = decodeHtml(CODE_PAGE, 'text/html');
    expect(html).not.toContain('�');
    expect(html).toContain('Region 31: Kane County');
    expect(html).toContain('“Regional superintendent”');
  });

  it('gives extracted text in which the region line reads with a plain space', () => {
    const text = extractHtmlText(decodeHtml(CODE_PAGE, 'text/html'));
    expect(text.split('\n')).toContain('Region 31: Kane County');
    expect(text).toContain('“Regional superintendent” means the chief officer.');
  });

  it('decodes the same bytes by the header charset when the page declares none', () => {
    const bare = latin('<p>Region 31:\xa0Kane County</p>');
    expect(extractHtmlText(decodeHtml(bare, 'text/html; charset=iso-8859-1'))).toBe(
      'Region 31: Kane County',
    );
    expect(decodeHtml(bare, 'text/html')).toContain('�');
  });

  it('still reads a UTF-8 page as UTF-8', () => {
    const utf8 = new TextEncoder().encode('<meta charset="utf-8"><p>Región 31 Kane</p>');
    expect(decodeHtml(utf8, null)).toContain('Región 31 Kane');
  });
});

describe('decodeText', () => {
  it('uses the Content-Type charset and otherwise UTF-8', () => {
    expect(decodeText(latin('a\xa0b'), 'text/plain; charset=windows-1252')).toBe('a b');
    expect(decodeText(new TextEncoder().encode('a b'), 'text/plain')).toBe('a b');
  });
});

describe('headerCharset and metaCharset', () => {
  it('read the declared labels', () => {
    expect(headerCharset('text/html; charset=windows-1252')).toBe('windows-1252');
    expect(headerCharset('text/html')).toBeNull();
    expect(headerCharset(null)).toBeNull();
    expect(metaCharset(CODE_PAGE)).toBe('windows-1252');
    expect(metaCharset(latin('<p>none</p>'))).toBeNull();
  });
});
