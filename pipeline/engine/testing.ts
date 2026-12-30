// A small GitHub for the valve's tests: it fires the timers of the workflows that are on, late if a
// test wants that, holds the
// runs of a group back as GitHub does, lets them finish, and counts what ran for which timer.
import { nextCronFire } from '@citizenrun/shared';
import { GitHubError } from './github.ts';
import type { GitHub } from './github.ts';
import type { Run } from './plan.ts';
import type { EngineWorkflow } from './workflows.ts';

const MINUTE_MS = 60_000;
/** A cron without a fire in 400 days is asked again after this long. */
const NO_FIRE_MS = 300 * 24 * 60 * MINUTE_MS;

export type FakeRun = {
  id: number;
  file: string;
  event: 'schedule' | 'workflow_dispatch';
  createdAt: Date;
  begunAt: Date | null;
  endedAt: Date | null;
  conclusion: string | null;
  /** The timer it runs for; empty for one started by hand. */
  cron: string;
  /** The time it was due, which GitHub does not tell; null for one that was started. */
  due: Date | null;
  /** The newer run of its group that took its place while it waited. */
  replacedBy: FakeRun | null;
  inputs: Readonly<Record<string, string>>;
};

type Due = { file: string; cron: string; due: Date; at: number };

export class FakeGitHub implements GitHub {
  readonly runs: FakeRun[] = [];
  readonly state = new Map<string, string>();
  /** How long a run of a file takes, in minutes. */
  minutes: (run: FakeRun) => number = () => 30;
  conclusion: (run: FakeRun) => string = () => 'success';
  /** How many minutes after its time a scheduled run is made, if its workflow is on by then. */
  late: (file: string, cron: string, due: Date) => number = () => 0;
  /** Makes a request fail: by its name and the file it is about. */
  refuse: (what: string, file: string) => boolean = () => false;
  /** The status of such an answer. */
  refusal = 500;
  /** Whether a start tells the id of its run. */
  tellsRun = true;
  /** Waiting runs that a newer one of their group replaced. */
  replaced = 0;
  workflows: readonly EngineWorkflow[];
  now: Date;

  constructor(workflows: readonly EngineWorkflow[], now: Date) {
    this.workflows = workflows;
    this.now = now;
    for (const { file } of workflows) {
      this.state.set(file, 'active');
    }
  }

  /** Lets time pass, from one thing that happens to the next. */
  advance(until: Date): void {
    while (this.now < until) {
      const next = Math.min(
        until.getTime(),
        ...this.coming.map(({ at }) => at),
        ...this.open().map((run) => this.endOf(run)),
        ...this.timers().map(({ cron, timezone }) => this.nextFire(cron, timezone)),
      );
      const from = this.now;
      this.now = new Date(Math.max(next, from.getTime()));
      for (const run of this.open()) {
        if (this.endOf(run) <= this.now.getTime()) {
          run.endedAt = this.now;
          run.conclusion = this.conclusion(run);
        }
      }
      for (const { file, cron, timezone } of this.timers()) {
        if (this.nextFire(cron, timezone, from) === this.now.getTime()) {
          const at = this.now.getTime() + this.late(file, cron, this.now) * MINUTE_MS;
          this.coming.push({ file, cron, due: this.now, at });
        }
      }
      const made = this.coming.filter(({ at }) => at <= this.now.getTime());
      this.coming = this.coming.filter(({ at }) => at > this.now.getTime());
      for (const { file, cron, due } of made) {
        if (this.state.get(file) === 'active') {
          this.add(file, 'schedule', cron, {}, due);
        }
      }
      this.begin();
    }
  }

  private coming: Due[] = [];
  private readonly fires = new Map<string, { from: number; at: number }>();

  private timers(): { file: string; cron: string; timezone: string | null }[] {
    return this.workflows.flatMap(({ file, timers }) =>
      timers.map(({ cron, timezone }) => ({ file, cron, timezone })),
    );
  }

  private nextFire(cron: string, timezone: string | null, after = this.now): number {
    const key = `${cron} ${timezone ?? ''}`;
    const known = this.fires.get(key);
    const from = after.getTime();
    if (known !== undefined && known.from <= from && from < known.at) {
      if (known.at !== Infinity || from < known.from + NO_FIRE_MS) {
        return known.at;
      }
    }
    const at = nextCronFire(cron, after, timezone)?.getTime() ?? Infinity;
    this.fires.set(key, { from, at });
    return at;
  }

  private endOf(run: FakeRun): number {
    return run.begunAt === null
      ? Infinity
      : Math.max(run.begunAt.getTime() + this.minutes(run) * MINUTE_MS, this.now.getTime());
  }

  add(
    file: string,
    event: FakeRun['event'],
    cron: string,
    inputs: Readonly<Record<string, string>>,
    due: Date | null = null,
  ): FakeRun {
    const run: FakeRun = {
      id: this.runs.length + 1,
      file,
      event,
      createdAt: this.now,
      begunAt: null,
      endedAt: null,
      conclusion: null,
      cron,
      due,
      replacedBy: null,
      inputs,
    };
    const workflow = this.workflows.find((one) => one.file === file);
    const waiting = this.open().filter(
      (one) => one.begunAt === null && this.group(one) === this.group(run),
    );
    if (workflow?.keepsWaiting !== true) {
      for (const old of waiting) {
        old.endedAt = this.now;
        old.conclusion = 'cancelled';
        old.replacedBy = run;
        this.replaced += 1;
      }
    }
    this.runs.push(run);
    this.begin();
    return run;
  }

  private group(run: FakeRun): string {
    return this.workflows.find((one) => one.file === run.file)?.group ?? run.file;
  }

  // Runs end in about the order they were made in: what is before `ended` has ended.
  private ended = 0;

  private open(): FakeRun[] {
    this.ended = Math.min(this.ended, this.runs.length);
    while (this.ended < this.runs.length && this.runs[this.ended]?.endedAt !== null) {
      this.ended += 1;
    }
    return this.runs.slice(this.ended).filter((run) => run.endedAt === null);
  }

  private begin(): void {
    for (const run of this.open()) {
      if (
        run.begunAt === null &&
        !this.open().some((one) => one.begunAt !== null && this.group(one) === this.group(run))
      ) {
        run.begunAt = this.now;
      }
    }
  }

  private answer<T>(what: string, file: string, value: () => T): Promise<T> {
    return this.refuse(what, file)
      ? Promise.reject(new GitHubError(`${what} ${file}`, this.refusal))
      : Promise.resolve(value());
  }

  private shown(run: FakeRun): Run {
    return {
      id: run.id,
      file: run.file,
      event: run.event,
      createdAt: run.createdAt,
      begun: run.begunAt !== null,
      conclusion: run.conclusion,
    };
  }

  states(): Promise<ReadonlyMap<string, string>> {
    return this.answer('states', '', () => new Map(this.state));
  }

  unfinished(): Promise<readonly Run[]> {
    return this.answer('unfinished', '', () => this.open().map((run) => this.shown(run)));
  }

  recent(file: string, since: Date): Promise<readonly Run[]> {
    return this.answer('recent', file, () =>
      this.runs
        .filter((run) => run.file === file && run.createdAt >= since)
        .map((run) => this.shown(run)),
    );
  }

  run(id: number): Promise<Run | null> {
    return this.answer('run', '', () => {
      const run = this.runs.find((one) => one.id === id);
      return run === undefined ? null : this.shown(run);
    });
  }

  enable(file: string): Promise<void> {
    return this.answer('enable', file, () => {
      this.state.set(file, 'active');
    });
  }

  disable(file: string): Promise<void> {
    return this.answer('disable', file, () => {
      this.state.set(file, 'disabled_manually');
    });
  }

  cancel(id: number): Promise<void> {
    return this.answer('cancel', '', () => {
      const run = this.runs.find((one) => one.id === id);
      if (run !== undefined && run.endedAt === null) {
        run.endedAt = this.now;
        run.conclusion = 'cancelled';
      }
    });
  }

  start(file: string, inputs: Readonly<Record<string, string>>): Promise<number | null> {
    if (this.state.get(file) !== 'active') {
      return Promise.reject(new GitHubError(`start ${file}`, 422));
    }
    return this.answer('start', file, () => {
      const run = this.add(file, 'workflow_dispatch', inputs.catch_up ?? '', inputs);
      return this.tellsRun ? run.id : null;
    });
  }
}
