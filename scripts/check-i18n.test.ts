import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ERROR_CODES } from '@citizenrun/shared';
import {
  catalogsFrom,
  checkCatalogs,
  collectUses,
  findProblems,
  listSourceFiles,
  main,
  PENDING_FEATURE_NAMESPACES,
} from './check-i18n.ts';
import type { Problem, ProblemKind, Use } from './check-i18n.ts';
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

  it('the real catalogs pass', { timeout: 30_000 }, async () => {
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

describe('the pending feature namespaces', () => {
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

  it('a pending feature namespace needs no folder', { timeout: 30_000 }, async () => {
    const root = rootWith({ ...RECORD_CATALOGS, 'packages/shared/src/web/meta.ts': READS });
    try {
      const problems = await findProblems(root);
      expect(problems).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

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

  it('the pending list is the three record catalogs', () => {
    expect(PENDING_FEATURE_NAMESPACES).toEqual(['funding', 'method', 'record']);
  });

  it('a pending namespace is still checked', { timeout: 30_000 }, async () => {
    const root = rootWith({
      'packages/shared/src/i18n/en/funding.ts':
        "export const funding = { publicPage: { committeeDescription: 'Committee' } };\n",
    });
    try {
      expect(await findProblems(root)).toEqual([
        {
          kind: 'unused-key',
          detail: 'funding:publicPage.committeeDescription is defined but never read',
        },
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('check:i18n over the repository', () => {
  it('finds no problem', { timeout: 30_000 }, async () => {
    expect(await main()).toBe(0);
  });
});
