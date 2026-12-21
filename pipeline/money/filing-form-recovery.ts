// Some early headers kept the filing reader's 'other' classification in place
// of the posted report's form. The original header and funding edition are
// immutable. Repair only the field we can reproduce from the same filing.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { repoRoot } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import { CANDIDATE_REPORT, readReportHeader } from '../sources/fec-raw/header.ts';
import { loadFecMapping } from '../sources/fec-raw/mapping.ts';
import { deletePostedFiling, fetchPostedFiling } from './posted.ts';
import { FilingHeaderEntrySchema } from './types.ts';
import type { FilingFact, FilingHeaderEntry } from './types.ts';

const ProofSchema = z.strictObject({
  header: FilingHeaderEntrySchema,
  sha256: z.string().regex(/^[0-9a-f]{64}$/u),
});

function sameFiling(fact: FilingFact, header: FilingHeaderEntry) {
  return (
    fact.source === 'header' &&
    fact.form === 'other' &&
    header.fileNumber === fact.fileNumber &&
    header.committeeId === fact.filerCommitteeId &&
    CANDIDATE_REPORT.test(header.form) &&
    header.reportCode === fact.reportType &&
    header.coverageFrom === fact.coverageFrom &&
    header.coverageThrough === fact.coverageThrough &&
    header.amends === fact.amends
  );
}

// A one-off, manual bundle dispatch has the full six-hour runner. Keep
// ordinary runs at the existing coverage header budget. Each successful
// repair survives a later request failure. Never retain a posted filing.
export const MANUAL_FORM_LIMIT = 1200;

// Bound concurrent reads to small, immutable header proofs in our own bucket.
// Network retrieval of a missing public filing still happens one at a time,
// in input order, with the same request budget and refusal handling.
async function* copies(ctx: RunContext, facts: readonly FilingFact[]) {
  const width = 8;
  for (let i = 0; i < facts.length; i += width) {
    const batch = facts.slice(i, i + width);
    const values = await Promise.all(
      batch.map(async (fact) => {
        const key = bucketKeys.filingFormProofKey(fact.fileNumber);
        return { fact, key, copy: await ctx.bucket.getJson(key, ProofSchema) };
      }),
    );
    yield* values;
  }
}

export async function recoverFilingForms(
  ctx: RunContext,
  facts: readonly FilingFact[],
  cited: ReadonlySet<number>,
  limit = 180,
) {
  if (!Number.isSafeInteger(limit) || limit < 0 || limit > MANUAL_FORM_LIMIT)
    throw new Error('Invalid report recovery budget');
  const counts = { cached: 0, read: 0, requests: 0, pending: 0, conflicts: 0 };
  const corrected = new Map<number, string>();
  const seen = new Set<number>();
  let blocked = false;
  let mapping: ReturnType<typeof loadFecMapping> | undefined;
  const candidates: FilingFact[] = [];
  for (const fact of facts) {
    const n = fact.fileNumber;
    if (fact.form !== 'other' || !cited.has(n)) continue;
    if (fact.source !== 'header' || seen.has(n)) {
      counts.conflicts++;
      continue;
    }
    seen.add(n);
    candidates.push(fact);
  }
  for await (const { fact, key, copy } of copies(ctx, candidates)) {
    const n = fact.fileNumber;
    if (copy) {
      if (sameFiling(fact, copy.header) && Date.parse(copy.header.readAt) <= ctx.now.getTime()) {
        corrected.set(n, copy.header.form);
        counts.cached++;
      } else counts.conflicts++;
      continue;
    }
    if (blocked || counts.requests >= limit || ctx.bucket.dryRun) {
      counts.pending++;
      continue;
    }
    const request = { committeeId: fact.filerCommitteeId, fileNumber: n, filedOn: null };
    counts.requests++;
    const file = await fetchPostedFiling(ctx, request);
    if (file.kind !== 'ok') {
      if (file.kind === 'deferred' || file.kind === 'refused') blocked = true;
      counts.pending++;
      continue;
    }
    try {
      mapping ??= loadFecMapping(repoRoot());
      const parsed = readReportHeader(file.bytes, mapping, request.committeeId);
      if ('error' in parsed) {
        counts.conflicts++;
        continue;
      }
      const header = {
        fileNumber: n,
        committeeId: request.committeeId,
        form: parsed.form,
        reportCode: parsed.reportType,
        coverageFrom: parsed.coverageFrom,
        coverageThrough: parsed.coverageThrough,
        amends: parsed.amendsFileNumber,
        readAt: ctx.now.toISOString(),
      };
      if (!sameFiling(fact, header)) {
        counts.conflicts++;
        continue;
      }
      await ctx.bucket.putJson(
        key,
        {
          header,
          sha256: createHash('sha256').update(file.bytes).digest('hex'),
        },
        ProofSchema,
      );
      corrected.set(n, header.form);
      counts.read++;
    } finally {
      await deletePostedFiling(ctx, request);
    }
  }
  if (seen.size || counts.conflicts) ctx.log.info('money.filing_form_recovery', { ...counts });
  const complete = counts.pending === 0 && counts.conflicts === 0;
  const rows =
    complete && corrected.size
      ? facts.map((fact) => {
          const form = corrected.get(fact.fileNumber);
          return form && fact.form === 'other' ? { ...fact, form } : fact;
        })
      : facts;
  return { rows, counts, complete };
}
