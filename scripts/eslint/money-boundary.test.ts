import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import { field } from './ast.ts';
import { restrictedImports } from './restricted-imports.ts';
import { repoRoot } from '../lib/repo-root.ts';

// TEST-money-no-ranking, the import rule (CTL-109): the feature's tables and SQL
// (`@citizenrun/db/records`) and its shared logic (`@citizenrun/shared/funding`) are imported only
// by the named readers, never from a feed, Explore, search, suggestion, score, tile, sitemap,
// training, moderation, preview or card path.

function isParser(value: unknown): value is Linter.Parser {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof field(value, 'parseForESLint') === 'function'
  );
}

const parser: unknown = tseslint.parser;
if (!isParser(parser)) {
  throw new Error('typescript-eslint provides no parser');
}

const linter = new Linter({ cwd: repoRoot() });

/** The rule ids that report on `code` in `filename`. */
function reports(filename: string, code: string): string[] {
  const messages = linter.verify(
    code,
    [{ files: ['**/*.{ts,tsx,mts,cts}'], languageOptions: { parser } }, ...restrictedImports],
    { filename },
  );
  const fatal = messages.find((message) => message.fatal === true);
  if (fatal !== undefined) {
    throw new Error(fatal.message);
  }
  return messages.map((message) => message.ruleId ?? 'none');
}

const DB = "import { personCycles } from '@citizenrun/db/records';\nexport { personCycles };";
const FUNDING =
  "import { defaultPeriod } from '@citizenrun/shared/funding';\nexport { defaultPeriod };";
const DB_RULE = 'ri-records-db/no-restricted-imports';
const SHARED_RULE = 'ri-records-shared/no-restricted-imports';

/** One file in each folder the rule closes to both entries. */
const REFUSED = [
  'apps/api/src/services/feed/rank.ts',
  'apps/api/src/services/explore/list.ts',
  'apps/api/src/services/search/query.ts',
  'apps/api/src/services/suggestions/build.ts',
  'apps/worker/src/jobs/score/offices.ts',
  'apps/worker/src/jobs/feed/build.ts',
  'apps/worker/src/jobs/suggestions/build.ts',
  'apps/worker/src/jobs/notify/event.ts',
  'apps/worker/src/jobs/sitemap/build.ts',
  'apps/worker/src/jobs/tiles/prewarm.ts',
  'apps/worker/src/jobs/ml/export.ts',
  'apps/worker/src/jobs/moderate/post.ts',
  'apps/api/src/web/og.ts',
  'packages/cards/src/model/office.ts',
  'packages/shared/src/feed/score.ts',
  'packages/shared/src/scoring/ease.ts',
  'packages/shared/src/search/normalize.ts',
  'packages/shared/src/text/lines.ts',
  'packages/db/src/sql/tiles.ts',
  'packages/db/src/sql/search.ts',
  'apps/mobile/src/features/feed/view-models/use-feed.ts',
  'apps/mobile/src/features/explore/view-models/use-explore.ts',
  'apps/mobile/src/features/search/view-models/use-search.ts',
  'apps/mobile/src/features/office/view-models/use-office.ts',
];

/** The named readers, open to both entries. */
const ALLOWED = [
  'apps/api/src/services/funding/person-money.ts',
  'apps/api/src/services/people/record-keys.ts',
  'apps/api/src/services/offices/record-pointers.ts',
  'apps/worker/src/jobs/records/money-load.ts',
];

describe('the money import boundary', () => {
  it.each(REFUSED)('both entries are refused from %s', (file) => {
    expect(reports(file, DB)).toContain(DB_RULE);
    expect(reports(file, FUNDING)).toContain(SHARED_RULE);
  });

  it.each(ALLOWED)('both entries are allowed from %s', (file) => {
    expect(reports(file, DB)).not.toContain(DB_RULE);
    expect(reports(file, FUNDING)).not.toContain(SHARED_RULE);
  });

  it('the pointer presenters take the logic and never the tables', () => {
    const file = 'apps/mobile/src/ui/present/present-funding.ts';
    expect(reports(file, FUNDING)).not.toContain(SHARED_RULE);
    expect(reports(file, DB)).toContain(DB_RULE);
  });

  it.each(REFUSED.map((file) => file.replace(/\.ts$/, '.test.ts')))(
    'both entries are allowed in a test file: %s',
    (file) => {
      expect(reports(file, DB)).not.toContain(DB_RULE);
      expect(reports(file, FUNDING)).not.toContain(SHARED_RULE);
    },
  );
});

// TEST-records-no-ranking, the import rule (CTL-109, 12c 13.2, D-591 item 1): the record logic
// (`@citizenrun/shared/record`) and the feature's tables and SQL are refused from every ranking,
// feed, search, suggestion, score, tile, sitemap, training, moderation, preview and card path, and
// from the office, admin, feed, Explore and search features of the app.

const RECORD =
  "import { personClaimsKey } from '@citizenrun/shared/record';\nexport { personClaimsKey };";

/** One file in each folder of 13.2's forbidden list. */
const RECORD_REFUSED = [...REFUSED, 'apps/mobile/src/features/admin/view-models/use-admin.ts'];

/** The named record readers. */
const RECORD_ALLOWED = [
  'apps/api/src/services/records/record-scope.ts',
  'apps/api/src/services/records/web-status.ts',
  'apps/worker/src/jobs/records/record-notices-send.ts',
];

describe('the record import boundary', () => {
  it.each(RECORD_REFUSED)('both record entries are refused from %s', (file) => {
    expect(reports(file, DB)).toContain(DB_RULE);
    expect(reports(file, RECORD)).toContain(SHARED_RULE);
  });

  it.each(RECORD_ALLOWED)('both record entries are allowed from %s', (file) => {
    expect(reports(file, DB)).not.toContain(DB_RULE);
    expect(reports(file, RECORD)).not.toContain(SHARED_RULE);
  });

  it('the office summary SQL reads the card statement and nothing else of the feature', () => {
    const file = 'packages/db/src/sql/civic.ts';
    const surface =
      "import { recordsLiveOfficeIds } from './record-surface.ts';\nexport { recordsLiveOfficeIds };";
    const records = "import { bodyOfficesSql } from './records.ts';\nexport { bodyOfficesSql };";
    expect(reports(file, surface)).toEqual([]);
    expect(reports(file, records).length).toBeGreaterThan(0);
  });

  it('the record logic is open to the record feature and the presenters, closed to the office feature', () => {
    for (const file of [
      'apps/mobile/src/features/record/view-models/use-record.ts',
      'apps/mobile/src/ui/present/present-record.ts',
    ]) {
      expect(reports(file, RECORD), file).not.toContain(SHARED_RULE);
    }
    expect(reports('apps/mobile/src/features/office/view-models/use-office.ts', RECORD)).toContain(
      SHARED_RULE,
    );
  });

  it.each(RECORD_REFUSED.map((file) => file.replace(/\.ts$/, '.test.ts')))(
    'both record entries are allowed in a test file: %s',
    (file) => {
      expect(reports(file, DB)).not.toContain(DB_RULE);
      expect(reports(file, RECORD)).not.toContain(SHARED_RULE);
    },
  );
});
