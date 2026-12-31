import { describe, expect, it } from 'vitest';
import { spokane } from '../../sources/state-local-rosters/wa-spokane.ts';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { waElectedMember, waElectedSource } from '../../sources/state-local-rosters/wa-elected.ts';
import { directoryHolderOf, placeDirectoryRows, mergeRosterHolders } from '../s09-local.ts';
import { waElectionFallback, waInactiveReports, waRosterDistrict } from './wa-elected.ts';
const day = '2026-12-21';
function fixture(
  label = '02-101',
  geoid = '002101',
  county = 'pierce',
  seat = label,
  party: 'democratic' | 'republican' = 'democratic',
) {
  const s = waElectedSource('wa-' + county + '-elected-pcos');
  if (!s) throw Error('missing county');
  const r = waElectedMember(s, party, seat, 'Avery Example', day);
  const row = r && directoryHolderOf(r);
  if (!row) throw Error('missing fixture');
  const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
  const unit = jurisdiction('party:WA:' + s.fips + ':' + party, {
    state: 'WA',
    name: s.county + ' County ' + partyLabel + ' Party',
    kind: 'party',
  });
  const target = office('example-wa', {
    title: unit.name + ' Precinct Committee Officer, Precinct ' + label,
    office_type_id: 'party-precinct-committee',
    district_key: geoid.startsWith('precinct:') ? geoid : 'tiger:vtd:' + s.fips + geoid,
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
    party,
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
      { ...args, outcomes: { [s.key]: 'refused' } },
      { ...args, attemptedAt: { [s.key]: day + 'T12:00:00.000Z' } },
    ])
      expect(placeDirectoryRows(bad).holdings).toEqual([]);
    // Past day 7 stays preserved with its original check timestamp until replaced.
    expect(placeDirectoryRows({ ...args, today: '2026-12-29' }).holdings).toHaveLength(1);
  });

  it('retains prior good rows with original check day up to 60 days on failed, format, or not_found reads', () => {
    const { args, s } = fixture();
    const later = '2027-02-19'; // 60 days after 2026-12-21
    for (const outcome of ['failed', 'format', 'not_found'] as const) {
      const { holdings } = placeDirectoryRows({
        ...args,
        today: later,
        checkedAt: later + 'T10:00:00.000Z',
        attemptedAt: { [s.key]: later + 'T10:00:00.000Z' },
        retainedChecks: { [s.key]: args.checkedAt },
        outcomes: { [s.key]: outcome },
      });
      expect(holdings, outcome).toHaveLength(1);
      expect(holdings[0]?.carried, outcome).toBe(true);
      expect(holdings[0]?.proof.checked_at, outcome).toBe(args.checkedAt);
    }
    expect(
      placeDirectoryRows({
        ...args,
        today: '2028-12-01',
        checkedAt: '2028-12-01T10:00:00.000Z',
        attemptedAt: { [s.key]: '2028-12-01T10:00:00.000Z' },
        retainedChecks: { [s.key]: args.checkedAt },
        outcomes: { [s.key]: 'failed' },
      }).holdings,
    ).toEqual([]);
  });
  it('checks both the complete label and Census identifier on the reviewed county formats', () => {
    const pairs = [
      ['franklin', '001', '000001', 'Precinct 1'],
      ['douglas', '101', '000101', 'PCT 101'],
      ['yakima', '101', '000101', '0101'],
      ['grant', 'AIRPORT 2', '000057', 'Airport 2 057'],
      ['grays-harbor', 'ABERDEEN LAKE', '000038', 'Aberdeen Lake 38'],
      ['walla-walla', 'ABBOTT', '000031', 'Abbott 31'],
      ['wahkiakum', 'DEEP RIVER', '000001', '001 - Deep River'],
    ] as const;
    for (const [county, label, code, reported] of pairs) {
      const positive = fixture(label, code, county, reported);
      expect(placeDirectoryRows(positive.args).holdings).toHaveLength(1);
      expect(placeDirectoryRows(fixture(label, '000222', county, reported).args).holdings).toEqual(
        [],
      );
      expect(
        placeDirectoryRows(fixture('SOMETHING ELSE', code, county, reported).args).holdings,
      ).toEqual([]);
      expect(placeDirectoryRows(fixture(label, code, 'pierce', reported).args).holdings).toEqual(
        [],
      );
    }
    const { args, s, row } = fixture('001', '000001', 'franklin', 'Precinct 1');
    const r = waElectedMember(s, 'democratic', '001', 'Morgan Sample', day);
    const alias = r && directoryHolderOf(r);
    if (!alias) throw Error('missing alternative label');
    expect(placeDirectoryRows({ ...args, rows: [row, alias] }).holdings).toEqual([]);
  });
  it('withholds reused names where official 2026 precinct numbers changed', () => {
    expect(placeDirectoryRows(fixture('ADNA', '000001', 'lewis').args).holdings).toHaveLength(1);
    expect(placeDirectoryRows(fixture('ADNA', '000101', 'lewis').args).holdings).toEqual([]);
    expect(placeDirectoryRows(fixture('AENEAS', '000048', 'okanogan').args).holdings).toEqual([]);
    expect(placeDirectoryRows(fixture('HARR RURAL', '000015', 'lincoln').args).holdings).toEqual(
      [],
    );
  });
  it('keeps the three former stand-ins idle without matching Washington precinct references', () => {
    const king = fixture('SHL 32-0001', 'precinct:WA:53033:KI00000001', 'king');
    const old = fixture('SHL 32-0001', '000001', 'king');
    expect(waInactiveReports([]).size).toBe(3);
    expect(waInactiveReports([old.ref]).has(king.s.key)).toBe(true);
    expect(waInactiveReports([king.ref]).has(king.s.key)).toBe(false);
    expect(placeDirectoryRows(old.args).holdings).toEqual([]);
    expect(placeDirectoryRows(king.args).holdings).toHaveLength(1);
  });
  it('verifies state office code, party and printed label without reusing VTD aliases', () => {
    for (const [name, key, county, seat] of [
      ['EVERETT  9', 'precinct:WA:53061:SN10134077', 'snohomish', 'Everett 9'],
      ['001  CP3', 'precinct:WA:53035:KP00000001', 'kitsap', '001 CP3'],
      ['AENEAS', 'precinct:WA:53047:OK00001003', 'okanogan', 'AENEAS'],
      ['RITZVILLE WARD #1', 'precinct:WA:53001:AD00000111', 'adams', 'RITZVILLE WARD #1'],
      ['101', 'precinct:WA:53073:WM00000101', 'whatcom', '101'],
      ['102', 'precinct:WA:53077:YA00000102', 'yakima', '0102'],
      ['2', 'precinct:WA:53039:KT00000002', 'klickitat', '002'],
      ['NORTH – EAST', 'precinct:WA:53067:TH00000010', 'thurston', 'NORTH - EAST'],
      ['02-101', 'precinct:WA:53053:PI00002101', 'pierce', '02-101'],
    ] as const)
      expect(placeDirectoryRows(fixture(name, key, county, seat).args).holdings).toHaveLength(1);
    // Reject leading-zero numeric matching when two offices in the same county collide after stripping zeros.
    const y1 = fixture('102', 'precinct:WA:53077:YA00000102', 'yakima', '0102');
    const y2 = fixture('0102', 'precinct:WA:53077:YA00000102', 'yakima', '0102');
    const dupSlug = 'example-wa-dup';
    const y2Office = { ...y2.target, slug: dupSlug };
    const y2Ref = { ...y2.ref, slug: dupSlug };
    const y1FirstOffice = y1.args.offices[0];
    if (!y1FirstOffice) throw Error('missing office fixture');
    expect(
      placeDirectoryRows({
        ...y1.args,
        refs: [y1.ref, y2Ref],
        records: new Map([
          [y1.target.slug, y1.target],
          [dupSlug, y2Office],
        ]),
        offices: [...y1.args.offices, { ...y1FirstOffice, slug: dupSlug }],
      }).holdings,
    ).toEqual([]);
    for (const [name, key, county, seat] of [
      ['EVERETT 96', 'precinct:WA:53061:SN23828903', 'snohomish', 'Everett 96'],
      ['239', 'precinct:WA:53073:WM00000239', 'whatcom', '239'],
      ['CHEHALIS #10', 'precinct:WA:53041:LE00000210', 'lewis', 'CHEHALIS #10'],
      ['SHL 32-0001', 'precinct:WA:53033:KI00000002', 'king', 'SHL 32-0001'],
      ['SHL 32-0001', 'precinct:WA:53033:PI00000001', 'king', 'SHL 32-0001'],
      ['SHL 32-0001', 'precinct:WA:53053:PI00000001', 'king', 'SHL 32-0001'],
      ['001 CP3', 'precinct:WA:53035:KP00000005', 'kitsap', '001 CP3'],
      ['001', 'precinct:WA:53021:FR00000001', 'franklin', 'Precinct 1'],
    ] as const)
      expect(placeDirectoryRows(fixture(name, key, county, seat).args).holdings).toEqual([]);
  });
  it('uses the county report only as a fallback, withholds conflict and never duplicates proof', () => {
    const { args } = fixture('3100', 'precinct:WA:53063:SP00003100', 'spokane');
    const live = placeDirectoryRows(args).holdings[0];
    if (!live) throw Error('no Spokane fixture');
    const saved = { ...live, proof: { ...live.proof, source_url: spokane.url } };
    expect(waElectionFallback([saved], [], [])).toEqual([saved]);
    expect(waElectionFallback([saved, live], [], [])).toEqual([live]);
    expect(waElectionFallback([live, saved], [], [])).toEqual([live]);
    for (const other of [
      { ...saved, name: 'Morgan Example' },
      { ...saved, rosterParty: 'republican' as const },
      { ...saved, seatLabel: '3101' },
      live,
    ]) {
      expect(waElectionFallback([live, other], [], [])).toEqual([]);
    }
    expect(waElectionFallback([saved, live], [], [{ office_key: live.officeKey }])).toEqual([]);
    expect(
      placeDirectoryRows(fixture('7303', 'precinct:WA:53063:SP00007303', 'spokane').args).holdings,
    ).toEqual([]);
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

  it('matches Kitsap County 2026 precinct district keys in waRosterDistrict', () => {
    expect(
      waRosterDistrict('53035', 'tiger:vtd:53035000422', {
        district_key: 'precinct:WA:53035:KP00000422',
        partisan: true,
      }),
    ).toBe(true);
    expect(
      waRosterDistrict('53035', 'tiger:vtd:53035000422', {
        district_key: 'precinct:WA:53035:KP00000423',
        partisan: true,
      }),
    ).toBe(false);
    expect(
      waRosterDistrict('53035', 'tiger:vtd:53035000000', {
        district_key: 'precinct:WA:53035:KP00000000',
        partisan: true,
      }),
    ).toBe(false);
    expect(
      waRosterDistrict('53033', 'tiger:vtd:53033000422', {
        district_key: 'precinct:WA:53035:KP00000422',
        partisan: true,
      }),
    ).toBe(false);
  });

  it('places Clallam County Republican PCOs on both numbered and named VTDs while rejecting Democratic rows', () => {
    const clallam = waElectedSource('wa-clallam-elected-pcos');
    if (!clallam) throw Error('missing Clallam source');
    expect(
      waElectedMember(clallam, 'democratic', 'PORT ANGELES 101', 'Avery Example', day),
    ).toBeNull();
    expect(
      placeDirectoryRows(
        fixture('PORT ANGELES 101', '000101', 'clallam', 'PORT ANGELES 101', 'republican').args,
      ).holdings,
    ).toHaveLength(1);
    expect(
      placeDirectoryRows(
        fixture('BELLEVIEW', '000205', 'clallam', 'BELLEVIEW 205', 'republican').args,
      ).holdings,
    ).toHaveLength(1);
  });
});
