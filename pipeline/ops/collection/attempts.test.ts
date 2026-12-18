import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { mergeRosterHolders } from '../../stages/s09-local.ts';
import type { RosterHolding } from '../../stages/s09-local.ts';
import { AttemptSchema, evidenceDigest } from './attempts.ts';

const office = 'fixture-council';
const checked = '2026-12-17T19:42:02.026Z';
const url = 'https://council.example.gov/roster';
const person = 'roster:fixture-council:avery sample';
const holding: RosterHolding = {
  kind: 'special_district',
  officeKey: office,
  name: 'Avery Sample',
  first: 'Avery',
  middle: null,
  last: 'Sample',
  suffix: null,
  seatLabel: null,
  since: null,
  termEnd: null,
  proof: { source_url: url, checked_at: checked, confidence: 'medium', quote: 'Avery Sample' },
  sinceProof: null,
  termEndProof: null,
  website: null,
};
const empty = { people: [], officeholders: [], seats: new Map<string, number>(), derived: [] };

describe('private roster attempt receipts', () => {
  it('matches the SHA-256 of the exact proof tuple and keeps the original time', () => {
    const digest = evidenceDigest(office, person, url, checked);
    expect(digest).toBe(
      createHash('sha256')
        .update(JSON.stringify([office, person, url, checked]))
        .digest('hex'),
    );
    expect(evidenceDigest(office, person, url, '2026-12-17T19:42:02.027Z')).not.toBe(digest);
    const receipt = { office, method: 'district-roster', checked, digest, rejected: false };
    expect(AttemptSchema.parse(receipt)).toEqual(receipt);
    for (const change of [
      { person },
      { url },
      { name: holding.name },
      { digest: 'incomplete' },
      { checked: '2026-12-17' },
      { method: 'other' },
    ]) {
      expect(AttemptSchema.safeParse({ ...receipt, ...change }).success).toBe(false);
    }
  });

  it('keeps one receipt per new candidate and none for existing confirmations or missing URLs', () => {
    const first = mergeRosterHolders({ ...empty, holdings: [holding, holding] });
    expect(first.attempts).toEqual([
      {
        office,
        method: 'district-roster',
        checked,
        digest: evidenceDigest(office, person, url, checked),
        rejected: false,
      },
    ]);
    const confirmed = mergeRosterHolders({
      ...empty,
      people: first.people,
      officeholders: first.officeholders,
      holdings: [holding],
    });
    expect(confirmed.attempts).toEqual([]);
    const missing = mergeRosterHolders({
      ...empty,
      holdings: [{ ...holding, proof: { ...holding.proof, confidence: 'low', source_url: null } }],
    });
    expect(missing.officeholders).toHaveLength(1);
    expect(missing.attempts).toEqual([]);
  });

  it('marks every over-capacity candidate rejected before dropping their people', () => {
    const other = {
      ...holding,
      first: 'Morgan',
      name: 'Morgan Sample',
      proof: { ...holding.proof, quote: 'Morgan Sample' },
    };
    const result = mergeRosterHolders({
      ...empty,
      holdings: [holding, { ...other, kind: 'roster_page' }],
    });
    expect(result.people).toEqual([]);
    expect(result.officeholders).toEqual([]);
    expect(result.attempts).toEqual([
      {
        office,
        method: 'district-roster',
        checked,
        digest: evidenceDigest(office, person, url, checked),
        rejected: true,
      },
      {
        office,
        method: 'roster-page',
        checked,
        digest: evidenceDigest(office, 'roster:fixture-council:morgan sample', url, checked),
        rejected: true,
      },
    ]);
    expect(JSON.stringify(result.attempts)).not.toMatch(/sample|roster:|https:/iu);
  });
});
