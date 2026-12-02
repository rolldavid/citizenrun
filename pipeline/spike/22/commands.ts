// `spike-labels --part <select|submit|report|reread|requeue-b> [--run <run id>] [--draw <n>]`
// (PIPE-spike-labels; 12b section 1.6). `select` and `report` need the fetcher and run without the
// key; `submit` needs no fetcher and, without the key, logs `ai.skipped` and exits 0; `reread` reads
// the run's stored pass B answers again and needs neither; `requeue-b` queues the named run's pass B
// again for `submit` and needs neither.
import type { AiClient } from '@citizenrun/ai';
import type { Command } from '../../cli.ts';
import type { PipelineEnv } from '../../env.ts';
import type { ParsedArgs } from '../../lib/args.ts';
import { repoRoot } from '../../lib/paths.ts';
import { runSpikeReport } from './report.ts';
import { runSpikeRequeueB } from './requeue.ts';
import { runSpikeReread } from './reread.ts';
import { runSpikeSelect } from './select.ts';
import { runSpikeSubmit } from './submit.ts';

export const SPIKE_LABELS_USAGE =
  'spike-labels --part <select|submit|report|reread|requeue-b> [--run <run id>] [--draw <n>] [--dry-run]';

const PARTS: ReadonlySet<string> = new Set(['select', 'submit', 'report', 'reread', 'requeue-b']);
const FLAGS: ReadonlySet<string> = new Set(['part', 'run', 'draw']);
const RUN = /^[A-Za-z0-9-]{1,64}$/;
const DRAW = /^[1-9]\d{0,2}$/;

export type SpikeLabelsArgs = {
  part: 'select' | 'submit' | 'report' | 'reread' | 'requeue-b';
  run?: string;
  draw: number;
};

/** The command's words, or null for a usage error. */
export function parseSpikeLabelsArgs(args: ParsedArgs): SpikeLabelsArgs | null {
  const part = args.flags.get('part');
  const run = args.flags.get('run');
  const draw = args.flags.get('draw');
  if (
    part === undefined ||
    !PARTS.has(part) ||
    args.states !== null ||
    [...args.flags.keys()].some((flag) => !FLAGS.has(flag)) ||
    (run !== undefined && !RUN.test(run)) ||
    (draw !== undefined && (part !== 'report' || !DRAW.test(draw))) ||
    (run !== undefined && part === 'select') ||
    (run === undefined && part === 'requeue-b')
  ) {
    return null;
  }
  return {
    part: part as SpikeLabelsArgs['part'],
    ...(run === undefined ? {} : { run }),
    draw: draw === undefined ? 1 : Number(draw),
  };
}

export function spikeLabelsCommand(deps: {
  readonly aiFor: (env: PipelineEnv) => AiClient | null;
}): Command {
  return {
    name: 'spike-labels',
    usage: SPIKE_LABELS_USAGE,
    needsFetcher: (args) => {
      const part = args.flags.get('part');
      return part === 'select' || part === 'report';
    },
    async run(ctx, args) {
      const parsed = parseSpikeLabelsArgs(args);
      if (parsed === null) {
        ctx.log.error('cli.usage', {
          command: 'spike-labels',
          usage: `pnpm run pipeline ${SPIKE_LABELS_USAGE}`,
        });
        return 2;
      }
      switch (parsed.part) {
        case 'select':
          return (await runSpikeSelect(ctx, { repoRoot: repoRoot() })).exitCode;
        case 'submit':
          return runSpikeSubmit(ctx, {
            aiFor: (runCtx) => deps.aiFor(runCtx.env),
            ...(parsed.run === undefined ? {} : { runId: parsed.run }),
          });
        case 'report':
          return (
            await runSpikeReport(ctx, {
              repoRoot: repoRoot(),
              draw: parsed.draw,
              ...(parsed.run === undefined ? {} : { runId: parsed.run }),
            })
          ).exitCode;
        case 'requeue-b':
          return (
            await runSpikeRequeueB(ctx, parsed.run === undefined ? {} : { runId: parsed.run })
          ).exitCode;
        case 'reread':
          return (await runSpikeReread(ctx, parsed.run === undefined ? {} : { runId: parsed.run }))
            .exitCode;
      }
    },
  };
}
