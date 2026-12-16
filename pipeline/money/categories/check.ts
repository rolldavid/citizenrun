// PIPE-money-categories: `money-categories --check` grounds every basis quote of the donor category
// files (D-946) by the tight key (PIPE-grounding) against the stored text of the page or file it
// cites. It makes no request: a basis document is read only from the source's stored dataset
// editions named `basis-<yyyy-mm-dd>` (`datasets/<source id>/<edition>/`, with their edition
// record), the newest edition that holds the cited URL first.
import { Readable } from 'node:stream';
import { decodeHtml, decodeText } from '../../crawlers/text-decode.ts';
import { extractHtmlText } from '../../crawlers/text-html.ts';
import { PdfUnreadable, extractPdfText } from '../../crawlers/text-pdf.ts';
import { tightKey } from '../../extract/grounding.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import {
  DONOR_CATEGORIES_FILE,
  DONOR_CATEGORY_RULES_FILE,
  EMPLOYERS_FILE,
} from '../../lib/data-files-categories.ts';
import type { CategoryFiles } from '../../lib/data-files-categories.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readXlsxSheets } from '../../lib/xlsx.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema } from '../../sources/dataset.ts';
import type { EditionRecord } from '../../sources/dataset.ts';

/** The edition name a basis document is stored under: `basis-` and the day it was read. */
export const BASIS_EDITION = /^basis-\d{4}-\d{2}-\d{2}$/;

/** One cited quote of the four files. */
export type BasisRef = {
  readonly file: string;
  /** The category code, rule id, employer key or `indiv_transaction_types.<code>`. */
  readonly id: string;
  /** The data/sources.yaml id; null for an employer's own page or filing. */
  readonly source: string | null;
  /** The cited page or file; null when only a template URL is known. */
  readonly url: string | null;
  readonly quote: string;
};

export type CategoryCheckReason = 'not_found' | 'not_stored' | 'no_url' | 'unreadable';

export type CategoryCheckFailure = {
  readonly file: string;
  readonly id: string;
  readonly reason: CategoryCheckReason;
};

export type CategoryCheckResult = {
  readonly quotes: number;
  readonly grounded: number;
  readonly failures: readonly CategoryCheckFailure[];
};

/** A source's URL when it is a concrete page or file, not a template with `<yyyy>`. */
function concreteUrl(entry: SourceEntry | undefined): string | null {
  return entry === undefined || entry.url.includes('<') ? null : entry.url;
}

/** Every quote the four files cite, with the document it must be found in. */
export function basisRefs(files: CategoryFiles, sources: readonly SourceEntry[]): BasisRef[] {
  const byId = new Map(sources.map((entry) => [entry.id, entry]));
  const urlOf = (basis: { source: string; url?: string | undefined }): string | null =>
    basis.url ?? concreteUrl(byId.get(basis.source));
  const refs: BasisRef[] = [];
  for (const category of files.scheme.categories) {
    refs.push({
      file: DONOR_CATEGORIES_FILE,
      id: category.code,
      source: category.basis.source,
      url: urlOf(category.basis),
      quote: category.basis.quote,
    });
  }
  const rules = files.rules;
  for (const rule of rules.status_rules) {
    refs.push({
      file: DONOR_CATEGORY_RULES_FILE,
      id: rule.code,
      source: rule.basis.source,
      url: urlOf(rule.basis),
      quote: rule.basis.quote,
    });
  }
  for (const rule of [...rules.employer_rules, ...rules.occupation_rules]) {
    refs.push({
      file: DONOR_CATEGORY_RULES_FILE,
      id: rule.id,
      source: rule.basis.source,
      url: urlOf(rule.basis),
      quote: rule.basis.quote,
    });
  }
  // The transaction type descriptions quote the FEC's code table (fec-transaction-types).
  const types = [
    ...rules.indiv_transaction_types.include,
    ...rules.indiv_transaction_types.exclude,
  ];
  for (const type of types) {
    refs.push({
      file: DONOR_CATEGORY_RULES_FILE,
      id: `indiv_transaction_types.${type.code}`,
      source: 'fec-transaction-types',
      url: concreteUrl(byId.get('fec-transaction-types')),
      quote: type.description,
    });
  }
  for (const entry of files.employers.employers) {
    if (entry.basis !== null) {
      refs.push({
        file: EMPLOYERS_FILE,
        id: entry.key,
        source: null,
        url: entry.basis.url,
        quote: entry.basis.quote,
      });
    }
    if (entry.parent_basis !== null) {
      refs.push({
        file: EMPLOYERS_FILE,
        id: `${entry.key}.parent`,
        source: null,
        url: entry.parent_basis.url,
        quote: entry.parent_basis.quote,
      });
    }
  }
  return refs;
}

/** A stored document's tight key, or why there is none. */
type StoredText =
  | { readonly kind: 'text'; readonly tight: string }
  | { readonly kind: 'none'; readonly reason: CategoryCheckReason };

function extension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
}

/** The text of one stored basis document, read by its file name's extension. */
export async function documentText(name: string, bytes: Uint8Array): Promise<string | null> {
  switch (extension(name)) {
    case 'html':
    case 'htm':
      return extractHtmlText(decodeHtml(bytes, 'text/html'));
    case 'pdf':
      try {
        const pdf = await extractPdfText(bytes);
        return pdf.hasTextLayer ? pdf.text : null;
      } catch (error) {
        if (error instanceof PdfUnreadable) return null;
        throw error;
      }
    case 'xlsx': {
      const lines: string[] = [];
      for await (const row of readXlsxSheets(Readable.from(Buffer.from(bytes)), {})) {
        lines.push(row.values.map((value) => (value === null ? '' : String(value))).join('\t'));
      }
      return lines.join('\n');
    }
    case 'txt':
    case 'csv':
      return decodeText(bytes, null);
    default:
      return null;
  }
}

/** The basis editions of `source`, newest first, each with its record. */
async function basisEditions(bucket: DataBucket, source: string): Promise<EditionRecord[]> {
  const prefix = bucketKeys.datasetPrefix(source);
  const editions: string[] = [];
  for await (const object of bucket.list(prefix)) {
    const rest = object.key.slice(prefix.length).split('/');
    if (rest.length === 2 && rest[1] === EDITION_RECORD_FILE && BASIS_EDITION.test(rest[0] ?? '')) {
      editions.push(rest[0] ?? '');
    }
  }
  editions.sort().reverse();
  const records: EditionRecord[] = [];
  for (const edition of editions) {
    const record = await bucket.getJson(
      bucketKeys.dataset(source, edition, EDITION_RECORD_FILE),
      EditionRecordSchema,
    );
    if (record !== null) records.push(record);
  }
  return records;
}

/** The stored text of `url` in the basis editions of `source`; never a request. */
async function storedText(bucket: DataBucket, source: string, url: string): Promise<StoredText> {
  for (const record of await basisEditions(bucket, source)) {
    const file = record.files.find((candidate) => candidate.url === url);
    if (file === undefined) continue;
    const bytes = await bucket.getBytes(bucketKeys.dataset(source, record.edition, file.name));
    if (bytes === null) continue;
    const text = await documentText(file.name, bytes);
    return text === null
      ? { kind: 'none', reason: 'unreadable' }
      : { kind: 'text', tight: tightKey(text) };
  }
  return { kind: 'none', reason: 'not_stored' };
}

/**
 * Grounds every basis quote of the four files against the stored text of its document by the tight
 * key, and returns the failures by file and id (never the quote). It reads only the bucket: no
 * request is made. An employer's page has no source and is `not_stored` until one is registered.
 */
export async function checkCategoryFiles(
  ctx: Pick<RunContext, 'bucket'>,
  input: { readonly files: CategoryFiles; readonly sources: readonly SourceEntry[] },
): Promise<CategoryCheckResult> {
  const refs = basisRefs(input.files, input.sources);
  const texts = new Map<string, Promise<StoredText>>();
  const failures: CategoryCheckFailure[] = [];
  let grounded = 0;
  for (const ref of refs) {
    let reason: CategoryCheckReason | null;
    if (ref.url === null) {
      reason = 'no_url';
    } else if (ref.source === null) {
      reason = 'not_stored';
    } else {
      const id = `${ref.source} ${ref.url}`;
      let found = texts.get(id);
      if (found === undefined) {
        found = storedText(ctx.bucket, ref.source, ref.url);
        texts.set(id, found);
      }
      const stored = await found;
      if (stored.kind === 'none') {
        reason = stored.reason;
      } else {
        reason = stored.tight.includes(tightKey(ref.quote)) ? null : 'not_found';
      }
    }
    if (reason === null) {
      grounded += 1;
    } else {
      failures.push({ file: ref.file, id: ref.id, reason });
    }
  }
  return { quotes: refs.length, grounded, failures };
}
