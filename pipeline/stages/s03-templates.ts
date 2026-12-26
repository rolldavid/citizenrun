// Stage 3 (PIPE-templates): validate each state's template, ground its quotes and write the
// normalised template with one mark per cited value, and the quote list.
import { join, resolve, sep } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import type { StateRules } from '@citizenrun/rules';
import { BDistrictSchema, BJurisdictionSchema } from '@citizenrun/shared';
import type { RunContext, StageModule, StageResult } from '../lib/runner.ts';
import { HI_SALARY_REPORT } from '../pay/appropriations.ts';
import { HI_DATASET, HI_EDITION, isHawaiiReport } from '../pay/hawaii-salaries.ts';
import { datasetEntry } from '../sources/dataset.ts';
import { applyTemplateChecks, readTemplateChecks } from '../templates/checked.ts';
import { citedNodes } from '../templates/cited.ts';
import type { TemplateError } from '../templates/errors.ts';
import { crossCheckNyLaws } from '../templates/ny-law.ts';
import {
  previousRules,
  preserveRuleChecks,
  ruleReceipts,
  RULE_CHECKS_FILE,
} from '../templates/rule-checks.ts';
import { groundCited } from '../templates/ground.ts';
import type { GroundItem, GroundedMark, PreviousMarks } from '../templates/ground.ts';
import { TEMPLATE_FAMILIES } from '../templates/families.ts';
import {
  checkFragment,
  fragmentFileName,
  fragmentIdOfFile,
  fragmentPath,
  mergeFragments,
  placeholderErrors,
  serializeTemplate,
} from '../templates/fragments.ts';
import {
  defaultTemplatesDir,
  isTemplateFolder,
  listTemplateFiles,
  listYamlFiles,
  readFragmentFiles,
  readTemplateFile,
  scanTemplateDir,
} from '../templates/load.ts';
import { S03_FILES, TemplateOutputSchema, readTemplateOutput } from '../templates/output.ts';
import type { QuoteRow, TemplateOutput } from '../templates/output.ts';
import { checkTemplateNameRules } from '../templates/name-rules.ts';
import type { NameRuleCheckResult } from '../templates/name-rules.ts';
import { validateTemplateText } from '../templates/validate.ts';
import type { ValidateResult } from '../templates/validate.ts';
import { repoRoot } from './shared/repo.ts';
import { loadReferenceIds } from './shared/reference.ts';
import { StageFileInvalid, loadStageRows } from './shared/stage-io.ts';

export { S03_FILES } from '../templates/output.ts';

export type S03Deps = {
  readonly templatesDir: string;
  readonly rulesFor: (state: string) => StateRules | null;
  readonly loadReference: () => Promise<{
    officeTypeIds: ReadonlySet<string>;
    powerIds: ReadonlySet<string>;
  }>;
};

export type TemplateCheckLine = {
  readonly state: string;
  readonly ok: boolean;
  readonly errors: readonly TemplateError[];
};

const TEMPLATE_VALID = 'template_valid';
export const NAME_RULES_MATCHED = 'name_rules_matched';
/** The paths a failed `template_valid` or `name_rules_matched` check names in its detail. */
const DETAIL_PATHS = 5;

function fixturesDir(): string {
  return join(repoRoot(), 'pipeline', 'templates', '__fixtures__');
}

/** True only for a file under the template fixtures folder, where placeholders are allowed. */
function isFixturePath(path: string): boolean {
  return resolve(path).startsWith(`${resolve(fixturesDir())}${sep}`);
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

async function validateFile(
  deps: S03Deps,
  reference: Awaited<ReturnType<S03Deps['loadReference']>>,
  state: string,
  path: string,
): Promise<ValidateResult> {
  const ctx = {
    state,
    officeTypeIds: reference.officeTypeIds,
    powerIds: reference.powerIds,
    rules: deps.rulesFor(state),
    isFixture: isFixturePath(path),
  };
  if (!(await isTemplateFolder(path))) {
    return validateTemplateText(await readTemplateFile(path), ctx);
  }
  // A folder state: merged from its fragments, every error named by the fragment it comes from;
  // placeholders are refused before the merge, as before the parse of a single file.
  const fragments = await readFragmentFiles(path);
  if (!ctx.isFixture) {
    const placeholders = fragments.flatMap(({ file, text }) => placeholderErrors(file, text));
    if (placeholders.length > 0) {
      return { ok: false, errors: placeholders };
    }
  }
  const read = mergeFragments(fragments);
  if (!read.ok) {
    return { ok: false, errors: read.errors };
  }
  const result = validateTemplateText(serializeTemplate(read.template), ctx);
  return result.ok
    ? result
    : {
        ok: false,
        errors: result.errors.map((error) => ({
          path: fragmentPath(error.path, read.provenance),
          message: error.message,
        })),
      };
}

function failedCheck(errors: readonly TemplateError[]): StageResult {
  const paths = errors.slice(0, DETAIL_PATHS).map((error) => error.path);
  return {
    files: [],
    checks: [
      {
        name: TEMPLATE_VALID,
        passed: false,
        detail: `errors=${String(errors.length)} paths=${paths.join(',')}`,
      },
    ],
    datasets: {},
  };
}

function failedNameRulesCheck(result: NameRuleCheckResult): StageResult {
  const paths = result.unmatched.slice(0, DETAIL_PATHS).map((rule) => rule.path);
  return {
    files: [],
    checks: [
      { name: TEMPLATE_VALID, passed: true, detail: 'errors=0' },
      {
        name: NAME_RULES_MATCHED,
        passed: false,
        detail: `unmatched=${String(result.unmatched.length)} checked=${String(result.checked)} paths=${paths.join(',')}`,
      },
    ],
    datasets: {},
  };
}

async function previousMarks(ctx: RunContext, state: string): Promise<PreviousMarks | null> {
  let previous: TemplateOutput | null;
  try {
    previous = await readTemplateOutput(ctx, state);
  } catch (error) {
    if (error instanceof StageFileInvalid) {
      ctx.log.warn('templates.previous_unreadable', { state });
      return null;
    }
    throw error;
  }
  if (previous === null) {
    return null;
  }
  const marks: Record<string, GroundedMark & { source_url: string; quote: string }> = {};
  for (const { path, node } of citedNodes(previous.template)) {
    const mark = previous.grounded[path];
    if (mark !== undefined) {
      marks[path] = { ...mark, source_url: node.source_url, quote: node.quote };
    }
  }
  return marks;
}

/** Stage 3 over the templates of `deps.templatesDir`, with the rules modules `deps.rulesFor` gives. */
export function makeS03Templates(deps: S03Deps): StageModule {
  let reference: ReturnType<S03Deps['loadReference']> | null = null;
  const loadReference = () => (reference ??= deps.loadReference());
  return {
    id: 's03-templates',
    milestone: 2,
    blockingChecks: [TEMPLATE_VALID, NAME_RULES_MATCHED],
    async states() {
      return (await listTemplateFiles(deps.templatesDir)).map((file) => file.state);
    },
    async run(ctx, state, opts): Promise<StageResult> {
      const file = (await listTemplateFiles(deps.templatesDir)).find(
        (entry) => entry.state === state,
      );
      if (file === undefined) {
        return failedCheck([{ path: 'file', message: 'the state has no template file' }]);
      }
      const validated = await validateFile(deps, await loadReference(), state, file.path);
      if (!validated.ok) {
        return failedCheck(validated.errors);
      }
      const template = validated.template;
      const jurisdictions = await loadStageRows(
        ctx,
        's01-base',
        state,
        'jurisdictions',
        BJurisdictionSchema,
      );
      let nameRules: NameRuleCheckResult | null = null;
      if (jurisdictions !== null) {
        const districts =
          (await loadStageRows(ctx, 's01-base', state, 'districts', BDistrictSchema)) ?? [];
        nameRules = checkTemplateNameRules(template, jurisdictions, districts);
        if (nameRules.unmatched.length > 0) {
          ctx.log.warn('templates.name_rules_unmatched', {
            state,
            unmatched: nameRules.unmatched.length,
            checked: nameRules.checked,
            paths: nameRules.unmatched.slice(0, DETAIL_PATHS).map((rule) => rule.path),
          });
          return failedNameRulesCheck(nameRules);
        }
      }
      const nodes = citedNodes(template);
      const previous = await previousMarks(ctx, state);
      // PIPE-templates, re-grounding on change: the daily crawl's later re-checks (PIPE-confidence).
      const probes = await previousRules(ctx, state, nodes);
      const rulePaths = new Set(probes.map((p) => p.path));
      const outages = new Set<string>();
      const browserRules = new Map<GroundItem, GroundedMark>();
      const allMarks = await groundCited(ctx, [...nodes, ...probes], {
        state,
        previous,
        rulePaths,
        browserRules,
        outages,
      });
      const templateMarks = Object.fromEntries(
        Object.entries(allMarks).filter(([key]) => !rulePaths.has(key)),
      );
      const senate = await crossCheckNyLaws(ctx, state, probes, allMarks);
      for (const check of senate) if (check.result !== 'agrees') outages.delete(check.id);
      const templateChecks = await readTemplateChecks(ctx, state);
      const receipts = await preserveRuleChecks(
        ctx,
        state,
        probes,
        ruleReceipts(state, probes, allMarks, ctx.now, browserRules),
        outages,
        templateChecks,
      );
      const { marks } = applyTemplateChecks(nodes, templateMarks, templateChecks);
      const output: TemplateOutput = TemplateOutputSchema.parse({
        schema_version: 1,
        state,
        template,
        grounded: marks,
        checked_at: ctx.now.toISOString(),
      });
      const rows: QuoteRow[] = nodes
        .map(({ path, node }) => {
          const mark = marks[path];
          return {
            path,
            source_url: node.source_url,
            citation: node.citation,
            grounded: mark?.grounded ?? false,
            reason: mark?.reason ?? 'fetch_error',
            checked_at: mark?.checked_at ?? null,
          };
        })
        .sort((a, b) => byteOrder(a.path, b.path));
      const templateFile = await opts.out.writeRows(S03_FILES.template, [output]);
      const quotesFile = await opts.out.writeRows(S03_FILES.quotes, rows);
      const files = [templateFile, quotesFile];
      if (senate.length) {
        files.push(await opts.out.writeRows('ny_openleg_checks', senate));
        ctx.log.info('templates.ny_openleg_checks', {
          citations: senate.length,
          agrees: senate.filter((r) => r.result === 'agrees').length,
          differs: senate.filter((r) => r.result === 'differs').length,
          denied: senate.filter((r) => r.result === 'denied').length,
          invalid: senate.filter((r) => r.result === 'invalid').length,
          limited: senate.filter((r) => r.result === 'limited').length,
          unavailable: senate.filter((r) => r.result === 'unavailable').length,
        });
      }
      if (receipts.length) {
        files.push(await opts.out.writeRows(RULE_CHECKS_FILE, receipts));
        const valid = receipts.filter((r) => r.reason === 'grounded');
        ctx.log.info('templates.calendar_checks', {
          state,
          citations: receipts.length,
          grounded: valid.length,
          carried: receipts.filter((r) => r.reason === 'carried').length,
          pages: new Set(probes.map((p) => p.node.source_url)).size,
          elections: valid.reduce((n, r) => n + r.elections, 0),
          tracks: valid.reduce((n, r) => n + r.tracks, 0),
          fields: valid.reduce((n, r) => n + r.fields, 0),
        });
      }
      const grounded = rows.filter((row) => row.reason === 'grounded').length;
      const carried = rows.filter((row) => row.reason === 'carried').length;
      return {
        files,
        checks: [
          { name: TEMPLATE_VALID, passed: true, detail: 'errors=0' },
          {
            name: NAME_RULES_MATCHED,
            passed: true,
            detail:
              nameRules === null
                ? 'units_absent'
                : `unmatched=0 checked=${String(nameRules.checked)}`,
          },
          {
            name: 'quotes',
            passed: true,
            detail: `grounded=${String(grounded)} carried=${String(carried)} ungrounded=${String(rows.length - grounded - carried)}`,
          },
        ],
        datasets:
          state === 'HI' && rows.some((r) => r.grounded && isHawaiiReport(r.source_url))
            ? {
                [HI_DATASET]: {
                  ...datasetEntry(ctx, HI_DATASET, HI_EDITION),
                  source_url: HI_SALARY_REPORT,
                },
              }
            : {},
      };
    },
  };
}

let defaultModule: StageModule | null = null;

function defaultS03(): StageModule {
  defaultModule ??= makeS03Templates({
    templatesDir: defaultTemplatesDir(),
    rulesFor,
    loadReference: () => loadReferenceIds(repoRoot()),
  });
  return defaultModule;
}

/** Stage 3 over `data/templates/` with the registered rules modules; built on first use. */
export const s03Templates: StageModule = {
  id: 's03-templates',
  milestone: 2,
  blockingChecks: [TEMPLATE_VALID, NAME_RULES_MATCHED],
  states: (ctx) => defaultS03().states(ctx),
  run: (ctx, state, opts) => defaultS03().run(ctx, state, opts),
};

const UNKNOWN_FILE = 'a template folder holds only state.yaml and the family fragments';

/**
 * `templates --check`: every template validated with its registered module, with no fetch and no
 * bucket, one line per state (a file `<st>.yaml` or a folder `<st>/` with `state.yaml`) in the
 * byte order of the file names; a `.yaml` file not named `<st>.yaml` is a failing line with path
 * `file`, and so is a file beside a folder that holds `state.yaml`. After the states, a folder
 * without `state.yaml` has one line per fragment, `<ST>/<family>`, checked alone, and a failing
 * line with path `file` for each other file it holds.
 */
export async function checkTemplates(deps: S03Deps): Promise<readonly TemplateCheckLine[]> {
  const reference = await deps.loadReference();
  const scan = await scanTemplateDir(deps.templatesDir);
  const files = new Map(scan.files.map((file) => [file.name, file]));
  const complete = new Map(
    scan.folders
      .filter((folder) => folder.complete)
      .map((folder) => [`${folder.state.toLowerCase()}.yaml`, folder]),
  );
  const names = [
    ...new Set([...(await listYamlFiles(deps.templatesDir)), ...complete.keys()]),
  ].sort(byteOrder);
  const lines: TemplateCheckLine[] = [];
  for (const name of names) {
    const file = files.get(name);
    const folder = complete.get(name);
    if (file !== undefined && folder !== undefined) {
      lines.push({
        state: file.state,
        ok: false,
        errors: [
          {
            path: 'file',
            message: 'the state is both a template file and a folder with state.yaml',
          },
        ],
      });
      continue;
    }
    const template = file ?? folder;
    if (template === undefined) {
      lines.push({
        state: name.slice(0, -'.yaml'.length),
        ok: false,
        errors: [{ path: 'file', message: 'a template file is named <st>.yaml' }],
      });
      continue;
    }
    const result = await validateFile(deps, reference, template.state, template.path);
    lines.push({ state: template.state, ok: result.ok, errors: result.ok ? [] : result.errors });
  }
  for (const folder of scan.folders.filter((item) => !item.complete)) {
    const isFixture = isFixturePath(folder.path);
    for (const family of TEMPLATE_FAMILIES) {
      const name = fragmentFileName(family);
      if (!folder.files.includes(name)) {
        continue;
      }
      const text = await readTemplateFile(join(folder.path, name));
      const result = checkFragment(text, family, reference, { state: folder.state, isFixture });
      lines.push({
        state: `${folder.state}/${family}`,
        ok: result.ok,
        errors: result.ok ? [] : result.errors,
      });
    }
    for (const name of folder.files) {
      if (fragmentIdOfFile(name) === null) {
        lines.push({
          state: `${folder.state}/${name}`,
          ok: false,
          errors: [{ path: 'file', message: UNKNOWN_FILE }],
        });
      }
    }
  }
  return lines;
}
