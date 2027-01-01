import { looksPersonal, personSlug } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { HolderRow } from '../../extract/stage6-files.ts';
import { zzStatewideRef } from '../../__fixtures__/s09/zz-s09.ts';
import { OfficeRefRowSchema } from '../shared/office-ref.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { ROSTER_DATASET, rosterHolders } from './roster.ts';
import type { RosterInput } from './roster.ts';

const COMMISSION = 'zz-fixture-county-board-of-commissioners';
const SENATE = 'zz-state-senate-district-1';

function localRef(slug: string, seats: number): OfficeRefRow {
  return OfficeRefRowSchema.parse({
    ...zzStatewideRef('county-commission', 'county-commission', seats),
    slug,
    identity: `census:990001|${slug}|census:990001`,
    template_key: null,
    jurisdiction_key: 'census:990001',
    jurisdiction_kind: 'county',
    district_key: 'tiger:county:99001',
    partisan: false,
  });
}

const SENATE_REF = OfficeRefRowSchema.parse({
  ...zzStatewideRef('senate', 'state-senate'),
  slug: SENATE,
  identity: `state:ZZ|${SENATE}|tiger:sldu:99001`,
  origin: 's02-known',
  template_key: null,
  district_key: 'tiger:sldu:99001',
});

function row(officeKey: string, name: string, extra: Partial<HolderRow> = {}): HolderRow {
  return {
    office_key: officeKey,
    name,
    unit_sha256: 'a'.repeat(64),
    url: 'https://example.test/zz/roster',
    quote: 'Fixture roster quote.',
    evidence_kind: 'page',
    checked_at: '2026-11-20T00:00:00.000Z',
    ...extra,
  };
}

function input(extra: Partial<RosterInput>): RosterInput {
  return {
    state: 'ZZ',
    holderRows: [],
    officeRefs: [
      localRef(COMMISSION, 3),
      zzStatewideRef('governor', 'governor'),
      zzStatewideRef('treasurer', 'state-treasurer'),
      SENATE_REF,
    ],
    statewideHolders: new Map([
      ['zz-treasurer', [{ personKey: 'wikidata:Q99999002', nameKey: 'fixture treasurer' }]],
    ]),
    photoTerms: [],
    ...extra,
  };
}

describe('rosterHolders', () => {
  it('a hyphenated surname keeps its person key in the first form and confirms a holder (D-1016)', () => {
    const local = rosterHolders(input({ holderRows: [row(COMMISSION, 'Quinna Talvoro-Brisk')] }));
    expect(local.people).toEqual([
      expect.objectContaining({
        source_key: `roster:${COMMISSION}:quinna talvorobrisk`,
        name: 'Quinna Talvoro-Brisk',
        last_name: 'Talvoro-Brisk',
      }),
    ]);
    // The statewide holder's name key splits the hyphen, so the roster's spelling with a space, or
    // with the hyphen, confirms it.
    const statewide = rosterHolders(
      input({
        holderRows: [row('zz-treasurer', 'Quinna Talvoro Brisk')],
        statewideHolders: new Map([
          ['zz-treasurer', [{ personKey: 'wikidata:Q99999002', nameKey: 'quinna talvoro brisk' }]],
        ]),
      }),
    );
    expect(statewide.counts).toMatchObject({ roster_confirmed: 1, roster_mismatch: 0 });
    const hyphenated = rosterHolders(
      input({
        holderRows: [row('zz-treasurer', 'Quinna Talvoro-Brisk')],
        statewideHolders: new Map([
          ['zz-treasurer', [{ personKey: 'wikidata:Q99999002', nameKey: 'quinna talvoro brisk' }]],
        ]),
      }),
    );
    expect(hyphenated.counts).toMatchObject({ roster_confirmed: 1, roster_mismatch: 0 });
  });

  it('local roster names become people and officeholders', () => {
    const out = rosterHolders(
      input({
        holderRows: [
          row(COMMISSION, 'Fixture Ben Birch'),
          row(COMMISSION, 'Fixture Ann Alder'),
          // The same person on a second page is one roster name.
          row(COMMISSION, 'Fixture Ann Alder', { url: 'https://example.test/zz/minutes' }),
        ],
      }),
    );
    expect(out.people.map((p) => p.source_key)).toEqual([
      `roster:${COMMISSION}:fixture alder`,
      `roster:${COMMISSION}:fixture birch`,
    ]);
    expect(out.officeholders).toEqual([
      {
        source_key: `${COMMISSION}|roster:${COMMISSION}:fixture alder|`,
        office_key: COMMISSION,
        person_key: `roster:${COMMISSION}:fixture alder`,
        seat_label: null,
        since: null,
        until: null,
        // A roster name carries no dates (O-D).
        term_end: null,
        seat_up_next: null,
        term_limited: null,
        not_running: null,
        cash_on_hand_cents: null,
        cash_as_of: null,
        cash_source_url: null,
        field_meta: {},
      },
      expect.objectContaining({
        source_key: `${COMMISSION}|roster:${COMMISSION}:fixture birch|`,
        since: null,
      }) as unknown,
    ]);
    expect(out.aliases.map((a) => a.source_key)).toEqual([
      `roster:${COMMISSION}:fixture alder|Fixture Alder`,
      `roster:${COMMISSION}:fixture alder|Fixture Ann Alder`,
      `roster:${COMMISSION}:fixture birch|Fixture Ben Birch`,
      `roster:${COMMISSION}:fixture birch|Fixture Birch`,
    ]);
    expect(out.counts['roster_local']).toBe(2);
  });

  it('more names than seats give none', () => {
    const out = rosterHolders(
      input({
        officeRefs: [localRef(COMMISSION, 1)],
        holderRows: [row(COMMISSION, 'Fixture Ann Alder'), row(COMMISSION, 'Fixture Ben Birch')],
      }),
    );
    expect(out.people).toEqual([]);
    expect(out.officeholders).toEqual([]);
    expect(out.counts['roster_ambiguous']).toBe(1);
    expect(out.counts['roster_local']).toBe(0);
  });

  it('deduplicates hyphenated and spaced surname spellings of the same person before checking seat capacity', () => {
    const out = rosterHolders(
      input({
        officeRefs: [localRef(COMMISSION, 1)],
        holderRows: [
          row(COMMISSION, 'Quinna Talvoro-Brisk', { url: 'https://example.test/zz/roster' }),
          row(COMMISSION, 'Quinna Talvoro Brisk', { url: 'https://example.test/zz/about' }),
        ],
      }),
    );
    expect(out.counts['roster_ambiguous']).toBe(0);
    expect(out.counts['roster_local']).toBe(1);
    expect(out.people).toHaveLength(1);
    expect(out.people[0]?.name).toBe('Quinna Talvoro-Brisk');
  });

  it('drops expired term_end rows when today is supplied so current holders are not dropped as ambiguous', () => {
    const out = rosterHolders(
      input({
        today: '2026-12-31',
        officeRefs: [localRef(COMMISSION, 1)],
        holderRows: [
          row(COMMISSION, 'Fixture Former Holder', { term_end: '2025-12-31' }),
          row(COMMISSION, 'Fixture Current Holder', { term_end: '2028-12-31' }),
        ],
      }),
    );
    expect(out.counts['roster_ambiguous']).toBe(0);
    expect(out.counts['roster_local']).toBe(1);
    expect(out.people.map((p) => p.name)).toEqual(['Fixture Current Holder']);
  });

  it('a statewide roster name equal to the Open States holder is counted confirmed', () => {
    const out = rosterHolders(
      input({ holderRows: [row('zz-treasurer', 'Fixture Pat Treasurer')] }),
    );
    expect(out.people).toEqual([]);
    expect(out.officeholders).toEqual([]);
    expect(out.counts['roster_confirmed']).toBe(1);
    expect(out.counts['roster_mismatch']).toBe(0);
  });

  it('a statewide office with no other holder takes the roster', () => {
    const out = rosterHolders(input({ holderRows: [row('zz-governor', 'Fixture Gail Governor')] }));
    expect(out.officeholders.map((h) => h.source_key)).toEqual([
      'zz-governor|roster:zz-governor:fixture governor|',
    ]);
    expect(out.counts['roster_statewide']).toBe(1);
    expect(out.counts['photo_terms_unsupported']).toBe(0);
  });

  it('a different statewide name is a mismatch and the holder stays', () => {
    const out = rosterHolders(input({ holderRows: [row('zz-treasurer', 'Fixture Other Person')] }));
    // Nothing is written for the office: the dataset holder of buildHolders stays its holder.
    expect(out.people).toEqual([]);
    expect(out.officeholders).toEqual([]);
    expect(out.counts['roster_mismatch']).toBe(1);
    expect(out.counts['roster_confirmed']).toBe(0);
  });

  it('legislators keep their dataset holders', () => {
    const out = rosterHolders(input({ holderRows: [row(SENATE, 'Fixture Sam Senator')] }));
    expect(out.people).toEqual([]);
    expect(out.officeholders).toEqual([]);
    expect(out.counts['holder_dataset_office']).toBe(1);
  });

  it('scanned and unparsable names are left out', () => {
    const out = rosterHolders(
      input({
        holderRows: [
          row(COMMISSION, 'Fixture Ann Alder', { evidence_kind: 'scanned' }),
          row(COMMISSION, '---'),
        ],
      }),
    );
    expect(out.people).toEqual([]);
    expect(out.counts['holder_scanned']).toBe(1);
    expect(out.counts['holder_unnamed']).toBe(1);
  });

  it('keys are roster:<slug>:<name key> and origin names the crawl', () => {
    const out = rosterHolders(input({ holderRows: [row(COMMISSION, 'Fixture  Ann   Alder')] }));
    const key = `roster:${COMMISSION}:fixture alder`;
    expect(ROSTER_DATASET).toBe('crawl');
    expect(out.people).toEqual([
      {
        source_key: key,
        slug: personSlug('Fixture Ann Alder', key),
        name: 'Fixture Ann Alder',
        first_name: 'Fixture',
        middle_name: 'Ann',
        last_name: 'Alder',
        suffix: null,
        party: null,
        photo: null,
        website: null,
        roster_only: false,
        field_meta: {},
        origin: { created_by: 'bundle', key, datasets: [ROSTER_DATASET] },
      },
    ]);
  });

  it('no output row holds an address, phone or email', () => {
    const out = rosterHolders(
      input({
        holderRows: [
          row(COMMISSION, 'Fixture Ann Alder'),
          row(COMMISSION, 'Fixture Ben Birch 919-555-0100'),
          row(COMMISSION, 'fixture.birch@example.test'),
          row(COMMISSION, 'Fixture 123 Main Street'),
        ],
      }),
    );
    expect(out.counts['holder_personal']).toBe(3);
    expect(out.people.map((p) => p.source_key)).toEqual([`roster:${COMMISSION}:fixture alder`]);
    const strings: string[] = [];
    const walk = (value: unknown) => {
      if (typeof value === 'string') strings.push(value);
      else if (Array.isArray(value)) value.forEach(walk);
      else if (value !== null && typeof value === 'object') Object.values(value).forEach(walk);
    };
    walk([out.people, out.aliases, out.officeholders]);
    expect(strings.length).toBeGreaterThan(0);
    expect(strings.filter((s) => looksPersonal(s))).toEqual([]);
  });
});
