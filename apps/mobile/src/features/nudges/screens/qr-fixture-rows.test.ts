import { encodeQr } from '@citizenrun/shared/qr';
import { describe, expect, it } from 'vitest';

import { getAppBarQrOpen, nudgeQrOpen } from './__fixtures__/nudges.fixtures';
import { QR_FIXTURE_ROWS, QR_FIXTURE_TEXT } from './__fixtures__/qr-fixture-rows';

describe('the QR fixture rows', () => {
  it('the fixture rows equal the encoder', () => {
    expect(QR_FIXTURE_ROWS).toHaveLength(33);
    for (const row of QR_FIXTURE_ROWS) {
      expect(row).toMatch(/^[01]{33}$/);
    }
    const encoded = encodeQr(QR_FIXTURE_TEXT).map((row) =>
      row.map((cell) => (cell ? '1' : '0')).join(''),
    );
    expect(QR_FIXTURE_ROWS).toEqual(encoded);
  });

  it('the open fixture uses the rows', () => {
    const matrix = encodeQr(QR_FIXTURE_TEXT);
    expect(nudgeQrOpen.nudge?.qr.open).toBe(true);
    expect(nudgeQrOpen.nudge?.qr.matrix).toEqual(matrix);
    expect(getAppBarQrOpen.bar?.qr.open).toBe(true);
    expect(getAppBarQrOpen.bar?.qr.matrix).toEqual(matrix);
  });
});
