import { it, describe, expect } from 'vitest';
import type { BResult, BOffice, BElection } from '@citizenrun/shared';
import { election, holder, office } from '../../bundle/testing/rows.ts';
import { deriveHolders } from './holders.ts';
import { result } from './zz-derive.fixtures.ts';
import { idahoTerm, idahoWinners } from '../../sources/id-precincts.ts';
const today = '2026-12-21',
  date = '2026-05-19',
  at = '2026-12-20T15:01:00.000Z';
function sample(label = '1401', district = '16001011401') {
  const slug = 'id-ada-county-republican-party-precinct-committeeman-precinct-' + label;
  const key = slug + '|' + date + '|primary|republican';
  const o = office(slug, {
    office_type_id: 'party-precinct-committee',
    seats: 1,
    term_years: 2,
    partisan: true,
    party_selection: 'primary_ballot',
    jurisdiction_key: 'party:ID:16001:republican',
    title: 'Ada County Republican Party Precinct Committeeman, Precinct ' + label,
    district_key: 'tiger:vtd:' + district,
  });
  const ballot = {
    kind: 'primary',
    turnout_class: 'primary',
    party: 'republican',
    source_key: key,
  } as const;
  const e = election(slug, date, { ...ballot, elects_outright: true });
  const r = result(slug, date, {
    ...ballot,
    election_key: key,
    checked_at: at,
    source_url:
      'https://results.voteidaho.gov/results/public/api/elections/ada-county-id/may2026/data',
    candidates: [
      { name: 'Taylor Example', votes: 1200, winner: true, party: 'republican' },
      { name: 'Jordan Sample', votes: 800, winner: false, party: 'republican' },
    ],
  });
  const idaho = { elections: [e], blocked: new Set<string>() };
  const input = {
    idaho,
    offices: [o],
    results: [r],
    today,
    people: new Map(),
    holders: [],
    resultsCheckedAt: at,
    datasetOf: () => 'enhanced-voting',
  };
  return { input, o, r, e, idaho, slug, key };
}
describe('Idaho precinct committeeman primary', () => {
  it('marks only the certified outright winner as derived at the original check time', () => {
    const { input, key, slug } = sample();
    const out = deriveHolders(input);
    expect(out.officeholders).toHaveLength(1);
    expect(out.officeholders[0]).toMatchObject({
      office_key: slug,
      since: null,
      term_end: null,
      field_meta: {
        person: {
          checked_at: at,
          confidence: 'low',
          derived: { rule: 'result_winner', inputs: [key] },
          rule_citation: expect.stringContaining('16001011414012024'),
        },
      },
    });
    expect(out.people[0]?.source_key).toMatch(/^result:/u);
    expect(deriveHolders(input)).toEqual(out);
    const { idaho, ...outside } = input;
    expect(deriveHolders(outside).officeholders).toHaveLength(0);
    expect(
      deriveHolders({ ...outside, idaho: { ...idaho, elections: [] } }).officeholders,
    ).toHaveLength(0);
  });
  it('limits the reviewed edition inside the statutory term', () => {
    expect(['2026-05-26', '2026-05-27', '2028-05-23', '2028-05-24'].map(idahoTerm)).toEqual([
      false,
      true,
      true,
      false,
    ]);
    expect(deriveHolders({ ...sample().input, today: '2027-04-01' }).officeholders).toHaveLength(1);
    for (const d of ['2026-05-26', '2026-12-20', '2028-05-24'])
      expect(deriveHolders({ ...sample().input, today: d }).officeholders).toEqual([]);
  });
  it('does not create a fallback for direct register territory, even without a stored holder', () => {
    const { input, idaho } = sample('1601', '16001011601');
    expect(idahoWinners({ ...input, ...idaho }).size).toBe(1);
    expect(deriveHolders(input).officeholders).toEqual([]);
  });
  it('rejects old labels no longer in the current register and changed county, role, district or scope', () => {
    for (const p of ['1418', '1419'])
      expect(deriveHolders(sample(p, '1600101' + p).input).officeholders).toEqual([]);
    const { input, o } = sample();
    const changes: Partial<BOffice>[] = [
      { placeholder: true },
      { seats: 2 },
      { jurisdiction_key: 'party:ID:16011:republican' },
      { office_type_id: 'county-clerk' },
      { term_years: 4 },
      { district_key: 'tiger:vtd:16001011402' },
      { partisan: false },
      { title: o.title + 'A' },
      { party_selection: null },
      { vacant_seats_up_next: 1 },
    ];
    for (const bad of changes)
      expect(deriveHolders({ ...input, offices: [{ ...o, ...bad }] }).officeholders).toEqual([]);
    expect(deriveHolders({ ...input, offices: [o, o] }).officeholders).toEqual([]);
    expect(
      deriveHolders({ ...input, offices: [o, { ...o, slug: 'other' }] }).officeholders,
    ).toEqual([]);
  });
  it('requires exact election, certified voter totals, candidate party, clear winner and county source', () => {
    const { input, r, e, idaho } = sample();
    const changes: Partial<BElection>[] = [
      { kind: 'general' },
      { party: 'democratic' },
      { elects_outright: null },
      { elects_outright: false },
      { source_key: 'other' },
      { election_date: '2026-05-20' },
    ];
    for (const bad of changes)
      expect(
        deriveHolders({ ...input, idaho: { ...idaho, elections: [{ ...e, ...bad }] } })
          .officeholders,
      ).toEqual([]);
    const changes2: Partial<BResult>[] = [
      { checked_at: null },
      { checked_at: '2027-01-01T00:00:00.000Z' },
      { certified: false },
      { party: 'democratic' },
      { total_votes: 2100 },
      { election_key: null },
      { winner_votes: 800 },
      {
        source_url:
          'https://results.voteidaho.gov/results/public/api/elections/bonneville-county-id/may2026/data',
      },
      { candidates: r.candidates?.map((c) => ({ ...c, winner: true })) ?? null },
      { candidates: r.candidates?.map((c) => ({ ...c, party: null })) ?? null },
      { candidates: r.candidates?.map((c) => ({ ...c, votes: 1000 })) ?? null, winner_votes: 1000 },
      { candidates: r.candidates?.map((c) => ({ ...c, name: 'Write-In Votes' })) ?? null },
    ];
    for (const bad of changes2)
      expect(deriveHolders({ ...input, results: [{ ...r, ...bad }] }).officeholders).toEqual([]);
  });
  it('withholds duplicates, later contests, vacancies and direct evidence including departures in the term', () => {
    const { input, r, o, e, idaho } = sample();
    expect(
      deriveHolders({ ...input, idaho: { ...idaho, blocked: new Set([o.slug]) } }).officeholders,
    ).toEqual([]);
    expect(
      deriveHolders({ ...input, idaho: { ...idaho, elections: [e, e] } }).officeholders,
    ).toEqual([]);
    for (const until of [null, '2026-05-27', '2026-11-15'])
      expect(
        deriveHolders({ ...input, holders: [holder(o.slug, 'local', { until })] }).officeholders,
      ).toEqual([]);
    for (const other of [
      r,
      result(o.slug, '2026-11-03'),
      result(o.slug, '2026-08-18', { kind: 'special', certified: false }),
    ])
      expect(deriveHolders({ ...input, results: [r, other] }).officeholders).toEqual([]);
  });
});
