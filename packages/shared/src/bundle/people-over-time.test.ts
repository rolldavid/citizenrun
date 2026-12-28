import { describe, expect, it } from 'vitest';
import { clearlyAfter } from '../freshness/part-day.ts';
import { bodyOfOffice, congressBeganOn, roleIsOpen, roleStands } from './holder-roles.ts';
import { withoutWrongItems } from './left-out-items.ts';
import { BOfficePastTermSchema, mayBeOneHolder, pastTermKey } from './past-terms.ts';
import {
  BPersonFactSchema,
  factIsPrivate,
  personFactKey,
  tellsPrivateLife,
} from './person-facts.ts';
import { personalFields } from './personal-scan.ts';
import { BOfficeholderSchema } from './schemas.ts';

const AT = '2026-12-26T06:10:00.000Z';
const proof = (quote: string) => ({
  source_url: 'https://example.gov/leaders',
  quote,
  confidence: 'medium',
  checked_at: AT,
});

const speaker = {
  role: 'presiding',
  role_as_written: 'Speaker of the House',
  chosen_by: null,
  since: '2023-10-25',
  until: null,
  pay_annual_cents: 22_350_000,
  field_meta: { role: proof('Speaker'), pay_annual_cents: proof('Speaker 223,500') },
};

const holder = (over: Record<string, unknown> = {}) => ({
  source_key: 'zz-elm-council|list:tess|',
  office_key: 'zz-elm-council',
  person_key: 'list:tess',
  seat_label: null,
  since: '2023-01-09',
  until: null,
  seat_up_next: null,
  term_limited: null,
  not_running: null,
  cash_on_hand_cents: null,
  cash_as_of: null,
  cash_source_url: null,
  ...over,
});

describe('the roles of a holder', () => {
  it('stand on the row, and a row without them reads as before', () => {
    expect(BOfficeholderSchema.parse(holder()).roles).toBeUndefined();
    expect(BOfficeholderSchema.parse(holder({ roles: null })).roles).toBeNull();
    expect(BOfficeholderSchema.parse(holder({ roles: [speaker] })).roles).toEqual([speaker]);
    expect(BOfficeholderSchema.safeParse(holder({ roles: [] })).success).toBe(false);
  });

  it.each([
    ['an unknown role', { role: 'mayor' }],
    ['a role without its proof', { field_meta: { pay_annual_cents: proof('x') } }],
    ['pay without its proof', { field_meta: { role: proof('x') } }],
    ['a proof of pay without pay', { pay_annual_cents: null }],
    ['a proof of another field', { field_meta: { ...speaker.field_meta, person: proof('x') } }],
    ['an end before the start', { until: '2023-09' }],
    ['a day that is none', { since: '2023-02-30' }],
  ])('%s costs the role and never the holder', (_, over) => {
    const wrong = { ...speaker, ...over };
    const { row, leftOut } = withoutWrongItems(
      'officeholders',
      holder({ roles: [wrong, speaker] }),
    );
    expect(leftOut).toEqual({ not_valid: 1 });
    expect(BOfficeholderSchema.parse(row).roles).toEqual([speaker]);
  });

  it('counts a role written twice, one with an address, and one of a holder who has left', () => {
    const home = { ...speaker, role: 'other', chosen_by: 'call 555-867-5309' };
    const twice = withoutWrongItems('officeholders', holder({ roles: [speaker, speaker, home] }));
    expect(twice.leftOut).toEqual({ repeated: 1, personal_data: 1 });
    expect(twice.row.roles).toEqual([speaker]);
    expect(personalFields('officeholders', twice.row)).toEqual([]);

    const left = holder({
      until: '2026-01-05',
      roles: [speaker, { ...speaker, until: '2025-01-03' }],
    });
    const read = withoutWrongItems('officeholders', left);
    expect(read.leftOut).toEqual({ outlived: 1 });
    expect(read.row.roles).toHaveLength(1);
  });

  it('are null when none is right', () => {
    expect(withoutWrongItems('officeholders', holder({ roles: [] })).row.roles).toBeNull();
    expect(withoutWrongItems('officeholders', holder({ roles: ['Speaker'] })).row.roles).toBeNull();
  });

  it('are held from the first day to the last, at the precision of the source', () => {
    const open = (since: string | null, until: string | null) =>
      roleIsOpen({ since, until }, '2027-01-03');
    expect(open('2023-10-25', null)).toBe(true);
    expect(open(null, '2027-01-03')).toBe(true);
    expect(open(null, '2027')).toBe(true);
    expect(open('2027-01', null)).toBe(true);
    expect(open(null, '2027-01-02')).toBe(false);
    expect(open('2027-01-04', null)).toBe(false);
    expect(open(null, '2026')).toBe(false);
  });
});

describe('the roles of Congress', () => {
  it('end with the Congress that gave them', () => {
    expect(congressBeganOn('2026-12-28')).toBe('2025-01-03');
    expect(congressBeganOn('2027-01-02')).toBe('2025-01-03');
    expect(congressBeganOn('2027-01-03')).toBe('2027-01-03');
    const role = BOfficeholderSchema.parse(holder({ roles: [{ ...speaker, since: '2025-01-03' }] }))
      .roles?.[0];
    if (role === undefined) {
      throw new Error('No role.');
    }
    expect(roleStands(role, 'us-house', '2027-01-02')).toBe(true);
    expect(roleStands(role, 'us-house', '2027-01-03')).toBe(false);
    expect(roleStands({ ...role, since: '2027-01-03' }, 'us-house', '2027-01-03')).toBe(true);
    // Without a first day the day it was read decides.
    expect(roleStands({ ...role, since: null }, 'us-senate', '2027-01-02')).toBe(true);
    expect(roleStands({ ...role, since: null }, 'us-senate', '2027-01-03')).toBe(false);
    expect(roleStands(role, 'city-council', '2027-01-03')).toBe(true);
  });

  it('are of one body in every state', () => {
    expect(bodyOfOffice('us-house', 'state:06')).toBe(bodyOfOffice('us-house', 'state:36'));
    expect(bodyOfOffice('city-council', 'a')).not.toBe(bodyOfOffice('city-council', 'b'));
  });
});

const factUrl = 'https://example.test/openstates/ga/legislature/alex-example.yml';
const factOf = (over: Record<string, unknown> = {}) => {
  const fact = {
    subject_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000001',
    kind: 'job' as const,
    values: ['Farmer', 'Insurance agent'],
    issuer: null,
    year: null as number | null,
    stated_by: 'dataset',
    source_url: factUrl,
    quote: 'occupation: Farmer; Insurance agent',
    confidence: 'medium',
    checked_at: AT,
    ...over,
  };
  return {
    source_key: personFactKey(fact.subject_key, fact.kind, fact.year, fact.source_url),
    ...fact,
  };
};

describe('a fact about a person', () => {
  it('has the key of the example of its file', () => {
    expect(factOf().source_key).toBe(
      'openstates:ocd-person/00000000-0000-4000-8000-000000000001|job||a6be99b5f2f01375',
    );
    expect(BPersonFactSchema.safeParse(factOf()).success).toBe(true);
    expect(BPersonFactSchema.safeParse(factOf({ year: 2024 })).success).toBe(true);
  });

  it.each([
    ['no value', { values: [] }],
    ['one value twice', { values: ['Farmer', 'Farmer'] }],
    ['a passage of a page', { values: ['x'.repeat(161)] }],
    ['a kind that is none of the five', { kind: 'religion' }],
    ['a year to come', { year: 2031 }],
    ['no quote', { quote: '' }],
  ])('is refused with %s', (_, over) => {
    expect(BPersonFactSchema.safeParse(factOf(over)).success).toBe(false);
  });

  it.each([
    'Married with two children',
    'Husband, father of three',
    'She and her two young sons',
    'Born in Elm County',
    'date of birth 4 May 1960',
    'Religion: none stated',
    'Member of First Example Church',
    'A native of Ohio',
  ])('never tells a private life: %s', (words) => {
    expect(tellsPrivateLife(words)).toBe(true);
    expect(factIsPrivate({ values: ['Farmer'], issuer: null, quote: words })).toBe(true);
    expect(factIsPrivate({ values: [words], issuer: null, quote: 'x' })).toBe(true);
  });

  it.each([
    'Child psychologist',
    "Nurse, Children's Hospital",
    'Partner, Example & Sons',
    'Pastor',
    'Teacher',
    'Newborn care nurse',
    'State University, 1998',
    'United States Army, two years',
  ])('takes the words of a job, a school and a service: %s', (words) => {
    expect(tellsPrivateLife(words)).toBe(false);
  });
});

const termOf = (over: Record<string, unknown> = {}) => {
  const term = {
    office_key: 'mo-boone-county-sheriff',
    person_key: null as string | null,
    name: 'Alex Example',
    seat_label: null,
    first_listed: '2001' as string | null,
    last_listed: '2003',
    next_listed: '2005' as string | null,
    basis: 'list_editions',
    chosen: null,
    source_url: 'https://example.test/mo-manual-2003-2004.pdf',
    next_source_url: 'https://example.test/mo-manual-2005-2006.pdf' as string | null,
    quote: 'Boone County Sheriff Alex Example (D)',
    checked_at: AT,
    ...over,
  };
  return { source_key: pastTermKey(term.office_key, term.name, term.last_listed), ...term };
};

describe('a past term', () => {
  it('is known to the year, the month or the day', () => {
    expect(termOf().source_key).toBe('mo-boone-county-sheriff|alex-example|2003');
    for (const days of [
      {},
      { first_listed: null },
      { first_listed: '2003-05' },
      { first_listed: '1836', last_listed: '1840-03-04', next_listed: '1840' },
      { next_listed: null, next_source_url: null, basis: 'register' },
    ]) {
      expect(BOfficePastTermSchema.safeParse(termOf(days)).error).toBeUndefined();
    }
  });

  it.each([
    ['a list with none after it', { next_listed: null, next_source_url: null }],
    ['a next list without its address', { next_source_url: null }],
    ['a first day after the last', { first_listed: '2004' }],
    ['a next list before the last', { next_listed: '2002' }],
    ['a term that has not ended', { last_listed: '2027', next_listed: '2028' }],
    ['a name without a letter', { name: '-' }],
    ['another key', { source_key: 'mo-boone-county-sheriff|alex-example|2002' }],
  ])('is refused with %s', (_, over) => {
    expect(BOfficePastTermSchema.safeParse(termOf(over)).success).toBe(false);
  });

  it('is compared at the precision both days have', () => {
    expect(clearlyAfter('2003-05', '2003')).toBe(false);
    expect(clearlyAfter('2004', '2003-05')).toBe(true);
    expect(clearlyAfter('2003-05-02', '2003-05-01')).toBe(true);
  });

  it('is not of somebody who may be the holder today', () => {
    expect(mayBeOneHolder('Alex Example', 'EXAMPLE, ALEX')).toBe(true);
    expect(mayBeOneHolder('Alex Example', 'Alex Q. Example Jr.')).toBe(true);
    expect(mayBeOneHolder('Alex Example Sr.', 'Alex Example Jr.')).toBe(false);
    expect(mayBeOneHolder('Alex A. Example', 'Alex B. Example')).toBe(false);
    expect(mayBeOneHolder('Alex Example', 'Ada Example')).toBe(false);
  });
});
