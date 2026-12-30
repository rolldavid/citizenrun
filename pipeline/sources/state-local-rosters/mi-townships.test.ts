import { Readable } from 'node:stream';
import { describe, it, expect } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { loadSources } from '../../lib/data-files.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { sameOfficerSite } from '../../stages/local/officer-sites.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { unitHosts } from './official-site.ts';
import { sitesFor, siteDay, currentSite } from './officer-sites.ts';
import { parseOfficers, readOfficerSite } from './site-officers.ts';
const miSites = sitesFor('MI');

const today = '2026-12-20',
  checkedAt = today + 'T05:15:00.000Z';
const source = miSites.find((s) => s.seats === 2 && !s.terms);
if (!source) throw Error('No township sources');
const s = source;
const website = new URL('/', s.url).href;
const unit = jurisdiction(s.unit, {
  kind: 'township',
  name: s.name,
  state: 'MI',
  website,
  census_active: true,
});
const html =
  '<title>' +
  s.name +
  '</title><main><h1>Township Board</h1><section><h2>Supervisor</h2><p>Alex Sample</p><p>Private contact omitted</p></section><section><h2>Township Clerk</h2><p>Casey Demo</p></section><ul><li>Taylor Third, Treasurer</li><li>Trustee: Robin Fourth</li><li>River Fifth – Trustee</li></ul></main>';
function model() {
  const refs = ['Supervisor', 'Clerk', 'Treasurer', 'Trustee'].map((role) =>
    officeRef('mi-fixture-' + role.toLowerCase(), {
      jurisdiction_key: s.unit,
      jurisdiction_kind: 'township',
      district_key: s.district,
      county_geoid: s.district.slice(-10, -5),
      office_type_id:
        role === 'Trustee' || role === 'Supervisor' ? 'township-board' : 'township-officer',
      seats: role === 'Trustee' ? 2 : 1,
      template_key: 'mi-muni-township-' + role.toLowerCase() + (role === 'Trustee' ? 's' : ''),
    }),
  );
  const offices = refs.map((ref, i) =>
    office(ref.slug, {
      jurisdiction_key: s.unit,
      office_type_id: ref.office_type_id,
      district_key: s.district,
      seats: ref.seats,
      title: s.name + ' ' + (['Supervisor', 'Clerk', 'Treasurer', 'Trustee'][i] ?? ''),
    }),
  );
  const rows = parseOfficers(html, s, today)
    .map(directoryHolderOf)
    .filter((x) => x !== null);
  return {
    refs,
    offices: offices.map(bodyOfficeOf),
    rows,
    units: [unit],
    today,
    checkedAt,
    records: new Map(offices.map((o) => [o.slug, o])),
  };
}
describe('Official Michigan township pages', () => {
  it('rotates through the approved distinct public sites once a week', async () => {
    const keys = Array.from({ length: 7 }, (_, i) => [
      ...siteDay('MI', '2026-12-' + String(20 + i)),
    ]);
    const sources = await loadSources();
    expect(keys.flat()).toHaveLength(miSites.length);
    expect(new Set(keys.flat()).size).toBe(miSites.length);
    expect(Math.max(...keys.map((k) => k.length))).toBeLessThanOrEqual(
      Math.ceil(miSites.length / 7),
    );
    expect(new Set(miSites.map((r) => new URL(r.url).hostname.replace(/^www\./u, ''))).size).toBe(
      miSites.length,
    );
    for (const site of miSites) {
      expect(sources.find((v) => v.id === site.key)).toMatchObject({
        url: site.url,
        state: 'MI',
        cadence: 'weekly',
      });
      expect(new URL(site.url).search).toBe('');
      expect(site.district).toMatch(/^tiger:cousub:26\d{8}$/u);
      expect(site.leadDate < today).toBe(true);
    }
  });
  it('attaches only role and name to a checked live page, with no contact or synthetic service dates', () => {
    expect(currentSite(s, '2028-11-30')).toBe(true);
    expect(currentSite(s, '2028-12-01')).toBe(false);
    expect(currentSite(s, '2028-12-02')).toBe(false);
    // MCL 168.362(1): 2024 township terms began November 20, 2024; December 1 applies after 2024.
    const postNov2024 = { ...s, leadDate: '2024-11-25' };
    expect(currentSite(postNov2024, '2024-11-26')).toBe(true);
    expect(currentSite({ ...s, leadDate: '2024-11-19' }, '2024-11-20')).toBe(false);
    expect(currentSite({ ...s, leadDate: '2024-11-19' }, '2024-11-21')).toBe(false);
    const m = model();
    expect(m.rows).toHaveLength(5);
    const result = placeDirectoryRows(m);
    expect(result.holdings).toHaveLength(5);
    expect(result.holdings[0]).toMatchObject({
      since: null,
      termEnd: null,
      officeKey: 'mi-fixture-supervisor',
      proof: {
        quote: 'Supervisor Alex Sample',
        checked_at: checkedAt,
        source_url: s.url,
        confidence: 'medium',
      },
    });
    expect(JSON.stringify(result.holdings)).not.toContain('Private contact');
    expect(sameOfficerSite(s.url, website + 'other')).toBe(true);
    expect(sameOfficerSite(s.url, 'https://example.org/')).toBe(false);
  });
  it('rejects expired, future, ambiguous, duplicate, subordinate and stale rosters', () => {
    for (const bad of [
      html.replace('Board', 'Board 2024'),
      html.replace('Board', 'Board 2028'),
      html.replace('Township Board', 'Former Township Board'),
      html.replace('Casey Demo', 'Casey Demo</p><p>Term ends 12/31/2024'),
      html.replace('Casey Demo', 'Casey Demo</p><p>Term begins 01/01/2027'),
      html.replace('Casey Demo', 'Alex Sample'),
      html.replace('Casey Demo', 'Alex A. Sample'),
      html.replace('Casey Demo', 'Vacant Seat'),
      html.replace('Township Clerk', 'Deputy Clerk'),
      html.replace('Township Clerk', 'Clerk Elect'),
      html.replace('Township Clerk', 'Township Clerk, District 2'),
      html.replace('Township Clerk', 'School Board Clerk'),
      html.replace('Township Clerk', 'Student Clerk'),
      html.replace('Township Clerk', 'Ex Officio Clerk'),
      html.replace('Township Clerk', 'Clerk</h2><p>Assistant'),
      html.replace('<li>Taylor Third', '<li hidden>Taylor Third'),
      html.replace('</ul>', '<li>Supervisor: Jamie Sixth</li></ul>'),
    ])
      expect(parseOfficers(bad, s, today)).toEqual([]);
    for (const bad of [
      html.replace('Robin Fourth', 'Vacant Seat'),
      html.replace('</ul>', '<li>Trustee: Jamie Sixth</li></ul>'),
    ])
      expect(parseOfficers(bad, s, today)).toHaveLength(3);
  });
  it('prevents shifted hosts, municipal categories, changed offices, expired caches and mismatched proof', () => {
    const m = model();
    expect(placeDirectoryRows({ ...m, today: '2026-12-28' }).holdings).toHaveLength(5);
    expect(
      placeDirectoryRows({
        ...m,
        outcomes: { [s.key]: 'refused' },
        retainedChecks: { [s.key]: checkedAt },
      }).holdings,
    ).toHaveLength(5);
    for (const options of [
      { attemptedAt: { [s.key]: '2026-12-19T05:00:00.000Z' } },
      { today: '2026-12-19' },
      { units: [{ ...unit, website: 'https://example.org/' }] },
      { units: [{ ...unit, kind: 'city' as const }] },
      { units: [{ ...unit, source_key: 'census:999998' }] },
      { units: [unit, { ...unit, source_key: 'census:999999' }] },
      { units: [{ ...unit, census_active: false }] },
      { refs: m.refs.map((r) => ({ ...r, county_geoid: '26999' })) },
      { refs: m.refs.map((r) => ({ ...r, district_key: 'tiger:cousub:2699999999' })) },
      { refs: m.refs.map((r) => ({ ...r, template_key: 'village-president' })) },
      { refs: m.refs.concat(m.refs) },
      { refs: m.refs.map((r) => ({ ...r, seats: 3 })) },
      { records: new Map([...m.records].map(([slug, o]) => [slug, { ...o, placeholder: true }])) },
      {
        records: new Map(
          [...m.records].map(([slug, o]) => [slug, { ...o, title: s.name + ' Mayor' }]),
        ),
      },
      { rows: m.rows.map((r) => ({ ...r, source_url: website + 'moved' })) },
      { rows: m.rows.map((r) => ({ ...r, quote: 'Clerk: Someone Else' })) },
      { rows: m.rows.map((r) => ({ ...r, office_title: 'Supervisor' })) },
      { rows: m.rows.map((r) => ({ ...r, term_end: '2025-01-01' })) },
    ])
      expect(placeDirectoryRows({ ...m, ...options }).holdings).toHaveLength(0);
  });
  it('screens the official home before the roster, refuses challenges and prohibits cross-site redirects', async () => {
    const bucket = createMemoryBucket(),
      calls: string[] = [];
    let policy =
      'Our privacy statement covers how township information is collected. No personal data is required.';
    let link = '';
    const terms = website + 'terms';
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        calls.push(req.url);
        expect(req.transientStream).toBe(true);
        expect(req.followRedirect?.('https://example.org/')).toBe(false);
        const page =
          req.url === website
            ? '<title>' + s.name + '</title>' + link
            : req.url === terms
              ? policy
              : html;
        const body = Buffer.from(page);
        const verdict = await consume(Readable.from([body]), {
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: body.length,
        });
        return {
          kind: 'streamed',
          bytes: body.length,
          finalUrl: req.url,
          status: 200,
          aborted: verdict === 'abort',
        };
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(checkedAt) });
    const rules = {
      termsDecisions: new Map<string, 'allow' | 'refuse'>(),
      excludedHosts: new Set<string>(),
    };
    expect((await readOfficerSite(ctx, s, unitHosts([unit]), rules)).kind).toBe('ok');
    expect(calls.splice(0)).toEqual([website, s.url]);
    link = '<a href="/terms">Terms</a>';
    expect((await readOfficerSite(ctx, s, unitHosts([unit]), rules)).kind).toBe('refused');
    expect(calls.splice(0)).toEqual([website, terms, s.url]);
    policy =
      'Automated crawling of this township website is prohibited. Please use the official pages manually.';
    expect((await readOfficerSite(ctx, s, unitHosts([unit]), rules)).kind).toBe('refused');
    expect(calls.splice(0)).toEqual([website, terms, s.url]);
    rules.excludedHosts.add(new URL(website).hostname);
    expect((await readOfficerSite(ctx, s, unitHosts([unit]), rules)).kind).toBe('refused');
    rules.excludedHosts.clear();
    rules.termsDecisions.set(new URL(website).hostname, 'refuse');
    expect((await readOfficerSite(ctx, s, unitHosts([unit]), rules)).kind).toBe('refused');
    expect(
      (await readOfficerSite(ctx, s, unitHosts([{ ...unit, kind: 'city' }]), rules)).kind,
    ).toBe('not_found');
    expect(calls).toEqual([]);
  });
});
