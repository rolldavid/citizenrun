import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BExecutiveActionSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { currentMembersOf, executiveMeasures, sponsoredOnly } from './select-sponsored.ts';
import type { SponsorLink } from './select-sponsored.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'select-sponsored');

/** The fixture executive output's rows, each checked as a bundle row. */
function executiveRows() {
  const text = readFileSync(join(FIXTURES, 'zz-executive-actions.json'), 'utf8');
  return z.array(BExecutiveActionSchema).parse(JSON.parse(text) as unknown);
}

const WINDOW = '2023-01-03';
const MEMBER = 'bioguide:Z900001';
const SENATOR = 'bioguide:Z900004';
const FORMER = 'bioguide:Z900003';
const MEMBERS = new Map([
  [MEMBER, 'us-house'],
  [SENATOR, 'us-senate'],
]);

const bill = (n: number) => `congress:119:hr:${String(n)}`;
const primary = (n: number, person: string): SponsorLink => ({
  measure_key: bill(n),
  person_key: person,
  role: 'primary',
});
const co = (n: number, person: string): SponsorLink => ({
  measure_key: bill(n),
  person_key: person,
  role: 'co',
});

function select(
  measures: readonly { n: number; on: string | null }[],
  sponsors: readonly SponsorLink[],
  voted: readonly number[] = [],
) {
  return sponsoredOnly({
    measures: measures.map((m) => ({ measureKey: bill(m.n), introducedOn: m.on })),
    rollCallMeasureKeys: new Set(voted.map(bill)),
    sponsors,
    currentMembers: MEMBERS,
    windowFrom: WINDOW,
  });
}

describe('rule 6: sponsored-only measures', () => {
  it("a current member's unvoted bill of the window is selected under the sponsor's body", () => {
    expect(select([{ n: 1, on: '2025-02-01' }], [primary(1, MEMBER)])).toEqual([
      { measureKey: bill(1), bodyKey: 'us-house', reason: 'sponsorship' },
    ]);
  });

  it('a bill with a roll call is not sponsorship', () => {
    expect(select([{ n: 1, on: '2025-02-01' }], [primary(1, MEMBER)], [1])).toEqual([]);
  });

  it('a bill introduced before the window is not selected', () => {
    expect(select([{ n: 1, on: '2023-01-02' }], [primary(1, MEMBER)])).toEqual([]);
    // The window's first day is in it.
    expect(select([{ n: 1, on: WINDOW }], [primary(1, MEMBER)])).toHaveLength(1);
  });

  it('a bill with no introduction day is not selected', () => {
    expect(select([{ n: 1, on: null }], [primary(1, MEMBER)])).toEqual([]);
  });

  it('a cosponsor alone selects nothing', () => {
    expect(select([{ n: 1, on: '2025-02-01' }], [co(1, MEMBER)])).toEqual([]);
    // A current cosponsor beside a former primary sponsor does not select it either.
    expect(select([{ n: 1, on: '2025-02-01' }], [primary(1, FORMER), co(1, MEMBER)])).toEqual([]);
  });

  it("a former member's bill is not selected", () => {
    expect(select([{ n: 1, on: '2025-02-01' }], [primary(1, FORMER)])).toEqual([]);
  });

  it('two current primary sponsors: the first in person-key order gives the body', () => {
    const out = select([{ n: 1, on: '2025-02-01' }], [primary(1, SENATOR), primary(1, MEMBER)]);
    expect(out).toEqual([{ measureKey: bill(1), bodyKey: 'us-house', reason: 'sponsorship' }]);
  });

  it('each measure once, by key', () => {
    const out = select(
      [
        { n: 3, on: '2025-02-01' },
        { n: 2, on: '2025-02-01' },
        { n: 3, on: '2025-02-01' },
      ],
      [primary(2, MEMBER), primary(3, MEMBER)],
    );
    expect(out.map((row) => row.measureKey)).toEqual([bill(2), bill(3)]);
  });
});

describe('rule 7: executive-action measures', () => {
  it("an executive measure is selected with versionHint 'enrolled' when the source lists an enrolled version", () => {
    expect(executiveMeasures({ rows: executiveRows() }, 'US')).toEqual([
      { measureKey: 'congress:119:hr:9101', reason: 'executive', versionHint: 'enrolled' },
      // A veto and its override: one measure, no enrolled text listed.
      { measureKey: 'congress:119:s:9102', reason: 'executive', versionHint: 'newest' },
    ]);
  });

  it("a state's bill is its own scope's, at the dump's one text; an order names no measure", () => {
    expect(executiveMeasures({ rows: executiveRows() }, 'NC')).toEqual([
      {
        measureKey: 'openstates:ocd-bill/00000000-0000-4000-8000-0000000000b1',
        reason: 'executive',
        versionHint: 'newest',
      },
    ]);
    expect(executiveMeasures({ rows: executiveRows() }, 'TX')).toEqual([]);
  });
});

describe('current members', () => {
  it("each body's current holders, a person in two bodies keeping the first", () => {
    const seen: unknown[] = [];
    const facts = {
      currentOffices(body: {
        officeTypeIds: readonly string[];
        state: string | null;
        jurisdiction?: string | null;
      }) {
        seen.push(body);
        return body.officeTypeIds.includes('us-house')
          ? new Map([[MEMBER, 'us-house-zz-01']])
          : new Map([
              [SENATOR, 'us-senate-zz-1'],
              [MEMBER, 'us-senate-zz-2'],
            ]);
      },
    };
    const bodies = [
      { key: 'us-house', office_type_ids: ['us-house'], state: null, jurisdiction: null },
      { key: 'us-senate', office_type_ids: ['us-senate'], state: null, jurisdiction: null },
    ];
    expect([...currentMembersOf(facts, bodies)]).toEqual([
      [MEMBER, 'us-house'],
      [SENATOR, 'us-senate'],
    ]);
    expect(seen).toEqual([
      { officeTypeIds: ['us-house'], state: null, jurisdiction: null },
      { officeTypeIds: ['us-senate'], state: null, jurisdiction: null },
    ]);
  });
});
