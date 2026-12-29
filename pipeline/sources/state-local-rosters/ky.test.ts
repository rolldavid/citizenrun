import { Readable } from 'node:stream';
import { describe, it, expect } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { kentuckySeats, kyCertifiedNov2026WinnersByOffice } from '../../stages/local/kentucky.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  KACO,
  kySources,
  kyCounties,
  kyFact,
  kyJudges,
  kyRows,
  kacoOfficers,
  readKentucky,
} from './ky.ts';
import type { DirectoryRow } from './types.ts';

const [attorney, clerk, judge] = kySources;
const today = '2026-12-20',
  checkedAt = today + 'T11:00:00.000Z';
const name = 'Jamie Q. Example',
  stamp = '2024-07-10T23:45:00Z';
const card = (county: string, title: string, holder: string) =>
  '<div><div class="official-county-name">' +
  county +
  ' County</div><div class="official-name"><h3>' +
  holder +
  '</h3></div><div class="official-title">' +
  title +
  '</div><div>private@example.invalid</div></div>';
const directory = kyCounties
  .map((n) => kySources.map((s) => card(n, s.title, name)).join(''))
  .join('');
const ag = kyCounties
  .map(
    (n) =>
      '<select><option value="' +
      n.toLowerCase() +
      '-21">' +
      n +
      '</option></select><div class="circuit"><h2>Commonwealth Attorney</h2><p>Casey Other</p></div><div class="county" id="' +
      n.toLowerCase() +
      '"><h2>County Attorney</h2><p>Hon. ' +
      name +
      '</p><address>private@example.invalid</address><p>Other Example</p></div>',
  )
  .join('');
const records = kyCounties.map((County) => ({ County, Clerk: name, Modified: stamp }));
function context(kaco = directory, attorneys = ag, clerks = JSON.stringify({ value: records })) {
  const bucket = createMemoryBucket(),
    calls: string[] = [];
  const fetcher: Fetcher = {
    ...fakeFetcher(bucket, {}),
    async stream(req, consume) {
      expect(req.transientStream).toBe(true);
      calls.push(req.url);
      const bytes = Buffer.from(
        req.url === KACO ? kaco : req.url === attorney.url ? attorneys : clerks,
      );
      const r = await consume(Readable.from([bytes]), {
        status: 200,
        contentType: 'text/plain',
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
        aborted: r === 'abort',
      };
    },
  };
  return { ctx: fixtureContext({ bucket, fetcher, now: new Date(checkedAt) }), calls };
}
function model(input: DirectoryRow | undefined) {
  const row = input && directoryHolderOf(input);
  if (!row) throw Error();
  const source = kySources.find((s) => s.key === row.directory);
  if (!source) throw Error();
  const unit = jurisdiction('census:100001', {
    name: 'Adair County',
    kind: 'county',
    state: 'KY',
    census_active: true,
  });
  const ref = officeRef('ky-adair-' + source.template, {
    jurisdiction_kind: 'county',
    jurisdiction_key: unit.source_key,
    district_key: 'tiger:county:21001',
    office_type_id: source.type,
    seats: 1,
    county_geoid: '21001',
    template_key: source.template,
  });
  const o = office(ref.slug, {
    title: 'Adair ' + source.title,
    office_type_id: ref.office_type_id,
    jurisdiction_key: unit.source_key,
    district_key: ref.district_key,
  });
  return {
    today,
    checkedAt,
    row,
    rows: [row],
    units: [unit],
    refs: [ref],
    offices: [bodyOfficeOf(o)],
    records: new Map([[o.slug, o]]),
  };
}
const item = (str: string, y: number, x = 27) => ({ str, y, x, width: 50 });
function pdf() {
  return Array.from({ length: 11 }, (_, i) => [
    item('Judge Executive', 740),
    item('Updated 10-22-26', 740),
    ...kyCounties
      .slice(i * 11, i * 11 + 11)
      .flatMap((n, k) => [
        item(n + ' County', 700 - 50 * k),
        item('The Honorable ' + name, 685 - 50 * k),
        item(n + ' County Judge Executive', 671 - 50 * k),
      ]),
  ]);
}
describe('current Kentucky county officials', () => {
  it('uses one county association check for the independent agency reads, preserving row dates and no contacts', async () => {
    const { ctx, calls } = context();
    for (const source of [attorney, clerk]) {
      const r = await readKentucky(ctx, source);
      if (r.kind !== 'ok') throw Error(r.kind);
      expect(r.rows).toHaveLength(118);
      expect(r.rows[0]).toMatchObject({
        officeTitle: source.title,
        holder: { full: name },
        sourceUrl: source.url,
        asOf: source === clerk ? '2024-07-10' : null,
        readOn: today,
        termStart: null,
        termEnd: null,
      });
      expect(JSON.stringify(r.rows)).not.toMatch(
        /@|Casey Other|Other Example|Fayette County|Jefferson County/,
      );
      const m = model(r.rows[0]);
      expect(placeDirectoryRows(m).holdings).toMatchObject([
        { officeKey: 'ky-adair-' + source.template, since: null, termEnd: null },
      ]);
    }
    expect(calls).toEqual([KACO, attorney.url, clerk.url]);
    expect(clerk.url).toContain('$select=County,Clerk,Modified');
  });
  it('withholds conflicting, duplicate, stale, future and unsafe names and incomplete batches', async () => {
    const rejected = [
      'Jamie X. Example',
      'Casey Example',
      'Acting Jamie Example',
      'Jamie Q. Example Jr.',
      'Jamie Example @',
    ];
    const invalidDates = ['2023-01-01T12:00:00Z', '2026-12-21T12:00:00Z', '2025-02-29T12:00:00Z'];
    const data = records.map((r, i) => ({
      ...r,
      Clerk: rejected[i] ?? name,
      Modified: invalidDates[i - rejected.length] ?? stamp,
    }));
    data.push(...data.slice(8, 9));
    const dup = directory + card('Boyd', clerk.title, name);
    const { ctx } = context(dup, ag, JSON.stringify({ value: data }));
    const r = await readKentucky(ctx, clerk);
    if (r.kind !== 'ok') throw Error(r.kind);
    expect(r.rows).toHaveLength(108);
    expect(r.rows[0]?.unit.name).toBe('Boyle County');
    const missing = context('');
    expect((await readKentucky(missing.ctx, clerk)).kind).toBe('format');
    expect(missing.calls).toEqual([KACO]);
    expect((await readKentucky(context(directory, ag, '{"value":[]}').ctx, clerk)).kind).toBe(
      'format',
    );
    expect(
      (await readKentucky(context(directory, ag.replace('adair-21', 'allen-21')).ctx, attorney))
        .kind,
    ).toBe('format');
  });
  it('requires exact county attorney sections, never the neighboring circuit or acting attorney', async () => {
    const html = ag
      .replace('<h2>County Attorney</h2>', '<h2>Commonwealth Attorney</h2>')
      .replace('id="allen"', 'id="unknown"')
      .replace(
        'id="anderson"><h2>County Attorney</h2><p>Hon.',
        'id="anderson"><h2>County Attorney</h2><p>Acting',
      );
    const r = await readKentucky(context(directory, html).ctx, attorney);
    if (r.kind !== 'ok') throw Error(r.kind);
    expect(r.rows).toHaveLength(115);
    expect(r.rows[0]?.unit.name).toBe('Ballard County');
  });
  it('requires the reviewed revision and aligned, consecutive county, name and judge executive lines', () => {
    const pages = pdf(),
      index = kacoOfficers(directory);
    if (!index) throw Error();
    const rows = kyRows(judge, kyJudges(pages), index, today);
    expect(rows).toHaveLength(118);
    expect(rows?.[0]).toMatchObject({
      sourceUrl: judge.url + '#page=1',
      asOf: '2026-10-22',
      readOn: today,
    });
    const m = model(rows?.[0]);
    expect(placeDirectoryRows(m).holdings).toHaveLength(1);
    if (!pages[0] || !pages[1]) throw Error();
    pages[0][3] = item('The Honorable ' + name, 685, 200);
    pages[0][5] = item('Adair County', 650);
    expect(kyRows(judge, kyJudges(pages), index, today)).toHaveLength(116);
    pages[1][1] = item('Updated 10-22-25', 740);
    expect(kyJudges(pages)).toBeNull();
    expect(kyJudges(pdf().slice(1))).toBeNull();
  });
  it('does not fall through on stale, conflicting, out-of-scope or unverified assignments', async () => {
    const r = await readKentucky(context().ctx, clerk);
    if (r.kind !== 'ok') throw Error(r.kind);
    const m = model(r.rows[0]);
    expect(kentuckySeats({ ...m, today: '2026-12-28' }).size).toBe(1);
    expect(kentuckySeats({ ...m, today: '2027-01-04' }).size).toBe(1);
    const heldJan4 = placeDirectoryRows({
      ...m,
      today: '2027-01-04',
      checkedAt: '2027-01-04T11:00:00.000Z',
      outcomes: { [clerk.key]: 'not_found' },
      retainedChecks: { [clerk.key]: checkedAt },
    }).holdings;
    expect(heldJan4).toHaveLength(1);
    expect(heldJan4[0]?.termEndedOn).toBe('2027-01-03');
    expect(
      placeDirectoryRows({
        ...m,
        today: '2027-03-04',
        checkedAt: '2027-03-04T11:00:00.000Z',
        outcomes: { [clerk.key]: 'not_found' },
        retainedChecks: { [clerk.key]: checkedAt },
      }).holdings[0]?.termEndedOn,
    ).toBe('2027-01-03');
    for (const change of [
      { today: '2027-03-05' },
      { rows: [m.row, m.row] },
      { units: [...m.units, ...m.units] },
      { refs: [...m.refs, ...m.refs] },
      ...[
        { seats: 2 },
        { template_key: 'circuit-court-clerk' },
        { county_geoid: '21003' },
        { district_key: 'tiger:county:21003' },
        { office_type_id: 'county-row-other' },
      ].map((over) => ({ refs: m.refs.map((ref) => ({ ...ref, ...over })) })),
    ]) {
      expect(kentuckySeats({ ...m, ...change }).size).toBe(0);
    }
    for (const change of [
      { office_title: 'Circuit Court Clerk' },
      { quote: m.row.quote.replace(name, 'Other Example') },
      { as_of: today },
      { source_url: attorney.url },
      { first: 'Other' },
      { term_end: '2027-01-03' },
      { unit_name: 'Allen County' },
    ]) {
      expect(placeDirectoryRows({ ...m, rows: [{ ...m.row, ...change }] }).holdings).toEqual([]);
    }
    expect(placeDirectoryRows({ ...m, outcomes: { [clerk.key]: 'refused' } }).holdings).toEqual([]);
    expect(kyFact(clerk, ['Adair', name, stamp], clerk.url, '2027-01-04')).toMatchObject({
      county: 'Adair County',
      asOf: '2024-07-10',
    });
    expect(kyFact(clerk, ['Adair', name, stamp], clerk.url, '2026-12-19')).toBeNull();
    expect(kyFact(clerk, ['LaRue', 'Jamie "Jay" Example', stamp], clerk.url, today)).toMatchObject({
      county: 'Larue County',
      fips: '21123',
    });
    expect(
      kyFact(attorney, ['LaRue', 'County Attorney', 'Honorable ' + name], attorney.url, today),
    ).toMatchObject({ county: 'Larue County', fips: '21123', person: { full: name } });
    const larueUnit = jurisdiction('census:100123', {
      name: 'LaRue County',
      kind: 'county',
      state: 'KY',
      census_active: true,
    });
    const larueRef = officeRef('ky-larue-' + clerk.template, {
      jurisdiction_kind: 'county',
      jurisdiction_key: larueUnit.source_key,
      district_key: 'tiger:county:21123',
      office_type_id: clerk.type,
      seats: 1,
      county_geoid: '21123',
      template_key: clerk.template,
    });
    const larueOffice = office(larueRef.slug, {
      title: 'LaRue ' + clerk.title,
      office_type_id: larueRef.office_type_id,
      jurisdiction_key: larueUnit.source_key,
      district_key: larueRef.district_key,
    });
    const larueRow = r.rows.find((row) => row.unit.name === 'Larue County');
    const larueHolder = larueRow && directoryHolderOf(larueRow);
    if (!larueHolder) throw Error('missing larue fixture');
    expect(
      kentuckySeats({
        today,
        rows: [larueHolder],
        units: [larueUnit],
        refs: [larueRef],
        records: new Map([[larueOffice.slug, larueOffice]]),
      }).size,
    ).toBe(1);
    // Past January 4, readKentucky continues fetching live sources; pre-turnover rows stay held
    // for 60 days while clerk rows with post-turnover Modified timestamps remain valid past March 5.
    const jan5Records = kyCounties.map((County) => ({
      County,
      Clerk: name,
      Modified: '2027-01-05T15:00:00Z',
    }));
    const { ctx: janCtx, calls: janCalls } = context(
      directory,
      ag,
      JSON.stringify({ value: jan5Records }),
    );
    const jan5Read = await readKentucky({ ...janCtx, today: '2027-01-06' }, clerk);
    if (jan5Read.kind !== 'ok') throw Error(jan5Read.kind);
    expect(janCalls).toEqual([KACO, clerk.url]);
    const jan5Model = model(jan5Read.rows[0]);
    expect(kentuckySeats({ ...jan5Model, today: '2027-03-05' }).size).toBe(1);
    const { ctx: staleCtx } = context();
    const staleJan5 = await readKentucky({ ...staleCtx, today: '2027-01-06' }, clerk);
    if (staleJan5.kind !== 'ok') throw Error(staleJan5.kind);
    const staleModel = model(staleJan5.rows[0]);
    expect(
      placeDirectoryRows({
        ...staleModel,
        today: '2027-01-06',
        checkedAt: '2027-01-06T11:00:00.000Z',
      }).holdings[0]?.termEndedOn,
    ).toBe('2027-01-03');
    expect(kentuckySeats({ ...staleModel, today: '2027-03-05' }).size).toBe(0);
    expect((await readKentucky({ ...staleCtx, today: '2026-12-19' }, clerk)).kind).toBe(
      'not_found',
    );
  });

  it('rejects defeated county officers seat-by-seat from January 4 onward across agency directories and confirms re-elected winners', async () => {
    const { ctx } = context();
    const r = await readKentucky({ ...ctx, today: '2027-01-05' }, clerk);
    if (r.kind !== 'ok') throw Error(r.kind);
    const m = model(r.rows[0]);

    const defeatedWinners = kyCertifiedNov2026WinnersByOffice([
      {
        office_key: 'ky-adair-county-clerk',
        election_date: '2026-11-03',
        kind: 'general',
        certified: true,
        candidates: [
          { name: 'Morgan Winner', party: 'republican', votes: 5400, winner: true },
          { name: name, party: 'democratic', votes: 3100, winner: false },
        ],
      },
    ]);
    // Defeated clerk is rejected on 5 January 2027 in both kentuckySeats and placeDirectoryRows.
    expect(
      kentuckySeats({ ...m, today: '2027-01-05', kyCertifiedNov2026Winners: defeatedWinners }).size,
    ).toBe(0);
    expect(
      placeDirectoryRows({
        ...m,
        today: '2027-01-05',
        checkedAt: '2027-01-05T11:00:00.000Z',
        kyCertifiedNov2026Winners: defeatedWinners,
      }).holdings,
    ).toEqual([]);

    // Re-elected clerk agreeing with the certified November 2026 winner is accepted with no
    // term-ended hold.
    const reelectedWinners = kyCertifiedNov2026WinnersByOffice([
      {
        office_key: 'ky-adair-county-clerk',
        election_date: '2026-11-03',
        kind: 'general',
        certified: true,
        candidates: [
          { name: name, party: 'republican', votes: 6100, winner: true },
          { name: 'Morgan Challenger', party: 'democratic', votes: 2900, winner: false },
        ],
      },
    ]);
    const reelected = placeDirectoryRows({
      ...m,
      today: '2027-01-05',
      checkedAt: '2027-01-05T11:00:00.000Z',
      kyCertifiedNov2026Winners: reelectedWinners,
    }).holdings;
    expect(reelected).toHaveLength(1);
    expect(reelected[0]?.name).toBe(name);
    expect(reelected[0]?.termEndedOn).toBeUndefined();
  });
});
