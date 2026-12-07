import { crc32, deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { storedZip } from '../../../lib/zip.fixtures.ts';
import { FilingFormatError } from '../../types.ts';
import { bulkLines, bulkText, isZip } from './bulk-zip.ts';

/** A one-entry zip whose entry is deflated, as the FEC's bulk zips are. */
function deflatedZip(name: string, data: Buffer): Buffer {
  const nameBytes = Buffer.from(name, 'utf8');
  const packed = deflateRawSync(data);
  const crc = crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(packed.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(nameBytes.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(packed.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(nameBytes.length, 28);
  central.writeUInt32LE(0, 42);
  const directoryOffset = local.length + nameBytes.length + packed.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + nameBytes.length, 12);
  end.writeUInt32LE(directoryOffset, 16);
  return Buffer.concat([local, nameBytes, packed, central, nameBytes, end]);
}

const TEXT = Buffer.from('A|B|C\r\nD|E|F\n\n');

describe('the bulk zip reader', () => {
  it('a body that is not a zip is read as text', () => {
    expect(isZip(TEXT)).toBe(false);
    expect(bulkLines(TEXT)).toEqual(['A|B|C', 'D|E|F']);
  });

  it('reads the one text member of a stored zip', () => {
    const zip = storedZip([{ name: 'cn.txt', data: TEXT }]);
    expect(isZip(zip)).toBe(true);
    expect(Buffer.from(bulkText(zip))).toEqual(TEXT);
  });

  it('inflates a deflated member', () => {
    const zip = deflatedZip('cn.txt', TEXT);
    expect(bulkLines(zip)).toEqual(['A|B|C', 'D|E|F']);
  });

  it('a zip without exactly one text member fails the file', () => {
    expect(() =>
      bulkText(
        storedZip([
          { name: 'a.txt', data: Buffer.from('x') },
          { name: 'b.txt', data: Buffer.from('y') },
        ]),
      ),
    ).toThrow(FilingFormatError);
    expect(() => bulkText(storedZip([{ name: 'a.csv', data: Buffer.from('x') }]))).toThrow(
      FilingFormatError,
    );
  });

  it('a truncated zip fails the file', () => {
    const zip = storedZip([{ name: 'cn.txt', data: TEXT }]);
    expect(() => bulkText(zip.subarray(0, zip.length - 30))).toThrow(FilingFormatError);
  });

  it('an HTML page fails the file', () => {
    expect(() => bulkLines(Buffer.from('<html><body>Service Unavailable</body></html>'))).toThrow(
      FilingFormatError,
    );
  });
});
