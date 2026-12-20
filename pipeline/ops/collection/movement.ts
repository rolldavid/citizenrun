// Persist field presence in sorted inventory order. The caller must match the full
// population digest before comparing positions, including seats and district.
import { z } from 'zod';

const packed = z.string().regex(/^[A-Za-z0-9+/]*={0,2}$/u);
export const movementSchema = z.strictObject({
  present: packed,
  lost: packed.nullable(),
  losses: z.int().nonnegative(),
  gains: z.int().nonnegative(),
});
type Movement = z.infer<typeof movementSchema>;

function unpack(encoded: string, n: number) {
  const bytes = Buffer.from(encoded, 'base64');
  if (
    bytes.length !== Math.ceil(n / 8) ||
    bytes.toString('base64') !== encoded ||
    (n % 8 && (bytes[bytes.length - 1] ?? 0) >> (n % 8))
  )
    throw Error('Invalid coverage mask');
  return bytes;
}
function has(bytes: Buffer, index: number) {
  return Boolean((bytes[index >> 3] ?? 0) & (1 << (index % 8)));
}
export function movement(
  n: number,
  indices: readonly number[],
  previous: Movement | undefined,
  replay: boolean,
) {
  const bitmap = Buffer.alloc(Math.ceil(n / 8));
  for (const i of indices) bitmap[i >> 3] = (bitmap[i >> 3] ?? 0) | (1 << (i % 8));
  const present = bitmap.toString('base64');
  const empty = { present, lost: null, losses: 0, gains: 0 };
  if (!previous || (replay && previous.present !== present)) return { change: empty, removed: [] };
  if (replay && previous.lost === null) return { change: empty, removed: [] };
  const before = unpack(previous.present, n);
  const removed: number[] = [];
  const loss = Buffer.alloc(before.length);
  const priorLoss = replay && previous.lost !== null ? unpack(previous.lost, n) : null;
  let gains = 0;
  for (let i = 0; i < n; i++) {
    if (has(priorLoss ?? before, i) && !has(bitmap, i)) {
      removed.push(i);
      loss[i >> 3] = (loss[i >> 3] ?? 0) | (1 << (i % 8));
    }
    if (has(bitmap, i) && !has(before, i)) gains++;
  }
  const change = {
    present,
    lost: loss.toString('base64'),
    losses: removed.length,
    gains: replay ? previous.gains : gains,
  };
  if (replay && (change.losses !== previous.losses || change.lost !== previous.lost))
    throw Error('Conflicting loss count');
  return { change, removed };
}
