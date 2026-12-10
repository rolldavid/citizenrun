// South Dakota's candidate list (`sd-sos`, PIPE-collect, D-1005): the Secretary of State's portal
// draws the list by script from its data host and offers an "Export to CSV" control. The export
// reads the list the page holds in memory, so the page's own "More Filters" control is pressed
// first: its settle waits for the page's requests, and the export then holds every row. The file is
// a candidate list: it goes only to its raw/filings key, through the untrusted-download checks, and
// nothing from it is logged (7.1 rule 8, R5).
import { parse } from 'csv-parse/sync';
import { SnapshotSidecarSchema } from '../../../crawlers/archiver.ts';
import { bucketKeys } from '../../../lib/bucket.ts';
import { BrowserExportError } from '../../../lib/fetch/browser.ts';
import type { ExportResult } from '../../../lib/fetch/browser.ts';
import { storeUntrusted } from '../../../lib/fetch/untrusted.ts';
import type { CollectContext, CollectOutcome, CollectRecipe, CollectedFile } from '../../types.ts';

export const SD_SOS_SOURCE_ID = 'sd-sos';
export const SD_SOS_HOST = 'vip.sdsos.gov';
/** The portal's data host, which the page itself calls. */
export const SD_SOS_DATA_HOST = 'sd-prd-publicportalapi.totalvote.com';
/**
 * The list of the statewide election the register row names (`eid` is the portal's election id;
 * 774 is the 2026 general election). The row's url and this address change together.
 */
export const SD_WHO_FILED_URL = `https://${SD_SOS_HOST}/who-filed?eid=774`;
export const SD_EXPORT_CONTROL = 'Export to CSV';
export const SD_SETTLE_CONTROL = 'More Filters';

/** The data rows of the export, or null when it is not a CSV with a header line. */
export function exportRows(bytes: Uint8Array): number | null {
  let records: string[][];
  try {
    records = parse(Buffer.from(bytes).toString('utf8'), {
      bom: true,
      relax_column_count: true,
      skip_empty_lines: true,
    });
  } catch {
    return null;
  }
  return records.length === 0 ? null : records.length - 1;
}

function hhmmssOf(now: Date): string {
  return now.toISOString().slice(11, 19).replaceAll(':', '');
}

/** What a form step that saved nothing means for the recipe. */
function fromExportError(error: unknown): CollectOutcome {
  if (!(error instanceof BrowserExportError)) {
    throw error;
  }
  switch (error.result) {
    case 'challenge':
      return { result: 'challenge', host: SD_SOS_HOST, marker: error.marker };
    case 'disallowed':
      return { result: 'disallowed', reason: error.reason };
    case 'error':
      return { result: 'error', reason: error.reason };
  }
}

/** Presses the portal's export and stores the file at the day's raw/filings key. */
export async function collectSdCandidates(ctx: CollectContext): Promise<CollectOutcome> {
  const { run } = ctx;
  let exported: ExportResult;
  try {
    const session = await (await ctx.browser()).form();
    exported = await session.exportAfterChoices({
      pageUrl: SD_WHO_FILED_URL,
      state: 'SD',
      choices: [],
      buttonText: SD_EXPORT_CONTROL,
      presses: [SD_SETTLE_CONTROL],
    });
  } catch (error) {
    return fromExportError(error);
  }
  const hhmmss = hhmmssOf(run.now);
  const stored = await storeUntrusted(run.bucket, run.log, {
    key: bucketKeys.rawFilings('SD', run.today, SD_SOS_SOURCE_ID, hhmmss, 'csv'),
    bytes: exported.bytes,
    contentType: 'text/csv',
    host: SD_SOS_HOST,
  });
  if (stored.kind === 'refused') {
    return stored.reason === 'voter_file'
      ? { result: 'disallowed', reason: 'voter_file' }
      : { result: 'error', reason: stored.reason };
  }
  const rows = exportRows(exported.bytes);
  if (rows === null || stored.key.endsWith('.bin')) {
    // Not the CSV the control gives: never kept as a list.
    await run.bucket.delete([stored.key]);
    return { result: 'error', reason: 'not_csv' };
  }
  const fetchedAt = run.now.toISOString();
  await run.bucket.putJson(
    bucketKeys.rawFilingsSidecar('SD', run.today, SD_SOS_SOURCE_ID, hhmmss),
    {
      url: SD_WHO_FILED_URL,
      fetched_at: fetchedAt,
      status: exported.status,
      etag: null,
      last_modified: null,
      sha256: stored.sha256,
      bytes: stored.bytes,
    },
    SnapshotSidecarSchema,
  );
  run.log.info('collect.sd_sos', { host: SD_SOS_HOST, rows });
  const file: CollectedFile = {
    key: stored.key,
    sha256: stored.sha256,
    bytes: stored.bytes,
    contentType: stored.contentType,
    url: SD_WHO_FILED_URL,
    // The portal writes the file in the page (a `data:` address holding the whole file), so only an
    // https address is kept as where the file came from.
    finalUrl: exported.finalUrl.startsWith('https:') ? exported.finalUrl : SD_WHO_FILED_URL,
    fetchedAt,
    via: ctx.local ? 'browser_local' : 'browser',
    capture: null,
  };
  return { result: 'saved', files: [file], rows };
}

export const sdSosRecipe: CollectRecipe = {
  id: 'sd-sos-who-filed',
  sourceId: SD_SOS_SOURCE_ID,
  state: 'SD',
  kind: 'download',
  hosts: [SD_SOS_HOST, SD_SOS_DATA_HOST],
  sink: 'raw_filings',
  run: collectSdCandidates,
};
