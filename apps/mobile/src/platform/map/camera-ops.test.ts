import { REGIONS } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { cameraForBounds, isJump, TILE_SIZE } from './camera-ops';
import type { MapPadding } from './types';

const ZERO: MapPadding = { top: 0, right: 0, bottom: 0, left: 0 };
const DESKTOP = { width: 1440, height: 900 };

describe('isJump', () => {
  it('a duration of 0 or less jumps', () => {
    expect(isJump(0)).toBe(true);
    expect(isJump(-1)).toBe(true);
    expect(isJump(240)).toBe(false);
  });
});

describe('cameraForBounds', () => {
  it('the lower 48 fit a desktop at the zoom worked by hand', () => {
    // Worked from the formula: x = (lng + 180) / 360, y = (1 - ln(tan(pi/4 + lat pi/360)) / pi) / 2.
    // dx = (-66.9 - -124.9) / 360 = 58 / 360; y(49.4) = 0.341722, y(24.4) = 0.430075, dy = 0.088353.
    // log2(1440 / (512 dx)) = 4.1257 and log2(900 / (512 dy)) = 4.3143: the width decides.
    const dx = 58 / 360;
    const dy = 0.430075 - 0.341722;
    const byHand = Math.min(Math.log2(1440 / (512 * dx)), Math.log2(900 / (512 * dy)));
    expect(byHand).toBeCloseTo(4.1257, 3);

    const fit = cameraForBounds(REGIONS.lower48.fit, DESKTOP, ZERO, 16);
    expect(fit).not.toBeNull();
    expect(Math.abs((fit?.zoom ?? 0) - byHand)).toBeLessThan(0.01);
    const [lng, lat] = fit?.center ?? [0, 0];
    const [west, south, east, north] = REGIONS.lower48.fit;
    expect(lng).toBeGreaterThan(west);
    expect(lng).toBeLessThan(east);
    expect(lat).toBeGreaterThan(south);
    expect(lat).toBeLessThan(north);
    expect(lng).toBeCloseTo(-95.9, 6);
  });

  it('the zoom is at most maxZoom', () => {
    expect(cameraForBounds(REGIONS.lower48.fit, DESKTOP, ZERO, 3)?.zoom).toBe(3);
  });

  it('a padding on the left moves the centre west', () => {
    const plain = cameraForBounds(REGIONS.lower48.fit, DESKTOP, ZERO, 16);
    const padded = cameraForBounds(REGIONS.lower48.fit, DESKTOP, { ...ZERO, left: 100 }, 16);
    expect(padded).not.toBeNull();
    expect(padded?.center[0] ?? 0).toBeLessThan(plain?.center[0] ?? 0);
    // Less width is free, so the fit is wider.
    expect(padded?.zoom ?? 0).toBeLessThan(plain?.zoom ?? 0);
    // Half the padding, in world units at the new zoom, in degrees.
    const shift = (50 / (TILE_SIZE * 2 ** (padded?.zoom ?? 0))) * 360;
    expect((plain?.center[0] ?? 0) - (padded?.center[0] ?? 0)).toBeCloseTo(shift, 6);
  });

  it('a padding at the bottom moves the centre south', () => {
    const plain = cameraForBounds(REGIONS.lower48.fit, DESKTOP, ZERO, 16);
    const padded = cameraForBounds(REGIONS.lower48.fit, DESKTOP, { ...ZERO, bottom: 300 }, 16);
    expect(padded?.center[1] ?? 0).toBeLessThan(plain?.center[1] ?? 0);
  });

  it('no free width or height gives null', () => {
    expect(cameraForBounds(REGIONS.lower48.fit, { width: 0, height: 900 }, ZERO, 16)).toBeNull();
    expect(
      cameraForBounds(REGIONS.lower48.fit, DESKTOP, { ...ZERO, top: 450, bottom: 450 }, 16),
    ).toBeNull();
  });

  it('bounds with neither width nor height give null', () => {
    expect(cameraForBounds([-78.6, 35.7, -78.6, 35.7], DESKTOP, ZERO, 16)).toBeNull();
  });

  it('bounds with width only fit by their width', () => {
    const fit = cameraForBounds([-80, 35, -78, 35], DESKTOP, ZERO, 16);
    expect(fit?.zoom).toBeCloseTo(Math.log2(1440 / (512 * (2 / 360))), 6);
  });

  it("Alaska's max box, written to -188, is centred west of -128", () => {
    const fit = cameraForBounds(REGIONS.alaska.max, { width: 430, height: 932 }, ZERO, 16);
    expect(fit).not.toBeNull();
    // The midpoint of -188 and -128 is -158.
    expect(fit?.center[0] ?? 0).toBeLessThan(-128);
    expect(fit?.center[0] ?? 0).toBeCloseTo(-158, 6);
  });

  it('a box whose west edge is east of its east edge crosses the antimeridian', () => {
    // 172 east to 128 west: the same box as Alaska's max box written with a west edge of -188.
    const crossing = cameraForBounds([172, 50.5, -128, 72.5], DESKTOP, ZERO, 16);
    const written = cameraForBounds([-188, 50.5, -128, 72.5], DESKTOP, ZERO, 16);
    expect(crossing?.zoom).toBeCloseTo(written?.zoom ?? 0, 6);
    expect((crossing?.center[0] ?? 0) - 360).toBeCloseTo(written?.center[0] ?? 0, 6);
  });
});
