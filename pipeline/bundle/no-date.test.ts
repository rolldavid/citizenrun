import { BUNDLE_SCHEMA_REVISION, NO_DATE_REVISION } from '@citizenrun/shared';
import type { BElection, BOffice } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { withNoDates } from './no-date.ts';

const TODAY = '2026-12-28';
const PROOF = {
  source_url: 'https://example.test/law',
  quote: 'The board sets the day.',
  confidence: 'medium',
  checked_at: '2026-12-01T00:00:00.000Z',
};

const office = (slug: string, more: object = {}): BOffice =>
  ({ slug, title: 'Fixture Office', field_meta: { title: PROOF }, ...more }) as unknown as BOffice;
const reasoned = (slug: string): BOffice =>
  office(slug, {
    no_date: { reason: 'set_locally', from: null, to: null },
    field_meta: { title: PROOF, no_date: PROOF },
  });
const election = (office_key: string, election_date: string): BElection =>
  ({ office_key, election_date }) as unknown as BElection;

describe('withNoDates', () => {
  it('a writer below the revision sends no reason and no proof of it', () => {
    expect(withNoDates([reasoned('a'), office('b')], [], TODAY, NO_DATE_REVISION - 1)).toEqual([
      office('a'),
      office('b'),
    ]);
    expect(BUNDLE_SCHEMA_REVISION).toBeLessThan(NO_DATE_REVISION);
  });

  it('from the revision on it does, unless the bundle has an election ahead', () => {
    const rows = [reasoned('a'), reasoned('b'), reasoned('c'), office('d')];
    const elections = [election('a', '2026-12-28'), election('b', '2026-12-27')];
    expect(withNoDates(rows, elections, TODAY, NO_DATE_REVISION)).toEqual([
      office('a'),
      reasoned('b'),
      reasoned('c'),
      office('d'),
    ]);
  });
});
