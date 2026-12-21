import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { waElectedMember, waElectedSource } from '../../sources/state-local-rosters/wa-elected.ts';
import { directoryHolderOf, placeDirectoryRows, mergeRosterHolders } from '../s09-local.ts';
import { waElectionFallback } from './wa-elected.ts';
const day = '2026-12-21';
function fixture(label = '02-101', geoid = '002101', county = 'pierce', seat = label) {
  const s = waElectedSource('wa-' + county + '-elected-pcos');
  if (!s) throw Error('missing county');
  const r = waElectedMember(s, 'democratic', seat, 'Avery Example', day);
  const row = r && directoryHolderOf(r);
  if (!row) throw Error('missing fixture');
  const unit = jurisdiction('party:WA:' + s.fips + ':democratic', {
    state: 'WA',
    name: s.county + ' County Democratic Party',
    kind: 'party',
  });
  const target = office('example-wa', {
    title: unit.name + ' Precinct Committee Officer, Precinct ' + label,
    office_type_id: 'party-precinct-committee',
    district_key: 'tiger:vtd:' + s.fips + geoid,
    jurisdiction_key: unit.source_key,
    partisan: true,
  });
  const ref = officeRef(target.slug, {
    jurisdiction_key: unit.source_key,
    jurisdiction_kind: 'party',
    district_key: target.district_key,
    identity: unit.source_key + '|precinct-committee-officer|' + target.district_key,
    office_type_id: target.office_type_id,
    template_key: 'precinct-committee-officer',
    ramp: 'precinct',
    county_geoid: s.fips,
    party: 'democratic',
    party_selection: 'primary_ballot',
    partisan: true,
    seats: 1,
    template_seats: 1,
    schedule: 'wa_state_primary',
    track_set: 'wa_filing_week',
  });
  const args = {
    today: day,
    checkedAt: day + 'T10:00:00.000Z',
    outcomes: { [s.key]: 'ok' },
    rows: [row],
    refs: [ref],
    units: [unit],
    records: new Map([[target.slug, target]]),
    offices: [
      {
        slug: target.slug,
        seats: 1,
        jurisdictionKey: unit.source_key,
        officeTypeId: target.office_type_id,
        label: null,
      },
    ],
  };
  return { args, s, row, unit, target, ref };
}
describe('VoteWA precinct officer evidence', () => {
  it('requires the exact county, party, office, VTD and source proof, allowing only differences of case', () => {
    const { args, s, row, unit, target, ref } = fixture();
    const { holdings } = placeDirectoryRows(args);
    expect(holdings).toMatchObject([
      {
        officeKey: target.slug,
        rosterParty: 'democratic',
        termEnd: null,
        since: null,
        proof: {
          source_url: s.url,
          checked_at: args.checkedAt,
          rule_citation: expect.stringContaining('29A.80.051'),
        },
      },
    ]);
    const merged = mergeRosterHolders({
      holdings,
      officeholders: [],
      people: [],
      derived: [],
      seats: new Map([[target.slug, 1]]),
    });
    expect(merged.people.map((p) => p.party)).toEqual(['democratic']);
    expect(
      placeDirectoryRows(fixture('ALPINE', '000099', 'thurston', 'Alpine').args).holdings,
    ).toHaveLength(1);
    for (const bad of [
      fixture('02-101', '002102').args,
      fixture('02-101', '002101', 'pierce', '02101').args,
      { ...args, refs: [ref, ref] },
      { ...args, units: [unit, unit] },
      { ...args, offices: [...args.offices, ...args.offices] },
      { ...args, records: new Map([[target.slug, { ...target, placeholder: true }]]) },
      { ...args, refs: [{ ...ref, identity: 'unverified' }] },
      { ...args, refs: [{ ...ref, seats: 2 }] },
      { ...args, refs: [{ ...ref, county_geoid: '53011' }] },
      { ...args, rows: [row, row] },
      { ...args, rows: [{ ...row, quote: 'Elected' }] },
      { ...args, rows: [{ ...row, roster_party: 'republican' as const }] },
      { ...args, rows: [{ ...row, as_of: day }] },
      { ...args, rows: [{ ...row, term_start: '2026-12-01' }] },
      { ...args, rows: [{ ...row, source_url: s.url.replace('27', '26') }] },
      { ...args, today: '2026-12-29' },
      { ...args, outcomes: { [s.key]: 'refused' } },
      { ...args, attemptedAt: { [s.key]: day + 'T12:00:00.000Z' } },
    ])
      expect(placeDirectoryRows(bad).holdings).toEqual([]);
  });
  it('cannot displace newer holders, direct rosters or recorded vacancies', () => {
    const { args, target } = fixture();
    const { holdings } = placeDirectoryRows(args);
    const hit = holdings[0];
    if (!hit) throw Error('missing fixture');
    const newer = { ...hit, proof: { ...hit.proof, source_url: 'https://example.org/roster' } };
    expect(waElectionFallback(holdings, [{ office_key: target.slug, until: null }], [])).toEqual(
      [],
    );
    expect(waElectionFallback(holdings, [], [{ office_key: target.slug }])).toEqual([]);
    expect(waElectionFallback([...holdings, newer], [], [])).toEqual([newer]);
  });
});
