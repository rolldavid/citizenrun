// Stage 5 (PIPE-deadlines): the filing tracks, office headline facts and certification dates of
// every election stage 4 made, from the state's rules module.
import { BElectionSchema, SlugSchema } from '@citizenrun/shared';
import { rulesFor } from '@citizenrun/rules';
import type { StateRules } from '@citizenrun/rules';
import { z } from 'zod';
import { readRuleChecks } from '../templates/rule-checks.ts';
import { calendarReceipts, CALENDAR_EVIDENCE_FILE } from '../templates/calendar-evidence.ts';
import { EXTENDED_CHECKS_FILE } from '../templates/rule-extension.ts';
import type { ExtendedCheck } from '../templates/rule-extension.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { RunContext, StageModule, StageResult } from '../lib/runner.ts';
import { loadSpecialElections } from '../lib/data-files.ts';
import { VERIFIED_DE_SOLICITATION_NOTICES_2027 } from '../sources/de-municipal-notices.ts';
import { mergeLaSpecialEntries } from '../sources/la-proclamations.ts';
import { CERTIFICATION_FILE } from './deadlines/certification.ts';
import { RULES_PLAUSIBLE, draftDeadlines, placeholderSlugs } from './deadlines/deadlines-state.ts';
import { calendarInput } from './shared/calendar-input.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from './shared/office-ref.ts';
import { repoRoot } from './shared/repo.ts';
import { rulesFixtureInfo } from './shared/rules-fixtures.ts';
import { listStageStates, loadStageRows } from './shared/stage-io.ts';

export type S05Deps = {
  readonly rulesFor: (state: string) => StateRules | null;
};

/** The files this stage writes, by their `writeRows` names. */
export const S05_FILES = Object.freeze({
  filingTracks: 'filing_tracks',
  facts: 'facts',
  certification: CERTIFICATION_FILE,
});

/** Stage 4's elections file. */
const ELECTIONS_FILE = 'elections';
/** The offices file of the stages whose office refs stage 5 reads. */
const OFFICES_FILE = 'offices';

/** The two B-offices columns stage 5 reads; the other columns are not parsed. */
const OfficePlaceholderSchema = z.object({ slug: SlugSchema, placeholder: z.boolean() });

/** The placeholder offices of a stage's offices file; none when the stage wrote no such file. */
async function stagePlaceholders(
  ctx: RunContext,
  stage: 's04-expand' | 's02-known',
  state: string,
): Promise<readonly { readonly slug: string; readonly placeholder: boolean }[]> {
  return (await loadStageRows(ctx, stage, state, OFFICES_FILE, OfficePlaceholderSchema)) ?? [];
}

/** A state with no complete stage 4 output, or one that lists no elections file. */
export class DeadlinesInputMissing extends Error {
  override readonly name = 'DeadlinesInputMissing';

  constructor(state: string) {
    super(`the state ${state} has no complete s04-expand elections output`);
  }
}

/** Stage 5 with the rules modules `deps.rulesFor` gives. */
export function makeS05Deadlines(deps: S05Deps): StageModule {
  return {
    id: 's05-deadlines',
    milestone: 2,
    blockingChecks: [RULES_PLAUSIBLE],
    async states(ctx) {
      return (await listStageStates(ctx, 's04-expand')).filter((state) => state !== 'US');
    },
    async run(ctx, state, opts): Promise<StageResult> {
      const elections = await loadStageRows(
        ctx,
        's04-expand',
        state,
        ELECTIONS_FILE,
        BElectionSchema,
      );
      if (elections === null) {
        throw new DeadlinesInputMissing(state);
      }
      const expandRefs =
        (await loadStageRows(ctx, 's04-expand', state, OFFICE_REFS_FILE, OfficeRefRowSchema)) ?? [];
      const known = await readStageMeta(ctx.bucket, 's02-known', state);
      const knownRefs =
        (await loadStageRows(ctx, 's02-known', state, OFFICE_REFS_FILE, OfficeRefRowSchema)) ?? [];
      const placeholders = placeholderSlugs([
        ...(await stagePlaceholders(ctx, 's04-expand', state)),
        ...(await stagePlaceholders(ctx, 's02-known', state)),
      ]);
      const { newestRetrievedOn } = await rulesFixtureInfo(repoRoot(), state);
      const specialElections = mergeLaSpecialEntries(await loadSpecialElections(), state).filter(
        (entry) => entry.state === state,
      );
      const draft = draftDeadlines({
        state,
        today: ctx.today,
        now: ctx.now,
        elections,
        refs: [...expandRefs, ...knownRefs],
        placeholders,
        rules: deps.rulesFor(state),
        newestRetrievedOn,
        specialElections,
        ...(state === 'DE' ? { deSolicitationNotices: VERIFIED_DE_SOLICITATION_NOTICES_2027 } : {}),
      });
      const receipts: ExtendedCheck[] = [];
      const input: { sha256?: string } = {};
      const checks = await readRuleChecks(ctx, state, { tracks: draft.tracks, receipts, input });
      const output = draft.finish(checks);
      const calendar = calendarReceipts({
        state,
        checks,
        day: ctx.today,
        now: ctx.now,
        ...input,
        refs: [...expandRefs, ...knownRefs],
        elections,
        tracks: output.tracks,
      });
      const files = [
        await opts.out.writeRows(S05_FILES.filingTracks, output.tracks),
        await opts.out.writeRows(S05_FILES.facts, output.facts),
        await opts.out.writeRows(S05_FILES.certification, output.certification),
        ...(calendar.length ? [await opts.out.writeRows(CALENDAR_EVIDENCE_FILE, calendar)] : []),
        ...(receipts.length ? [await opts.out.writeRows(EXTENDED_CHECKS_FILE, receipts)] : []),
      ];
      return {
        files,
        checks: [...output.checks, calendarInput(known, 's05-deadlines')],
        datasets: {},
      };
    },
  };
}

/** Stage 5 with the registered rules modules. */
export const s05Deadlines: StageModule = makeS05Deadlines({ rulesFor });
