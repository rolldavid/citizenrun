// The made-up world of the select test: the saved Voteview, GovInfo and dump samples served by a
// fake transport, a synthetic Washington dump, and a two-entry list in a temporary repository root.
import { mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Handler, Scripted } from '../../lib/fetch/test-fakes.ts';
import { robotsAnswer } from '../../lib/fetch/test-fakes.ts';
import { repoRoot } from '../../lib/paths.ts';
import { storedZip } from '../../lib/zip.fixtures.ts';
import { billStatusFileName, billStatusZipUrl } from '../../sources/govinfo.ts';
import { dumpUrl } from '../../sources/openstates-dump/range.ts';
import { buildDump, rangeHandler } from '../../sources/openstates-dump/testing-dump.ts';
import type { FixtureTable } from '../../sources/openstates-dump/testing-dump.ts';
import { copyColumns, parseToc, tableDataEntries } from '../../sources/openstates-dump/toc.ts';
import { SPIKE_DUMP_TABLES, WA_JURISDICTION_ID } from '../../sources/openstates-dump/washington.ts';
import type { SpikeDumpTable } from '../../sources/openstates-dump/washington.ts';
import { voteviewUrl } from '../../sources/voteview.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { measureListYaml } from './measures.ts';
import type { MeasureEntry } from './measures.ts';
import { washingtonVersionCode } from './select.ts';

export const MONTH = '2026-11';
const SOURCES = join(import.meta.dirname, '..', '..', 'sources', '__fixtures__');

export const FIXTURE_BILL = 'ocd-bill/00000000-0000-4000-8000-000000000001';
export const FIXTURE_VOTE = 'ocd-vote/00000000-0000-4000-8000-000000000001';
export const FIXTURE_WA_TEXT = 'AN ACT Relating to a fixture program; adding a new section.';
/** A title with a keyword of one issue and a negative of the same issue. */
export const FIXTURE_WA_TITLE = 'Fixture resolution condemning antisemitism and supporting Israel';

async function sample(...parts: string[]): Promise<Buffer> {
  return Buffer.from((await readSavedSample(join(SOURCES, ...parts))).bytes);
}

const ROWS: Record<SpikeDumpTable, Record<string, string>[]> = {
  opencivicdata_jurisdiction: [{ id: WA_JURISDICTION_ID, name: 'Fixture Washington' }],
  opencivicdata_legislativesession: [
    {
      id: 'fixture-wa-2025',
      identifier: '2025-2026',
      name: 'Fixture 2025',
      start_date: '2025-01-13',
      end_date: '2026-03-12',
      jurisdiction_id: WA_JURISDICTION_ID,
    },
  ],
  opencivicdata_organization: [
    {
      id: 'fixture-org-lower',
      name: 'Fixture House',
      classification: 'lower',
      jurisdiction_id: WA_JURISDICTION_ID,
    },
  ],
  opencivicdata_bill: [
    {
      id: FIXTURE_BILL,
      identifier: 'HR 4001',
      title: FIXTURE_WA_TITLE,
      classification: '{resolution}',
      subject: '{}',
      legislative_session_id: 'fixture-wa-2025',
      from_organization_id: 'fixture-org-lower',
      first_action_date: '2025-02-01',
      latest_action_date: '2025-03-01',
    },
  ],
  opencivicdata_billabstract: [],
  opencivicdata_billversion: [
    {
      id: 'fixture-version-1',
      note: 'Original',
      date: '2025-02-01',
      bill_id: FIXTURE_BILL,
      extras: '{}',
      classification: '{}',
    },
  ],
  opencivicdata_voteevent: [
    {
      id: FIXTURE_VOTE,
      motion_text: 'Final Passage',
      motion_classification: '{passage}',
      start_date: '2025-03-01',
      result: 'pass',
      organization_id: 'fixture-org-lower',
      legislative_session_id: 'fixture-wa-2025',
      bill_id: FIXTURE_BILL,
    },
  ],
  opencivicdata_votecount: [
    { id: 'fixture-count-y', option: 'yes', value: '60', vote_event_id: FIXTURE_VOTE },
    { id: 'fixture-count-n', option: 'no', value: '37', vote_event_id: FIXTURE_VOTE },
  ],
  opencivicdata_searchablebill: [
    {
      id: 'fixture-text-1',
      bill_id: FIXTURE_BILL,
      raw_text: FIXTURE_WA_TEXT,
      search_vector: "'fixtur':1",
    },
  ],
};

async function fixtureDump(): Promise<Uint8Array> {
  const { bytes } = await readSavedSample(
    join(SOURCES, 'openstates-dump', '2026-11-public.pgdump.bytes-0-65535.bin'),
  );
  const entries = tableDataEntries(parseToc(bytes));
  const tables: FixtureTable[] = SPIKE_DUMP_TABLES.map((table) => {
    const columns = copyColumns(entries.get(table)?.copyStmt ?? '');
    return {
      name: table,
      columns,
      rows: ROWS[table].map((row) => columns.map((c) => row[c] ?? null)),
    };
  });
  return buildDump(tables, { chunkSize: 40 });
}

/** The fake transport's answers: the saved samples at their URLs, the dump by byte range. */
export async function fixtureHandler(): Promise<Handler> {
  const files = new Map<string, Scripted>();
  const csv = (body: Buffer): Scripted => ({
    status: 200,
    headers: { 'content-type': 'text/csv' },
    body,
  });
  for (const congress of [118, 119]) {
    for (const kind of ['rollcalls', 'votes', 'members'] as const) {
      files.set(
        voteviewUrl(kind, congress),
        csv(await sample('voteview', `HS${String(congress)}_${kind}.excerpt.csv`)),
      );
    }
  }
  files.set(billStatusZipUrl(119, 'hr'), {
    status: 200,
    headers: { 'content-type': 'application/zip' },
    body: storedZip([
      {
        name: billStatusFileName(119, 'hr', 1834),
        data: await sample('govinfo', 'BILLSTATUS-119hr1834.xml'),
      },
    ]),
  });
  const billText: Scripted = {
    status: 200,
    headers: { 'content-type': 'application/xml' },
    body: await sample('govinfo', 'BILLS-119hr1834eh.xml'),
  };
  const dump = rangeHandler({ [dumpUrl(MONTH)]: await fixtureDump() });
  return (req, url) => {
    if (url.pathname === '/robots.txt') return robotsAnswer(url);
    if (url.pathname.endsWith('/BILLS-119hr1834eh.xml')) return billText;
    const found = files.get(url.href);
    if (found !== undefined) return found;
    if (url.href === dumpUrl(MONTH)) return dump(req, url);
    return { status: 404, body: 'none' };
  };
}

/** The two entries: H.R. 1834 as engrossed, and the fixture Washington bill. */
export function twoEntries(): MeasureEntry[] {
  return [
    {
      group: 'congress',
      measure_key: 'congress:119:hr:1834',
      version_key: 'congress:119:hr:1834@eh',
      text_url: 'https://www.govinfo.gov/bulkdata/BILLS/119/2/hr/BILLS-119hr1834eh.xml',
      roll_calls: ['house:119:2:11'],
      reason: 'appendix',
    },
    {
      group: 'washington',
      measure_key: `openstates:${FIXTURE_BILL}`,
      version_key: `openstates:${FIXTURE_BILL}@${washingtonVersionCode({ rawText: FIXTURE_WA_TEXT, abstract: null })}`,
      text_url: dumpUrl(MONTH),
      roll_calls: [`openstates:${FIXTURE_VOTE}`],
      reason: 'random',
    },
  ];
}

/** A temporary repository root: the real `data/` and a two-entry `measures.yaml`. */
export async function twoEntryRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'spike-select-'));
  await symlink(join(repoRoot(), 'data'), join(root, 'data'));
  await mkdir(join(root, 'pipeline', 'spike', '22'), { recursive: true });
  await writeFile(
    join(root, 'pipeline', 'spike', '22', 'measures.yaml'),
    measureListYaml({ seed: 20261115, built_on: '2026-11-30', entries: twoEntries() }),
  );
  return root;
}
