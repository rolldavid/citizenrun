import { describe, expect, it } from 'vitest';
import { BOfficeholderSchema, PhotoRecordSchema } from '@citizenrun/shared';
import { assemble } from './assemble.ts';
import { mayorAssignments } from './mayor-assignments.ts';
import { holder, person, office, proof, stageMeta, stateInputs } from './testing/rows.ts';

const today = '2026-12-21';
const key = 'zz-fixture-mayor';
const single = office(key, { office_type_id: 'mayor', seats: 1, placeholder: false });
const os = person('openstates:fixture-mayor', { party: 'democratic' });
const local = person('wikidata:Q1', { name: 'FIXTURE  PERSON' });
const termProof = proof({
  source_url: 'https://example.test/municipalities',
  quote: 'end_date 2027-01-01',
  checked_at: '2026-11-15T00:00:00.000Z',
});
const localProof = proof({
  source_url: 'https://example.test/official',
  quote: 'Fixture Person, Mayor',
  checked_at: '2026-12-15T00:00:00.000Z',
});
const sinceProof = proof({ ...localProof, quote: 'Started 2024-04-10' });
const term = holder(key, os.source_key, {
  term_end: '2027-01-01',
  field_meta: { term_end: termProof },
});
const source = holder(key, local.source_key, {
  since: '2024-04-10',
  source_key: key + '|' + local.source_key + '|2024-04-10',
  field_meta: { person: localProof, since: sinceProof },
});
const config = {
  offices: [single],
  officeholders: [source, term],
  people: [os, local],
  referenced: new Set<string>(),
  today,
};

const photo = PhotoRecordSchema.parse({
  asset: '../../assets/photos/' + 'a'.repeat(64) + '.jpg',
  width: 200,
  height: 200,
  source_url: 'https://example.test/photo',
  author: 'Fixture Photographer',
  license: 'CC0-1.0',
  license_url: 'https://creativecommons.org/publicdomain/zero/1.0/',
  credit_text: 'Fixture',
  modified: false,
  retrieved_at: '2026-12-15T00:00:00.000Z',
});

describe('single-seat mayor assignments', () => {
  it('makes one person and one row of a mayor whom two sources name', () => {
    const input = {
      states: [
        {
          ...stateInputs({
            expand: { offices: [single] },
            people: { people: [os], officeholders: [term] },
          }),
          local: {
            meta: stageMeta('s09-local'),
            people: [local],
            officeholders: [source],
            person_aliases: [],
            facts: [],
            assets: [],
          },
        },
      ],
      missing: [],
      zipCentroids: [],
      zipMeta: null,
      givenNameAliases: [],
      givenNameMeta: null,
      listingWebsites: new Map<string, number>(),
      boundarySources: [],
    };
    const [state] = assemble(input, today).states;
    expect(state?.rows.people).toEqual([os]);
    expect(state?.origins.has('people|' + local.source_key)).toBe(false);
    const expected = BOfficeholderSchema.parse({
      ...term,
      since: source.since,
      field_meta: { ...term.field_meta, ...source.field_meta },
    });
    expect(state?.rows.officeholders).toEqual([expected]);
    expect(state?.counts['mayor_assignment_confirmed']).toBe(1);
    expect(state?.origins.has('officeholders|' + source.source_key)).toBe(false);
    expect(assemble(input).states[0]?.rows.officeholders).toHaveLength(2);
    expect(mayorAssignments({ ...config, officeholders: [expected] }).omitted.size).toBe(0);
  });

  it('joins a mayor whose first day comes from the certified vote', () => {
    const p = person('result:' + key + ':fixture person');
    const started = proof({
      ...localProof,
      derived: { rule: 'result_winner', inputs: [key + '|2026-11-03|general|'] },
    });
    const listed = holder(key, p.source_key, {
      since: '2026-12-01',
      field_meta: { person: localProof, since: started },
    });
    const join = (row: typeof listed) =>
      mayorAssignments({ ...config, people: [os, p], officeholders: [term, row] }).rows;
    expect(join(listed)).toEqual([
      { ...term, since: '2026-12-01', field_meta: { ...term.field_meta, ...listed.field_meta } },
    ]);
    // A holder made from the vote alone is no second listing.
    expect(join({ ...listed, field_meta: { person: started, since: started } })).toHaveLength(2);
  });

  it('supports an office-scoped roster, preserving a prior ended term', () => {
    const p = person('roster:' + key + ':fixture person');
    const previous = holder(key, 'openstates:fixture-previous', { until: '2024-01-20' });
    const roster = holder(key, p.source_key, { field_meta: { person: localProof } });
    const out = mayorAssignments({
      ...config,
      people: [os, p],
      officeholders: [previous, term, roster],
    });
    expect(out.rows).toEqual([
      previous,
      { ...term, field_meta: { ...term.field_meta, person: localProof } },
    ]);
  });

  it('leaves homonyms, conflicting identities, ambiguous offices and unrelated records alone', () => {
    for (const cfg of [
      { people: [os] },
      { people: [os, { ...local, name: 'Fixture Person Jr.', suffix: 'Jr.' }] },
      { people: [os, { ...local, name: 'Other Person', first_name: 'Other' }] },
      { people: [os, { ...local, name: 'Fixture Persons', last_name: 'Persons' }] },
      {
        people: [
          { ...os, name: 'Fixture A. Person', middle_name: 'A.' },
          { ...local, name: 'Fixture B. Person', middle_name: 'B.' },
        ],
      },
      { people: [os, { ...local, party: 'republican' as const }] },
      {
        people: [os, { ...local, suffix: 'Jr.' }],
        officeholders: [source, term, { ...term, person_key: 'other' }],
      },
      {
        people: [
          { ...os, middle_name: 'Q' },
          { ...local, middle_name: 'C' },
        ],
      },
      { offices: [{ ...single, seats: 2 }] },
      { offices: [{ ...single, placeholder: true }] },
      { offices: [{ ...single, office_type_id: 'city-council' }] },
      { referenced: new Set([source.source_key]) },
      { today: '2027-01-02' },
      { today: '2026-10-01' },
      { officeholders: [term, source, source] },
      { officeholders: [term, { ...source, office_key: 'zz-other' }] },
      { officeholders: [term, { ...source, seat_label: 'District 1' }] },
      { officeholders: [term, { ...source, term_end: '2027-01-15' }] },
      { officeholders: [term, { ...source, not_running: true }] },
      { officeholders: [term, { ...source, cash_on_hand_cents: 100 }] },
      { officeholders: [term, { ...source, field_meta: {} }] },
      {
        officeholders: [
          term,
          {
            ...source,
            field_meta: {
              ...source.field_meta,
              person: {
                ...localProof,
                derived: { rule: 'result_winner' as const, inputs: ['fixture'] },
              },
            },
          },
        ],
      },
      {
        officeholders: [
          { ...term, since: '2023-01-01', field_meta: { ...term.field_meta, since: sinceProof } },
          source,
        ],
      },
      {
        officeholders: [
          { ...term, field_meta: { ...term.field_meta, person: localProof } },
          source,
        ],
      },
      { officeholders: [{ ...term, term_end: null }, source] },
    ]) {
      const input = { ...config, ...cfg };
      expect(mayorAssignments(input).rows).toEqual(input.officeholders);
    }
  });

  it('keeps the photo, the spelling and the first day of a second source', () => {
    const started = {
      ...term,
      since: '2024-04-10',
      field_meta: {
        ...term.field_meta,
        since: proof({ ...termProof, quote: 'start_date 2024-04-10' }),
      },
    };
    for (const [first, second] of [
      ['Fixture Person', 'Fixture Q. Person'],
      ['Robert Person', 'Bob Person'],
      ['Fixture Q. Person', 'Fixture Person'],
    ] as const) {
      const a = { ...os, name: first },
        b = { ...local, name: second, photo, website: 'https://example.test/mayor' };
      const out = mayorAssignments({ ...config, people: [a, b], officeholders: [source, started] });
      expect(out.rows).toEqual([
        { ...started, field_meta: { ...started.field_meta, person: localProof } },
      ]);
      expect(out.people).toEqual([{ ...a, photo, website: 'https://example.test/mayor' }]);
      expect(out.aliases).toEqual([
        { source_key: os.source_key + '|' + second, person_key: os.source_key, alias: second },
      ]);
      expect([...out.joined]).toEqual([[local.source_key, os.source_key]]);
    }
  });

  it('joins a former Congress member mayor (bioguide key) with Wikidata into one person', () => {
    const congress = person('bioguide:F000001', { name: 'Fixture Person', party: 'democratic' });
    const congressTerm = holder(key, congress.source_key, {
      term_end: '2028-12-31',
      field_meta: { term_end: proof({ ...termProof, quote: 'end_date 2028-12-31' }) },
    });
    const out = mayorAssignments({
      ...config,
      people: [congress, { ...local, photo }],
      officeholders: [congressTerm, source],
    });
    expect(out.people).toEqual([{ ...congress, photo }]);
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]?.person_key).toBe('bioguide:F000001');
  });

  it('joins a mayor whose term has ended with the day the second source says they left', () => {
    const ended = {
      ...term,
      since: '2024-04-10',
      term_end: null,
      term_ended_on: '2026-12-11',
      field_meta: {
        since: proof({ ...termProof, quote: 'start_date 2024-04-10' }),
        term_ended_on: termProof,
      },
    };
    const left = { ...source, until: '2026-12-14' };
    const out = mayorAssignments({ ...config, officeholders: [ended, left] });
    expect(out.rows).toEqual([
      { ...left, person_key: os.source_key, source_key: key + '|' + os.source_key + '|2024-04-10' },
    ]);
    expect(out.people).toEqual([os]);
    // A person of the same name whose first day follows that end can be a child or a second term.
    const next = {
      ...source,
      since: '2026-12-14',
      source_key: key + '|' + local.source_key + '|2026-12-14',
    };
    const both = mayorAssignments({ ...config, officeholders: [ended, next] });
    expect(both.rows).toHaveLength(2);
    expect(both.people).toHaveLength(2);
    expect(both.kept).toEqual([{ office: key, reason: 'ended' }]);
  });

  it('never joins one name on two offices', () => {
    const other = office('zz-fixture-council', { office_type_id: 'city-council', seats: 1 });
    const seat = { ...source, office_key: other.source_key };
    const out = mayorAssignments({
      ...config,
      offices: [single, other],
      officeholders: [term, seat],
    });
    expect(out.rows).toHaveLength(2);
    expect(out.people).toEqual([os, local]);
  });

  it('holds back a conflicting second mayor without deleting the person or past rows', () => {
    const incumbent = person('openstates:fixture-incumbent', { name: 'Alex Morgan' });
    const rival = person('wikidata:Q902', { name: 'Jordan Brooks' });
    const farEndTerm = holder(key, incumbent.source_key, {
      term_end: '2029-12-31',
      field_meta: { term_end: proof({ ...termProof, quote: 'end_date 2029-12-31' }) },
    });
    const rivalCurrent = holder(key, rival.source_key, {
      since: '2022-01-01',
      source_key: `${key}|${rival.source_key}|2022-01-01`,
      field_meta: { person: localProof, since: sinceProof },
    });
    const rivalPast = holder(key, rival.source_key, {
      since: '2018-01-01',
      until: '2021-12-31',
      source_key: `${key}|${rival.source_key}|2018-01-01`,
      field_meta: { person: localProof },
    });
    const out = mayorAssignments({
      offices: [single],
      officeholders: [farEndTerm, rivalCurrent, rivalPast],
      people: [incumbent, rival],
      referenced: new Set<string>(),
      today,
    });
    // Open States row stays; Wikidata current row is withheld; person and past term stay intact.
    expect(out.rows).toEqual([farEndTerm, rivalPast]);
    expect(out.people).toEqual([incumbent, rival]);
    expect(out.withheld).toEqual([{ office: key, row: rivalCurrent.source_key }]);

    // When Open States term has ended (held window), incoming different mayor from Wikidata stays.
    const endedIncumbent = holder(key, incumbent.source_key, {
      since: '2022-12-12',
      term_end: null,
      term_ended_on: '2026-12-11',
      field_meta: { term_ended_on: termProof },
    });
    const incoming = holder(key, rival.source_key, {
      since: '2026-12-14',
      source_key: `${key}|${rival.source_key}|2026-12-14`,
      field_meta: { person: localProof, since: sinceProof },
    });
    const afterHandover = mayorAssignments({
      offices: [single],
      officeholders: [endedIncumbent, incoming],
      people: [incumbent, rival],
      referenced: new Set<string>(),
      today,
    });
    expect(afterHandover.rows).toEqual([incoming]);
    expect(afterHandover.people).toEqual([incumbent, rival]);
    expect(afterHandover.withheld).toEqual([{ office: key, row: endedIncumbent.source_key }]);

    // When both sources carry proven first days, the later starter stays.
    const earlierOs = holder(key, incumbent.source_key, {
      since: '2022-01-01',
      term_end: '2026-12-31',
      field_meta: {
        term_end: termProof,
        since: proof({ ...termProof, quote: 'start_date 2022-01-01' }),
      },
    });
    const laterLocal = holder(key, rival.source_key, {
      since: '2026-12-14',
      source_key: `${key}|${rival.source_key}|2026-12-14`,
      field_meta: { person: localProof, since: sinceProof },
    });
    const byLaterStart = mayorAssignments({
      offices: [single],
      officeholders: [earlierOs, laterLocal],
      people: [incumbent, rival],
      referenced: new Set<string>(),
      today,
    });
    expect(byLaterStart.rows).toEqual([laterLocal]);
    expect(byLaterStart.people).toEqual([incumbent, rival]);
  });

  it('refuses to join an undated Wikidata pair within 60 days of term end', () => {
    const undatedWd = holder(key, local.source_key, {
      since: null,
      source_key: `${key}|${local.source_key}|`,
      field_meta: { person: localProof },
    });
    const out = mayorAssignments({
      ...config,
      officeholders: [term, undatedWd],
    });
    expect(out.rows).toHaveLength(2);
    expect(out.people).toHaveLength(2);
    expect(out.kept).toEqual([{ office: key, reason: 'days_apart' }]);
  });
});

describe('namesake safety cases (16 synthetic scenarios)', () => {
  const day = '2026-12-27';
  const officeKey = 'zz-cedar-city-mayor';
  const mayorOffice = office(officeKey, {
    office_type_id: 'mayor',
    seats: 1,
    placeholder: false,
  });
  const osEndProof = proof({
    source_url: 'https://example.test/municipalities',
    quote: 'end_date 2027-05-17',
    checked_at: '2026-12-20T00:00:00.000Z',
  });
  const wdPersonProof = proof({
    source_url: 'https://example.test/wikidata/Q1',
    quote: 'Q1: position held Q99',
    checked_at: '2026-12-20T00:00:00.000Z',
  });
  const wdSinceProof = (d: string) =>
    proof({
      source_url: 'https://example.test/wikidata/Q1',
      quote: `start time ${d}`,
      checked_at: '2026-12-20T00:00:00.000Z',
    });

  type RoleSpec = {
    readonly startDate?: string | null;
    readonly endDate: string;
    readonly ended?: boolean;
  };
  type WdSpec = {
    readonly name: string;
    readonly start: string | null;
    readonly end?: string | null;
    readonly qid?: string;
  };

  function runScenario(osName: string, role: RoleSpec, wdRows: readonly WdSpec[]) {
    const osPerson = person('openstates:fixture-cedar', { name: osName });
    const osRow = role.ended
      ? holder(officeKey, osPerson.source_key, {
          since: role.startDate ?? null,
          term_end: null,
          term_ended_on: role.endDate,
          field_meta: {
            ...(role.startDate
              ? { since: proof({ ...osEndProof, quote: `start_date ${role.startDate}` }) }
              : {}),
            term_ended_on: proof({ ...osEndProof, quote: `end_date ${role.endDate}` }),
          },
        })
      : holder(officeKey, osPerson.source_key, {
          since: role.startDate ?? null,
          term_end: role.endDate,
          field_meta: {
            ...(role.startDate
              ? { since: proof({ ...osEndProof, quote: `start_date ${role.startDate}` }) }
              : {}),
            term_end: proof({ ...osEndProof, quote: `end_date ${role.endDate}` }),
          },
        });
    const wdPeopleMap = new Map<string, ReturnType<typeof person>>();
    const wdHolders = wdRows.map((spec) => {
      const qid = spec.qid ?? 'Q1';
      const pKey = `wikidata:${qid}`;
      if (!wdPeopleMap.has(pKey)) {
        wdPeopleMap.set(pKey, person(pKey, { name: spec.name }));
      }
      return holder(officeKey, pKey, {
        since: spec.start,
        until: spec.end ?? null,
        source_key: `${officeKey}|${pKey}|${spec.start ?? ''}`,
        field_meta: {
          person: wdPersonProof,
          ...(spec.start !== null ? { since: wdSinceProof(spec.start) } : {}),
        },
      });
    });
    const [state] = assemble(
      {
        states: [
          {
            ...stateInputs({
              expand: { offices: [mayorOffice] },
              people: { people: [osPerson], officeholders: [osRow] },
            }),
            local: {
              meta: stageMeta('s09-local'),
              people: [...wdPeopleMap.values()],
              officeholders: wdHolders,
              person_aliases: [],
              facts: [],
              assets: [],
            },
          },
        ],
        missing: [],
        zipCentroids: [],
        zipMeta: null,
        givenNameAliases: [],
        givenNameMeta: null,
        listingWebsites: new Map<string, number>(),
        boundarySources: [],
      },
      day,
    ).states;
    if (state === undefined) throw new Error('expected assembled state');
    const holderKeys = state.rows.officeholders.map((h) => h.source_key);
    expect(new Set(holderKeys).size).toBe(holderKeys.length);
    const peopleKeys = new Set(state.rows.people.map((p) => p.source_key));
    expect(state.rows.officeholders.every((h) => peopleKeys.has(h.person_key))).toBe(true);
    return state;
  }

  const E27: RoleSpec = { endDate: '2027-05-17' };
  const CUR: RoleSpec = { startDate: '2023-05-15', endDate: '2027-05-17' };
  const ENDED: RoleSpec = { startDate: '2022-12-12', endDate: '2026-12-14', ended: true };

  it.each([
    [
      'A1 father ended 2026-12-14, child starts same day',
      'Robin Fixture',
      ENDED,
      [{ name: 'Robin Fixture', start: '2026-12-14' }],
      2,
    ],
    [
      'A2 father ended 2026-12-14, child starts day before',
      'Robin Fixture',
      ENDED,
      [{ name: 'Robin Fixture', start: '2026-12-13' }],
      2,
    ],
    [
      'A3 child ended 2026-12-14, Wikidata parent since 1994 without end',
      'Robin Fixture',
      ENDED,
      [{ name: 'Robin Fixture', start: '1994-12-12' }],
      2,
    ],
    [
      'A4 control: A1 with start one day later',
      'Robin Fixture',
      ENDED,
      [{ name: 'Robin Fixture', start: '2026-12-15' }],
      2,
    ],
    [
      'B1 current without first day vs parent since 1994 without end',
      'Robin Fixture',
      E27,
      [{ name: 'Robin Fixture', start: '1994-05-15' }],
      2,
    ],
    [
      'B2 current with first day vs undated Wikidata record',
      'Robin Fixture',
      CUR,
      [{ name: 'Robin Fixture', start: null }],
      2,
    ],
    [
      'B3 past parent 2010-2018 and current child in both sources',
      'Robin Fixture',
      CUR,
      [
        { name: 'Robin Fixture', start: '2010-05-15', end: '2018-05-15', qid: 'Q2' },
        { name: 'Robin Fixture', start: '2023-05-15', end: null, qid: 'Q1' },
      ],
      2,
    ],
    [
      'C1 two full middle names sharing initial (Andrew vs Alan), no OS first day',
      'Robin Andrew Fixture',
      E27,
      [{ name: 'Robin Alan Fixture', start: '2023-05-15' }],
      2,
    ],
    [
      'C2 two full middle names sharing initial (Andrew vs Alan), with OS first day',
      'Robin Andrew Fixture',
      CUR,
      [{ name: 'Robin Alan Fixture', start: '2023-05-15' }],
      2,
    ],
    [
      'C3 bare first initial against full first name (J. vs Jane)',
      'J. Fixture',
      E27,
      [{ name: 'Jane Fixture', start: '2023-05-15' }],
      2,
    ],
    [
      'C4 Christopher vs Christine',
      'Christopher Fixture',
      E27,
      [{ name: 'Christine Fixture', start: '2023-05-15' }],
      2,
    ],
    [
      'C5 Alexander vs Alexandra',
      'Alexander Fixture',
      E27,
      [{ name: 'Alexandra Fixture', start: '2023-05-15' }],
      2,
    ],
    [
      'C6 Pat and Patricia (known short form)',
      'Pat Fixture',
      E27,
      [{ name: 'Patricia Fixture', start: '2023-05-15' }],
      1,
    ],
    [
      'D1 one person with prior term and current term in Wikidata',
      'Robin Fixture',
      CUR,
      [
        { name: 'Robin Fixture', start: '2019-05-15', end: '2023-05-15', qid: 'Q1' },
        { name: 'Robin Fixture', start: '2023-05-15', end: null, qid: 'Q1' },
      ],
      1,
    ],
    [
      'D3 two surnames with and without hyphen',
      'Robin Doe-Fixture',
      CUR,
      [{ name: 'Robin Doe Fixture', start: '2023-05-15' }],
      1,
    ],
  ] as const)('%s -> %d people', (_label, osName, role, wdRows, expectedPeople) => {
    const state = runScenario(osName, role, wdRows);
    expect(state.rows.people).toHaveLength(expectedPeople);
  });

  it('D2 re-elected person with two first days 4 years apart is reported, never wrongly merged', () => {
    const state = runScenario('Robin Fixture', CUR, [
      { name: 'Robin Fixture', start: '2019-05-15' },
    ]);
    expect(state.rows.people).toHaveLength(2);
    expect(state.counts['mayor_two_holders_days_apart']).toBe(1);
    expect(state.counts['double_sameSeat']).toBe(1);
  });

  it('joins mayors when stage 10 adds derived term_end or agreeing derived not_running/term_limited flags', () => {
    const derivedTermEnd = proof({
      source_url: 'https://example.test/results',
      quote: 'Fixture Person won',
      checked_at: '2026-12-15T00:00:00.000Z',
      derived: { rule: 'result_winner', inputs: [`${key}|2025-11-04|general|`] },
    });
    const derivedNotRunning = proof({
      source_url: 'https://example.test/filings',
      quote: null,
      checked_at: '2026-12-15T00:00:00.000Z',
      derived: { rule: 'no_filing_after_close', inputs: [`${key}|2027-02-23|general|`] },
    });
    const osWithDerived = holder(key, os.source_key, {
      since: '2024-04-10',
      term_end: '2028-01-01',
      not_running: false,
      field_meta: {
        since: proof({ ...termProof, quote: 'start_date 2024-04-10' }),
        term_end: derivedTermEnd,
        not_running: derivedNotRunning,
      },
    });
    const localWithDerived = holder(key, local.source_key, {
      since: '2024-04-10',
      term_end: '2028-01-01',
      not_running: false,
      source_key: `${key}|${local.source_key}|2024-04-10`,
      field_meta: {
        person: localProof,
        since: sinceProof,
        term_end: derivedTermEnd,
        not_running: derivedNotRunning,
      },
    });
    const out = mayorAssignments({
      ...config,
      officeholders: [osWithDerived, localWithDerived],
    });
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]?.person_key).toBe(os.source_key);
    expect(out.rows[0]?.not_running).toBe(false);
    expect(out.people).toEqual([os]);

    // Conflicting derived not_running flags stay separate rather than silently picking one.
    const conflictOut = mayorAssignments({
      ...config,
      officeholders: [osWithDerived, { ...localWithDerived, not_running: true }],
    });
    expect(conflictOut.rows).toHaveLength(2);
    expect(conflictOut.kept).toEqual([{ office: key, reason: 'other_facts' }]);
  });

  it('merges canonical plus multiple distinct local sources and local-only pairs for the same mayor', () => {
    const rosterPerson = person(`roster:${key}:fixture person`, { name: 'Fixture Person' });
    const rosterRow = holder(key, rosterPerson.source_key, {
      since: '2024-04-10',
      source_key: `${key}|${rosterPerson.source_key}|2024-04-10`,
      field_meta: { person: localProof, since: sinceProof },
    });
    const threeWay = mayorAssignments({
      ...config,
      people: [os, local, rosterPerson],
      officeholders: [term, source, rosterRow],
    });
    expect(threeWay.rows).toHaveLength(1);
    expect(threeWay.rows[0]?.person_key).toBe(os.source_key);
    expect(threeWay.people).toEqual([os]);

    // Without an Open States row, matching wikidata + roster rows merge into the wikidata identity.
    const localOnly = mayorAssignments({
      ...config,
      people: [local, rosterPerson],
      officeholders: [source, rosterRow],
    });
    expect(localOnly.rows).toHaveLength(1);
    expect(localOnly.rows[0]?.person_key).toBe(local.source_key);
    expect(localOnly.people).toEqual([local]);

    // When one local row flips into a bare-year term-end hold (`term_ended_on`), two local rows
    // naming the same mayor still merge instead of triggering a duplicate sameSeat count.
    const endedRosterRow = holder(key, rosterPerson.source_key, {
      since: '2024-04-10',
      term_end: null,
      term_ended_on: '2026-12-31',
      source_key: `${key}|${rosterPerson.source_key}|2024-04-10`,
      field_meta: {
        person: localProof,
        since: sinceProof,
        term_ended_on: proof({ ...localProof, quote: 'Term ends 2026' }),
      },
    });
    const localWithHold = mayorAssignments({
      ...config,
      today: '2027-01-02',
      people: [local, rosterPerson],
      officeholders: [source, endedRosterRow],
    });
    expect(localWithHold.rows).toHaveLength(1);
    expect(localWithHold.rows[0]?.person_key).toBe(local.source_key);
    expect(localWithHold.rows[0]?.term_ended_on).toBe('2026-12-31');

    // If the active row proves a continuing term beyond `term_ended_on`, the hold clears.
    const continuingLocal = holder(key, local.source_key, {
      since: '2024-04-10',
      term_end: '2028-12-31',
      source_key: `${key}|${local.source_key}|2024-04-10`,
      field_meta: {
        person: localProof,
        since: sinceProof,
        term_end: proof({ ...localProof, quote: 'Term ends 2028-12-31' }),
      },
    });
    const localReelected = mayorAssignments({
      ...config,
      today: '2027-01-02',
      people: [local, rosterPerson],
      officeholders: [continuingLocal, endedRosterRow],
    });
    expect(localReelected.rows).toHaveLength(1);
    expect(localReelected.rows[0]?.term_ended_on ?? null).toBeNull();
  });

  it('merges local-only pairs when term_ended_on uses result_cycle or a result: row uses result_winner', () => {
    // Jan 1/2 rollover: `recordExpiredUnknownHolders` stamps `term_ended_on` with `result_cycle`.
    const rosterPerson = person(`roster:${key}:fixture person`, { name: 'Fixture Person' });
    const cycleEndedRoster = holder(key, rosterPerson.source_key, {
      since: '2024-04-10',
      term_end: null,
      term_ended_on: '2026-12-31',
      source_key: `${key}|${rosterPerson.source_key}|2024-04-10`,
      field_meta: {
        person: localProof,
        since: sinceProof,
        term_ended_on: proof({
          ...localProof,
          quote: 'Term ended 2026-12-31; new holder not yet confirmed from certified results',
          derived: { rule: 'result_cycle', inputs: [`${key}|2026-11-03|general|`] },
        }),
      },
    });
    const mergedCycle = mayorAssignments({
      ...config,
      today: '2027-01-02',
      people: [local, rosterPerson],
      officeholders: [source, cycleEndedRoster],
    });
    expect(mergedCycle.rows).toHaveLength(1);
    expect(mergedCycle.rows[0]?.person_key).toBe(local.source_key);
    expect(mergedCycle.rows[0]?.term_ended_on).toBe('2026-12-31');
    expect(mergedCycle.kept).toEqual([]);

    // `s10-derive` `result:` winner paired with a local `roster:` row for the same mayor:
    // merges into the sourced `roster:` identity and inherits `since` from the derived winner.
    const resultPerson = person(`result:${key}:fixture person`, { name: 'Fixture Person' });
    const winnerProof = proof({
      ...localProof,
      derived: { rule: 'result_winner', inputs: [`${key}|2026-11-03|general|`] },
    });
    const rosterRow = holder(key, rosterPerson.source_key, {
      since: null,
      term_end: null,
      source_key: `${key}|${rosterPerson.source_key}|`,
      field_meta: { person: localProof },
    });
    const derivedWinnerRow = holder(key, resultPerson.source_key, {
      since: '2026-12-01',
      term_end: '2030-12-01',
      source_key: `${key}|${resultPerson.source_key}|2026-12-01`,
      field_meta: { person: winnerProof, since: winnerProof, term_end: winnerProof },
    });
    const mergedWinner = mayorAssignments({
      ...config,
      today: '2027-01-02',
      people: [rosterPerson, resultPerson],
      officeholders: [rosterRow, derivedWinnerRow],
    });
    expect(mergedWinner.rows).toHaveLength(1);
    expect(mergedWinner.rows[0]?.person_key).toBe(rosterPerson.source_key);
    expect(mergedWinner.rows[0]?.since).toBe('2026-12-01');
    expect(mergedWinner.rows[0]?.term_end).toBe('2030-12-01');
    expect(mergedWinner.kept).toEqual([]);

    // Local-only rejections are recorded in `kept` for diagnostics.
    const otherPerson = person(`roster:${key}:other person`, { name: 'Other Person' });
    const otherRow = holder(key, otherPerson.source_key, {
      since: '2024-04-10',
      source_key: `${key}|${otherPerson.source_key}|2024-04-10`,
      field_meta: { person: localProof, since: sinceProof },
    });
    const rejectedLocal = mayorAssignments({
      ...config,
      today: '2027-01-02',
      people: [local, otherPerson],
      officeholders: [source, otherRow],
    });
    expect(rejectedLocal.rows).toHaveLength(2);
    expect(rejectedLocal.kept).toEqual([{ office: key, reason: 'other_name' }]);
  });

  it('preserves a previously accepted local mayor key over higher-ranked newly arrived local keys', () => {
    const rosterPerson = person(`roster:${key}:fixture person`, { name: 'Fixture Person' });
    const resultPerson = person(`result:${key}:fixture person`, { name: 'Fixture Person' });
    const wikidataPerson = person('wikidata:Q1', {
      name: 'Fixture Person',
      photo,
      website: 'https://example.test/mayor',
    });
    const winnerProof = proof({
      ...localProof,
      derived: { rule: 'result_winner', inputs: [`${key}|2026-11-03|general|`] },
    });
    const rosterRow = holder(key, rosterPerson.source_key, {
      since: '2026-12-01',
      term_end: '2030-12-01',
      source_key: `${key}|${rosterPerson.source_key}|2026-12-01`,
      field_meta: {
        person: localProof,
        since: proof({ ...localProof, quote: 'Started 2026-12-01' }),
        term_end: proof({ ...localProof, quote: 'Ends 2030-12-01' }),
      },
    });
    const resultRow = holder(key, resultPerson.source_key, {
      since: '2026-12-01',
      term_end: '2030-12-01',
      source_key: `${key}|${resultPerson.source_key}|2026-12-01`,
      field_meta: { person: winnerProof, since: winnerProof, term_end: winnerProof },
    });
    const wikidataRow = holder(key, wikidataPerson.source_key, {
      since: '2026-12-01',
      source_key: `${key}|${wikidataPerson.source_key}|2026-12-01`,
      field_meta: {
        person: localProof,
        since: proof({ ...localProof, quote: 'Started 2026-12-01' }),
      },
    });

    // 1. Previously active `result:` key survives when a new `roster:` row arrives.
    const keepResult = mayorAssignments({
      ...config,
      today: '2027-01-02',
      people: [rosterPerson, resultPerson],
      officeholders: [rosterRow, resultRow],
      previousMayorKeys: new Set([`${key}|${resultPerson.source_key}`]),
    });
    expect(keepResult.rows).toHaveLength(1);
    expect(keepResult.rows[0]?.person_key).toBe(resultPerson.source_key);
    expect(keepResult.people.map((p) => p.source_key)).toEqual([resultPerson.source_key]);
    expect([...keepResult.joined]).toEqual([[rosterPerson.source_key, resultPerson.source_key]]);

    // 2. Previously active `roster:` key survives when a new `wikidata:` row arrives
    //    (preserving its permanent person ID while still absorbing Wikidata photo/website).
    const keepRosterOverWikidata = mayorAssignments({
      ...config,
      today: '2027-01-02',
      people: [wikidataPerson, rosterPerson],
      officeholders: [wikidataRow, rosterRow],
      previousMayorKeys: new Set([`${key}|${rosterPerson.source_key}`]),
    });
    expect(keepRosterOverWikidata.rows).toHaveLength(1);
    expect(keepRosterOverWikidata.rows[0]?.person_key).toBe(rosterPerson.source_key);
    expect(keepRosterOverWikidata.people).toEqual([
      { ...rosterPerson, photo, website: 'https://example.test/mayor' },
    ]);
    expect([...keepRosterOverWikidata.joined]).toEqual([
      [wikidataPerson.source_key, rosterPerson.source_key],
    ]);

    // 3. Previously active `roster:` key also survives when a new `result:` row arrives.
    const keepRosterOverResult = mayorAssignments({
      ...config,
      today: '2027-01-02',
      people: [rosterPerson, resultPerson],
      officeholders: [rosterRow, resultRow],
      previousMayorKeys: new Set([`${key}|${rosterPerson.source_key}`]),
    });
    expect(keepRosterOverResult.rows).toHaveLength(1);
    expect(keepRosterOverResult.rows[0]?.person_key).toBe(rosterPerson.source_key);
    expect([...keepRosterOverResult.joined]).toEqual([
      [resultPerson.source_key, rosterPerson.source_key],
    ]);

    // 4. When neither key (or both keys, or only another office's key) was previously active,
    //    the deterministic rank (`wikidata > legistar > roster > result`) applies cleanly.
    for (const previousMayorKeys of [
      undefined,
      new Set<string>(),
      new Set([`zz-other-office|${resultPerson.source_key}`]),
      new Set([`${key}|${rosterPerson.source_key}`, `${key}|${resultPerson.source_key}`]),
    ]) {
      const rankedRosterOverResult = mayorAssignments({
        ...config,
        today: '2027-01-02',
        people: [resultPerson, rosterPerson],
        officeholders: [resultRow, rosterRow],
        ...(previousMayorKeys !== undefined ? { previousMayorKeys } : {}),
      });
      expect(rankedRosterOverResult.rows).toHaveLength(1);
      expect(rankedRosterOverResult.rows[0]?.person_key).toBe(rosterPerson.source_key);
    }

    for (const previousMayorKeys of [
      undefined,
      new Set<string>(),
      new Set([`zz-other-office|${rosterPerson.source_key}`]),
      new Set([`${key}|${wikidataPerson.source_key}`, `${key}|${rosterPerson.source_key}`]),
    ]) {
      const rankedWikidataOverRoster = mayorAssignments({
        ...config,
        today: '2027-01-02',
        people: [rosterPerson, wikidataPerson],
        officeholders: [rosterRow, wikidataRow],
        ...(previousMayorKeys !== undefined ? { previousMayorKeys } : {}),
      });
      expect(rankedWikidataOverRoster.rows).toHaveLength(1);
      expect(rankedWikidataOverRoster.rows[0]?.person_key).toBe(wikidataPerson.source_key);
    }

    // 5. Wiring through `assemble(..., { previousMayorKeys })` preserves the live `result:` key.
    const assembled = assemble(
      {
        states: [
          {
            ...stateInputs({
              expand: { offices: [single] },
              people: { people: [resultPerson], officeholders: [resultRow] },
            }),
            local: {
              meta: stageMeta('s09-local'),
              people: [rosterPerson],
              officeholders: [rosterRow],
              person_aliases: [],
              facts: [],
              assets: [],
            },
          },
        ],
        missing: [],
        zipCentroids: [],
        zipMeta: null,
        givenNameAliases: [],
        givenNameMeta: null,
        listingWebsites: new Map<string, number>(),
        boundarySources: [],
      },
      '2027-01-02',
      { previousMayorKeys: new Set([`${key}|${resultPerson.source_key}`]) },
    );
    expect(assembled.states[0]?.rows.officeholders).toHaveLength(1);
    expect(assembled.states[0]?.rows.officeholders[0]?.person_key).toBe(resultPerson.source_key);
  });
});
