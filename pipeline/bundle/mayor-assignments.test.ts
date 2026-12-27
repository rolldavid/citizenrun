import { describe, expect, it } from 'vitest';
import { BOfficeholderSchema } from '@citizenrun/shared';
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

describe('single-seat mayor assignments', () => {
  it('transfers sourced dates and proof to the municipal assignment without rewriting either identity', () => {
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
    expect(state?.rows.people).toEqual([os, local]);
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
      { people: [os, { ...local, name: 'Fixture Q. Person' }] },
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
});
