// Indiana Gateway public compensation portal reader
// (https://gateway.ifionline.org/report_builder/Default2.aspx?rptType=employComp&rptVer=a).
// Discovers public Form 1 / elected compensation downloads on Indiana Gateway while strictly
// discarding any personal name, employee ID, or contact columns, never presenting multi-seat
// board totals as single-person pay, and raising a structured 0-row alarm when zero rows are read.
import { createHash } from 'node:crypto';
import { bucketKeyParts, bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import type { TitleMapRow } from '../../pay/group.ts';
import type { PayRegister, RegisterEdition, RegisterRecord } from '../../pay/register.ts';
import {
  DatasetFileMissingError,
  EDITION_RECORD_FILE,
  EditionRecordSchema,
  readEditionRecord,
} from '../dataset.ts';
import {
  findInGatewayForm1Links,
  parseInGatewayForm1Text,
  toInGatewayBudgetRegisterRecords,
} from './in-gateway-budgets.ts';

export const SOURCE_IDS = ['in-gateway'] as const;
export const IN_GATEWAY_DATASET = 'in-gateway';
export const IN_GATEWAY_COMP_URL =
  'https://gateway.ifionline.org/report_builder/Default2.aspx?rptType=employComp&rptVer=a';

const IN_GATEWAY_TITLE_MAP: readonly TitleMapRow[] = Object.freeze([
  { position: 'Township Trustee', office_type_id: 'township-officer', title_contains: 'Trustee' },
  { position: 'Clerk-Treasurer', office_type_id: 'city-officer', title_contains: 'Clerk' },
  { position: 'Mayor', office_type_id: 'mayor', title_contains: null },
  { position: 'City Clerk', office_type_id: 'city-officer', title_contains: 'Clerk' },
  { position: 'City/Town Judge', office_type_id: 'trial-judge', title_contains: null },
  { position: 'County Assessor', office_type_id: 'county-assessor', title_contains: null },
  { position: 'County Auditor', office_type_id: 'county-clerk', title_contains: 'Auditor' },
  {
    position: 'Clerk of the Circuit Court',
    office_type_id: 'county-clerk',
    title_contains: 'Clerk',
  },
  { position: 'County Coroner', office_type_id: 'county-row-other', title_contains: 'Coroner' },
  { position: 'County Recorder', office_type_id: 'county-row-other', title_contains: 'Recorder' },
  { position: 'County Sheriff', office_type_id: 'sheriff', title_contains: null },
  { position: 'County Surveyor', office_type_id: 'county-row-other', title_contains: 'Surveyor' },
  { position: 'County Treasurer', office_type_id: 'county-treasurer', title_contains: null },
]);

/**
 * Fetches Indiana Gateway's compensation portal, discovers any public zero-PII elected-officer
 * schedule downloads, and emits a structured 0-row alarm when no single-seat records are extracted.
 */
export async function fetchInGatewayEdition(ctx: RunContext): Promise<RegisterEdition | null> {
  const fallbackYear = Number.parseInt(ctx.today.slice(0, 4), 10);
  const res = await ctx.fetcher.fetch({
    url: IN_GATEWAY_COMP_URL,
    class: 'adapter',
    state: 'IN',
    maxBytes: 5_000_000,
  });
  if (res.kind !== 'ok' || res.status !== 200) {
    ctx.log.warn('pay_register.zero_rows', {
      register: IN_GATEWAY_DATASET,
      state: 'IN',
      reason: 'portal_fetch_failed',
    });
    return null;
  }
  const bytes = await ctx.bucket.getBytes(res.cacheKey);
  if (bytes === null) {
    ctx.log.warn('pay_register.zero_rows', {
      register: IN_GATEWAY_DATASET,
      state: 'IN',
      reason: 'portal_cache_missing',
    });
    return null;
  }
  const body = new TextDecoder('utf-8').decode(bytes);
  const links = findInGatewayForm1Links(body, res.finalUrl).slice(0, 4);
  const lines = [
    'Budget Year,County Name,Unit Type,Unit Name,Fund Name,Line Description,Adopted Budget',
  ];
  let kept = 0;
  let editionYear = fallbackYear;
  let sourceUrl = res.finalUrl;

  for (const link of links) {
    const dl = await ctx.fetcher.fetch({
      url: link,
      class: 'adapter',
      state: 'IN',
      maxBytes: 15_000_000,
    });
    if (dl.kind !== 'ok' || dl.status !== 200) continue;
    const dlBytes = await ctx.bucket.getBytes(dl.cacheKey);
    if (dlBytes === null) continue;
    try {
      const parsed = parseInGatewayForm1Text(new TextDecoder('utf-8').decode(dlBytes), {
        budgetYear: fallbackYear,
        sourceUrl: dl.finalUrl,
      });
      for (const r of parsed.records) {
        if (r.isBodyTotal) continue;
        const esc = (v: string) => `"${v.replaceAll('"', '""')}"`;
        lines.push(
          [
            String(r.budgetYear),
            esc(r.county),
            esc(r.unitKind),
            esc(r.unitName),
            esc(r.funds.join('; ')),
            esc(r.officeLabel),
            (r.amountCents / 100).toFixed(2),
          ].join(','),
        );
        kept += 1;
        if (r.budgetYear > editionYear) editionYear = r.budgetYear;
        sourceUrl = dl.finalUrl;
      }
    } catch {
      // Refuse Form 100R PII exports or unparseable downloads.
    }
  }

  const edition = String(editionYear);
  if (kept === 0) {
    ctx.log.warn('pay_register.zero_rows', {
      register: IN_GATEWAY_DATASET,
      state: 'IN',
      edition,
      reason: 'zero_single_seat_rows',
    });
    return null;
  }

  const payload = new TextEncoder().encode(`${lines.join('\n')}\n`);
  const fileName = 'in-gateway-elected.csv';
  await ctx.bucket.putBytes(
    bucketKeys.dataset(IN_GATEWAY_DATASET, edition, fileName),
    payload,
    'text/csv; charset=utf-8',
  );
  const sha256 = createHash('sha256').update(payload).digest('hex');
  const editionRecord = EditionRecordSchema.parse({
    dataset: IN_GATEWAY_DATASET,
    edition,
    downloaded_on: ctx.today,
    source_url: sourceUrl,
    seeded: false,
    files: [
      {
        name: fileName,
        url: sourceUrl,
        sha256,
        bytes: payload.byteLength,
        etag: res.etag,
        last_modified: res.lastModified,
      },
    ],
  });
  await ctx.bucket.putBytes(
    bucketKeys.dataset(IN_GATEWAY_DATASET, edition, EDITION_RECORD_FILE),
    new TextEncoder().encode(JSON.stringify(editionRecord)),
    'application/json',
  );
  return {
    edition,
    downloaded_on: ctx.today,
    source_url: sourceUrl,
  };
}

async function* inGatewayRows(ctx: RunContext, state: string): AsyncIterable<RegisterRecord> {
  if (state !== 'IN') return;
  const editions = new Set<string>();
  for await (const info of ctx.bucket.list(bucketKeys.datasetPrefix(IN_GATEWAY_DATASET))) {
    const parts = bucketKeyParts.dataset(info.key);
    if (
      parts !== null &&
      info.key.endsWith(`/${EDITION_RECORD_FILE}`) &&
      /^\d{4}$/u.test(parts.edition)
    ) {
      editions.add(parts.edition);
    }
  }
  for (const edition of [...editions].sort()) {
    const record = await readEditionRecord(ctx, IN_GATEWAY_DATASET, edition);
    if (record === null) continue;
    for (const file of record.files) {
      const key = bucketKeys.dataset(IN_GATEWAY_DATASET, edition, file.name);
      const bytes = await ctx.bucket.getBytes(key);
      if (bytes === null) throw new DatasetFileMissingError(key);
      const text = new TextDecoder('utf-8').decode(bytes);
      const parsed = parseInGatewayForm1Text(text, {
        budgetYear: Number(edition),
        sourceUrl: file.url ?? record.source_url,
      });
      yield* toInGatewayBudgetRegisterRecords(parsed.records);
    }
  }
}

export const inGatewayRegister: PayRegister = {
  id: IN_GATEWAY_DATASET,
  states: ['IN'],
  fetch: (ctx) => fetchInGatewayEdition(ctx),
  rows: (ctx, state) => inGatewayRows(ctx, state),
  titleMap: () => Promise.resolve(IN_GATEWAY_TITLE_MAP),
};
