import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { withoutTwins } from '../pipeline/engine/twins.ts';
import { repoRoot } from './lib/repo-root.ts';

const RECORDS = '.github/workflows/pipeline-records.yml';
const DAILY = '.github/workflows/pipeline-records-daily.yml';
const AI_SUBMIT = '.github/workflows/pipeline-ai-submit.yml';
const AI_COLLECT = '.github/workflows/pipeline-ai-collect.yml';
const MONEY = '.github/workflows/pipeline-money.yml';
const STAGING_READY = "vars.RAILWAY_STAGING_READY == 'true'";
const PRODUCTION_READY = "vars.RAILWAY_PRODUCTION_READY == 'true'";
const ARTIFACT_DIR = '"$RUNNER_TEMP/records-artifact"';
const PRIVATE_PREFIX = /(^|[/\s'"])(raw|funding-private|notices-private)\//;

type YamlMap = Record<string, unknown>;

function isMap(value: unknown): value is YamlMap {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asMap(value: unknown, what: string): YamlMap {
  if (!isMap(value)) {
    throw new Error(`${what} is not a map`);
  }
  return value;
}

function text(file: string): string {
  return withoutTwins(readFileSync(join(repoRoot(), file), 'utf8'));
}

/** Parsed as YAML 1.2, as scripts/check-workflows.ts reads it, so the key `on` stays a string. */
function workflow(file: string): YamlMap {
  return asMap(parse(text(file)) as unknown, file);
}

function jobs(file: string): Record<string, YamlMap> {
  const entries = Object.entries(asMap(workflow(file).jobs, `${file} jobs`));
  return Object.fromEntries(entries.map(([id, job]) => [id, asMap(job, `${file} job ${id}`)]));
}

function job(file: string, id: string): YamlMap {
  const found = jobs(file)[id];
  if (found === undefined) {
    throw new Error(`${file} has no job ${id}`);
  }
  return found;
}

function steps(value: YamlMap): YamlMap[] {
  return Array.isArray(value.steps) ? value.steps.filter(isMap) : [];
}

function condition(value: YamlMap): string {
  return typeof value.if === 'string' ? value.if : '';
}

function runOf(step: YamlMap): string {
  return typeof step.run === 'string' ? step.run : '';
}

function usesAction(step: YamlMap, action: string): boolean {
  return typeof step.uses === 'string' && step.uses.startsWith(`${action}@`);
}

function withOf(step: YamlMap): YamlMap {
  return isMap(step.with) ? step.with : {};
}

function crons(file: string): string[] {
  const on = asMap(workflow(file).on, `${file} on`);
  const schedule = Array.isArray(on.schedule) ? on.schedule : [];
  return schedule.map((entry) => String(asMap(entry, 'schedule entry').cron));
}

function dispatchInputs(file: string): YamlMap {
  const on = asMap(workflow(file).on, `${file} on`);
  return asMap(asMap(on.workflow_dispatch, 'workflow_dispatch').inputs, 'inputs');
}

const BOTH = [RECORDS, MONEY] as const;
const LOCAL_DAILY = "github.event.schedule == '29 9 * * *'";
const MINUTES_DAILY = "github.event.schedule == '17 16 * * *'";
const CATALOG_MONTHLY = "github.event.schedule == '41 9 3 * *'";
const dispatchOf = (command: string): string =>
  `(github.event_name == 'workflow_dispatch' && inputs.command == '${command}')`;
const PULLED = "needs.reports-pull.result == 'success'";
const DISPATCH_BODY_PATTERN =
  '^(us-house|us-senate|[a-z]{2}-[a-z]+(-[a-z]+)*|legistar:[a-z0-9]+(-[a-z0-9]+)*)$';

describe('pipeline-records workflow', () => {
  it('the records workflow has exactly the eight crons and workflow_dispatch, and no push trigger', () => {
    const on = asMap(workflow(RECORDS).on, 'on');
    expect(Object.keys(on).sort()).toEqual(['schedule', 'workflow_dispatch']);
    expect(crons(RECORDS)).toEqual([
      '11 7 * * *',
      '19 8 * * 3',
      '47 16 * * *',
      '17 6 * * *',
      '29 9 * * *',
      '17 10 * * *',
      '17 16 * * *',
      '41 9 3 * *',
    ]);
    expect(on.push).toBeUndefined();
    // One run of the group at a time, and a waiting run keeps its place: a newer schedule or
    // dispatch queues behind it instead of replacing it. The daily records workflow shares the
    // group and its queue.
    expect(workflow(RECORDS).concurrency).toEqual({
      group: 'pipeline-records',
      'cancel-in-progress': false,
      queue: 'max',
    });
    expect(workflow(DAILY).concurrency).toEqual(workflow(RECORDS).concurrency);
    expect(workflow(RECORDS).permissions).toEqual({ contents: 'read' });
  });

  it("every job that declares staging carries vars.RAILWAY_STAGING_READY == 'true' and every production job vars.RAILWAY_PRODUCTION_READY == 'true'", () => {
    for (const file of BOTH) {
      for (const [id, value] of Object.entries(jobs(file))) {
        const environment = value.environment;
        const guard = condition(value);
        if (environment === 'staging') {
          expect(guard, `${file} ${id}`).toContain(STAGING_READY);
          expect(guard, `${file} ${id}`).not.toContain(PRODUCTION_READY);
        } else if (environment === 'production') {
          expect(guard, `${file} ${id}`).toContain(PRODUCTION_READY);
          expect(guard, `${file} ${id}`).not.toContain(STAGING_READY);
        } else {
          // Only a notice-list job takes its Environment from the dispatch.
          expect(id, `${file} ${id} declares ${String(environment)}`).toBe('notice-list');
          expect(environment).toBe('${{ inputs.environment }}');
        }
      }
    }
    for (const id of ['reports-pull', 'promote']) {
      expect(job(RECORDS, id).environment).toBe('production');
    }
    for (const id of [
      'congress',
      'congress-build',
      'states-plan',
      'states-ingest',
      'states-build',
      'weekly-words',
      'weekly-words-states',
      'documents-plan',
      'documents',
      'documents-bundle',
      'executive-checks',
      'local',
      'minutes',
      'socrata-catalog',
      'committees',
      'dispatch',
    ]) {
      expect(job(RECORDS, id).environment, id).toBe('staging');
    }
  });

  it('jobs that need a job that may be skipped start their condition with !cancelled()', () => {
    for (const id of [
      'congress-build',
      'states-build',
      'weekly-words',
      'weekly-words-states',
      'documents-bundle',
      'executive-checks',
      'local',
      'minutes',
      'promote',
    ]) {
      expect(condition(job(RECORDS, id)), id).toMatch(/^\$\{\{\s*!cancelled\(\)\s*&&/);
    }
    // In both workflows, a job that waits on reports-pull (skipped until production exists).
    for (const file of BOTH) {
      for (const [id, value] of Object.entries(jobs(file))) {
        const needs = [value.needs].flat();
        if (needs.includes('reports-pull')) {
          expect(condition(value), `${file} ${id}`).toMatch(/^\$\{\{\s*!cancelled\(\)\s*&&/);
          expect(condition(value), `${file} ${id}`).toContain(
            "needs.reports-pull.result != 'failure'",
          );
        }
      }
    }
    expect(job(RECORDS, 'congress-build').needs).toEqual(['congress', 'reports-pull']);
    expect(job(RECORDS, 'states-build').needs).toEqual([
      'states-plan',
      'states-ingest',
      'reports-pull',
    ]);
    expect(job(RECORDS, 'promote').needs).toEqual([
      'congress-build',
      'states-build',
      'documents-bundle',
      'executive-checks',
      'local',
      'minutes',
    ]);
  });

  it('the states matrix runs at most five at a time and does not fail fast', () => {
    const ingest = job(RECORDS, 'states-ingest');
    const strategy = asMap(ingest.strategy, 'strategy');
    expect(strategy['max-parallel']).toBe(5);
    expect(strategy['fail-fast']).toBe(false);
    expect(asMap(strategy.matrix, 'matrix').state).toBe(
      '${{ fromJSON(needs.states-plan.outputs.states) }}',
    );
    expect(condition(ingest)).toContain("needs.states-plan.outputs.new == 'true'");
    const ingestRun = steps(ingest).find((step) => runOf(step).includes('records-openstates'));
    expect(runOf(ingestRun ?? {})).toContain(
      'pnpm run pipeline records-openstates --state "$STATE"',
    );
    expect(runOf(ingestRun ?? {})).toContain("'^[A-Z]{2}$'");
    expect(asMap(ingestRun?.env, 'env').STATE).toBe('${{ matrix.state }}');
    // The plan's two output lines reach $GITHUB_OUTPUT, the logger's lines do not.
    const plan = steps(job(RECORDS, 'states-plan')).find((step) => step.id === 'plan');
    expect(asMap(plan?.env, 'env').SCOPE).toBe('${{ inputs.scope }}');
    expect(runOf(plan ?? {})).toContain('pnpm -s run pipeline records-dump-check "${args[@]}"');
    expect(runOf(plan ?? {})).toContain('>> "$GITHUB_OUTPUT"');
  });

  it('the notice-list jobs run only on a dispatch of their command, declare the Environment their input names, and upload no artifact', () => {
    const cases = [
      { file: RECORDS, command: 'records-notice-list', run: 'records-notice-list --body "$BODY"' },
      { file: MONEY, command: 'money-notice-list', run: 'pnpm run pipeline money-notice-list' },
    ];
    for (const { file, command, run } of cases) {
      const notice = job(file, 'notice-list');
      expect(notice.environment, file).toBe('${{ inputs.environment }}');
      expect(condition(notice), file).toBe(
        `\${{ github.event_name == 'workflow_dispatch' && inputs.command == '${command}' && ((inputs.environment == 'staging' && ${STAGING_READY}) || (inputs.environment == 'production' && ${PRODUCTION_READY})) }}`,
      );
      expect(steps(notice).some((step) => usesAction(step, 'actions/upload-artifact'))).toBe(false);
      expect(
        steps(notice).some((step) => runOf(step).includes(run)),
        file,
      ).toBe(true);
      // No other job runs the command.
      for (const [id, value] of Object.entries(jobs(file))) {
        if (id !== 'notice-list') {
          expect(JSON.stringify(steps(value)), `${file} ${id}`).not.toContain(command);
        }
      }
      if (file === RECORDS)
        expect(condition(job(file, 'dispatch')), file).not.toContain(`'${command}'`);
      else
        expect(condition(job(file, 'dispatch')), file).toContain(`inputs.command != '${command}'`);
      const input = asMap(dispatchInputs(file).environment, 'environment input');
      expect(input).toMatchObject({
        type: 'choice',
        options: ['staging', 'production'],
        default: 'staging',
      });
    }
    const body = steps(job(RECORDS, 'notice-list')).find((step) => runOf(step).includes('--body'));
    expect(asMap(body?.env, 'env').BODY).toBe('${{ inputs.body }}');
  });

  it('no step uploads bundles, exports, or paths under raw/, funding-private/ or notices-private/', () => {
    const allowed = new Set([
      // A changed documents scope's mark: a file named by the scope's code, holding that code.
      '${{ runner.temp }}/documents-changed',
    ]);
    let uploads = 0;
    for (const file of [...BOTH, DAILY]) {
      for (const value of Object.values(jobs(file))) {
        for (const step of steps(value)) {
          if (!usesAction(step, 'actions/upload-artifact')) {
            continue;
          }
          uploads += 1;
          const path = String(withOf(step).path);
          expect(path).not.toMatch(PRIVATE_PREFIX);
          expect(allowed.has(path), `${file} uploads ${path}`).toBe(true);
        }
      }
    }
    expect(uploads).toBe(1);
  });

  it('no run script interpolates an input', () => {
    for (const file of BOTH) {
      for (const [id, value] of Object.entries(jobs(file))) {
        for (const step of steps(value)) {
          const run = runOf(step);
          expect(run, `${file} ${id}`).not.toMatch(/\$\{\{[^}]*\binputs\./);
          expect(run, `${file} ${id}`).not.toMatch(/\$\{\{[^}]*github\.event\.inputs/);
        }
      }
    }
    // The records workflow puts no expression in a script at all.
    for (const [id, value] of Object.entries(jobs(RECORDS))) {
      for (const step of steps(value)) {
        expect(runOf(step), id).not.toContain('${{');
      }
    }
  });

  it('every job has timeout-minutes of at most 360', () => {
    for (const file of BOTH) {
      for (const [id, value] of Object.entries(jobs(file))) {
        const timeout = value['timeout-minutes'];
        expect(Number.isInteger(timeout), `${file} ${id}`).toBe(true);
        expect(timeout as number, `${file} ${id}`).toBeGreaterThan(0);
        expect(timeout as number, `${file} ${id}`).toBeLessThanOrEqual(360);
        expect(value['runs-on'], `${file} ${id}`).toBe('ubuntu-24.04');
      }
    }
    expect(job(RECORDS, 'reports-pull')['timeout-minutes']).toBe(15);
    expect(job(RECORDS, 'states-ingest')['timeout-minutes']).toBe(360);
    expect(job(RECORDS, 'promote')['timeout-minutes']).toBe(30);
  });

  it("the money workflow's dispatch job excludes money-notice-list and its other jobs are unchanged", () => {
    expect(Object.keys(jobs(MONEY))).toEqual([
      'reports-pull',
      'weekly',
      'daily',
      'lobbying',
      'categories',
      'state-daily',
      'state-due',
      'own-spending',
      'dispatch',
      'hand-off',
      'notice-list',
      'promote',
    ]);
    expect(crons(MONEY)).toEqual([
      '37 10 * * 1',
      '47 10 * * *',
      '37 11 * * *',
      '41 12 2 1,4,7,10 *',
      '07 13 * * *',
      '17 12 * * *',
      '47 */6 * * *',
      '27 13 * * *',
    ]);
    const command = asMap(dispatchInputs(MONEY).command, 'command input');
    expect(command.options).toEqual([
      'money-conduits',
      'money-raw --backfill',
      'money-notice-list',
      'chain',
      'money-bulk',
      'money-links',
      'money-raw',
      'money-build',
      'money-bundle',
      'money-state',
      'money-lobbying',
      'money-categories --bulk',
      'money-categories --build',
    ]);
    expect(Object.keys(dispatchInputs(MONEY))).toEqual([
      'command',
      'environment',
      'from',
      'committee',
      'dry_run',
      'state',
    ]);
    const dispatch = job(MONEY, 'dispatch');
    expect(condition(dispatch)).toBe(
      `\${{ github.event_name == 'workflow_dispatch' && ${STAGING_READY} && inputs.command != 'money-notice-list' }}`,
    );
    // Its in-step allow-list keeps its earlier values and gains no notice list.
    const script = steps(dispatch).map(runOf).join('\n');
    const allowList = [...script.matchAll(/^\s*'([^']+)'\)/gm)].map((match) => match[1]);
    expect(allowList).toEqual([
      'money-conduits',
      'money-bulk',
      'money-links',
      'money-raw',
      'money-raw --backfill',
      'money-build',
      'money-bundle',
      'money-state',
      'money-lobbying',
      'money-categories --bulk',
      'money-categories --build',
    ]);
    expect(script).not.toContain('money-notice-list');
  });

  it('reserves the full bundle heap on every records publisher, including manual dispatch', () => {
    for (const file of [RECORDS, DAILY]) {
      for (const [id, value] of Object.entries(jobs(file))) {
        const publishes = steps(value).some((step) => runOf(step).includes('records-bundle'));
        const env = asMap(value.env, `${id} env`);
        expect(env.NODE_OPTIONS, `${file} ${id}`).toBe(
          publishes ? '--max-old-space-size=12288' : undefined,
        );
      }
    }
  });

  it('the records workflow names no AI key', () => {
    const source = text(RECORDS);
    expect(source).not.toContain('ANTHROPIC_API_KEY');
    expect(source).not.toContain('AI_LABELS_BUDGET_USD');
    expect(source).not.toContain('FEC_API_KEY');
    const browserJobs = new Set(['weekly-words', 'weekly-words-states', 'documents', 'dispatch']);
    for (const [id, value] of Object.entries(jobs(RECORDS))) {
      const env = asMap(value.env, `${id} env`);
      const expected = [
        'DATA_ACCESS_KEY_ID',
        'DATA_BUCKET',
        'DATA_ENDPOINT',
        'DATA_REGION',
        'DATA_SECRET_ACCESS_KEY',
        'PIPELINE_HOST_DAILY_CAP',
        'PIPELINE_RUN_ID',
        ...(browserJobs.has(id) ? ['PIPELINE_BROWSER'] : []),
        ...(steps(value).some((step) => runOf(step).includes('records-bundle'))
          ? ['NODE_OPTIONS']
          : []),
      ].sort();
      expect(Object.keys(env).sort(), id).toEqual(expected);
      expect(env.PIPELINE_RUN_ID).toBe('${{ github.run_id }}-${{ github.run_attempt }}');
    }
  });

  it('the bundle jobs output their version without uploading artifacts, and promote packs from home and promotes to production', () => {
    for (const id of [
      'congress-build',
      'states-build',
      'documents-bundle',
      'executive-checks',
      'local',
      'minutes',
    ]) {
      const value = job(RECORDS, id);
      const list = steps(value);
      const bundle = list.findIndex((step) => runOf(step).includes('records-bundle'));
      expect(runOf(list[bundle] ?? {}), id).toBe(
        `pnpm run pipeline records-bundle --exports-dir "$RUNNER_TEMP/records-exports" --artifact-dir ${ARTIFACT_DIR}`,
      );
      const published = list.findIndex((step) => step.id === 'published');
      expect(published, id).toBeGreaterThan(bundle);
      const read = runOf(list[published] ?? {});
      expect(read).toContain('f="$RUNNER_TEMP/records-artifact/promote.json"');
      expect(read).toContain(
        'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).version',
      );
      expect(read).toContain("'^[0-9]{8}T[0-9]{6}Z-records$'");
      expect(read).toContain('echo "version=" >> "$GITHUB_OUTPUT"');
      expect(
        list.some((step) => usesAction(step, 'actions/upload-artifact')),
        id,
      ).toBe(false);
      expect(asMap(value.outputs, 'outputs').version).toBe(
        '${{ steps.published.outputs.version }}',
      );
    }
    const pullSteps = steps(job(RECORDS, 'reports-pull'));
    expect(pullSteps.some((step) => usesAction(step, 'actions/upload-artifact'))).toBe(false);
    const pushStep = pullSteps.find((step) => runOf(step).includes('money-exports push')) ?? {};
    expect(runOf(pushStep)).toBe(
      'pnpm run pipeline money-exports push --from "$RUNNER_TEMP/records-exports"',
    );
    expect(asMap(pushStep.env, 'push env')).toEqual({
      DATA_BUCKET: '${{ vars.HOME_DATA_BUCKET }}',
      DATA_ENDPOINT: '${{ vars.HOME_DATA_ENDPOINT }}',
      DATA_REGION: '${{ vars.HOME_DATA_REGION }}',
      DATA_ACCESS_KEY_ID: '${{ secrets.HOME_DATA_ACCESS_KEY_ID }}',
      DATA_SECRET_ACCESS_KEY: '${{ secrets.HOME_DATA_SECRET_ACCESS_KEY }}',
    });

    const promote = job(RECORDS, 'promote');
    expect(condition(promote)).toBe(
      `\${{ !cancelled() && ${PRODUCTION_READY} && (needs.congress-build.outputs.version != '' || needs.states-build.outputs.version != '' || needs.documents-bundle.outputs.version != '' || needs.executive-checks.outputs.version != '' || needs.local.outputs.version != '' || needs.minutes.outputs.version != '') }}`,
    );
    const list = steps(promote);
    const version =
      '${{ needs.congress-build.outputs.version || needs.states-build.outputs.version || needs.documents-bundle.outputs.version || needs.executive-checks.outputs.version || needs.local.outputs.version || needs.minutes.outputs.version }}';
    const check = list.findIndex((step) => runOf(step).includes('not a records version'));
    const pack = list.findIndex((step) =>
      runOf(step).includes('promote --version "$VERSION" --pack "$RUNNER_TEMP/promote"'),
    );
    const run = list.findIndex((step) =>
      runOf(step).includes('promote --version "$VERSION" --from "$RUNNER_TEMP/promote"'),
    );
    expect(list.some((step) => usesAction(step, 'actions/download-artifact'))).toBe(false);
    expect(check).toBeGreaterThan(-1);
    expect(pack).toBeGreaterThan(check);
    expect(run).toBeGreaterThan(pack);
    expect(asMap(list[check]?.env, 'env').VERSION).toBe(version);
    expect(asMap(list[pack]?.env, 'pack env')).toEqual({
      VERSION: version,
      DATA_BUCKET: '${{ vars.HOME_DATA_BUCKET }}',
      DATA_ENDPOINT: '${{ vars.HOME_DATA_ENDPOINT }}',
      DATA_REGION: '${{ vars.HOME_DATA_REGION }}',
      DATA_ACCESS_KEY_ID: '${{ secrets.HOME_DATA_ACCESS_KEY_ID }}',
      DATA_SECRET_ACCESS_KEY: '${{ secrets.HOME_DATA_SECRET_ACCESS_KEY }}',
    });
    expect(asMap(list[run]?.env, 'env').VERSION).toBe(version);

    // Same pattern in pipeline-records-daily.yml: no bundle uploads, pack from home, promote to production.
    const dailyPromoteSteps = steps(job(DAILY, 'promote'));
    const dailyVersion =
      '${{ needs.local.outputs.version || needs.states-build.outputs.version || needs.congress.outputs.version }}';
    expect(dailyPromoteSteps.some((step) => usesAction(step, 'actions/download-artifact'))).toBe(
      false,
    );
    const dailyPack = dailyPromoteSteps.find((step) =>
      runOf(step).includes('promote --version "$VERSION" --pack "$RUNNER_TEMP/promote"'),
    );
    const dailyRun = dailyPromoteSteps.find((step) =>
      runOf(step).includes('promote --version "$VERSION" --from "$RUNNER_TEMP/promote"'),
    );
    expect(asMap(dailyPack?.env, 'daily pack env')).toEqual({
      VERSION: dailyVersion,
      DATA_BUCKET: '${{ vars.HOME_DATA_BUCKET }}',
      DATA_ENDPOINT: '${{ vars.HOME_DATA_ENDPOINT }}',
      DATA_REGION: '${{ vars.HOME_DATA_REGION }}',
      DATA_ACCESS_KEY_ID: '${{ secrets.HOME_DATA_ACCESS_KEY_ID }}',
      DATA_SECRET_ACCESS_KEY: '${{ secrets.HOME_DATA_SECRET_ACCESS_KEY }}',
    });
    expect(asMap(dailyRun?.env, 'daily promote env').VERSION).toBe(dailyVersion);
  });

  it('the dispatch job checks every input against its pattern before it builds the arguments', () => {
    const inputs = dispatchInputs(RECORDS);
    expect(Object.keys(inputs)).toEqual([
      'command',
      'body',
      'draw',
      'bundle_after_build',
      'check',
      'scope',
      'environment',
    ]);
    expect(asMap(inputs.command, 'command').options).toEqual([
      'records-audit',
      'records-notice-list',
      'own-words',
      'records-build',
      'records-documents',
      'records-bundle',
      'records-states',
      'records-committees',
      'records-congress',
      'records-local',
      'records-minutes',
      'records-socrata-catalog',
    ]);
    expect(asMap(inputs.draw, 'draw').options).toEqual([
      '',
      'golive',
      'monthly',
      'recall',
      'fairness',
    ]);
    expect(asMap(inputs.bundle_after_build, 'bundle_after_build')).toMatchObject({
      type: 'boolean',
      default: false,
    });
    expect(asMap(inputs.check, 'check')).toMatchObject({ type: 'boolean', default: false });
    const dispatch = job(RECORDS, 'dispatch');
    expect(condition(dispatch)).toBe(
      `\${{ github.event_name == 'workflow_dispatch' && (inputs.command == 'records-audit' || inputs.command == 'own-words' || inputs.command == 'records-build' || inputs.command == 'records-bundle' || inputs.command == 'records-congress') && ${STAGING_READY} }}`,
    );
    const step = steps(dispatch).find((entry) => runOf(entry).includes('"${args[@]}"')) ?? {};
    expect(asMap(step.env, 'env')).toEqual({
      COMMAND: '${{ inputs.command }}',
      BUNDLE_AFTER_BUILD: '${{ inputs.bundle_after_build }}',
      BODY: '${{ inputs.body }}',
      DRAW: '${{ inputs.draw }}',
      CHECK: '${{ inputs.check }}',
      SCOPE: '${{ inputs.scope }}',
    });
    const script = runOf(step);
    expect(script).toContain(`body_pattern='${DISPATCH_BODY_PATTERN}'`);
    expect(script).toContain("scope_pattern='^((US|[A-Z]{2})(,(US|[A-Z]{2}))*)?$'");
    expect(script.indexOf('scope_pattern')).toBeLessThan(script.indexOf('args=('));
    expect(script).toContain('*) echo "unknown command"; exit 1 ;;');
    // A dispatch of records-congress runs the capped backfill alone, with no scope.
    expect(script).toContain('args=(records-congress) ;;');
    // Only a successful, explicitly requested staging build has a second command.
    expect(script.match(/pnpm run pipeline "\$\{args\[@\]\}"/g)).toHaveLength(2);
    expect(script.match(/pnpm /g)).toHaveLength(3);
    const guard = `if [ "$COMMAND" = 'records-build' ] && [ "$BUNDLE_AFTER_BUILD" = 'true' ]; then`;
    const build = 'pnpm run pipeline "${args[@]}" || exit "$?"';
    expect(script).toContain(build);
    expect(script).toContain(guard);
    expect(script.indexOf(build)).toBeLessThan(script.indexOf(guard));
    expect(script.indexOf(guard)).toBeLessThan(script.indexOf('pnpm run pipeline records-bundle'));
    expect(script.trimEnd().split('\n').at(-1)).toBe('fi');
    // The monthly draw runs only in the first seven days of the month.
    const words = steps(job(RECORDS, 'weekly-words')).map(runOf).join('\n');
    expect(words).toContain(`day="$(pnpm -s run engine:look-back day-of-month '19 8 * * 3')"`);
    expect(words).toContain('if [ "$day" -le 7 ]; then');
    expect(words).toContain('pnpm run pipeline records-audit --draw monthly');
  });
  it('the states chain answers the weekly cron and a dispatch of records-states, and the own words the cron only', () => {
    const weekly = "github.event.schedule == '19 8 * * 3'";
    const dispatched =
      "(github.event_name == 'workflow_dispatch' && inputs.command == 'records-states')";
    expect(condition(job(RECORDS, 'states-plan'))).toBe(
      `\${{ ${STAGING_READY} && (${weekly} || ${dispatched}) }}`,
    );
    // states-build bundles the exports, so a dispatch pulls them as the cron does.
    expect(condition(job(RECORDS, 'reports-pull'))).toBe(
      `\${{ ${PRODUCTION_READY} && (github.event_name == 'schedule' || ${dispatched}) }}`,
    );
    // The rest of the chain follows states-plan's outputs, whichever started it.
    expect(job(RECORDS, 'states-ingest').needs).toBe('states-plan');
    expect(condition(job(RECORDS, 'states-ingest'))).toBe(
      `\${{ ${STAGING_READY} && needs.states-plan.outputs.new == 'true' }}`,
    );
    expect(condition(job(RECORDS, 'states-build'))).toBe(
      `\${{ !cancelled() && ${STAGING_READY} && needs.states-plan.result == 'success' && needs.states-plan.outputs.new == 'true' && (inputs.scope == '' || needs.states-ingest.result == 'success') && needs.reports-pull.result != 'failure' }}`,
    );
    expect(job(RECORDS, 'weekly-words').needs).toBe('states-plan');
    expect(condition(job(RECORDS, 'weekly-words'))).toBe(
      `\${{ !cancelled() && ${STAGING_READY} && ${weekly} && needs.states-plan.result == 'success' }}`,
    );
    expect(job(RECORDS, 'weekly-words-states').needs).toBe('states-plan');
    expect(condition(job(RECORDS, 'weekly-words-states'))).toBe(
      `\${{ !cancelled() && ${STAGING_READY} && ${weekly} && needs.states-plan.result == 'success' }}`,
    );
    const wordsStatesStrategy = asMap(
      job(RECORDS, 'weekly-words-states').strategy,
      'weekly-words-states strategy',
    );
    expect(wordsStatesStrategy['max-parallel']).toBe(5);
    expect(wordsStatesStrategy['fail-fast']).toBe(false);
    expect(asMap(wordsStatesStrategy.matrix, 'weekly-words-states matrix').state).toBe(
      '${{ fromJSON(needs.states-plan.outputs.states) }}',
    );
    // No other job names the command but to exclude it, and no step runs it.
    for (const [id, value] of Object.entries(jobs(RECORDS))) {
      const guard = condition(value);
      if (id === 'states-plan' || id === 'reports-pull') {
        expect(guard, id).toContain("inputs.command == 'records-states'");
      } else {
        expect(guard, id).not.toContain('records-states');
      }
      expect(JSON.stringify(steps(value)), id).not.toContain('records-states');
    }
  });

  it('the documents run daily as a plan, one job per scope and one bundle, which builds only on a change', () => {
    const trigger =
      "(github.event.schedule == '47 16 * * *' || (github.event_name == 'workflow_dispatch' && inputs.command == 'records-documents'))";
    const ids = Object.keys(jobs(RECORDS));
    expect(ids.indexOf('documents-plan')).toBeLessThan(ids.indexOf('documents'));
    expect(ids.indexOf('documents')).toBeLessThan(ids.indexOf('documents-bundle'));
    expect(ids.indexOf('documents-bundle')).toBeLessThan(ids.indexOf('promote'));

    // The plan checks a dispatch's scopes before they reach a job, and runs nothing.
    const plan = job(RECORDS, 'documents-plan');
    expect(condition(plan)).toBe(`\${{ ${STAGING_READY} && ${trigger} }}`);
    expect(plan.needs).toBeUndefined();
    expect(plan.container).toBeUndefined();
    expect(asMap(plan.outputs, 'plan outputs')).toEqual({
      scopes: '${{ steps.plan.outputs.scopes }}',
    });
    const planStep = steps(plan).find((step) => step.id === 'plan') ?? {};
    expect(asMap(planStep.env, 'plan env')).toMatchObject({
      EVENT: '${{ github.event_name }}',
      SCOPE: '${{ inputs.scope }}',
    });
    const planScript = runOf(planStep);
    expect(planScript).toContain("scope_pattern='^(US|[A-Z]{2})(,(US|[A-Z]{2}))*$'");
    expect(planScript).toContain('echo "not a documents scope"; exit 1;');
    expect(planScript.trimEnd().split('\n').at(-1)).toBe(
      'echo "scopes=[$json]" >> "$GITHUB_OUTPUT"',
    );
    expect(planScript).not.toContain('pnpm');

    // One job per planned scope, never more than five at once, each in the browser container.
    const documents = job(RECORDS, 'documents');
    expect(condition(documents)).toBe(
      `\${{ ${STAGING_READY} && ${trigger} && needs.documents-plan.outputs.scopes != '[]' }}`,
    );
    expect(documents.needs).toBe('documents-plan');
    expect(documents['timeout-minutes']).toBe(360);
    const strategy = asMap(documents.strategy, 'documents strategy');
    expect(strategy['max-parallel']).toBe(5);
    expect(strategy['fail-fast']).toBe(false);
    expect(asMap(strategy.matrix, 'documents matrix').scope).toBe(
      '${{ fromJSON(needs.documents-plan.outputs.scopes) }}',
    );
    const list = steps(documents);
    const check = list.findIndex((step) => step.id === 'documents');
    const changeTest = runOf(list[check] ?? {});
    // The US scope's federal judges' disclosures unpack CourtListener's bulk files with the system
    // bzip2, which the container lacks: the job installs it before the read.
    const bzip2 = list.findIndex(
      (step) => step.run === 'apt-get update && apt-get install -y --no-install-recommends bzip2',
    );
    expect(bzip2).toBeGreaterThan(-1);
    expect(bzip2).toBeLessThan(check);
    // The schedule's run reads the scope only when it changed; a dispatch reads it in full.
    expect(changeTest.split('\n')[0]).toBe('set -o pipefail');
    expect(changeTest).toContain("scope_pattern='^(US|[A-Z]{2})$'");
    expect(changeTest).toContain('args=(records-documents --scope "$SCOPE" --if-changed)');
    expect(changeTest).toContain('args=(records-documents --scope "$SCOPE"); fi');
    expect(changeTest.indexOf('scope_pattern')).toBeLessThan(changeTest.indexOf('args=('));
    expect(changeTest.trimEnd().split('\n').at(-1)).toBe(
      'pnpm -s run pipeline "${args[@]}" | while IFS= read -r line; do printf \'%s\\n\' "$line" >&2; printf \'%s\\n\' "$line"; done | grep -E \'^changed=(true|false)$\' >> "$GITHUB_OUTPUT"',
    );
    expect(asMap(list[check]?.env, 'env')).toEqual({
      EVENT: '${{ github.event_name }}',
      SCOPE: '${{ matrix.scope }}',
    });
    // A changed scope uploads its mark; the job neither downloads, bundles nor builds.
    const markGate = "${{ !cancelled() && steps.documents.outputs.changed == 'true' }}";
    const mark = list.findIndex((step) => usesAction(step, 'actions/upload-artifact'));
    expect(mark).toBeGreaterThan(check);
    expect(condition(list[mark] ?? {})).toBe(markGate);
    expect(condition(list[mark - 1] ?? {})).toBe(markGate);
    expect(withOf(list[mark] ?? {}).name).toBe('documents-changed-${{ matrix.scope }}');
    expect(list.some((step) => usesAction(step, 'actions/download-artifact'))).toBe(false);
    const readScripts = list.map(runOf).join('\n');
    expect(readScripts).not.toContain('records-bundle');
    expect(readScripts).not.toContain('records-build');

    // The bundle runs after every scope's job, failed or not, and builds only on a mark.
    const bundleJob = job(RECORDS, 'documents-bundle');
    expect(condition(bundleJob)).toBe(
      `\${{ !cancelled() && ${STAGING_READY} && ${trigger} && needs.documents-plan.result == 'success' && needs.reports-pull.result != 'failure' }}`,
    );
    expect(bundleJob.needs).toEqual(['documents-plan', 'documents', 'reports-pull']);
    expect(bundleJob.container).toBeUndefined();
    const bundleSteps = steps(bundleJob);
    const marks = bundleSteps.findIndex(
      (step) =>
        usesAction(step, 'actions/download-artifact') &&
        withOf(step).pattern === 'documents-changed-*',
    );
    const changed = bundleSteps.findIndex((step) => step.id === 'changed');
    const gated = "${{ !cancelled() && steps.changed.outputs.changed == 'true' }}";
    const gatedExports = `\${{ !cancelled() && steps.changed.outputs.changed == 'true' && ${PULLED} }}`;
    const exports = bundleSteps.findIndex((step) =>
      runOf(step).includes('money-exports fetch --out "$RUNNER_TEMP/records-exports"'),
    );
    const bundle = bundleSteps.findIndex((step) => runOf(step).includes('records-bundle'));
    expect(marks).toBeGreaterThan(-1);
    expect(changed).toBeGreaterThan(marks);
    expect(exports).toBeGreaterThan(changed);
    expect(bundle).toBeGreaterThan(exports);
    // Until production exists no exports are pushed: the fetch waits on a pull that ran, and the
    // bundle still runs on a mark.
    expect(condition(bundleSteps[exports] ?? {})).toBe(gatedExports);
    expect(condition(bundleSteps[bundle] ?? {})).toBe(gated);
    const scripts = bundleSteps.map(runOf).join('\n');
    expect(scripts).not.toContain('records-build');
    expect(scripts).not.toContain('records-congress');
    // No other job runs the documents command.
    for (const [id, value] of Object.entries(jobs(RECORDS))) {
      if (id !== 'documents') {
        expect(JSON.stringify(steps(value)), id).not.toContain('records-documents');
      }
    }
  });

  it('a failed records-congress holds back neither the executive actions, the US build nor the bundle', () => {
    const ingestSteps = steps(job(RECORDS, 'congress'));
    const buildJob = job(RECORDS, 'congress-build');
    const buildSteps = steps(buildJob);
    const at = (list: readonly YamlMap[], run: string) =>
      list.find((step) => runOf(step).startsWith(run)) ?? {};
    // The ingest itself is not excused: its failure still fails the congress job.
    const ingest = at(ingestSteps, 'pnpm run pipeline records-congress');
    expect(ingest['continue-on-error']).toBeUndefined();
    expect(ingest.if).toBeUndefined();
    expect(condition(at(ingestSteps, 'pnpm run pipeline records-executive --scope US'))).toBe(
      '${{ !cancelled() }}',
    );
    // The US build runs in its own job with its own timeout and does not gate on congress success.
    expect(buildJob.needs).toEqual(['congress', 'reports-pull']);
    expect(condition(buildJob)).not.toContain('needs.congress.result');
    expect(buildJob['timeout-minutes']).toBe(120);
    expect(job(RECORDS, 'congress')['timeout-minutes']).toBe(180);
    const build = at(buildSteps, 'pnpm run pipeline records-build --scope US');
    expect(build.id).toBe('build');
    expect(condition(at(buildSteps, 'pnpm run pipeline records-bundle'))).toBe(
      "${{ !cancelled() && steps.build.outcome == 'success' }}",
    );
    expect(buildSteps.some((step) => usesAction(step, 'actions/upload-artifact'))).toBe(false);
    expect(condition(buildSteps.find((step) => step.id === 'published') ?? {})).toBe(
      '${{ !cancelled() }}',
    );
    // The congress ingest job neither builds nor bundles.
    const ingestScripts = ingestSteps.map(runOf).join('\n');
    expect(ingestScripts).not.toContain('records-build');
    expect(ingestScripts).not.toContain('records-bundle');
  });

  it('records-executive runs in the Congress job, the states chain and the daily checks job', () => {
    // The Congress job: --scope US after records-congress, followed by the separate US build job.
    const congress = steps(job(RECORDS, 'congress'));
    const congressBuild = steps(job(RECORDS, 'congress-build'));
    const ingest = congress.findIndex(
      (step) => runOf(step) === 'pnpm run pipeline records-congress',
    );
    const executive = congress.findIndex(
      (step) => runOf(step) === 'pnpm run pipeline records-executive --scope US',
    );
    const build = congressBuild.findIndex(
      (step) => runOf(step) === 'pnpm run pipeline records-build --scope US',
    );
    expect(ingest).toBeGreaterThan(-1);
    expect(executive).toBeGreaterThan(ingest);
    expect(build).toBeGreaterThan(-1);
    expect(congress[executive]?.['continue-on-error']).toBe(true);
    expect(condition(job(RECORDS, 'congress'))).toContain("github.event.schedule == '11 7 * * *'");
    expect(condition(job(RECORDS, 'congress-build'))).toContain(
      "github.event.schedule == '11 7 * * *'",
    );

    // The monthly dump chain: each matrix state after its ingest, then the states with no records
    // body in one run before the builds.
    const matrix = runOf(
      steps(job(RECORDS, 'states-ingest')).find((step) =>
        runOf(step).includes('records-openstates'),
      ) ?? {},
    );
    expect(matrix.indexOf('pnpm run pipeline records-executive --scope "$STATE"')).toBeGreaterThan(
      matrix.indexOf('pnpm run pipeline records-openstates --state "$STATE"'),
    );
    expect(matrix.indexOf("'^[A-Z]{2}$'")).toBeLessThan(matrix.indexOf('records-executive'));
    const buildStep =
      steps(job(RECORDS, 'states-build')).find((step) => runOf(step).includes('records-build')) ??
      {};
    const states = runOf(buildStep);
    expect(asMap(buildStep.env, 'env').SCOPE).toBe('${{ inputs.scope }}');
    expect(states).toContain(
      'pnpm run pipeline records-executive --scope "$(IFS=,; echo "${rest[*]}")"',
    );
    expect(states.indexOf('records-executive')).toBeLessThan(
      states.indexOf('pnpm run pipeline records-build --scope "$(IFS=,; echo "${scopes[*]}")"'),
    );
    const listed = String(asMap(buildStep.env, 'env').EXECUTIVE_STATES).split(' ');
    expect(listed).toHaveLength(51);
    expect(new Set(listed).size).toBe(51);
    expect(listed.every((code) => /^[A-Z]{2}$/.test(code))).toBe(true);
    expect(listed).toContain('DC');

    // The daily checks job: its own cron, staging, and a bundle only on changed=true.
    const checks = job(RECORDS, 'executive-checks');
    expect(checks.needs).toBe('reports-pull');
    expect(checks.environment).toBe('staging');
    expect(condition(checks)).toBe(
      `\${{ !cancelled() && ${STAGING_READY} && github.event.schedule == '17 6 * * *' && needs.reports-pull.result != 'failure' }}`,
    );
    const list = steps(checks);
    const check = list.findIndex((step) => step.id === 'checks');
    const script = runOf(list[check] ?? {});
    expect(script.split('\n')[0]).toBe('set -o pipefail');
    expect(script.trimEnd().split('\n').at(-1)).toBe(
      'pnpm -s run pipeline records-executive --scope all --checks-only | while IFS= read -r line; do printf \'%s\\n\' "$line" >&2; printf \'%s\\n\' "$line"; done | grep -E \'^(changed=(true|false)|build=\\[.*\\])$\' >> "$GITHUB_OUTPUT"',
    );
    const gated = "${{ !cancelled() && steps.checks.outputs.changed == 'true' }}";
    const fetchStep = list.findIndex((step) =>
      runOf(step).includes('money-exports fetch --out "$RUNNER_TEMP/records-exports"'),
    );
    const rebuild = list.findIndex((step) => runOf(step).includes('records-build'));
    const bundle = list.findIndex((step) => runOf(step).includes('records-bundle'));
    expect(fetchStep).toBeGreaterThan(check);
    expect(rebuild).toBeGreaterThan(fetchStep);
    expect(bundle).toBeGreaterThan(rebuild);
    for (const index of [rebuild, bundle]) {
      expect(condition(list[index] ?? {}), String(index)).toBe(gated);
    }
    expect(condition(list[fetchStep] ?? {})).toBe(
      `\${{ !cancelled() && steps.checks.outputs.changed == 'true' && ${PULLED} }}`,
    );
    expect(asMap(list[rebuild]?.env, 'env').BUILD).toBe('${{ steps.checks.outputs.build }}');
    expect(runOf(list[rebuild] ?? {})).toContain("pattern='^(US|[A-Z]{2})$'");
    // No daily state run: the daily state ingest carries no bill actions.
    for (const [id, value] of Object.entries(jobs(RECORDS))) {
      expect(JSON.stringify(steps(value)), id).not.toContain('records-executive --daily');
    }
  });

  it('the local job runs on the daily 09:29 cron and on a dispatch of records-local, declares staging with its ready variable, starts its condition with !cancelled() and reads no AI key', () => {
    const local = job(RECORDS, 'local');
    expect(local.environment).toBe('staging');
    expect(local.needs).toBe('reports-pull');
    expect(condition(local)).toBe(
      `\${{ !cancelled() && ${STAGING_READY} && (${LOCAL_DAILY} || ${dispatchOf('records-local')}) && needs.reports-pull.result != 'failure' }}`,
    );
    expect(local['timeout-minutes']).toBe(360);
    expect(local['runs-on']).toBe('ubuntu-24.04');
    expect(local.container).toBeUndefined();
    const env = asMap(local.env, 'local env');
    expect(Object.keys(env).sort()).toEqual([
      'DATA_ACCESS_KEY_ID',
      'DATA_BUCKET',
      'DATA_ENDPOINT',
      'DATA_REGION',
      'DATA_SECRET_ACCESS_KEY',
      'NODE_OPTIONS',
      'PIPELINE_HOST_DAILY_CAP',
      'PIPELINE_RUN_ID',
    ]);
    expect(env).toEqual(asMap(job(RECORDS, 'congress-build').env, 'congress-build env'));
    expect(JSON.stringify(local)).not.toMatch(/ANTHROPIC|AI_LABELS/);
    // No other job answers its cron: the day's one process on the Legistar host (PIPE-records-legistar step 7).
    for (const [id, value] of Object.entries(jobs(RECORDS))) {
      if (id !== 'local') expect(condition(value), id).not.toContain('29 9 * * *');
    }
    // The checkout is the pinned one the other jobs use.
    const checkout = (value: YamlMap): unknown =>
      steps(value).find((step) => usesAction(step, 'actions/checkout'))?.uses;
    expect(checkout(local)).toBe(checkout(job(RECORDS, 'congress')));
  });

  it('the local job runs records-local --state all --with-discovery once, then records-local --plan, then records-build for the planned scopes, then records-bundle', () => {
    const list = steps(job(RECORDS, 'local'));
    const at = (needle: string): number => list.findIndex((step) => runOf(step).includes(needle));
    const fetchStep = list.findIndex((step) =>
      runOf(step).includes('money-exports fetch --out "$RUNNER_TEMP/records-exports"'),
    );
    const ingest = at('records-local --state all');
    const plan = list.findIndex((step) => step.id === 'plan');
    const build = at('records-build --scope "$(IFS=,; echo "${scopes[*]}")"');
    const bundle = at('records-bundle');
    expect(fetchStep).toBeGreaterThan(-1);
    expect(list[fetchStep]?.['continue-on-error']).toBe(true);
    expect(condition(list[fetchStep] ?? {})).toBe(`\${{ ${PULLED} }}`);
    expect(ingest).toBeGreaterThan(fetchStep);
    expect(runOf(list[ingest] ?? {})).toBe(
      'pnpm run pipeline records-local --state all --with-discovery',
    );
    // A client outage must not stop the job: the build applies the failure and age rules.
    expect(list[ingest]?.['continue-on-error']).toBe(true);
    expect(list.filter((step) => runOf(step).includes('records-local --state'))).toHaveLength(1);
    expect(plan).toBeGreaterThan(ingest);
    expect(runOf(list[plan] ?? {})).toBe(
      `pnpm -s run pipeline records-local --plan | grep -E '^states=\\[.*\\]$' >> "$GITHUB_OUTPUT"`,
    );
    expect(build).toBeGreaterThan(plan);
    expect(bundle).toBeGreaterThan(build);
    expect(list[bundle]?.['continue-on-error']).toBeUndefined();
    expect(list[build]?.['continue-on-error']).toBeUndefined();
  });

  it('the state list reaches the shell through env and is checked against ^[A-Z]{2}$', () => {
    const list = steps(job(RECORDS, 'local'));
    const build = list.find((step) => runOf(step).includes('records-build')) ?? {};
    expect(asMap(build.env, 'env')).toEqual({ STATES: '${{ steps.plan.outputs.states }}' });
    const script = runOf(build);
    expect(script).not.toContain('${{');
    expect(script).toContain("pattern='^[A-Z]{2}$'");
    expect(script).toContain(`list="$(jq -r '.[]' <<< "$STATES")"`);
    expect(script).toContain(
      'if ! [[ "$ST" =~ $pattern ]]; then echo "not a state code"; exit 1; fi',
    );
    // Every state is checked before the first build runs.
    expect(script.indexOf('exit 1')).toBeLessThan(
      script.indexOf('pnpm run pipeline records-build'),
    );
    for (const step of list) expect(runOf(step)).not.toContain('steps.plan.outputs.states');
  });

  it("the local job's records-bundle passes --artifact-dir", () => {
    const list = steps(job(RECORDS, 'local'));
    const bundle = list.find((step) => runOf(step).includes('records-bundle')) ?? {};
    expect(runOf(bundle)).toBe(
      `pnpm run pipeline records-bundle --exports-dir "$RUNNER_TEMP/records-exports" --artifact-dir ${ARTIFACT_DIR}`,
    );
    expect(asMap(job(RECORDS, 'local').outputs, 'outputs')).toEqual({
      version: '${{ steps.published.outputs.version }}',
    });
  });

  it('promote needs local', () => {
    const promote = job(RECORDS, 'promote');
    expect([promote.needs].flat()).toContain('local');
    expect(condition(promote)).toContain("needs.local.outputs.version != ''");
    for (const step of steps(promote)) {
      const env = isMap(step.env) ? step.env : {};
      if (typeof env.VERSION === 'string') {
        expect(env.VERSION).toContain('needs.local.outputs.version');
      }
      expect(usesAction(step, 'actions/download-artifact')).toBe(false);
    }
  });

  it('the dispatch body pattern admits legistar keys and nothing else new', () => {
    const script = steps(job(RECORDS, 'dispatch')).map(runOf).join('\n');
    const match = /body_pattern='([^']+)'/.exec(script);
    expect(match?.[1]).toBe(DISPATCH_BODY_PATTERN);
    const pattern = new RegExp(match?.[1] ?? '^$');
    for (const ok of [
      'us-house',
      'us-senate',
      'wa-house',
      'ny-assembly',
      'legistar:seattle',
      'legistar:fixture-city',
      'legistar:civicclerk-stjoseph',
    ]) {
      expect(pattern.test(ok), ok).toBe(true);
    }
    for (const bad of [
      'legistar:',
      'legistar:Fixture',
      'legistar:fixture_city',
      'legistar:fixture-city:1',
      'legistar:-x',
      'civicclerk:fixture',
      'US',
      'wa-house; echo x',
      'legistar:a b',
    ]) {
      expect(pattern.test(bad), bad).toBe(false);
    }
    // The notice list keeps its own pattern.
    const notice = steps(job(RECORDS, 'notice-list')).map(runOf).join('\n');
    expect(notice).toContain("body_pattern='^(us-house|us-senate|[a-z]{2}-[a-z]+(-[a-z]+)*)$'");
  });

  it('the committees job runs records-committees --scope all daily and on its dispatch on staging, apart from every votes job', () => {
    const committees = job(RECORDS, 'committees');
    const dispatched =
      "(github.event_name == 'workflow_dispatch' && inputs.command == 'records-committees')";
    expect(condition(committees)).toBe(
      `\${{ ${STAGING_READY} && (github.event.schedule == '17 10 * * *' || ${dispatched}) }}`,
    );
    expect(committees.environment).toBe('staging');
    expect(committees['timeout-minutes']).toBe(60);
    // It waits on no job, and no job waits on it.
    expect(committees.needs).toBeUndefined();
    for (const [id, value] of Object.entries(jobs(RECORDS))) {
      expect([value.needs].flat(), id).not.toContain('committees');
    }
    const runs = steps(committees)
      .map(runOf)
      .filter((run) => run !== '');
    expect(runs).toEqual(['pnpm run pipeline records-committees --scope all']);
    // No other job runs the committees command or answers its cron, and the dispatch job leaves
    // the command to this job.
    for (const [id, value] of Object.entries(jobs(RECORDS))) {
      if (id === 'committees') continue;
      expect(JSON.stringify(steps(value)), id).not.toContain('records-committees');
      expect(condition(value), id).not.toContain('17 10 * * *');
      expect(condition(value), id).not.toContain('records-committees');
    }
  });

  it('container jobs declare bash as their default run shell and do not rely on jq', () => {
    for (const [id, value] of Object.entries(jobs(RECORDS))) {
      if (value.container === undefined) continue;
      const defaults = asMap(value.defaults, `${id} defaults`);
      const run = asMap(defaults.run, `${id} defaults.run`);
      expect(run.shell, id).toBe('bash');
      for (const step of steps(value)) {
        expect(runOf(step), id).not.toMatch(/\bjq\b/);
      }
    }
  });

  it('the daily jobs run own words for the people due: once a day in the Congress job, and per state after its daily ingest', () => {
    // The same-day Congress job: after the bundle, whatever came before it, on the first run of
    // the UTC day (or a dispatch), with no state flag.
    const congress = steps(job(DAILY, 'congress'));
    const words = congress.filter((step) => runOf(step).includes('pipeline own-words'));
    expect(words).toHaveLength(1);
    const [congressWords] = words;
    if (congressWords === undefined) throw new Error('no own-words step');
    // Selecting by trigger avoids a late 19:23 run starting the next day's work or a
    // queued 01:23 run skipping it. All four Congress slots run the main refresh with 240-minute
    // headroom and states-build gets 300 minutes.
    expect(crons(DAILY)).toEqual(['23 1 * * *', '23 7,13,19 * * *', '41 11 * * *']);
    const refresh = job(DAILY, 'congress');
    expect(condition(refresh)).toBe(
      `\${{ ${STAGING_READY} && (github.event.schedule == '23 1 * * *' || github.event.schedule == '23 7,13,19 * * *' || (github.event_name == 'workflow_dispatch' && inputs.command == 'congress')) }}`,
    );
    expect(refresh['timeout-minutes']).toBe(240);
    expect(job(DAILY, 'states-build')['timeout-minutes']).toBe(300);
    expect(condition(congressWords)).toBe(
      "${{ !cancelled() && (github.event.schedule == '23 1 * * *' || github.event_name == 'workflow_dispatch') }}",
    );
    expect(runOf(congressWords)).toBe('pnpm run pipeline own-words');
    const bundleAt = congress.findIndex((step) => runOf(step).includes('records-bundle'));
    expect(congress.indexOf(congressWords)).toBeGreaterThan(bundleAt);
    // The daily state job: each state of the plan, after its ingest whatever its outcome; the
    // Open States key stays on the ingest step alone.
    const states = steps(job(DAILY, 'states'));
    const stateWords = states.filter((step) => runOf(step).includes('pipeline own-words'));
    expect(stateWords).toHaveLength(1);
    const [stateStep] = stateWords;
    if (stateStep === undefined) throw new Error('no own-words step');
    expect(condition(stateStep)).toBe('${{ !cancelled() }}');
    expect(runOf(stateStep)).toContain('pnpm run pipeline own-words --state "$STATE"');
    expect(runOf(stateStep)).toContain("pattern='^[A-Z]{2}$'");
    expect(withOf(stateStep)).toEqual({});
    expect(asMap(stateStep.env, 'own-words env')).toEqual({ STATE: '${{ matrix.state }}' });
    const ingestAt = states.findIndex((step) => runOf(step).includes('records-openstates --daily'));
    expect(states.indexOf(stateStep)).toBeGreaterThan(ingestAt);
    // No other daily job runs own words.
    for (const [id, value] of Object.entries(jobs(DAILY))) {
      if (id === 'congress' || id === 'states') continue;
      expect(JSON.stringify(steps(value)), id).not.toContain('own-words');
    }
  });

  it('the label calls stay where they were: ai-submit daily at 13:47 and ai-collect hourly', () => {
    expect(crons(AI_SUBMIT)).toContain('47 13 * * *');
    expect(crons(AI_COLLECT)).toEqual(['17 * * * *']);
    // The labels queue goes out in the daily run alone; the other hours send only the open-window
    // entries (PIPE-extract-on-change).
    const labelSteps = (id: string) =>
      steps(job(AI_SUBMIT, id)).filter((step) => runOf(step).includes('ai-submit --kind label'));
    expect(condition(job(AI_SUBMIT, 'ai-submit'))).toContain(
      "github.event.schedule == '47 13 * * *'",
    );
    expect(labelSteps('ai-submit')).toHaveLength(1);
    for (const id of Object.keys(jobs(AI_SUBMIT))) {
      if (id === 'ai-submit') continue;
      expect(labelSteps(id), id).toEqual([]);
    }
  });

  it('the minutes job runs daily at 16:17 and on a dispatch of records-minutes on staging: discovery, the daily check, then the planned and minutes states built and bundled, never on the Legistar host', () => {
    const minutes = job(RECORDS, 'minutes');
    expect(minutes.environment).toBe('staging');
    expect(minutes.needs).toBe('reports-pull');
    expect(condition(minutes)).toBe(
      `\${{ !cancelled() && ${STAGING_READY} && (${MINUTES_DAILY} || ${dispatchOf('records-minutes')}) && needs.reports-pull.result != 'failure' }}`,
    );
    expect(minutes['timeout-minutes']).toBe(180);
    expect(minutes.container).toBeUndefined();
    expect(asMap(minutes.env, 'minutes env')).toEqual(
      asMap(job(RECORDS, 'local').env, 'local env'),
    );
    const list = steps(minutes);
    const at = (needle: string): number => list.findIndex((step) => runOf(step).includes(needle));
    const discover = at('records-minutes --discover');
    const check = list.findIndex((step) => step.id === 'minutes');
    const plan = list.findIndex((step) => step.id === 'plan');
    const build = at('records-build --scope "$(IFS=,; echo "${scopes[*]}")"');
    const bundle = at('records-bundle');
    expect(runOf(list[discover] ?? {})).toBe(
      'pnpm run pipeline records-minutes --discover --state all --max-units 400',
    );
    expect(list[discover]?.['continue-on-error']).toBe(true);
    expect(check).toBeGreaterThan(discover);
    expect(runOf(list[check] ?? {})).toBe(
      `set -o pipefail\npnpm -s run pipeline records-minutes --state all | while IFS= read -r line; do printf '%s\\n' "$line" >&2; printf '%s\\n' "$line"; done | grep -E '^states=\\[.*\\]$' >> "$GITHUB_OUTPUT"\n`,
    );
    expect(list[check]?.['continue-on-error']).toBe(true);
    expect(plan).toBeGreaterThan(check);
    expect(runOf(list[plan] ?? {})).toBe(
      `pnpm -s run pipeline records-local --plan | grep -E '^states=\\[.*\\]$' >> "$GITHUB_OUTPUT"`,
    );
    expect(build).toBeGreaterThan(plan);
    expect(bundle).toBeGreaterThan(build);
    // Both state lists reach the shell through env; every code is checked before the first build.
    const buildStep = list[build] ?? {};
    expect(asMap(buildStep.env, 'env')).toEqual({
      STATES: '${{ steps.plan.outputs.states }}',
      MINUTES_STATES: '${{ steps.minutes.outputs.states }}',
    });
    const script = runOf(buildStep);
    expect(script).toContain("pattern='^[A-Z]{2}$'");
    expect(script).toContain('sort -u');
    expect(script.indexOf('exit 1')).toBeLessThan(
      script.indexOf('pnpm run pipeline records-build'),
    );
    // It never runs the Legistar ingest: the local job is the day's one process on that host.
    expect(JSON.stringify(list)).not.toMatch(
      /records-local --state|records-local --daily|--with-discovery/,
    );
    expect(JSON.stringify(minutes)).not.toMatch(/ANTHROPIC|AI_LABELS|AI_MINUTES/);
    for (const [id, value] of Object.entries(jobs(RECORDS))) {
      if (id !== 'minutes') expect(condition(value), id).not.toContain('17 16 * * *');
    }
  });

  it('the socrata-catalog job runs records-local --socrata-catalog on the third of each month and on a dispatch of records-socrata-catalog, on staging', () => {
    const catalog = job(RECORDS, 'socrata-catalog');
    expect(condition(catalog)).toBe(
      `\${{ ${STAGING_READY} && (${CATALOG_MONTHLY} || ${dispatchOf('records-socrata-catalog')}) }}`,
    );
    expect(catalog.environment).toBe('staging');
    expect(catalog.needs).toBeUndefined();
    expect(catalog['timeout-minutes']).toBe(30);
    expect(
      steps(catalog)
        .map(runOf)
        .filter((run) => run !== ''),
    ).toEqual(['pnpm run pipeline records-local --socrata-catalog']);
    for (const [id, value] of Object.entries(jobs(RECORDS))) {
      if (id === 'socrata-catalog') continue;
      expect(condition(value), id).not.toContain('41 9 3 * *');
      expect(JSON.stringify(steps(value)), id).not.toContain('--socrata-catalog');
    }
  });

  it('records-local, records-minutes and records-socrata-catalog are each answered by their one job, and the dispatch job leaves them to it', () => {
    const owners: Record<string, string> = {
      'records-local': 'local',
      'records-minutes': 'minutes',
      'records-socrata-catalog': 'socrata-catalog',
    };
    for (const [command, owner] of Object.entries(owners)) {
      for (const [id, value] of Object.entries(jobs(RECORDS))) {
        const guard = condition(value);
        if (id === owner) {
          expect(guard, id).toContain(dispatchOf(command));
        } else {
          expect(guard, id).not.toContain(`'${command}'`);
        }
      }
    }
  });

  it('every records-exports fetch waits on a reports-pull that ran and never fails its job', () => {
    let fetches = 0;
    for (const [id, value] of Object.entries(jobs(RECORDS))) {
      for (const step of steps(value)) {
        if (!runOf(step).includes('money-exports fetch --out "$RUNNER_TEMP/records-exports"')) {
          continue;
        }
        fetches += 1;
        expect([value.needs].flat(), id).toContain('reports-pull');
        expect(condition(step), id).toContain(PULLED);
        expect(step['continue-on-error'], id).toBe(true);
      }
    }
    expect(fetches).toBe(6);
  });

  it('the daily ai-submit job sends the minutes passes after the labels, with the minutes sub-cap', () => {
    const submit = job(AI_SUBMIT, 'ai-submit');
    const runs = steps(submit)
      .map(runOf)
      .filter((run) => run !== '');
    expect(runs).toEqual([
      'pnpm run pipeline ai-submit --budget-minutes 75',
      'pnpm run pipeline ai-submit --kind label',
      'pnpm run pipeline ai-submit --kind minutes',
      'pnpm run pipeline ai-submit --kind donor',
      'pnpm run pipeline summaries-due',
      'pnpm run pipeline ai-submit --kind summary',
    ]);
    expect(asMap(submit.env, 'env').AI_MINUTES_BUDGET_USD).toBe(
      '${{ vars.AI_MINUTES_BUDGET_USD }}',
    );
    expect(asMap(submit.concurrency, 'concurrency')).toEqual({
      group: 'pipeline-ai',
      'cancel-in-progress': false,
      queue: 'max',
    });
    // Only the daily job sends them.
    for (const id of Object.keys(jobs(AI_SUBMIT))) {
      if (id === 'ai-submit') continue;
      expect(JSON.stringify(steps(job(AI_SUBMIT, id))), id).not.toContain('--kind minutes');
    }
  });
});
