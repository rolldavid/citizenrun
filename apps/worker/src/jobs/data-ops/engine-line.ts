import type { DataEngine } from '@citizenrun/db';

/** The values of a digest's one line about the data engine; none while it simply runs. */
export function engineValues(engine: DataEngine): Record<string, string | number> {
  const engineSince = engine.changedAt.toISOString().slice(0, 10);
  if (!engine.on) {
    return { engine: 'off', engineSince };
  }
  const report = engine.report;
  return report?.state === 'catching_up'
    ? {
        engine: 'catching_up',
        engineSince,
        engineDone: report.catch_up.done,
        engineTotal: report.catch_up.total,
      }
    : {};
}
