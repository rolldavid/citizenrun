// DOCX text extraction for template grounding: reads `word/document.xml` from a `.docx`
// ZIP archive using yauzl and joins paragraph text runs with basic XML entity decoding.
import yauzl from 'yauzl';

const MAX_DOCUMENT_XML_BYTES = 20_000_000;

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/gu, '&')
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>')
    .replace(/&quot;/gu, '"')
    .replace(/&apos;/gu, "'")
    .replace(/&#x([0-9a-fA-F]+);/gu, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/gu, (_, dec: string) => String.fromCodePoint(Number(dec)));
}

/** Extracts plain paragraph text from OOXML `word/document.xml` content. */
export function extractDocxXmlText(xml: string): string {
  const paragraphs: string[] = [];
  const paragraphRe = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/gu;
  for (const match of xml.matchAll(paragraphRe)) {
    const body = match[1] ?? '';
    const runs: string[] = [];
    const tokenRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:br\b[^>]*\/>/gu;
    for (const token of body.matchAll(tokenRe)) {
      if (token[1] !== undefined) {
        runs.push(decodeXmlEntities(token[1]));
      } else if (token[0].startsWith('<w:tab')) {
        runs.push('\t');
      } else {
        runs.push('\n');
      }
    }
    const line = runs
      .join('')
      .replace(/[ \t]+/gu, ' ')
      .trim();
    if (line !== '') {
      paragraphs.push(line);
    }
  }
  return paragraphs.join('\n');
}

export class DocxUnreadable extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DocxUnreadable';
  }
}

/**
 * Unzips `word/document.xml` from a `.docx` buffer and returns its plain text, or throws
 * `DocxUnreadable` when the archive is invalid or contains no `word/document.xml`.
 */
export async function extractDocxText(bytes: Uint8Array): Promise<string> {
  const xmlBytes = await new Promise<Buffer>((resolve, reject) => {
    yauzl.fromBuffer(Buffer.from(bytes), { lazyEntries: true }, (openErr, zip) => {
      if (openErr) {
        reject(new DocxUnreadable(`invalid docx zip: ${openErr.message}`));
        return;
      }
      let settled = false;
      const fail = (err: Error): void => {
        if (settled) return;
        settled = true;
        try {
          zip.close();
        } catch {
          // Ignore close error on already-closed handle.
        }
        reject(err);
      };
      const done = (buf: Buffer): void => {
        if (settled) return;
        settled = true;
        try {
          zip.close();
        } catch {
          // Ignore close error on already-closed handle.
        }
        resolve(buf);
      };
      zip.on('error', (err: Error) => {
        fail(new DocxUnreadable(`docx zip error: ${err.message}`));
      });
      zip.on('entry', (entry: yauzl.Entry) => {
        if (entry.fileName !== 'word/document.xml') {
          zip.readEntry();
          return;
        }
        if (entry.uncompressedSize > MAX_DOCUMENT_XML_BYTES) {
          fail(new DocxUnreadable('word/document.xml exceeds size limit'));
          return;
        }
        zip.openReadStream(entry, (streamErr, stream) => {
          if (streamErr) {
            fail(new DocxUnreadable(`docx entry read failed: ${streamErr.message}`));
            return;
          }
          const chunks: Buffer[] = [];
          let total = 0;
          stream.on('data', (chunk: Buffer | Uint8Array) => {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            total += buf.byteLength;
            if (total > MAX_DOCUMENT_XML_BYTES) {
              stream.destroy();
              fail(new DocxUnreadable('word/document.xml exceeds size limit'));
              return;
            }
            chunks.push(buf);
          });
          stream.on('error', (err: Error) => {
            fail(new DocxUnreadable(`docx stream error: ${err.message}`));
          });
          stream.on('end', () => {
            done(Buffer.concat(chunks));
          });
        });
      });
      zip.on('end', () => {
        fail(new DocxUnreadable('word/document.xml not found in docx archive'));
      });
      zip.readEntry();
    });
  });
  return extractDocxXmlText(xmlBytes.toString('utf8')).normalize('NFC');
}
