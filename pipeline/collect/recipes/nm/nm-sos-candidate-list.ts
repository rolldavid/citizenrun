// New Mexico's statewide candidate list (the Secretary of State's candidate portal): the grid's
// "Export List" control replayed as the page's own postback over HTTP (D-1005 item 1), so the list
// needs no browser. The export carries the candidates' addresses, phones and emails, so it goes
// only to its raw/filings key (D-084) and is never logged or cached. A table whose
// header holds a voter-file column is refused and deleted (D-1005).
import { parse as parseCsv } from 'csv-parse/sync';
import { SnapshotSidecarSchema } from '../../../crawlers/archiver.ts';
import { bucketKeys } from '../../../lib/bucket.ts';
import { aspnetExport } from '../../../lib/fetch/recipes/index.ts';
import type { AspnetExportResult } from '../../../lib/fetch/recipes/index.ts';
import { checkUntrusted } from '../../../lib/fetch/untrusted.ts';
import type { CollectContext, CollectOutcome, CollectRecipe } from '../../types.ts';

export const NM_SOS_SOURCE_ID = 'nm-sos';
export const NM_SOS_RECIPE_ID = 'nm-sos-candidate-list';
export const NM_SOS_LIST_URL = 'https://candidateportal.servis.sos.state.nm.us/CandidateList.aspx';
export const NM_SOS_HOST = 'candidateportal.servis.sos.state.nm.us';
/** The grid's export control, a submit button. */
export const NM_SOS_EXPORT_TARGET = 'ctl00$MainContent$btnExport';
/** The button's own label, which a browser posts with its name. */
export const NM_SOS_EXPORT_LABEL = 'Export List';
/** The export format select and its CSV option, as the page names them. */
export const NM_SOS_FORMAT_FIELD = 'ctl00$MainContent$ddlExportFormat';
export const NM_SOS_FORMAT_CSV = 'Text File (csv)';

/** `HHMMSS` of the run's start, the time part of a raw/filings key. */
function hhmmssOf(now: Date): string {
  return now.toISOString().slice(11, 19).replaceAll(':', '');
}

/** The data rows of a CSV export, or null when it does not parse. */
export function csvRowCount(bytes: Uint8Array): number | null {
  try {
    const records: unknown[] = parseCsv(Buffer.from(bytes), {
      bom: true,
      relax_column_count: true,
      relax_quotes: true,
      skip_empty_lines: true,
    });
    return Math.max(0, records.length - 1);
  } catch {
    return null;
  }
}

/** A result of the export that stored nothing, as a collect outcome. */
function notSaved(result: Exclude<AspnetExportResult, { kind: 'ok' }>): CollectOutcome {
  switch (result.kind) {
    case 'format':
      return { result: 'error', reason: `format:${result.reason}` };
    case 'challenge':
      return { result: 'challenge', host: NM_SOS_HOST, marker: result.marker ?? null };
    case 'disallowed':
      return { result: 'disallowed', reason: result.reason };
    case 'error':
      return { result: 'error', reason: result.reason };
    case 'not_modified':
      return { result: 'unchanged', files: [], rows: null };
  }
}

/**
 * Posts the export back with the CSV format chosen and every other control as the page sets it
 * (the Filing County select defaults to the State's own filings), downloads the answer to
 * `raw/filings/NM/<date>/nm-sos/<HHMMSS>Z.csv`, checks it as untrusted bytes, writes the archive's
 * sidecar and the manifest row, and counts the data rows.
 */
export async function runNmSosCandidateList(ctx: CollectContext): Promise<CollectOutcome> {
  const { run } = ctx;
  const hhmmss = hhmmssOf(run.now);
  const key = bucketKeys.rawFilings('NM', run.today, NM_SOS_SOURCE_ID, hhmmss, 'csv');
  const result = await aspnetExport(ctx.fetcher, {
    pageUrl: NM_SOS_LIST_URL,
    target: NM_SOS_EXPORT_TARGET,
    extraFields: {
      [NM_SOS_FORMAT_FIELD]: NM_SOS_FORMAT_CSV,
      [NM_SOS_EXPORT_TARGET]: NM_SOS_EXPORT_LABEL,
    },
    variant: 'grid',
    sink: { rawKey: key },
    class: 'adapter',
    state: 'NM',
    purpose: `snapshot:${NM_SOS_SOURCE_ID}`,
    log: run.log,
  });
  if (result.kind !== 'ok') {
    return notSaved(result);
  }
  const bytes = await run.bucket.getBytes(key);
  if (bytes === null) {
    return { result: 'error', reason: 'not_stored' };
  }
  const verdict = checkUntrusted(bytes, 'csv');
  if (verdict.action === 'refuse' || verdict.mismatch) {
    await run.bucket.delete([key]);
    if (verdict.action === 'refuse' && verdict.reason === 'voter_file') {
      run.log.warn('browser.voter_file_refused', { host: NM_SOS_HOST });
      return { result: 'disallowed', reason: 'voter_file' };
    }
    const reason = verdict.action === 'refuse' ? verdict.reason : `not_csv:${verdict.sniffed}`;
    run.log.warn('collect.export_refused', { host: NM_SOS_HOST, reason });
    return { result: 'error', reason };
  }
  const fetchedAt = run.now.toISOString();
  await run.bucket.putJson(
    bucketKeys.rawFilingsSidecar('NM', run.today, NM_SOS_SOURCE_ID, hhmmss),
    {
      url: NM_SOS_LIST_URL,
      fetched_at: fetchedAt,
      status: result.status,
      etag: result.etag,
      last_modified: result.lastModified,
      sha256: result.sha256,
      bytes: result.bytes,
    },
    SnapshotSidecarSchema,
  );
  ctx.manifest.add({
    source_id: NM_SOS_SOURCE_ID,
    url: NM_SOS_LIST_URL,
    final_url: result.finalUrl,
    fetched_at: fetchedAt,
    via: 'http',
    user_agent: ctx.fetcher.userAgent,
    status: result.status,
    sha256: result.sha256,
    bytes: result.bytes,
    content_type: verdict.contentType,
    key,
    capture: null,
    run_id: run.runId,
  });
  return {
    result: 'saved',
    files: [
      {
        key,
        sha256: result.sha256,
        bytes: result.bytes,
        contentType: verdict.contentType,
        url: NM_SOS_LIST_URL,
        finalUrl: result.finalUrl,
        fetchedAt,
        via: 'http',
        capture: null,
      },
    ],
    rows: csvRowCount(bytes),
  };
}

/** The collect recipe of `nm-sos` (PIPE-collect): an HTTP postback whose list goes to raw/filings. */
export const nmSosCandidateList: CollectRecipe = {
  id: NM_SOS_RECIPE_ID,
  sourceId: NM_SOS_SOURCE_ID,
  state: 'NM',
  kind: 'postback',
  hosts: [NM_SOS_HOST],
  sink: 'raw_filings',
  run: runNmSosCandidateList,
};
