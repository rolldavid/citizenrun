import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from '../../lib/paths.ts';
import { MAX_QUEUE, simulateGroups } from './queue.ts';
import type { QueueEvent } from './queue.ts';
import { workflowFacts } from './workflow-facts.ts';
import type { QueueMode } from './workflow-facts.ts';

const RESULTS = workflowFacts(
  'pipeline-results.yml',
  readFileSync(join(repoRoot(), '.github', 'workflows', 'pipeline-results.yml'), 'utf8'),
);

/** The state group a results or history job of pipeline-results.yml holds, as the file sets it. */
function stateGroup(
  job: 'results' | 'history',
  state: string,
): { group: string; queue: QueueMode } {
  const group = RESULTS.find((entry) => entry.job === job)?.jobGroup;
  if (group === null || group === undefined) throw new Error(`${job} holds no group`);
  return { group: group.name.replace('<ST>', state), queue: group.queue };
}

function enqueue(id: string, at: { group: string; queue: QueueMode }): QueueEvent {
  return { kind: 'enqueue', id, group: at.group, queue: at.queue };
}

describe('the state groups of pipeline-results.yml', () => {
  it('a waiting history job is not cancelled when the next live job for its state arrives', () => {
    const live = stateGroup('results', 'WA');
    const history = stateGroup('history', 'WA');
    expect(live).toEqual(history);
    const trace = simulateGroups([
      enqueue('live-1', live),
      enqueue('history', history),
      enqueue('live-2', live),
      { kind: 'finish', id: 'live-1' },
      { kind: 'finish', id: 'history' },
    ]);
    expect(trace.cancelled).toEqual([]);
    expect(trace.started).toEqual(['live-1', 'history', 'live-2']);
    expect(trace.groups['pipeline-results-state-WA']).toEqual({ running: 'live-2', waiting: [] });
  });

  it('with the default single queue the same arrivals would lose the history job', () => {
    const single = { group: 'pipeline-results-state-WA', queue: 'single' as const };
    const trace = simulateGroups([
      enqueue('live-1', single),
      enqueue('history', single),
      enqueue('live-2', single),
      { kind: 'finish', id: 'live-1' },
    ]);
    expect(trace.cancelled).toEqual([{ id: 'history', by: 'live-2' }]);
    expect(trace.started).toEqual(['live-1', 'live-2']);
  });

  it('live and history on one state never run at once, and other states do not wait', () => {
    const trace = simulateGroups([
      enqueue('history-WA', stateGroup('history', 'WA')),
      enqueue('live-WA', stateGroup('results', 'WA')),
      enqueue('live-OR', stateGroup('results', 'OR')),
    ]);
    expect(trace.started).toEqual(['history-WA', 'live-OR']);
    expect(trace.groups['pipeline-results-state-WA']).toEqual({
      running: 'history-WA',
      waiting: ['live-WA'],
    });
  });

  it('a full queue cancels only the arrival, never one that waits', () => {
    const group = { group: 'g', queue: 'max' as const };
    const events: QueueEvent[] = [enqueue('first', group)];
    for (let i = 0; i <= MAX_QUEUE; i += 1) events.push(enqueue(`w${String(i)}`, group));
    const trace = simulateGroups(events);
    expect(trace.cancelled).toEqual([{ id: `w${String(MAX_QUEUE)}`, by: `w${String(MAX_QUEUE)}` }]);
    expect(trace.groups['g']?.waiting).toHaveLength(MAX_QUEUE);
  });

  it('refuses to finish an entry that is not in progress', () => {
    expect(() => simulateGroups([{ kind: 'finish', id: 'nothing' }])).toThrow('not in progress');
  });
});

describe('the run group of pipeline-results.yml', () => {
  it('keeps one waiting run: a dispatch waiting behind a run is replaced by the next schedule', () => {
    const plan = RESULTS.find((entry) => entry.job === 'plan');
    expect(plan?.runGroup.name).toBe('pipeline-results');
    // The workflow's own group has the default queue, so the admission never sends a dispatch to
    // a group that already holds a run (admission.test.ts, run_group_busy).
    const group = { group: 'pipeline-results', queue: 'single' as const };
    const trace = simulateGroups([
      enqueue('schedule-14', group),
      enqueue('dispatch-all', group),
      enqueue('schedule-15', group),
    ]);
    expect(trace.cancelled).toEqual([{ id: 'dispatch-all', by: 'schedule-15' }]);
  });
});
