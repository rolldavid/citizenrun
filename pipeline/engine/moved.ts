// The workflow files change while the engine is off and while it catches up: a timer gets another
// time, a file another name, one workflow becomes two. What the valve remembers names timers by file
// and cron, so each look first compares the files with how it saw them last, and what is remembered
// goes along. A timer is only taken for another one when there is no second possibility; what was
// missed for one that cannot be found keeps its old name, and `settle` says that it is lost.
import { dueTimes } from './due.ts';
import type { TimerId } from './due.ts';
import { isOpen, isPart, itemOf, merge, rhythmOf, sameTimer } from './plan.ts';
import type { Item, KnownFile, TurnedOff, ValveState } from './plan.ts';
import type { EngineWorkflow, Timer } from './workflows.ts';

type KnownTimer = KnownFile['timers'][number];
/** Where a timer is now. */
type Place = { readonly file: string; readonly timer: Timer };

const pictureOf = ({ file, timers }: EngineWorkflow): KnownFile => ({
  file,
  timers: timers.map(({ cron, timezone, step, catchUp }) => ({
    cron,
    timezone,
    step,
    catch_up: catchUp,
  })),
});

/** The files as the valve saw them last; of a memory without them, those it turned off. */
function lastSeen(state: ValveState): {
  readonly files: readonly KnownFile[];
  readonly all: boolean;
} {
  if (state.known.length > 0) {
    return { files: state.known, all: true };
  }
  return {
    files: state.turned_off.map(({ file, timers }) => ({
      file,
      timers: timers.map(({ cron, timezone }) => ({
        cron,
        timezone,
        step: null,
        catch_up: 'once',
      })),
    })),
    all: false,
  };
}

/** The files that are no longer among the workflows with a timer. */
export function goneFiles(state: ValveState, workflows: readonly EngineWorkflow[]): string[] {
  return lastSeen(state)
    .files.map(({ file }) => file)
    .filter((file) => !workflows.some((one) => one.file === file));
}

class Moves {
  private readonly places = new Map<string, readonly Place[]>();
  private readonly renamed = new Map<string, string>();
  private readonly now: Date;
  private readonly workflows: readonly EngineWorkflow[];

  constructor(state: ValveState, workflows: readonly EngineWorkflow[], now: Date) {
    this.now = now;
    this.workflows = workflows;
    const { files, all } = lastSeen(state);
    const before = new Set(files.map(({ file }) => file));
    const added = workflows.filter(({ file }) => !before.has(file));
    for (const old of files) {
      const here = workflows.find(({ file }) => file === old.file);
      // A new file with a timer of the old one is the old one under a new name, or a part of it.
      const parts = added.filter(
        ({ timers }) =>
          (all || here === undefined) &&
          timers.some((timer) => old.timers.some((one) => sameTimer(one, timer))),
      );
      const now = here === undefined ? parts : [here, ...parts];
      const [first, second] = parts;
      if (here === undefined && first !== undefined && second === undefined) {
        this.renamed.set(old.file, first.file);
      }
      this.match(old, now, files);
    }
  }

  private match(old: KnownFile, now: readonly EngineWorkflow[], files: readonly KnownFile[]): void {
    const left: { timer: KnownTimer; index: number }[] = [];
    old.timers.forEach((timer, index) => {
      const same = now.flatMap(({ file, timers }) =>
        timers.filter((one) => sameTimer(one, timer)).map((one) => ({ file, timer: one })),
      );
      this.places.set(this.key(old.file, timer), same);
      if (same.length === 0) {
        left.push({ timer, index });
      }
    });
    // What is new in these files, and of a new file not what it has from another old one.
    const fresh = now.flatMap(({ file, timers }) =>
      timers
        .map((timer, index) => ({ file, timer, index }))
        .filter(({ timer }) => !old.timers.some((one) => sameTimer(one, timer)))
        .filter(
          ({ timer }) =>
            file === old.file ||
            !files.some((other) => other.timers.some((one) => sameTimer(one, timer))),
        ),
    );
    const step = (a: KnownTimer, b: Timer): boolean => a.step === null || a.step === b.step;
    const alike = (a: KnownTimer, b: Timer): boolean =>
      step(a, b) && rhythmOf(a, this.now) === rhythmOf(b, this.now);
    const taken = new Set<Timer>();
    const give = (timer: KnownTimer, place: Place): void => {
      this.places.set(this.key(old.file, timer), [{ file: place.file, timer: place.timer }]);
      taken.add(place.timer);
    };
    const open: typeof left = [];
    for (const one of left) {
      const found = fresh.filter(({ timer }) => alike(one.timer, timer));
      const [only] = found;
      const rivals = left.filter(({ timer }) => only !== undefined && alike(timer, only.timer));
      if (only !== undefined && found.length === 1 && rivals.length === 1) {
        give(one.timer, only);
      } else {
        open.push(one);
      }
    }
    // Edited where it stands, while the list is as long as it was.
    const here =
      now.find(({ file }) => file === old.file) ?? (now.length === 1 ? now[0] : undefined);
    for (const { timer, index } of open) {
      const place = fresh.find((one) => one.file === here?.file && one.index === index);
      if (
        here?.timers.length === old.timers.length &&
        place !== undefined &&
        !taken.has(place.timer) &&
        step(timer, place.timer)
      ) {
        give(timer, place);
      }
    }
  }

  private key(file: string, { cron, timezone }: TimerId): string {
    return `${file} ${cron} ${timezone ?? ''}`;
  }

  /** Where a timer is now: in one place, in several after a split, or nowhere. */
  of(file: string, timer: TimerId): readonly Place[] {
    const found = this.places.get(this.key(file, timer));
    if (found !== undefined) {
      return found;
    }
    // Not in the picture, which a valve that did not know it may have left behind: as the files say.
    const here = this.workflows.find((one) => one.file === file)?.timers ?? [];
    return here.filter((one) => sameTimer(one, timer)).map((one) => ({ file, timer: one }));
  }

  /** The new name of a file, when there is one. */
  nameOf(file: string): string {
    return this.renamed.get(file) ?? file;
  }
}

/** An item under the timer it has now. Of `each`, the times it still has to run for stay as they were. */
function moved(item: Item, { file, timer }: Place): Item[] {
  const { cron, timezone } = timer;
  const under = { file, cron, timezone };
  // A single time stays what it is, also one from before an earlier move.
  if (item.mode !== 'each' || sameTimer(item, timer) || item.missed_since === item.until) {
    return [{ ...item, ...under }];
  }
  const times = dueTimes(item, Date.parse(item.missed_since) - 1, Date.parse(item.until));
  return times.map((at, index) => {
    const time = new Date(at).toISOString();
    const rest: Partial<Item> = {
      state: 'waiting',
      run_id: null,
      tries: 0,
      refusals: 0,
      failures: 0,
    };
    return {
      ...item,
      ...under,
      ...(index === 0 ? {} : rest),
      missed_since: time,
      until: time,
      missed: 1,
    };
  });
}

function movedQueue(queue: readonly Item[], moves: Moves): Item[] {
  return queue.reduce<Item[]>((all, item) => {
    if (!isOpen(item)) {
      return [...all, item];
    }
    const places = isPart(item) ? [] : moves.of(item.file, item);
    const [first] = places;
    let next: Item[];
    if (isPart(item)) {
      next = [{ ...item, file: moves.nameOf(item.file) }];
    } else if (first === undefined) {
      next = [item];
    } else if (item.state === 'waiting') {
      next = places.flatMap((place) => moved(item, place));
    } else {
      // It runs already, for all of what the timer did. A start without an answer is looked up by
      // the name of the file.
      next = item.state === 'starting' && first.file !== item.file ? [item] : moved(item, first);
    }
    return next.reduce<Item[]>(
      (list, one) => (one.state === 'waiting' && !isPart(one) ? merge(list, one) : [...list, one]),
      all,
    );
  }, []);
}

/**
 * The state after the workflow files changed: each timer that was turned off, waits, or had a run
 * cancelled is known by where it is now. What a moved timer missed until now is queued at once,
 * for its new times say nothing about that.
 */
export function followFiles(
  state: ValveState,
  workflows: readonly EngineWorkflow[],
  at: Date,
): ValveState {
  const known = workflows.map(pictureOf);
  const known_at = at.toISOString();
  if (JSON.stringify(known) === JSON.stringify(state.known)) {
    return { ...state, known_at };
  }
  const moves = new Moves(state, workflows, at);
  const now = at.toISOString();
  // When exactly the files changed is not known: a new time counts from the last look on.
  const newSince = (gap: string): string => {
    const seenAt = state.known_at ?? now;
    return seenAt > gap ? seenAt : gap;
  };
  let queue = movedQueue(state.queue, moves);
  const seen = lastSeen(state).files;
  const kindOf = (file: string, timer: TimerId): string | undefined =>
    seen.find((one) => one.file === file)?.timers.find((one) => sameTimer(one, timer))?.catch_up;

  const since = new Map<string, { file: string; timer: Timer; since: string }[]>();
  const stay = new Map<string, TurnedOff>();
  for (const entry of state.turned_off) {
    // Its file may be there without a timer: then it is still the valve that turns it on again.
    stay.set(entry.file, stay.get(entry.file) ?? entry);
    for (const old of entry.timers) {
      const places = moves.of(entry.file, old);
      const times = dueTimes(old, Date.parse(old.since), at.getTime());
      const [firstTime] = times;
      if (places.length === 0 && firstTime !== undefined && kindOf(entry.file, old) !== 'none') {
        queue = merge(queue, itemOf(entry.file, old, 'once', times, now));
      }
      for (const { file, timer } of places) {
        const same = sameTimer(old, timer);
        if (!same && firstTime !== undefined && timer.catchUp !== 'none') {
          for (const row of timer.catchUp === 'each' ? times.map((time) => [time]) : [times]) {
            const { cron, timezone } = timer;
            queue = merge(queue, {
              ...itemOf(entry.file, old, timer.catchUp, row, now),
              file,
              cron,
              timezone,
            });
          }
        }
        stay.set(file, stay.get(file) ?? { file, since: entry.since, timers: [] });
        since.set(file, [
          ...(since.get(file) ?? []),
          { file, timer, since: same ? old.since : newSince(old.since) },
        ]);
      }
    }
  }
  const turnedOff = [...stay.values()].map((entry) => ({
    ...entry,
    timers: (workflows.find(({ file }) => file === entry.file)?.timers ?? []).map((timer) => {
      const from = (since.get(entry.file) ?? [])
        .filter((one) => sameTimer(one.timer, timer))
        .map((one) => one.since)
        .sort();
      const old = entry.timers.find((one) => sameTimer(one, timer));
      // A timer that is new has no gap before that.
      return {
        ...old,
        cron: timer.cron,
        timezone: timer.timezone,
        since: from[0] ?? newSince(entry.since),
      };
    }),
  }));

  const cancelled = state.cancelled.flatMap((note) => {
    const old = seen
      .find(({ file }) => file === note.file)
      ?.timers.find(({ cron }) => cron === note.cron);
    const places = old === undefined ? [] : moves.of(note.file, old);
    return places.length > 0
      ? places.map(({ file, timer }) => ({ ...note, file, cron: timer.cron }))
      : old?.catch_up === 'none'
        ? []
        : [note];
  });
  return { ...state, known, known_at, queue, turned_off: turnedOff, cancelled };
}
