// The e2e job's verdict (D-1039 item 2, D-924): a run whose only failures are toHaveScreenshot
// comparisons passes with a warning; any other failure, or no readable report, fails.
// The journeys compare pictures softly, so a test that fails records every error it met: one
// screenshot error per differing picture, then any behavioural error after them. A test is
// forgiven only when every error of every failed attempt is a screenshot comparison.
//   node scripts/ci-timing/e2e-verdict.ts --outcome <success|failure|...> --report <results.json>
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';

export type E2eVerdict = {
  readonly verdict: 'pass' | 'screenshots-only' | 'fail';
  readonly reasons: string[];
  /** The tests whose only failures were screenshot comparisons. */
  readonly screenshotTests: string[];
};

type Loose = Record<string, unknown>;

function isLoose(value: unknown): value is Loose {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function records(value: unknown): Loose[] {
  return Array.isArray(value) ? value.filter(isLoose) : [];
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * The first line of an error's message, without colour and without its `Error:` prefix. Only that
 * line is the error's own: the rest is detail, a call log, a code snippet and a stack. A snippet
 * of shot()'s earlier lines shows its toHaveScreenshot call too, so a locator timeout there would
 * read as a screenshot error if the whole message were searched.
 */
export function headline(message: string): string {
  const first = stripVTControlCharacters(message).trimStart().split(/\r?\n/, 1)[0] ?? '';
  return first.replace(/^\w*Error: /, '').trimEnd();
}

/**
 * The headlines of a screenshot comparison: the toHaveScreenshot matcher's own header (a picture
 * that differs from its baseline, or never settles long enough to compare), and the error
 * Playwright records for a picture that has no baseline yet.
 */
const SCREENSHOT_HEADLINES: readonly RegExp[] = [
  /^expect\((?:page|locator)\)\.toHaveScreenshot\(expected\) failed$/,
  /^A snapshot doesn't exist at .+\.(?:png|webp)(?:, writing actual)?\.$/,
];

/** True for a toHaveScreenshot comparison error, judged by its headline alone. */
export function isScreenshotError(error: unknown): boolean {
  const line = headline(isLoose(error) ? text(error.message) : '');
  return SCREENSHOT_HEADLINES.some((pattern) => pattern.test(line));
}

type FailedTest = {
  readonly name: string;
  readonly screenshotOnly: boolean;
  /** The first error that is not a screenshot comparison, or how the attempt ended. */
  readonly cause: string;
};

/** What failed a test besides its screenshots, from every error of every failed attempt. */
function behaviouralCause(failed: readonly Loose[]): string {
  for (const result of failed) {
    const other = records(result.errors).find((error) => !isScreenshotError(error));
    if (other !== undefined) {
      return headline(text(other.message)) || 'an error without a message';
    }
  }
  const ended = failed.find((result) => result.status !== 'failed');
  if (ended !== undefined) {
    return `the attempt ended ${text(ended.status) || 'without a status'}`;
  }
  return failed.length === 0 ? 'an unexpected outcome' : 'a failed attempt without errors';
}

function failedTests(report: Loose): FailedTest[] {
  const found: FailedTest[] = [];
  const walk = (suite: Loose): void => {
    for (const spec of records(suite.specs)) {
      for (const test of records(spec.tests)) {
        if (test.status !== 'unexpected') {
          continue;
        }
        const failed = records(test.results).filter(
          (result) => result.status !== 'passed' && result.status !== 'skipped',
        );
        const screenshotOnly =
          failed.length > 0 &&
          failed.every((result) => {
            const errors = records(result.errors);
            return (
              result.status === 'failed' && errors.length > 0 && errors.every(isScreenshotError)
            );
          });
        found.push({
          name: `${text(spec.file)} > ${text(spec.title)} [${text(test.projectName)}]`,
          screenshotOnly,
          cause: screenshotOnly ? '' : behaviouralCause(failed),
        });
      }
    }
    for (const child of records(suite.suites)) {
      walk(child);
    }
  };
  for (const suite of records(report.suites)) {
    walk(suite);
  }
  return found;
}

/** The verdict from the suite step's outcome and Playwright's JSON report (null when absent). */
export function classify(outcome: string, report: unknown): E2eVerdict {
  if (outcome === 'success') {
    return { verdict: 'pass', reasons: [], screenshotTests: [] };
  }
  if (outcome !== 'failure') {
    return {
      verdict: 'fail',
      reasons: [`the suite step ended ${outcome || 'without an outcome'}`],
      screenshotTests: [],
    };
  }
  if (!isLoose(report)) {
    return {
      verdict: 'fail',
      reasons: ['the suite failed and left no readable report'],
      screenshotTests: [],
    };
  }
  const reasons: string[] = [];
  const globalErrors = records(report.errors);
  if (globalErrors.length > 0) {
    reasons.push(`${String(globalErrors.length)} errors outside any test`);
  }
  const failed = failedTests(report);
  const behavioural = failed.filter((test) => !test.screenshotOnly);
  for (const test of behavioural) {
    reasons.push(`behavioural failure: ${test.name}: ${test.cause}`);
  }
  if (failed.length === 0 && reasons.length === 0) {
    reasons.push('the suite failed with no failed test in its report');
  }
  const screenshotTests = failed.filter((test) => test.screenshotOnly).map((test) => test.name);
  return reasons.length > 0
    ? { verdict: 'fail', reasons, screenshotTests }
    : { verdict: 'screenshots-only', reasons, screenshotTests };
}

function argValue(argv: readonly string[], name: string): string | undefined {
  const at = argv.indexOf(name);
  return at < 0 ? undefined : argv[at + 1];
}

function main(argv: readonly string[]): number {
  const outcome = argValue(argv, '--outcome') ?? '';
  const path = argValue(argv, '--report') ?? '';
  let report: unknown = null;
  if (path !== '' && existsSync(path)) {
    try {
      report = JSON.parse(readFileSync(path, 'utf8'));
    } catch {
      report = null;
    }
  }
  const result = classify(outcome, report);
  if (result.verdict === 'screenshots-only') {
    for (const name of result.screenshotTests) {
      console.log(`::warning title=Screenshot difference (D-924)::${name}`);
    }
    console.log(
      `e2e: ${String(result.screenshotTests.length)} tests differ only in screenshots; not blocking until the baselines are regenerated`,
    );
    return 0;
  }
  if (result.verdict === 'fail') {
    for (const reason of result.reasons) {
      console.log(`::error title=e2e::${reason}`);
    }
    return 1;
  }
  console.log('e2e: passed');
  return 0;
}

const invoked = process.argv[1];
if (invoked !== undefined && realpathSync(invoked) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
