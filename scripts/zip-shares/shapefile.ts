import type { Readable } from 'node:stream';

const FILE_HEADER = 100;
const RECORD_HEADER = 8;
/** Where a polygon record's counts stand: after its type and its box. */
const COUNTS = 36;
const POLYGON = 5;
const LITTLE_ENDIAN = 1;
const WKB_LINE = 2;
const WKB_MULTI_LINE = 5;

/** A `.shp` that is not a file of polygons. */
export class ShapefileError extends Error {
  override readonly name = 'ShapefileError';
}

function wkbHead(type: number, count: number): Buffer {
  const head = Buffer.alloc(9);
  head.writeUInt8(LITTLE_ENDIAN, 0);
  head.writeUInt32LE(type, 1);
  head.writeUInt32LE(count, 5);
  return head;
}

/** The rings of one polygon record as a hex WKB MultiLineString. */
function rings(record: Buffer): string {
  const parts = record.readUInt32LE(COUNTS);
  const points = record.readUInt32LE(COUNTS + 4);
  const at = COUNTS + 8 + 4 * parts;
  const start = (part: number): number =>
    part === parts ? points : record.readUInt32LE(COUNTS + 8 + 4 * part);
  const out: Buffer[] = [wkbHead(WKB_MULTI_LINE, parts)];
  for (let part = 0; part < parts; part += 1) {
    const from = start(part);
    const to = start(part + 1);
    out.push(wkbHead(WKB_LINE, to - from), record.subarray(at + 16 * from, at + 16 * to));
  }
  return Buffer.concat(out).toString('hex');
}

/** The records of a `.shp` of polygons in their order, read as a stream; null for one without a shape. */
export async function* readPolygons(shp: Readable): AsyncIterable<string | null> {
  let rest: Buffer = Buffer.alloc(0);
  let skip = FILE_HEADER;
  const waiting: Buffer[] = [];
  let held = 0;
  let need = FILE_HEADER + RECORD_HEADER;
  for await (const chunk of shp as AsyncIterable<Buffer>) {
    waiting.push(chunk);
    held += chunk.length;
    if (held < need) {
      continue;
    }
    rest = Buffer.concat(waiting);
    let at = skip;
    skip = 0;
    for (;;) {
      if (rest.length - at < RECORD_HEADER) {
        need = RECORD_HEADER;
        break;
      }
      // The length counts words of two bytes.
      const length = rest.readUInt32BE(at + 4) * 2;
      if (rest.length - at < RECORD_HEADER + length) {
        need = RECORD_HEADER + length;
        break;
      }
      const record = rest.subarray(at + RECORD_HEADER, at + RECORD_HEADER + length);
      const type = record.readUInt32LE(0);
      if (type !== 0 && type !== POLYGON) {
        throw new ShapefileError(`a record of the type ${String(type)}, not a polygon`);
      }
      yield type === 0 ? null : rings(record);
      at += RECORD_HEADER + length;
    }
    rest = rest.subarray(at);
    waiting.length = 0;
    waiting.push(rest);
    held = rest.length;
  }
  if (held !== 0 || skip !== 0) {
    throw new ShapefileError('the file ends inside a record');
  }
}
