import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { DocxUnreadable, extractDocxText, extractDocxXmlText } from './text-docx.ts';

/** Builds a minimal single-entry uncompressed ZIP archive in memory (fixture helper). */
function buildZip(
  entries: readonly { readonly name: string; readonly data: Uint8Array }[],
): Uint8Array {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const raw = Buffer.from(entry.data);
    const compressed = deflateRawSync(raw);
    const crc = crc32(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuf, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);

    offset += local.length + nameBuf.length + compressed.length;
  }

  const centralSize = centralParts.reduce((sum, b) => sum + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return new Uint8Array(Buffer.concat([...localParts, ...centralParts, eocd]));
}

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buf) {
    crc ^= byte;
    for (let i = 0; i < 8; i += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

describe('extractDocxText', () => {
  it('extracts and decodes paragraphs from word/document.xml inside a docx archive', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p><w:r><w:t>The annual salary shall be $140,000 &amp; benefits.</w:t></w:r></w:p>
          <w:p><w:r><w:t>Term is four years.</w:t></w:r></w:p>
        </w:body>
      </w:document>`;
    const docx = buildZip([{ name: 'word/document.xml', data: Buffer.from(xml, 'utf8') }]);
    expect(await extractDocxText(docx)).toBe(
      'The annual salary shall be $140,000 & benefits.\nTerm is four years.',
    );
  });

  it('throws DocxUnreadable when word/document.xml is missing or the buffer is not a zip', async () => {
    const zipWithoutDoc = buildZip([{ name: 'other.txt', data: Buffer.from('hello', 'utf8') }]);
    await expect(extractDocxText(zipWithoutDoc)).rejects.toBeInstanceOf(DocxUnreadable);
    await expect(extractDocxText(new TextEncoder().encode('not a zip'))).rejects.toBeInstanceOf(
      DocxUnreadable,
    );
  });

  it('handles inline tabs and line breaks inside paragraphs', () => {
    const xml =
      '<w:p><w:r><w:t>County</w:t><w:tab/><w:t>Sheriff</w:t><w:br/><w:t>4 years</w:t></w:r></w:p>';
    expect(extractDocxXmlText(xml)).toBe('County Sheriff\n4 years');
  });
});
