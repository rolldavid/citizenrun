import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { indexCitationPages } from '../../collect/citation-pages.ts';
import { extractHtmlText } from '../../crawlers/text-html.ts';
import { isQuoteGrounded, textKeys } from '../../extract/grounding.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import { ConflictRowSchema } from '../../lib/conflicts.ts';
import { DataFileError } from '../../lib/yaml.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { quoteSha256 } from '../../templates/checked.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import type { FakeAnswer } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import type { DerivedCycleRow, OfficeRefRow } from '../shared/office-ref.ts';
import { OfficeRefRowSchema } from '../shared/office-ref.ts';
import { buildElections } from './elections.ts';
import {
  checkLocalCycles,
  cyclesAgree,
  localCycleChecksKey,
  localCycleKey,
  mergeCycles,
  pageCycles,
  parseLocalCycles,
  readLocalCycleChecks,
  readLocalCycles,
  seatKeyOf,
} from './local-cycles.ts';
import type { LocalCycleRow } from './local-cycles.ts';

const NOW = new Date('2026-12-14T15:00:00.000Z');
const TODAY = '2026-12-14';
const PAGE = 'https://example.test/zz/elections/supervisors';
const QUOTE = 'Supervisorial Districts 1, 3 and 5 will be on the ballot in 2028.';
const PAGE_HTML = `<!doctype html><html><head><title>Elections</title></head><body><h1>Board of Supervisors</h1><p>${QUOTE}</p><p>Districts 2 and 4 are elected in 2026.</p></body></html>`;
const SLUG = 'zz-fixture-county-supervisor-district-3';

function supervisor(extra: Partial<OfficeRefRow> = {}): OfficeRefRow {
  return {
    slug: SLUG,
    identity: 'census:990001|board-of-supervisors|parent_fallback:census:990001:district-3',
    origin: 's04-expand',
    template_key: 'board-of-supervisors',
    office_type_id: 'county-commission',
    jurisdiction_key: 'census:990001',
    jurisdiction_kind: 'county',
    district_key: 'parent_fallback:census:990001:district-3',
    county_geoid: '99001',
    party: null,
    party_selection: null,
    partisan: false,
    schedule: 'ca_supervisor',
    track_set: 'ca_local_nonpartisan',
    stagger: [],
    stagger_group: null,
    seats: 1,
    body_size: 5,
    term_years: 4,
    pay_annual_cents: null,
    pay_range: null,
    template_seats: null,
    population: null,
    ...extra,
  };
}

function row(extra: Partial<LocalCycleRow> = {}): LocalCycleRow {
  return {
    state: 'CA',
    unit_key: 'census:990001',
    office_type_id: 'county-commission',
    seat_label: 'District 3',
    first: 2028,
    every: 4,
    source_url: PAGE,
    quote: QUOTE,
    read_on: '2026-12-14',
    ...extra,
  };
}

const YAML = `- state: CA
  unit_key: census:990001
  office_type_id: county-commission
  seat_label: District 3
  first: 2028
  every: 4
  source_url: ${PAGE}
  quote: ${QUOTE}
  read_on: 2026-12-14
`;

/** A result cycle of the supervisor's seat. */
function resultCycle(first: number, every: number): DerivedCycleRow {
  return {
    first,
    every,
    citation: {
      citation: `Certified results, ${String(first)}-03-05 primary`,
      sourceUrl: 'https://example.test/zz/results/primary',
      quote: 'Fixture Candidate 1 6100',
      validFrom: `${String(first)}-03-05`,
      validTo: null,
    },
    result_key: `${SLUG}|${String(first)}-03-05|primary|`,
    checked_at: '2026-11-01T00:00:00.000Z',
    basis: 'result',
  };
}

function setup(answers: Readonly<Record<string, FakeAnswer>>) {
  const bucket = createMemoryBucket();
  const fetcher = fakeFetcher(bucket, answers);
  return { bucket, fetcher, ctx: fixtureContext({ bucket, fetcher, now: NOW }) };
}

describe('the local cycles file', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'local-cycles-'));
    await mkdir(join(dir, 'local-cycles'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('reads the rows of a state, and none when the state has no file', async () => {
    await writeFile(join(dir, 'local-cycles', 'ca.yaml'), YAML);
    expect(await readLocalCycles('CA', dir)).toEqual([row()]);
    expect(await readLocalCycles('TX', dir)).toEqual([]);
  });

  it('refuses an invalid row, another state and a second row for a seat, naming no value', () => {
    expect(() => parseLocalCycles(YAML.replace('every: 4', 'every: 0'), 'CA', 'ca.yaml')).toThrow(
      DataFileError,
    );
    expect(() =>
      parseLocalCycles(
        YAML.replace(`source_url: ${PAGE}`, 'source_url: http://example.test/x'),
        'CA',
        'ca.yaml',
      ),
    ).toThrow(DataFileError);
    expect(() => parseLocalCycles(YAML.replace('read_on', 'read'), 'CA', 'ca.yaml')).toThrow(
      DataFileError,
    );
    let thrown: unknown;
    try {
      parseLocalCycles(`${YAML}${YAML.replace('state: CA', 'state: TX')}`, 'CA', 'ca.yaml');
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(DataFileError);
    expect((thrown as DataFileError).problems).toEqual([
      "ca.yaml: [1].state: not the file's state",
      'ca.yaml: [1]: a second row for the same seat',
    ]);
    expect((thrown as DataFileError).message).not.toContain(QUOTE);
  });

  it('names a seat by unit, office type and the kebab of its label', () => {
    expect(localCycleKey(row())).toBe('census:990001|county-commission|district-3');
    expect(localCycleKey(row({ seat_label: null }))).toBe('census:990001|county-commission|');
    expect(seatKeyOf(supervisor())).toBe('district-3');
    expect(seatKeyOf({ district_key: 'ward:0644000:district-14' })).toBe('district-14');
    expect(seatKeyOf({ district_key: 'tiger:county:99001' })).toBeNull();
  });
});

describe('local-cycles --check and the page cycles', () => {
  it('a page cycle grounds and is used', async () => {
    const { ctx, fetcher } = setup({ [PAGE]: { body: PAGE_HTML, contentType: 'text/html' } });
    const result = await checkLocalCycles(ctx, 'CA', [row()]);
    expect(fetcher.requests.map((r) => [r.url, r.method, r.state])).toEqual([[PAGE, 'GET', 'CA']]);
    expect(result).toMatchObject({ rows: 1, grounded: 1, failed: [], unchecked: [] });
    const checks = await readLocalCycleChecks(ctx, 'CA');
    expect(checks?.rows['census:990001|county-commission|district-3']).toMatchObject({
      source_url: PAGE,
      grounded: true,
      reason: 'grounded',
      checked_at: NOW.toISOString(),
    });

    const pages = pageCycles({ refs: [supervisor()], rows: [row()], checks });
    expect(pages.counts).toEqual({
      page_cycle_rows: 1,
      page_cycle_unmatched: 0,
      page_cycle_unscheduled: 0,
      page_cycle_ungrounded: 0,
    });
    const cycle = pages.cycles.get(SLUG);
    expect(cycle).toEqual({
      first: 2028,
      every: 4,
      citation: {
        citation: 'Election page, read 2026-12-14',
        sourceUrl: PAGE,
        quote: QUOTE,
        validFrom: '2026-12-14',
        validTo: null,
      },
      result_key: null,
      checked_at: NOW.toISOString(),
      basis: 'page',
    });
    expect(OfficeRefRowSchema.safeParse({ ...supervisor(), derived_cycle: cycle }).success).toBe(
      true,
    );

    // The California supervisor schedule elects every even year; the page gives the seat 2028.
    const merged = mergeCycles({
      refs: [supervisor()],
      results: new Map(),
      pages: pages.cycles,
      now: NOW,
      held: new Map(),
    });
    expect(merged.counts).toEqual({
      result_cycle_offices: 0,
      page_cycle_offices: 1,
      page_cycle_agreed: 0,
      cycle_conflicts: 0,
    });
    const out = buildElections({
      refs: [
        {
          ref: { ...supervisor(), derived_cycle: merged.cycles.get(SLUG) ?? null },
          statewide: false,
        },
      ],
      rules: rulesFor('CA'),
      state: 'CA',
      today: TODAY,
      now: NOW,
      newestRetrievedOn: null,
      heldCycles: new Map(),
    });
    expect(out.elections.map((e) => [e.election_date, e.kind])).toEqual([
      ['2028-03-07', 'primary'],
      ['2028-11-07', 'general'],
    ]);
    expect(out.pageCycleElections).toBe(2);
    expect(out.derivedElections).toBe(0);
    // The field meta names the page and its quote, one grounded source.
    expect(out.elections[1]?.field_meta['election_date']).toMatchObject({
      source_url: PAGE,
      quote: QUOTE,
      confidence: 'medium',
      checked_at: NOW.toISOString(),
    });
    expect(out.elections[1]?.field_meta['election_date']?.derived).toBeUndefined();
    // Without its cycle the seat has no years.
    const none = buildElections({
      refs: [{ ref: supervisor(), statewide: false }],
      rules: rulesFor('CA'),
      state: 'CA',
      today: TODAY,
      now: NOW,
      newestRetrievedOn: null,
      heldCycles: new Map(),
    });
    expect(none.elections).toEqual([]);
    expect(none.yearsUnknown).toBe(1);
  });

  it('a quote the page does not hold fails; a page that cannot be fetched is unchecked', async () => {
    const other = 'https://example.test/zz/elections/blocked';
    const { ctx } = setup({
      [PAGE]: { body: PAGE_HTML, contentType: 'text/html' },
      [other]: { kind: 'challenge', status: 403 },
    });
    const rows = [
      row({ quote: 'Supervisorial District 3 will be on the ballot in 2026.' }),
      row({ seat_label: 'District 1', source_url: other }),
    ];
    const result = await checkLocalCycles(ctx, 'CA', rows);
    expect(result.grounded).toBe(0);
    expect(result.failed).toEqual([
      { key: 'census:990001|county-commission|district-3', reason: 'not_found' },
    ]);
    expect(result.unchecked).toEqual([
      { key: 'census:990001|county-commission|district-1', reason: 'challenge' },
    ]);
    // Neither is used.
    const checks = await readLocalCycleChecks(ctx, 'CA');
    const refs = [
      supervisor(),
      supervisor({
        slug: 'zz-fixture-county-supervisor-district-1',
        district_key: 'parent_fallback:census:990001:district-1',
      }),
    ];
    const pages = pageCycles({ refs, rows, checks });
    expect(pages.cycles.size).toBe(0);
    expect(pages.counts.page_cycle_ungrounded).toBe(2);
  });

  it('a later check that cannot fetch the page carries the earlier grounding', async () => {
    const first = setup({ [PAGE]: { body: PAGE_HTML, contentType: 'text/html' } });
    await checkLocalCycles(first.ctx, 'CA', [row()]);
    const later = fixtureContext({
      bucket: first.bucket,
      fetcher: fakeFetcher(first.bucket, {}),
      now: new Date('2027-01-10T00:00:00.000Z'),
    });
    const result = await checkLocalCycles(later, 'CA', [row()]);
    expect(result.grounded).toBe(1);
    const checks = await readLocalCycleChecks(later, 'CA');
    expect(checks?.rows['census:990001|county-commission|district-3']).toMatchObject({
      grounded: true,
      reason: 'carried',
      checked_at: NOW.toISOString(),
    });
    // A changed quote is a new check: nothing is carried.
    const changed = await checkLocalCycles(later, 'CA', [row({ quote: `${QUOTE} ` })]);
    expect(changed.grounded).toBe(0);
  });

  it('rows are left out when no single office matches, it has no schedule, or no check', () => {
    const checked = {
      schema_version: 1 as const,
      state: 'CA',
      written_at: NOW.toISOString(),
      rows: {},
    };
    const pages = pageCycles({
      refs: [
        supervisor(),
        supervisor({
          slug: 'zz-fixture-county-assessor',
          office_type_id: 'assessor',
          schedule: null,
          district_key: 'tiger:county:99001',
        }),
      ],
      rows: [
        row(),
        row({ seat_label: 'District 9' }),
        row({ office_type_id: 'assessor', seat_label: null }),
      ],
      checks: checked,
    });
    expect(pages.counts).toEqual({
      page_cycle_rows: 3,
      page_cycle_unmatched: 1,
      page_cycle_unscheduled: 1,
      page_cycle_ungrounded: 1,
    });
    expect(localCycleChecksKey('CA')).toBe('pipeline-state/local-cycles/checked/CA.json');
  });
});

describe('mergeCycles', () => {
  const page: DerivedCycleRow = {
    first: 2028,
    every: 4,
    citation: {
      citation: 'Election page, read 2026-12-14',
      sourceUrl: PAGE,
      quote: QUOTE,
      validFrom: '2026-12-14',
      validTo: null,
    },
    result_key: null,
    checked_at: NOW.toISOString(),
    basis: 'page',
  };

  it('a results-derived cycle wins when both exist and agree', () => {
    expect(cyclesAgree(resultCycle(2024, 4), page)).toBe(true);
    const merged = mergeCycles({
      refs: [supervisor()],
      results: new Map([[SLUG, resultCycle(2024, 4)]]),
      pages: new Map([[SLUG, page]]),
      now: NOW,
      held: new Map(),
    });
    expect(merged.cycles.get(SLUG)).toEqual(resultCycle(2024, 4));
    expect(merged.conflicts).toEqual([]);
    expect(merged.counts).toMatchObject({ result_cycle_offices: 1, page_cycle_agreed: 1 });
  });

  it('a disagreeing page and result cycle are both dropped and listed', () => {
    for (const [result, field, chosen, other] of [
      [resultCycle(2022, 4), 'election_cycle_first', '2022', '2028'],
      [resultCycle(2024, 2), 'election_cycle_every', '2', '4'],
    ] as const) {
      expect(cyclesAgree(result, page)).toBe(false);
      const merged = mergeCycles({
        refs: [supervisor()],
        results: new Map([[SLUG, result]]),
        pages: new Map([[SLUG, page]]),
        now: NOW,
        held: new Map(),
      });
      expect(merged.cycles.size).toBe(0);
      expect(merged.counts).toMatchObject({ cycle_conflicts: 1, result_cycle_offices: 0 });
      expect(merged.conflicts).toEqual([
        {
          table: 'offices',
          row_key: SLUG,
          field,
          chosen: {
            value: chosen,
            source_url: 'https://example.test/zz/results/primary',
            checked_at: '2026-11-01T00:00:00.000Z',
          },
          others: [{ value: other, source_url: PAGE, quote: QUOTE, checked_at: NOW.toISOString() }],
        },
      ]);
      expect(ConflictRowSchema.safeParse(merged.conflicts[0]).success).toBe(true);
      // The seat's years then read unknown.
      const out = buildElections({
        refs: [
          {
            ref: { ...supervisor(), derived_cycle: merged.cycles.get(SLUG) ?? null },
            statewide: false,
          },
        ],
        rules: rulesFor('CA'),
        state: 'CA',
        today: TODAY,
        now: NOW,
        newestRetrievedOn: null,
        heldCycles: new Map(),
      });
      expect(out.yearsUnknown).toBe(1);
    }
  });

  it('a page that agrees with another class of the board gives that class', () => {
    const merge = (onlyFirst: boolean) =>
      mergeCycles({
        refs: [supervisor({ seats: 5 })],
        results: new Map([[SLUG, resultCycle(2022, 4)]]),
        pages: new Map([[SLUG, page]]),
        held: new Map([
          [
            SLUG,
            [
              { cycle: resultCycle(2022, 4), onlyFirst: false },
              { cycle: resultCycle(2024, 4), onlyFirst },
            ],
          ],
        ]),
        now: NOW,
      });
    const merged = merge(false);
    expect(merged.cycles.get(SLUG)).toEqual(resultCycle(2024, 4));
    expect(merged.conflicts).toEqual([]);
    expect(merged.counts).toMatchObject({ result_cycle_offices: 1, page_cycle_agreed: 1 });
    // A class that does not vote again is not one the page can name.
    expect(merge(true).counts).toMatchObject({ result_cycle_offices: 0, cycle_conflicts: 1 });
  });

  it('a page cycle stands alone and a result cycle stands alone', () => {
    const merged = mergeCycles({
      refs: [supervisor(), supervisor({ slug: 'zz-other' })],
      results: new Map([['zz-other', resultCycle(2024, 4)]]),
      pages: new Map([[SLUG, page]]),
      now: NOW,
      held: new Map(),
    });
    expect(merged.cycles.get(SLUG)).toBe(page);
    expect(merged.cycles.get('zz-other')?.basis).toBe('result');
    expect(merged.counts).toEqual({
      result_cycle_offices: 1,
      page_cycle_offices: 1,
      page_cycle_agreed: 0,
      cycle_conflicts: 0,
    });
  });

  it('parses all 69 California local-cycle rows and grounds cleaned multi-column PDF quotes', async () => {
    const caRows = await readLocalCycles('CA');
    expect(caRows).toHaveLength(69);

    const laD2 = caRows.find(
      (r) =>
        r.unit_key === 'census:123085' &&
        r.office_type_id === 'county-commission' &&
        r.seat_label === 'District 2',
    );
    expect(laD2?.quote).toBe('County Supervisor, 2nd District');
    // Multi-column PDF text where page headers and incumbent column text appear between the title and row.
    const laMultiColumnText =
      'PRESIDENTIAL PRIMARY ELECTION – MARCH 5, 2024\nOFFICE\nINCUMBENT\nPARTY\nLOS ANGELES COUNTY\nDistrict Attorney\nCounty Supervisor, 2nd District\nHolly Mitchell\nCounty Supervisor, 4th District\nJanice Hahn';
    expect(isQuoteGrounded(laD2?.quote ?? '', textKeys(laMultiColumnText))).toBe(true);

    const elDoradoRows = caRows.filter((r) => r.unit_key === 'census:183752');
    expect(elDoradoRows).toHaveLength(2);
    for (const rowItem of elDoradoRows) {
      expect(rowItem.quote).toBe('BOARD OF SUPERVISORS - District IV - District V');
      const elDoradoMultiColumnText =
        'PRIMARY ELECTION JUNE 2, 2026\nCOUNTY OFFICES\nASSESSOR\nBOARD OF SUPERVISORS - District IV - District V\nSHERIFF';
      expect(isQuoteGrounded(rowItem.quote, textKeys(elDoradoMultiColumnText))).toBe(true);
    }
  });

  it('recovers challenged CA local-cycle rows via verified saved citations', async () => {
    const laUrl =
      'https://content.lavote.gov/docs/rrcc/documents/office-to-be-elected-primary-2026-v-5.pdf';
    const quote = 'Supervisor (1st and 3rd Districts)';
    const savedAt = '2026-12-13T12:00:00.000Z';
    const bucket = createMemoryBucket();
    const htmlBytes = new TextEncoder().encode(
      `<html><body><p>County of Los Angeles Primary 2026: ${quote}</p></body></html>`,
    );
    const sha256 = createHash('sha256').update(htmlBytes).digest('hex');
    const key = bucketKeys.rawCache(sha256, 'html');
    await bucket.putBytes(key, htmlBytes, 'text/html');
    await indexCitationPages(bucket, [
      {
        run_id: 'local-ca',
        source_id: null,
        url: laUrl,
        final_url: laUrl,
        via: 'browser_local',
        user_agent: 'FixtureBrowser/0.0.0',
        status: 200,
        content_type: 'text/html',
        bytes: htmlBytes.byteLength,
        sha256,
        key,
        capture: null,
        fetched_at: savedAt,
      },
    ]);
    const fetcher = fakeFetcher(bucket, { [laUrl]: { kind: 'challenge', status: 403 } });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const result = await checkLocalCycles(ctx, 'CA', [
      row({
        unit_key: 'census:123085',
        seat_label: 'District 1',
        first: 2026,
        source_url: laUrl,
        quote,
      }),
    ]);
    expect(result).toMatchObject({ rows: 1, grounded: 1, failed: [], unchecked: [] });
    const checks = await readLocalCycleChecks(ctx, 'CA');
    expect(checks?.rows['census:123085|county-commission|district-1']).toMatchObject({
      grounded: true,
      reason: 'grounded',
      checked_at: savedAt,
    });
  });

  it('parses Delaware local-cycle rows, grounds all quotes against the saved index page, and emits exact 2027 vote days', async () => {
    const deRows = await readLocalCycles('DE');
    expect(deRows.length).toBe(61);

    const heldUnits = new Set(
      deRows
        .filter((r) => r.status === 'held')
        .map((r) => `${r.unit_key}|${r.office_type_id === 'public-power-board' ? 'bpw' : 'town'}`),
    );
    expect(heldUnits.size).toBe(50);

    const cancelledRows = deRows.filter((r) => r.status === 'cancelled');
    expect(cancelledRows.map((r) => r.unit_key).sort()).toEqual(['census:161536', 'census:207646']);

    const { bytes } = await readSavedSample(
      join(
        import.meta.dirname,
        '..',
        '..',
        'sources',
        '__fixtures__',
        'de-municipal-notices',
        'municipality-index.html',
      ),
    );
    const keys = textKeys(extractHtmlText(new TextDecoder().decode(bytes)));
    for (const r of deRows) {
      expect(isQuoteGrounded(r.quote, keys), r.quote).toBe(true);
    }

    const frankfordRef = supervisor({
      slug: 'de-frankford-town',
      identity: 'census:101819|placeholder|tiger:place:1028310',
      template_key: null,
      office_type_id: 'city-council',
      jurisdiction_key: 'census:101819',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:1028310',
      schedule: null,
      track_set: null,
    });
    const doverMayorRef = supervisor({
      slug: 'de-mayor-dover-city',
      identity: 'census:207645|dover-mayor|tiger:place:1021200',
      template_key: 'dover-mayor',
      office_type_id: 'mayor',
      jurisdiction_key: 'census:207645',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:1021200',
      schedule: 'de_muni_charter',
      track_set: 'de_muni_charter',
    });
    const magnoliaRef = supervisor({
      slug: 'de-magnolia-town',
      identity: 'census:207646|placeholder|tiger:place:1044430',
      template_key: null,
      office_type_id: 'city-council',
      jurisdiction_key: 'census:207646',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:1044430',
      schedule: null,
      track_set: null,
    });

    const selected = deRows.filter(
      (r) =>
        r.unit_key === 'census:101819' ||
        (r.unit_key === 'census:207645' && r.office_type_id === 'mayor') ||
        r.unit_key === 'census:207646',
    );
    const { ctx } = setup({
      'https://elections.delaware.gov/municipality/index.html': {
        body: new TextDecoder().decode(bytes),
        contentType: 'text/html',
      },
    });
    const checkResult = await checkLocalCycles(ctx, 'DE', selected);
    expect(checkResult.grounded).toBe(selected.length);
    const checks = await readLocalCycleChecks(ctx, 'DE');

    const refs = [frankfordRef, doverMayorRef, magnoliaRef];
    const pages = pageCycles({ refs, rows: selected, checks });
    expect(pages.cycles.get('de-frankford-town')?.election_date).toBe('2027-02-06');
    expect(pages.cycles.get('de-mayor-dover-city')?.election_date).toBe('2027-04-20');
    // Cancelled town election emits no active cycle.
    expect(pages.cycles.has('de-magnolia-town')).toBe(false);

    const built = buildElections({
      refs: refs.map((ref) => ({
        ref: { ...ref, derived_cycle: pages.cycles.get(ref.slug) ?? null },
        statewide: false,
      })),
      rules: rulesFor('DE'),
      state: 'DE',
      today: '2026-12-27',
      now: new Date('2026-12-27T12:00:00.000Z'),
      newestRetrievedOn: '2026-12-27',
      heldCycles: new Map(),
    });
    expect(
      built.elections.map((e) => [e.office_key, e.election_date, e.kind, e.elects_outright]),
    ).toEqual([
      ['de-frankford-town', '2027-02-06', 'general', true],
      ['de-mayor-dover-city', '2027-04-20', 'general', true],
    ]);
    expect(built.pageCycleElections).toBe(2);
  });

  it('parses all 213 Oregon May 2027 local-cycle seats across 77 boards in Clackamas, Deschutes, and Multnomah', async () => {
    const orRows = await readLocalCycles('OR');
    expect(orRows).toHaveLength(213);
    expect(new Set(orRows.map((r) => r.unit_key)).size).toBe(77);
    expect(orRows.every((r) => r.first === 2027)).toBe(true);

    // Verify all 8 boards corrected from prior estimates against the live clerk lists.
    const countFor = (unitKey: string) => orRows.filter((r) => r.unit_key === unitKey).length;
    expect(countFor('census:202451')).toBe(4); // Burlington Water (Pos 2, 3, 4 + Pos 5 unexpired)
    expect(countFor('census:202466')).toBe(3); // David Douglas SD 40 (Pos 4, 5, 7)
    expect(countFor('census:182452')).toBe(2); // Parkrose SD 3 (Pos 2, 3)
    expect(countFor('census:211829')).toBe(4); // Canby Fire District (Zones 1, 2, 3, 5)
    expect(countFor('census:154632')).toBe(2); // Palatine Hill Water (Pos 4, 5)
    expect(countFor('census:133257')).toBe(2); // Southwood Park Water (Pos 1, 4)
    expect(countFor('census:133251')).toBe(3); // Wildwood Annex Water (Pos 1, 2, 3)
    expect(countFor('census:207053')).toBe(2); // Oak Lodge Water Services Authority (Pos 4, 5)

    // Unexpired two-year seats carry every: 2 so they also appear in 2029.
    const burlington5 = orRows.find(
      (r) => r.unit_key === 'census:202451' && r.seat_label === 'Position 5',
    );
    expect(burlington5?.every).toBe(2);
    expect(burlington5?.quote).toContain('2-year unexpired term');
  });

  it('disambiguates multiple same-type posts in one unit via optional template_key without altering legacy keys', () => {
    const clerkRow = row({
      state: 'AR',
      unit_key: 'census:100358',
      office_type_id: 'city-officer',
      template_key: 'ar-muni-first-class-clerk',
      seat_label: null,
      first: 2030,
      every: 4,
    });
    const treasurerRow = row({
      state: 'AR',
      unit_key: 'census:100358',
      office_type_id: 'city-officer',
      template_key: 'ar-muni-first-class-treasurer',
      seat_label: null,
      first: 2030,
      every: 4,
    });
    expect(localCycleKey(row())).toBe('census:990001|county-commission|district-3');
    expect(localCycleKey(clerkRow)).toBe('census:100358|city-officer||ar-muni-first-class-clerk');
    expect(localCycleKey(treasurerRow)).toBe(
      'census:100358|city-officer||ar-muni-first-class-treasurer',
    );

    const clerkRef = supervisor({
      slug: 'ar-fixture-city-clerk',
      jurisdiction_key: 'census:100358',
      district_key: 'census:100358',
      office_type_id: 'city-officer',
      template_key: 'ar-muni-first-class-clerk',
    });
    const treasurerRef = supervisor({
      slug: 'ar-fixture-city-treasurer',
      jurisdiction_key: 'census:100358',
      district_key: 'census:100358',
      office_type_id: 'city-officer',
      template_key: 'ar-muni-first-class-treasurer',
    });
    const checks = {
      schema_version: 1 as const,
      state: 'AR' as const,
      written_at: '2026-12-29T00:00:00.000Z',
      rows: {
        [localCycleKey(clerkRow)]: {
          source_url: clerkRow.source_url,
          quote_sha256: quoteSha256(clerkRow.quote),
          grounded: true,
          reason: 'ok' as const,
          checked_at: '2026-12-29T00:00:00.000Z',
          text_sha256: 'a'.repeat(64),
        },
        [localCycleKey(treasurerRow)]: {
          source_url: treasurerRow.source_url,
          quote_sha256: quoteSha256(treasurerRow.quote),
          grounded: true,
          reason: 'ok' as const,
          checked_at: '2026-12-29T00:00:00.000Z',
          text_sha256: 'a'.repeat(64),
        },
      },
    };
    const out = pageCycles({
      refs: [clerkRef, treasurerRef],
      rows: [clerkRow, treasurerRow],
      checks,
    });
    expect(out.counts.page_cycle_unmatched).toBe(0);
    expect(out.cycles.get('ar-fixture-city-clerk')?.first).toBe(2030);
    expect(out.cycles.get('ar-fixture-city-treasurer')?.first).toBe(2030);
  });

  it('parses and validates all added state local-cycles YAML files', async () => {
    const expected: readonly [string, number][] = [
      ['AR', 1192],
      ['ID', 103],
      ['IL', 728],
      ['KY', 238],
      ['MN', 26],
      ['NC', 200],
      ['NE', 145],
      ['OH', 175],
      ['SC', 91],
      ['UT', 149],
      ['WA', 90],
    ];
    for (const [state, count] of expected) {
      const rows = await readLocalCycles(state);
      expect(rows, state).toHaveLength(count);
    }
  });
});
