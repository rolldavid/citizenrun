// `money-spending-purposes --draft --out <dir>` (DATA-funding-spending-purposes; OI-funding-reviews):
// the draft of the purpose map for the owner, from the stored operating expenditures files of the
// loaded cycles. It reads the bucket only, writes only to a folder outside the repository or one git
// ignores, and lists only texts 20 or more committees filed that hold no personal data.
import { resolve } from 'node:path';
import { loadFundingFiles } from '../lib/data-files-funding.ts';
import { loadSpendingPurposes } from '../lib/data-files-spending.ts';
import { loadSources } from '../lib/data-files.ts';
import { dataDir, repoRoot } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  FEC_OPPEXP_DATASET,
  readStoredZipLines,
  scanOppexpPurposes,
  storedOppexpKey,
} from '../sources/fec/oppexp.ts';
import { federalCycles } from './links.ts';
import { PurposeDraftTally, writePurposeDraft } from './spending-purposes.ts';
import { draftOutAllowed } from './state/draft.ts';

/** Writes the draft; 0 when written, 1 with no stored file to read, 2 for a folder git does not ignore. */
export async function runSpendingPurposesDraft(
  ctx: RunContext,
  out: string,
  root: string = repoRoot(),
): Promise<number> {
  const outDir = resolve(out);
  if (!draftOutAllowed(root, outDir)) {
    ctx.log.error('draft.out_not_ignored', { draft: 'spending-purposes' });
    return 2;
  }
  const fields = (await loadSources()).find((entry) => entry.id === FEC_OPPEXP_DATASET)?.fields;
  if (fields === undefined) {
    ctx.log.error('money.spending_purposes_draft_failed', { reason: 'no_field_list' });
    return 1;
  }
  const tally = new PurposeDraftTally(loadSpendingPurposes(dataDir()));
  const read: number[] = [];
  for (const cycle of federalCycles(loadFundingFiles(root)).sort((a, b) => a - b)) {
    const key = await storedOppexpKey(ctx, cycle);
    if (key === null) {
      continue;
    }
    const found = await readStoredZipLines(ctx, key, (lines) =>
      scanOppexpPurposes(lines, fields, (row) => {
        tally.add(row.committeeId, row.category, row.purposeText, row.amountCents);
      }),
    );
    if (found) {
      read.push(cycle);
    }
  }
  if (read.length === 0) {
    ctx.log.error('money.spending_purposes_draft_failed', { reason: 'no_stored_file' });
    return 1;
  }
  const written = await writePurposeDraft(outDir, tally, {
    generatedAt: ctx.now.toISOString(),
    cycles: read,
  });
  ctx.log.info('money.spending_purposes_draft', { cycles: read, files: written.length });
  return 0;
}
