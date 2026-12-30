// A small GitHub for the valve's tests: it fires the timers of the workflows that are on, holds the
// runs of a group back as GitHub does, lets them finish, and counts what ran for which timer.
import { cronFiresBetween } from '@citizenrun/shared';
import { GitHubError } from './github.ts';
import type { GitHub } from './github.ts';
import type { Run } from './plan.ts';
import type { EngineWorkflow } from './workflows.ts';

const MINUTE_MS = 60_000;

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
  inputs: Readonly<Record<string, string>>;
};

export class FakeGitHub implements GitHub {
  readonly runs: FakeRun[] = [];
  readonly state = new Map<string, string>();
  /** How long a run of a file takes, in minutes. */
  minutes: (run: FakeRun) => number = () => 30;
  conclusion: (run: FakeRun) => string = () => 'success';
  /** Makes a request fail: by its name and the file it is about. */
  refuse: (what: string, file: string) => boolean = () => false;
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

  /** Lets time pass, minute by minute. */
  advance(until: Date): void {
    while (this.now < until) {
      const from = this.now;
      this.now = new Date(from.getTime() + MINUTE_MS);
      for (const run of this.runs) {
        const minutes = this.minutes(run);
        if (
          run.begunAt !== null &&
          run.endedAt === null &&
          this.now.getTime() - run.begunAt.getTime() >= minutes * MINUTE_MS
        ) {
          run.endedAt = this.now;
          run.conclusion = this.conclusion(run);
        }
      }
      for (const { file, timers } of this.workflows) {
        for (const { cron, timezone } of timers) {
          if (
            this.state.get(file) === 'active' &&
            cronFiresBetween(cron, from, this.now, timezone).count > 0
          ) {
            this.add(file, 'schedule', cron, {});
          }
        }
      }
      this.begin();
    }
  }

  add(
    file: string,
    event: FakeRun['event'],
    cron: string,
    inputs: Readonly<Record<string, string>>,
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

  private open(): FakeRun[] {
    return this.runs.filter((run) => run.endedAt === null);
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
      ? Promise.reject(new GitHubError(`${what} ${file}`, 500))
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
