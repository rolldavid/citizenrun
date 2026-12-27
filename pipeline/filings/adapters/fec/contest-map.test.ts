import { novemberElectionDay } from '@citizenrun/rules';
import { describe, expect, it } from 'vitest';
import type { ParseContext } from '../../types.ts';
import { fecParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { resolveFecOffice, resolveFecSpecialOffice } from './contest-map.ts';

const NC_SENATE_2 = 'nc-north-carolina-u-s-senator-class-2';
const NC_SENATE_3 = 'nc-north-carolina-u-s-senator-class-3';

describe('the FEC contest map', () => {
  it('a House district hints its office', () => {
    expect(
      resolveFecOffice(
        { kind: 'H', state: 'NC', district: '10', cycle: 2026, party: 'republican' },
        fecParseContext,
      ),
    ).toEqual({
      officeSlug: 'nc-north-carolina-u-s-representative-congressional-district-10',
      electionDate: '2026-03-03',
      electionKind: 'primary',
      party: 'republican',
    });
  });

  it('district 00 hints the at-large office', () => {
    expect(
      resolveFecOffice(
        { kind: 'H', state: 'AK', district: '00', cycle: 2026, party: 'republican' },
        fecParseContext,
      ).officeSlug,
    ).toBe('ak-alaska-u-s-representative-congressional-district-at-large');
  });

  it('the delegate seat with one office', () => {
    expect(
      resolveFecOffice(
        { kind: 'H', state: 'DC', district: '00', cycle: 2026, party: 'democratic' },
        fecParseContext,
      ),
    ).toEqual({
      officeSlug: 'dc-district-of-columbia-u-s-representative-delegate-district-at-large',
      // The fixture holds no election of the seat: the cycle's federal general.
      electionDate: '2026-11-03',
      electionKind: 'general',
      party: null,
    });
  });

  it('a district no office ends with gives no hint in a state of several districts', () => {
    expect(
      resolveFecOffice(
        { kind: 'H', state: 'NC', district: '07', cycle: 2026, party: 'democratic' },
        fecParseContext,
      ).officeSlug,
    ).toBeNull();
  });

  it('a Senate row hints the seat with a general in the cycle year', () => {
    const at = (cycle: number) =>
      resolveFecOffice(
        { kind: 'S', state: 'NC', district: '00', cycle, party: 'democratic' },
        fecParseContext,
      ).officeSlug;
    expect(at(2026)).toBe(NC_SENATE_2);
    expect(at(2028)).toBe(NC_SENATE_3);
    expect(at(2030)).toBeNull();
  });

  it('two Senate generals give a null hint', () => {
    const special: ParseContext = {
      ...fecParseContext,
      elections: [
        ...fecParseContext.elections,
        {
          key: `${NC_SENATE_3}|2026-11-03|general|`,
          officeSlug: NC_SENATE_3,
          date: '2026-11-03',
          kind: 'general',
          party: null,
        },
      ],
    };
    expect(
      resolveFecOffice(
        { kind: 'S', state: 'NC', district: '00', cycle: 2026, party: 'democratic' },
        special,
      ),
    ).toEqual({
      officeSlug: null,
      electionDate: '2026-11-03',
      electionKind: 'general',
      party: null,
    });
  });

  it('the party primary is the election', () => {
    const contest = resolveFecOffice(
      { kind: 'S', state: 'NC', district: '00', cycle: 2028, party: 'green' },
      fecParseContext,
    );
    expect(contest).toEqual({
      officeSlug: NC_SENATE_3,
      electionDate: '2028-03-07',
      electionKind: 'primary',
      party: 'green',
    });
  });

  it('a top-two primary has a null party', () => {
    expect(
      resolveFecOffice(
        { kind: 'H', state: 'WA', district: '01', cycle: 2028, party: 'republican' },
        fecParseContext,
      ),
    ).toEqual({
      officeSlug: 'wa-washington-u-s-representative-congressional-district-1',
      electionDate: '2028-08-01',
      electionKind: 'primary',
      party: null,
    });
  });

  it('no primary gives the general', () => {
    expect(
      resolveFecOffice(
        { kind: 'H', state: 'NC', district: '04', cycle: 2026, party: 'independent' },
        fecParseContext,
      ),
    ).toEqual({
      officeSlug: 'nc-north-carolina-u-s-representative-congressional-district-4',
      electionDate: '2026-11-03',
      electionKind: 'general',
      party: null,
    });
  });

  it('a null hint takes the federal general date', () => {
    // Neither Washington Senate seat has a general in 2026; Vermont has no office in the fixture.
    expect(
      resolveFecOffice(
        { kind: 'S', state: 'WA', district: '00', cycle: 2026, party: null },
        fecParseContext,
      ),
    ).toEqual({
      officeSlug: null,
      electionDate: novemberElectionDay(2026),
      electionKind: 'general',
      party: null,
    });
    expect(
      resolveFecOffice(
        { kind: 'H', state: 'VT', district: '00', cycle: 2030, party: 'democratic' },
        fecParseContext,
      ),
    ).toEqual({
      officeSlug: null,
      electionDate: novemberElectionDay(2030),
      electionKind: 'general',
      party: null,
    });
  });

  it('resolves an odd-year special election only when parse.elections dates one for that seat', () => {
    const houseSlug = 'nc-north-carolina-u-s-representative-congressional-district-10';
    const withSpecial: ParseContext = {
      ...fecParseContext,
      elections: [
        ...fecParseContext.elections,
        {
          key: `${houseSlug}|2027-04-06|special|`,
          officeSlug: houseSlug,
          date: '2027-04-06',
          kind: 'special',
          party: null,
        },
        {
          key: `${NC_SENATE_3}|2027-06-15|special|`,
          officeSlug: NC_SENATE_3,
          date: '2027-06-15',
          kind: 'special',
          party: null,
        },
      ],
    };
    expect(
      resolveFecSpecialOffice(
        { kind: 'H', state: 'NC', district: '10', cycle: 2027, party: 'democratic' },
        withSpecial,
      ),
    ).toEqual({
      officeSlug: houseSlug,
      electionDate: '2027-04-06',
      electionKind: 'special',
      party: null,
    });
    expect(
      resolveFecSpecialOffice(
        { kind: 'S', state: 'NC', district: '00', cycle: 2027, party: 'republican' },
        withSpecial,
      ),
    ).toEqual({
      officeSlug: NC_SENATE_3,
      electionDate: '2027-06-15',
      electionKind: 'special',
      party: null,
    });
    // Without a dated 2027 election, returns null instead of inventing a nonexistent general.
    expect(
      resolveFecSpecialOffice(
        { kind: 'H', state: 'NC', district: '04', cycle: 2027, party: 'democratic' },
        withSpecial,
      ),
    ).toBeNull();
    expect(
      resolveFecSpecialOffice(
        { kind: 'S', state: 'WA', district: '00', cycle: 2027, party: 'democratic' },
        withSpecial,
      ),
    ).toBeNull();
  });
});
