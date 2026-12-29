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
  isEmptyWvRegister,
  readWvOfficers,
  registerUrl,
  wvOffices,
  wvEdition,
  wvEditionYears,
  wvProsecutor,
  wvProsecutorLinks,
  prosecutorUrl,
  wvRegister,
  wvRegisterRows,
  wvCommissionerRegister,
  reconcileWvCommissioners,
  wvSheriffRows,
  wvTaxRows,
  WV_2026_UNEXPIRED_CIRCUIT_CLERK_COUNTIES,
  WV_OFFICER_TERM_END,
  WV_REGISTER,
  wvMatch,
} from './wv-officers.ts';

const day = '2026-12-21',
  at = day + 'T11:00:00.000Z',
  [assessor, sheriff, prosecutor, circuitClerk, surveyor] = wvOffices;
const edition =
  '<table><tr><td><a href="/elections/Officials/?Year=2025">2025</a></td></tr></table>';
const editionWith2026 = edition.replace(
  '</table>',
  '<tr><td><a href="/elections/Officials/?Year=2026">2026</a></td></tr></table>',
);
const name = (i: number) => (i ? 'Vacant' : 'Riley B. Example');
const table = (
  title: string,
  year = '2025',
  rowName: (county: string, i: number) => string = (_county, i) => name(i),
) =>
  '<h3>Index &gt; ' +
  year +
  ' &gt; ' +
  title +
  '</h3><table><tr><th>Name</th><th>County</th><th>Title</th></tr>' +
  wvPages
    .map(
      (p, i) =>
        '<tr><td><a>' +
        rowName(p.county, i) +
        '</a></td><td><a href="/elections/Officials/?Year=' +
        year +
        '&amp;County=' +
        p.county +
        '">' +
        p.county +
        '</a></td><td>' +
        title +
        '</td></tr>',
    )
    .join('') +
  '</table>';
const emptyTable = (title: string, year = '2026') =>
  '<h3><a href="/elections/Officials/">Index</a> &gt; <a href="/elections/Officials/?Year=' +
  year +
  '">' +
  year +
  '</a> &gt; ' +
  title +
  '</h3><table><tr><th>Name</th><th>County</th><th>Title</th></tr></table>';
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

it('accepts register editions listing 2025 or later and validates county and role links', () => {
  expect(wvEdition(edition)).toBe(true);
  expect(wvEditionYears(edition)).toEqual(['2025']);
  expect(wvEdition(editionWith2026)).toBe(true);
  expect(wvEditionYears(editionWith2026)).toEqual(['2026', '2025']);
  expect(
    wvEdition(
      '<table><tr><td><a href="/elections/Officials/?Year=2024">2024</a></td></tr></table>',
    ),
  ).toBe(false);
  expect(wvEdition(edition.replace('?Year=2025', '?Year=2024'))).toBe(false);
  expect(isEmptyWvRegister(emptyTable(sheriff.register, '2026'), sheriff.register, '2026')).toBe(
    true,
  );
  expect(wvRegister(emptyTable(sheriff.register, '2026'), sheriff.register, '2026')).toBeNull();
  const html = table(sheriff.register);
  expect(wvRegister(html, sheriff.register)?.size).toBe(55);
  expect(wvRegister(table(sheriff.register, '2026'), sheriff.register, '2026')?.size).toBe(55);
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
  expect(wvMatch(sheriff, registry, registry, '2026-12-20')).toEqual([]);
  expect(wvMatch(sheriff, registry, registry, '2027-02-02')).toHaveLength(1);
  const mrsTax = wvMatch(
    assessor,
    new Map([['Barbour', 'Riley B. Example, V']]),
    new Map([['Barbour', 'Mrs. Riley B. Example, V']]),
    day,
  );
  expect(mrsTax).toHaveLength(1);
  expect(mrsTax[0]?.holder).toMatchObject({ full: 'Riley B. Example, V', suffix: 'v' });
});
it('joins all five roles to exact single-seat offices without date, contact or party inference', () => {
  for (const s of wvOffices) {
    const register = wvRegister(table(s.register), s.register);
    if (!register) throw Error('bad register fixture');
    const matches =
      s === circuitClerk || s === surveyor
        ? wvRegisterRows(s, register, '2025', day)
        : (() => {
            const live =
              s === sheriff
                ? wvSheriffRows(sheriffs)
                : s === assessor
                  ? wvTaxRows(tax)
                  : new Map([['Barbour', 'Riley Example']]);
            if (!live) throw Error('bad fixture');
            return wvMatch(s, register, live, day);
          })();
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
    expect(placeDirectoryRows({ ...input, today: '2027-02-02' }).holdings).toHaveLength(1);
    expect(
      placeDirectoryRows({ ...input, today: '2027-02-02' }).holdings[0]?.termEndedOn,
    ).toBeUndefined();
    const wrongSourceUrl =
      s === circuitClerk || s === surveyor ? WV_REGISTER : registerUrl(s.register);
    // A failed fetch with a prior retained check carries the verified holder forward rather than dropping it.
    const carriedFetchError = placeDirectoryRows({
      ...input,
      outcomes: { [s.key]: 'fetch_error' },
      retainedChecks: { [s.key]: at },
    }).holdings;
    expect(carriedFetchError).toHaveLength(1);
    expect(carriedFetchError[0]?.carried).toBe(true);
    for (const change of [
      { outcomes: {} },
      { units: [u, u] },
      { refs: [ref, ref] },
      { rows: [row, row] },
      { outcomes: { [s.key]: 'fetch_error' } },
      ...[{ seats: 2 }, { county_geoid: '54003' }, { template_key: 'county-clerk' }].map((r) => ({
        refs: [{ ...ref, ...r }],
      })),
      ...[
        { name: 'Someone Else' },
        { quote: 'Other' },
        { term_end: '2028' },
        { source_url: wrongSourceUrl },
        { unit_name: 'Boone County' },
        { office_title: 'Clerk' },
      ].map((r) => ({ rows: [{ ...row, ...r }] })),
    ])
      expect(placeDirectoryRows({ ...input, ...change }).holdings).toEqual([]);
  }
});
it('reads 50 circuit clerks and 27 surveyors from the 2025 register and holds post-2028 terms without a fixed stop day', () => {
  const clerkHtml = table(circuitClerk.register, '2025', (countyName) => `Morgan ${countyName}`);
  const clerkReg = wvRegister(clerkHtml, circuitClerk.register, '2025');
  if (!clerkReg) throw Error('bad clerk register');
  const clerkRows = wvRegisterRows(circuitClerk, clerkReg, '2025', '2027-02-02');
  expect(clerkRows).toHaveLength(50);
  for (const excluded of WV_2026_UNEXPIRED_CIRCUIT_CLERK_COUNTIES) {
    expect(clerkRows.some((r) => r.unit.name === excluded + ' County')).toBe(false);
  }
  const clerk2026Html = table(
    circuitClerk.register,
    '2026',
    (countyName) => `Morgan ${countyName}`,
  );
  const clerk2026Reg = wvRegister(clerk2026Html, circuitClerk.register, '2026');
  if (!clerk2026Reg) throw Error('bad 2026 clerk register');
  expect(wvRegisterRows(circuitClerk, clerk2026Reg, '2026', '2027-02-02')).toHaveLength(55);

  const surveyorHtml = table(surveyor.register, '2025', (countyName, i) =>
    i < 27 ? `Jordan ${countyName}` : 'Vacant',
  );
  const surveyorReg = wvRegister(surveyorHtml, surveyor.register, '2025');
  if (!surveyorReg) throw Error('bad surveyor register');
  const surveyorRows = wvRegisterRows(surveyor, surveyorReg, '2025', '2027-02-02');
  expect(surveyorRows).toHaveLength(27);
  expect(surveyorRows.every((r) => r.holder?.full !== 'Vacant')).toBe(true);

  const u = jurisdiction('census:990109', {
    state: 'WV',
    kind: 'county',
    name: 'Barbour County',
    census_active: true,
  });
  const o = office('wv-cc-example', {
    title: 'Barbour County Circuit Clerk',
    jurisdiction_key: u.source_key,
    district_key: 'tiger:county:54001',
    office_type_id: circuitClerk.type,
    seats: 1,
  });
  const ref = officeRef(o.slug, {
    county_geoid: '54001',
    jurisdiction_key: u.source_key,
    jurisdiction_kind: 'county',
    office_type_id: circuitClerk.type,
    template_key: circuitClerk.template,
    district_key: o.district_key,
    seats: 1,
  });
  const barbour2025 = clerkRows.find((r) => r.unit.name === 'Barbour County');
  const barbourHolder = barbour2025 && directoryHolderOf(barbour2025);
  if (!barbourHolder) throw Error('missing barbour clerk');
  const baseInput = {
    today: '2027-02-02',
    checkedAt: '2027-02-02T11:00:00.000Z',
    rows: [barbourHolder],
    records: new Map([[o.slug, o]]),
    offices: [bodyOfficeOf(o)],
    refs: [ref],
    units: [u],
    outcomes: { [circuitClerk.key]: 'ok' },
  };
  expect(placeDirectoryRows(baseInput).holdings[0]?.termEndedOn).toBeUndefined();
  expect(
    placeDirectoryRows({
      ...baseInput,
      today: '2029-01-05',
      rows: [{ ...barbourHolder, first_seen_on: '2027-02-02' }],
    }).holdings[0]?.termEndedOn,
  ).toBe(WV_OFFICER_TERM_END);
  expect(
    placeDirectoryRows({
      ...baseInput,
      today: '2029-03-02',
      rows: [{ ...barbourHolder, first_seen_on: '2027-02-02' }],
    }).holdings,
  ).toEqual([]);

  const clerk2029Html = table(
    circuitClerk.register,
    '2029',
    (countyName) => `Morgan ${countyName}`,
  );
  const clerk2029Reg = wvRegister(clerk2029Html, circuitClerk.register, '2029');
  if (!clerk2029Reg) throw Error('bad 2029 clerk register');
  const barbour2029 = wvRegisterRows(circuitClerk, clerk2029Reg, '2029', '2029-03-10').find(
    (r) => r.unit.name === 'Barbour County',
  );
  const holder2029 = barbour2029 && directoryHolderOf(barbour2029);
  if (!holder2029) throw Error('missing 2029 barbour clerk');
  const seated2029 = placeDirectoryRows({
    ...baseInput,
    today: '2029-03-10',
    checkedAt: '2029-03-10T11:00:00.000Z',
    rows: [holder2029],
  }).holdings;
  expect(seated2029).toHaveLength(1);
  expect(seated2029[0]?.termEndedOn).toBeUndefined();
});
it('uses only registered public pages in memory, falls back when 2026 is empty, and stops after a refusal', async () => {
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
  let indexHtml = edition;
  const fetcher: Fetcher = {
    ...fakeFetcher(bucket, {}),
    async stream(req, consume) {
      expect(req.followRedirect?.('https://example.org/')).toBe(false);
      expect(req.transientStream).toBe(true);
      calls.push(req.url);
      if (broken) throw Error('network');
      if (block) return { kind: 'challenge', status: 403 };
      const body =
        req.url === WV_REGISTER
          ? indexHtml
          : req.url === sheriff.url
            ? sheriffs
            : req.url === registerUrl(sheriff.register, '2026')
              ? emptyTable(sheriff.register, '2026')
              : req.url === registerUrl(circuitClerk.register, '2026')
                ? emptyTable(circuitClerk.register, '2026')
                : req.url === registerUrl(surveyor.register, '2026')
                  ? emptyTable(surveyor.register, '2026')
                  : req.url === registerUrl(circuitClerk.register, '2025')
                    ? table(circuitClerk.register, '2025', (countyName) => `Morgan ${countyName}`)
                    : req.url === registerUrl(surveyor.register, '2025')
                      ? table(surveyor.register, '2025', (countyName, i) =>
                          i < 27 ? `Jordan ${countyName}` : 'Vacant',
                        )
                      : table(sheriff.register, '2025');
      const bytes = Buffer.from(body);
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
    (
      await readWvOfficers(
        ctx,
        new Set([assessor.key, prosecutor.key, circuitClerk.key, surveyor.key]),
      )
    ).map((r) => r.kind),
  ).toEqual(['ok']);
  expect(calls).toEqual([WV_REGISTER, registerUrl(sheriff.register, '2025'), sheriff.url]);

  // Index listing an empty 2026 edition falls back cleanly to 2025 on 2027-02-02 (no fixed stop day).
  calls.length = 0;
  indexHtml = editionWith2026;
  const febCtx = fixtureContext({ bucket, fetcher, now: new Date('2027-02-02T11:00:00.000Z') });
  const febReads = await readWvOfficers(febCtx, new Set([assessor.key, prosecutor.key]));
  expect(febReads.map((r) => r.kind)).toEqual(['ok', 'ok', 'ok']);
  const [sheriffRead, clerkRead, surveyorRead] = febReads;
  expect(sheriffRead?.kind === 'ok' ? sheriffRead.rows : []).toHaveLength(1);
  expect(clerkRead?.kind === 'ok' ? clerkRead.rows : []).toHaveLength(50);
  expect(surveyorRead?.kind === 'ok' ? surveyorRead.rows : []).toHaveLength(27);
  expect(calls).toEqual([
    WV_REGISTER,
    registerUrl(sheriff.register, '2026'),
    registerUrl(sheriff.register, '2025'),
    sheriff.url,
    registerUrl(circuitClerk.register, '2026'),
    registerUrl(circuitClerk.register, '2025'),
    registerUrl(surveyor.register, '2026'),
    registerUrl(surveyor.register, '2025'),
  ]);

  // An index whose only eligible year (2026) is empty fails closed as format (never ok with 0 officers).
  calls.length = 0;
  indexHtml = '<table><tr><td><a href="/elections/Officials/?Year=2026">2026</a></td></tr></table>';
  const emptyOnly = await readWvOfficers(
    febCtx,
    new Set([assessor.key, prosecutor.key, sheriff.key, surveyor.key]),
  );
  expect(emptyOnly.map((r) => r.kind)).toEqual(['format']);

  calls.length = 0;
  indexHtml = edition;
  block = true;
  expect((await readWvOfficers(ctx, new Set())).map((r) => r.kind)).toEqual([
    'refused',
    'refused',
    'refused',
    'refused',
    'refused',
  ]);
  expect(calls).toEqual([WV_REGISTER]);
  calls.length = 0;
  broken = true;
  expect(
    (await readWvOfficers(ctx, new Set([assessor.key, circuitClerk.key, surveyor.key]))).map(
      (r) => r.kind,
    ),
  ).toEqual(['fetch_error', 'fetch_error']);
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
