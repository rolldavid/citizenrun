// Loaded only through import('../data/qr-matrix'), so the encoder stays out of every route's first load (D-164).
import { encodeQr } from '@citizenrun/shared/qr';

/** The QR matrix of a value; throws RangeError when the value does not fit. */
export function matrixFor(value: string): boolean[][] {
  return encodeQr(value);
}
