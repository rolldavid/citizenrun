import { describe, expect, it } from 'vitest';
import type { BOfficeholder, BPerson, FieldMetaRow } from '@citizenrun/shared';
import {
  adjudicateOneSeatHoldings,
  isNewHolderSinceBaseline,
  samePersonSpelling,
  type AdjudicableHolding,
} from './one-seat-adjudication.ts';
import { evaluateRosterTurnover } from './roster-retention.ts';
import { mergeRosterHolders, type RosterHolding } from '../s09-local.ts';

function proof(url: string, quote: string, checkedAt = '2026-12-28T12:00:00.000Z'): FieldMetaRow {
  return {
    source_url: url,
    quote,
    confidence: 'medium',
    checked_at: checkedAt,
  };
}

function holding(overrides: Partial<RosterHolding> & { name: string }): RosterHolding {
  const parts = overrides.name.replace(/,/gu, '').trim().split(/\s+/u);
  const first = overrides.first !== undefined ? overrides.first : (parts[0] ?? null);
  const last = overrides.last !== undefined ? overrides.last : (parts.at(-1) ?? null);
  const url = overrides.proof?.source_url ?? 'https://state.example.invalid/roster';
  return {
    kind: 'directory',
    directory: 'state-book',
    officeKey: 'wa-sample-county-assessor',
    first,
    middle: null,
    last,
    suffix: null,
    seatLabel: null,
    since: null,
    termEnd: null,
    proof: proof(url, `${overrides.name} | Assessor`),
    sinceProof: null,
    termEndProof: null,
    website: null,
    ...overrides,
  };
}

describe('samePersonSpelling', () => {
  it('joins common given-name variants, near spellings, and reversed Last First order', () => {
    expect(samePersonSpelling({ name: 'Andy Miller' }, { name: 'Andrew Miller' })).toBe(true);
    expect(samePersonSpelling({ name: 'Bob Carter' }, { name: 'Robert Carter' })).toBe(true);
    expect(samePersonSpelling({ name: 'Miller Andrew' }, { name: 'Andy Miller' })).toBe(true);
    expect(samePersonSpelling({ name: 'Katherine Brooks' }, { name: 'Kathy Brooks' })).toBe(true);
    expect(samePersonSpelling({ name: 'Stephen Morales' }, { name: 'Steve Morales' })).toBe(true);
    expect(samePersonSpelling({ name: 'Elizabeth Rivera' }, { name: 'Liz Rivera' })).toBe(true);
  });

  it('refuses father/son generational suffixes, distinct middle initials, single initials, and confusing distinct-name pairs', () => {
    // Father and son with different suffixes MUST stay separate.
    expect(
      samePersonSpelling(
        { name: 'John Smith Jr.', suffix: 'Jr.' },
        { name: 'John Smith Sr.', suffix: 'Sr.' },
      ),
    ).toBe(false);
    expect(samePersonSpelling({ name: 'John Smith II' }, { name: 'John Smith III' })).toBe(false);
    expect(samePersonSpelling({ name: 'John Smith' }, { name: 'John Smith Jr.' })).toBe(false);

    // Distinct middle initials MUST stay separate.
    expect(samePersonSpelling({ name: 'John A. Smith' }, { name: 'John B. Smith' })).toBe(false);

    // Single-letter initial MUST NOT join arbitrary first names.
    expect(samePersonSpelling({ name: 'J Smith' }, { name: 'Jane Smith' })).toBe(false);

    // Confusing distinct-name pairs MUST stay separate.
    expect(samePersonSpelling({ name: 'Mark Taylor' }, { name: 'Mary Taylor' })).toBe(false);
    expect(samePersonSpelling({ name: 'John Adams' }, { name: 'Joan Adams' })).toBe(false);
    expect(samePersonSpelling({ name: 'Dan Baker' }, { name: 'Dana Baker' })).toBe(false);
    expect(samePersonSpelling({ name: 'Pat Nelson' }, { name: 'Patricia Nelson' })).toBe(false);
    expect(samePersonSpelling({ name: 'Pat Nelson' }, { name: 'Patrick Nelson' })).toBe(false);
  });
});

describe('adjudicateOneSeatHoldings and mergeRosterHolders integration', () => {
  it('joins single-seat nickname variants into one corroborated holder but never joins on multi-seat boards', () => {
    const oneSeatHoldings: RosterHolding[] = [
      holding({
        officeKey: 'wa-sample-county-auditor',
        directory: 'dir-a',
        name: 'Andy Miller',
        proof: proof('https://dir-a.example.invalid/auditors', 'Auditor: Andy Miller'),
      }),
      holding({
        officeKey: 'wa-sample-county-auditor',
        directory: 'dir-b',
        name: 'Andrew Miller',
        proof: proof('https://dir-b.example.invalid/auditors', 'Auditor: Andrew Miller'),
      }),
    ];

    const mergedOneSeat = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: oneSeatHoldings,
      seats: new Map([['wa-sample-county-auditor', 1]]),
      derived: [],
      vacancies: [],
    });

    expect(mergedOneSeat.officeholders).toHaveLength(1);
    expect(mergedOneSeat.people.map((p) => p.name)).toEqual(['Andrew Miller']);
    expect(mergedOneSeat.officeholders[0]?.field_meta['person']?.confidence).toBe('high');
    expect(mergedOneSeat.counts['roster_spellings_joined']).toBe(1);

    // On a multi-seat board (`seats === 5`), spelling join MUST NOT run.
    const boardHoldings: AdjudicableHolding[] = [
      holding({ officeKey: 'wa-sample-council', directory: 'dir-a', name: 'Andy Miller' }),
      holding({ officeKey: 'wa-sample-council', directory: 'dir-b', name: 'Andrew Miller' }),
    ];
    const boardRes = adjudicateOneSeatHoldings({
      holdings: boardHoldings,
      seats: new Map([['wa-sample-council', 5]]),
    });
    expect(boardRes.spellingsJoined).toBe(0);
    expect(boardRes.holdings.map((h) => h.name)).toEqual(['Andy Miller', 'Andrew Miller']);
  });

  it('drops ended terms when an active competitor exists, but never empties a seat for an expired appointment with no replacement', () => {
    const withActive = adjudicateOneSeatHoldings({
      holdings: [
        holding({
          officeKey: 'mo-sample-county-clerk',
          directory: 'old-manual',
          name: 'Morgan Outgoing',
          termEndedOn: '2026-12-31',
        }),
        holding({
          officeKey: 'mo-sample-county-clerk',
          directory: 'live-clerk',
          name: 'Taylor Incoming',
        }),
      ],
      seats: new Map([['mo-sample-county-clerk', 1]]),
      today: '2027-01-05',
    });
    expect(withActive.holdings.map((h) => h.name)).toEqual(['Taylor Incoming']);

    // Expired appointment with NO replacement: NEVER empty the seat.
    const expiredAppointmentOnly = adjudicateOneSeatHoldings({
      holdings: [
        holding({
          officeKey: 'mo-sample-county-treasurer',
          directory: 'appoint-list',
          name: 'Jordan Appointee',
          termEnd: '2026-12-31',
          termEndedOn: '2026-12-31',
        }),
      ],
      seats: new Map([['mo-sample-county-treasurer', 1]]),
      today: '2027-01-05',
    });
    expect(expiredAppointmentOnly.holdings.map((h) => h.name)).toEqual(['Jordan Appointee']);
  });

  it('lets an official act with verified effective date beat an older-content list even when the older list was scraped later', () => {
    const officialAct = holding({
      officeKey: 'mo-daviess-county-assessor',
      kind: 'body_page',
      name: 'Casey Appointed',
      since: '2025-09-15',
      sinceProof: proof(
        'https://county.example.invalid/assessor',
        'Appointed September 15, 2025',
        '2026-10-01T12:00:00.000Z',
      ),
      proof: proof(
        'https://county.example.invalid/assessor',
        'Assessor: Casey Appointed',
        '2026-10-01T12:00:00.000Z',
      ),
    });
    // Scraped later (2026-11-20), but carries older content (`listedOn: 2025-01-01`).
    const staleTaxFile = holding({
      officeKey: 'mo-daviess-county-assessor',
      kind: 'directory',
      directory: 'state-tax-file',
      name: 'Devon Former',
      listedOn: '2025-01-01',
      proof: proof(
        'https://tax.example.invalid/assessors',
        'Assessor: Devon Former',
        '2026-11-20T12:00:00.000Z',
      ),
    });

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [staleTaxFile, officialAct],
      seats: new Map([['mo-daviess-county-assessor', 1]]),
      derived: [],
      vacancies: [],
    });

    expect(merged.officeholders).toHaveLength(1);
    expect(merged.people.map((p) => p.name)).toEqual(['Casey Appointed']);
    expect(merged.officeholders[0]?.field_meta['person']?.conflict).toEqual([
      expect.objectContaining({ value: 'Devon Former' }),
    ]);
  });

  it('prefers more independent lists (2 vs 1) and records the dissenting name as a conflict', () => {
    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [
        holding({
          officeKey: 'mo-sample-county-sheriff',
          directory: 'list-one',
          name: 'Alex Majority',
          proof: proof('https://list1.example.invalid/sheriffs', 'Sheriff: Alex Majority'),
        }),
        holding({
          officeKey: 'mo-sample-county-sheriff',
          directory: 'list-two',
          name: 'Alex Majority',
          proof: proof('https://list2.example.invalid/sheriffs', 'Sheriff: Alex Majority'),
        }),
        holding({
          officeKey: 'mo-sample-county-sheriff',
          directory: 'list-three',
          name: 'Sam Minority',
          proof: proof('https://list3.example.invalid/sheriffs', 'Sheriff: Sam Minority'),
        }),
      ],
      seats: new Map([['mo-sample-county-sheriff', 1]]),
      derived: [],
      vacancies: [],
    });

    expect(merged.officeholders).toHaveLength(1);
    expect(merged.people.map((p) => p.name)).toEqual(['Alex Majority']);
    expect(merged.officeholders[0]?.field_meta['person']?.conflict).toEqual([
      expect.objectContaining({ value: 'Sam Minority' }),
    ]);
  });

  it('keeps the sitting holder on file on a 1-vs-1 tie rather than blanking both names', () => {
    const sittingPerson: BPerson = {
      source_key: 'person:sample-sitting',
      slug: 'morgan-sitting',
      name: 'Morgan Sitting',
      first_name: 'Morgan',
      middle_name: null,
      last_name: 'Sitting',
      suffix: null,
      party: null,
      photo: null,
      website: null,
      roster_only: false,
      origin: { created_by: 'bundle', key: 'person:sample-sitting', datasets: [] },
      field_meta: { person: proof('https://prior.example.invalid/clerk', 'Clerk: Morgan Sitting') },
    };
    const sittingHolder: BOfficeholder = {
      source_key: 'oh:mo-sample-county-clerk:sitting',
      office_key: 'mo-sample-county-clerk',
      person_key: sittingPerson.source_key,
      seat_label: null,
      since: null,
      until: null,
      term_end: null,
      seat_up_next: null,
      term_limited: null,
      not_running: null,
      cash_on_hand_cents: null,
      cash_as_of: null,
      cash_source_url: null,
      field_meta: { person: proof('https://prior.example.invalid/clerk', 'Clerk: Morgan Sitting') },
    };

    const tieHoldings: RosterHolding[] = [
      holding({
        officeKey: 'mo-sample-county-clerk',
        directory: 'dir-a',
        name: 'Morgan Sitting',
        proof: proof('https://dir-a.example.invalid/clerks', 'Clerk: Morgan Sitting'),
      }),
      holding({
        officeKey: 'mo-sample-county-clerk',
        directory: 'dir-b',
        name: 'Riley Rival',
        proof: proof('https://dir-b.example.invalid/clerks', 'Clerk: Riley Rival'),
      }),
    ];

    const adjudicated = adjudicateOneSeatHoldings({
      holdings: tieHoldings,
      seats: new Map([['mo-sample-county-clerk', 1]]),
      people: [sittingPerson],
      officeholders: [sittingHolder],
    });
    expect(adjudicated.holdings.map((h) => h.name)).toEqual(['Morgan Sitting']);
    expect(adjudicated.conflictsByOffice.get('mo-sample-county-clerk')).toEqual([
      expect.objectContaining({ value: 'Riley Rival' }),
    ]);

    const merged = mergeRosterHolders({
      people: [sittingPerson],
      officeholders: [sittingHolder],
      holdings: tieHoldings,
      seats: new Map([['mo-sample-county-clerk', 1]]),
      derived: [],
      vacancies: [],
    });

    expect(merged.officeholders).toHaveLength(1);
    expect(merged.people.map((p) => p.name)).toEqual(['Morgan Sitting']);
  });
});

describe('list-transition ended mark guard', () => {
  it('treats a name newly appearing since the pre-turnover baseline as current rather than ended by calendar alone', () => {
    const baseline = new Set(['alex predecessor']);
    expect(isNewHolderSinceBaseline({ name: 'Jordan Successor', baselineNames: baseline })).toBe(
      true,
    );
    expect(isNewHolderSinceBaseline({ name: 'Alex Predecessor', baselineNames: baseline })).toBe(
      false,
    );
    expect(
      isNewHolderSinceBaseline({ name: 'Alexander Predecessor', baselineNames: baseline }),
    ).toBe(false);

    const decision = evaluateRosterTurnover({
      termEnd: '2026-12-31',
      today: '2027-01-05',
      readOn: '2027-01-05',
      isNewSinceBaseline: true,
    });
    expect(decision).toEqual({ status: 'current', reason: 'new_since_baseline' });
  });
});
