import { describe, expect, it } from 'vitest';
import type { ParseContext } from '../../types.ts';
import {
  kyRegularElectionDays,
  parseKyElectionLabel,
  resolveKyElection,
} from './election-label.ts';

const CONTEXT: ParseContext = {
  state: 'KY',
  today: '2026-12-09',
  checkedAt: '2026-12-09T00:00:00.000Z',
  jurisdictions: [],
  districts: [],
  offices: [],
  elections: [
    {
      key: 'gov|2027-05-18|primary|republican',
      officeSlug: 'gov',
      date: '2027-05-18',
      kind: 'primary',
      party: 'republican',
    },
    {
      key: 'gov|2027-05-18|primary|democratic',
      officeSlug: 'gov',
      date: '2027-05-18',
      kind: 'primary',
      party: 'democratic',
    },
    {
      key: 'gov|2027-11-02|general',
      officeSlug: 'gov',
      date: '2027-11-02',
      kind: 'general',
      party: null,
    },
    {
      key: 'council|2028-11-07|general',
      officeSlug: 'council',
      date: '2028-11-07',
      kind: 'general',
      party: null,
    },
  ],
  tracks: [],
  officeholders: [],
};

describe('parseKyElectionLabel', () => {
  it('reads every option label of the saved copies', () => {
    // The Secretary of State's page offered one option in every copy read (2026-11-29 to 2026-12-14).
    expect(parseKyElectionLabel('2027 Primary Election')).toEqual({ year: 2027, kind: 'primary' });
  });

  it('reads the general and special labels the selector offers in other years', () => {
    expect(parseKyElectionLabel('2026 General Election')).toEqual({ year: 2026, kind: 'general' });
    expect(parseKyElectionLabel(' 2027  Special  Election ')).toEqual({
      year: 2027,
      kind: 'special',
    });
  });

  it('gives null for an unrelated label', () => {
    expect(parseKyElectionLabel('Select an election')).toBeNull();
    expect(parseKyElectionLabel('2027 Candidate Directory')).toBeNull();
    expect(parseKyElectionLabel('')).toBeNull();
  });
});

describe('kyRegularElectionDays', () => {
  it('gives the May primary and the November election of KRS 118.025', () => {
    expect(kyRegularElectionDays(2026)).toEqual({ primary: '2026-05-19', general: '2026-11-03' });
    expect(kyRegularElectionDays(2027)).toEqual({ primary: '2027-05-18', general: '2027-11-02' });
    expect(kyRegularElectionDays(2028)).toEqual({ primary: '2028-05-16', general: '2028-11-07' });
  });
});

describe('resolveKyElection', () => {
  it('takes the kind and year from a label', () => {
    expect(
      resolveKyElection(
        {
          label: '2027 Primary Election',
          party: 'republican',
          filedOn: '2026-11-30',
          officeSlug: 'gov',
        },
        CONTEXT,
      ),
    ).toEqual({ date: '2027-05-18', kind: 'primary' });
  });

  it('without a label, sends a party candidate to the next primary and anyone else to the next November election', () => {
    expect(
      resolveKyElection(
        { label: null, party: 'democratic', filedOn: '2025-11-05', officeSlug: null },
        CONTEXT,
      ),
    ).toEqual({ date: '2026-05-19', kind: 'primary' });
    expect(
      resolveKyElection(
        { label: '', party: null, filedOn: '2026-06-01', officeSlug: null },
        CONTEXT,
      ),
    ).toEqual({ date: '2026-11-03', kind: 'general' });
    expect(
      resolveKyElection(
        { label: null, party: 'independent', filedOn: '2026-04-01', officeSlug: null },
        CONTEXT,
      ),
    ).toEqual({ date: '2026-11-03', kind: 'general' });
  });

  it("prefers the placed office's own election", () => {
    const later: ParseContext = { ...CONTEXT, today: '2027-12-01' };
    expect(
      resolveKyElection(
        { label: null, party: null, filedOn: '2027-11-10', officeSlug: 'council' },
        later,
      ),
    ).toEqual({ date: '2028-11-07', kind: 'general' });
  });

  it("sends a party's candidate who files after the primary's filing period to the November election", () => {
    expect(
      resolveKyElection(
        { label: null, party: 'republican', filedOn: '2026-06-15', officeSlug: null },
        CONTEXT,
      ),
    ).toEqual({ date: '2026-11-03', kind: 'general' });
  });

  it('gives null for a filing dated after the list was read, or for an election before its year', () => {
    expect(
      resolveKyElection(
        { label: null, party: null, filedOn: '2029-05-01', officeSlug: null },
        CONTEXT,
      ),
    ).toBeNull();
    // Read in 2026: a filing misdated 2024 places no row on a 2025 election.
    expect(
      resolveKyElection(
        { label: null, party: 'democratic', filedOn: '2024-11-20', officeSlug: null },
        CONTEXT,
      ),
    ).toBeNull();
  });

  it('gives null for a label it cannot read and for a filing date too far from any election', () => {
    expect(
      resolveKyElection(
        { label: 'Directory', party: null, filedOn: '2026-01-05', officeSlug: null },
        CONTEXT,
      ),
    ).toBeNull();
    expect(
      resolveKyElection({ label: null, party: null, filedOn: null, officeSlug: null }, CONTEXT),
    ).toBeNull();
    expect(
      resolveKyElection(
        { label: null, party: 'republican', filedOn: '1926-06-03', officeSlug: null },
        CONTEXT,
      ),
    ).toBeNull();
  });
});
