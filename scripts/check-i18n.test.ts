import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ERROR_CODES } from '@citizenrun/shared';
import { FUNDING_TEMPLATE_IDS, RECORD_TEMPLATE_IDS } from '@citizenrun/shared/record';
import {
  catalogsFrom,
  checkCatalogs,
  checkFeatureCatalogs,
  collectUses,
  FALLBACK_TO_ENGLISH,
  findProblems,
  listSourceFiles,
  loadCatalogs,
  main,
  missingLocaleKeys,
} from './check-i18n.ts';
import type { Catalogs, Problem, ProblemKind, Use } from './check-i18n.ts';
import { BrandSchema } from './gen-brand.ts';
import { repoRoot } from './lib/repo-root.ts';

const DISPLAY_NAME = BrandSchema.parse(
  JSON.parse(readFileSync(join(repoRoot(), 'brand.json'), 'utf8')),
).displayName;
const CODES = ['invalid_request', 'rate_limited'];
const ERRORS = { invalid_request: 'Check it.', rate_limited: 'Wait.' };
const CONTEXT = { features: ['office'], dynamicKeys: [] };

function use(key: string, options: readonly string[] = [], namespace: string | null = null): Use {
  return { file: 'apps/mobile/src/features/office/a.tsx', line: 1, namespace, key, options };
}

function kinds(problems: readonly Problem[]): ProblemKind[] {
  return problems.map((problem) => problem.kind);
}

/** The one caution sentence (D-515); every fixture holds it, read, so only its own cases see it. */
const CAUTION = 'Confirm with your election office.';
const CAUTION_USE = use('confirmBeforeFiling', [], 'common');

function check(
  catalogs: Record<string, object>,
  uses: readonly Use[],
  context: { features: readonly string[]; dynamicKeys: readonly string[] } = CONTEXT,
): Problem[] {
  const common = { confirmBeforeFiling: CAUTION, ...catalogs.common };
  return checkCatalogs(
    catalogsFrom({ errors: ERRORS, ...catalogs, common }),
    [...uses, CAUTION_USE],
    CODES,
    [DISPLAY_NAME],
    context,
  );
}

const WORDING: readonly ProblemKind[] = ['advocacy', 'caution'];

/** The advocacy and caution problems of the catalogs, which hold the caution unless they set it. */
function wording(catalogs: Record<string, object>): Problem[] {
  const common = { confirmBeforeFiling: CAUTION, ...catalogs.common };
  return checkCatalogs(
    catalogsFrom({ ...catalogs, common }),
    [],
    [],
    [DISPLAY_NAME],
    CONTEXT,
  ).filter((problem) => WORDING.includes(problem.kind));
}

describe('checkCatalogs', () => {
  it('reports a key read in code that no catalog defines', () => {
    const problems = check({ common: { about: 'about' } }, [
      use('about'),
      use('missing', [], 'common'),
    ]);
    expect(kinds(problems)).toEqual(['undefined-key']);
    expect(problems[0]?.detail).toContain('common:missing');
  });

  it('reports an unread common key, but not an unread native key, error code or dynamic key', () => {
    const problems = check(
      {
        common: { about: 'about', spare: 'spare', listed: 'listed' },
        native: { permissions: { camera: 'x' } },
      },
      [use('about')],
      { features: [], dynamicKeys: ['common:listed'] },
    );
    expect(problems).toEqual([
      { kind: 'unused-key', detail: 'common:spare is defined but never read' },
    ]);
  });

  it('reports a plural key without its pair', () => {
    const problems = check({ common: { item_one: '{{count}} item' } }, [use('item', ['count'])]);
    expect(kinds(problems)).toEqual(['plural-pair']);
  });

  it('accepts a plural pair read by its base key', () => {
    const problems = check(
      { common: { item_one: '{{count}} item', item_other: '{{count}} items' } },
      [use('item', ['count'])],
    );
    expect(problems).toEqual([]);
  });

  it('reports a key deeper than three segments and a segment that is not camelCase', () => {
    const problems = check({ common: { a: { b: { c: { d: 'deep' } } }, Bad_Key: 'bad' } }, [
      use('a.b.c.d'),
      use('Bad_Key'),
    ]);
    expect(kinds(problems)).toEqual(['key-shape', 'key-shape']);
  });

  it('keeps the snake_case spelling of a registry code in the errors catalog', () => {
    const problems = check({}, [use('invalid_request', [], 'errors')]);
    expect(problems).toEqual([]);
  });

  it('nudge ids keep their spelling in the nudges catalog', () => {
    const problems = check(
      { nudges: { after_run: { text: 'Get deadline alerts on your phone.' } } },
      [use('after_run.text', [], 'nudges')],
      { features: ['nudges'], dynamicKeys: [] },
    );
    expect(problems).toEqual([]);
  });

  it('other snake_case segments still fail in nudges', () => {
    const problems = check(
      { nudges: { not_an_id: { text: 'Not a nudge.' } } },
      [use('not_an_id.text', [], 'nudges')],
      { features: ['nudges'], dynamicKeys: [] },
    );
    expect(kinds(problems)).toEqual(['key-shape']);
    expect(problems[0]?.detail).toContain('nudges:not_an_id.text');
  });

  it('nudge ids are not an exception elsewhere', () => {
    const problems = check(
      { feed: { after_run: { text: 'Get deadline alerts on your phone.' } } },
      [use('after_run.text', [], 'feed')],
      { features: ['feed'], dynamicKeys: [] },
    );
    expect(kinds(problems)).toEqual(['key-shape']);
    expect(problems[0]?.detail).toContain('feed:after_run.text');
  });

  it('reports a catalog that matches no feature folder', () => {
    const problems = check({ foo: { title: 'Foo' } }, [use('title', [], 'foo')]);
    expect(kinds(problems)).toEqual(['namespace']);
    expect(check({ office: { title: 'Office' } }, [use('title', [], 'office')])).toEqual([]);
  });

  it('accepts a calendar catalog whose keys are read', () => {
    const problems = check({ calendar: { feedName: '{{appName}} filing dates' } }, [
      use('feedName', ['appName'], 'calendar'),
    ]);
    expect(problems).toEqual([]);
    expect(kinds(check({ calendar: { spare: 'Spare.' } }, []))).toEqual(['unused-key']);
  });

  it('accepts the forms namespace', () => {
    const problems = check({ forms: { packetNotice: 'Prepared on {{date}}.' } }, [
      use('packetNotice', ['date'], 'forms'),
    ]);
    expect(problems).toEqual([]);
    const misspelled = check({ formz: { packetNotice: 'Prepared on {{date}}.' } }, [
      use('packetNotice', ['date'], 'formz'),
    ]);
    expect(kinds(misspelled)).toEqual(['namespace']);
  });

  it('reports an error code with no errors key', () => {
    const problems = checkCatalogs(
      catalogsFrom({
        errors: { invalid_request: 'Check it.' },
        common: { confirmBeforeFiling: CAUTION },
      }),
      [CAUTION_USE],
      CODES,
      [DISPLAY_NAME],
      CONTEXT,
    );
    expect(problems).toEqual([
      { kind: 'missing-error-key', detail: 'errors:rate_limited is missing for an error code' },
    ]);
  });

  it('reports an option the text does not interpolate', () => {
    const problems = check({ common: { aboutValue: 'about {{value}}' } }, [
      use('aboutValue', ['amount'], 'common'),
    ]);
    expect(kinds(problems)).toEqual(['interpolation']);
    expect(
      check({ common: { aboutValue: 'about {{value, number}}' } }, [
        use('aboutValue', ['value', 'count']),
      ]),
    ).toEqual([]);
  });

  it('reports a catalog value that writes the display name', () => {
    const problems = check({ common: { welcome: `Welcome to ${DISPLAY_NAME}` } }, [use('welcome')]);
    expect(kinds(problems)).toEqual(['brand']);
    expect(
      check({ common: { welcome: 'Welcome to {{appName}}' } }, [use('welcome', ['appName'])]),
    ).toEqual([]);
  });
});

describe('the election-law wording', () => {
  it('advocacy words in cards', () => {
    const problems = wording({ cards: { x: 'Vote for Dana.' } });
    expect(problems).toEqual([
      { kind: 'advocacy', detail: 'cards:x uses the words "vote for" (D-356)' },
    ]);
    expect(problems[0]?.detail).not.toContain('Dana');
  });

  it('whole words only', () => {
    expect(wording({ cards: { y: 'The election is soon.', z: 'Elected in 2019.' } })).toEqual([]);
    expect(wording({ cards: { u: 'Undefeated.', w: 'A voter for years.' } })).toEqual([]);
  });

  it('re-elect counts', () => {
    expect(kinds(wording({ notifications: { w: 'Re-elect the holder.' } }))).toEqual(['advocacy']);
    expect(
      wording({ notifications: { a: 'Vote against it.', b: 'Defeat them.' } }).map(
        (problem) => problem.detail,
      ),
    ).toEqual([
      'notifications:a uses the words "vote against" (D-356)',
      'notifications:b uses the words "defeat" (D-356)',
    ]);
  });

  it('other catalogs are not scanned for advocacy', () => {
    expect(wording({ office: { v: 'Who can vote for this office' } })).toEqual([]);
  });

  it('one caution sentence', () => {
    expect(
      wording({ office: { c: 'Confirm with your election office before you file.' } }),
    ).toEqual([
      {
        kind: 'caution',
        detail: 'office:c words the caution again; read common:confirmBeforeFiling (D-515)',
      },
    ]);
    expect(kinds(wording({ cards: { d: 'confirm with your election office' } }))).toEqual([
      'caution',
    ]);
  });

  it('the allowed caution keys', () => {
    expect(
      wording({
        common: {
          confirmBeforeFiling: CAUTION,
          ui: { closing: { closes: `Filing closes {{date}}. ${CAUTION}` } },
        },
        forms: { packetNotice: `Print it and sign it. ${CAUTION}` },
        notifications: {
          emailDeadlineReminder: { caution: CAUTION },
          emailDeadlineChanged: { caution: CAUTION },
        },
      }),
    ).toEqual([]);
  });

  it('the caution key must be exact', () => {
    expect(
      wording({ common: { confirmBeforeFiling: 'Confirm with your election office' } }),
    ).toEqual([
      {
        kind: 'caution',
        detail:
          'common:confirmBeforeFiling must be exactly "Confirm with your election office." (D-515)',
      },
    ]);
    expect(
      kinds(
        wording({ notifications: { emailDeadlineReminder: { caution: `${CAUTION} Today.` } } }),
      ),
    ).toEqual(['caution']);
    expect(
      checkCatalogs(catalogsFrom({ common: {} }), [], [], [DISPLAY_NAME], CONTEXT).filter(
        (problem) => problem.kind === 'caution',
      ),
    ).toEqual([{ kind: 'caution', detail: 'common:confirmBeforeFiling is missing (D-515)' }]);
  });

  it('the real catalogs pass', { timeout: 120_000 }, async () => {
    const problems = await findProblems(repoRoot());
    expect(problems.filter((problem) => WORDING.includes(problem.kind))).toEqual([]);
    expect(await main()).toBe(0);
  });
});

describe('collectUses', () => {
  it('reads literal keys from t calls, member t calls and i18nKey attributes', () => {
    const uses = collectUses([
      {
        path: 'apps/mobile/src/features/office/a.tsx',
        text: [
          "const { t } = useTranslation('office');",
          "t('title');",
          "i18n.t('common:about', { value: 1 });",
          't(`errors:not_found`);',
          't(dynamicKey);',
          'const a = <Trans i18nKey="summary" />;',
          "const b = <Trans i18nKey={'cards:alt.pay'} />;",
          "t('heading', 'fallback', { ns: 'cards', count: 2 });",
        ].join('\n'),
      },
    ]);
    expect(uses.map((item) => [item.namespace, item.key, item.options])).toEqual([
      ['office', 'title', []],
      ['common', 'about', ['value']],
      ['errors', 'not_found', []],
      ['office', 'summary', []],
      ['cards', 'alt.pay', []],
      ['cards', 'heading', ['ns', 'count']],
    ]);
    expect(uses[1]?.line).toBe(3);
  });

  it.each([
    ["t('one');"],
    ["i18n.t('one');"],
    ["t?.('one');"],
    ["t<string>('one');"],
    ["t\n  ('one');"],
    ["t /* why */ ('one');"],
    ["t // why\n  ('one');"],
    ['t(`one`);'],
  ])('reads a key however the call is written: %s', (text) => {
    const uses = collectUses([{ path: 'packages/shared/src/x.ts', text }]);
    expect(uses.map(({ key }) => key)).toEqual(['one']);
  });

  it('leaves the namespace unset when the file names none', () => {
    const uses = collectUses([{ path: 'packages/shared/src/x.ts', text: "t('notKnownYet');" }]);
    expect(uses.map((item) => item.namespace)).toEqual([null]);
  });
});

describe('listSourceFiles', () => {
  it('leaves out every generated folder and the catalogs', () => {
    const root = mkdtempSync(join(tmpdir(), 'check-i18n-'));
    try {
      for (const path of [
        'packages/shared/src/api/client.ts',
        'packages/shared/src/i18n/en/common.ts',
        'packages/cards/src/generated/index.ts',
        'packages/cards/src/card.tsx',
        'apps/mobile/src/screen.tsx',
      ]) {
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), 'export {};\n');
      }
      expect(listSourceFiles(root)).toEqual([
        'apps/mobile/src/screen.tsx',
        'packages/cards/src/card.tsx',
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('the feature catalogs', () => {
  /** A folder that passes the check: the caution, every error key and one feature folder. */
  function passingRoot(): string {
    const root = mkdtempSync(join(tmpdir(), 'check-i18n-feature-'));
    const files: Record<string, string> = {
      'packages/shared/src/i18n/en/common.ts': `export const common = { confirmBeforeFiling: ${JSON.stringify(CAUTION)} };\n`,
      'packages/shared/src/i18n/en/errors.ts': `export const errors = ${JSON.stringify(
        Object.fromEntries(Object.keys(ERROR_CODES).map((code) => [code, 'Not done.'])),
      )};\n`,
      // The funding keys are read by a computed name, so no code has to read them here.
      'packages/shared/src/i18n/dynamic-keys.ts': `export const DYNAMIC_KEYS = ${JSON.stringify([
        { key: 'funding:money.direct', reason: 'fixture' },
        { key: 'funding:notAKeyForm', reason: 'fixture' },
      ])};\n`,
      'apps/mobile/src/features/funding/index.ts': "t('common:confirmBeforeFiling');\n",
    };
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    return root;
  }

  async function run(root: string): Promise<{ code: number; printed: string[] }> {
    const printed: string[] = [];
    const log = vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
      printed.push(String(line));
    });
    try {
      return { code: await main(root), printed };
    } finally {
      log.mockRestore();
    }
  }

  it('feature catalogs are checked', { timeout: 30_000 }, async () => {
    const root = passingRoot();
    try {
      expect(await run(root)).toEqual({ code: 0, printed: [] });
      writeFileSync(
        join(root, 'packages/shared/src/i18n/en/funding.ts'),
        `export const funding = ${JSON.stringify({
          money: { direct: '{{committee}} spent {{amountCents, money}}.' },
          notAKeyForm: 'A note.',
        })};\n`,
      );
      const failed = await run(root);
      expect(failed.code).toBe(1);
      expect(failed.printed).toEqual([
        'key-shape: funding:notAKeyForm must be a template id (money.<id> in lower snake_case), a nested-phrase key, a publicPage. key or a ui. label',
        'wording: funding:money.direct spending_attribution: "{{committee}} spent"',
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('a feature catalog keeps an enumerated value and a template id in their own spelling', () => {
    const problems = check(
      {
        funding: {
          money: { earmarked_one: '{{count}} gift.', earmarked_other: '{{count}} gifts.' },
          ui: { channel: { earmarked_through: 'Passed on' } },
        },
      },
      [],
      {
        features: ['funding'],
        dynamicKeys: [
          'funding:money.earmarked_one',
          'funding:money.earmarked_other',
          'funding:ui.channel.earmarked_through',
        ],
      },
    );
    expect(problems).toEqual([]);
  });

  it('a feature catalog pairs its plural forms', () => {
    const problems = check({ record: { record: { too_few_one: 'One.' } } }, [], {
      features: ['record'],
      dynamicKeys: ['record:record.too_few_one'],
    });
    expect(problems).toEqual([
      { kind: 'plural-pair', detail: 'record:record.too_few_one has no record.too_few_other' },
    ]);
  });

  it('a method value with an identity word fails, and one naming another rule passes', () => {
    const problems = check(
      { method: { order: { noRank: 'No person is ranked.' }, ui: { lead: 'Foreign money.' } } },
      [],
      { features: ['method'], dynamicKeys: ['method:order.noRank', 'method:ui.lead'] },
    );
    expect(problems).toEqual([
      { kind: 'wording', detail: 'method:ui.lead identity: "Foreign money"' },
    ]);
  });
});

describe('the namespace folders', () => {
  /** A folder with the caution, every error key, one `office` feature folder and the given files. */
  function rootWith(files: Readonly<Record<string, string>>): string {
    const root = mkdtempSync(join(tmpdir(), 'check-i18n-pending-'));
    const all: Record<string, string> = {
      'packages/shared/src/i18n/en/common.ts': `export const common = { confirmBeforeFiling: ${JSON.stringify(CAUTION)} };\n`,
      'packages/shared/src/i18n/en/errors.ts': `export const errors = ${JSON.stringify(
        Object.fromEntries(Object.keys(ERROR_CODES).map((code) => [code, 'Not done.'])),
      )};\n`,
      'packages/shared/src/i18n/dynamic-keys.ts': 'export const DYNAMIC_KEYS = [];\n',
      'apps/mobile/src/features/office/index.ts': "t('common:confirmBeforeFiling');\n",
      ...files,
    };
    for (const [path, text] of Object.entries(all)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    return root;
  }

  const RECORD_CATALOGS = {
    'packages/shared/src/i18n/en/funding.ts':
      "export const funding = { publicPage: { committeeDescription: 'Committee' } };\n",
    'packages/shared/src/i18n/en/method.ts':
      "export const method = { publicPage: { correctionsDescription: 'Corrections.' } };\n",
    'packages/shared/src/i18n/en/record.ts':
      "export const record = { publicPage: { description: 'Record' } };\n",
  };
  const READS =
    "t('funding:publicPage.committeeDescription');\nt('method:publicPage.correctionsDescription');\nt('record:publicPage.description');\n";

  it('the record catalogs need their feature folders', { timeout: 30_000 }, async () => {
    const files = { ...RECORD_CATALOGS, 'packages/shared/src/web/meta.ts': READS };
    const root = rootWith(files);
    try {
      expect(await findProblems(root)).toEqual(
        ['funding', 'method', 'record'].map((name) => ({
          kind: 'namespace',
          detail: `catalog ${name} matches no feature folder and no fixed namespace`,
        })),
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
    const withFolders = rootWith({
      ...files,
      'apps/mobile/src/features/funding/index.ts': 'export {};\n',
      'apps/mobile/src/features/method/index.ts': 'export {};\n',
      'apps/mobile/src/features/record/index.ts': 'export {};\n',
    });
    try {
      expect(await findProblems(withFolders)).toEqual([]);
    } finally {
      rmSync(withFolders, { recursive: true, force: true });
    }
  });

  it(
    'the words that load on demand join their catalog, and only the code that loads with them reads them',
    { timeout: 30_000 },
    async () => {
      const problemsOf = async (path: string): Promise<Problem[]> => {
        const root = rootWith({
          'packages/shared/src/i18n/en/share.ts': "export const share = { button: 'Share' };\n",
          'packages/shared/src/i18n/en/on-demand/share.ts':
            "export const share = { done: 'Shared' };\n",
          'apps/mobile/src/features/share/components/button.tsx': "t('share:button');\n",
          'apps/mobile/src/features/share/screens/share-window.tsx': "t('share:done');\n",
          [path]: "t('share:done');\n",
        });
        try {
          return await findProblems(root);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      };
      expect(await problemsOf('apps/mobile/src/a.test.ts')).toEqual([]);
      expect(await problemsOf('apps/api/src/a.ts')).toEqual([]);
      const early = 'apps/mobile/src/features/feed/row.tsx';
      expect(await problemsOf(early)).toEqual([
        {
          kind: 'on-demand-key',
          detail: `${early} reads share:done, which has not loaded there`,
        },
      ]);
    },
  );

  it(
    'the server words join their catalog, and the app may not read them',
    { timeout: 30_000 },
    async () => {
      const office = 'packages/shared/src/i18n/en/office.ts';
      const server = 'packages/shared/src/i18n/en/server/office.ts';
      const files = {
        [office]: "export const office = { news: { row: 'A row.' } };\n",
        [server]:
          "export const office = { news: { push_one: 'A push.', push_other: 'Pushes.' } };\n",
        'apps/mobile/src/features/office/row.ts': "t('office:news.row');\n",
        'apps/worker/src/push.ts': "t('office:news.push', { count: 1 });\n",
      };
      const problemsOf = async (more: Readonly<Record<string, string>>): Promise<Problem[]> => {
        const root = rootWith({ ...files, ...more });
        try {
          return await findProblems(root);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      };
      expect(await problemsOf({})).toEqual([]);
      // A key read by the file's namespace, one handed on as a value, and one of a card or a shared
      // module: the app does not hold the words, so it would draw the key itself.
      const reads = {
        'apps/mobile/src/features/office/a.ts':
          "useTranslation('office');\nt('news.push', { count: 1 });\n",
        'packages/cards/src/b.ts': "export const LINE = 'office:news.push';\n",
        'packages/shared/src/web/c.ts': "t('office:news.push_one');\n",
      };
      expect(await problemsOf(reads)).toEqual(
        Object.keys(reads).map((file, index) => ({
          kind: 'server-key',
          detail: `${file} reads office:news.push${index === 2 ? '_one' : ''}, which only the server holds`,
        })),
      );
      // A test reads the full catalogs, and may read any key.
      expect(
        await problemsOf({ 'apps/mobile/src/a.test.ts': "t('office:news.push_one');\n" }),
      ).toEqual([]);
      expect(
        await problemsOf({
          'packages/shared/src/i18n/dynamic-keys.ts':
            "export const DYNAMIC_KEYS = [{ key: 'office:news.push_one', reason: 'fixture' }];\n",
        }),
      ).toEqual([
        {
          kind: 'server-key',
          detail:
            'packages/shared/src/i18n/dynamic-keys.ts reads office:news.push_one, which only the server holds',
        },
      ]);
      // The same key in both files: the app and the server could come to say different things.
      expect(
        await problemsOf({
          [server]:
            "export const office = { news: { push_one: 'A push.', push_other: 'Pushes.', row: 'B.' } };\n",
        }),
      ).toEqual([
        {
          kind: 'server-key',
          detail: 'office:news.row is in the app catalog and in the server one',
        },
      ]);
    },
  );

  it('another namespace without a folder still fails', { timeout: 30_000 }, async () => {
    const root = rootWith({
      'packages/shared/src/i18n/en/ledger.ts':
        "export const ledger = { publicPage: { title: 'Ledger' } };\n",
      'packages/shared/src/web/meta.ts': "t('ledger:publicPage.title');\n",
    });
    try {
      const problems = (await findProblems(root)).filter((p) => p.kind === 'namespace');
      expect(problems).toEqual([
        {
          kind: 'namespace',
          detail: 'catalog ledger matches no feature folder and no fixed namespace',
        },
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('fallback namespaces', { timeout: 30_000 }, async () => {
    expect(FALLBACK_TO_ENGLISH).toEqual(['funding', 'method', 'record']);
    const english = catalogsFrom({
      common: { about: 'about', close: 'Close' },
      funding: { publicPage: { committeeDescription: 'Committee' } },
      method: { title: 'How we count' },
      record: { publicPage: { description: 'Record' } },
    });
    // A second locale with no funding, method or record key, and one common key short.
    expect(
      missingLocaleKeys('es', english, catalogsFrom({ common: { about: 'acerca de' } })),
    ).toEqual([
      { kind: 'missing-locale-key', detail: 'common:close is missing from the es catalogs' },
    ]);
    // The same rule over a folder that holds a second locale.
    const root = rootWith({
      ...RECORD_CATALOGS,
      'packages/shared/src/web/meta.ts': READS,
      'apps/mobile/src/features/funding/index.ts': 'export {};\n',
      'apps/mobile/src/features/method/index.ts': 'export {};\n',
      'apps/mobile/src/features/record/index.ts': 'export {};\n',
      'packages/shared/src/i18n/es/common.ts': 'export const common = {};\n',
      'packages/shared/src/i18n/es/errors.ts': `export const errors = ${JSON.stringify(
        Object.fromEntries(Object.keys(ERROR_CODES).map((code) => [code, 'No se hizo.'])),
      )};\n`,
    });
    try {
      expect(await findProblems(root)).toEqual([
        {
          kind: 'missing-locale-key',
          detail: 'common:confirmBeforeFiling is missing from the es catalogs',
        },
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('the record wording (TEST-record-wording)', () => {
  let real: Catalogs | null = null;

  /** The repository's English catalogs, loaded once. */
  async function realCatalogs(): Promise<Catalogs> {
    real ??= await loadCatalogs(repoRoot());
    return real;
  }

  /** The record, funding and method catalogs of `catalogs`, each with the given keys added. */
  function withKeys(
    catalogs: Catalogs,
    added: Readonly<Record<string, Readonly<Record<string, string>>>>,
  ): Catalogs {
    const copy: Catalogs = new Map();
    for (const namespace of ['record', 'funding', 'method']) {
      const catalog = new Map(catalogs.get(namespace));
      for (const [key, value] of Object.entries(added[namespace] ?? {})) {
        catalog.set(key, value);
      }
      copy.set(namespace, catalog);
    }
    return copy;
  }

  function details(problems: readonly Problem[]): string[] {
    return problems.map((problem) => `${problem.kind}: ${problem.detail}`);
  }

  it(
    'every funding, record and method key passes the English scan',
    { timeout: 30_000 },
    async () => {
      const catalogs = await realCatalogs();
      expect(details(checkFeatureCatalogs('en', withKeys(catalogs, {})))).toEqual([]);
      for (const namespace of ['record', 'funding', 'method']) {
        expect(catalogs.get(namespace)?.size ?? 0, namespace).toBeGreaterThan(0);
      }
    },
  );

  it('the three basis lines are present', { timeout: 30_000 }, async () => {
    const keys = [...((await realCatalogs()).get('funding')?.keys() ?? [])];
    expect(keys.filter((key) => key.startsWith('money.basis_')).sort()).toEqual([
      'money.basis_connected_org',
      'money.basis_name',
      'money.basis_own_statement',
    ]);
  });

  it('money.limits and money.no_registration pass with "spent"', { timeout: 30_000 }, async () => {
    const funding = (await realCatalogs()).get('funding');
    expect(funding?.get('money.limits')).toContain(' spent.');
    expect(funding?.get('money.no_registration')).toContain(' spent ');
    const lines = details(checkFeatureCatalogs('en', await realCatalogs()));
    expect(lines.filter((line) => /money\.(limits|no_registration)\b/.test(line))).toEqual([]);
  });

  it('electionYear.primary passes', { timeout: 30_000 }, async () => {
    const catalogs = await realCatalogs();
    expect(catalogs.get('funding')?.get('electionYear.primary')).toBe('{{year}} primary');
    const lines = details(checkFeatureCatalogs('en', catalogs));
    expect(lines.filter((line) => line.includes('electionYear.'))).toEqual([]);
  });

  it('an unknown key in record fails', { timeout: 30_000 }, async () => {
    const catalogs = withKeys(await realCatalogs(), { record: { 'foo.bar': 'A note.' } });
    expect(details(checkFeatureCatalogs('en', catalogs))).toEqual([
      'key-shape: record:foo.bar must be a template id (record.<id> in lower snake_case), a nested-phrase key, a publicPage. key or a ui. label',
    ]);
  });

  it('a template-form key that is no template id fails', { timeout: 30_000 }, async () => {
    const catalogs = withKeys(await realCatalogs(), {
      record: { 'record.not_an_id': 'A line.' },
      funding: { 'money.not_an_id': 'A line.' },
    });
    expect(details(checkFeatureCatalogs('en', catalogs))).toEqual([
      'key-shape: record:record.not_an_id is not a template id',
      'key-shape: funding:money.not_an_id is not a template id',
    ]);
    const real = details(checkFeatureCatalogs('en', await realCatalogs()));
    expect(real.filter((line) => line.endsWith('is not a template id'))).toEqual([]);
  });

  it('a funding line "{{committee}} spent {{amountCents, money}}" fails spending_attribution', () => {
    const catalogs = catalogsFrom({
      funding: { money: { direct: '{{committee}} spent {{amountCents, money}}.' } },
    });
    expect(details(checkFeatureCatalogs('en', catalogs))).toEqual([
      'wording: funding:money.direct spending_attribution: "{{committee}} spent"',
    ]);
  });

  it('only _one and _other are plural suffixes', () => {
    const catalogs = catalogsFrom({
      record: { record: { one_or_two: 'A line.', one_or_three: 'A line.' } },
    });
    // record.one_or_two is a template id of its own: no plural pairing, no problem. A key of the same
    // form that names no template id is reported as that alone.
    expect(details(checkFeatureCatalogs('en', catalogs))).toEqual([
      'key-shape: record:record.one_or_three is not a template id',
    ]);
  });

  it('a template id or a nested phrase that ends in _other is one key', () => {
    const catalogs = catalogsFrom({
      funding: {
        money: { limit_other: 'A line.' },
        committeeKind: { pac_other: 'other PACs' },
        ui: { designation: { A: 'Authorized by a candidate', other: 'Other' } },
      },
    });
    expect(details(checkFeatureCatalogs('en', catalogs))).toEqual([]);
    const lower = catalogsFrom({ funding: { ui: { designation: { AB: 'Two letters' } } } });
    expect(details(checkFeatureCatalogs('en', lower))).toEqual([
      'key-shape: funding:ui.designation.AB a ui. label must be at most three camelCase segments, the last of which may be an enumerated value',
    ]);
  });

  it('every template id has a key', { timeout: 30_000 }, async () => {
    const catalogs = await realCatalogs();
    const ids: [string, readonly string[]][] = [
      ['funding', FUNDING_TEMPLATE_IDS],
      ['record', RECORD_TEMPLATE_IDS],
    ];
    for (const [namespace, list] of ids) {
      const catalog = catalogs.get(namespace);
      for (const id of list) {
        const bare = catalog?.has(id) === true;
        const pair = catalog?.has(`${id}_one`) === true && catalog.has(`${id}_other`);
        const either = catalog?.has(`${id}_one`) === true || catalog?.has(`${id}_other`) === true;
        // A bare key or an _one/_other pair, never both and never half a pair.
        expect(bare ? !either : pair, `${namespace}:${id}`).toBe(true);
      }
    }
  });

  it(
    'the earlier office, local, Form 3L, state and platform ids and channel keys are present',
    { timeout: 30_000 },
    async () => {
      const catalogs = await realCatalogs();
      const added: [string, readonly string[]][] = [
        [
          'funding',
          [
            'money.bundled',
            'money.bundled_people',
            'money.bundled_people_small',
            'money.state_summary',
            'money.state_row',
            'money.state_ie_support',
            'money.state_ie_oppose',
            'money.link_form3l',
            'money.link_state_report',
            'money.platform_total',
          ],
        ],
        [
          'record',
          [
            'record.documents_only',
            'record.no_recorded_votes',
            'record.approved_unanimous',
            'record.prior_office',
          ],
        ],
      ];
      for (const [namespace, ids] of added) {
        const catalog = catalogs.get(namespace);
        const listed: readonly string[] =
          namespace === 'funding' ? FUNDING_TEMPLATE_IDS : RECORD_TEMPLATE_IDS;
        for (const id of ids) {
          expect(listed, id).toContain(id);
          const bare = catalog?.has(id) === true;
          const one = catalog?.has(`${id}_one`) === true;
          const other = catalog?.has(`${id}_other`) === true;
          // A bare key or an _one/_other pair, never both.
          expect(bare ? !one && !other : one && other, `${namespace}:${id}`).toBe(true);
        }
      }
      const funding = catalogs.get('funding');
      for (const channel of ['bundled_3l', 'state_direct', 'state_ie']) {
        expect(funding?.has(`ui.channel.${channel}`), channel).toBe(true);
        expect(catalogs.get('method')?.has(`channel.${channel}`), channel).toBe(true);
        expect(catalogs.get('method')?.has(`channelSource.${channel}`), channel).toBe(true);
      }
      expect(funding?.has('ui.topicRows')).toBe(true);
      // What could not be checked is not said to the reader.
      expect(funding?.has('ui.topicLine.unchecked')).toBe(false);
      expect(funding?.has('ui.basis.reviewed')).toBe(true);
    },
  );
});

describe('check:i18n over the repository', () => {
  it('finds no problem', { timeout: 60_000 }, async () => {
    expect(await main()).toBe(0);
  });
});
