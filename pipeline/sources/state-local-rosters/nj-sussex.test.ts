import { Readable } from 'node:stream';
import { BJurisdictionSchema } from '@citizenrun/shared';
import { describe, it, expect } from 'vitest';
import { officeRef } from '../../bundle/testing/rows.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import {
  SUSSEX_2026,
  completeSussex,
  sussexLabel,
  sussexPrecincts,
} from '../../stages/expand/nj-sussex.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  SUSSEX_COMMITTEE,
  SUSSEX_REPUBLICAN_COMMITTEE,
  readSussex,
  readSussexRepublican,
  sussexGroups,
  sussexListing,
  sussexRepublicanGroups,
  sussexRepublicanListing,
  sussexRepublicanUnit,
  sussexRows,
  sussexUnit,
} from './nj-sussex.ts';
const day = '2026-12-21';
const codes =
  'ANDOVER BOROUGH|ANDOVER TOWNSHIP|BRANCHVILLE|BYRAM|FRANKFORD|FRANKLIN|FREDON|GREEN|HAMBURG|HAMPTON|HARDYSTON|HOPATCONG|LAFAYETTE|MONTAGUE|NEWTON|OGDENSBURG|SANDYSTON|SPARTA|STANHOPE|STILLWATER|SUSSEX|VERNON|WALPACK|WANTAGE'.split(
    '|',
  );
const sizes = [1, 6, 1, 6, 4, 3, 4, 4, 2, 4, 7, 12, 3, 3, 6, 2, 1, 14, 3, 3, 1, 20, 1, 8];
const labels = sizes.flatMap((n, i) =>
  Array.from({ length: n }, (_, j) =>
    [codes[i], String(i + 1).padStart(2, '0'), String(j + 1).padStart(2, '0')].join('-'),
  ),
);
const districts = labels.map((label) => {
  const [, town, seat] = label.split('-');
  return {
    source_key:
      'tiger:vtd:34037' + String(Number(town) * 5).padStart(3, '0') + String(seat).padStart(3, '0'),
    name: 'Precinct ' + String(sussexLabel(label)) + ' (2020 map)',
    level: 'special',
    jurisdiction_key: 'state:NJ',
    geometry_quality: 'exact',
  } as const;
});
const item = (x: number, y: number, str: string) => ({ x, y, str, width: 8 });
const fixture = (second = 'VACANCY', p = 'DEM') => [
  item(56, 150, 'ANDOVER BOROUGH-01-01'),
  item(56, 128, '1'),
  item(94, 129, 'DEM'),
  item(174, 129, 'Avery Meadow'),
  item(336, 129, 'ignore-contact'),
  item(56, 107, '1'),
  item(94, 108, p),
  item(174, 108, second),
];
const accepted = (items: ReturnType<typeof fixture>) =>
  sussexRows(sussexGroups([items], day) ?? new Map());
describe('Sussex clerk district pairs', () => {
  it('verifies the full 119 district map and honors the two Andovers', () => {
    expect(completeSussex(labels)).toBe(true);
    expect(completeSussex(labels.slice(1))).toBe(false);
    expect(sussexLabel('ANDOVER BOROUGH-02-01')).toBeNull();
    expect(sussexLabel('ANDOVER TOWNSHIP-02-01')).toBe('Andover township voting district 1');
    expect(sussexLabel('ANDOVER-01-01')).toBeNull();
    const now = new Date(day + 'T01:00:00Z');
    expect(sussexPrecincts(districts, day, now)?.size).toBe(119);
    expect(sussexPrecincts(districts.slice(1), day, now)).toBeNull();
    expect(sussexPrecincts(districts, '2027-04-01', new Date('2027-04-01T01:00:00Z'))?.size).toBe(
      119,
    );
    expect(sussexPrecincts(districts, '2027-06-08', now)).toBeNull();
  });
  it('rejects changed or stale source links and withholds incomplete or ambiguous pairs', () => {
    const html =
      '<p>' +
      SUSSEX_2026.quote +
      '</p><li>Current list of <a href="' +
      SUSSEX_2026.democratic +
      '">Democratic County Committee members (PDF)</a></li>';
    expect(sussexListing(html)).toBe(true);
    expect(sussexListing(html.replace('Current', 'Prior'))).toBe(false);
    expect(sussexListing(html.replace('4830', '4831'))).toBe(false);
    const rows = accepted(fixture());
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain('ignore-contact');
    expect(accepted(fixture('Casey Quill'))).toHaveLength(2);
    expect(accepted(fixture('Casey Quill, Jr.'))).toHaveLength(2);
    expect(accepted(fixture('  Casey  Quill '))).toHaveLength(2);
    expect(accepted(fixture('Maria de los Santos'))).toHaveLength(2);
    for (const bad of [
      fixture('Casey Quill', 'REP'),
      fixture('Avery Meadow'),
      fixture('Casey Quill test@example.test'),
      fixture('Casey Quill, Robin Sample'),
      fixture('Casey Quill / Robin Sample'),
      fixture().slice(0, 5),
      [...fixture(), ...fixture()],
    ])
      expect(accepted(bad)).toEqual([]);
  });
  it('requires all two-seat S04 bindings and no additional term assumptions', () => {
    const row = accepted(fixture())[0];
    const saved = row && directoryHolderOf(row);
    if (!saved) throw Error('missing fixture');
    const unit = BJurisdictionSchema.parse({
      name: sussexUnit,
      kind: 'party',
      state: 'NJ',
      source_key: 'party:NJ:34037:democratic',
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
    const refs = districts.map((d, i) =>
      officeRef('sussex-' + String(i), {
        jurisdiction_key: unit.source_key,
        jurisdiction_kind: 'party',
        district_key: d.source_key,
        office_type_id: 'party-precinct-committee',
        identity: unit.source_key + '|county-committee-member|' + d.source_key,
        template_key: 'county-committee-member',
        ramp: 'precinct',
        county_geoid: '34037',
        party: 'democratic',
        party_selection: 'primary_ballot',
        partisan: true,
        seats: 2,
        template_seats: 2,
        schedule: 'nj_party_county_committee',
        track_set: 'nj_party_county_committee',
      }),
    );
    const records = new Map(
      refs.map((r, i) => [
        r.slug,
        {
          title:
            sussexUnit +
            ' County Committee Member, Precinct ' +
            String(sussexLabel(labels[i] ?? '')),
          placeholder: false,
          partisan: true,
          district_key: r.district_key,
        },
      ]),
    );
    const offices = refs.map((r) => ({
      slug: r.slug,
      seats: r.seats,
      label: null,
      officeTypeId: r.office_type_id,
      jurisdictionKey: unit.source_key,
    }));
    const input = {
      refs,
      units: [unit],
      rows: [saved],
      records,
      offices,
      today: day,
      checkedAt: day + 'T02:00:00Z',
      outcomes: { [SUSSEX_COMMITTEE.key]: 'ok' },
    };
    expect(placeDirectoryRows(input).holdings).toMatchObject([
      { officeKey: 'sussex-0', since: null, termEnd: null, rosterParty: 'democratic' },
    ]);
    expect(placeDirectoryRows({ ...input, today: '2026-12-30' }).holdings).toHaveLength(1);
    for (const change of [
      { refs: refs.slice(1) },
      { rows: [saved, saved] },
      { outcomes: { [SUSSEX_COMMITTEE.key]: 'refused' } },
      { rows: [{ ...saved, as_of: '2026-05-18' }] },
      { rows: [{ ...saved, body_page: SUSSEX_2026.republican }] },
      { today: '2027-06-08' },
      { units: [unit, unit] },
    ])
      expect(placeDirectoryRows({ ...input, ...change }).holdings).toEqual([]);

    const later = '2027-02-19'; // 60 days after 2026-12-21
    for (const outcome of ['failed', 'format', 'not_found'] as const) {
      const { holdings } = placeDirectoryRows({
        ...input,
        today: later,
        checkedAt: later + 'T02:00:00Z',
        attemptedAt: { [SUSSEX_COMMITTEE.key]: later + 'T02:00:00Z' },
        retainedChecks: { [SUSSEX_COMMITTEE.key]: input.checkedAt },
        outcomes: { [SUSSEX_COMMITTEE.key]: outcome },
      });
      expect(holdings, outcome).toHaveLength(1);
      expect(holdings[0]?.carried, outcome).toBe(true);
      expect(holdings[0]?.proof.checked_at, outcome).toBe(input.checkedAt);
    }
    expect(
      placeDirectoryRows({
        ...input,
        today: '2027-06-08',
        checkedAt: '2027-06-08T02:00:00Z',
        attemptedAt: { [SUSSEX_COMMITTEE.key]: '2027-06-08T02:00:00Z' },
        retainedChecks: { [SUSSEX_COMMITTEE.key]: input.checkedAt },
        outcomes: { [SUSSEX_COMMITTEE.key]: 'failed' },
      }).holdings,
    ).toEqual([]);
  });

  it('accepts a valid 30-page Sussex PDF served one byte longer when all 119 districts pass', async () => {
    const listingHtml =
      '<p>' +
      SUSSEX_2026.quote +
      '</p><li>Current list of <a href="' +
      SUSSEX_2026.democratic +
      '">Democratic County Committee members (PDF)</a></li>';
    const fullPages: ReturnType<typeof fixture>[] = Array.from({ length: 30 }, () => []);
    fullPages[0]?.push(
      item(41, 750, 'Democratic County Committee'),
      item(41, 730, 'NOV 9, 2026'),
      item(174, 710, 'Member Name'),
    );
    labels.forEach((lbl, idx) => {
      const targetPage = fullPages[idx % 30];
      const baseY = 650 - Math.floor(idx / 30) * 80;
      const districtNum = String(Number(lbl.slice(-2)));
      targetPage?.push(
        item(56, baseY, lbl),
        item(56, baseY - 20, districtNum),
        item(94, baseY - 20, 'DEM'),
        item(174, baseY - 20, idx === 0 ? 'Avery Meadow' : 'VACANCY'),
        item(56, baseY - 40, districtNum),
        item(94, baseY - 40, 'DEM'),
        item(174, baseY - 40, 'VACANCY'),
      );
    });
    const run = async (pdfPayload: Buffer, useCustomParser = true) => {
      const bucket = createMemoryBucket();
      const fetcher: Fetcher = {
        ...fakeFetcher(bucket, {}),
        async stream(req, consume) {
          const payload = req.url === SUSSEX_2026.listing ? Buffer.from(listingHtml) : pdfPayload;
          await consume(Readable.from([payload]), {
            status: 200,
            contentType: req.url === SUSSEX_2026.listing ? 'text/html' : 'application/pdf',
            etag: null,
            lastModified: null,
            contentRange: null,
            contentLength: payload.length,
          });
          return {
            kind: 'streamed',
            bytes: payload.length,
            finalUrl: req.url,
            status: 200,
            aborted: false,
          };
        },
      };
      const ctx = fixtureContext({ bucket, fetcher, now: new Date(`${day}T02:00:00Z`) });
      return useCustomParser ? readSussex(ctx, () => Promise.resolve(fullPages)) : readSussex(ctx);
    };
    const base = await run(Buffer.from('%PDF-sussex'));
    const longer = await run(Buffer.from('%PDF-sussex\n'));
    expect(base.kind).toBe('ok');
    expect(longer.kind).toBe('ok');
    if (base.kind === 'ok' && longer.kind === 'ok') {
      expect(longer.rows).toHaveLength(1);
      expect(longer.rows).toEqual(base.rows);
    }
    expect((await run(Buffer.from('%PDF-corrupt'), false)).kind).toBe('format');
  });

  it('reads and places the 22-page Sussex Republican committee list with E/A selection and blank-cell vacancies', async () => {
    const repHtml =
      '<p>' +
      SUSSEX_2026.quote +
      '</p><li>Current list of <a href="' +
      SUSSEX_2026.republican +
      '">Republican County Committee members (PDF)</a></li>';
    expect(sussexRepublicanListing(repHtml)).toBe(true);
    expect(sussexRepublicanListing(repHtml.replace('4341', '4342'))).toBe(false);

    const repPages: ReturnType<typeof fixture>[] = Array.from({ length: 22 }, () => []);
    repPages[0]?.push(
      item(41, 738, 'SUSSEX COUNTY'),
      item(41, 729, 'Republican County Committee Membership'),
      item(118, 714, 'UPDATED: 05/18/2026'),
      item(144, 691, 'Voter Name'),
      // Non-district municipal chair row (no district number at x=41) must be skipped.
      item(92, 670, 'REP'),
      item(144, 670, 'Jordan Chair'),
      item(363, 670, 'MC'),
    );
    labels.forEach((lbl, idx) => {
      const targetPage = repPages[idx % 22];
      const baseY = 640 - Math.floor(idx / 22) * 80;
      const districtNum = String(Number(lbl.slice(-2)));
      targetPage?.push(
        item(41, baseY, lbl),
        item(41, baseY - 20, districtNum),
        item(92, baseY - 20, 'REP'),
      );
      if (idx === 0) {
        targetPage?.push(
          item(144, baseY - 20, 'Morgan Cedar'),
          item(312, baseY - 20, 'E'),
          item(41, baseY - 40, districtNum),
          item(92, baseY - 40, 'REP'),
          item(144, baseY - 40, 'Taylor Pine'),
          item(315, baseY - 40, 'A'),
        );
      } else if (idx === 1) {
        // Blank voter-name cell (as in Stanhope District 2) counts as vacancy without dropping the pair.
        targetPage?.push(
          item(144, baseY - 20, 'Casey Spruce'),
          item(312, baseY - 20, 'E'),
          item(41, baseY - 40, districtNum),
          item(92, baseY - 40, 'REP'),
        );
      } else {
        targetPage?.push(
          item(144, baseY - 20, 'VACANCY'),
          item(41, baseY - 40, districtNum),
          item(92, baseY - 40, 'REP'),
          item(144, baseY - 40, 'VACANCY'),
        );
      }
    });

    const parsedGroups = sussexRepublicanGroups(repPages, day);
    expect(parsedGroups?.size).toBe(119);
    const parsedRows = sussexRows(parsedGroups ?? new Map());
    expect(parsedRows).toHaveLength(3);
    expect(parsedRows.map((r) => [r.holder?.full, r.selection, r.party, r.asOf])).toEqual([
      ['Morgan Cedar', 'elected', 'republican', '2026-05-18'],
      ['Taylor Pine', 'appointed', 'republican', '2026-05-18'],
      ['Casey Spruce', 'elected', 'republican', '2026-05-18'],
    ]);

    const bucket = createMemoryBucket();
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        const payload =
          req.url === SUSSEX_2026.listing ? Buffer.from(repHtml) : Buffer.from('%PDF-sussex-rep');
        await consume(Readable.from([payload]), {
          status: 200,
          contentType: req.url === SUSSEX_2026.listing ? 'text/html' : 'application/pdf',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: payload.length,
        });
        return {
          kind: 'streamed',
          bytes: payload.length,
          finalUrl: req.url,
          status: 200,
          aborted: false,
        };
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(`${day}T02:00:00Z`) });
    const read = await readSussexRepublican(ctx, () => Promise.resolve(repPages));
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') throw Error('expected ok');
    expect(read.rows).toHaveLength(3);

    // Verify Stage 9 placement onto party:NJ:34037:republican precinct offices.
    const repUnit = BJurisdictionSchema.parse({
      name: sussexRepublicanUnit,
      kind: 'party',
      state: 'NJ',
      source_key: 'party:NJ:34037:republican',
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
    const repRefs = districts.map((d, i) =>
      officeRef('sussex-rep-' + String(i), {
        jurisdiction_key: repUnit.source_key,
        jurisdiction_kind: 'party',
        district_key: d.source_key,
        office_type_id: 'party-precinct-committee',
        identity: repUnit.source_key + '|county-committee-member|' + d.source_key,
        template_key: 'county-committee-member',
        ramp: 'precinct',
        county_geoid: '34037',
        party: 'republican',
        party_selection: 'primary_ballot',
        partisan: true,
        seats: 2,
        template_seats: 2,
        schedule: 'nj_party_county_committee',
        track_set: 'nj_party_county_committee',
      }),
    );
    const repRecords = new Map(
      repRefs.map((r, i) => [
        r.slug,
        {
          title:
            sussexRepublicanUnit +
            ' County Committee Member, Precinct ' +
            String(sussexLabel(labels[i] ?? '')),
          placeholder: false,
          partisan: true,
          district_key: r.district_key,
        },
      ]),
    );
    const repOffices = repRefs.map((r) => ({
      slug: r.slug,
      seats: r.seats,
      label: null,
      officeTypeId: r.office_type_id,
      jurisdictionKey: repUnit.source_key,
    }));
    const savedRows = read.rows.map((r) => directoryHolderOf(r)).filter((r) => r !== null);
    const placed = placeDirectoryRows({
      refs: repRefs,
      units: [repUnit],
      rows: savedRows,
      records: repRecords,
      offices: repOffices,
      today: day,
      checkedAt: day + 'T02:00:00Z',
      outcomes: { [SUSSEX_REPUBLICAN_COMMITTEE.key]: 'ok' },
    });
    expect(placed.holdings).toHaveLength(3);
    expect(placed.holdings.map((h) => [h.officeKey, h.rosterParty])).toEqual([
      ['sussex-rep-0', 'republican'],
      ['sussex-rep-0', 'republican'],
      ['sussex-rep-1', 'republican'],
    ]);
  });
});
