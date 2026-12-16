// `spike-donors --part <rules|cost|crosscheck> --cycle <yyyy> ...` (D-946).
// `rules` streams the cycle's `indiv` file once and writes the rules' share; `cost` streams it
// again for the texts, reads the committee master file and, with the key, submits the cost probe;
// without the key it estimates and sends nothing. `--hand-check` with `--part cost` reads the saved
// figures, decides the verdict and needs no fetcher. `crosscheck` reads the owner's downloaded bulk
// tables from `--dir` (outside the repository) against the sector map `--map` and writes agreement
// only to the plan file `--out` (beside the map when absent); it needs no fetcher.
import type { AiClient } from '@citizenrun/ai';
import type { Command } from '../../cli.ts';
import type { PipelineEnv } from '../../env.ts';
import type { ParsedArgs } from '../../lib/args.ts';
import { runCrosscheckPart } from './crosscheck.ts';
import { runCostPart } from './measure-cost.ts';
import { runRulesPart } from './measure.ts';

export const SPIKE_DONORS_USAGE =
  'spike-donors --part <rules|cost|crosscheck> --cycle <yyyy> [--hand-check <errors>/<checked>] ' +
  '[--dir <folder> --map <file> [--out <file>]]';

const PARTS: ReadonlySet<string> = new Set(['rules', 'cost', 'crosscheck']);
const FLAGS: ReadonlySet<string> = new Set(['part', 'cycle', 'hand-check']);
const CROSSCHECK_FLAGS: ReadonlySet<string> = new Set(['part', 'cycle', 'dir', 'map', 'out']);
const CYCLE = /^20\d{2}$/;
const HAND_CHECK = /^(\d{1,4})\/([1-9]\d{0,3})$/;

export type SpikeDonorsArgs = {
  readonly part: 'rules' | 'cost' | 'crosscheck';
  readonly cycle: number;
  readonly handCheck: { readonly errors: number; readonly checked: number } | null;
  /** `--part crosscheck` only: the tables' folder, the sector map and the record's path. */
  readonly crosscheck: {
    readonly dir: string;
    readonly map: string;
    readonly out: string | null;
  } | null;
};

/** The command's words, or null for a usage error. A cycle is an even year. */
export function parseSpikeDonorsArgs(args: ParsedArgs): SpikeDonorsArgs | null {
  const part = args.flags.get('part');
  const cycle = args.flags.get('cycle');
  const handCheck = args.flags.get('hand-check');
  const allowed = part === 'crosscheck' ? CROSSCHECK_FLAGS : FLAGS;
  if (
    part === undefined ||
    !PARTS.has(part) ||
    cycle === undefined ||
    !CYCLE.test(cycle) ||
    Number(cycle) % 2 !== 0 ||
    args.states !== null ||
    args.dryRun ||
    [...args.flags.keys()].some((flag) => !allowed.has(flag)) ||
    (handCheck !== undefined && part !== 'cost')
  ) {
    return null;
  }
  if (part === 'crosscheck') {
    const dir = args.flags.get('dir');
    const map = args.flags.get('map');
    const out = args.flags.get('out');
    if (dir === undefined || dir === '' || map === undefined || map === '' || out === '') {
      return null;
    }
    return {
      part: 'crosscheck',
      cycle: Number(cycle),
      handCheck: null,
      crosscheck: { dir, map, out: out ?? null },
    };
  }
  let parsedCheck: SpikeDonorsArgs['handCheck'] = null;
  if (handCheck !== undefined) {
    const match = HAND_CHECK.exec(handCheck);
    if (match === null) return null;
    const errors = Number(match[1]);
    const checked = Number(match[2]);
    if (errors > checked) return null;
    parsedCheck = { errors, checked };
  }
  return {
    part: part as 'rules' | 'cost',
    cycle: Number(cycle),
    handCheck: parsedCheck,
    crosscheck: null,
  };
}

export function spikeDonorsCommand(deps: {
  readonly aiFor: (env: PipelineEnv) => AiClient | null;
}): Command {
  return {
    name: 'spike-donors',
    usage: SPIKE_DONORS_USAGE,
    description: 'Measure the donor category rules and the model cost per 1,000 texts',
    needsFetcher: (args) =>
      !args.flags.has('hand-check') && args.flags.get('part') !== 'crosscheck',
    async run(ctx, args) {
      const parsed = parseSpikeDonorsArgs(args);
      if (parsed === null) {
        ctx.log.error('cli.usage', {
          command: 'spike-donors',
          usage: `pnpm run pipeline ${SPIKE_DONORS_USAGE}`,
        });
        return 2;
      }
      if (parsed.crosscheck !== null) {
        return runCrosscheckPart(ctx, { cycle: parsed.cycle, ...parsed.crosscheck });
      }
      if (parsed.part === 'rules') return runRulesPart(ctx, { cycle: parsed.cycle });
      return runCostPart(
        ctx,
        { cycle: parsed.cycle, handCheck: parsed.handCheck },
        { ai: parsed.handCheck === null ? deps.aiFor(ctx.env) : null },
      );
    },
  };
}
