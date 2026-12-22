import { BJurisdictionSchema } from '@citizenrun/shared';
import { describe, it, expect } from 'vitest';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { KANE_COMMITTEE, parseKane } from './il-kane.ts';
const day = '2026-12-20';
const locations: [string, string, number][] = [
  ['BIG ROCK', 'BR', 2],
  ['BURLINGTON', 'BU', 1],
  ['DUNDEE', 'DU', 35],
  ['KANEVILLE', 'KA', 1],
  ['ST. CHARLES', 'SC', 34],
  ['VIRGIL', 'VI', 2],
  ['AURORA', 'AU', 61],
  ['BATAVIA', 'BA', 22],
  ['BLACKBERRY', 'BB', 11],
  ['CAMPTON', 'CA', 12],
  ['ELGIN', 'EL', 52],
  ['GENEVA', 'GE', 20],
  ['HAMPSHIRE', 'HA', 5],
  ['PLATO', 'PL', 6],
  ['RUTLAND', 'RU', 14],
  ['SUGAR GROVE', 'SG', 14],
];
const seats = locations.flatMap(([name, code, count]) =>
  Array.from({ length: count }, (_, i) => ({
    label: name + ' ' + String(i + 1),
    id: code + String(i + 1).padStart(4, '0'),
  })),
);
const november =
  '<title>2026 General Election - Precincts Reporting - Kane County, IL</title><table>' +
  seats.map((s) => '<tr><td><a>' + s.id + '</a></td></tr>').join('') +
  '</table>';
const primary =
  '<title>2026 General Primary Contest Results - Kane County, IL</title><h1>2026 General Primary Results - Official Contest Results</h1>' +
  seats
    .flatMap((s) =>
      ['DEM', 'REP'].map(
        (p) =>
          '<div><h2>FOR PRECINCT COMMITTEEPERSON, ' +
          s.label +
          ' - ' +
          p +
          '</h2><table class="results"><tr><td>Alex R. Example (' +
          p +
          ')</td><td>32</td><td>100%</td></tr></table></div>',
      ),
    )
    .join('');
const line = (party: string, seat: string, status: string, name = 'Alex Robert Example') =>
  '<tr><td>' +
  party +
  '</td><td>' +
  seat +
  '</td><td>' +
  name +
  '</td><td>Private field</td><td>Private field</td><td>' +
  status +
  '</td></tr>';
const roster =
  '<title>Precinct Committeepersons</title><table><tr><th>Party</th><th>Precinct</th><th>Name</th><th>Address</th><th>Phone</th><th>Appointed</th></tr>' +
  seats
    .map((s) =>
      line('Democratic', s.label, ['BR0001', 'AU0001'].includes(s.id) ? 'Elected' : 'Appointed'),
    )
    .join('') +
  line('Republican', 'Big Rock 01', 'Elected') +
  line('Republican', 'Saint Charles 02', 'Elected') +
  '</table>';

function read(html = roster, election = primary) {
  const result = parseKane(html, election, november, day);
  if (result.kind !== 'ok') throw Error('no validated roster');
  return result.rows;
}
describe('Kane County public committee roster', () => {
  it('keeps serving roster evidence only and reconciles padded codes in reviewed townships', () => {
    const rows = read();
    expect(rows.map((r) => [r.seat, r.party])).toEqual([
      ['BIG ROCK 1', 'Democratic'],
      ['BIG ROCK 1', 'Republican'],
      ['ST. CHARLES 02', 'Republican'],
    ]);
    expect(rows[0]).toMatchObject({
      termStart: null,
      termEnd: null,
      asOf: null,
      sourceUrl: KANE_COMMITTEE.url,
      selection: 'elected',
    });
    expect(JSON.stringify(rows)).not.toContain('Private field');
  });
  it('never uses the primary to fill an appointment, absent or conflicting roster entry', () => {
    expect(read(roster.replace('Alex Robert Example', 'Alex David Example'))).toHaveLength(2);
    expect(read(roster.replace('Alex Robert Example', 'Al Example'))).toHaveLength(2);
    expect(read(roster.replace('Elected', 'Appointed'))).toHaveLength(2);
    expect(read(roster.replace('BIG ROCK 1', 'UNKNOWN'))).toHaveLength(2);
    expect(read(roster, primary.replace('32</td>', '0</td>'))).toHaveLength(2);
    expect(
      read(
        roster,
        primary.replace('</tr>', '</tr><tr><td>Other Example (DEM)</td><td>45</td></tr>'),
      ),
    ).toHaveLength(2);
    expect(
      read(
        roster,
        primary.replace(
          '</tr>',
          '</tr><tr><td>Other Example (DEM)</td><td>45</td><td>58%</td></tr>',
        ),
      ),
    ).toHaveLength(2);
    expect(
      read(
        roster,
        primary.replace(
          '</tr>',
          '</tr><tr><td>Other Example (DEM)</td><td>32</td><td>50%</td></tr>',
        ),
      ),
    ).toHaveLength(2);
    expect(
      read(
        roster,
        primary.replace(
          '</tr>',
          '</tr><tr><td>Other Example (DEM)</td><td>15</td><td>32%</td></tr>',
        ),
      ),
    ).toHaveLength(3);
    expect(
      read(
        roster.replace('Alex Robert Example', 'Alex "Al" Robert Example'),
        primary.replace('Alex R. Example', 'Alex “Al” R. Example'),
      ),
    ).toHaveLength(3);
    expect(
      read(
        roster.replace('Alex Robert Example', 'Alex "Al" Robert Example'),
        primary.replace('Alex R. Example', 'Alex "Bob" R. Example'),
      ),
    ).toHaveLength(2);
    expect(
      read(
        roster.replace('Alex Robert Example', 'Pat O’Brien'),
        primary.replace('Alex R. Example', "Pat O'Brien"),
      ),
    ).toHaveLength(3);
  });
  it('holds changed labels, duplicate precincts and stale or incomplete evidence', () => {
    for (const [a, b, c, d] of [
      [roster, primary, november, '2028-01-01'],
      [roster, primary.replace('Official', 'Unofficial'), november, day],
      [roster, primary.replace('BIG ROCK 1', 'BIG ROCK 2'), november, day],
      [roster, primary, november.replace('BR0001', 'BR0002'), day],
      [roster, primary, november.replace('BR0001', 'BR0003'), day],
      [roster.replace('BIG ROCK 2', 'BIG ROCK 01'), primary, november, day],
    ] as const)
      expect(parseKane(a, b, c, d).kind).toBe('format');
  });
  it('requires the full same seat in the same party even for a shared code', () => {
    const rows = read()
      .map(directoryHolderOf)
      .filter((r) => r !== null);
    const units = ['Democratic', 'Republican'].map((p) =>
      BJurisdictionSchema.parse({
        name: 'Kane County ' + p + ' Party',
        kind: 'party',
        state: 'IL',
        source_key: 'party:IL:17089:' + p.toLowerCase(),
        census_id: null,
        parent_key: null,
        population: null,
        website: null,
        timezone: null,
        budget_cents: null,
        budget_year: null,
        census_active: true,
        label_lng: null,
        label_lat: null,
        field_meta: {},
      }),
    );
    const offices = units.map((u) => ({
      slug: u.source_key.slice(15),
      jurisdictionKey: u.source_key,
      officeTypeId: 'party-precinct-committee',
      seats: 1,
      label: null,
    }));
    const records = new Map(
      offices.map((o, i) => [
        o.slug,
        {
          district_key: 'tiger:vtd:1708900BR01',
          title: (units[i]?.name ?? '') + ' Precinct Committeeperson, Precinct BIG ROCK 1',
          placeholder: false,
        },
      ]),
    );
    const args = { units, offices, records, rows, today: day, checkedAt: day + 'T12:00:00Z' };
    expect(placeDirectoryRows(args).holdings).toHaveLength(2);
    for (const change of [
      { today: '2026-12-28' },
      { rows: rows.map((r) => ({ ...r, source_url: 'https://example.test' })) },
      { rows: rows.map((r) => ({ ...r, quote: r.quote.replace('Elected', 'Appointed') })) },
      { rows: [...rows, ...rows] },
      {
        records: new Map(
          [...records].map(([k, r]) => [k, { ...r, district_key: 'tiger:vtd:1708900BR02' }]),
        ),
      },
    ])
      expect(placeDirectoryRows({ ...args, ...change }).holdings).toHaveLength(0);
  });
});
