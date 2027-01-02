import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { BOfficeSchema } from '@citizenrun/shared';
import type { BOffice } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { indexCitationPages } from '../../collect/citation-pages.ts';
import { extractHtmlText } from '../../crawlers/text-html.ts';
import { isQuoteGrounded, textKeys } from '../../extract/grounding.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import { ConflictRowSchema } from '../../lib/conflicts.ts';
import { loadSources, sourceHosts } from '../../lib/data-files.ts';
import { dataDir } from '../../lib/paths.ts';
import { PIPELINE_STATES } from '../../lib/states.ts';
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
  applyPageCycleTermLengths,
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
import { applySeatsUpNext } from './special-elections.ts';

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

  it('parses all California county and municipal local-cycle rows and grounds cleaned multi-column PDF quotes', async () => {
    const caRows = await readLocalCycles('CA');
    expect(caRows).toHaveLength(178);
    expect(caRows.filter((r) => r.office_type_id === 'county-commission')).toHaveLength(69);

    const laD2 = caRows.find(
      (r) =>
        r.unit_key === 'census:123085' &&
        r.office_type_id === 'county-commission' &&
        r.seat_label === 'District 2',
    );
    expect(laD2?.quote).toBe('County Supervisor, 2nd District');
    // Multi-column PDF text where page headers and incumbent column text appear between the title and row.
    const laMultiColumnText =
      'PRESIDENTIAL PRIMARY ELECTION – MARCH 5, 2024\nOFFICE\nINCUMBENT\nPARTY\nLOS ANGELES COUNTY\nDistrict Attorney\nCounty Supervisor, 2nd District\nFixture Person A\nCounty Supervisor, 4th District\nFixture Person B';
    expect(isQuoteGrounded(laD2?.quote ?? '', textKeys(laMultiColumnText))).toBe(true);

    const elDoradoRows = caRows.filter((r) => r.unit_key === 'census:183752');
    expect(elDoradoRows).toHaveLength(2);
    for (const rowItem of elDoradoRows) {
      expect(rowItem.quote).toBe('BOARD OF SUPERVISORS - District IV - District V');
      const elDoradoMultiColumnText =
        'PRIMARY ELECTION JUNE 2, 2026\nCOUNTY OFFICES\nASSESSOR\nBOARD OF SUPERVISORS - District IV - District V\nSHERIFF';
      expect(isQuoteGrounded(rowItem.quote, textKeys(elDoradoMultiColumnText))).toBe(true);
    }

    // Los Angeles Mayor carries 2030-11-05; Lancaster carries the LA County printed 2028-04-04 date.
    const laMayor = caRows.find(
      (r) => r.unit_key === 'census:161174' && r.office_type_id === 'mayor',
    );
    expect(laMayor?.election_date).toBe('2030-11-05');
    const lancaster = caRows.find(
      (r) => r.unit_key === 'census:184451' && r.office_type_id === 'city-council',
    );
    expect(lancaster?.election_date).toBe('2028-04-04');
    expect(lancaster?.source_url).toContain('lavote.gov');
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

  it('parses all 213 Oregon May 2027 special-district/school seats plus 4 Portland city seats in data/local-cycles/or.yaml', async () => {
    const orRows = await readLocalCycles('OR');
    expect(orRows).toHaveLength(217);
    const districtRows = orRows.filter((r) => r.unit_key !== 'census:211254');
    expect(districtRows).toHaveLength(213);
    expect(new Set(districtRows.map((r) => r.unit_key)).size).toBe(77);
    expect(districtRows.every((r) => r.first === 2027)).toBe(true);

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

  it('parses data/local-cycles/sd.yaml with statutory March 2, 2027 township meetings and zero unconfirmed 2027 municipal votes', async () => {
    const sdRows = await readLocalCycles('SD');
    expect(
      sdRows.filter((r) => r.office_type_id === 'city-council' || r.office_type_id === 'mayor'),
    ).toEqual([]);
    expect(sdRows).toHaveLength(3);
    for (const row of sdRows) {
      expect(row.office_type_id).toBe('township-board');
      expect(row.election_date).toBe('2027-03-02');
      expect(row.citation).toBe('SDCL 8-3-1');
    }
  });

  it('parses data/local-cycles/wv.yaml with New Cumberland council on 11 May 2027 and Morgantown on 27 April 2027', async () => {
    const wvRows = await readLocalCycles('WV');
    const newCumberland = wvRows.find((r) => r.unit_key === 'census:136386');
    expect(newCumberland?.unit_key).toBe('census:136386');
    expect(newCumberland?.office_type_id).toBe('city-council');
    expect(newCumberland?.seat_label).toBeNull();
    expect(newCumberland?.election_date).toBe('2027-05-11');
    expect(newCumberland?.status).toBe('held');
    expect(newCumberland?.source_url).toBe('https://wvlegals.com/public-notice-37269/');

    // Neither mayor nor recorder is on New Cumberland's May 11, 2027 ballot.
    expect(
      wvRows.some(
        (r) =>
          r.unit_key === 'census:136386' &&
          (r.office_type_id === 'mayor' || r.office_type_id === 'city-officer'),
      ),
    ).toBe(false);
  });

  it('parses data/local-cycles/ma.yaml with verified 2027 dates for Bedford and Freetown', async () => {
    const maRows = await readLocalCycles('MA');
    const byUnit = new Map(
      maRows
        .filter((r) => r.unit_key === 'census:183905' || r.unit_key === 'census:166479')
        .map((r) => [r.unit_key, r]),
    );
    expect(byUnit.get('census:183905')?.election_date).toBe('2027-03-13');
    expect(byUnit.get('census:183905')?.office_type_id).toBe('township-board');
    expect(byUnit.get('census:166479')?.election_date).toBe('2027-04-05');
    expect(byUnit.get('census:166479')?.office_type_id).toBe('township-board');
  });

  it('preserves election_date, status, seats_up, second_date, and citation when a certified result agrees with a dated page row across CA, AZ, FL, MA, NY, NJ, and OK charter schedules', () => {
    const today = '2026-12-28';
    const now = new Date('2026-12-28T12:00:00.000Z');
    const cases: readonly {
      readonly state: string;
      readonly slug: string;
      readonly schedule: string | null;
      readonly trackSet: string | null;
      readonly templateKey: string | null;
      readonly officeTypeId: string;
      readonly first: number;
      readonly every: number;
      readonly resultYear: number;
      readonly electionDate: string;
      readonly secondDate?: string;
      readonly secondKind?: 'general_runoff';
      readonly seats?: number;
      readonly seatsUp?: number;
    }[] = [
      {
        state: 'CA',
        slug: 'ca-fixture-city-mayor',
        schedule: 'ca_local_general',
        trackSet: 'ca_local_nonpartisan',
        templateKey: 'los-angeles-mayor',
        officeTypeId: 'mayor',
        first: 2026,
        every: 4,
        resultYear: 2026,
        electionDate: '2030-11-05',
      },
      {
        state: 'AZ',
        slug: 'az-phoenix-city-mayor',
        schedule: 'az_muni_local',
        trackSet: 'az_muni_charter',
        templateKey: 'phoenix-mayor',
        officeTypeId: 'mayor',
        first: 2028,
        every: 4,
        resultYear: 2024,
        electionDate: '2028-11-07',
      },
      {
        state: 'FL',
        slug: 'fl-jacksonville-city-mayor',
        schedule: 'fl_muni_charter',
        trackSet: 'fl_muni_charter',
        templateKey: 'city-mayor',
        officeTypeId: 'mayor',
        first: 2027,
        every: 4,
        resultYear: 2023,
        electionDate: '2027-03-09',
        secondDate: '2027-05-18',
        secondKind: 'general_runoff',
      },
      {
        state: 'MA',
        slug: 'ma-fixture-city-mayor',
        schedule: 'ma_muni_city_charter',
        trackSet: 'ma_muni_charter',
        templateKey: 'city-mayor',
        officeTypeId: 'mayor',
        first: 2029,
        every: 4,
        resultYear: 2025,
        electionDate: '2029-11-06',
      },
      {
        state: 'NY',
        slug: 'ny-rochester-city-council-at-large',
        schedule: 'ny_muni_charter',
        trackSet: 'ny_muni_charter',
        templateKey: 'rochester-council-at-large',
        officeTypeId: 'city-council',
        first: 2029,
        every: 4,
        resultYear: 2025,
        electionDate: '2029-11-06',
      },
      {
        state: 'NJ',
        slug: 'nj-fixture-city-council',
        schedule: 'nj_muni_local',
        trackSet: 'nj_muni_local',
        templateKey: 'city-council',
        officeTypeId: 'city-council',
        first: 2027,
        every: 4,
        resultYear: 2023,
        electionDate: '2027-05-11',
        seats: 6,
        seatsUp: 3,
      },
      {
        state: 'OK',
        slug: 'ok-norman-city-council-ward-1',
        schedule: 'ok_muni_local',
        trackSet: 'ok_muni_local',
        templateKey: 'city-council',
        officeTypeId: 'city-council',
        first: 2025,
        every: 2,
        resultYear: 2025,
        electionDate: '2027-02-09',
      },
    ];

    for (const c of cases) {
      const ref = supervisor({
        slug: c.slug,
        identity: `census:990001|${c.templateKey ?? 'office'}|tiger:place:9900001`,
        template_key: c.templateKey,
        office_type_id: c.officeTypeId,
        jurisdiction_kind: 'city',
        district_key: 'tiger:place:9900001',
        schedule: c.schedule,
        track_set: c.trackSet,
        seats: c.seats ?? 1,
        body_size: c.seats ?? null,
        term_years: c.every,
      });
      const pageRow: DerivedCycleRow = {
        first: c.first,
        every: c.every,
        citation: {
          citation: `Official municipal calendar for ${c.state}`,
          sourceUrl: `https://example.test/${c.state.toLowerCase()}/calendar`,
          quote: `Municipal election scheduled for ${c.electionDate}`,
          validFrom: today,
          validTo: null,
        },
        result_key: null,
        checked_at: now.toISOString(),
        basis: 'page',
        election_date: c.electionDate,
        status: 'held',
        ...(c.seatsUp !== undefined ? { seats_up: c.seatsUp } : {}),
        ...(c.secondDate !== undefined && c.secondKind !== undefined
          ? { second_date: c.secondDate, second_kind: c.secondKind }
          : {}),
      };
      const agreeingResult: DerivedCycleRow = {
        first: c.resultYear,
        every: c.every,
        citation: {
          citation: `Certified results, ${String(c.resultYear)} general`,
          sourceUrl: `https://example.test/${c.state.toLowerCase()}/results`,
          quote: 'Fixture Winner 5000',
          validFrom: `${String(c.resultYear)}-11-05`,
          validTo: null,
        },
        result_key: `${c.slug}|${String(c.resultYear)}-11-05|general|`,
        checked_at: '2026-11-15T00:00:00.000Z',
        basis: 'result',
      };

      const merged = mergeCycles({
        refs: [ref],
        results: new Map([[c.slug, agreeingResult]]),
        pages: new Map([[c.slug, pageRow]]),
        held: new Map(),
        now,
      });
      expect(merged.conflicts, c.state).toEqual([]);
      expect(merged.counts, c.state).toMatchObject({
        result_cycle_offices: 1,
        page_cycle_agreed: 1,
      });
      const kept = merged.cycles.get(c.slug);
      expect(kept?.election_date, c.state).toBe(c.electionDate);
      expect(kept?.status, c.state).toBe('held');
      expect(kept?.citation, c.state).toEqual(pageRow.citation);
      if (c.seatsUp !== undefined) {
        expect(kept?.seats_up, c.state).toBe(c.seatsUp);
      }

      const built = buildElections({
        refs: [{ ref: { ...ref, derived_cycle: kept ?? null }, statewide: false }],
        rules: rulesFor(c.state),
        state: c.state,
        today,
        now,
        newestRetrievedOn: today,
        heldCycles: new Map(),
      });
      const dates = built.elections.map((e) => [e.election_date, e.kind]);
      expect(dates, c.state).toContainEqual([c.electionDate, 'general']);
      if (c.secondDate !== undefined && c.secondKind !== undefined) {
        expect(dates, c.state).toContainEqual([c.secondDate, c.secondKind]);
      }
      const primaryDated = built.elections.find((e) => e.election_date === c.electionDate);
      expect(primaryDated?.field_meta['election_date'], c.state).toMatchObject({
        source_url: pageRow.citation.sourceUrl,
        quote: pageRow.citation.quote,
        confidence: 'medium',
      });
      if (c.seatsUp !== undefined) {
        const contest = built.contestsBySlug.get(c.slug)?.find((x) => x.date === c.electionDate);
        expect(contest?.seatsUp, c.state).toBe(c.seatsUp);
      }
    }
  });

  it('validates seats_up and second_date/second_kind refinements on LocalCycleRowSchema', () => {
    const withRunoff = `${YAML}  election_date: '2027-03-09'\n  seats_up: 4\n  second_date: '2027-05-18'\n  second_kind: general_runoff\n`;
    const parsed = parseLocalCycles(withRunoff, 'CA', 'ca.yaml');
    expect(parsed[0]).toMatchObject({
      election_date: '2027-03-09',
      seats_up: 4,
      second_date: '2027-05-18',
      second_kind: 'general_runoff',
    });

    // Rejects second_date without second_kind, or second_date on/before election_date.
    expect(() =>
      parseLocalCycles(
        `${YAML}  election_date: '2027-03-09'\n  second_date: '2027-05-18'\n`,
        'CA',
        'ca.yaml',
      ),
    ).toThrow(DataFileError);
    expect(() =>
      parseLocalCycles(
        `${YAML}  election_date: '2027-05-18'\n  second_date: '2027-03-09'\n  second_kind: general_runoff\n`,
        'CA',
        'ca.yaml',
      ),
    ).toThrow(DataFileError);
  });

  it('overrides template term_years on single-seat mayors (Wisconsin 3/4-year mayors and Lindenhurst NY 4-year mayor) without altering multi-seat boards', () => {
    const makeOffice = (
      slug: string,
      unitKey: string,
      officeTypeId: string,
      seats: number,
      termYears: number,
    ): BOffice =>
      BOfficeSchema.parse({
        source_key: slug,
        slug,
        jurisdiction_key: unitKey,
        district_key: `tiger:place:${unitKey.slice(-7)}`,
        office_type_id: officeTypeId,
        title: `${slug} title`,
        placeholder: false,
        seats,
        body_size: seats > 1 ? seats : null,
        seats_up_next: null,
        vacant_seats_up_next: null,
        term_years: termYears,
        term_limit_terms: null,
        partisan: false,
        party_selection: null,
        electorate: null,
        pay_annual_cents: null,
        pay_kind: null,
        pay_amount_cents: null,
        pay_period: null,
        pay_change_note: null,
        benefits: null,
        hours_per_week: null,
        full_time: null,
        meeting_times: null,
        fits_day_job: null,
        filing_fee_cents: null,
        signatures_required: null,
        where_to_file: null,
        eligibility: null,
        field_meta: {},
      });

    const franklinRef = supervisor({
      slug: 'wi-franklin-city-mayor',
      jurisdiction_key: 'census:136561',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:5527300',
      office_type_id: 'mayor',
      template_key: 'wi-muni-city-mayor',
      schedule: 'wi_muni_city',
      track_set: 'wi_muni_papers',
      seats: 1,
      body_size: null,
      term_years: 2,
    });
    const wauwatosaRef = supervisor({
      slug: 'wi-wauwatosa-city-mayor',
      jurisdiction_key: 'census:225872',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:5584675',
      office_type_id: 'mayor',
      template_key: 'wi-muni-city-mayor',
      schedule: 'wi_muni_city',
      track_set: 'wi_muni_papers',
      seats: 1,
      body_size: null,
      term_years: 2,
    });
    const lindenhurstRef = supervisor({
      slug: 'ny-lindenhurst-village-mayor',
      jurisdiction_key: 'census:170648',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:3642554',
      office_type_id: 'mayor',
      template_key: 'village-mayor',
      schedule: 'ny_muni_village',
      track_set: 'ny_muni_village',
      seats: 1,
      body_size: null,
      term_years: 2,
    });
    const multiSeatRef = supervisor({
      slug: 'wi-fixture-city-council',
      jurisdiction_key: 'census:999999',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:5599999',
      office_type_id: 'city-council',
      template_key: 'wi-muni-city-alderpersons',
      schedule: 'wi_muni_city',
      track_set: 'wi_muni_papers',
      seats: 6,
      body_size: 6,
      term_years: 4,
    });

    const offices = [
      makeOffice(franklinRef.slug, franklinRef.jurisdiction_key, 'mayor', 1, 2),
      makeOffice(wauwatosaRef.slug, wauwatosaRef.jurisdiction_key, 'mayor', 1, 2),
      makeOffice(lindenhurstRef.slug, lindenhurstRef.jurisdiction_key, 'mayor', 1, 2),
      makeOffice(multiSeatRef.slug, multiSeatRef.jurisdiction_key, 'city-council', 6, 4),
    ];
    const pageOf = (first: number, every: number): DerivedCycleRow => ({
      first,
      every,
      citation: {
        citation: 'Official municipal election page',
        sourceUrl: 'https://example.test/municipal-terms',
        quote: `Mayor serves a ${String(every)}-year term`,
        validFrom: '2026-12-27',
        validTo: null,
      },
      result_key: null,
      checked_at: NOW.toISOString(),
      basis: 'page',
    });
    const pages = new Map<string, DerivedCycleRow>([
      [franklinRef.slug, pageOf(2026, 3)],
      [wauwatosaRef.slug, pageOf(2024, 4)],
      [lindenhurstRef.slug, pageOf(2028, 4)],
      [multiSeatRef.slug, pageOf(2027, 2)],
    ]);

    const applied = applyPageCycleTermLengths({
      offices,
      officeRefs: [franklinRef, wauwatosaRef, lindenhurstRef, multiSeatRef],
      pages,
      merged: pages,
      checkedAt: NOW.toISOString(),
    });
    expect(applied.overridden).toBe(3);
    const officeBySlug = new Map(applied.offices.map((o) => [o.slug, o]));
    const refBySlug = new Map(applied.officeRefs.map((r) => [r.slug, r]));
    expect(officeBySlug.get(franklinRef.slug)?.term_years).toBe(3);
    expect(refBySlug.get(franklinRef.slug)?.term_years).toBe(3);
    expect(officeBySlug.get(wauwatosaRef.slug)?.term_years).toBe(4);
    expect(refBySlug.get(wauwatosaRef.slug)?.term_years).toBe(4);
    expect(officeBySlug.get(lindenhurstRef.slug)?.term_years).toBe(4);
    expect(refBySlug.get(lindenhurstRef.slug)?.term_years).toBe(4);
    // Multi-seat staggered council keeps its 4-year term despite biennial cycle.
    expect(officeBySlug.get(multiSeatRef.slug)?.term_years).toBe(4);

    // Franklin (first 2026, every 3) gets 2029-04-03; Wauwatosa (first 2024, every 4) gets 2028-04-04.
    const franklinUpdated = refBySlug.get(franklinRef.slug);
    const wauwatosaUpdated = refBySlug.get(wauwatosaRef.slug);
    if (franklinUpdated === undefined || wauwatosaUpdated === undefined) {
      throw new Error('missing updated WI mayor refs');
    }
    const wiBuilt = buildElections({
      refs: [franklinUpdated, wauwatosaUpdated].map((ref) => ({
        ref: { ...ref, derived_cycle: pages.get(ref.slug) ?? null },
        statewide: false,
      })),
      rules: rulesFor('WI'),
      state: 'WI',
      today: '2026-12-28',
      now: new Date('2026-12-28T12:00:00.000Z'),
      newestRetrievedOn: '2026-12-28',
      heldCycles: new Map(),
    });
    expect(
      wiBuilt.elections
        .filter((e) => e.office_key === franklinRef.slug && e.election_date > '2026-12-28')
        .map((e) => [e.election_date, e.kind]),
    ).toEqual([['2029-04-03', 'general']]);
    expect(
      wiBuilt.elections
        .filter((e) => e.office_key === wauwatosaRef.slug && e.election_date > '2026-12-28')
        .map((e) => [e.election_date, e.kind]),
    ).toEqual([['2028-04-04', 'general']]);
  });

  it('validates all 51 committed data/local-cycles/*.yaml files with zero duplicate seats, zero communityimpact.com, and key city dates verified', async () => {
    const dir = join(dataDir(), 'local-cycles');
    const files = (await readdir(dir)).filter((f) => f.endsWith('.yaml')).sort();
    const expectedFiles = PIPELINE_STATES.map((s) => `${s.code.toLowerCase()}.yaml`).sort();
    expect(files).toEqual(expectedFiles);

    const sources = await loadSources();
    const uncitable = new Set(
      sources
        .filter((row) => row.forbidden && !(row.mode === 'manual' && row.owner_item !== undefined))
        .flatMap((row) => sourceHosts(row)),
    );

    const byState = new Map<string, readonly LocalCycleRow[]>();
    let total = 0;
    for (const file of files) {
      const state = file.replace('.yaml', '').toUpperCase();
      const rows = await readLocalCycles(state);
      byState.set(state, rows);
      total += rows.length;
      for (const r of rows) {
        expect(r.source_url, `${state}:${r.unit_key}`).not.toContain('communityimpact.com');
        const host = new URL(r.source_url).hostname;
        expect(
          [...uncitable].some((h) => host === h || host.endsWith(`.${h}`)),
          `${state}:${r.unit_key}:${r.source_url}`,
        ).toBe(false);
      }
    }
    expect(total).toBe(4350);

    // Spot-check all 20 newly covered jurisdictions (51/51 nationwide local-cycles coverage).
    const newStates = [
      ['AK', '2027-10-05'],
      ['AL', '2029-08-28'],
      ['CT', '2027-11-02'],
      ['DC', '2028-11-07'],
      ['GA', '2027-11-02'],
      ['HI', '2028-11-07'],
      ['IA', '2027-11-02'],
      ['IN', '2027-11-02'],
      ['LA', '2029-06-02'],
      ['MI', '2027-11-02'],
      ['MN', '2027-03-09'],
      ['MS', '2029-06-05'],
      ['MT', '2027-05-04'],
      ['NC', '2027-11-02'],
      ['ND', '2028-06-13'],
      ['NH', '2027-03-09'],
      ['NJ', '2027-11-02'],
      ['PA', '2027-11-02'],
      ['RI', '2028-11-07'],
      ['VT', '2027-03-02'],
    ] as const;
    for (const [st, expectedDate] of newStates) {
      const rows = byState.get(st) ?? [];
      expect(rows.length, st).toBeGreaterThanOrEqual(4);
      expect(
        rows.some((r) => r.election_date === expectedDate),
        `${st} missing ${expectedDate}`,
      ).toBe(true);
    }

    // Jacksonville FL (2027-03-09 + 2027-05-18 runoff) and Tampa FL (2027-03-02 + 2027-04-27 runoff).
    const fl = byState.get('FL') ?? [];
    expect(
      fl.find((r) => r.unit_key === 'census:101942' && r.office_type_id === 'mayor'),
    ).toMatchObject({
      election_date: '2027-03-09',
      second_date: '2027-05-18',
      second_kind: 'general_runoff',
    });
    expect(
      fl.find((r) => r.unit_key === 'census:161633' && r.office_type_id === 'mayor'),
    ).toMatchObject({
      election_date: '2027-03-02',
      second_date: '2027-04-27',
      second_kind: 'general_runoff',
    });

    // Texas: Amarillo, Garland (4 of 8), Sugar Land (4 of 6), and all 5 replaced official URLs.
    const tx = byState.get('TX') ?? [];
    expect(
      tx.find((r) => r.unit_key === 'census:194809' && r.office_type_id === 'mayor')?.election_date,
    ).toBe('2027-05-01');
    expect(
      tx.find((r) => r.unit_key === 'census:212231' && r.office_type_id === 'city-council'),
    ).toMatchObject({
      election_date: '2027-05-01',
      seats_up: 4,
    });
    const sugarLand = tx.find(
      (r) => r.unit_key === 'census:176132' && r.office_type_id === 'city-council',
    );
    expect(sugarLand).toMatchObject({
      election_date: '2027-05-01',
      seats_up: 4,
    });
    for (const unitKey of ['census:187683', 'census:194822', 'census:209638', 'census:212234']) {
      const unitRows = tx.filter((r) => r.unit_key === unitKey);
      expect(unitRows.length, unitKey).toBeGreaterThanOrEqual(1);
      for (const r of unitRows) {
        expect(r.source_url, unitKey).not.toContain('communityimpact.com');
      }
    }

    // Oklahoma: Norman Ward 1 on 2027-02-09; Ardmore council excluded.
    const ok = byState.get('OK') ?? [];
    expect(
      ok.find((r) => r.unit_key === 'census:205181' && r.seat_label === 'Ward 1')?.election_date,
    ).toBe('2027-02-09');
    expect(ok.some((r) => r.unit_key === 'census:173383')).toBe(false);

    // Idaho: 32 mayors on the 2023+4k cycle (2027-11-02 via Idaho municipal rules).
    const id = byState.get('ID') ?? [];
    const idMayors = id.filter(
      (r) => r.office_type_id === 'mayor' && (2027 - r.first) % r.every === 0,
    );
    expect(idMayors.length).toBeGreaterThanOrEqual(31);
    const sampleIdMayor = idMayors[0];
    if (sampleIdMayor === undefined) throw new Error('missing ID mayor row');
    const idBuilt = buildElections({
      refs: [
        {
          ref: supervisor({
            slug: 'id-fixture-city-mayor',
            jurisdiction_key: sampleIdMayor.unit_key,
            jurisdiction_kind: 'city',
            district_key: 'tiger:place:1600001',
            office_type_id: 'mayor',
            template_key: 'city-mayor',
            schedule: 'id_muni_general',
            track_set: 'id_muni_nonpartisan',
            seats: 1,
            body_size: null,
            term_years: 4,
            derived_cycle: {
              first: sampleIdMayor.first,
              every: sampleIdMayor.every,
              citation: {
                citation: 'Election page, read 2026-12-27',
                sourceUrl: sampleIdMayor.source_url,
                quote: sampleIdMayor.quote,
                validFrom: sampleIdMayor.read_on,
                validTo: null,
              },
              result_key: null,
              checked_at: '2026-12-28T12:00:00.000Z',
              basis: 'page',
            },
          }),
          statewide: false,
        },
      ],
      rules: rulesFor('ID'),
      state: 'ID',
      today: '2026-12-28',
      now: new Date('2026-12-28T12:00:00.000Z'),
      newestRetrievedOn: '2026-12-28',
      heldCycles: new Map(),
    });
    expect(idBuilt.elections.map((e) => [e.election_date, e.kind])).toEqual([
      ['2027-11-02', 'general'],
    ]);

    // Sugar Land flows seats_up: 4 into BOffice.seats_up_next via buildElections + applySeatsUpNext.
    if (sugarLand === undefined) throw new Error('missing Sugar Land row');
    const sugarLandRef = supervisor({
      slug: 'tx-sugar-land-city-governing-body',
      jurisdiction_key: 'census:176132',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:4870808',
      office_type_id: 'city-council',
      schedule: null,
      track_set: null,
      seats: 6,
      body_size: 6,
      term_years: 3,
      derived_cycle: {
        first: 2027,
        every: 3,
        citation: {
          citation: 'Election page, read 2026-12-28',
          sourceUrl: sugarLand.source_url,
          quote: sugarLand.quote,
          validFrom: '2026-12-28',
          validTo: null,
        },
        result_key: null,
        checked_at: '2026-12-28T12:00:00.000Z',
        basis: 'page',
        election_date: '2027-05-01',
        seats_up: 4,
      },
    });
    const slBuilt = buildElections({
      refs: [{ ref: sugarLandRef, statewide: false }],
      rules: rulesFor('TX'),
      state: 'TX',
      today: '2026-12-28',
      now: new Date('2026-12-28T12:00:00.000Z'),
      newestRetrievedOn: '2026-12-28',
      heldCycles: new Map(),
    });
    expect(slBuilt.elections.map((e) => [e.office_key, e.election_date])).toEqual([
      ['tx-sugar-land-city-governing-body', '2027-05-01'],
    ]);
    const slOffice = BOfficeSchema.parse({
      source_key: sugarLandRef.slug,
      slug: sugarLandRef.slug,
      jurisdiction_key: sugarLandRef.jurisdiction_key,
      district_key: sugarLandRef.district_key,
      office_type_id: 'city-council',
      title: 'Sugar Land City Council',
      placeholder: false,
      seats: 6,
      body_size: 6,
      seats_up_next: null,
      vacant_seats_up_next: null,
      term_years: 3,
      term_limit_terms: null,
      partisan: false,
      party_selection: null,
      electorate: null,
      pay_annual_cents: null,
      pay_kind: null,
      pay_amount_cents: null,
      pay_period: null,
      pay_change_note: null,
      benefits: null,
      hours_per_week: null,
      full_time: null,
      meeting_times: null,
      fits_day_job: null,
      filing_fee_cents: null,
      signatures_required: null,
      where_to_file: null,
      eligibility: null,
      field_meta: {},
    });
    const updatedSl = applySeatsUpNext({
      offices: [slOffice],
      contestsBySlug: slBuilt.contestsBySlug,
      specialContestsBySlug: new Map(),
      today: '2026-12-28',
    });
    expect(updatedSl[0]?.seats_up_next).toBe(4);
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
          reason: 'grounded' as const,
          checked_at: '2026-12-29T00:00:00.000Z',
          text_sha256: 'a'.repeat(64),
        },
        [localCycleKey(treasurerRow)]: {
          source_url: treasurerRow.source_url,
          quote_sha256: quoteSha256(treasurerRow.quote),
          grounded: true,
          reason: 'grounded' as const,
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
      ['AR', 1208],
      ['ID', 141],
      ['IL', 730],
      ['KY', 252],
      ['MN', 32],
      ['NC', 205],
      ['NE', 153],
      ['OH', 178],
      ['SC', 102],
      ['UT', 157],
      ['WA', 99],
    ];
    for (const [state, count] of expected) {
      const rows = await readLocalCycles(state);
      expect(rows, state).toHaveLength(count);
    }
  });

  it('treats whole-unit parent_fallback:*:all district keys as at-large seats so IL township rows match', () => {
    const ref = supervisor({
      slug: 'il-fixture-township-assessor',
      identity: 'census:102889|township-assessor|parent_fallback:census:102889:all',
      jurisdiction_key: 'census:102889',
      jurisdiction_kind: 'township',
      office_type_id: 'county-assessor',
      district_key: 'parent_fallback:census:102889:all',
      template_key: 'township-assessor',
      schedule: 'il_township',
      track_set: 'il_township_caucus',
      seats: 1,
      term_years: 4,
      stagger: [],
      stagger_group: null,
      partisan: true,
      party: null,
    });
    expect(seatKeyOf(ref)).toBeNull();
    expect(seatKeyOf({ district_key: 'parent_fallback:census:102889:district-2' })).toBe(
      'district-2',
    );
    const row: LocalCycleRow = {
      state: 'IL',
      unit_key: 'census:102889',
      office_type_id: 'county-assessor',
      seat_label: null,
      first: 2029,
      every: 4,
      source_url: 'https://ilga.gov/Documents/legislation/ilcs/documents/006000010K50-5.htm',
      quote:
        '(d) At the time of the regular township election provided in the general election law, there shall be elected by ballot one township or multi-township assessor, as the case may be, in the manner provided in the general election law.',
      read_on: '2026-12-26',
    };
    const checks = {
      schema_version: 1 as const,
      state: 'IL' as const,
      written_at: '2026-12-31T00:00:00.000Z',
      rows: {
        [localCycleKey(row)]: {
          source_url: row.source_url,
          quote_sha256: quoteSha256(row.quote),
          grounded: true,
          reason: 'grounded' as const,
          checked_at: '2026-12-31T00:00:00.000Z',
          text_sha256: 'b'.repeat(64),
        },
      },
    };
    const out = pageCycles({ refs: [ref], rows: [row], checks });
    expect(out.counts.page_cycle_unmatched).toBe(0);
    expect(out.counts.page_cycle_ungrounded).toBe(0);
    expect(out.cycles.get('il-fixture-township-assessor')?.first).toBe(2029);
  });

  it('has no non-verbatim "law:" paraphrase quotes in AR, IL, NE, or UT local-cycles files', async () => {
    for (const state of ['AR', 'IL', 'NE', 'UT']) {
      const rows = await readLocalCycles(state);
      const paraphrases = rows.filter((row) => /^law:/iu.test(row.quote.trim()));
      expect(paraphrases, state).toHaveLength(0);
    }
  });

  it('grounds CSV and JSON election exports in checkLocalCycles', async () => {
    const csvUrl = 'https://example.test/zz/exports/AllCounties.csv';
    const jsonUrl = 'https://example.test/zz/exports/nov2025.json';
    const { ctx } = setup({
      [csvUrl]: {
        body: '"County","Race"\n"Fixture","Fixture County Commissioner District 1"\n',
        contentType: 'application/octet-stream',
      },
      [jsonUrl]: {
        body: JSON.stringify({ ballotItems: [{ name: 'Fixture City Mayor' }] }),
        contentType: 'application/json',
      },
    });
    const result = await checkLocalCycles(ctx, 'WA', [
      row({
        state: 'WA',
        seat_label: 'District 1',
        source_url: csvUrl,
        quote: 'Fixture County Commissioner District 1',
      }),
      row({
        state: 'WA',
        office_type_id: 'mayor',
        seat_label: null,
        source_url: jsonUrl,
        quote: 'Fixture City Mayor',
      }),
    ]);
    expect(result).toMatchObject({ rows: 2, grounded: 2, failed: [], unchecked: [] });
  });
});
