// Stage 8, filings (PIPE-filings). The `filings` command calls runFilings directly, because a
// failed source is handled per source there and never by runStage; this module gives the stage's
// states for --plan-out, runs one state's adapters with the same code, and wires official
// candidate enrichment helpers (monotonic lifecycle state preservation, safe `campaign_website`
// hygiene, and official voters' pamphlet verification).
import type { RunContext, StageModule, StageOptions, StageResult } from '../lib/runner.ts';
import { FILING_ADAPTERS } from '../filings/adapters/index.ts';
import {
  applyMonotonicFilingLifecycle,
  preserveOfficialCampaignWebsite,
  sanitizeCampaignWebsite,
  verifyOfficialVotersPamphletEntry,
} from '../filings/candidate-enrichment.ts';
import { runFilingsDetailed, stageResultOf } from '../filings/run.ts';

export {
  applyMonotonicFilingLifecycle,
  preserveOfficialCampaignWebsite,
  sanitizeCampaignWebsite,
  verifyOfficialVotersPamphletEntry,
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

export const s08Filings: StageModule = {
  id: 's08-filings',
  milestone: 8,
  blockingChecks: [],
  states(): Promise<readonly string[]> {
    return Promise.resolve(
      [...new Set(FILING_ADAPTERS.map((adapter) => adapter.state))].sort(byteOrder),
    );
  },
  async run(ctx: RunContext, state: string, opts: StageOptions): Promise<StageResult> {
    const detail = await runFilingsDetailed(ctx, {
      sources: null,
      states: [state],
      fromArchive: false,
      dryRun: opts.dryRun,
    });
    return stageResultOf(detail, state);
  },
};
