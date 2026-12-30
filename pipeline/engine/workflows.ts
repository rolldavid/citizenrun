// The timers of .github/workflows, read from the files: which workflows the engine's switch covers,
// when each of them fires and how each catches up. Nothing here lists a job of the engine: whatever
// has a timer is covered, unless it is one of UNCOVERED.
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';

/**
 * The workflows with a timer that go on while the engine is off, and why; and those without one that
 * follow another workflow, once somebody has decided that they may.
 */
export const UNCOVERED: Readonly<Record<string, string>> = {
  'engine-valve.yml': 'it turns the engine on again',
  'keepalive.yml': 'it keeps the timers of a quiet repository alive',
  'railway-drift.yml': 'it watches the servers, not the data',
  'site-health.yml': 'it only checks that hosts answer',
  'uptime.yml': 'it watches that the site is up',
};

/** How a timer that was missed is run: once, once for each time it was missed, or not at all. */
export const CATCH_UPS = ['once', 'each', 'none'] as const;
export type CatchUp = (typeof CATCH_UPS)[number];

/** The order in which missed timers run. `data` is for a job that does not name its step. */
export const STEPS = [
  'sources',
  'base',
  'people',
  'filings',
  'records',
  'money',
  'data',
  'ai',
  'bundle',
  'checks',
] as const;
export type Step = (typeof STEPS)[number];

export type Timer = {
  readonly cron: string;
  /** The time zone the cron is read in; null for UTC. */
  readonly timezone: string | null;
  readonly catchUp: CatchUp;
  readonly step: Step;
  /** The job looks back a fixed time, so a regular run does not cover a longer gap. */
  readonly looksBack: boolean;
};

export type EngineWorkflow = {
  /** The file name under .github/workflows. */
  readonly file: string;
  readonly timers: readonly Timer[];
  /** The concurrency group of its scheduled runs; the file name when it has none. */
  readonly group: string;
  /** Whether the group keeps every waiting run; otherwise a second one replaces the first. */
  readonly keepsWaiting: boolean;
  /** Whether a dispatch can stand in for a timer. */
  readonly takesCatchUp: boolean;
  /** While the bucket holds anything under it, the workflow stays on after the engine went off. */
  readonly finishes: string | null;
};

export type ReadWorkflows = {
  readonly workflows: readonly EngineWorkflow[];
  /** What a file says that is not understood; the default holds in its place. */
  readonly problems: readonly string[];
};

type YamlMap = Record<string, unknown>;

const isMap = (value: unknown): value is YamlMap =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const CRON_LINE = /\bcron:\s*(['"])(.*?)\1/;
/** `# engine: catch-up=each step=money looks-back`, at the end of a cron's line or on its own line. */
const DECLARATION = /#(?:.*[\s;])?engine:\s*(.*)$/;

type Declared = {
  catchUp?: CatchUp;
  step?: Step;
  looksBack?: boolean;
  finishes?: string;
};

function declared(line: string, where: string, problems: string[]): Declared {
  const text = DECLARATION.exec(line)?.[1];
  const found: Declared = {};
  for (const word of text?.trim().split(/\s+/) ?? []) {
    const [key, value] = word.split('=');
    const catchUp = CATCH_UPS.find((name) => name === value);
    const step = STEPS.find((name) => name === value);
    if (key === 'catch-up' && catchUp !== undefined) {
      found.catchUp = catchUp;
    } else if (key === 'step' && step !== undefined) {
      found.step = step;
    } else if (word === 'looks-back') {
      found.looksBack = true;
    } else if (key === 'finishes' && value !== undefined && /^[a-z0-9][a-z0-9/-]*\/$/.test(value)) {
      found.finishes = value;
    } else {
      problems.push(`${where}: "${word}" is not understood after "engine:"`);
    }
  }
  return found;
}

/** The group a scheduled run is in: the text, or the last alternative of an expression. */
function scheduledGroup(group: unknown, file: string): string {
  if (typeof group !== 'string') {
    return file;
  }
  return /\|\|\s*'([^']+)'\s*\}\}$/.exec(group)?.[1] ?? group;
}

/** One workflow file; null when it has no timer. A file that does not parse throws. */
export function readWorkflow(
  file: string,
  text: string,
  problems: string[] = [],
): EngineWorkflow | null {
  const value: unknown = parse(text);
  const on = isMap(value) && isMap(value.on) ? value.on : {};
  if (!isMap(value) || !Array.isArray(on.schedule) || on.schedule.length === 0) {
    const events = isMap(value) ? value.on : null;
    if ('workflow_run' in on || [events].flat().includes('workflow_run')) {
      problems.push(
        `${file}: it follows another workflow and has no timer, so the switch does not cover it; ` +
          'name it in UNCOVERED with the reason, or give it a timer',
      );
    }
    return null;
  }
  const lines = text.split('\n');
  const whole = lines
    .filter((line) => line.startsWith('# engine:'))
    .map((line) => declared(line, file, problems))
    .reduce<Declared>((all, one) => ({ ...all, ...one }), {});
  // The cron lines in the order of the list; a cron spread over lines has no declaration of its own.
  const cronLines = lines.filter(
    (line) => CRON_LINE.test(line) && !line.trimStart().startsWith('#'),
  );
  const timers: Timer[] = [];
  for (const entry of on.schedule as unknown[]) {
    if (!isMap(entry) || typeof entry.cron !== 'string') {
      continue;
    }
    const cron = entry.cron;
    const at = cronLines.findIndex((line) => CRON_LINE.exec(line)?.[2] === cron);
    const own = at < 0 ? {} : declared(cronLines.splice(at, 1)[0] ?? '', file, problems);
    const said = { ...whole, ...own };
    timers.push({
      cron,
      timezone: typeof entry.timezone === 'string' ? entry.timezone : null,
      catchUp: said.catchUp ?? 'once',
      step: said.step ?? 'data',
      looksBack: said.looksBack ?? false,
    });
  }
  const concurrency = isMap(value.concurrency) ? value.concurrency : { group: value.concurrency };
  const dispatch = isMap(on.workflow_dispatch) ? on.workflow_dispatch : {};
  return {
    file,
    timers,
    group: scheduledGroup(concurrency.group, file),
    keepsWaiting: concurrency.queue === 'max',
    takesCatchUp: isMap(dispatch.inputs) && isMap(dispatch.inputs.catch_up),
    finishes: whole.finishes ?? null,
  };
}

/** Every workflow the switch covers, sorted by file. A file that cannot be read throws. */
export async function readEngineWorkflows(repoRoot: string): Promise<ReadWorkflows> {
  const dir = join(repoRoot, '.github', 'workflows');
  const workflows: EngineWorkflow[] = [];
  const problems: string[] = [];
  for (const file of (await readdir(dir)).sort()) {
    if (!/\.ya?ml$/.test(file) || Object.hasOwn(UNCOVERED, file)) {
      continue;
    }
    const workflow = readWorkflow(file, await readFile(join(dir, file), 'utf8'), problems);
    if (workflow !== null) {
      workflows.push(workflow);
    }
  }
  return { workflows, problems };
}
