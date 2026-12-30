import { locatePlace } from '@citizenrun/cards';
import { parseOutline } from '@citizenrun/shared';
import type { OfficeSummary } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { officeDetailFixture } from './__fixtures__/details.ts';
import type { ExploreFirstPage } from './explore-first.ts';
import { withLightOutline, withLightOutlines } from './explore-outlines.ts';

/** A round district with a coast of small bends. */
const COAST = `M${Array.from({ length: 360 }, (_, degree) => {
  const angle = (degree * Math.PI) / 180;
  const radius = 489 + (degree % 2);
  return `${String(Math.round(500 + radius * Math.cos(angle)))} ${String(Math.round(500 + radius * Math.sin(angle)))}`;
}).join('L')}Z`;

/** An office of Texas whose district is this many metres wide, in the middle of the state. */
function officeOf(
  metres: number,
  district: Partial<OfficeSummary['district']> = {},
  svg = COAST,
): OfficeSummary {
  const [x, y] = [-11_000_000, 3_700_000];
  return {
    ...officeDetailFixture,
    state: 'TX',
    district: {
      ...officeDetailFixture.district,
      name: 'Fixture County',
      level: 'county',
      geometryQuality: 'exact',
      ...district,
    },
    outline: { svg, bbox: [x, y, x + metres, y + metres] },
  };
}

const lengthOf = (office: OfficeSummary): number => office.outline?.svg.length ?? 0;

describe('withLightOutline', () => {
  it('marks a small district at the same point with a tenth of the outline', () => {
    const office = officeOf(60_000);
    const less = withLightOutline(office);
    const [before, after] = [locatePlace(office), locatePlace(less)];
    if (before?.kind !== 'point' || after?.kind !== 'point') throw new Error('not a point');
    expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(0.5);
    expect(lengthOf(less)).toBeLessThan(lengthOf(office) / 10);
    expect(less.outline?.bbox).toEqual(office.outline?.bbox);
    expect({ ...less, outline: null }).toEqual({ ...office, outline: null });
  });

  it('moves no corner of a drawn district by more than half a unit of the state', () => {
    const office = officeOf(300_000);
    const less = withLightOutline(office);
    const [before, after] = [locatePlace(office), locatePlace(less)];
    if (before?.kind !== 'area' || after?.kind !== 'area') throw new Error('not an area');
    expect([after.x, after.y, after.scale]).toEqual([before.x, before.y, before.scale]);
    expect(lengthOf(less)).toBeLessThan(lengthOf(office));
    const corners = parseOutline(less.outline?.svg ?? '')?.[0] ?? [];
    for (const [x, y] of parseOutline(COAST)?.[0] ?? []) {
      const away = corners.map(([ax, ay], index) => {
        const [bx, by] = corners[(index + 1) % corners.length] ?? [ax, ay];
        const [dx, dy] = [bx - ax, by - ay];
        const along = ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1);
        const on = Math.min(1, Math.max(0, along));
        return Math.hypot(x - ax - on * dx, y - ay - on * dy);
      });
      expect(Math.min(...away) * before.scale).toBeLessThanOrEqual(0.5);
    }
  });

  it('keeps the outline the map draws itself, one that cannot be read, and none', () => {
    const kept = [
      officeOf(60_000, { level: 'special' }),
      officeOf(60_000, { geometryQuality: 'county_approx' }),
      officeOf(60_000, {}, 'M0 0C1 1 2 2 3 3Z'),
      { ...officeOf(60_000), outline: null },
    ];
    for (const office of kept) expect(withLightOutline(office)).toBe(office);
  });
});

it('makes the light copy of a list once, and leaves the list as it is', () => {
  const office = officeOf(60_000);
  const page: ExploreFirstPage = {
    items: [{ kind: 'office', office }],
    nextCursor: null,
    state: null,
  };
  const light = withLightOutlines(page);
  expect(light.items[0]?.office).toEqual(withLightOutline(office));
  expect(page.items[0]?.office).toBe(office);
  expect(withLightOutlines(page)).toBe(light);
});
