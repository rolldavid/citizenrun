import { Readable } from 'node:stream';
import { expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { iowaDirectories } from './ia.ts';
import {
  extensionDay,
  extensionDays,
  extensionRows,
  extensionSources,
  readExtensionGroups,
} from './ia-extension.ts';
import { weeklyRotation } from './weekly.ts';

const today = '2026-12-21',
  checkedAt = today + 'T03:17:00Z';
const sample = extensionSources.find((s) => s.fips === '19007');
if (!sample) throw Error('missing council');
const source = sample;
const names = [
  'First',
  'Second',
  'Third',
  'Fourth',
  'Fifth',
  'Sixth',
  'Seventh',
  'Eighth',
  'Ninth',
];
const html = (s = source) =>
  '<title>' +
  s.title +
  '</title><main><h1 class="isu-page-title"><span>Extension Council</span></h1><div class="council_members"><h2>Council Members</h2><p class="council_note">(Number) is the year the term expires</p><ul class="council_list">' +
  names
    .map(
      (n, i) =>
        '<li><div class="council_name">Robin ' +
        n +
        '</div><div class="council_date">(' +
        (i < 5 ? '2026' : '2028') +
        ')</div>' +
        (i ? '' : '<div class="council_position">Chair</div>') +
        '<div class="council_city">Ignored locality</div></li>',
    )
    .join('') +
  '</ul></div></main>';
it('registers seven groups disjoint from county election sites without the two-district exception', async () => {
  const sources = await loadSources();
  const county = new Set<string>(
    iowaDirectories.filter((s) => s.kind === 'county').map((s) => s.fips),
  );
  expect(new Set(extensionSources.map((s) => s.fips)).size).toBe(64);
  expect(new Set(extensionSources.map((s) => s.url)).size).toBe(64);
  for (const s of extensionSources) {
    expect(county.has(s.fips)).toBe(false);
    expect(s.fips).not.toBe('19155');
    expect(s.url).toMatch(/^https:\/\/www\.extension\.iastate\.edu\/[a-z]+\/extension-council$/u);
  }
  for (const key of extensionDays)
    expect(sources.find((s) => s.id === key)).toMatchObject({
      cadence: 'weekly',
      state: 'IA',
      terms_url: 'https://www.extension.iastate.edu/legal',
    });
});
it('accepts only an intact current roster with one exact county and an explicit expiration caption', () => {
  const original = html(),
    rows = extensionRows(original, source, today);
  expect(rows).toHaveLength(9);
  expect(JSON.stringify(rows)).not.toContain('Ignored locality');
  expect(rows?.[0]).toMatchObject({
    termEnd: '2026',
    termStart: null,
    selection: null,
    party: null,
    readOn: today,
    sourceUrl: source.url,
  });
  for (const altered of [
    original.replace(source.county, 'Other'),
    original.replace('expires', 'begins'),
    original.replace('2026', '2030'),
    original.replace('2028', '2024'),
    original.replace('Chair', 'Advisory'),
    original.replace('Robin First', 'Robin Second'),
    original.replace('Robin First', 'Vacant Seat'),
    original.replace('Robin First', '<span hidden>Robin First</span>'),
    original.replace('</ul>', '<li>Alternate</li></ul>'),
    original.replace('</ul>', ''),
  ])
    expect(extensionRows(altered, source, today)?.length ?? 0).toBe(0);
  expect(extensionRows(original, source, '2027-01-01')).toHaveLength(9);
  expect(extensionRows(original, source, '2027-01-02')).toHaveLength(9);
  expect(extensionRows(original, source, '2027-01-05')).toHaveLength(9);
  expect(extensionRows(original, source, '2027-03-01')).toHaveLength(9);
  expect(extensionRows(original, source, '2027-03-02')).toEqual([]);
  expect(extensionRows(original.replaceAll('2026', '2030'), source, '2027-01-01')).toEqual([]);
  expect(extensionRows(original.replaceAll('2026', '2030'), source, '2027-01-02')).toHaveLength(9);
  expect(extensionRows(original.replaceAll('2026', '2030'), source, '2027-01-05')).toHaveLength(9);
  for (const pos of ['Vice-Chair', 'Chairman', 'Chairperson', 'Secretary/Treasurer', 'Member'])
    expect(extensionRows(original.replace('Chair', pos), source, today), pos).toHaveLength(9);
  expect(extensionDay('2028-11-01')).toBeUndefined();
});
it('requires exact group, page, period, title, and matching current unoccupied council', () => {
  const unit = jurisdiction('census:999002', {
    kind: 'county',
    state: 'IA',
    name: source.county + ' County',
    census_active: true,
  });
  const target = office('ia-example-council', {
    jurisdiction_key: unit.source_key,
    office_type_id: 'special-district-other',
    title: unit.name + ' Agricultural Extension Council',
    district_key: 'tiger:county:' + source.fips,
    seats: 9,
  });
  const ref = officeRef(target.slug, {
    jurisdiction_kind: 'county',
    jurisdiction_key: unit.source_key,
    county_geoid: source.fips,
    district_key: target.district_key,
    office_type_id: target.office_type_id,
    template_key: 'county-agricultural-extension-council',
    seats: 9,
  });
  const rows = (extensionRows(html(), source, today) ?? [])
    .map(directoryHolderOf)
    .filter((r) => r !== null);
  const input = {
    today,
    checkedAt,
    units: [unit],
    records: new Map([[target.slug, target]]),
    offices: [bodyOfficeOf(target)],
    refs: [ref],
    rows,
    outcomes: { [source.key]: 'ok' },
    iowaBlocked: new Set<string>(),
  };
  const placed = placeDirectoryRows(input);
  expect(placed.holdings).toHaveLength(9);
  expect(placed.holdings[0]).toMatchObject({
    officeKey: target.slug,
    termEnd: null,
    since: null,
    proof: { checked_at: checkedAt, source_url: source.url },
  });
  expect(placed.facts).toEqual([]);
  for (const change of [
    { iowaBlocked: new Set([target.slug]) },
    { rows: rows.map((r) => ({ ...r, source_url: r.source_url + '/' })) },
    { rows: rows.map((r) => ({ ...r, directory: 'ia-extension-unknown' })) },
    { rows: rows.slice(1) },
    { refs: [{ ...ref, county_geoid: '19005' }] },
    { rows: rows.map((r) => ({ ...r, quote: r.quote.replace('expires', 'starts') })) },
    { outcomes: { [source.key]: 'refused' } },
  ])
    expect(placeDirectoryRows({ ...input, ...change }).holdings).toEqual([]);
  expect(placeDirectoryRows({ ...input, today: '2026-12-30' }).holdings).toHaveLength(9);
  // A failed read the next day keeps the council, with the day of the good read.
  const failed = (day: string) =>
    placeDirectoryRows({
      ...input,
      today: day,
      checkedAt: day + 'T03:17:00.000Z',
      outcomes: { [source.key]: 'fetch_error' },
      attemptedAt: { [source.key]: day + 'T03:17:00.000Z' },
      retainedChecks: { [source.key]: checkedAt },
    }).holdings;
  const kept = failed('2026-12-28');
  expect(kept).toHaveLength(9);
  expect(kept.every((h) => h.carried === true && h.proof.checked_at === checkedAt)).toBe(true);
  // Iowa retains just-ended 2026 terms through March 1 so seats stay visible while updated pages publish,
  // then drops the incomplete council on March 2.
  expect(failed('2027-01-15')).toHaveLength(9);
  expect(failed('2027-03-02')).toEqual([]);
});
it('skips fresh groups and stops the shared host on a refusal', async () => {
  const bucket = createMemoryBucket(),
    calls: string[] = [];
  const fetcher: Fetcher = {
    ...fakeFetcher(bucket, {}),
    async stream(req, consume) {
      calls.push(req.url);
      expect(req.transientStream).toBe(true);
      expect(req.followRedirect?.(source.url)).toBe(false);
      if (calls.length === 2) return { kind: 'challenge', status: 403 };
      const s = extensionSources.find((s) => s.url === req.url);
      if (!s) throw Error('unexpected profile');
      const bytes = Buffer.from(html(s));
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
  const skip = new Set(extensionDays.filter((k) => k !== source.key));
  expect(await readExtensionGroups(ctx, skip)).toMatchObject([
    { kind: 'refused', directory: source.key },
  ]);
  expect(calls).toHaveLength(2);
  const prior = weeklyRotation(extensionDays, extensionDay(today), today, {
    [source.key]: 'refused',
  });
  expect(prior.skip).toEqual(extensionDays);
  expect(await readExtensionGroups(ctx, new Set(prior.skip))).toEqual([]);
  expect(calls).toHaveLength(2);
});
