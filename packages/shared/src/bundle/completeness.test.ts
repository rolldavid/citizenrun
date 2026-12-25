import { describe, expect, it } from 'vitest';
import {
  actOnValue,
  headlineDeadline,
  isSeatCountKnown,
  nextElectionDeadline,
  officeCompleteness,
  payValue,
} from './completeness.ts';
import type { ActOnValue, OfficeCompletenessInput } from './completeness.ts';

const HIGH: ActOnValue = { known: true, confidence: 'high' };
const MEDIUM: ActOnValue = { known: true, confidence: 'medium' };
const LOW: ActOnValue = { known: true, confidence: 'low' };
const UNKNOWN: ActOnValue = { known: false, confidence: null };

function office(values: Partial<OfficeCompletenessInput> = {}): OfficeCompletenessInput {
  return {
    placeholder: false,
    filingFee: UNKNOWN,
    signatures: UNKNOWN,
    whereToFile: UNKNOWN,
    pay: UNKNOWN,
    filingDeadline: UNKNOWN,
    ...values,
  };
}

const FIVE_HIGH = office({
  filingFee: HIGH,
  signatures: HIGH,
  whereToFile: HIGH,
  pay: HIGH,
  filingDeadline: HIGH,
});

describe('officeCompleteness', () => {
  it('five known at medium or better is complete', () => {
    expect(
      officeCompleteness(
        office({
          filingFee: HIGH,
          signatures: MEDIUM,
          whereToFile: HIGH,
          pay: MEDIUM,
          filingDeadline: HIGH,
        }),
      ),
    ).toBe('complete');
  });

  it('five known with a low one is partial', () => {
    expect(officeCompleteness({ ...FIVE_HIGH, signatures: LOW })).toBe('partial');
    // A known value with no confidence counts as low.
    expect(officeCompleteness({ ...FIVE_HIGH, pay: { known: true, confidence: null } })).toBe(
      'partial',
    );
  });

  it('four known is partial', () => {
    expect(officeCompleteness({ ...FIVE_HIGH, filingDeadline: UNKNOWN })).toBe('partial');
  });

  it('two known is partial', () => {
    expect(officeCompleteness(office({ filingFee: HIGH, pay: HIGH }))).toBe('partial');
  });

  it('one known is minimal', () => {
    expect(officeCompleteness(office({ filingDeadline: HIGH }))).toBe('minimal');
  });

  it('none known is minimal', () => {
    expect(officeCompleteness(office())).toBe('minimal');
  });

  it('a placeholder is minimal', () => {
    expect(officeCompleteness({ ...FIVE_HIGH, placeholder: true })).toBe('minimal');
  });
});

describe('act-on values', () => {
  it('a zero fee is known', () => {
    expect(actOnValue(0, { confidence: 'medium' })).toEqual({ known: true, confidence: 'medium' });
  });

  it('a known value without proof counts as low', () => {
    expect(actOnValue(5000, null)).toEqual({ known: true, confidence: 'low' });
    expect(actOnValue(null, { confidence: 'high' })).toEqual(UNKNOWN);
  });

  it('pay from the per-period amount', () => {
    expect(
      payValue({ value: null, meta: null }, { value: 30000, meta: { confidence: 'medium' } }),
    ).toEqual({ known: true, confidence: 'medium' });
  });

  it('pay prefers the annual proof', () => {
    expect(
      payValue(
        { value: 5290000, meta: { confidence: 'high' } },
        { value: 440833, meta: { confidence: 'low' } },
      ),
    ).toEqual({ known: true, confidence: 'high' });
    expect(payValue({ value: null, meta: null }, { value: null, meta: null })).toEqual(UNKNOWN);
  });
});

describe('headlineDeadline', () => {
  it('headline track', () => {
    expect(
      headlineDeadline([
        {
          track: 'nonpartisan',
          closesOn: '2027-03-04',
          closesTime: null,
          confidence: 'low',
          closesOnConfidence: null,
        },
        {
          track: 'independent',
          closesOn: '2027-03-04',
          closesTime: '17:00',
          confidence: 'low',
          closesOnConfidence: 'high',
        },
        {
          track: 'write_in',
          closesOn: '2027-03-10',
          closesTime: null,
          confidence: 'medium',
          closesOnConfidence: null,
        },
      ]),
    ).toEqual({ date: '2027-03-04', confidence: 'high' });
  });

  it('ties on time go to the track name in byte order, and the track confidence stands in', () => {
    expect(
      headlineDeadline([
        {
          track: 'nonpartisan',
          closesOn: '2027-03-04',
          closesTime: null,
          confidence: 'low',
          closesOnConfidence: null,
        },
        {
          track: 'independent',
          closesOn: '2027-03-04',
          closesTime: null,
          confidence: 'medium',
          closesOnConfidence: null,
        },
      ]),
    ).toEqual({ date: '2027-03-04', confidence: 'medium' });
  });

  it('no track with a date', () => {
    expect(
      headlineDeadline([
        {
          track: 'write_in',
          closesOn: null,
          closesTime: null,
          confidence: 'high',
          closesOnConfidence: null,
        },
      ]),
    ).toEqual({ date: null, confidence: null });
    expect(headlineDeadline([])).toEqual({ date: null, confidence: null });
  });
});

describe('nextElectionDeadline', () => {
  it('next election skips a passed deadline', () => {
    expect(
      nextElectionDeadline(
        [
          { electionDate: '2027-05-04', filingDeadline: '2027-03-04', deadlineConfidence: 'high' },
          {
            electionDate: '2027-11-02',
            filingDeadline: '2027-08-01',
            deadlineConfidence: 'medium',
          },
        ],
        '2027-03-05',
      ),
    ).toEqual({ known: true, confidence: 'medium' });
  });

  it('a deadline due today still counts', () => {
    expect(
      nextElectionDeadline(
        [{ electionDate: '2027-05-04', filingDeadline: '2027-03-04', deadlineConfidence: null }],
        '2027-03-04',
      ),
    ).toEqual({ known: true, confidence: 'low' });
  });

  it('an unknown deadline with a future election', () => {
    expect(
      nextElectionDeadline(
        [
          { electionDate: '2027-04-06', filingDeadline: null, deadlineConfidence: null },
          {
            electionDate: '2027-11-02',
            filingDeadline: '2027-08-01',
            deadlineConfidence: 'high',
          },
        ],
        '2027-03-05',
      ),
    ).toEqual({ known: false, confidence: null });
  });

  it('no future election', () => {
    expect(
      nextElectionDeadline(
        [
          { electionDate: '2027-03-01', filingDeadline: '2027-01-04', deadlineConfidence: 'high' },
          { electionDate: '2027-03-04', filingDeadline: null, deadlineConfidence: null },
        ],
        '2027-03-05',
      ),
    ).toEqual({ known: false, confidence: null });
    expect(nextElectionDeadline([], '2027-03-05')).toEqual({ known: false, confidence: null });
  });

  it('a runoff is never the next election', () => {
    expect(
      nextElectionDeadline(
        [
          {
            electionDate: '2027-04-06',
            filingDeadline: null,
            deadlineConfidence: null,
            kind: 'general_runoff',
          },
          {
            electionDate: '2027-11-02',
            filingDeadline: '2027-08-01',
            deadlineConfidence: 'high',
            kind: 'general',
          },
        ],
        '2027-03-05',
      ),
    ).toEqual({ known: true, confidence: 'high' });
  });

  it('equal dates and deadlines take the lower confidence, whatever the order', () => {
    const a = {
      electionDate: '2027-05-04',
      filingDeadline: '2027-03-04',
      deadlineConfidence: 'high',
    } as const;
    const b = { ...a, deadlineConfidence: 'low' } as const;
    expect(nextElectionDeadline([a, b], '2027-03-01')).toEqual({ known: true, confidence: 'low' });
    expect(nextElectionDeadline([b, a], '2027-03-01')).toEqual({ known: true, confidence: 'low' });
  });
});

describe('isSeatCountKnown', () => {
  it('returns false for placeholders and offices with seat_count_known false', () => {
    expect(isSeatCountKnown({ placeholder: true })).toBe(false);
    expect(isSeatCountKnown({ placeholder: false, seat_count_known: false })).toBe(false);
    expect(isSeatCountKnown({ placeholder: false, seat_count_known: true })).toBe(true);
    expect(isSeatCountKnown({ placeholder: false })).toBe(true);
  });
});
