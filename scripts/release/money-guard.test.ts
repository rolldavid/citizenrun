import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { repoRoot } from '../lib/repo-root.ts';
import {
  FUNDING_FOLDER,
  RELEASE_FILE,
  decide,
  hasMoneySection,
  main,
  parseMode,
} from './money-guard.ts';
import type { GuardFacts } from './money-guard.ts';

const NOTES_WITH =
  '# Review notes\n\nText.\n\n## Funding\n\nFiled facts about named committees.\n\n## Demo path\n\nOpen a page.\n';
const NOTES_EMPTY_SECTION = '# Review notes\n\n## Funding\n\n\n## Demo path\n\nOpen a page.\n';
const NOTES_WITHOUT = '# Review notes\n\nText.\n\n## Demo path\n\nOpen a page.\n';

const withFunding = (facts: Partial<GuardFacts> = {}): GuardFacts => ({
  treeHasFunding: true,
  reviewNotes: null,
  approvedRuntimeVersion: null,
  ...facts,
});

describe('hasMoneySection', () => {
  it('a heading with lines under it is a money section', () => {
    expect(hasMoneySection(NOTES_WITH)).toBe(true);
    expect(hasMoneySection('## Funding\nOne line at the end')).toBe(true);
    expect(hasMoneySection('## Funding\r\n\r\nWindows lines\r\n')).toBe(true);
  });

  it('a heading with nothing under it before the next heading is not a money section', () => {
    expect(hasMoneySection(NOTES_EMPTY_SECTION)).toBe(false);
    expect(hasMoneySection('## Funding\n   \n')).toBe(false);
    expect(hasMoneySection(NOTES_WITHOUT)).toBe(false);
    // Only a line exactly `## Funding` opens the section.
    expect(hasMoneySection('## Funding sources\nText\n')).toBe(false);
    expect(hasMoneySection('### Funding\nText\n')).toBe(false);
  });
});

describe('decide', () => {
  it('a tree with the funding folder and a null value refuses the update', () => {
    expect(decide({ mode: 'update', runtime: 'r1' }, withFunding())).toEqual({
      allowed: false,
      reason: 'runtime_not_approved',
    });
  });

  it('an approved runtime passes the update for that runtime only', () => {
    const facts = withFunding({ approvedRuntimeVersion: 'r1' });
    expect(decide({ mode: 'update', runtime: 'r1' }, facts)).toEqual({
      allowed: true,
      reason: 'runtime_approved',
    });
    expect(decide({ mode: 'update', runtime: 'r2' }, facts)).toEqual({
      allowed: false,
      reason: 'runtime_not_approved',
    });
  });

  it('a submission whose review notes lack the money section is refused, and one whose notes have it passes', () => {
    const submit = { mode: 'submit', reviewNotesPath: 'notes.md' } as const;
    expect(decide(submit, withFunding({ reviewNotes: NOTES_WITHOUT }))).toEqual({
      allowed: false,
      reason: 'notes_lack_money_section',
    });
    expect(decide(submit, withFunding({ reviewNotes: NOTES_EMPTY_SECTION }))).toEqual({
      allowed: false,
      reason: 'notes_lack_money_section',
    });
    expect(decide(submit, withFunding({ reviewNotes: NOTES_WITH }))).toEqual({
      allowed: true,
      reason: 'notes_have_money_section',
    });
  });

  it('a missing review-notes file refuses the submission with notes_missing', () => {
    expect(
      decide({ mode: 'submit', reviewNotesPath: 'gone.md' }, withFunding({ reviewNotes: null })),
    ).toEqual({ allowed: false, reason: 'notes_missing' });
  });

  it('a tree without the folder passes both', () => {
    const facts: GuardFacts = {
      treeHasFunding: false,
      reviewNotes: null,
      approvedRuntimeVersion: null,
    };
    expect(decide({ mode: 'update', runtime: 'r1' }, facts)).toEqual({
      allowed: true,
      reason: 'no_money_screens',
    });
    expect(decide({ mode: 'submit', reviewNotesPath: 'gone.md' }, facts)).toEqual({
      allowed: true,
      reason: 'no_money_screens',
    });
  });
});

describe('parseMode', () => {
  it('reads the two modes and refuses anything else', () => {
    expect(parseMode(['submit', '--review-notes', 'a.md'])).toEqual({
      mode: 'submit',
      reviewNotesPath: 'a.md',
    });
    expect(parseMode(['update', '--runtime', 'r1'])).toEqual({ mode: 'update', runtime: 'r1' });
    for (const argv of [
      [],
      ['update'],
      ['update', '--runtime'],
      ['update', '--runtime', ''],
      ['update', '--review-notes', 'a.md'],
      ['submit', '--runtime', 'r1'],
      ['update', '--runtime', 'r1', 'extra'],
      ['publish', '--runtime', 'r1'],
    ]) {
      expect(parseMode(argv), argv.join(' ')).toBeNull();
    }
  });
});

describe('release/money-binary.json', () => {
  it('holds exactly a null approved runtime and a newline', () => {
    expect(readFileSync(join(repoRoot(), RELEASE_FILE), 'utf8')).toBe(
      '{ "approvedRuntimeVersion": null }\n',
    );
  });
});

describe('main in a temporary repository', () => {
  const dirs: string[] = [];
  let printed: string[] = [];

  beforeEach(() => {
    printed = [];
    vi.spyOn(console, 'log').mockImplementation((...parts: unknown[]) => {
      printed.push(parts.map(String).join(' '));
    });
    vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => {
      printed.push(parts.map(String).join(' '));
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(() => {
    for (const dir of dirs) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function git(cwd: string, args: readonly string[]): void {
    execFileSync(
      'git',
      [
        '-c',
        'user.name=fixture',
        '-c',
        'user.email=',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'core.hooksPath=/dev/null',
        ...args,
      ],
      {
        cwd,
        stdio: 'ignore',
        env: {
          ...process.env,
          GIT_DIR: undefined,
          GIT_WORK_TREE: undefined,
          GIT_INDEX_FILE: undefined,
        },
      },
    );
  }

  function write(dir: string, path: string, text: string): void {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), text);
  }

  /** A repository whose one commit holds the release file and, when asked, the funding folder. */
  function repository(opts: { funding: boolean; release: string }): string {
    const dir = mkdtempSync(join(tmpdir(), 'money-guard-'));
    dirs.push(dir);
    git(dir, ['init', '-q']);
    write(dir, RELEASE_FILE, opts.release);
    write(dir, 'README.md', 'fixture\n');
    if (opts.funding) {
      write(dir, `${FUNDING_FOLDER}/x.ts`, 'export {};\n');
    }
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-q', '-m', 'fixture']);
    return dir;
  }

  it('reads the folder from the commit: with it a null value refuses the update, without it both pass', async () => {
    const without = repository({ funding: false, release: '{ "approvedRuntimeVersion": null }\n' });
    // An untracked funding folder in the working directory does not change the verdict.
    write(without, `${FUNDING_FOLDER}/untracked.ts`, 'export {};\n');
    expect(await main(['update', '--runtime', 'r1'], without)).toBe(0);
    expect(await main(['submit', '--review-notes', join(without, 'gone.md')], without)).toBe(0);
    expect(printed).toEqual([
      'money-guard update: allowed no_money_screens',
      'money-guard submit: allowed no_money_screens',
    ]);

    printed = [];
    const withFolder = repository({
      funding: true,
      release: '{ "approvedRuntimeVersion": null }\n',
    });
    expect(await main(['update', '--runtime', 'r1'], withFolder)).toBe(1);
    expect(printed).toEqual(['money-guard update: refused runtime_not_approved']);
  });

  it('an approved runtime in the commit passes its update only; an invalid release file refuses it', async () => {
    const approved = repository({ funding: true, release: '{ "approvedRuntimeVersion": "r1" }\n' });
    expect(await main(['update', '--runtime', 'r1'], approved)).toBe(0);
    expect(await main(['update', '--runtime', 'r2'], approved)).toBe(1);
    const invalid = repository({
      funding: true,
      release: '{ "approvedRuntimeVersion": "r1", "extra": true }\n',
    });
    expect(await main(['update', '--runtime', 'r1'], invalid)).toBe(1);
    expect(printed.at(-1)).toBe('money-guard update: refused release_file_invalid');
  });

  it('a submission reads the review notes and never the release file', async () => {
    const dir = repository({ funding: true, release: 'not json' });
    write(dir, 'notes-with.md', NOTES_WITH);
    write(dir, 'notes-without.md', NOTES_WITHOUT);
    expect(await main(['submit', '--review-notes', 'notes-with.md'], dir)).toBe(0);
    expect(await main(['submit', '--review-notes', join(dir, 'notes-without.md')], dir)).toBe(1);
    expect(await main(['submit', '--review-notes', 'gone.md'], dir)).toBe(1);
    expect(printed).toEqual([
      'money-guard submit: allowed notes_have_money_section',
      'money-guard submit: refused notes_lack_money_section',
      'money-guard submit: refused notes_missing',
    ]);
  });

  it('a usage error exits 2', async () => {
    const dir = repository({ funding: false, release: '{ "approvedRuntimeVersion": null }\n' });
    expect(await main(['update'], dir)).toBe(2);
    expect(await main(['submit', '--runtime', 'r1'], dir)).toBe(2);
  });
});
