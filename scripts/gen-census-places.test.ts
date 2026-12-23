import { describe, expect, it } from 'vitest';
import { placeLine, readDbf } from './gen-census-places.ts';

function dbf(fields: readonly [string, number][], rows: readonly (readonly string[])[]): Buffer {
  const header = Buffer.alloc(32 + fields.length * 32 + 1);
  header.writeUInt32LE(rows.length, 4);
  header.writeUInt16LE(header.length, 8);
  header.writeUInt16LE(1 + fields.reduce((sum, [, width]) => sum + width, 0), 10);
  fields.forEach(([name, width], index) => {
    header.write(name, 32 + index * 32, 'latin1');
    header.writeUInt8(width, 32 + index * 32 + 16);
  });
  header.writeUInt8(0x0d, header.length - 1);
  const body = rows.map((row) => {
    const cells = row.map((value, index) => {
      const cell = Buffer.alloc(fields[index]?.[1] ?? 0, ' ');
      cell.write(value, 'utf8');
      return cell;
    });
    return Buffer.concat([Buffer.from(' '), ...cells]);
  });
  return Buffer.concat([header, ...body]);
}

const FIELDS: readonly [string, number][] = [
  ['GEOID', 7],
  ['NAME', 20],
  ['LSAD', 2],
  ['INTPTLAT', 11],
  ['INTPTLON', 12],
];
const KAILUA = ['1523150', 'Kailua', '57', '+21.3967830', '-157.7357987'];

describe('gen-census-places', () => {
  it('reads names with their accents and keeps the designated places alone', () => {
    const rows = readDbf(
      dbf(FIELDS, [
        KAILUA,
        ['3500001', 'Cañon', '57', '+35.0000000', '-106.0000000'],
        ['0600001', 'Fixture', '25', '+35.0000000', '-120.0000000'],
      ]),
    );
    const populations = new Map([['1523150', 39_640]]);
    expect(rows.map((row) => placeLine(row, populations))).toEqual([
      '1523150|HI|Kailua|-157.7358|21.3968|39640',
      '3500001|NM|Cañon|-106.0000|35.0000|',
      null,
    ]);
  });

  it('refuses a row without a point, a name or a state', () => {
    const [row = {}] = readDbf(dbf(FIELDS, [KAILUA]));
    for (const broken of [{ INTPTLON: '' }, { NAME: '' }, { GEOID: '9923150' }]) {
      expect(() => placeLine({ ...row, ...broken }, new Map())).toThrow('missing or malformed');
    }
  });
});
