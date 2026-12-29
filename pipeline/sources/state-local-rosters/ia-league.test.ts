import { Readable } from 'node:stream';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import {
  municipalCouncilTargets,
  municipalMayorTargets,
  leagueFallback,
  retainLeague,
  leagueRotation,
} from '../../stages/local/municipal-mayors.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { iowaDirectories } from './ia.ts';
import {
  IA_LEAGUE,
  leagueProfiles,
  leagueMayor,
  leagueOfficials,
  leagueDays,
  leagueDay,
  leagueGroup,
  readIaGroups,
} from './ia-league.ts';

const FIXTURES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '__fixtures__');

const today = '2026-12-20',
  checkedAt = today + 'T18:00:00Z',
  directory = 'ia-league-3';
const target = { city: 'Example', county: 'Sample', place: '1900500' };
const url = 'https://iowaleague.org/cities/555/';
const line =
  '<tr><td><a href="/cities/555">Example</a></td><td>Example</td><td>Sample</td><td></td><td></td><td></td></tr>';
const index =
  '<table><thead><tr><th>City</th><th>Organization</th><th>County</th><th>Population</th><th>Website</th><th>Phone Number</th></tr></thead><tbody>' +
  line +
  '</tbody></table>';
const mayor = '<tr><td>Mayor</td><td>Robin Fixture</td></tr>';
const html =
  '<h1 class="city-title">Example</h1><div class="group-tbl-col"><h4>City Officials</h4><table><tbody>' +
  mayor +
  '<tr><td>Council Member</td><td>Charlie Example</td></tr></tbody></table><h4>City Contacts</h4><table><tr><td>Mayor</td><td>private@example.org</td></tr></table></div><div class="group-col"><strong>Type of Government</strong><p>Mayor-council</p><strong>County</strong><p>Sample</p></div>';

function model(code = '19007') {
  const city = jurisdiction('census:999001', {
    state: 'IA',
    kind: 'city',
    census_active: true,
    name: 'Example city',
  });
  const county = jurisdiction('census:999002', {
    state: 'IA',
    kind: 'county',
    census_active: true,
    name: 'Sample County',
  });
  const o = office('ia-example-mayor', {
    title: city.name + ' Mayor',
    jurisdiction_key: city.source_key,
    office_type_id: 'mayor',
    district_key: 'tiger:place:' + target.place,
    seats: 1,
  });
  const refs = [
    officeRef('ia-county', {
      jurisdiction_kind: 'county',
      jurisdiction_key: county.source_key,
      district_key: 'tiger:county:' + code,
      county_geoid: code,
    }),
    officeRef(o.slug, {
      jurisdiction_kind: 'city',
      jurisdiction_key: city.source_key,
      district_key: o.district_key,
      template_key: 'mayor',
      office_type_id: 'mayor',
      county_geoid: code,
      seats: 1,
      body_size: 1,
      partisan: false,
    }),
  ];
  const parsed = leagueMayor(html, target, url, today);
  if (!parsed) throw Error();
  const row = directoryHolderOf(parsed);
  if (!row) throw Error();
  return {
    units: [county, city],
    offices: [bodyOfficeOf(o)],
    records: new Map([[o.slug, o]]),
    refs,
    rows: [row],
    today,
    checkedAt,
  };
}

it('requires a unique link in the public index with matching organization and listed county', () => {
  expect(leagueProfiles(index, [target])).toEqual([{ target, url }]);
  expect(leagueProfiles(index.replace('Sample', 'Sample, Neighbor'), [target])).toEqual([
    { target, url },
  ]);
  expect(leagueProfiles(index.replace('Sample', 'Neighbor, Sample'), [target])).toEqual([
    { target, url },
  ]);
  for (const changed of [
    index.replace('/cities/555', '//elsewhere.example.org/cities/555'),
    index.replace('/555', '/555?ref=other'),
    index.replace('Sample', 'Other, Neighbor'),
    index.replace('Sample', 'Sampleton'),
    index.replace('Organization', 'County'),
    index.replace('>Example</td>', '>Another</td>'),
    index.replace(line, line + line.replace('555', '556')),
    index.replace(line, line + line.replaceAll('Example', 'Other')),
  ])
    expect(leagueProfiles(changed, [target])).toEqual([]);
  const mtTarget = { ...target, city: 'Mount Example' };
  const mtIndex = index.replaceAll('Example', 'Mt. Example');
  expect(leagueProfiles(mtIndex, [mtTarget])).toEqual([{ target: mtTarget, url }]);
  expect(
    leagueMayor(html.replace('>Example</h1>', '>Mt. Example</h1>'), mtTarget, url, today)?.holder
      ?.full,
  ).toBe('Robin Fixture');
});

it('requires a single named mayor in the correct government form and ignores contact and council rows', () => {
  const parsed = leagueMayor(html, target, url, today);
  expect(parsed).toMatchObject({
    directory,
    officeTitle: 'Mayor',
    termStart: null,
    termEnd: null,
    selection: null,
    holder: { full: 'Robin Fixture' },
    asOf: null,
  });
  expect(JSON.stringify(parsed)).not.toMatch(/@|Charlie/);
  for (const [a, b] of [
    ['City Officials', 'Prior Officials'],
    ['Mayor-council', 'Council-manager'],
    ['Example', 'Other'],
    ['Sample', 'Other'],
    [mayor, mayor + mayor],
    ['Council Member', 'Acting Mayor'],
    ['Robin Fixture', 'Vacant Seat'],
    ['Robin Fixture', 'Former Mayor'],
    ['Robin Fixture', 'private@example.org'],
    ['Robin Fixture', '<a>Robin Fixture</a>'],
  ] as const)
    expect(leagueMayor(html.replace(a, b), target, url, today)).toBeNull();
  expect(
    leagueMayor(html.replace('Robin Fixture', 'Robin Fixture, Jr.'), target, url, today)?.holder,
  ).toMatchObject({ full: 'Robin Fixture, Jr.', suffix: 'jr' });
  expect(
    leagueMayor(html.replace('Robin Fixture', 'Fixture, Robin'), target, url, today),
  ).toBeNull();
  expect(leagueMayor(html, target, url, '2027-11-01')).toBeNull();
});

it('checks government evidence, dates, exact city, county and single active office again on replay', () => {
  const f = model();
  expect(municipalMayorTargets(f, 'IA')).toMatchObject([target]);
  // Cities in counties with their own county election directory are also queried on the League.
  expect(municipalMayorTargets(model('19001'), 'IA')).toMatchObject([target]);
  expect(placeDirectoryRows(f).holdings).toHaveLength(1);
  for (const change of [
    { refs: f.refs.slice(1) },
    { refs: f.refs.concat(f.refs.slice(1)) },
    { units: f.units.map((u) => ({ ...u, census_active: false })) },
    { refs: f.refs.map((r) => ({ ...r, seats: 2 })) },
    { refs: f.refs.map((r) => ({ ...r, county_geoid: '19009' })) },
    { records: new Map([...f.records].map(([k, r]) => [k, { ...r, placeholder: true }])) },
    { rows: [...f.rows, ...f.rows] },
    { rows: f.rows.map((r) => ({ ...r, quote: r.quote + 'x' })) },
    { rows: f.rows.map((r) => ({ ...r, source_url: url + '?query' })) },
    { rows: f.rows.map((r) => ({ ...r, term_end: '2028-01-03' })) },
    { rows: f.rows.map((r) => ({ ...r, office_title: 'Council Member' })) },
    { checkedAt: '2026-12-21T02:00:00Z' },
    { outcomes: { [directory]: 'refused' } },
  ])
    expect(placeDirectoryRows({ ...f, ...change }).holdings).toHaveLength(0);
  expect(placeDirectoryRows({ ...f, today: '2026-12-28' }).holdings).toHaveLength(1);
});

it('lets vacancies, existing holders and municipal pages take priority regardless of input order', () => {
  const holdings = placeDirectoryRows(model()).holdings;
  const first = holdings[0];
  if (!first) throw Error();
  const current = { office_key: first.officeKey, until: null };
  const body = { ...first, kind: 'body_page' as const };
  expect(leagueFallback([first, body], [], [])).toEqual([body]);
  expect(leagueFallback([body, first], [], [])).toEqual([body]);
  expect(leagueFallback(holdings, [current], [])).toEqual([]);
  expect(leagueFallback(holdings, [], [current])).toEqual([]);
  expect(leagueFallback(holdings, [{ ...current, until: '2025-12-31' }], [])).toEqual(holdings);
});

it('uses disjoint weekly groups and holds every group after refusal', async () => {
  const sources = await loadSources();
  for (const id of leagueDays)
    expect(sources.find((s) => s.id === id)).toMatchObject({
      url: IA_LEAGUE,
      state: 'IA',
      cadence: 'weekly',
    });
  expect(leagueDay(today)).toBe(leagueGroup(target.place));
  expect(leagueRotation(today).missing).toBe(true);
  expect(leagueRotation(today, { [directory]: 'ok' }).missing).toBe(true);
  expect(leagueRotation(today, Object.fromEntries(leagueDays.map((k) => [k, 'ok']))).missing).toBe(
    false,
  );
  expect(leagueRotation(today, { 'ia-league-1': 'refused' }).skip).toHaveLength(7);
  expect(retainLeague('2026-12-27', { directory, read_on: today })).toBe(true);
  expect(retainLeague('2026-12-28', { directory, read_on: today })).toBe(true);
  expect(retainLeague('2026-12-19', { directory, read_on: today })).toBe(false);
});
it('shares one index between selected groups and stops on any challenge', async () => {
  const bucket = createMemoryBucket(),
    calls: string[] = [];
  const fetcher: Fetcher = {
    ...fakeFetcher(bucket, {}),
    async stream(req, consume) {
      calls.push(req.url);
      expect(req.transientStream).toBe(true);
      expect(req.followRedirect?.(IA_LEAGUE)).toBe(false);
      if (req.url.endsWith('/556/')) return { kind: 'challenge', status: 403 };
      const bytes = Buffer.from(
        req.url === IA_LEAGUE
          ? index.replace(
              line,
              line +
                line.replace('555', '556').replaceAll('Example', 'Other') +
                line.replace('555', '557').replaceAll('Example', 'Third'),
            )
          : req.url.endsWith('/557/')
            ? html.replace('>Example</h1>', '>Third</h1>')
            : html,
      );
      await consume(Readable.from([bytes]), {
        status: 200,
        contentType: 'text/html',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.length,
      });
      return {
        kind: 'streamed',
        bytes: bytes.length,
        finalUrl: req.url,
        status: 200,
        aborted: false,
      };
    },
  };
  const ctx = fixtureContext({ bucket, fetcher, now: new Date(checkedAt) });

  const other = { ...target, city: 'Other', place: '1900501' };
  const third = { ...target, city: 'Third', place: '1900502' };
  const selected = [target, other, third];
  const skip = new Set(leagueDays.filter((k) => k !== directory && k !== leagueGroup(third.place)));
  expect(await readIaGroups(ctx, selected, skip)).toMatchObject([
    {
      kind: 'ok',
      directory,
      rows: [
        { directory, officeTitle: 'Mayor' },
        { directory, officeTitle: 'Council Member' },
      ],
    },
    {
      kind: 'ok',
      directory: 'ia-league-5',
      rows: [
        { directory: 'ia-league-5', officeTitle: 'Mayor', readOn: today },
        { directory: 'ia-league-5', officeTitle: 'Council Member', readOn: today },
      ],
    },
  ]);
  expect(calls).toEqual([IA_LEAGUE, url, url.replace('555', '557')]);
  calls.length = 0;
  expect(await readIaGroups(ctx, selected, new Set())).toMatchObject([
    { kind: 'ok', directory },
    { kind: 'refused', directory: 'ia-league-4' },
  ]);
  expect(calls).toEqual([IA_LEAGUE, url, url.replace('555', '556')]);
  calls.length = 0;
  expect(
    await readIaGroups(ctx, [target, { ...other, place: '1900507' }, third], new Set()),
  ).toMatchObject([{ kind: 'refused', directory }]);
  expect(calls.at(-1)).toMatch(/\/556\/$/);
});
it('keeps the place group and observation day distinct on a catch-up pass', () => {
  const f = model();
  const changed = {
    ...f,
    today: '2026-12-21',
    checkedAt: '2026-12-21T03:00:00Z',
    rows: f.rows.map((r) => ({ ...r, read_on: '2026-12-21' })),
  };
  expect(placeDirectoryRows(changed).holdings).toHaveLength(1);
  expect(
    placeDirectoryRows({
      ...changed,
      rows: changed.rows.map((r) => ({ ...r, directory: 'ia-league-4' })),
    }).holdings,
  ).toEqual([]);
});

it('keeps Council Member rows from Iowa League profiles and places them on city council offices without breaking mayor placement', () => {
  const multiHtml = html.replace(
    '<tr><td>Council Member</td><td>Charlie Example</td></tr>',
    '<tr><td>Council Member</td><td>Charlie Example</td></tr>' +
      '<tr><td>Council Member</td><td>Dana Sample</td></tr>' +
      '<tr><td>Council Member</td><td>Vacant Seat</td></tr>' +
      '<tr><td>City Clerk</td><td>Staff Person</td></tr>',
  );
  const parsed = leagueOfficials(multiHtml, target, url, today);
  expect(parsed.map((r) => [r.officeTitle, r.bodyName, r.holder?.full])).toEqual([
    ['Mayor', null, 'Robin Fixture'],
    ['Council Member', 'City Council', 'Charlie Example'],
    ['Council Member', 'City Council', 'Dana Sample'],
  ]);
  expect(JSON.stringify(parsed)).not.toMatch(/@|Staff Person|Vacant/);

  const f = model();
  const city = f.units.find((u) => u.kind === 'city');
  if (city === undefined) throw new Error('Expected city unit in fixture');
  const councilOffice = office('ia-example-council', {
    title: city.name + ' Council',
    jurisdiction_key: city.source_key,
    office_type_id: 'city-council',
    district_key: 'tiger:place:' + target.place,
    seats: 5,
    body_size: 5,
  });
  const councilRef = officeRef(councilOffice.slug, {
    jurisdiction_kind: 'city',
    jurisdiction_key: city.source_key,
    district_key: councilOffice.district_key,
    template_key: 'city-council',
    office_type_id: 'city-council',
    county_geoid: '19007',
    seats: 5,
    body_size: 5,
    partisan: false,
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
    ['ia-example-mayor', 'Robin Fixture'],
    ['ia-example-council', 'Charlie Example'],
    ['ia-example-council', 'Dana Sample'],
  ]);

  // Over-capacity council (6 members against a 5-seat template) holds council rows while keeping Mayor.
  const sixMembers = Array.from(
    { length: 6 },
    (_, i) =>
      `<tr><td>Council Member</td><td>Member${String.fromCharCode(65 + i)} Sample</td></tr>`,
  ).join('');
  const overHtml = html.replace(
    '<tr><td>Council Member</td><td>Charlie Example</td></tr>',
    sixMembers,
  );
  const overRows = leagueOfficials(overHtml, target, url, today)
    .map(directoryHolderOf)
    .filter((r) => r !== null);
  const overPlaced = placeDirectoryRows({
    ...f,
    offices: [...f.offices, bodyOfficeOf(councilOffice)],
    records: new Map([...f.records, [councilOffice.slug, councilOffice]]),
    refs: [...f.refs, councilRef],
    rows: overRows,
  });
  expect(overPlaced.holdings.map((h) => [h.officeKey, h.name])).toEqual([
    ['ia-example-mayor', 'Robin Fixture'],
  ]);
});

it('reads mayors in non-Mayor-council forms only for cities with a 2023 or 2025 statewide mayor contest', () => {
  const buildPage = (city: string, county: string, form: string) =>
    `<h1 class="city-title">${city}</h1><div class="group-tbl-col"><h4>City Officials</h4><table><tbody>` +
    '<tr><td>Mayor</td><td>Robin Fixture</td></tr>' +
    '<tr><td>Council Member</td><td>Charlie Example</td></tr>' +
    `</tbody></table></div><div class="group-col"><strong>Type of Government</strong><p>${form}</p><strong>County</strong><p>${county}</p></div>`;

  // Cities with non-Mayor-council forms that stood on the 2023 or 2025 statewide ballot for Mayor.
  for (const [city, county, place, form] of [
    ['Cedar Rapids', 'Linn', '1912000', 'Home rule charter'],
    ['Davenport', 'Scott', '1919000', 'Special Charter'],
    ['Dubuque', 'Dubuque', '1922395', 'Council-manager-ward'],
    ['Sioux City', 'Woodbury', '1973335', 'Council-manager-at-large'],
  ] as const) {
    const cityTarget = { city, county, place };
    const pageHtml = buildPage(city, county, form);
    const parsedMayor = leagueMayor(pageHtml, cityTarget, url, today);
    expect(parsedMayor, `${city} (${form})`).toMatchObject({
      officeTitle: 'Mayor',
      formOfGovernment: form,
      holder: { full: 'Robin Fixture' },
    });
    const stored = parsedMayor ? directoryHolderOf(parsedMayor) : null;
    if (!stored) throw new Error(`Expected stored row for ${city}`);

    const cityUnit = jurisdiction(`census:999${place.slice(-3)}`, {
      state: 'IA',
      kind: 'city',
      census_active: true,
      name: `${city} city`,
    });
    const countyUnit = jurisdiction(`census:998${place.slice(-3)}`, {
      state: 'IA',
      kind: 'county',
      census_active: true,
      name: `${county} County`,
    });
    const mayorOffice = office(`ia-${city.toLowerCase().replace(/\s+/gu, '-')}-mayor`, {
      title: `${cityUnit.name} Mayor`,
      jurisdiction_key: cityUnit.source_key,
      office_type_id: 'mayor',
      district_key: `tiger:place:${place}`,
      seats: 1,
    });
    const placed = placeDirectoryRows({
      units: [countyUnit, cityUnit],
      offices: [bodyOfficeOf(mayorOffice)],
      records: new Map([[mayorOffice.slug, mayorOffice]]),
      refs: [
        officeRef(`ia-county-${place}`, {
          jurisdiction_kind: 'county',
          jurisdiction_key: countyUnit.source_key,
          district_key: 'tiger:county:19007',
          county_geoid: '19007',
        }),
        officeRef(mayorOffice.slug, {
          jurisdiction_kind: 'city',
          jurisdiction_key: cityUnit.source_key,
          district_key: mayorOffice.district_key,
          template_key: 'mayor',
          office_type_id: 'mayor',
          county_geoid: '19007',
          seats: 1,
          body_size: 1,
          partisan: false,
        }),
      ],
      rows: [stored],
      today,
      checkedAt,
    });
    expect(placed.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      [mayorOffice.slug, 'Robin Fixture'],
    ]);
  }

  // Council-selected mayor cities (no 2023 or 2025 statewide mayor contest): Mayor must be skipped,
  // while Council Member rows remain readable.
  for (const [city, county, place, form] of [
    ['Burlington', 'Des Moines', '1909550', 'Council-manager-at-large'],
    ['Chariton', 'Lucas', '1912765', 'Council-manager-at-large'],
    ['Iowa City', 'Johnson', '1938595', 'Home rule charter'],
    ['Webster City', 'Hamilton', '1983190', 'Council-manager-at-large'],
  ] as const) {
    const cityTarget = { city, county, place };
    const pageHtml = buildPage(city, county, form);
    expect(leagueMayor(pageHtml, cityTarget, url, today), `${city} mayor withheld`).toBeNull();
    const officials = leagueOfficials(pageHtml, cityTarget, url, today);
    expect(officials.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Council Member', 'Charlie Example'],
    ]);
  }
});

it('matches multi-county cities from saved Iowa League fixtures and lets the fuller fallback win for covered counties', async () => {
  const indexSample = await readSavedSample(
    path.join(FIXTURES_DIR, 'ia-league', 'index-sample.html'),
  );
  const indexHtml = new TextDecoder().decode(indexSample.bytes);
  const targets = [
    { city: 'Urbandale', county: 'Polk', place: '1979950' },
    { city: 'Nashua', county: 'Chickasaw', place: '1955425' },
    { city: 'West Des Moines', county: 'Dallas', place: '1983910' },
    { city: 'Alexander', county: 'Franklin', place: '1901180' },
  ];
  expect(leagueProfiles(indexHtml, targets)).toEqual([
    { target: targets[3], url: 'https://iowaleague.org/cities/112/' },
    { target: targets[1], url: 'https://iowaleague.org/cities/699/' },
    { target: targets[0], url: 'https://iowaleague.org/cities/964/' },
    { target: targets[2], url: 'https://iowaleague.org/cities/1009/' },
  ]);

  const profileSample = await readSavedSample(
    path.join(FIXTURES_DIR, 'ia-league', 'urbandale-profile.html'),
  );
  const profileHtml = new TextDecoder().decode(profileSample.bytes);
  const polkTarget = { city: 'Urbandale', county: 'Polk', place: '1979950' };
  const dallasTarget = { city: 'Urbandale', county: 'Dallas', place: '1979950' };
  const wrongCountyTarget = { city: 'Urbandale', county: 'Warren', place: '1979950' };

  const parsedPolk = leagueOfficials(profileHtml, polkTarget, profileSample.meta.url, today);
  const parsedDallas = leagueOfficials(profileHtml, dallasTarget, profileSample.meta.url, today);
  expect(parsedPolk).toHaveLength(6);
  expect(parsedDallas).toHaveLength(6);
  expect(leagueOfficials(profileHtml, wrongCountyTarget, profileSample.meta.url, today)).toEqual(
    [],
  );

  // Verify covered county cities are included in municipalCouncilTargets and compete via leagueFallback.
  const f = model('19069');
  const cityUnit = f.units.find((u) => u.kind === 'city');
  if (!cityUnit) throw Error('missing city unit');
  const councilOffice = office('ia-example-council', {
    title: cityUnit.name + ' Council',
    jurisdiction_key: cityUnit.source_key,
    office_type_id: 'city-council',
    district_key: 'tiger:place:' + target.place,
    seats: 5,
    body_size: 5,
  });
  const councilRef = officeRef(councilOffice.slug, {
    jurisdiction_kind: 'city',
    jurisdiction_key: cityUnit.source_key,
    district_key: councilOffice.district_key,
    template_key: 'city-council',
    office_type_id: 'city-council',
    county_geoid: '19069',
    seats: 5,
    body_size: 5,
    partisan: false,
  });
  expect(
    municipalCouncilTargets(
      {
        units: f.units,
        refs: [...f.refs, councilRef],
        records: new Map([...f.records, [councilOffice.slug, councilOffice]]),
      },
      'IA',
    ),
  ).toMatchObject([{ city: 'Example', county: 'Sample', seats: 5 }]);

  const iaCityFallbackKeys = new Set(
    iowaDirectories.filter((s) => s.kind === 'city').map((s) => s.key),
  );
  const leagueHoldings = Array.from({ length: 5 }, (_, i) => ({
    kind: 'directory',
    officeKey: 'ia-nashua-council',
    directory: 'ia-league-2',
    name: `League Member ${String(i + 1)}`,
    proof: { source_url: 'https://iowaleague.org/cities/699/' },
  }));
  const countyShortHoldings = Array.from({ length: 4 }, (_, i) => ({
    kind: 'directory',
    officeKey: 'ia-nashua-council',
    directory: 'ia-19037-city-officials',
    name: `County Member ${String(i + 1)}`,
    proof: { source_url: 'https://chickasawcountyelections.iowa.gov/elected_officials/city/' },
  }));
  const chosen = leagueFallback(
    [...countyShortHoldings, ...leagueHoldings],
    [],
    [],
    iaCityFallbackKeys,
  );
  expect(chosen).toEqual(leagueHoldings);
});
