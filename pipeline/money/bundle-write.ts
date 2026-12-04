// PIPE-money-bundle step 5: byte-stable files, the cited filings and the bundle's ATTRIBUTION.md.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BRAND } from '@citizenrun/shared';
import { BMoneyFilingSchema } from '@citizenrun/shared/kinds';
import type { z } from 'zod';
import { AttributionSourceMissing, LICENCE_PARAGRAPH } from '../bundle/attribution.ts';
import type { SourcesFile } from '../bundle/attribution.ts';
import { encodeFile } from '../bundle/files.ts';
import { REGISTER_FILES } from '../lib/data-files.ts';
import { dataDir } from '../lib/paths.ts';
import { parseYamlWith } from '../lib/yaml.ts';
import { reportName } from './coverage.ts';
import type { BMoneyFiling, FilingFact } from './types.ts';

/** Rows sorted by `source_key` in byte order, keys in schema order, gzip level 9, header mtime 0. */
export function serialiseRows<T>(rows: readonly T[], schema: z.ZodType<T>): Uint8Array {
  return encodeFile(rows, schema).bytes;
}

/**
 * One B-money_filings row per cited file number that has a fact, in file-number order: its filer,
 * form, report code and the FEC's name for it, coverage, the filing it amends. A code the FEC's
 * list does not name is written with neither code nor name (the pair is null together). A cited
 * file number with no fact gets no row, so money_gate_01 refuses the rows that cite it.
 */
export function moneyFilingsFrom(
  facts: readonly FilingFact[],
  cited: ReadonlySet<number>,
  checkedAt: string,
): BMoneyFiling[] {
  const byNumber = new Map<number, FilingFact>();
  for (const fact of facts) {
    if (!byNumber.has(fact.fileNumber)) {
      byNumber.set(fact.fileNumber, fact);
    }
  }
  const out: BMoneyFiling[] = [];
  for (const fileNumber of [...cited].sort((a, b) => a - b)) {
    const fact = byNumber.get(fileNumber);
    if (fact === undefined) {
      continue;
    }
    const name = reportName(fact.reportType);
    const code = name === null ? null : (fact.reportType?.trim().toUpperCase() ?? null);
    out.push(
      BMoneyFilingSchema.parse({
        source_key: String(fileNumber),
        file_number: fileNumber,
        filer_committee_id: fact.filerCommitteeId,
        form: fact.form,
        report_code: code,
        report_name: name,
        coverage_from: fact.coverageFrom,
        coverage_through: fact.coverageThrough,
        amends: fact.amends === fileNumber ? null : fact.amends,
        checked_at: checkedAt,
      }),
    );
  }
  return out;
}

/** The file numbers the final rows cite: each receipt's `source_files` and each filer's `file_numbers`. */
export function citedFileNumbers(input: {
  receipts: readonly { source_files: readonly number[] | null }[];
  filers: readonly { file_numbers: readonly number[] }[];
}): Set<number> {
  const out = new Set<number>();
  for (const row of input.receipts) {
    for (const n of row.source_files ?? []) {
      out.add(n);
    }
  }
  for (const filer of input.filers) {
    for (const n of filer.file_numbers) {
      out.add(n);
    }
  }
  return out;
}

/** data/sources.yaml, read once per bundle. */
export function readSourcesFile(): SourcesFile {
  const file = REGISTER_FILES.sources.file;
  return parseYamlWith(
    readFileSync(join(dataDir(), file), 'utf8'),
    file,
    REGISTER_FILES.sources.schema,
  );
}

/**
 * The `.fec` field mapping's project and licence, from its `source.json`. A record without them
 * throws AttributionSourceMissing: the licence line is never written from a guess.
 */
function mappingSource(): { project: string; licence: string; url: string } {
  const raw = JSON.parse(
    readFileSync(join(dataDir(), 'funding', 'fec-mapping', 'source.json'), 'utf8'),
  ) as { project?: unknown; licence?: unknown; url?: unknown };
  if (
    typeof raw.project !== 'string' ||
    raw.project === '' ||
    typeof raw.licence !== 'string' ||
    raw.licence === ''
  ) {
    throw new AttributionSourceMissing('fec-mapping');
  }
  return {
    project: raw.project,
    licence: raw.licence,
    url: typeof raw.url === 'string' ? raw.url : '',
  };
}

export const QUOTED_WORDS_SENTENCE =
  'Quoted words of committees and organisations are outside the data licence and remain theirs.';

/** The dataset id of a manifest key: `<id>`, `<id>@<cycle>` or `<id>:<part>`. */
function datasetId(key: string): string {
  const at = key.search(/[@:]/);
  return at === -1 ? key : key.slice(0, at);
}

/**
 * The money bundle's ATTRIBUTION.md (B-attribution; CTL-81; CTL-115): the CC BY 4.0 line, one line
 * per dataset of the manifest with its publisher, edition and licence, the required credits (the
 * Federal Election Commission, and "openFEC API" when the API was used), the field mapping's
 * licence, and the sentence that quoted words are outside the data licence. Throws
 * AttributionSourceMissing for a dataset with no entry in data/sources.yaml.
 */
export function renderMoneyAttribution(
  manifest: {
    version: string;
    created_at: string;
    datasets: Readonly<
      Record<string, { edition: string; downloaded_on: string; source_url: string }>
    >;
  },
  sources: SourcesFile,
): string {
  const byId = new Map(sources.map((entry) => [entry.id, entry]));
  const keys = Object.keys(manifest.datasets).sort((a, b) =>
    Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8')),
  );
  const lines: string[] = [];
  for (const key of keys) {
    const entry = byId.get(datasetId(key));
    const used = manifest.datasets[key];
    if (entry === undefined || entry.forbidden || entry.link_only === true) {
      throw new AttributionSourceMissing(datasetId(key));
    }
    if (used === undefined) {
      continue;
    }
    const part = key === entry.id ? '' : ` (${key.slice(entry.id.length + 1)})`;
    const licence = `Licence: ${entry.licence_spdx ?? 'no licence stated'}.`;
    lines.push(
      `- ${entry.attribution ?? entry.publisher}. ${entry.name}${part}, edition ${used.edition}, ` +
        `downloaded ${used.downloaded_on}. ${licence} Source: ${used.source_url}`,
    );
  }
  const apiUsed = keys.some((key) => datasetId(key) === 'fec-api');
  const mapping = mappingSource();
  return [
    '# Data attribution',
    '',
    `${BRAND.displayName} money bundle ${manifest.version}, built ${manifest.created_at.slice(0, 10)}.`,
    '',
    LICENCE_PARAGRAPH,
    '',
    '## Datasets',
    '',
    ...(lines.length === 0 ? ['None in this bundle.'] : lines),
    '',
    '## Credits',
    '',
    '- Federal Election Commission',
    ...(apiUsed ? ['- openFEC API'] : []),
    '',
    '## Field mapping',
    '',
    `The positions of the fields of the FEC's electronic filings are read with the mapping of ` +
      `${mapping.project}, licensed ${mapping.licence}${mapping.url === '' ? '' : ` (${mapping.url})`}.`,
    '',
    QUOTED_WORDS_SENTENCE,
    '',
  ].join('\n');
}
