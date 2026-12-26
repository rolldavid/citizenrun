import { BJurisdictionSchema } from '@citizenrun/shared';
import { describe, it, expect } from 'vitest';
import { officeRef } from '../../bundle/testing/rows.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import {
  TWIN_FALLS,
  TWIN_FALLS_TERM_END,
  readTwinFalls,
  twinFallsHoldPeriod,
  twinFallsListing,
  twinFallsPeriod,
  twinFallsRows,
} from './id-twin-falls.ts';

const day = '2026-12-20';
const label = 'Republican-Party-Precinct-Committeemen-Updated-10-9-2026';
const url = 'https://twinfallscounty.org/wp-content/uploads/' + label + '.docx';
const html = '<h1>Precinct Committeemen</h1><a href="' + url + '">' + label + '</a>';
const numbered = (base: string, n: number) =>
  Array.from({ length: n }, (_, i) => base + ' ' + String(i + 1));
const labels = [
  ...numbered('Twin Falls', 26),
  ...numbered('Filer', 3),
  ...numbered('Buhl', 5),
  ...numbered('Kimberly', 4),
  'Castleford',
  'Murtaugh',
  'Hollister',
  'Hansen',
  'Maroa',
  'Deep Creek',
];
const fixture =
  '<w:tbl>' +
  labels
    .map(
      (place, i) =>
        '<w:tr>' +
        [
          place,
          'Avery',
          'Example' +
            String.fromCharCode(97 + Math.floor(i / 26)) +
            String.fromCharCode(97 + (i % 26)),
        ]
          .map((s) => '<w:tc><w:t>' + s + '</w:t></w:tc>')
          .join('') +
        '</w:tr>',
    )
    .join('') +
  '</w:tbl>';
describe('Twin Falls October 2026 precinct register', () => {
  it('accepts only the reviewed listing, complete labels and an unambiguous register', () => {
    expect(twinFallsListing(html)).toBe(true);
    for (const other of [
      html.replace('Precinct Committeemen', 'Candidates'),
      html.replace('10-9', '10-8'),
      html.replace('Republican', 'Democratic'),
      html + html,
    ])
      expect(twinFallsListing(other)).toBe(false);
    expect(twinFallsRows(fixture, day)).toHaveLength(44);
    for (const change of [
      fixture.replace('Twin Falls 5', 'Twin Falls 6'),
      fixture.replace('Twin Falls 8', 'TF 08'),
      fixture.replace('Exampleaa', 'Exampleab'),
      fixture.replace('Avery', 'Vacant'),
      fixture.replace('Avery', 'a@example.test'),
      fixture.replace('<w:tr>', '<w:tr><w:tc/>'),
      fixture + fixture,
    ])
      expect(twinFallsRows(change, day)).toBeNull();
    expect(twinFallsPeriod('2027-01-08')).toBe(true);
    expect(twinFallsPeriod(TWIN_FALLS_TERM_END)).toBe(true);
    expect(twinFallsPeriod('2028-05-24')).toBe(false);
    expect(twinFallsHoldPeriod('2028-05-24')).toBe(true);
    expect(twinFallsHoldPeriod('2028-07-22')).toBe(true);
    expect(twinFallsHoldPeriod('2028-07-23')).toBe(false);
    expect(twinFallsRows(fixture, '2027-01-08')).toHaveLength(44);
    for (const stale of ['2026-10-08', '2028-05-24'])
      expect(twinFallsRows(fixture, stale)).toBeNull();
  });
  it('requires a unique exact expanded precinct, party, date and office without inferring a term', () => {
    const row = twinFallsRows(fixture, day)?.[0];
    const saved = row && directoryHolderOf(row);
    if (!saved) throw Error('missing test row');
    const unit = BJurisdictionSchema.parse({
      name: row.unit.name,
      kind: 'party',
      state: 'ID',
      source_key: 'party:ID:16083:republican',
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
    });
    const district = 'tiger:vtd:16083832401';
    const office = {
      slug: 'fixture',
      jurisdictionKey: unit.source_key,
      officeTypeId: 'party-precinct-committee',
      seats: 1,
      label: null,
    };
    const ref = officeRef(office.slug, {
      jurisdiction_key: unit.source_key,
      jurisdiction_kind: 'party',
      district_key: district,
      office_type_id: office.officeTypeId,
      identity: unit.source_key + '|precinct-committeeman|' + district,
      template_key: 'precinct-committeeman',
      ramp: 'precinct',
      county_geoid: '16083',
      party: 'republican',
      party_selection: 'primary_ballot',
      partisan: true,
      seats: 1,
      template_seats: 1,
      schedule: 'id_party_primary',
      track_set: 'id_party_precinct_committee',
    });
    const record = {
      title: unit.name + ' Precinct Committeeman, Precinct TF 01',
      district_key: district,
      placeholder: false,
      partisan: true,
    };
    const input = {
      rows: [saved],
      today: day,
      checkedAt: day + 'T12:00:00Z',
      records: new Map([[office.slug, record]]),
      units: [unit],
      offices: [office],
      refs: [ref],
      outcomes: { [TWIN_FALLS.key]: 'ok' },
    };
    expect(placeDirectoryRows(input).holdings).toMatchObject([
      {
        officeKey: office.slug,
        seatLabel: 'TF 01',
        since: null,
        termEnd: null,
        proof: { source_url: TWIN_FALLS.url },
      },
    ]);
    for (const change of [
      { units: [unit, unit] },
      { refs: [] },
      { refs: [ref, ref] },
      { refs: [{ ...ref, party: 'democratic' as const }] },
      { refs: [{ ...ref, county_geoid: '16001' }] },
      { offices: [{ ...office, seats: 2 }] },
      { rows: [saved, saved] },
      { today: '2026-12-28' },
      { outcomes: { [TWIN_FALLS.key]: 'refused' } },
      { rows: [{ ...saved, quote: row.quote.replace('Twin Falls 1', 'Twin Falls 2') }] },
      { rows: [{ ...saved, body_page: 'https://example.test' }] },
      { rows: [{ ...saved, as_of: '2026-12-20' }] },
      { rows: [{ ...saved, term_start: day }] },
    ]) {
      expect(placeDirectoryRows({ ...input, ...change }).holdings).toEqual([]);
    }
    for (const delta of [
      { partisan: false },
      { placeholder: true },
      { district_key: 'tiger:vtd:16083832402' },
      { title: record.title + ' Ward' },
      { district_key: 'county_approx:' + unit.source_key },
    ]) {
      expect(
        placeDirectoryRows({ ...input, records: new Map([[office.slug, { ...record, ...delta }]]) })
          .holdings,
      ).toEqual([]);
    }
    // Remains current in January 2027 and enters the 60-day hold after the May 2028 primary term end.
    const jan8Row = twinFallsRows(fixture, '2027-01-08')?.[0];
    const jan8Saved = jan8Row && directoryHolderOf(jan8Row);
    if (!jan8Saved) throw Error('missing jan8 row');
    expect(
      placeDirectoryRows({
        ...input,
        rows: [jan8Saved],
        today: '2027-01-08',
        checkedAt: '2027-01-08T12:00:00Z',
      }).holdings[0]?.termEndedOn,
    ).toBeUndefined();
    const may23Row = twinFallsRows(fixture, '2028-05-23')?.[0];
    const may23Saved = may23Row && directoryHolderOf(may23Row);
    if (!may23Saved) throw Error('missing may23 row');
    const heldMay24 = placeDirectoryRows({
      ...input,
      rows: [may23Saved],
      today: '2028-05-24',
      checkedAt: '2028-05-24T12:00:00Z',
      outcomes: { [TWIN_FALLS.key]: 'not_found' },
      retainedChecks: { [TWIN_FALLS.key]: '2028-05-23T12:00:00Z' },
    }).holdings;
    expect(heldMay24).toHaveLength(1);
    expect(heldMay24[0]?.termEndedOn).toBe('2028-05-23');
    expect(
      placeDirectoryRows({
        ...input,
        rows: [may23Saved],
        today: '2028-07-23',
        checkedAt: '2028-07-23T12:00:00Z',
        outcomes: { [TWIN_FALLS.key]: 'not_found' },
        retainedChecks: { [TWIN_FALLS.key]: '2028-05-23T12:00:00Z' },
      }).holdings,
    ).toEqual([]);

    // Non-carried reads still respect the 7-day freshness limit; carried reads stay through day 60
    // (including across the 2027-01-07 review boundary) and expire on day 61.
    expect(
      placeDirectoryRows({
        ...input,
        today: '2026-12-27',
        checkedAt: '2026-12-27T12:00:00Z',
        attemptedAt: { [TWIN_FALLS.key]: day + 'T12:00:00Z' },
      }).holdings,
    ).toHaveLength(1);
    expect(
      placeDirectoryRows({
        ...input,
        today: '2026-12-28',
        checkedAt: '2026-12-28T12:00:00Z',
        attemptedAt: { [TWIN_FALLS.key]: day + 'T12:00:00Z' },
      }).holdings,
    ).toEqual([]);
    for (const dayCheck of ['2026-12-28', '2027-01-08', '2027-02-18'] as const) {
      const carried = placeDirectoryRows({
        ...input,
        today: dayCheck,
        checkedAt: dayCheck + 'T12:00:00Z',
        attemptedAt: { [TWIN_FALLS.key]: dayCheck + 'T12:00:00Z' },
        retainedChecks: { [TWIN_FALLS.key]: day + 'T12:00:00Z' },
        outcomes: { [TWIN_FALLS.key]: 'fetch_error' },
      });
      expect(carried.holdings, dayCheck).toHaveLength(1);
      expect(carried.holdings[0]?.carried, dayCheck).toBe(true);
      expect(carried.holdings[0]?.proof.checked_at, dayCheck).toBe(day + 'T12:00:00Z');
    }
    expect(
      placeDirectoryRows({
        ...input,
        today: '2027-02-19',
        checkedAt: '2027-02-19T12:00:00Z',
        attemptedAt: { [TWIN_FALLS.key]: '2027-02-19T12:00:00Z' },
        retainedChecks: { [TWIN_FALLS.key]: day + 'T12:00:00Z' },
        outcomes: { [TWIN_FALLS.key]: 'fetch_error' },
      }).holdings,
    ).toEqual([]);

    // A row read on 2027-01-06 survives a not_found read on 2027-01-08 through day 60 (2027-03-07)
    // and expires on day 61 (2027-03-08).
    const janRow = twinFallsRows(fixture, '2027-01-06')?.[0];
    const janSaved = janRow && directoryHolderOf(janRow);
    if (!janSaved) throw Error('missing jan test row');
    for (const dayCheck of ['2027-01-08', '2027-03-07'] as const) {
      const carried = placeDirectoryRows({
        ...input,
        rows: [janSaved],
        today: dayCheck,
        checkedAt: dayCheck + 'T12:00:00Z',
        attemptedAt: { [TWIN_FALLS.key]: dayCheck + 'T12:00:00Z' },
        retainedChecks: { [TWIN_FALLS.key]: '2027-01-06T12:00:00Z' },
        outcomes: { [TWIN_FALLS.key]: 'not_found' },
      });
      expect(carried.holdings, dayCheck).toHaveLength(1);
      expect(carried.holdings[0]?.carried, dayCheck).toBe(true);
      expect(carried.holdings[0]?.proof.checked_at, dayCheck).toBe('2027-01-06T12:00:00Z');
    }
    expect(
      placeDirectoryRows({
        ...input,
        rows: [janSaved],
        today: '2027-03-08',
        checkedAt: '2027-03-08T12:00:00Z',
        attemptedAt: { [TWIN_FALLS.key]: '2027-03-08T12:00:00Z' },
        retainedChecks: { [TWIN_FALLS.key]: '2027-01-06T12:00:00Z' },
        outcomes: { [TWIN_FALLS.key]: 'not_found' },
      }).holdings,
    ).toEqual([]);
  });
  it('does not retry or cache a refusal', async () => {
    const bucket = createMemoryBucket();
    let calls = 0;
    const fetcher = {
      ...fakeFetcher(bucket, {}),
      stream: () => {
        calls++;
        return Promise.resolve({
          kind: 'error' as const,
          status: 403,
          reason: 'http_status' as const,
        });
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(day) });
    expect((await readTwinFalls(ctx)).kind).toBe('refused');
    expect(calls).toBe(1);
    expect(bucket.keys()).toEqual([]);
  });
});
