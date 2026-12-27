import { BOfficeholderSchema, BPersonSchema } from '@citizenrun/shared';
import type { FieldMetaRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { IA_CLARITY_TOWNSHIPS } from '../../sources/state-local-rosters/ia-clarity-townships.ts';
import { mergeRosterHolders } from '../s09-local.ts';
import type { RosterHolding } from '../s09-local.ts';
import { IA_CLARITY_TOWNSHIPS_LIST_KEY, resolveIowaTownshipPrecedence } from './iowa-townships.ts';

function proof(url: string, quote: string, checkedAt = '2027-01-04T00:00:00.000Z'): FieldMetaRow {
  return {
    source_url: url,
    quote,
    confidence: 'medium',
    checked_at: checkedAt,
  };
}

function clarityHolding(input: {
  readonly officeKey: string;
  readonly first: string;
  readonly last: string;
  readonly officeTitle: string;
  readonly since: string | null;
  readonly termEnd: string;
  readonly quote: string;
  readonly checkedAt?: string;
}): RosterHolding {
  const name = `${input.first} ${input.last}`;
  const url = 'https://electionresults.iowa.gov/IA/Allamakee/127080/386385/json/en/summary.json';
  const p = proof(url, input.quote, input.checkedAt ?? '2027-01-04T00:00:00.000Z');
  return {
    kind: 'directory',
    directory: IA_CLARITY_TOWNSHIPS.key,
    officeKey: input.officeKey,
    name,
    first: input.first,
    middle: null,
    last: input.last,
    suffix: null,
    officeTitle: input.officeTitle,
    role: null,
    seatLabel: null,
    since: input.since,
    termEnd: input.termEnd,
    website: null,
    proof: p,
    sinceProof: input.since === null ? null : p,
    termEndProof: p,
    carried: false,
  };
}

function countyPageHolding(input: {
  readonly officeKey: string;
  readonly first: string;
  readonly last: string;
  readonly officeTitle: string;
  readonly termEnd: string;
  readonly termEndedOn?: string | null;
  readonly kind?: 'directory' | 'body_page';
  readonly directory?: string;
  readonly checkedAt?: string;
}): RosterHolding {
  const name = `${input.first} ${input.last}`;
  const url = 'https://allamakeecountyelections.iowa.gov/elected_officials/township/';
  const checkedAt = input.checkedAt ?? '2027-01-04T00:00:00.000Z';
  const p = proof(
    url,
    `Center Township … ${input.officeTitle} … ${name} … Term Ends: ${input.termEnd}`,
    checkedAt,
  );
  return {
    kind: input.kind ?? 'directory',
    ...(input.kind === 'body_page'
      ? {}
      : { directory: input.directory ?? 'ia-19005-township-officials' }),
    officeKey: input.officeKey,
    name,
    first: input.first,
    middle: null,
    last: input.last,
    suffix: null,
    officeTitle: input.officeTitle,
    role: null,
    seatLabel: null,
    since: null,
    termEnd: input.termEnd,
    ...(input.termEndedOn !== undefined ? { termEndedOn: input.termEndedOn } : {}),
    ...(input.termEndedOn !== undefined && input.termEndedOn !== null ? { termEndedProof: p } : {}),
    website: null,
    proof: p,
    sinceProof: null,
    termEndProof: p,
    carried: false,
  };
}

describe('Iowa township precedence between Clarity state result files and official county pages', () => {
  it('lets an official county page printing end year >= 2028 win over a 2024 state-file trustee while a fresh 2026 state-file trustee beats a stale 2027-01-01 county holder', () => {
    const officeKey = 'ia-allamakee-center-township-board-of-trustees';
    const merged = mergeRosterHolders({
      seats: new Map([[officeKey, 3]]),
      officeholders: [],
      people: [],
      derived: [],
      holdings: [
        // State result file (2024: Alice + Bob; 2026: Carol)
        clarityHolding({
          officeKey,
          first: 'Alice',
          last: 'Monroe',
          officeTitle: 'Township Trustee',
          since: '2025-01-02',
          termEnd: '2029-01-01',
          quote:
            'Allamakee County | Center Township Trustee | 2024-11-05 | Alice Monroe (180 votes)',
        }),
        clarityHolding({
          officeKey,
          first: 'Bob',
          last: 'Henderson',
          officeTitle: 'Township Trustee',
          since: '2025-01-02',
          termEnd: '2029-01-01',
          quote:
            'Allamakee County | Center Township Trustee | 2024-11-05 | Bob Henderson (165 votes)',
        }),
        clarityHolding({
          officeKey,
          first: 'Carol',
          last: 'Foster',
          officeTitle: 'Township Trustee',
          since: '2027-01-02',
          termEnd: '2031-01-01',
          quote:
            'Allamakee County | Center Township Trustee | 2026-11-03 | Carol Foster (195 votes)',
        }),
        // Official county page: Alice (2028, agrees), Eve (2028, mid-term replacement for Bob!),
        // and Stale (2027-01-01, expired 2022-cycle holder not yet replaced on the county page).
        countyPageHolding({
          officeKey,
          first: 'Alice',
          last: 'Monroe',
          officeTitle: 'Township Trustee',
          termEnd: '2028',
        }),
        countyPageHolding({
          officeKey,
          first: 'Eve',
          last: 'Parker',
          officeTitle: 'Township Trustee',
          termEnd: '2028',
        }),
        countyPageHolding({
          officeKey,
          first: 'Stale',
          last: 'Former',
          officeTitle: 'Township Trustee',
          termEnd: '2027-01-01',
          termEndedOn: '2027-01-01',
        }),
      ],
    });

    const seatedNames = merged.officeholders
      .map((row) => merged.people.find((p) => p.source_key === row.person_key)?.name)
      .sort();
    expect(seatedNames).toEqual(['Alice Monroe', 'Carol Foster', 'Eve Parker']);
    expect(merged.counts['roster_conflict_resolved']).toBe(1);
    // Superseded holders (Bob Henderson + Stale Former) are recorded as structured conflicts.
    const eveRow = merged.officeholders.find(
      (row) => merged.people.find((p) => p.source_key === row.person_key)?.name === 'Eve Parker',
    );
    expect(eveRow?.field_meta['person']?.conflict?.map((c) => c.value).sort()).toEqual([
      'Bob Henderson',
      'Stale Former',
    ]);
  });

  it('lets a fresh 2026 state-file Township Clerk (2027-01-02..2031-01-01) beat a stale prior county-page clerk whose term ended 2027-01-01', () => {
    const officeKey = 'ia-allamakee-center-township-clerk';
    const priorPerson = BPersonSchema.parse({
      source_key: 'roster:prior-stale-clerk',
      slug: 'stale-clerk-1',
      name: 'Stale Clerk',
      first_name: 'Stale',
      middle_name: null,
      last_name: 'Clerk',
      suffix: null,
      party: null,
      photo: null,
      website: null,
      roster_only: false,
      origin: { created_by: 'bundle', key: 'roster:prior-stale-clerk', datasets: ['crawl'] },
    });
    const priorHolder = BOfficeholderSchema.parse({
      source_key: `${officeKey}|${priorPerson.source_key}|`,
      office_key: officeKey,
      person_key: priorPerson.source_key,
      seat_label: null,
      since: null,
      until: null,
      term_end: '2027-01-01',
      term_ended_on: '2027-01-01',
      seat_up_next: null,
      term_limited: null,
      not_running: null,
      cash_on_hand_cents: null,
      cash_as_of: null,
      cash_source_url: null,
      field_meta: {
        person: proof(
          'https://allamakeecountyelections.iowa.gov/elected_officials/township/',
          'Center Township … Township Clerk … Stale Clerk … Term Ends: 2027-01-01',
          '2026-12-20T00:00:00.000Z',
        ),
        term_end: proof(
          'https://allamakeecountyelections.iowa.gov/elected_officials/township/',
          'Term Ends: 2027-01-01',
          '2026-12-20T00:00:00.000Z',
        ),
        term_ended_on: proof(
          'https://allamakeecountyelections.iowa.gov/elected_officials/township/',
          'Term Ends: 2027-01-01',
          '2026-12-20T00:00:00.000Z',
        ),
      },
    });

    const merged = mergeRosterHolders({
      seats: new Map([[officeKey, 1]]),
      officeholders: [priorHolder],
      people: [priorPerson],
      derived: [],
      holdings: [
        clarityHolding({
          officeKey,
          first: 'David',
          last: 'Kim',
          officeTitle: 'Township Clerk',
          since: '2027-01-02',
          termEnd: '2031-01-01',
          quote: 'Allamakee County | Center Township Clerk | 2026-11-03 | David Kim (210 votes)',
        }),
      ],
    });

    expect(merged.officeholders).toHaveLength(1);
    expect(
      merged.people.find((p) => p.source_key === merged.officeholders[0]?.person_key)?.name,
    ).toBe('David Kim');
    expect(merged.officeholders[0]?.term_end).toBe('2031-01-01');
  });

  it('lets a county body_page printing end year 2028 win over a 2024 state-file clerk, and a post-handover 2030 county page win over a 2026 clerk', () => {
    const clerk2024 = 'ia-test-township-clerk-2024';
    const merged2024 = mergeRosterHolders({
      seats: new Map([[clerk2024, 1]]),
      officeholders: [],
      people: [],
      derived: [],
      holdings: [
        clarityHolding({
          officeKey: clerk2024,
          first: 'Old',
          last: 'Winner',
          officeTitle: 'Township Clerk',
          since: '2025-01-02',
          termEnd: '2029-01-01',
          quote: 'County | Test Township Clerk | 2024-11-05 | Old Winner (100 votes)',
        }),
        countyPageHolding({
          officeKey: clerk2024,
          first: 'Midterm',
          last: 'Replacement',
          officeTitle: 'Township Clerk',
          termEnd: '2028-12-31',
          kind: 'body_page',
        }),
      ],
    });
    expect(merged2024.officeholders).toHaveLength(1);
    expect(
      merged2024.people.find((p) => p.source_key === merged2024.officeholders[0]?.person_key)?.name,
    ).toBe('Midterm Replacement');

    // Post-handover 2027 replacement printed with 2030/2031 end year beats 2026 election winner.
    const res = resolveIowaTownshipPrecedence(1, [
      {
        listKey: IA_CLARITY_TOWNSHIPS_LIST_KEY,
        authority: 4,
        maxDate: '2027-01-04T00:00:00.000Z',
        members: new Map([
          [
            'david|kim',
            {
              sourceKey: 'k1',
              nameKey: 'david|kim',
              since: '2027-01-02',
              termEnd: '2031-01-01',
              proof: proof('https://electionresults.iowa.gov/IA/127077/', '2026-11-03 | David Kim'),
            },
          ],
        ]),
      },
      {
        listKey: 'directory:ia-19005-township-officials',
        authority: 4,
        maxDate: '2027-02-15T00:00:00.000Z',
        members: new Map([
          [
            'new|appointee',
            {
              sourceKey: 'k2',
              nameKey: 'new|appointee',
              since: null,
              termEnd: '2030-12-31',
              proof: proof(
                'https://allamakeecountyelections.iowa.gov/elected_officials/township/',
                'Term Ends: 2030',
                '2027-02-15T00:00:00.000Z',
              ),
            },
          ],
        ]),
      },
    ]);
    expect(res).not.toBeNull();
    expect([...(res?.keptNames ?? [])]).toEqual(['new|appointee']);
  });

  it('returns null when only non-official sources (authority 0) compete with Clarity', () => {
    const res = resolveIowaTownshipPrecedence(1, [
      {
        listKey: IA_CLARITY_TOWNSHIPS_LIST_KEY,
        authority: 4,
        maxDate: '2027-01-04T00:00:00.000Z',
        members: new Map([
          [
            'david|kim',
            {
              sourceKey: 'k1',
              nameKey: 'david|kim',
              since: '2027-01-02',
              termEnd: '2031-01-01',
              proof: proof('https://electionresults.iowa.gov/IA/127077/', 'David Kim'),
            },
          ],
        ]),
      },
      {
        listKey: 'site:www.wikidata.org',
        authority: 0,
        maxDate: '2027-01-04T00:00:00.000Z',
        members: new Map([
          [
            'other|person',
            {
              sourceKey: 'k2',
              nameKey: 'other|person',
              termEnd: '2028',
              proof: proof('https://www.wikidata.org/wiki/Q1', 'Other Person'),
            },
          ],
        ]),
      },
    ]);
    expect(res).toBeNull();
  });
});
