import { Readable } from 'node:stream';
import { expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { wvPages } from './wv-courts.ts';
import {
  readWvOfficers,
  registerUrl,
  wvOffices,
  wvEdition,
  wvProsecutor,
  wvProsecutorLinks,
  prosecutorUrl,
  wvRegister,
  wvCommissionerRegister,
  reconcileWvCommissioners,
  wvSheriffRows,
  wvTaxRows,
  WV_REGISTER,
  wvMatch,
} from './wv-officers.ts';

const day = '2026-12-21',
  at = day + 'T11:00:00.000Z',
  [assessor, sheriff, prosecutor] = wvOffices;
const edition =
  '<table><tr><td><a href="/elections/Officials/?Year=2025">2025</a></td></tr></table>';
const name = (i: number) => (i ? 'Vacant' : 'Riley B. Example');
const table = (title: string) =>
  '<h3>Index &gt; 2025 &gt; ' +
  title +
  '</h3><table><tr><th>Name</th><th>County</th><th>Title</th></tr>' +
  wvPages
    .map(
      (p, i) =>
        '<tr><td><a>' +
        name(i) +
        '</a></td><td><a href="/elections/Officials/?Year=2025&amp;County=' +
        p.county +
        '">' +
        p.county +
        '</a></td><td>' +
        title +
        '</td></tr>',
    )
    .join('') +
  '</table>';
const tax =
  '<h1>County Assessors</h1>' +
  wvPages
    .map(
      (p, i) =>
        '<h2><a>' +
        p.county +
        ' County</a></h2><ul><li>Ms. ' +
        name(i) +
        '</li><li>Assessor of ' +
        p.county +
        ' County</li><li>ignore@example.org</li></ul>',
    )
    .join('');
const sheriffs =
  '<p>Terms beginning January 1, 2025 through December 31, 2028</p>' +
  wvPages
    .map((p, i) => '<p>' + p.county + ' County Sheriff ' + name(i) + '<br>ignore@example.org</p>')
    .join('');
const index =
  '<h1>Prosecutors</h1><p>Click a county below to see the current contact information.</p>' +
  wvPages.map((p) => '<a href="' + prosecutorUrl(p) + '">' + p.county + '</a>').join('');
const county =
  '<h1>Barbour County Prosecutor Offices</h1><h2>ELECTED PROSECUTOR:</h2><p>Riley Example</p><hr><h2>ASSISTANT PROSECUTOR(S):</h2><p>Different Example</p>';

it('uses only the exact dated office register and checks county and role links', () => {
  expect(wvEdition(edition)).toBe(true);
  expect(
    wvEdition(
      edition.replace(
        '</table>',
        '<tr><td><a href="/elections/Officials/?Year=2026">2026</a></td></tr></table>',
      ),
    ),
  ).toBe(false);
  const html = table(sheriff.register);
  expect(wvRegister(html, sheriff.register)?.size).toBe(55);
  for (const changed of [
    html.replace('2025', '2024'),
    html.replace('County Sheriff', 'Sheriff'),
    html.replace('County=Barbour', 'County=Brooke'),
    html.replace('>Barbour<', '>Boone<'),
    html.replace('</table>', ''),
    html.replace('<td>', '<td hidden>'),
  ])
    expect(wvRegister(changed, sheriff.register)).toBeNull();
});
it('requires unambiguous county facts in the live role-specific section', () => {
  expect(wvTaxRows(tax)?.size).toBe(55);
  expect(wvTaxRows(tax.replace('Assessor of Barbour', 'Assessor of Boone'))).toBeNull();
  expect(wvSheriffRows(sheriffs)?.size).toBe(55);
  expect(
    wvSheriffRows(sheriffs.replace('Barbour County Sheriff', 'Boone County Sheriff')),
  ).toBeNull();
  expect(wvSheriffRows(sheriffs.replace('2028', '2024'))).toBeNull();
  const p = wvPages[0];
  if (!p) throw Error('Missing county');
  expect(wvProsecutorLinks(index)).toBe(true);
  expect(wvProsecutorLinks(index.replace('pai.wv.gov', 'example.org'))).toBe(false);
  expect(wvProsecutor(county, p)).toBe('Riley Example');
  for (const html of [
    county.replace('Barbour', 'Boone'),
    county.replace('ELECTED', 'ASSISTANT'),
    county.replace('<hr>', '<p>Another Person</p>'),
    county.replace('<p>', '<p hidden>'),
    county + county,
  ])
    expect(wvProsecutor(html, p)).toBeNull();
});

it('withholds unsupported names, middle and suffix conflicts, partial identities and duplicate roles', () => {
  const registry = new Map([['Barbour', 'Riley B. Example']]);
  for (const other of [
    'Riley Other',
    'Riley C. Example',
    'Riley Example Jr.',
    'Deputy Riley Example',
    'Acting Riley Example',
    'Riley Example (retired)',
    'Riley @example.org',
    'Vacant',
    'R. Example',
  ])
    expect(wvMatch(sheriff, registry, new Map([['Barbour', other]]), day)).toEqual([]);
  const dupe = new Map(registry).set('Boone', 'Riley Example');
  expect(wvMatch(sheriff, dupe, registry, day)).toEqual([]);
  expect(wvMatch(sheriff, registry, dupe, day)).toEqual([]);
  expect(wvMatch(sheriff, registry, registry, '2027-02-01')).toEqual([]);
  const mrsTax = wvMatch(
    assessor,
    new Map([['Barbour', 'Riley B. Example, V']]),
    new Map([['Barbour', 'Mrs. Riley B. Example, V']]),
    day,
  );
  expect(mrsTax).toHaveLength(1);
  expect(mrsTax[0]?.holder).toMatchObject({ full: 'Riley B. Example, V', suffix: 'v' });
});
it('joins all three roles to exact single-seat offices without date, contact or party inference', () => {
  for (const s of wvOffices) {
    const register = wvRegister(table(s.register), s.register);
    const live =
      s === sheriff
        ? wvSheriffRows(sheriffs)
        : s === assessor
          ? wvTaxRows(tax)
          : new Map([['Barbour', 'Riley Example']]);
    if (!register || !live) throw Error('bad fixture');
    const matches = wvMatch(s, register, live, day);
    expect(matches).toHaveLength(1);
    const row = matches[0] && directoryHolderOf(matches[0]);
    if (!row) throw Error('no observation');
    const u = jurisdiction('census:990109', {
      state: 'WV',
      kind: 'county',
      name: 'Barbour County',
      census_active: true,
    });
    const o = office('wv-example', {
      title: u.name + ' ' + s.office,
      jurisdiction_key: u.source_key,
      district_key: 'tiger:county:54001',
      office_type_id: s.type,
      seats: 1,
    });
    const ref = officeRef(o.slug, {
      county_geoid: '54001',
      jurisdiction_key: u.source_key,
      jurisdiction_kind: 'county',
      office_type_id: s.type,
      template_key: s.template,
      district_key: o.district_key,
      seats: 1,
    });
    const input = {
      today: day,
      checkedAt: at,
      rows: [row],
      records: new Map([[o.slug, o]]),
      offices: [bodyOfficeOf(o)],
      refs: [ref],
      units: [u],
      outcomes: { [s.key]: 'ok' },
    };
    const result = placeDirectoryRows(input);
    expect(result.holdings).toHaveLength(1);
    expect(result.holdings[0]).toMatchObject({
      officeKey: o.slug,
      since: null,
      termEnd: null,
      proof: { checked_at: at, source_url: row.source_url },
    });
    expect(result.holdings[0]?.rosterParty).toBeUndefined();
    expect(JSON.stringify([result, row])).not.toContain('@');
    expect(placeDirectoryRows({ ...input, today: '2026-12-29' }).holdings).toHaveLength(1);
    for (const change of [
      { outcomes: {} },
      { units: [u, u] },
      { refs: [ref, ref] },
      { rows: [row, row] },
      { outcomes: { [s.key]: 'fetch_error' }, retainedChecks: { [s.key]: at } },
      ...[{ seats: 2 }, { county_geoid: '54003' }, { template_key: 'county-clerk' }].map((r) => ({
        refs: [{ ...ref, ...r }],
      })),
      ...[
        { name: 'Someone Else' },
        { quote: 'Other' },
        { term_end: '2028' },
        { source_url: registerUrl(s.register) },
        { unit_name: 'Boone County' },
        { office_title: 'Clerk' },
      ].map((r) => ({ rows: [{ ...row, ...r }] })),
    ])
      expect(placeDirectoryRows({ ...input, ...change }).holdings).toEqual([]);
  }
});
it('uses only registered public pages in memory and stops a shared host after a refusal', async () => {
  const sources = await loadSources();
  for (const s of [...wvOffices, { key: 'wv-sos-county-register', url: WV_REGISTER }])
    expect(sources.find((r) => r.id === s.key)).toMatchObject({
      state: 'WV',
      url: s.url,
      cadence: 'weekly',
    });
  const bucket = createMemoryBucket(),
    calls: string[] = [];
  let block = false;
  let broken = false;
  const fetcher: Fetcher = {
    ...fakeFetcher(bucket, {}),
    async stream(req, consume) {
      expect(req.followRedirect?.('https://example.org/')).toBe(false);
      expect(req.transientStream).toBe(true);
      calls.push(req.url);
      if (broken) throw Error('network');
      if (block) return { kind: 'challenge', status: 403 };
      const bytes = Buffer.from(
        req.url === WV_REGISTER
          ? edition
          : req.url === sheriff.url
            ? sheriffs
            : table(sheriff.register),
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
        status: 200,
        finalUrl: req.url,
        bytes: bytes.length,
        aborted: false,
      };
    },
  };
  const ctx = fixtureContext({ bucket, fetcher, now: new Date(at) });
  expect(
    (await readWvOfficers(ctx, new Set([assessor.key, prosecutor.key]))).map((r) => r.kind),
  ).toEqual(['ok']);
  expect(calls).toEqual([WV_REGISTER, registerUrl(sheriff.register), sheriff.url]);
  calls.length = 0;
  block = true;
  expect((await readWvOfficers(ctx, new Set())).map((r) => r.kind)).toEqual([
    'refused',
    'refused',
    'refused',
  ]);
  expect(calls).toEqual([WV_REGISTER]);
  calls.length = 0;
  broken = true;
  expect((await readWvOfficers(ctx, new Set([assessor.key]))).map((r) => r.kind)).toEqual([
    'fetch_error',
    'fetch_error',
  ]);
  expect(calls).toEqual([WV_REGISTER]);
});

it('parses the multi-seat county commissioner register and ends 2020-class terms on 2026-12-31 while holding unexpired counties', () => {
  const commHtml =
    '<h3>Index &gt; 2025 &gt; County Commissioner</h3><table><tr><th>Name</th><th>County</th><th>Title</th></tr>' +
    wvPages
      .flatMap((p) => {
        const seats = p.county === 'Berkeley' || p.county === 'Jefferson' ? 5 : 3;
        return Array.from({ length: seats }, (_, idx) => {
          const person = `Commissioner ${p.county} ${['One', 'Two', 'Three', 'Four', 'Five'][idx] ?? 'Extra'}`;
          return (
            '<tr><td><a>' +
            person +
            '</a></td><td><a href="/elections/Officials/?Year=2025&amp;County=' +
            p.county +
            '">' +
            p.county +
            '</a></td><td>County Commissioner</td></tr>'
          );
        });
      })
      .join('') +
    '</table>';
  const parsed = wvCommissionerRegister(commHtml);
  expect(parsed?.size).toBe(55);
  const totalSeats = [...(parsed?.values() ?? [])].reduce((sum, list) => sum + list.length, 0);
  expect(totalSeats).toBe(169);

  const reconciled = reconcileWvCommissioners({
    register: new Map([
      ['Kanawha', ['Alpha One', 'Beta Two', 'Gamma Three']],
      ['Fayette', ['Delta Four', 'Epsilon Five', 'Zeta Six']],
    ]),
    candidates2024: new Map([
      ['Kanawha', ['Alpha One']],
      ['Fayette', ['Delta Four']],
    ]),
    candidates2022: new Map([
      ['Kanawha', ['Beta Two']],
      ['Fayette', ['Epsilon Five']],
    ]),
  });
  expect(reconciled).toEqual([
    { county: 'Kanawha', name: 'Alpha One', status: 'active_2030', termEnd: '2030-12-31' },
    { county: 'Kanawha', name: 'Beta Two', status: 'active_2028', termEnd: '2028-12-31' },
    { county: 'Kanawha', name: 'Gamma Three', status: 'ended_2026', termEnd: '2026-12-31' },
    { county: 'Fayette', name: 'Delta Four', status: 'held_unexpired', termEnd: null },
    { county: 'Fayette', name: 'Epsilon Five', status: 'held_unexpired', termEnd: null },
    { county: 'Fayette', name: 'Zeta Six', status: 'ended_2026', termEnd: '2026-12-31' },
  ]);
});
