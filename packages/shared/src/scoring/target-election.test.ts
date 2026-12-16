import { describe, expect, it } from 'vitest';
import { eachZone } from '../testing/zones.ts';
import { targetElection, type ScoringElection } from './target-election.ts';
import type { ElectionKind } from './turnout-class.ts';

const ZONE = 'America/Chicago';

/** Noon in Chicago on `day`, for the days these tests use: daylight time April to October, standard time in November. */
function noonIn(day: string): Date {
  const summer = day.slice(5, 7) >= '04' && day.slice(5, 7) <= '10';
  return new Date(`${day}T${summer ? '17' : '18'}:00:00.000Z`);
}

function election(
  id: string,
  electionDate: string,
  kind: ElectionKind,
  party: string | null,
  filingDeadline: string | null,
  turnoutClass: ScoringElection['turnoutClass'] = 'presidential_general',
): ScoringElection {
  return {
    id,
    electionDate,
    kind,
    party,
    filingOpens: null,
    filingDeadline,
    filingDeadlineTime: null,
    turnoutClass,
  };
}

const E1 = election('e1', '2028-03-07', 'primary', 'democratic', '2027-12-13');
const E2 = election('e2', '2028-03-07', 'primary', 'republican', '2027-12-13');
const E3 = election('e3', '2028-11-07', 'general', null, '2028-06-30');
const E4 = election('e4', '2027-08-03', 'primary', null, '2027-05-07');
const E5 = election('e5', '2027-11-02', 'general', null, null);
const E6 = election('e6', '2027-11-02', 'general', null, '2027-08-16');
const E7 = election('e7', '2026-11-03', 'general', null, '2026-07-01');
const E8 = election('e8', '2027-04-06', 'general', null, '2026-11-23');
const E9 = election('e9', '2027-02-23', 'primary', null, '2026-10-26');
const E10 = election('e10', '2027-08-03', 'primary', 'democratic', '2027-05-07');
const E11 = election('e11', '2027-08-31', 'primary_runoff', 'democratic', null);
const E12 = election('e12', '2027-11-02', 'general', null, '2027-09-03');

const ROWS: readonly {
  name: string;
  elections: ScoringElection[];
  decidedIn: 'primary' | 'general';
  dominant: 'democratic' | 'republican' | null;
  today: string;
  nextFileable: string | null;
  target: string | null;
  filingClosed: boolean;
}[] = [
  {
    name: 'row 1: the dominant party primary',
    elections: [E1, E2, E3],
    decidedIn: 'primary',
    dominant: 'democratic',
    today: '2027-11-15',
    nextFileable: 'e1',
    target: 'e1',
    filingClosed: false,
  },
  {
    name: 'row 2: the general',
    elections: [E1, E2, E3],
    decidedIn: 'general',
    dominant: null,
    today: '2027-11-15',
    nextFileable: 'e1',
    target: 'e3',
    filingClosed: false,
  },
  {
    name: 'row 3: the top-two case',
    elections: [E4, E5],
    decidedIn: 'primary',
    dominant: 'republican',
    today: '2027-06-01',
    nextFileable: 'e5',
    target: 'e5',
    filingClosed: false,
  },
  {
    name: 'row 4: closed, scored on the coming election',
    elections: [E6],
    decidedIn: 'general',
    dominant: null,
    today: '2027-09-01',
    nextFileable: null,
    target: 'e6',
    filingClosed: true,
  },
  {
    name: 'row 5: closed, the election has passed',
    elections: [E7],
    decidedIn: 'general',
    dominant: null,
    today: '2027-09-01',
    nextFileable: null,
    target: null,
    filingClosed: true,
  },
  {
    name: 'row 6: no elections',
    elections: [],
    decidedIn: 'general',
    dominant: null,
    today: '2027-11-15',
    nextFileable: null,
    target: null,
    filingClosed: true,
  },
  {
    name: 'row 7: the next fileable is not the target',
    elections: [E8, E9],
    decidedIn: 'general',
    dominant: null,
    today: '2026-10-20',
    nextFileable: 'e9',
    target: 'e8',
    filingClosed: false,
  },
  {
    name: 'row 8: a runoff is skipped',
    elections: [E10, E11, E12],
    decidedIn: 'general',
    dominant: null,
    today: '2027-06-01',
    nextFileable: 'e12',
    target: 'e12',
    filingClosed: false,
  },
];

describe('targetElection', () => {
  for (const row of ROWS) {
    it(row.name, async () => {
      await eachZone(() => {
        const result = targetElection(
          row.elections,
          row.decidedIn,
          row.dominant,
          ZONE,
          noonIn(row.today),
        );
        expect(result.nextFileable?.id ?? null).toBe(row.nextFileable);
        expect(result.target?.id ?? null).toBe(row.target);
        expect(result.filingClosed).toBe(row.filingClosed);
      });
    });
  }

  it('a deadline today is fileable', async () => {
    await eachZone(() => {
      const today = { ...election('t', '2028-03-07', 'general', null, '2027-11-15') };
      const withTime = { ...today, id: 't2', filingDeadlineTime: '08:00' };
      for (const e of [today, withTime]) {
        const result = targetElection([e], 'general', null, ZONE, noonIn('2027-11-15'));
        expect(result.nextFileable?.id).toBe(e.id);
        expect(result.target?.id).toBe(e.id);
        expect(result.filingClosed).toBe(false);
      }
    });
  });

  it('the kind order breaks a date tie', async () => {
    await eachZone(() => {
      const general = election('a-general', '2028-03-07', 'general', null, '2027-12-13');
      const primary = election('z-primary', '2028-03-07', 'primary', null, '2027-12-13');
      const result = targetElection(
        [general, primary],
        'general',
        null,
        ZONE,
        noonIn('2027-11-15'),
      );
      expect(result.nextFileable?.id).toBe('z-primary');
      expect(result.target?.id).toBe('a-general');
    });
  });

  it('an unknown deadline with a future date is fileable', async () => {
    await eachZone(() => {
      const e = election('u', '2027-11-16', 'general', null, null);
      const result = targetElection([e], 'general', null, ZONE, noonIn('2027-11-15'));
      expect(result.nextFileable?.id).toBe('u');
      expect(result.filingClosed).toBe(false);
    });
  });

  it('an unknown deadline on election day is not fileable', async () => {
    await eachZone(() => {
      const e = election('u', '2027-11-15', 'general', null, null);
      const result = targetElection([e], 'general', null, ZONE, noonIn('2027-11-15'));
      expect(result.nextFileable).toBeNull();
      expect(result.filingClosed).toBe(true);
      expect(result.target?.id).toBe('u');
    });
  });

  it('a runoff is never fileable', async () => {
    await eachZone(() => {
      const runoff = {
        ...election('r', '2028-01-09', 'general_runoff', null, '2027-12-20'),
        filingOpens: '2027-12-01',
      };
      const result = targetElection([runoff], 'general', null, ZONE, noonIn('2027-11-15'));
      expect(result.nextFileable).toBeNull();
      expect(result.filingClosed).toBe(true);
      expect(result.target?.id).toBe('r');
    });
  });

  it('a retention election is never fileable nor the target', async () => {
    await eachZone(() => {
      const retention = election('ret', '2028-11-07', 'retention', null, null);
      for (const today of ['2027-11-15', '2028-11-01']) {
        for (const decidedIn of ['primary', 'general'] as const) {
          const result = targetElection([retention], decidedIn, null, ZONE, noonIn(today));
          expect(result.nextFileable).toBeNull();
          expect(result.target).toBeNull();
          expect(result.filingClosed).toBe(true);
          expect(result.retentionOnly).toBe(true);
        }
      }
    });
  });

  it('a pool of a retention and a general picks the general', async () => {
    await eachZone(() => {
      const retention = election('ret', '2028-11-07', 'retention', null, null);
      const general = election('gen', '2028-11-07', 'general', null, '2028-06-30');
      const result = targetElection(
        [retention, general],
        'general',
        null,
        ZONE,
        noonIn('2027-11-15'),
      );
      expect(result.nextFileable?.id).toBe('gen');
      expect(result.target?.id).toBe('gen');
      expect(result.filingClosed).toBe(false);
      // Once the general's filing has closed, the pool is the coming elections and still not the retention.
      const closed = targetElection(
        [retention, general],
        'primary',
        'democratic',
        ZONE,
        noonIn('2028-08-01'),
      );
      expect(closed.filingClosed).toBe(true);
      expect(closed.target?.id).toBe('gen');
    });
  });

  it('a primary decided with no matching party falls to the null-party primary', async () => {
    await eachZone(() => {
      const open = election('open', '2028-03-07', 'primary', null, '2027-12-13');
      const result = targetElection(
        [E2, open, E3],
        'primary',
        'democratic',
        ZONE,
        noonIn('2027-11-15'),
      );
      expect(result.target?.id).toBe('open');
    });
  });

  it('the general rule takes a special when no general is in the pool', async () => {
    await eachZone(() => {
      const special = election('s', '2028-02-01', 'special', null, '2027-12-01');
      const result = targetElection([E1, special], 'general', null, ZONE, noonIn('2027-11-15'));
      expect(result.target?.id).toBe('s');
    });
  });

  it('the day counts in the office zone, not the machine zone', async () => {
    await eachZone(() => {
      // 05:30 UTC on 16 November is still 15 November in Chicago.
      const e = election('c', '2028-03-07', 'general', null, '2027-11-15');
      const result = targetElection([e], 'general', null, ZONE, new Date('2027-11-16T05:30:00Z'));
      expect(result.nextFileable?.id).toBe('c');
    });
  });
});

describe('targetElection, retention elections (rule 1a)', () => {
  const R1 = election('r1', '2026-11-03', 'retention', null, null, 'midterm_general');
  const E13 = election('e13', '2028-11-07', 'general', null, '2028-08-01');

  it('row 9: a retention-only office has no target', async () => {
    await eachZone(() => {
      expect(targetElection([R1], 'general', null, ZONE, noonIn('2026-06-01'))).toEqual({
        nextFileable: null,
        target: null,
        filingClosed: true,
        retentionOnly: true,
      });
    });
  });

  it('row 10: a later general is the target', async () => {
    await eachZone(() => {
      expect(targetElection([R1, E13], 'general', null, ZONE, noonIn('2026-06-01'))).toEqual({
        nextFileable: E13,
        target: E13,
        filingClosed: false,
        retentionOnly: false,
      });
    });
  });

  it('a past retention election and nothing coming is not retention-only', async () => {
    await eachZone(() => {
      const result = targetElection([R1], 'general', null, ZONE, noonIn('2027-11-15'));
      expect(result.target).toBeNull();
      expect(result.retentionOnly).toBe(false);
    });
  });

  it('an office with no elections is not retention-only', async () => {
    await eachZone(() => {
      expect(targetElection([], 'general', null, ZONE, noonIn('2026-06-01')).retentionOnly).toBe(
        false,
      );
    });
  });

  it('a coming general whose filing has closed is the target, not retention-only', async () => {
    await eachZone(() => {
      const result = targetElection([R1, E13], 'general', null, ZONE, noonIn('2028-09-01'));
      expect(result.target?.id).toBe('e13');
      expect(result.filingClosed).toBe(true);
      expect(result.retentionOnly).toBe(false);
    });
  });
});
