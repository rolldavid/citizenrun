// Every state and the District of Columbia has a registered rules module whose fixtures carry the
// published 2024 and 2026 calendars. The per-state test files run the full suite on each;
// this file guards that all 51 exist, are registered and carry both cycles. Fixtures are found
// through Vite's glob import, which Vitest transforms at load time, so the pattern stays a literal.
import { STATE_CODES, TERRITORY_BOUNDS } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { rulesFor } from '../index.ts';
import { checkCyclesPresent } from '../testing/check-fixtures.ts';
import type { RulesFixture } from '../types.ts';

declare global {
  interface ImportMeta {
    glob<T = unknown>(pattern: string, options: { eager: true }): Record<string, T>;
  }
}

const JURISDICTIONS_51 = [
  'AK',
  'AL',
  'AR',
  'AZ',
  'CA',
  'CO',
  'CT',
  'DC',
  'DE',
  'FL',
  'GA',
  'HI',
  'IA',
  'ID',
  'IL',
  'IN',
  'KS',
  'KY',
  'LA',
  'MA',
  'MD',
  'ME',
  'MI',
  'MN',
  'MO',
  'MS',
  'MT',
  'NC',
  'ND',
  'NE',
  'NH',
  'NJ',
  'NM',
  'NV',
  'NY',
  'OH',
  'OK',
  'OR',
  'PA',
  'RI',
  'SC',
  'SD',
  'TN',
  'TX',
  'UT',
  'VA',
  'VT',
  'WA',
  'WI',
  'WV',
  'WY',
] as const;

const TERRITORIES = ['PR', 'GU', 'VI', 'AS', 'MP'] as const;

// A state's fixtures sit in its folder, directly or in a family folder below it.
const modules = import.meta.glob<Record<string, unknown>>('../__fixtures__/**/*.fixtures.ts', {
  eager: true,
});

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isRulesFixture(v: unknown): v is RulesFixture {
  return (
    isRecord(v) &&
    typeof v.state === 'string' &&
    isRecord(v.source) &&
    Array.isArray(v.contests) &&
    Array.isArray(v.cases)
  );
}

/** The folder of a fixture path: the segment after `__fixtures__/`. */
function folderOf(path: string): string {
  const after = path.split('__fixtures__/')[1] ?? '';
  return after.split('/')[0] ?? '';
}

function fixturesByFolder(): Map<string, { path: string; fixture: RulesFixture }[]> {
  const out = new Map<string, { path: string; fixture: RulesFixture }[]>();
  for (const [path, mod] of Object.entries(modules)) {
    const folder = folderOf(path);
    const list = out.get(folder) ?? [];
    for (const fixture of Object.values(mod).filter(isRulesFixture)) {
      list.push({ path, fixture });
    }
    out.set(folder, list);
  }
  return out;
}

const BY_FOLDER = fixturesByFolder();

function allFixtures(): { folder: string; path: string; fixture: RulesFixture }[] {
  return [...BY_FOLDER].flatMap(([folder, list]) => list.map((item) => ({ folder, ...item })));
}

describe('the rules of every state and the District of Columbia', () => {
  it('the jurisdictions are the 50 states and the District of Columbia', () => {
    const jurisdictions = [...STATE_CODES].filter((c) => !(c in TERRITORY_BOUNDS)).sort();
    expect(jurisdictions).toEqual([...JURISDICTIONS_51]);
    expect(jurisdictions).toHaveLength(51);
  });

  it.each(JURISDICTIONS_51)('%s has a rules module', (code) => {
    const rules = rulesFor(code);
    expect(rules).not.toBeNull();
    if (rules === null) {
      return;
    }
    expect(rules.state).toBe(code);
    expect(rules.schedules.length).toBeGreaterThan(0);
    expect(rules.trackSets.length).toBeGreaterThan(0);
    expect(typeof rules.filingTracks).toBe('function');
    expect(typeof rules.contests).toBe('function');
    expect(typeof rules.runPlan).toBe('function');
  });

  it('territories without rules modules return null while Puerto Rico resolves its module', () => {
    for (const code of TERRITORIES) {
      if (code === 'PR') {
        expect(rulesFor(code)?.state, code).toBe('PR');
      } else {
        expect(rulesFor(code), code).toBeNull();
      }
    }
  });

  it('every fixture file exports one fixture', () => {
    const paths = Object.keys(modules);
    expect(paths.length).toBeGreaterThan(0);
    const wrong = Object.entries(modules)
      .map(([path, mod]) => ({ path, count: Object.values(mod).filter(isRulesFixture).length }))
      .filter((item) => item.count !== 1)
      .map((item) => `${item.path} exports ${String(item.count)}`);
    expect(wrong).toEqual([]);
  });

  it.each(JURISDICTIONS_51)('%s reproduces the published 2024 and 2026 calendars', (code) => {
    const fixtures = (BY_FOLDER.get(code.toLowerCase()) ?? []).map((item) => item.fixture);
    expect(fixtures.length, `${code} has no fixture`).toBeGreaterThan(0);
    const rules = rulesFor(code);
    expect(rules).not.toBeNull();
    if (rules === null) {
      return;
    }
    expect(
      checkCyclesPresent({
        state: code,
        rules,
        fixtures,
        declaredRules: [],
        officialHosts: [],
        partisanOfficeTypes: [],
        partyPrimaryExempt: false,
      }),
    ).toEqual([]);
  });

  it('every fixture names the state of its folder', () => {
    const wrong = allFixtures()
      .filter(({ folder, fixture }) => fixture.state !== folder.toUpperCase())
      .map(({ path, fixture }) => `${path} names ${fixture.state}`);
    expect(wrong).toEqual([]);
  });

  it('every fixture folder is one of the 51', () => {
    const known = new Set<string>(JURISDICTIONS_51);
    const wrong = [...BY_FOLDER.keys()].filter((folder) => !known.has(folder.toUpperCase()));
    expect(wrong).toEqual([]);
  });

  it('every fixture keeps its official source', () => {
    const problems: string[] = [];
    for (const { path, fixture } of allFixtures()) {
      const { url, sha256, title } = fixture.source;
      let protocol: string | null = null;
      try {
        protocol = new URL(url).protocol;
      } catch {
        problems.push(`${path}: the source link does not parse`);
      }
      if (protocol !== null && protocol !== 'https:') {
        problems.push(`${path}: the source link is not https`);
      }
      if (!/^[0-9a-f]{64}$/.test(sha256)) {
        problems.push(`${path}: the source has no SHA-256`);
      }
      if (title.trim() === '') {
        problems.push(`${path}: the source has no title`);
      }
      for (const contest of fixture.contests) {
        if (contest.quote.trim() === '') {
          problems.push(`${path}: contest ${contest.id} has no quote`);
        }
      }
      for (const fixtureCase of fixture.cases) {
        if (fixtureCase.quote.trim() === '') {
          problems.push(`${path}: case ${fixtureCase.id} has no quote`);
        }
      }
    }
    expect(problems).toEqual([]);
  });
});
