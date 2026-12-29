import { Readable } from 'node:stream';
import { expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import {
  leagueFallback,
  leagueRotation,
  municipalMayorTargets,
} from '../../stages/local/municipal-mayors.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  MASC,
  mascCouncilSize,
  mascDay,
  mascDays,
  mascMayor,
  mascOfficials,
  mascLinks,
  mascProfileMeta,
  mascUnitFact,
  readMascGroups,
} from './sc-masc.ts';

const today = '2026-12-20',
  checkedAt = today + 'T22:00:00Z';
const t = {
  kind: 'town' as const,
  county: 'Fixture County',
  city: 'Little Example',
  place: '4500500',
};
const url = 'https://www.masc.sc/municipality/little-example';
const line =
  '<tr><td><a href="/municipality/little-example">Little Example</a></td><td></td><td>Fixture County</td><td></td><td></td></tr>';
const index =
  '<a href="?page=6">Next</a><table><thead><tr><th>Municipality</th><th>Population</th><th>County</th><th>Region</th><th>Legislators</th></tr></thead><tbody>' +
  line +
  '</tbody></table>';
const mayor =
  '<tr><td><strong>Mayor</strong></td><td>Lee Example<i class="far fa-award"></i></td></tr>';
const html =
  '<h1 class="title">Town of Little Example</h1><div><div class="views-label-name">County</div><div class="field-content">Fixture County</div></div><div class="field--name-regular-election-date"><div class="field__label">Election Date</div><div class="field__item">1st Tuesday after 1st Monday in November of odd years</div></div><div class="field--name-method-of-representation"><div class="field__label">Method of Representation</div><div class="field__item">Single member</div></div><h2>Municipal Officials</h2><div class="content"><table><tbody>' +
  mayor +
  '<tr><td><strong>Councilmember</strong></td><td>Casey Sample</td></tr></tbody></table></div><p>private@example.org</p>';
function model() {
  const city = jurisdiction('census:999001', {
    kind: 'city',
    state: 'SC',
    census_active: true,
    name: t.city + ' town',
  });
  const county = jurisdiction('census:999002', {
    kind: 'county',
    state: 'SC',
    census_active: true,
    name: t.county,
  });
  const o = office('sc-fixture-town-mayor', {
    office_type_id: 'mayor',
    title: city.name + ' Mayor',
    jurisdiction_key: city.source_key,
    district_key: 'tiger:place:' + t.place,
    seats: 1,
  });
  const refs = [
    officeRef('sc-fixture-county', {
      jurisdiction_kind: 'county',
      jurisdiction_key: county.source_key,
      district_key: 'tiger:county:45001',
      county_geoid: '45001',
    }),
    officeRef(o.slug, {
      jurisdiction_kind: 'city',
      jurisdiction_key: city.source_key,
      district_key: o.district_key,
      template_key: 'mayor',
      office_type_id: 'mayor',
      county_geoid: '45001',
    }),
  ];
  const parsed = mascMayor(html, t, url, today);
  if (!parsed) throw Error();
  const row = directoryHolderOf(parsed);
  if (!row) throw Error();
  return {
    units: [city, county],
    offices: [bodyOfficeOf(o)],
    refs,
    records: new Map([[o.slug, o]]),
    rows: [row],
    today,
    checkedAt,
  };
}
it('requires one exact municipal profile on the published index', () => {
  expect(mascLinks(index, [t])?.profiles).toEqual([{ url, target: t }]);
  expect(mascLinks(index.replace(line, line + line), [t])).toBeNull();
  for (const changed of [
    index.replace('Fixture County', 'Fixture County Other County'),
    index.replace('little-example', 'another'),
    index.replace('little-example', 'little-example?foo'),
  ]) {
    expect(mascLinks(changed, [t])?.profiles).toEqual([]);
  }
  const stTarget = { ...t, city: 'St. Example' };
  const stIndex = index
    .replace('Little Example', 'Saint Example')
    .replace('little-example', 'st-example');
  expect(mascLinks(stIndex, [stTarget])?.profiles).toEqual([
    { url: 'https://www.masc.sc/municipality/st-example', target: stTarget },
  ]);
  expect(
    mascMayor(
      html.replace('Little Example', 'Saint Example'),
      stTarget,
      'https://www.masc.sc/municipality/st-example',
      today,
    )?.holder?.full,
  ).toBe('Lee Example');
});
it('retains election cadence and representation as evidence only, withholds mixed or recently elected names', () => {
  const row = mascMayor(html, t, url, today);
  expect(row).toMatchObject({
    holder: { full: 'Lee Example' },
    officeTitle: 'Mayor',
    termStart: null,
    termEnd: null,
    asOf: null,
    party: null,
    selection: null,
  });
  expect(JSON.stringify(row)).not.toMatch(/Casey|@/);
  const mixed = 'Combination single member and at large';
  expect(mascMayor(html.replace('Single member', mixed), t, url, today)?.quote).toContain(mixed);
  // Even-year November schedules are also accepted (while leagueFallback preserves any loaded
  // November 2026 certified winner).
  expect(mascMayor(html.replace('odd years', 'even years'), t, url, today)).toMatchObject({
    officeTitle: 'Mayor',
    holder: { full: 'Lee Example' },
    electionMonth: 11,
  });
  for (const changed of [
    html.replace('November of odd years', 'April of even years'),
    html.replace('November', 'June'),
    html.replace('Mayor', 'Former Mayor'),
    html.replace(mayor, mayor + mayor),
    html.replace('Lee Example', 'Vacant Office'),
    html.replace('Lee Example', 'private@example.org'),
    html.replace('fa-award', 'fa-unknown'),
  ]) {
    const held = mascMayor(changed, t, url, today);
    expect(held).toMatchObject({ officeTitle: null, holder: null });
    expect(held?.quote).toContain('Method of Representation … Single member');
    expect(held?.quote).toContain('Election Date');
    expect(held?.quote).not.toMatch(/Example<i|Lee|@/);
  }
  for (const changed of [
    html.replace('Town of', 'City of'),
    html.replace('Fixture County', 'Other County'),
    html.replace('odd years', 'maybe years'),
    html.replace('Single member', 'unspecified'),
    html.replace('Municipal Officials', 'Candidates'),
  ])
    expect(mascMayor(changed, t, url, today)).toBeNull();
  expect(mascMayor(html, t, url, '2027-11-01')).toBeNull();
  expect(mascMayor(html.replace('November', 'April'), t, url, '2027-04-01')?.holder).toBeNull();
});
it('expires a cached April profile before the regular election month', () => {
  const f = model();
  const parsed = mascMayor(html.replace('November', 'April'), t, url, '2027-03-31');
  if (!parsed) throw Error();
  const row = directoryHolderOf(parsed);
  if (!row) throw Error();
  const last = { ...f, rows: [row], today: '2027-03-31', checkedAt: '2027-03-31T22:00:00Z' };
  expect(placeDirectoryRows(last).holdings).toHaveLength(1);
  expect(placeDirectoryRows({ ...last, today: '2027-04-01' }).holdings).toHaveLength(0);
});
it('rechecks geography and proof with single mayor precedence over the association', () => {
  const f = model();
  expect(municipalMayorTargets(f, 'SC')).toMatchObject([t]);
  const h = placeDirectoryRows(f).holdings;
  expect(h).toHaveLength(1);
  const later = {
    ...f,
    today: '2026-12-21',
    checkedAt: '2026-12-21T03:00:00Z',
    rows: f.rows.map((r) => ({ ...r, read_on: '2026-12-21' })),
  };
  expect(placeDirectoryRows(later).holdings).toHaveLength(1);
  const first = h[0];
  if (!first) throw Error();
  expect(leagueFallback(h, [], [{ office_key: first.officeKey }])).toEqual([]);
  for (const change of [
    { rows: [...f.rows, ...f.rows] },
    { rows: f.rows.map((r) => ({ ...r, quote: r.quote.replace('November', 'June') })) },
    { rows: f.rows.map((r) => ({ ...r, source_url: r.source_url + 'x' })) },
    { rows: f.rows.map((r) => ({ ...r, directory: 'sc-masc-42' })) },
    { rows: f.rows.map((r) => ({ ...r, unit_kind: 'city' as const })) },
    { refs: f.refs.map((r) => ({ ...r, county_geoid: '45003' })) },
    { rows: f.rows.map((r) => ({ ...r, term_start: '2026' })) },
  ])
    expect(placeDirectoryRows({ ...f, ...change }).holdings).toHaveLength(0);
  expect(placeDirectoryRows({ ...f, today: '2026-12-28' }).holdings).toHaveLength(1);
});
it('reads linked pages for the selected group and holds the entire host on refusal', async () => {
  const keys = await loadSources();
  for (const id of mascDays)
    expect(keys.find((s) => s.id === id)).toMatchObject({
      url: MASC,
      state: 'SC',
      cadence: 'weekly',
    });
  expect(mascDay(today)).toBe('sc-masc-3');
  expect(leagueRotation(today, { 'sc-masc-0': 'refused' }, 'SC').skip).toHaveLength(7);
  const calls: string[] = [],
    bucket = createMemoryBucket();
  let challenged = false;
  const fetcher: Fetcher = {
    ...fakeFetcher(bucket, {}),
    async stream(req, consume) {
      calls.push(req.url);
      expect(req.transientStream).toBe(true);
      expect(req.followRedirect?.(MASC)).toBe(false);
      if (challenged && req.url !== MASC) return { kind: 'challenge', status: 403 };
      const bytes = Buffer.from(
        req.url === url
          ? html
          : req.url.endsWith('/more-example')
            ? html.replace('Little Example', 'More Example')
            : req.url === MASC + '?page=7'
              ? index
                  .replace('Little Example', 'More Example')
                  .replace('little-example', 'more-example')
              : index.replace('Next</a>', 'Next</a><a href="?page=7">Also</a>'),
      );
      await consume(Readable.from([bytes]), {
        contentType: 'text/html',
        status: 200,
        contentLength: bytes.length,
        contentRange: null,
        lastModified: null,
        etag: null,
      });
      return {
        kind: 'streamed',
        bytes: bytes.length,
        status: 200,
        finalUrl: req.url,
        aborted: false,
      };
    },
  };
  const ctx = fixtureContext({ bucket, fetcher, now: new Date(checkedAt) });
  const skip = new Set(mascDays.filter((k) => k !== 'sc-masc-3' && k !== 'sc-masc-4'));
  const targets = [t, { ...t, city: 'More Example', place: '4500501' }];
  const reads = await readMascGroups(ctx, targets, skip);
  expect(reads).toMatchObject([
    {
      kind: 'ok',
      directory: 'sc-masc-3',
      rows: [
        { directory: 'sc-masc-3', officeTitle: 'Mayor' },
        { directory: 'sc-masc-3', officeTitle: 'Councilmember' },
      ],
    },
    {
      kind: 'ok',
      directory: 'sc-masc-4',
      rows: [
        { directory: 'sc-masc-4', officeTitle: 'Mayor', readOn: today },
        { directory: 'sc-masc-4', officeTitle: 'Councilmember', readOn: today },
      ],
    },
  ]);
  expect(calls).toEqual([
    MASC,
    MASC + '?page=6',
    url,
    MASC + '?page=7',
    url.replace('little', 'more'),
  ]);
  calls.length = 0;
  expect(await readMascGroups(ctx, targets, new Set(mascDays))).toEqual([]);
  expect(calls).toEqual([]);
  challenged = true;
  expect(await readMascGroups(ctx, targets, skip)).toMatchObject([{ kind: 'refused' }]);
  expect(calls.at(-1)).toBe(MASC + '?page=6');
});

it('keeps Councilmember rows from MASC profiles for odd-year schedules and places them on placeholder councils', () => {
  const multiHtml = html.replace(
    '<tr><td><strong>Councilmember</strong></td><td>Casey Sample</td></tr>',
    '<tr><td><strong>Councilmember</strong></td><td>Casey Sample<i class="far fa-award"></i></td></tr>' +
      '<tr><td><strong>Councilmember</strong></td><td>Jordan Tester</td></tr>' +
      '<tr><td><strong>Councilmember</strong></td><td>Vacant Seat</td></tr>' +
      '<tr><td><strong>Clerk</strong></td><td>Staff Clerk</td></tr>',
  );
  const parsed = mascOfficials(multiHtml, t, url, today);
  expect(parsed.map((r) => [r.officeTitle, r.bodyName, r.holder?.full])).toEqual([
    ['Mayor', null, 'Lee Example'],
    ['Councilmember', 'Municipal Council', 'Casey Sample'],
    ['Councilmember', 'Municipal Council', 'Jordan Tester'],
  ]);
  expect(JSON.stringify(parsed)).not.toMatch(/@|Staff Clerk|Vacant/);

  // Even-year November schedule also emits mayor and councilmember rows, while leagueFallback
  // ensures an existing certified winner for that town is never displaced.
  const evenParsed = mascOfficials(multiHtml.replace('odd years', 'even years'), t, url, today);
  expect(evenParsed.map((r) => [r.officeTitle, r.bodyName, r.holder?.full])).toEqual([
    ['Mayor', null, 'Lee Example'],
    ['Councilmember', 'Municipal Council', 'Casey Sample'],
    ['Councilmember', 'Municipal Council', 'Jordan Tester'],
  ]);
  // Even-year April schedule stays withheld.
  const evenApril = mascOfficials(
    multiHtml.replace('November of odd years', 'April of even years'),
    t,
    url,
    today,
  );
  expect(evenApril).toHaveLength(1);
  expect(evenApril[0]).toMatchObject({ officeTitle: null, holder: null });

  const f = model();
  const city = f.units.find((u) => u.kind === 'city');
  if (city === undefined) throw new Error('Expected city unit in fixture');
  const councilOffice = office('sc-fixture-town-council', {
    office_type_id: 'city-council',
    title: city.name + ' Municipal Council',
    jurisdiction_key: city.source_key,
    district_key: 'tiger:place:' + t.place,
    seats: 1,
    placeholder: true,
  });
  const councilRef = officeRef(councilOffice.slug, {
    jurisdiction_kind: 'city',
    jurisdiction_key: city.source_key,
    district_key: councilOffice.district_key,
    template_key: 'city-council-placeholder',
    office_type_id: 'city-council',
    county_geoid: '45001',
    seats: 1,
  });
  const storedRows = parsed.map(directoryHolderOf).filter((r) => r !== null);
  const placed = placeDirectoryRows({
    ...f,
    offices: [...f.offices, bodyOfficeOf(councilOffice)],
    records: new Map([...f.records, [councilOffice.slug, councilOffice]]),
    refs: [...f.refs, councilRef],
    rows: storedRows,
  });
  expect(placed.holdings.map((h) => [h.officeKey, h.name])).toEqual([
    ['sc-fixture-town-mayor', 'Lee Example'],
    ['sc-fixture-town-council', 'Casey Sample'],
    ['sc-fixture-town-council', 'Jordan Tester'],
  ]);

  // Even-year November town without a certified winner receives mayor + council; a town that
  // already has a November 2026 winner in `current` keeps it via leagueFallback.
  const evenStored = evenParsed.map(directoryHolderOf).filter((r) => r !== null);
  const evenPlaced = placeDirectoryRows({
    ...f,
    offices: [...f.offices, bodyOfficeOf(councilOffice)],
    records: new Map([...f.records, [councilOffice.slug, councilOffice]]),
    refs: [...f.refs, councilRef],
    rows: evenStored,
  });
  expect(evenPlaced.holdings).toHaveLength(3);
  expect(
    leagueFallback(evenPlaced.holdings, [{ office_key: 'sc-fixture-town-mayor', until: null }], []),
  ).toHaveLength(2);
  expect(leagueFallback(evenPlaced.holdings, [], []).map((h) => [h.officeKey, h.name])).toEqual([
    ['sc-fixture-town-mayor', 'Lee Example'],
    ['sc-fixture-town-council', 'Casey Sample'],
    ['sc-fixture-town-council', 'Jordan Tester'],
  ]);
});

it('extracts form of government, partisan method, representation, schedule, hours, and legal council size', () => {
  const fullProfile =
    '<h1 class="title">Town of Little Example</h1>' +
    '<div><div class="views-label-name">County</div><div class="field-content">Fixture County</div></div>' +
    '<div class="field--name-form-of-government"><div class="field__label">Form of Government</div><div class="field__item">Mayor-Council</div></div>' +
    '<div class="field--name-regular-election-date"><div class="field__label">Election Date</div><div class="field__item">2nd Tuesday in November of even years</div></div>' +
    '<div class="field--name-method-of-election"><div class="field__label">Election Method</div><div class="field__item">Nonpartisan</div></div>' +
    '<div class="field--name-method-of-representation"><div class="field__label">Method of Representation</div><div class="field__item">At large</div></div>' +
    '<div class="field--name-regular-council-meeting-date"><div class="field__label">Regular Council Meeting Date</div><div class="field__item">1st Mon</div></div>' +
    '<div class="field--name-city-hall-hours"><div class="field__label">City Hall Hours</div><div class="field__item">M-F 8-5</div></div>' +
    '<h2>Municipal Officials</h2><div class="content"><table><tbody>' +
    '<tr><td><strong>Mayor</strong></td><td>Lee Example</td></tr>' +
    '<tr><td><strong>Councilmember</strong></td><td>Casey Sample</td></tr>' +
    '<tr><td><strong>Councilmember</strong></td><td>Jordan Tester</td></tr>' +
    '<tr><td><strong>Councilmember</strong></td><td>Morgan Demo</td></tr>' +
    '<tr><td><strong>Councilmember</strong></td><td>Riley Placeholder</td></tr>' +
    '</tbody></table></div>';

  expect(mascCouncilSize(4)).toBe(4);
  expect(mascCouncilSize(6)).toBe(6);
  expect(mascCouncilSize(8)).toBe(8);
  expect(mascCouncilSize(5)).toBeNull();
  expect(mascCouncilSize(5, 5)).toBe(5);
  expect(mascCouncilSize(3, 5)).toBeNull();

  const meta = mascProfileMeta(fullProfile);
  expect(meta).toEqual({
    electionDate: '2nd Tuesday in November of even years',
    electionMonth: 11,
    electionParity: 'even',
    formOfGovernment: 'Mayor-Council',
    electionMethod: 'Nonpartisan',
    electedFrom: 'At large',
    meetingSchedule: '1st Mon',
    cityHallHours: 'M-F 8-5',
    councilMemberCount: 4,
    councilSize: 4,
  });

  const unitRow = mascUnitFact(fullProfile, t, url, today);
  expect(unitRow).toMatchObject({
    officeTitle: null,
    holder: null,
    bodyName: 'Municipal Council',
    formOfGovernment: 'Mayor-Council',
    electionMethod: 'Nonpartisan',
    electedFrom: 'At large',
    electionMonth: 11,
    bodySize: 4,
    meetingSchedule: '1st Mon',
  });
  expect(unitRow?.quote).toContain('Form of Government … Mayor-Council');
  expect(unitRow?.quote).toContain('Election Method … Nonpartisan');
  expect(unitRow?.quote).toContain('Councilmembers … 4');

  const officials = mascOfficials(fullProfile, t, url, today);
  expect(officials).toHaveLength(5);
  expect(officials[0]).toMatchObject({
    officeTitle: 'Mayor',
    formOfGovernment: 'Mayor-Council',
    electionMethod: 'Nonpartisan',
    electedFrom: 'At large',
    electionMonth: 11,
  });
});
