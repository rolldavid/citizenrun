import { describe, expect, it } from 'vitest';
import { election, office, jurisdiction, officeRef } from '../../bundle/testing/rows.ts';
import { loadSources } from '../../lib/data-files.ts';
import { result } from '../../stages/derive/zz-derive.fixtures.ts';
import { idPartySeats } from '../../stages/local/id-party.ts';
import type { RosterRead, StoredDirectories } from '../../stages/local/state.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { idRegisters, idPartyPage } from './id-party.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readIdParty } from './id-party.ts';
const [ada, bonneville, district] = idRegisters,
  day = '2026-12-21',
  checked = day + 'T04:00:00.000Z';
function head(s: (typeof idRegisters)[number]) {
  return '<title>' + s.title + '</title><h4>' + s.header + '</h4>';
}
function adaPage() {
  const chunks = new Map<string, string[]>();
  for (const code of ada.codes) {
    const ld = code.slice(0, 2),
      lines = chunks.get(ld) ?? [];
    lines.push(code + ': ' + (code === '1601' ? 'Taylor Sample' : '') + '<br>Vice: Blake Example');
    chunks.set(ld, lines);
  }
  return (
    head(ada) +
    [...chunks]
      .map(
        ([ld, lines]) =>
          '<p><strong>District ' +
          ld +
          ' Precinct Captains</strong><br>' +
          lines.join('<br>') +
          '</p>',
      )
      .join('')
  );
}
function fixture() {
  const x = idPartyPage(ada, adaPage(), day)?.[0];
  if (!x) throw Error('fixture row');
  const row = directoryHolderOf(x);
  if (!row) throw Error('invalid stored fixture');
  const slug = 'id-ada-county-democratic-party-precinct-committeeman-precinct-1601';
  const unit = jurisdiction('party:ID:16001:democratic', {
    kind: 'party',
    state: 'ID',
    name: ada.unit,
    census_active: true,
  });
  const shape = {
    office_type_id: 'party-precinct-committee',
    district_key: 'tiger:vtd:16001011601',
    jurisdiction_key: unit.source_key,
    party_selection: 'primary_ballot' as const,
    seats: 1,
    term_years: 2,
    partisan: true,
  };
  const o = office(slug, { ...shape, title: ada.unit + ' Precinct Committeeman, Precinct 1601' });
  const r = officeRef(slug, {
    ...shape,
    party: 'democratic',
    identity: unit.source_key + '|precinct-committeeman|' + shape.district_key,
    template_key: 'precinct-committeeman',
    county_geoid: '16001',
    jurisdiction_kind: 'party',
    ramp: 'precinct',
    schedule: 'id_party_primary',
    track_set: 'id_party_precinct_committee',
    template_seats: 1,
  });
  const d = '2026-05-19',
    key = slug + '|' + d + '|primary|democratic';
  const ballot = {
    source_key: key,
    kind: 'primary',
    party: 'democratic',
    turnout_class: 'primary',
  } as const;
  const e = election(slug, d, { ...ballot, elects_outright: true });
  const win = result(slug, d, {
    ...ballot,
    checked_at: checked,
    source_url:
      'https://results.voteidaho.gov/results/public/api/elections/ada-county-id/may2026/data',
    election_key: key,
    total_votes: 10,
    winner_votes: 10,
    margin_votes: null,
    contested: false,
    candidates: [{ name: 'Taylor Sample', votes: 10, party: 'democratic', winner: true }],
  });
  const read: RosterRead<StoredDirectories> = {
    state: 'ID',
    source: 'directories',
    read_at: checked,
    read_on: day,
    payload: { outcomes: { [ada.key]: 'ok' }, rows: [row] },
  };
  return {
    row,
    win,
    r,
    unit,
    input: {
      read,
      today: day,
      results: [win],
      elections: [e],
      units: [unit],
      refs: [r],
      offices: [o],
      blocked: new Set<string>(),
    },
  };
}
describe('Certified Idaho precinct results and public current rosters', () => {
  it('requires all numbered principal entries and never treats a vice, vacancy or contact as a serving member', () => {
    const html = adaPage(),
      rows = idPartyPage(ada, html, day);
    expect(rows).toHaveLength(1);
    expect(rows?.[0]?.holder?.full).toBe('Taylor Sample');
    expect(JSON.stringify(rows)).not.toContain('Blake');
    for (const bad of [
      'Vacant Seat',
      't@example.invalid',
      'Acting Captain',
      'Taylor Sample<br>Resigned',
      'Taylor Sample, Casey Example',
      '"Tay" Sample',
    ])
      expect(idPartyPage(ada, html.replace('Taylor Sample', bad), day)).toEqual([]);
    for (const valid of [
      'Taylor Sample, Jr.',
      'Taylor "Tay" Sample',
      'Taylor “Tay” Sample, III',
      "Taylor 'Tay' Sample",
      'Taylor ‘Tay’ Sample',
      'Taylor (Tay) Sample',
      'Maria de los Santos',
    ])
      expect(idPartyPage(ada, html.replace('Taylor Sample', valid), day)?.[0]?.holder?.full).toBe(
        valid,
      );
    for (const bad of [
      html.replace('1601:', '1602:'),
      html.replace('District 16', 'District 19'),
      html.replace('1601:', ''),
      html.replace(ada.title, 'Alternate County'),
      html + '<a href="/terms">Terms of use</a>',
    ])
      expect(idPartyPage(ada, bad, day)).toBeNull();
  });
  it('validates full sets of county officer cards and current-term district labels', () => {
    const cards =
      head(bonneville) +
      bonneville.codes
        .map(
          (code) =>
            '<div><div><p>' +
            (code === '1' ? 'Jamie Model' : 'Vacant') +
            '</p></div><div><p>Precinct ' +
            code +
            '</p></div></div>',
        )
        .join('');
    expect(idPartyPage(bonneville, cards, day)?.map((r) => r.seat)).toEqual(['1']);
    expect(idPartyPage(bonneville, cards.replace('Precinct 1', 'Precinct 7'), day)).toBeNull();
    expect(
      idPartyPage(bonneville, cards.replace('Jamie Model', 'Jamie Model</p><p>Alex Example'), day),
    ).toEqual([]);
    const html =
      head(district) +
      '<div>' +
      district.codes
        .map((c) => '<p>' + c + ' ' + (c === '1601' ? 'Alex Example' : 'Open') + '</p>')
        .join('') +
      '</div>';
    expect(idPartyPage(district, html, day)?.map((r) => r.seat)).toEqual(['1601']);
    expect(idPartyPage(district, html.replace('2026-2028', '2024-2026'), day)).toBeNull();
  });
  it('attaches original current proof and preserves the separate election link', () => {
    const { input, win } = fixture(),
      out = idPartySeats(input);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      name: 'Taylor Sample',
      rosterParty: 'democratic',
      since: null,
      termEnd: null,
      proof: {
        source_url: ada.url,
        second_source_url: win.source_url,
        checked_at: checked,
        confidence: 'medium',
      },
    });
    const smartQuoted = idPartyPage(
      ada,
      adaPage().replace('Taylor Sample', 'Taylor “Tay” Sample, Jr.'),
      day,
    )?.[0];
    const smartRow = smartQuoted && directoryHolderOf(smartQuoted);
    if (!smartRow) throw Error('missing smart-quoted fixture');
    expect(
      idPartySeats({
        ...input,
        read: { ...input.read, payload: { ...input.read.payload, rows: [smartRow] } },
        results: [
          {
            ...win,
            candidates: [
              { name: 'Taylor "Tay" Sample, Jr.', party: 'democratic', winner: true, votes: 10 },
            ],
          },
        ],
      }),
    ).toMatchObject([{ name: 'Taylor “Tay” Sample, Jr.', rosterParty: 'democratic' }]);
    const singleQuoted = idPartyPage(
      ada,
      adaPage().replace('Taylor Sample', 'Taylor ‘Tay’ Sample'),
      day,
    )?.[0];
    const singleRow = singleQuoted && directoryHolderOf(singleQuoted);
    if (!singleRow) throw Error('missing single-quoted fixture');
    expect(
      idPartySeats({
        ...input,
        read: { ...input.read, payload: { ...input.read.payload, rows: [singleRow] } },
        results: [
          {
            ...win,
            candidates: [
              { name: "Taylor 'Tay' Sample", party: 'democratic', winner: true, votes: 10 },
            ],
          },
        ],
      }),
    ).toMatchObject([{ name: 'Taylor ‘Tay’ Sample', rosterParty: 'democratic' }]);
    expect(
      placeDirectoryRows({
        ...input.read.payload,
        today: day,
        checkedAt: checked,
        units: input.units,
        offices: [],
      }).counts,
    ).toEqual({});
  });
  it('rejects changed winners, office keys, unavailable or stale readings and any competing record', () => {
    const { input, win, r, row, unit } = fixture(),
      { read } = input;
    expect(
      idPartySeats({
        ...input,
        results: [
          {
            ...win,
            candidates: [
              { name: 'Taylor T. Sample', party: 'democratic', winner: true, votes: 10 },
            ],
          },
        ],
      }),
    ).toEqual([]);
    expect(idPartySeats({ ...input, refs: [{ ...r, county_geoid: '16019' }] })).toEqual([]);
    expect(idPartySeats({ ...input, units: [unit, unit] })).toEqual([]);
    expect(idPartySeats({ ...input, blocked: new Set([r.slug]) })).toEqual([]);
    expect(idPartySeats({ ...input, today: '2026-12-29' })).toHaveLength(1);
    expect(idPartySeats({ ...input, today: '2026-12-20' })).toEqual([]);
    for (const change of [
      { outcomes: { [ada.key]: 'refused' } },
      { rows: [row, row] },
      { rows: [{ ...row, seat: '1602' }] },
      { rows: [{ ...row, roster_party: 'republican' as const }] },
      { rows: [{ ...row, quote: 'unknown' }] },
      { rows: [{ ...row, read_on: '2026-12-20' }] },
    ])
      expect(
        idPartySeats({ ...input, read: { ...read, payload: { ...read.payload, ...change } } }),
      ).toEqual([]);
  });
  it('reads public profiles transiently on approved hosts only and honors refusal', async () => {
    const sources = await loadSources(),
      bucket = createMemoryBucket();
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      stream(req) {
        expect(req).toMatchObject({ state: 'ID', class: 'adapter', transientStream: true });
        expect(req.followRedirect?.('https://example.invalid')).toBe(false);
        return Promise.resolve({ kind: 'challenge' as const, status: 403 });
      },
    };
    for (const s of idRegisters) {
      expect(sources.find((item) => item.id === s.key)).toMatchObject({
        state: 'ID',
        url: s.url,
        cadence: 'weekly',
      });
      expect(
        await readIdParty(fixtureContext({ bucket, fetcher, now: new Date(checked) }), s),
      ).toMatchObject({ kind: 'refused' });
    }
    expect(bucket.keys()).toEqual([]);
  });
});
