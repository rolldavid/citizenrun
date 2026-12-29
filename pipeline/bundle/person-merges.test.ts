import { BPersonMergeSchema, personPairKey } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { integrityCheck } from './checks.ts';
import { emptyRows } from './assemble.ts';
import {
  buildPersonMerges,
  combinePersonMergeCandidates,
  personMergesCheck,
} from './person-merges.ts';
import type { PersonMergeCandidate } from './person-merges.ts';

const PEOPLE = [
  { source_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000001' },
  { source_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000002' },
  { source_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000003' },
  { source_key: 'roster:zz-elm-mayor:still-present' },
];

const OFFICES = [
  {
    source_key: 'zz-elm-mayor',
    seats: 1,
    body_size: 1,
    placeholder: false,
    seat_count_known: true,
    seats_known: true,
  },
  {
    source_key: 'zz-elm-council',
    seats: 5,
    body_size: 5,
    placeholder: false,
    seat_count_known: true,
    seats_known: true,
  },
  {
    source_key: 'zz-oak-board',
    seats: 1,
    body_size: null,
    placeholder: false,
    seat_count_known: false,
    seats_known: false,
  },
  {
    source_key: 'zz-pine-placeholder',
    seats: 1,
    body_size: null,
    placeholder: true,
  },
];

describe('buildPersonMerges', () => {
  it('emits pairs backed by shared_id and official_page conforming to BPersonMergeSchema', () => {
    const candidates: PersonMergeCandidate[] = [
      {
        old_key: 'roster:zz-elm-mayor:old-1',
        new_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000001',
        proof: 'shared_id',
        source_url: 'https://example.invalid/register/filers',
        quote: 'Filer ID 44210 matches official state roster entry.',
      },
      {
        old_key: 'wikidata:Q9990001',
        new_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000002',
        proof: 'official_page',
        source_url: 'https://example.invalid/gov/biography',
        quote: 'Formerly listed under maiden surname Holm in county register.',
        former_surname: 'Holm',
      },
    ];

    const result = buildPersonMerges(candidates, { people: PEOPLE, offices: OFFICES });
    expect(result.refusedCount).toBe(0);
    expect(result.refusedByReason).toEqual({});
    expect(result.rows).toHaveLength(2);
    for (const row of result.rows) {
      expect(BPersonMergeSchema.safeParse(row).success).toBe(true);
    }
    expect(result.rows).toEqual([
      {
        source_key: personPairKey(
          'roster:zz-elm-mayor:old-1',
          'openstates:ocd-person/00000000-0000-4000-8000-000000000001',
        ),
        old_key: 'roster:zz-elm-mayor:old-1',
        new_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000001',
        proof: 'shared_id',
        source_url: 'https://example.invalid/register/filers',
        quote: 'Filer ID 44210 matches official state roster entry.',
        former_surname: null,
      },
      {
        source_key: personPairKey(
          'wikidata:Q9990001',
          'openstates:ocd-person/00000000-0000-4000-8000-000000000002',
        ),
        old_key: 'wikidata:Q9990001',
        new_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000002',
        proof: 'official_page',
        source_url: 'https://example.invalid/gov/biography',
        quote: 'Formerly listed under maiden surname Holm in county register.',
        former_surname: 'Holm',
      },
    ]);
  });

  it('refuses and counts unproven pairs, one_seat-only pairs, and missing evidence', () => {
    const candidates: PersonMergeCandidate[] = [
      {
        old_key: 'roster:zz-elm-mayor:unproven-1',
        new_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000001',
        proof: null,
        source_url: null,
        quote: null,
      },
      {
        old_key: 'roster:zz-elm-mayor:one-seat-1',
        new_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000001',
        proof: 'one_seat',
        source_url: null,
        quote: null,
        office_key: 'zz-elm-mayor',
      },
      {
        old_key: 'roster:zz-elm-mayor:same-week-1',
        new_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000001',
        proof: null,
        source_url: null,
        quote: null,
        office_key: 'zz-elm-mayor',
        same_office_same_week: true,
      },
      {
        old_key: 'roster:zz-elm-mayor:no-quote',
        new_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000001',
        proof: 'shared_id',
        source_url: 'https://example.invalid/register',
        quote: null,
      },
      {
        old_key: 'roster:zz-elm-mayor:http-url',
        new_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000001',
        proof: 'official_page',
        source_url: 'http://example.invalid/not-https',
        quote: 'Same person listed on official page.',
      },
    ];

    const result = buildPersonMerges(candidates, { people: PEOPLE, offices: OFFICES });
    expect(result.rows).toEqual([]);
    expect(result.refusedCount).toBe(5);
    expect(result.refusedByReason).toEqual({
      not_proven: 1,
      one_seat_only: 2,
      missing_evidence: 2,
    });
    expect(personMergesCheck(result)).toEqual({
      name: 'person_merges',
      passed: true,
      detail: 'emitted=0 refused=5 missing_evidence=2 not_proven=1 one_seat_only=2',
    });
  });

  it('rejects same-office-same-week and seat-only candidates on multi-seat, unsized, or placeholder boards', () => {
    const candidates: PersonMergeCandidate[] = [
      {
        old_key: 'roster:zz-elm-council:member-a',
        new_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000001',
        proof: 'one_seat',
        source_url: null,
        quote: null,
        office_key: 'zz-elm-council',
      },
      {
        old_key: 'roster:zz-elm-council:member-b',
        new_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000002',
        proof: null,
        source_url: null,
        quote: null,
        office_key: 'zz-elm-council',
        same_office_same_week: true,
      },
      {
        old_key: 'roster:zz-oak-board:member-c',
        new_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000002',
        proof: 'one_seat',
        source_url: null,
        quote: null,
        office_key: 'zz-oak-board',
      },
      {
        old_key: 'roster:zz-pine-placeholder:member-d',
        new_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000003',
        proof: null,
        source_url: null,
        quote: null,
        office_key: 'zz-pine-placeholder',
        same_office_same_week: true,
      },
      // Detected via officeholders even without candidate.office_key.
      {
        old_key: 'roster:zz-elm-council:inferred',
        new_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000003',
        proof: null,
        source_url: null,
        quote: null,
        same_office_same_week: true,
      },
    ];

    const result = buildPersonMerges(candidates, {
      people: PEOPLE,
      offices: OFFICES,
      officeholders: [
        {
          office_key: 'zz-elm-council',
          person_key: 'roster:zz-elm-council:inferred',
          until: null,
        },
        {
          office_key: 'zz-elm-council',
          person_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000003',
          until: null,
        },
      ],
    });
    expect(result.rows).toEqual([]);
    expect(result.refusedCount).toBe(5);
    expect(result.refusedByReason).toEqual({ multi_seat_board: 5 });
  });

  it('refuses any pair whose old_key is still present in people or whose new_key is absent', () => {
    const candidates: PersonMergeCandidate[] = [
      {
        old_key: 'roster:zz-elm-mayor:still-present',
        new_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000001',
        proof: 'shared_id',
        source_url: 'https://example.invalid/register/still',
        quote: 'Filer ID 991 matches state record.',
      },
      {
        old_key: 'roster:zz-elm-mayor:retired-old',
        new_key: 'openstates:ocd-person/missing-target',
        proof: 'official_page',
        source_url: 'https://example.invalid/register/missing',
        quote: 'Register entry names both records.',
      },
    ];

    const result = buildPersonMerges(candidates, { people: PEOPLE, offices: OFFICES });
    expect(result.rows).toEqual([]);
    expect(result.refusedCount).toBe(2);
    expect(result.refusedByReason).toEqual({ still_listed: 1, target_missing: 1 });
  });

  it('refuses duplicates, chains, same-key pairs, and personal data in quotes', () => {
    const candidates: PersonMergeCandidate[] = [
      {
        old_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000001',
        new_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000001',
        proof: 'shared_id',
        source_url: 'https://example.invalid/register',
        quote: 'Self key.',
      },
      {
        old_key: 'roster:zz-elm-mayor:dup',
        new_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000001',
        proof: 'shared_id',
        source_url: 'https://example.invalid/register/1',
        quote: 'Shared official ID 1001.',
      },
      {
        old_key: 'roster:zz-elm-mayor:dup',
        new_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000002',
        proof: 'shared_id',
        source_url: 'https://example.invalid/register/2',
        quote: 'Shared official ID 1002.',
      },
      {
        old_key: 'roster:zz-elm-mayor:personal',
        new_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000002',
        proof: 'official_page',
        source_url: 'https://example.invalid/register/personal',
        quote: 'Contact mayor@example.invalid or 555-0199 at 123 Main St.',
      },
    ];

    const result = buildPersonMerges(candidates, { people: PEOPLE, offices: OFFICES });
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.old_key).toBe('roster:zz-elm-mayor:dup');
    expect(result.refusedByReason).toEqual({
      same_key: 1,
      duplicate: 1,
      personal_data: 1,
    });
  });

  it('prefers proven candidates when combining candidate lists', () => {
    const combined = combinePersonMergeCandidates(
      [
        {
          old_key: 'roster:zz-elm-mayor:old',
          new_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000001',
          proof: null,
          source_url: null,
          quote: null,
          same_office_same_week: true,
        },
      ],
      [
        {
          old_key: 'roster:zz-elm-mayor:old',
          new_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000001',
          proof: 'official_page',
          source_url: 'https://example.invalid/city/mayor',
          quote: 'Official city page links roster and state profile.',
        },
      ],
    );
    const result = buildPersonMerges(combined, { people: PEOPLE, offices: OFFICES });
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.proof).toBe('official_page');
  });

  it('integrityCheck rejects a person_merges row whose old_key is still present in people', () => {
    const rows = emptyRows();
    rows.people = [
      {
        source_key: 'roster:zz-elm-mayor:still-present',
        slug: 'tess-holm-old',
        name: 'Tess Holm',
        first_name: 'Tess',
        middle_name: null,
        last_name: 'Holm',
        suffix: null,
        party: null,
        photo: null,
        website: null,
        roster_only: false,
        origin: {
          created_by: 'bundle',
          key: 'roster:zz-elm-mayor:still-present',
          datasets: ['zz'],
        },
        field_meta: {},
      },
      {
        source_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000001',
        slug: 'tess-holm',
        name: 'Tess Holm',
        first_name: 'Tess',
        middle_name: null,
        last_name: 'Holm',
        suffix: null,
        party: null,
        photo: null,
        website: null,
        roster_only: false,
        origin: {
          created_by: 'bundle',
          key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000001',
          datasets: ['zz'],
        },
        field_meta: {},
      },
    ];
    rows.person_merges = [
      {
        source_key: personPairKey(
          'roster:zz-elm-mayor:still-present',
          'openstates:ocd-person/00000000-0000-4000-8000-000000000001',
        ),
        old_key: 'roster:zz-elm-mayor:still-present',
        new_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000001',
        proof: 'shared_id',
        source_url: 'https://example.invalid/register',
        quote: 'Filer ID 101.',
        former_surname: null,
      },
    ];
    const check = integrityCheck(rows, new Map());
    expect(check.passed).toBe(false);
    expect(check.failures).toMatchObject({ 'person_merges.old_key_still_listed': 1 });
  });
});
