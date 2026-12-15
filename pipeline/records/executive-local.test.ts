import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import type { Answer } from '../__fixtures__/s09/zz-s09.ts';
import { LegistarClientsFileSchema } from '../lib/data-files.ts';
import type { LegistarClientsFile } from '../lib/data-files.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  MAYOR_DURHAM,
  MAYOR_DURHAM_OFFICE,
  fixtureHolderIndex,
} from './__fixtures__/executive/full/zz-full.ts';
import {
  LOCAL_EXECUTIVE_FROM,
  buildLocalExecutive,
  placeVetoClients,
  readLocalVetoes,
} from './executive-local.ts';

const VETOES = join(import.meta.dirname, '..', 'sources', '__fixtures__', 'legistar-vetoes');
const JSON_TYPE = 'application/json; charset=utf-8';
const NOW = '2026-12-13T06:17:00.000Z';
const index = fixtureHolderIndex();

function fixture(name: string): Answer {
  return { body: readFileSync(join(VETOES, name), 'utf8'), contentType: JSON_TYPE };
}

/** The made-up client of the fixture mayor's city (census:990003, Durham in the fixture bundle). */
function clients(
  executive: Record<string, unknown> | null = {
    veto_status_names: ['Vetoed'],
    veto_action_names: ['vetoed by the Mayor', "Mayor's Veto"],
    verified_on: '2026-12-13',
  },
  over: Record<string, unknown> = {},
): LegistarClientsFile {
  return LegistarClientsFileSchema.parse([
    {
      client: 'fixtureville',
      jurisdiction: 'census:990003',
      body: 'legistar:fixtureville',
      office_type_ids: ['city-council'],
      action_rules: [{ action_name: 'passed', final: true }],
      from: '2023-01-01',
      ...(executive === null ? {} : { executive_actions: executive }),
      ...over,
    },
  ]);
}

/**
 * Matter 11804 of the fixture last changed on 2022-12-01: inside the window since it starts on
 * 2018-01-01 (D-1024). Its history is a made-up reply with one veto of 2022.
 */
const OLD_MATTER = '11804';
function oldMatterHistory(): Answer {
  return {
    body: JSON.stringify([
      {
        MatterHistoryActionName: 'vetoed by the Mayor',
        MatterHistoryActionDate: '2022-11-28T00:00:00',
      },
    ]),
    contentType: JSON_TYPE,
  };
}

/** Answers the four fixture replies by path; `override` answers first when it returns one. */
function harness(override: (url: URL) => Answer | undefined = () => undefined) {
  const bucket = createMemoryBucket();
  const fetcher = scriptFetcher(bucket, (req) => {
    const url = new URL(req.url);
    const answer = override(url);
    if (answer !== undefined) return answer;
    if (url.pathname.endsWith('/matterstatuses')) {
      return fixture('zz-fixtureville-matterstatuses.json');
    }
    if (url.pathname.endsWith('/matters')) return fixture('zz-fixtureville-matters-vetoed.json');
    const history = /\/matters\/(\d+)\/histories$/.exec(url.pathname);
    if (history?.[1] === OLD_MATTER) return oldMatterHistory();
    if (history !== null) return fixture(`zz-fixtureville-histories-${history[1] ?? ''}.json`);
    return undefined;
  });
  return { ctx: s09Context(bucket, fetcher, { now: NOW }), fetcher };
}

describe('mayoral vetoes from Legistar matter histories', () => {
  it('a vetoed matter gives one row on the mayor office, tied to the mayor on the date', async () => {
    const { ctx, fetcher } = harness();
    const { output, read } = await buildLocalExecutive(ctx, {
      scope: 'NC',
      index,
      clients: clients(),
    });
    expect(read.stop).toBe('done');
    expect(read.done).toEqual(['fixtureville']);
    // Statuses, the one vetoed status's matters, and the three matters in the window's histories.
    expect(read.requests).toBe(5);
    expect(fetcher.requests.map((r) => new URL(r.req.url).pathname)).toEqual([
      '/v1/fixtureville/matterstatuses',
      '/v1/fixtureville/matters',
      '/v1/fixtureville/matters/11804/histories',
      '/v1/fixtureville/matters/12011/histories',
      '/v1/fixtureville/matters/12098/histories',
    ]);
    expect(new URL(fetcher.requests[1]?.req.url ?? '').searchParams.get('$filter')).toBe(
      `MatterStatusId eq 41 and MatterLastModifiedUtc ge datetime'${LOCAL_EXECUTIVE_FROM}'`,
    );
    expect(output.rows).toEqual([
      {
        // A veto of 2022, inside the window that starts on 2018-01-01.
        key: 'exec:NC:matter_vetoed:legistar:fixtureville:11804@2022-11-28',
        kind: 'matter_vetoed',
        scope: 'NC',
        office_key: MAYOR_DURHAM_OFFICE,
        person_key: MAYOR_DURHAM,
        holder_basis: 'term_dates',
        holder_conflict: false,
        measure_key: 'legistar:fixtureville:11804',
        identifier: 'CB 120390',
        title: 'AN ORDINANCE relating to a fixture fee schedule.',
        action_date: '2022-11-28',
        action_text: 'vetoed by the Mayor',
        number: null,
        agreement_model: null,
        source_url:
          'https://fixtureville.legistar.com/LegislationDetail.aspx?ID=11804&GUID=5D2C7A10-2222-4B3E-8F21-000000011804',
        document_url: null,
        checked_at: NOW,
      },
      {
        key: 'exec:NC:matter_vetoed:legistar:fixtureville:12011@2024-03-08',
        kind: 'matter_vetoed',
        scope: 'NC',
        office_key: MAYOR_DURHAM_OFFICE,
        person_key: MAYOR_DURHAM,
        holder_basis: 'term_dates',
        holder_conflict: false,
        measure_key: 'legistar:fixtureville:12011',
        identifier: 'CB 120511',
        title:
          'AN ORDINANCE relating to fixture sidewalk permits; amending Section 15.04.010 of the Fixtureville Municipal Code.',
        action_date: '2024-03-08',
        action_text: 'vetoed by the Mayor',
        number: null,
        agreement_model: null,
        source_url:
          'https://fixtureville.legistar.com/LegislationDetail.aspx?ID=12011&GUID=5D2C7A10-2222-4B3E-8F21-000000012011',
        document_url: null,
        checked_at: NOW,
      },
      {
        key: 'exec:NC:matter_vetoed:legistar:fixtureville:12098@2025-06-20',
        kind: 'matter_vetoed',
        scope: 'NC',
        office_key: MAYOR_DURHAM_OFFICE,
        person_key: MAYOR_DURHAM,
        holder_basis: 'term_dates',
        holder_conflict: false,
        measure_key: 'legistar:fixtureville:12098',
        identifier: 'Res 2025-17',
        title: 'A RESOLUTION adopting the fixture parks levy spending plan',
        action_date: '2025-06-20',
        action_text: "Mayor's Veto",
        number: null,
        agreement_model: null,
        // No GUID in the reply: the matter's API URL.
        source_url: 'https://webapi.legistar.com/v1/fixtureville/matters/12098',
        document_url: null,
        checked_at: NOW,
      },
    ]);
    expect(output.report.by_kind.matter_vetoed).toBe(3);
    expect(output.report.holder.resolved).toBe(3);
    expect(output.report.single_source).toBe(3);
    expect(output.queues.holderConflicts).toEqual([]);
  });

  it('a history action not in the list gives none, and a council action never counts', async () => {
    const { ctx } = harness();
    const read = await readLocalVetoes(ctx, {
      scope: 'NC',
      index,
      clients: clients({
        veto_status_names: ['Vetoed'],
        veto_action_names: ["Mayor's Veto"],
        verified_on: '2026-12-13',
      }),
    });
    // Matters 11804 and 12011 hold "vetoed by the Mayor", and 12011 the council's "veto
    // sustained": none in this client's list.
    expect(read.drafts.map((d) => d.ref)).toEqual(['legistar:fixtureville:12098@2025-06-20']);
    expect(read.dropped).toEqual({ legistar_matter_without_veto_action: 2 });
  });

  it('a client without the key is skipped with no request', async () => {
    const { ctx, fetcher } = harness();
    const read = await readLocalVetoes(ctx, { scope: 'NC', index, clients: clients(null) });
    expect(read).toMatchObject({ drafts: [], done: [], waiting: [], requests: 0, stop: 'done' });
    expect(fetcher.requests).toHaveLength(0);
    expect(placeVetoClients(index, clients(null)).placed).toEqual([]);
  });

  it("a client of another state's scope is not read in this one", async () => {
    const { ctx, fetcher } = harness();
    const read = await readLocalVetoes(ctx, { scope: 'FL', index, clients: clients() });
    expect(read.drafts).toEqual([]);
    expect(fetcher.requests).toHaveLength(0);
  });

  it('a city with no mayor office, or one the bundle does not know, gives no rows', async () => {
    const { ctx, fetcher } = harness();
    // census:990004 is the fixture county: its sheriff is an office, its mayor is none.
    const county = clients(undefined, { jurisdiction: 'census:990004' });
    const read = await readLocalVetoes(ctx, { scope: 'NC', index, clients: county });
    expect(read.noMayorOffice).toEqual(['fixtureville']);
    expect(read.dropped).toEqual({ legistar_no_mayor_office: 1 });
    const unknown = clients(undefined, { jurisdiction: 'census:999999' });
    const none = await readLocalVetoes(ctx, { scope: 'NC', index, clients: unknown });
    expect(none.unplaced).toEqual(['fixtureville']);
    expect(none.drafts).toEqual([]);
    expect(fetcher.requests).toHaveLength(0);
  });

  it('the since bound reaches the filter, and a veto dated before 2018-01-01 is counted', async () => {
    const early = harness((url) =>
      url.pathname.endsWith('/matters/12098/histories')
        ? {
            body: JSON.stringify([
              {
                MatterHistoryActionName: "Mayor's Veto",
                MatterHistoryActionDate: '2017-12-29T00:00:00',
              },
              {
                MatterHistoryActionName: "Mayor's Veto",
                MatterHistoryActionDate: '2018-01-02T00:00:00',
              },
            ]),
            contentType: JSON_TYPE,
          }
        : undefined,
    );
    const read = await readLocalVetoes(early.ctx, {
      scope: 'NC',
      index,
      clients: clients(),
      since: '2026-12-12T06:17:00Z',
    });
    expect(new URL(early.fetcher.requests[1]?.req.url ?? '').searchParams.get('$filter')).toBe(
      "MatterStatusId eq 41 and MatterLastModifiedUtc ge datetime'2026-12-12T06:17:00Z'",
    );
    // Every fixture matter last changed before that bound, so the rows are re-checked away.
    expect(read.drafts).toEqual([]);
    const window = await readLocalVetoes(early.ctx, { scope: 'NC', index, clients: clients() });
    expect(LOCAL_EXECUTIVE_FROM).toBe('2018-01-01');
    expect(window.drafts.map((d) => d.ref)).toEqual([
      'legistar:fixtureville:11804@2022-11-28',
      'legistar:fixtureville:12011@2024-03-08',
      'legistar:fixtureville:12098@2018-01-02',
    ]);
    expect(window.dropped).toEqual({ legistar_veto_before_window: 1 });
  });

  it('a spent budget stops the run and the client waits whole for the next day', async () => {
    const { ctx, fetcher } = harness();
    const read = await readLocalVetoes(ctx, { scope: 'NC', index, clients: clients(), budget: 3 });
    expect(read).toMatchObject({
      drafts: [],
      done: [],
      waiting: ['fixtureville'],
      requests: 3,
      stop: 'budget',
    });
    expect(read.dropped).toEqual({ legistar_client_waiting: 1 });
    expect(fetcher.requests).toHaveLength(3);
    const capped = harness((url) =>
      url.pathname.endsWith('/histories') ? { kind: 'disallowed', reason: 'daily_cap' } : undefined,
    );
    const day = await readLocalVetoes(capped.ctx, { scope: 'NC', index, clients: clients() });
    expect(day).toMatchObject({ drafts: [], waiting: ['fixtureville'], stop: 'budget' });
  });

  it('a host that refuses stops the run; a client whose own answer fails is counted and kept apart', async () => {
    const refused = harness(() => ({ kind: 'challenge', status: 403 }));
    const read = await readLocalVetoes(refused.ctx, { scope: 'NC', index, clients: clients() });
    expect(read).toMatchObject({ drafts: [], waiting: ['fixtureville'], stop: 'host_refused' });
    expect(read.dropped).toEqual({ legistar_host_refused: 1, legistar_client_waiting: 1 });
    expect(refused.fetcher.requests).toHaveLength(1);

    const broken = harness((url) =>
      url.pathname.endsWith('/matters')
        ? { kind: 'error', status: 500, reason: 'http_status', bodyHead: 'Fixture failure' }
        : undefined,
    );
    const failed = await readLocalVetoes(broken.ctx, { scope: 'NC', index, clients: clients() });
    expect(failed).toMatchObject({ drafts: [], failed: ['fixtureville'], stop: 'done' });
    expect(failed.dropped).toEqual({ legistar_client_failed: 1 });
  });

  it('a client whose verified status names are gone gives no rows and is counted', async () => {
    const { ctx, fetcher } = harness();
    const read = await readLocalVetoes(ctx, {
      scope: 'NC',
      index,
      clients: clients({
        veto_status_names: ["Mayor's Veto Pending"],
        veto_action_names: ["Mayor's Veto"],
        verified_on: '2026-12-13',
      }),
    });
    expect(read).toMatchObject({ drafts: [], failed: ['fixtureville'], requests: 1 });
    expect(read.dropped).toEqual({ legistar_veto_status_missing: 1 });
    expect(fetcher.requests).toHaveLength(1);
  });
});
