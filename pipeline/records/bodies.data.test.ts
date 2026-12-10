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
    // 2 Congress chambers + 32 bicameral template states (64) + 2 unicameral (DC, NE) = 68 bodies.
    expect(entries).toHaveLength(68);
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
    expect(states).toHaveLength(66);
    const screens = new Set(states.map((entry) => entry.screen));
    expect(screens.size).toBe(1);
    expect(['on', 'off']).toContain([...screens][0]);
  });

  it('the plan defaults every body shares', () => {
    for (const entry of bodies()) {
      expect(entry).toMatchObject({
        jurisdiction: null,
        legistar_client: null,
        coverage: 'votes',
        coverage_reason: null,
        minutes_url: null,
      });
      expect(entry.official_hosts.length).toBeGreaterThan(0);
      expect(entry.source).toBe(entry.tier === 'congress' ? 'voteview' : 'openstates');
    }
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
