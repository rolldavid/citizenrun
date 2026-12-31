export type Ring = readonly (readonly [number, number])[];

/** A `.shp` whose records hold these rings; null for a record without a shape. */
export function shapefile(records: readonly (readonly Ring[] | null)[]): Buffer {
  const out: Buffer[] = [Buffer.alloc(100)];
  for (const [index, rings] of records.entries()) {
    const points = (rings ?? []).flat();
    const count = rings?.length ?? 0;
    const body = Buffer.alloc(rings === null ? 4 : 44 + 4 * count + 16 * points.length);
    if (rings !== null) {
      body.writeUInt32LE(5, 0);
      body.writeUInt32LE(count, 36);
      body.writeUInt32LE(points.length, 40);
      let first = 0;
      for (const [part, ring] of rings.entries()) {
        body.writeUInt32LE(first, 44 + 4 * part);
        first += ring.length;
      }
      for (const [point, [x, y]] of points.entries()) {
        body.writeDoubleLE(x, 44 + 4 * count + 16 * point);
        body.writeDoubleLE(y, 52 + 4 * count + 16 * point);
      }
    }
    const head = Buffer.alloc(8);
    head.writeUInt32BE(index + 1, 0);
    head.writeUInt32BE(body.length / 2, 4);
    out.push(head, body);
  }
  return Buffer.concat(out);
}

/** A `.dbf` with one text column. */
export function dbf(column: string, values: readonly string[]): Buffer {
  const width = Math.max(1, ...values.map((value) => value.length));
  const head = Buffer.alloc(65);
  head.writeUInt8(3, 0);
  head.writeUInt32LE(values.length, 4);
  head.writeUInt16LE(65, 8);
  head.writeUInt16LE(1 + width, 10);
  head.write(column, 32, 'latin1');
  head.write('C', 43, 'latin1');
  head.writeUInt8(width, 48);
  head.writeUInt8(0x0d, 64);
  const rows = values.map((value) => ` ${value.padEnd(width)}`).join('');
  return Buffer.concat([head, Buffer.from(rows, 'latin1')]);
}
