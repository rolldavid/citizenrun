import { EMAIL, STREET_ADDRESS } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { loadFundingFiles, loadRecordsFiles } from '../lib/data-files.ts';
import type { RecordsBodyEntry } from '../lib/data-files.ts';
import { repoRoot } from '../lib/paths.ts';

const records = loadRecordsFiles(repoRoot());

function bodies(): readonly RecordsBodyEntry[] {
  if (records.bodies === null) throw new Error('data/records/bodies.yaml is missing');
  return records.bodies;
}

/** Every string value at any depth. */
function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value !== null && typeof value === 'object') return Object.values(value).flatMap(strings);
  return [];
}

describe('data/records/bodies.yaml', () => {
  it("pilot bodies lead in O-48's order, followed by every remaining template state", () => {
    const entries = bodies();
    expect(entries.slice(0, 12).map((entry) => [entry.key, entry.sort])).toEqual([
      ['us-house', 10],
      ['us-senate', 20],
      ['nc-house', 110],
      ['nc-senate', 120],
      ['wa-house', 210],
      ['wa-senate', 220],
      ['tx-house', 310],
      ['tx-senate', 320],
      ['la-house', 410],
      ['la-senate', 420],
      ['va-house', 510],
      ['va-senate', 520],
    ]);
    // 2 Congress chambers + 49 bicameral states (98) + 2 unicameral (DC, NE) + 10 direct local councils = 112 bodies.
    expect(entries).toHaveLength(112);
    expect(entries.map((entry) => entry.key)).toContain('ne-legislature');
    expect(entries.map((entry) => entry.key)).toContain('dc-legislature');
    const sorts = entries.map((entry) => entry.sort);
    expect(sorts).toEqual([...sorts].sort((a, b) => a - b));
  });

  it('targets', () => {
    for (const entry of bodies()) {
      const expected = entry.tier === 'congress' ? 'directed' : 'listed';
      expect([entry.key, entry.stage_target]).toEqual([entry.key, expected]);
    }
    expect(
      bodies()
        .filter((entry) => entry.stage_target === 'directed')
        .map((e) => e.key),
    ).toEqual(['us-house', 'us-senate']);
  });

  it('screen on state bodies only', () => {
    const congress = bodies().filter((entry) => entry.tier === 'congress');
    const states = bodies().filter((entry) => entry.tier === 'state');
    expect(congress.map((entry) => entry.screen)).toEqual([null, null]);
    expect(states).toHaveLength(100);
    const screens = new Set(states.map((entry) => entry.screen));
    expect(screens.size).toBe(1);
    expect(['on', 'off']).toContain([...screens][0]);
  });

  it('the plan defaults every body shares', () => {
    for (const entry of bodies()) {
      expect(entry).toMatchObject({
        coverage: 'votes',
        coverage_reason: null,
        minutes_url: null,
      });
      expect(entry.official_hosts.length).toBeGreaterThan(0);
      if (entry.tier === 'local') {
        expect(entry.jurisdiction).not.toBeNull();
        expect(entry.legistar_client).not.toBeNull();
        expect([
          'legistar',
          'civicclerk',
          'socrata',
          'chicago-elms',
          'montgomery-md-votes',
        ]).toContain(entry.source);
      } else {
        expect(entry.jurisdiction).toBeNull();
        expect(entry.legistar_client).toBeNull();
        expect(entry.source).toBe(entry.tier === 'congress' ? 'voteview' : 'openstates');
      }
    }
  });

  it('every window starts with the session in force on 2017-01-01 (D-1024)', () => {
    // Each body's window_from before D-1024: the first day of its 2023 session.
    const windows2023: Record<string, readonly string[]> = {
      '2023-01-01': ['me-house', 'me-senate', 'nh-house', 'nh-senate'],
      '2023-01-02': ['dc-legislature', 'mt-house', 'mt-senate'],
      '2023-01-03': [
        ...['us-house', 'us-senate', 'mn-house', 'mn-senate', 'ms-house', 'ms-senate'],
        ...['oh-house', 'oh-senate', 'pa-house', 'pa-senate'],
        ...['ky-house', 'ky-senate', 'nd-house', 'nd-senate', 'ri-house', 'ri-senate'],
        ...['wi-house', 'wi-senate'],
      ],
      '2023-01-04': [
        ...['ct-house', 'ct-senate'],
        ...['ca-house', 'ca-senate', 'ma-house', 'ma-senate', 'mo-house', 'mo-senate'],
        ...['ne-legislature', 'ny-house', 'ny-senate', 'vt-house', 'vt-senate'],
      ],
      '2023-01-09': [
        ...['wa-house', 'wa-senate', 'az-house', 'az-senate', 'co-house', 'co-senate'],
        ...['ga-house', 'ga-senate', 'ia-house', 'ia-senate', 'id-house', 'id-senate'],
        ...['in-house', 'in-senate', 'ks-house', 'ks-senate'],
        ...['ar-house', 'ar-senate', 'or-house', 'or-senate'],
      ],
      '2023-01-10': [
        ...['tx-house', 'tx-senate', 'nj-house', 'nj-senate', 'sc-house', 'sc-senate'],
        ...['sd-house', 'sd-senate', 'tn-house', 'tn-senate', 'de-house', 'de-senate'],
        ...['wy-house', 'wy-senate'],
      ],
      '2023-01-11': [
        ...['nc-house', 'nc-senate', 'va-house', 'va-senate', 'il-house', 'il-senate'],
        ...['md-house', 'md-senate', 'wv-house', 'wv-senate', 'mi-house', 'mi-senate'],
      ],
      '2023-01-17': ['nm-house', 'nm-senate', 'ut-house', 'ut-senate', 'ak-house', 'ak-senate'],
      '2023-01-18': ['hi-house', 'hi-senate'],
      '2023-01-30': ['la-house', 'la-senate'],
      '2023-02-06': ['nv-house', 'nv-senate', 'fl-house', 'fl-senate', 'ok-house', 'ok-senate'],
      '2023-03-07': ['al-house', 'al-senate'],
    };
    const before = new Map(
      Object.entries(windows2023).flatMap(([day, keys]) => keys.map((key) => [key, day] as const)),
    );
    const entries = bodies().filter((entry) => entry.tier !== 'local');
    expect([...before.keys()].sort()).toEqual(entries.map((entry) => entry.key).sort());
    for (const entry of entries) {
      const from = entry.window_from;
      expect(from, entry.key).not.toBeNull();
      if (from === null) continue;
      expect(from <= '2017-12-31', `${entry.key}: ${from}`).toBe(true);
      expect(from <= (before.get(entry.key) ?? ''), `${entry.key}: ${from}`).toBe(true);
      // A session convened before 2017 and in force on 2017-01-01 is read from that day.
      expect(from >= '2017-01-01', `${entry.key}: ${from}`).toBe(true);
    }
    const congress = entries.filter((entry) => entry.tier === 'congress');
    expect(congress.map((entry) => entry.window_from)).toEqual(['2017-01-03', '2017-01-03']);
    // The chambers of one legislature share its session, and so its window.
    const byState = new Map<string, Set<string | null>>();
    for (const entry of entries.filter((e) => e.tier === 'state')) {
      const set = byState.get(entry.scope) ?? new Set();
      set.add(entry.window_from);
      byState.set(entry.scope, set);
    }
    for (const [state, set] of byState) expect([state, set.size]).toEqual([state, 1]);
  });

  it('no address in the file', () => {
    for (const entry of bodies()) {
      for (const value of strings(entry)) {
        expect(EMAIL.test(value), `${entry.key}: an email address`).toBe(false);
        expect(STREET_ADDRESS.test(value), `${entry.key}: a street address`).toBe(false);
      }
      if (entry.clerk_contact_url !== null) {
        expect(entry.clerk_contact_url.startsWith('https://')).toBe(true);
      }
    }
  });
});

describe('the records correction and signature files', () => {
  it('empty correction and signature files', () => {
    expect(records.labelOverrides).toEqual([]);
    expect(records.corrections).toEqual([]);
    expect(records.fairness).toEqual([]);
    expect(records.ownWordsSources).toEqual([]);
  });
});

describe('data/funding/identity-terms.yaml', () => {
  it('identity terms', () => {
    expect(loadFundingFiles(repoRoot()).identityTerms).toEqual({
      version: 1,
      identity_terms: ['ISRAELI', 'PALESTINIAN', 'JEWISH', 'ARAB', 'MUSLIM', 'IRANIAN', 'LEBANESE'],
    });
  });
});
