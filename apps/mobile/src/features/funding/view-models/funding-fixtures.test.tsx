import { createI18n } from '@citizenrun/shared';
import { parseMoneyRowKey } from '@citizenrun/shared/funding';
import { renderLine } from '@citizenrun/shared/record';
import type { RenderedLine } from '@citizenrun/shared/record';
import { describe, expect, it, vi } from 'vitest';

import * as committeeFixtures from './committee.fixtures';
import * as fundingSectionFixtures from './funding-section.fixtures';
import * as personFundingFixtures from './person-funding.fixtures';

// The record feature's index, which this reads through, also exports its screens.
// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`, which loads the phone's
// React Native; the module build is the one that runs on the web.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// react-native-svg 15.16.0 does the same; its module build is the one that runs on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module only the app's bundler provides; nothing here
// draws an asset.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));

const { t } = createI18n();

const ALL = [
  ...Object.entries(fundingSectionFixtures),
  ...Object.entries(personFundingFixtures),
  ...Object.entries(committeeFixtures),
];

function isLine(value: unknown): value is RenderedLine {
  return (
    typeof value === 'object' &&
    value !== null &&
    'template' in value &&
    typeof value.template === 'string' &&
    'values' in value &&
    typeof value.values === 'object'
  );
}

/** Every value of a given kind inside a fixture, however deep. */
function collect<T>(value: unknown, keep: (each: unknown) => each is T, into: T[] = []): T[] {
  if (keep(value)) {
    into.push(value);
    return into;
  }
  if (Array.isArray(value)) {
    for (const each of value) collect(each, keep, into);
  } else if (typeof value === 'object' && value !== null) {
    for (const each of Object.values(value)) collect(each, keep, into);
  }
  return into;
}

type Row = { line: RenderedLine; key: string; count: number | null; committee: { name: string } };

function isRow(value: unknown): value is Row {
  return (
    typeof value === 'object' &&
    value !== null &&
    'reportTarget' in value &&
    'committee' in value &&
    'key' in value &&
    'count' in value
  );
}

describe('the funding fixtures', () => {
  it("every line has words in this build, but the newer-line fixture's one line", () => {
    for (const [name, fixture] of ALL) {
      const missing = collect(fixture, isLine).filter((each) => renderLine(each, t) === null);
      expect(
        missing.map((each) => each.template),
        name,
      ).toEqual(name === 'fundingNewerLines' ? ['money.not_in_this_build'] : []);
    }
  });

  it('name no individual and rest on no group under five', () => {
    for (const [name, fixture] of ALL) {
      for (const row of collect(fixture, isRow)) {
        expect(row.committee.name, name).toMatch(/Fixture/u);
        if (row.count !== null) expect(row.count, name).toBeGreaterThanOrEqual(5);
        const template = row.line.template;
        if (template === 'money.bundled_people' || template === 'money.bundled_people_small') {
          expect(name).toBe('fundingBundled');
          expect(row.key).toBe(`fixture:2026:C00000009:${template.slice('money.'.length)}`);
          expect(parseMoneyRowKey(row.key)).toBeNull();
        } else {
          expect(parseMoneyRowKey(row.key), name).not.toBeNull();
        }
      }
      for (const each of collect(fixture, isLine)) {
        const { count } = each.values;
        if (typeof count === 'number') expect(count, name).toBeGreaterThanOrEqual(5);
      }
    }
  });

  it('every ready share menu is closed', () => {
    for (const [name, fixture] of ALL) {
      const menus = collect(
        fixture,
        (each): each is { open: boolean; items: unknown[] } =>
          typeof each === 'object' && each !== null && 'open' in each && 'items' in each,
      );
      expect(
        menus.every((menu) => !menu.open),
        name,
      ).toBe(true);
    }
  });

  it('no row key repeats inside one fixture', () => {
    for (const [name, fixture] of Object.entries(fundingSectionFixtures)) {
      if (fixture === null || fixture.status !== 'ready') continue;
      for (const period of fixture.data.money.periods) {
        const keys = period.groups.flatMap((group) => group.rows.map((row) => row.key));
        expect(new Set(keys).size, name).toBe(keys.length);
      }
    }
  });
});
