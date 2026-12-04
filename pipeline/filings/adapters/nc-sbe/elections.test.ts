import { describe, expect, it } from 'vitest';
import type { ParseContext } from '../../types.ts';
import { ncParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { ncElectionKind } from './elections.ts';

const SENATE = 'nc-north-carolina-u-s-senator-class-2';
const RALEIGH_AT_LARGE = 'nc-raleigh-city-council-at-large';

describe('election kind', () => {
  it('rule 1: the placed office election on the date, by the contest party', () => {
    expect(
      ncElectionKind(
        { officeSlug: SENATE, electionDate: '2026-03-03', contestParty: 'republican' },
        ncParseContext,
      ),
    ).toBe('primary');
    expect(
      ncElectionKind(
        { officeSlug: SENATE, electionDate: '2026-05-12', contestParty: 'democratic' },
        ncParseContext,
      ),
    ).toBe('primary_runoff');
    expect(
      ncElectionKind(
        { officeSlug: SENATE, electionDate: '2026-11-03', contestParty: null },
        ncParseContext,
      ),
    ).toBe('general');
    // Raleigh's nonpartisan primary has no party.
    expect(
      ncElectionKind(
        { officeSlug: RALEIGH_AT_LARGE, electionDate: '2026-10-06', contestParty: null },
        ncParseContext,
      ),
    ).toBe('primary');
  });

  it('rule 2: with no placed office, the kind most of the date elections have', () => {
    expect(
      ncElectionKind(
        { officeSlug: null, electionDate: '2026-03-03', contestParty: null },
        ncParseContext,
      ),
    ).toBe('primary');
    expect(
      ncElectionKind(
        { officeSlug: null, electionDate: '2026-11-03', contestParty: 'republican' },
        ncParseContext,
      ),
    ).toBe('general');
    // A placed office with no election on the date falls through to the date's elections.
    expect(
      ncElectionKind(
        { officeSlug: 'nc-durham-public-schools', electionDate: '2026-11-03', contestParty: null },
        ncParseContext,
      ),
    ).toBe('general');
  });

  it('rule 3: with no election on the date, the contest party decides', () => {
    expect(
      ncElectionKind(
        { officeSlug: null, electionDate: '2027-02-01', contestParty: 'democratic' },
        ncParseContext,
      ),
    ).toBe('primary');
    expect(
      ncElectionKind(
        { officeSlug: SENATE, electionDate: '2027-02-01', contestParty: null },
        ncParseContext,
      ),
    ).toBe('general');
  });

  it('tells a primary and a general on one date apart by the contest party', () => {
    // A test-only general on the primary date of a real office, so the two share a date.
    const context: ParseContext = {
      ...ncParseContext,
      elections: [
        ...ncParseContext.elections,
        {
          key: `${SENATE}|2026-03-03|general|fixture`,
          officeSlug: SENATE,
          date: '2026-03-03',
          kind: 'general',
          party: null,
        },
      ],
    };
    expect(
      ncElectionKind(
        { officeSlug: SENATE, electionDate: '2026-03-03', contestParty: 'green' },
        context,
      ),
    ).toBe('primary');
    expect(
      ncElectionKind(
        { officeSlug: SENATE, electionDate: '2026-03-03', contestParty: null },
        context,
      ),
    ).toBe('general');
  });

  it('breaks a tie of kinds in the order primary, general, primary_runoff, general_runoff, special', () => {
    const context: ParseContext = {
      ...ncParseContext,
      elections: [
        {
          key: 'fixture-a',
          officeSlug: 'fixture-a',
          date: '2027-06-01',
          kind: 'special',
          party: null,
        },
        {
          key: 'fixture-b',
          officeSlug: 'fixture-b',
          date: '2027-06-01',
          kind: 'general',
          party: null,
        },
      ],
    };
    expect(
      ncElectionKind({ officeSlug: null, electionDate: '2027-06-01', contestParty: null }, context),
    ).toBe('general');
  });
});
