import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadMotionRules } from '../lib/data-files-records.ts';
import { repoRoot } from '../lib/paths.ts';
import type { BillTextVersion } from '../sources/govinfo.ts';
import { billXmlToText } from '../sources/govinfo-text.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { compileMotionRules } from './motion-rules.ts';
import { fixturesDir, readBodyFixtures, runBodyFixtures } from './motion-rules.fixtures.ts';
import type { BodyFixtures, FixtureResult } from './motion-rules.fixtures.ts';
import { decideRollCalls } from './motion-rules.ts';
import { classifiedRow, mapRow } from './motion-rules.rows.fixtures.ts';
import { datedVersions } from './openstates-build.ts';
import { DIVISION_TEXTS_MAX, RecordsVersionRowSchema, VersionMapRowSchema } from './rows.ts';
import type { ClassifiedRollCall, DatedVersion, RollCallRow, VersionRow } from './types.ts';
import {
  LABEL_TOKEN_LIMIT,
  STATE_TEXT_CAP,
  codeHalfMixed,
  congressLabelText,
  isPassedTextNote,
  passageSubtype,
  stateLabelText,
  textChangedOn,
  textToLabel,
  tieCongressVersion,
  tieStateVersion,
  tieVersions,
  localLabelText,
  tieLocalVersions,
} from './versions.ts';
import type { LabelText } from './versions.ts';
import { LOCAL_TEXT_CAP } from './local-constants.ts';
import { itemFixture, matterFixture, snapshotOf } from './__fixtures__/local/zz-local.ts';

// Parsing the saved bill status files takes about a second here, so it runs once per file.
let house: BodyFixtures | null = null;
beforeAll(async () => {
  const file = (await loadMotionRules()).get('us-house');
  if (file === undefined) throw new Error('no us-house rule file');
  house = await readBodyFixtures('us-house', compileMotionRules(file));
}, 60_000);

function houseFacts(): BodyFixtures {
  if (house === null) throw new Error('the fixtures were not read');
  return house;
}

async function savedText(path: string): Promise<string> {
  return Buffer.from((await readSavedSample(path)).bytes).toString('utf8');
}

const v = (code: string, date: string | null): BillTextVersion => ({ code, date, label: code });

/** The largest text a request with no fixed block can carry. */
const MAX_CHARS = LABEL_TOKEN_LIMIT * 2.5;

function partsUnderLimit(out: LabelText, fixed: number): boolean {
  return out.parts.every(
    (part) => Math.ceil((fixed + part.text.length) / 2.5) <= LABEL_TOKEN_LIMIT,
  );
}

describe('tieCongressVersion (rule 1)', () => {
  it("H.R. 6500's two roll calls tie to two versions", () => {
    const { facts } = houseFacts();
    const january = facts.get('house_119_2_14.csv');
    const september = facts.get('house_119_2_286.csv');
    expect(january?.versionCode).toBe('eh');
    expect(september?.versionCode).toBe('enr');
    expect(january?.versionCode).not.toBe(september?.versionCode);
  });

  it("H.R. 1834's passage of 2026-01-08 ties to the engrossed text", async () => {
    const { facts, bills } = houseFacts();
    const passage = facts.get('house_119_2_11.csv');
    expect(passage?.date).toBe('2026-01-08');
    expect(passage?.versionCode).toBe('eh');
    const eh = billXmlToText(
      await savedText(
        join(repoRoot(), 'pipeline/sources/__fixtures__/govinfo/BILLS-119hr1834eh.xml'),
      ),
    );
    const bill = bills.get('congress:119:hr:1834');
    const out = congressLabelText(
      { ...eh, summaryText: null, title: bill?.title ?? 'Breaking the Gridlock Act' },
      0,
    );
    expect(out.basis).toBe('whole');
    expect(out.parts).toEqual([{ text: eh.text, heading: null, quoteSource: 'text' }]);
    expect(out.parts[0]?.text).not.toBe('Breaking the Gridlock Act');
    expect(out.parts[0]?.text).not.toBe(bill?.title);
    expect(eh.text.length).toBeGreaterThan(200);
  });

  it('a concurrence ties to enr', () => {
    const versions = [v('enr', null), v('eas', '2025-07-01'), v('eh', '2025-05-22')];
    const tie = (question: string) =>
      tieCongressVersion({
        congress: 119,
        type: 'hr',
        rollCallChamber: 'house',
        kind: 'passage',
        question,
        date: '2025-07-03',
        versions,
      });
    expect(tie('On Motion to Concur in the Senate Amendment')).toEqual({ code: 'enr' });
    expect(tie('On Agreeing to the Conference Report')).toEqual({ code: 'enr' });
    expect(tie('On Overriding the Veto')).toEqual({ code: 'enr' });
    // A dated enrolled text before the vote is not the one it produced.
    expect(
      tieCongressVersion({
        congress: 119,
        type: 'hr',
        rollCallChamber: 'house',
        kind: 'passage',
        question: 'On Motion to Concur',
        date: '2025-07-03',
        versions: [v('enr', '2025-06-01')],
      }),
    ).toEqual({ none: 'no_version' });
  });

  it('a passage of a concurrent resolution is not a concurrence', () => {
    expect(passageSubtype('On the Concurrent Resolution')).toBe('passage');
    expect(passageSubtype('On Agreeing to the Concurrent Resolution')).toBe('passage');
    expect(passageSubtype('On the Motion to Concur')).toBe('concurrence');
    expect(passageSubtype('On Motion to Concur')).toBe('concurrence');
    expect(
      passageSubtype('On Motion to Suspend the Rules and Concur in the Senate Amendments'),
    ).toBe('concurrence');
    expect(passageSubtype('On Agreeing to the Conference Report')).toBe('conference_report');
    expect(
      passageSubtype('On Passage, Objections of the President To The Contrary Notwithstanding'),
    ).toBe('veto_override');
    expect(
      tieCongressVersion({
        congress: 119,
        type: 'sconres',
        rollCallChamber: 'senate',
        kind: 'passage',
        question: 'On the Concurrent Resolution',
        date: '2025-03-01',
        versions: [v('enr', null), v('es', '2025-03-01'), v('is', '2025-02-01')],
      }),
    ).toEqual({ code: 'es' });
  });

  it('a Senate passage of a House bill ties to eas when one is dated after the vote, else eh', () => {
    const base = {
      congress: 119,
      type: 'hr' as const,
      rollCallChamber: 'senate' as const,
      kind: 'passage' as const,
      question: 'On Passage of the Bill',
      date: '2026-08-08',
    };
    expect(
      tieCongressVersion({
        ...base,
        versions: [v('eas', '2026-08-08'), v('eh', '2026-01-12'), v('ih', '2025-12-09')],
      }),
    ).toEqual({ code: 'eas' });
    expect(
      tieCongressVersion({
        ...base,
        versions: [v('eas', '2026-08-01'), v('eh', '2026-01-12'), v('ih', '2025-12-09')],
      }),
    ).toEqual({ code: 'eh' });
    expect(tieCongressVersion({ ...base, versions: [v('eh', '2026-09-01')] })).toEqual({
      none: 'no_version',
    });
  });

  it('a fast-track roll call ties to the latest version on or before the vote', () => {
    const versions = [
      v('pcs', '2026-01-08'),
      v('is', '2025-12-03'),
      v('rs', '2026-02-01'),
      v('enr', null),
    ];
    const tie = (kind: 'fast_track' | 'killing', date: string) =>
      tieCongressVersion({
        congress: 119,
        type: 'sjres',
        rollCallChamber: 'senate',
        kind,
        question: 'On the Motion to Discharge',
        date,
        versions,
      });
    expect(tie('fast_track', '2026-01-08')).toEqual({ code: 'pcs' });
    expect(tie('killing', '2026-01-14')).toEqual({ code: 'pcs' });
    expect(tie('fast_track', '2026-01-07')).toEqual({ code: 'is' });
    expect(tie('fast_track', '2025-12-01')).toEqual({ none: 'no_version' });
  });

  it('no version of the right code is no_version', () => {
    expect(
      tieCongressVersion({
        congress: 119,
        type: 'hconres',
        rollCallChamber: 'house',
        kind: 'passage',
        question: 'On Agreeing to the Resolution',
        date: '2025-12-17',
        versions: [v('ih', '2025-12-01')],
      }),
    ).toEqual({ none: 'no_version' });
    expect(
      tieCongressVersion({
        congress: 119,
        type: 'hr',
        rollCallChamber: 'house',
        kind: 'procedure',
        question: 'On Motion to Recommit',
        date: '2025-05-22',
        versions: [v('eh', '2025-05-22')],
      }),
    ).toEqual({ none: 'no_version' });
    const { facts } = houseFacts();
    expect(facts.get('house_119_1_346.csv')?.versionCode).toBeNull();
  });

  it('an undated enr follows every roll call; any other undated version is never tied', () => {
    const base = {
      congress: 119,
      type: 'hr' as const,
      rollCallChamber: 'house' as const,
      kind: 'passage' as const,
      date: '2026-09-01',
    };
    expect(
      tieCongressVersion({ ...base, question: 'On Motion to Concur', versions: [v('enr', null)] }),
    ).toEqual({ code: 'enr' });
    expect(
      tieCongressVersion({ ...base, question: 'On Passage', versions: [v('eh', null)] }),
    ).toEqual({ none: 'no_version' });
    expect(
      tieCongressVersion({
        ...base,
        kind: 'killing',
        question: 'On Motion to Table',
        versions: [v('eh', null)],
      }),
    ).toEqual({ none: 'no_version' });
  });
});

describe('tieStateVersion (rule 4)', () => {
  const sha = 'b'.repeat(64);
  it('needs a version row with a date', () => {
    expect(
      tieStateVersion({
        billVersions: [{ date: '' }, { date: null }],
        textSha256: sha,
        hasAbstract: false,
      }),
    ).toEqual({
      none: 'no_version',
    });
    expect(tieStateVersion({ billVersions: [], textSha256: sha, hasAbstract: false })).toEqual({
      none: 'no_version',
    });
  });
  it("ties to the text's code, else the title", () => {
    const billVersions = [{ date: '2023-04-18' }];
    expect(tieStateVersion({ billVersions, textSha256: sha, hasAbstract: false })).toEqual({
      code: 'tbbbbbbbbbbbb',
    });
    expect(tieStateVersion({ billVersions, textSha256: sha, hasAbstract: true })).toEqual({
      code: 'tbbbbbbbbbbbb',
    });
    expect(tieStateVersion({ billVersions, textSha256: null, hasAbstract: false })).toEqual({
      code: 'title',
    });
    expect(() => tieStateVersion({ billVersions, textSha256: null, hasAbstract: true })).toThrow(
      RangeError,
    );
  });
});

describe('stateLabelText (rule 5, states)', () => {
  it('a 25,000-character state text is cut to 20,000 code points and capped', () => {
    const out = stateLabelText({
      abstract: null,
      rawText: 'a'.repeat(25_000),
      title: 'Fixture title',
    });
    expect(out.basis).toBe('capped');
    expect(out.parts).toHaveLength(1);
    expect(Array.from(out.parts[0]?.text ?? '')).toHaveLength(STATE_TEXT_CAP);
    expect(out.parts[0]?.quoteSource).toBe('text');
    expect(stateLabelText({ abstract: null, rawText: 'a'.repeat(20_000), title: 't' }).basis).toBe(
      'whole',
    );
  });

  it('a text with an astral character at position 20,000 is not split inside it', () => {
    const rawText = `${'a'.repeat(19_999)}\u{1F600}${'b'.repeat(100)}`;
    const text = stateLabelText({ abstract: null, rawText, title: 't' }).parts[0]?.text ?? '';
    expect(Array.from(text)).toHaveLength(STATE_TEXT_CAP);
    expect(text.endsWith('\u{1F600}')).toBe(true);
    expect(text.length).toBe(20_001);
  });

  it('an abstract wins over text', () => {
    const out = stateLabelText({
      abstract: 'Fixture abstract',
      rawText: 'Fixture text',
      title: 't',
    });
    expect(out).toEqual({
      basis: 'abstract',
      parts: [{ text: 'Fixture abstract', heading: null, quoteSource: 'abstract' }],
      codeMixed: false,
    });
  });

  it('neither gives title', () => {
    expect(stateLabelText({ abstract: ' ', rawText: null, title: 'Fixture title' })).toEqual({
      basis: 'title',
      parts: [{ text: 'Fixture title', heading: null, quoteSource: 'title' }],
      codeMixed: false,
    });
  });
});

describe('codeHalfMixed (rule 6)', () => {
  it('H.R. 6126 is mixed by the code half', async () => {
    const eh = billXmlToText(
      await savedText(join(fixturesDir('us-house'), 'texts/BILLS-118hr6126eh.xml')),
    );
    expect(codeHalfMixed(null, eh.text)).toBe(true);
    expect(eh.text).toMatch(/\brescinded\b/u);
    expect(congressLabelText({ ...eh, summaryText: null, title: 't' }, 0).codeMixed).toBe(true);
  });

  it('two division headings make a text mixed and one does not', () => {
    expect(codeHalfMixed(null, 'DIVISION A—Fixture\nSec. 1\nDIVISION B—Fixture\nSec. 2')).toBe(
      true,
    );
    expect(codeHalfMixed(null, 'DIVISION A—Fixture\nSec. 1\nDIVISION A—Fixture again')).toBe(false);
    expect(codeHalfMixed(null, 'DIVISION A—Fixture\nSec. 1')).toBe(false);
    expect(codeHalfMixed(null, 'TITLE I—One\nTITLE II—Two')).toBe(true);
    expect(codeHalfMixed('This bill has Division A - one and Division B - two.', null)).toBe(true);
    expect(codeHalfMixed('Title I - one; title ii – two.', null)).toBe(true);
    expect(codeHalfMixed('Funds are rescinded.', null)).toBe(true);
    expect(codeHalfMixed('A rescission of funds.', 'Plain text')).toBe(true);
    expect(codeHalfMixed('This bill rescinds funds.', 'Plain text')).toBe(false);
    expect(codeHalfMixed(null, null)).toBe(false);
  });
});

describe('congressLabelText (rule 5, Congress)', () => {
  const line = (n: number) => `Sec. ${String(n)}. ${'x'.repeat(990)}`;
  const block = (lines: number, from = 0) =>
    Array.from({ length: lines }, (_, i) => line(from + i)).join('\n');

  it('a whole text under the limit is one part', () => {
    const text = block(10);
    const out = congressLabelText(
      { text, divisions: [], titleHeadings: 0, summaryText: null, title: 't' },
      1000,
    );
    expect(out).toEqual({
      basis: 'whole',
      parts: [{ text, heading: null, quoteSource: 'text' }],
      codeMixed: false,
    });
  });

  it('a text over the token limit is split by division, else by title, else cut, and every part is under the limit', () => {
    const fixed = 5000;
    // By division: three divisions, the last itself over the limit and cut at a line break.
    const a = `DIVISION A—First\n${block(20)}`;
    const b = `DIVISION B—Second\n${block(20, 100)}`;
    const c = `DIVISION C—Third\n${block(200, 200)}`;
    const text = [a, b, c].join('\n');
    expect(text.length).toBeGreaterThan(MAX_CHARS);
    const byDivision = congressLabelText(
      {
        text,
        divisions: [
          { heading: 'DIVISION A—First', text: a },
          { heading: 'DIVISION B—Second', text: b },
          { heading: 'DIVISION C—Third', text: c },
        ],
        titleHeadings: 0,
        summaryText: null,
        title: 't',
      },
      fixed,
    );
    expect(byDivision.basis).toBe('capped');
    expect(byDivision.codeMixed).toBe(true);
    expect(byDivision.parts.map((p) => p.heading)).toEqual([
      'DIVISION A—First',
      'DIVISION B—Second',
      'DIVISION C—Third',
    ]);
    expect(byDivision.parts[0]?.text).toBe(a);
    expect(c.startsWith(byDivision.parts[2]?.text ?? '')).toBe(true);
    expect(byDivision.parts[2]?.text.endsWith('x')).toBe(true);
    expect(partsUnderLimit(byDivision, fixed)).toBe(true);

    // By the summary's division headings when the text has fewer than two.
    const summary = 'Intro.\nDivision A - Fixture one\nMore.\nDivision B - Fixture two\nEnd.';
    const bySummary = congressLabelText(
      { text: block(200), divisions: [], titleHeadings: 0, summaryText: summary, title: 't' },
      fixed,
    );
    expect(bySummary.parts.map((p) => [p.heading, p.quoteSource])).toEqual([
      [null, 'summary'],
      ['Division A - Fixture one', 'summary'],
      ['Division B - Fixture two', 'summary'],
    ]);

    // By title, keeping the lines before the first title.
    const titled = `Sec. 1. Short title.\nTITLE I—One\n${block(100)}\nTITLE II—Two\n${block(100, 100)}`;
    const byTitle = congressLabelText(
      { text: titled, divisions: [], titleHeadings: 2, summaryText: null, title: 't' },
      fixed,
    );
    expect(byTitle.parts.map((p) => p.heading)).toEqual([null, 'TITLE I—One', 'TITLE II—Two']);
    expect(byTitle.parts.map((p) => p.text).join('\n')).toBe(titled);
    expect(partsUnderLimit(byTitle, fixed)).toBe(true);

    // Else the text alone, cut at the last line break under the limit.
    const plain = block(200);
    const cut = congressLabelText(
      { text: plain, divisions: [], titleHeadings: 1, summaryText: null, title: 't' },
      fixed,
    );
    expect(cut.parts).toHaveLength(1);
    expect(plain.startsWith(`${cut.parts[0]?.text ?? ''}\n`)).toBe(true);
    expect(partsUnderLimit(cut, fixed)).toBe(true);
    expect((cut.parts[0]?.text.length ?? 0) + 1000).toBeGreaterThan(MAX_CHARS - fixed);

    // A single line over the limit is cut at a code point boundary.
    const oneLine = `${'y'.repeat(MAX_CHARS - 1)}\u{1F600}${'z'.repeat(10)}`;
    const single = congressLabelText(
      { text: oneLine, divisions: [], titleHeadings: 0, summaryText: null, title: 't' },
      0,
    );
    expect(single.parts[0]?.text).toBe('y'.repeat(MAX_CHARS - 1));
    expect(partsUnderLimit(single, 0)).toBe(true);
  });
});

// --- tieVersions, rule 3 and textToLabel ---

const VERSIONS_FIXTURES = join(repoRoot(), 'pipeline/records/__fixtures__/versions');

let houseCases: readonly FixtureResult[] = [];
beforeAll(async () => {
  const file = (await loadMotionRules()).get('us-house');
  if (file === undefined) throw new Error('no us-house rule file');
  houseCases = await runBodyFixtures(repoRoot(), 'us-house', file);
}, 120_000);

function houseCase(file: string): RollCallRow {
  const found = houseCases.find((r) => r.file === file)?.decided;
  if (found === undefined || found === null) throw new Error(`no case ${file}`);
  return found;
}

/** A state bill's one version row with the dated versions given. */
function stateVersion(dated: DatedVersion[], measureKey = STATE_BILL): VersionRow {
  return {
    source_key: `${measureKey}@title`,
    measure_key: measureKey,
    version_code: 'title',
    version_date: dated.at(-1)?.date ?? null,
    dated_versions: dated,
    source_url: null,
    raw_sha256: null,
    full_text_sha256: null,
    full_text_chars: null,
    text_basis: null,
    text_sha256: null,
    text_chars: null,
    division_text_sha256: [],
    units_from_summary: false,
    code_half: null,
  };
}

const STATE_BILL = 'openstates:ocd-bill/00000000-0000-4000-8000-000000000001';

function stateVote(date: string, partial: Partial<ClassifiedRollCall> = {}): ClassifiedRollCall {
  return classifiedRow({
    source_key: `openstates:ocd-vote/00000000-0000-4000-8000-0000000000${date.slice(8, 10)}`,
    body_key: 'wa-house',
    roll_number: date,
    vote_date: date,
    measure_key: STATE_BILL,
    yes_count: 60,
    no_count: 38,
    ...partial,
  });
}

/** Ties and decides one state vote against the dated versions given. */
function tieState(dated: DatedVersion[], date: string) {
  const vote = stateVote(date);
  const map = tieVersions('state', [vote], [stateVersion(dated)], '2026-12-01');
  const [row] = decideRollCalls([vote], map);
  return { map: map[0], row };
}

describe('tieVersions (rules 1 to 4 and 7)', () => {
  it("H.R. 6500's two roll calls tie to two versions", () => {
    expect(houseCase('house_119_2_14.csv').version_key).toBe('congress:119:hr:6500@eh');
    expect(houseCase('house_119_2_286.csv').version_key).toBe('congress:119:hr:6500@enr');
  });

  it("H.R. 1834's passage ties to the engrossed text, not the introduced shell", () => {
    const passage = houseCase('house_119_2_11.csv');
    expect(passage.vote_date).toBe('2026-01-08');
    expect(passage.version_key).toBe('congress:119:hr:1834@eh');
    expect(passage.not_counted_reason).toBeNull();
  });

  it('a vote 10 days old with no engrossed version is awaiting_text, 40 days old is no_version', () => {
    const introduced: VersionRow = {
      ...stateVersion([], 'congress:119:hr:1'),
      source_key: 'congress:119:hr:1@ih',
      version_code: 'ih',
      version_date: '2025-01-03',
    };
    const vote = (date: string) => classifiedRow({ vote_date: date });
    const [fresh] = tieVersions('congress', [vote('2025-03-01')], [introduced], '2025-03-11');
    const [old] = tieVersions('congress', [vote('2025-03-01')], [introduced], '2025-04-10');
    expect(fresh).toMatchObject({ version_key: null, reason: 'awaiting_text' });
    expect(old).toMatchObject({ version_key: null, reason: 'no_version' });
    expect(VersionMapRowSchema.safeParse(fresh).success).toBe(true);
  });

  it('a state vote before the latest version with no later deciding vote is text_changed', () => {
    const { map, row } = tieState(
      [
        { date: '2023-01-10', note: 'Introduced' },
        { date: '2023-03-01', note: 'Engrossed' },
      ],
      '2023-02-20',
    );
    expect(map).toMatchObject({ version_key: `${STATE_BILL}@title`, reason: 'text_changed' });
    expect(row).toMatchObject({
      version_key: `${STATE_BILL}@title`,
      not_counted_reason: 'text_changed',
    });
  });

  it('an untied vote is no_version, never text_changed', () => {
    const vote = stateVote('2023-02-20');
    const [row] = decideRollCalls(
      [vote],
      [mapRow(vote.source_key, null, 'no_version', STATE_BILL)],
    );
    expect(row?.not_counted_reason).toBe('no_version');
    expect(
      VersionMapRowSchema.safeParse(mapRow(vote.source_key, null, 'text_changed', STATE_BILL))
        .success,
    ).toBe(false);
  });

  it.each(['Enrolled', 'CHAPTERED', 'Passed Legislature', 'Session Law 2023-123'])(
    "a final vote followed only by the bill's %s version is not text_changed",
    (note) => {
      const { map, row } = tieState(
        [
          { date: '2023-01-10', note: 'Introduced' },
          { date: '2023-04-20', note },
        ],
        '2023-04-18',
      );
      expect(map).toMatchObject({ version_key: `${STATE_BILL}@title`, reason: null });
      expect(row).toMatchObject({ version_key: `${STATE_BILL}@title`, not_counted_reason: null });
    },
  );

  it('a later version with no note is a changed text', () => {
    const { map } = tieState(
      [
        { date: '2023-01-10', note: 'Introduced' },
        { date: '2023-04-20', note: null },
      ],
      '2023-04-18',
    );
    expect(map).toMatchObject({ version_key: `${STATE_BILL}@title`, reason: 'text_changed' });
  });

  it('a vote on the day of the latest changed version is tied', () => {
    const { row } = tieState(
      [
        { date: '2023-01-10', note: 'Introduced' },
        { date: '2023-03-01', note: 'Engrossed' },
      ],
      '2023-03-01',
    );
    expect(row).toMatchObject({ version_key: `${STATE_BILL}@title`, not_counted_reason: null });
  });

  it('a state bill without version dates is no_version', () => {
    const { map, row } = tieState([], '2023-03-01');
    expect(map).toMatchObject({ version_key: null, reason: 'no_version' });
    expect(row?.not_counted_reason).toBe('no_version');
    const [none] = tieVersions('state', [stateVote('2023-03-01')], [], '2026-12-01');
    expect(none).toMatchObject({ version_key: null, reason: 'no_version' });
  });

  it('E2SHB 1110 comes out as its expected.yaml row: its saved billversion rows carry no date', async () => {
    const dir = fixturesDir('wa-house');
    const name = 'openstates_ocd-vote_8bc548e9-a8e0-468a-910e-900c169df463.json';
    const doc = JSON.parse(await savedText(join(dir, name))) as {
      billversion: { columns: string[]; rows: (string | null)[][] };
    };
    const at = (column: string) => doc.billversion.columns.indexOf(column);
    const dated = datedVersions(
      doc.billversion.rows.map((row) => ({
        date: row[at('date')] ?? null,
        note: row[at('note')] ?? null,
      })),
    );
    expect(dated.versions).toEqual([]);
    expect(dated.undated).toBe(doc.billversion.rows.length);
    const { map, row } = tieState(dated.versions, '2023-04-18');
    expect(map).toMatchObject({ version_key: null, reason: 'no_version' });
    expect(row?.not_counted_reason).toBe('no_version');
  });

  it('one map row per roll call', () => {
    const votes = [
      classifiedRow({ source_key: 'house:119:1:1' }),
      classifiedRow({ source_key: 'house:119:1:2', measure_key: null, measure_type: null }),
      classifiedRow({ source_key: 'house:119:1:3', kind: 'procedure' }),
    ];
    const map = tieVersions('congress', votes, [], '2026-12-01');
    expect(map.map((row) => row.roll_call_key)).toEqual(votes.map((vote) => vote.source_key));
    for (const row of map) expect(VersionMapRowSchema.safeParse(row).success).toBe(true);
  });
});

describe('rule 3: passed-text notes', () => {
  it('passed-text notes', () => {
    for (const note of ['ENROLLED BILL', 'Chaptered', 'passed legislature', 'Session Law 2023-1']) {
      expect(isPassedTextNote(note), note).toBe(true);
    }
    for (const note of ['Engrossed', 'Introduced', '', null]) {
      expect(isPassedTextNote(note), String(note)).toBe(false);
    }
  });

  it('textChangedOn', () => {
    expect(
      textChangedOn([
        { date: '2023-01-10', note: 'Introduced' },
        { date: '2023-03-01', note: 'Engrossed' },
        { date: '2023-04-20', note: 'Enrolled' },
      ]),
    ).toBe('2023-03-01');
    expect(
      textChangedOn([
        { date: '2023-04-20', note: 'Enrolled' },
        { date: '2023-05-01', note: 'Chaptered' },
      ]),
    ).toBeNull();
    // A passed-text version dated before a changed one does not hide it.
    expect(
      textChangedOn([
        { date: '2023-02-01', note: 'Passed Legislature' },
        { date: '2023-03-01', note: 'Substitute' },
      ]),
    ).toBe('2023-03-01');
  });
});

const FILLER = 'SEC. 9. A fixture provision that fills the text with words.';
const BLOCK = 4000;

/** Each line `heading` gives, followed by `count` filler lines. */
function padAfter(text: string, heading: RegExp, count: number): string {
  return text
    .trimEnd()
    .split('\n')
    .flatMap((line) => (heading.test(line) ? [line, ...Array<string>(count).fill(FILLER)] : [line]))
    .join('\n');
}

function estimate(text: string): number {
  return Math.ceil((BLOCK + text.length) / 2.5);
}

describe('textToLabel (rules 5 and 6)', () => {
  it('a 25,000-character state text is cut and capped', () => {
    // Astral characters count as one code point each.
    const text = '𝔄'.repeat(10_000) + 'b'.repeat(15_000);
    const out = textToLabel({ tier: 'state', abstract: null, rawText: text, title: 'Fixture' });
    expect(out.basis).toBe('capped');
    expect(out.units).toHaveLength(1);
    expect(Array.from(out.units[0]?.text ?? '')).toHaveLength(STATE_TEXT_CAP);
    expect(out.units[0]?.text).toBe('𝔄'.repeat(10_000) + 'b'.repeat(10_000));
    expect(out.units[0]?.sha256).toBe(
      createHash('sha256')
        .update(out.units[0]?.text ?? '', 'utf8')
        .digest('hex'),
    );
    const whole = textToLabel({
      tier: 'state',
      abstract: null,
      rawText: 'b'.repeat(20_000),
      title: 'Fixture',
    });
    expect(whole.basis).toBe('whole');
  });

  it('stores a verbatim signal between dump controls without changing the text or its hash', () => {
    const evidence = 'The appropriation is rescinded.';
    const text = 'Section 1\tFirst item\r' + evidence + '\u007fNext item\u0000';
    const row = stateVersion([]);
    const invalid = RecordsVersionRowSchema.safeParse({
      ...row,
      code_half: { mixed: true, quote: text },
    });
    expect(invalid.error?.issues).toContainEqual(
      expect.objectContaining({
        path: ['code_half', 'quote'],
        code: 'custom',
      }),
    );
    for (const source of [
      { abstract: text, rawText: null },
      { abstract: null, rawText: text },
    ]) {
      const out = textToLabel({ tier: 'state', title: 'Fixture', ...source });
      expect(out.codeHalf).toEqual({ mixed: true, quote: evidence });
      expect(out.units[0]?.text).toBe(text);
      expect(out.units[0]?.sha256).toBe(createHash('sha256').update(text).digest('hex'));
      expect(RecordsVersionRowSchema.parse({ ...row, code_half: out.codeHalf }).code_half).toEqual(
        out.codeHalf,
      );
    }
  });

  it('keeps heading evidence and never stitches text across a tab', () => {
    const abstract = 'Introduction\tTitle I—Schools\tPart two\rTitle II—Revenue';
    const out = textToLabel({ tier: 'state', abstract, rawText: null, title: 'Fixture' });
    expect(out.codeHalf).toEqual({ mixed: true, quote: 'Title I—Schools' });
    const rawText = '\tDIVISION A—Funding\tcontinued\nDIVISION B—Schools';
    expect(textToLabel({ tier: 'state', rawText, abstract, title: 'Fixture' }).codeHalf).toEqual({
      mixed: true,
      quote: 'DIVISION A—Funding',
    });
  });

  it('bounds a late mixed signal by UTF-16 length with intact code points at both edges', () => {
    const rawText = '𝔄'.repeat(400) + ' rescission ' + '𝔄'.repeat(400);
    const out = textToLabel({ tier: 'state', title: 'Fixture', rawText, abstract: null });
    const quote = out.codeHalf.quote;
    if (quote === null) throw new Error('expected the rescission excerpt');
    expect(quote).toContain('rescission');
    expect(rawText).toContain(quote);
    expect(quote.length).toBeLessThanOrEqual(600);
    expect(Buffer.from(quote).toString('utf8')).toBe(quote);
    expect(
      RecordsVersionRowSchema.parse({ ...stateVersion([]), code_half: out.codeHalf }).code_half,
    ).toEqual(out.codeHalf);
  });

  it('does not split the last character of an excerpt starting with its signal', () => {
    const rawText = 'rescission ' + '𝔄'.repeat(400);
    const out = textToLabel({ tier: 'state', title: 'Fixture', rawText, abstract: null });
    expect(out.codeHalf.quote).toBe('rescission ' + '𝔄'.repeat(294));
  });

  it('abstract wins over text', () => {
    const out = textToLabel({
      tier: 'state',
      abstract: 'A fixture abstract.',
      rawText: 'A fixture text.',
      title: 'Fixture',
    });
    expect(out.basis).toBe('abstract');
    expect(out.units.map((unit) => unit.text)).toEqual(['A fixture abstract.']);
  });

  it('neither gives title with no unit', () => {
    const out = textToLabel({ tier: 'state', abstract: null, rawText: null, title: 'Fixture' });
    expect(out).toMatchObject({ basis: 'title', units: [], unitsFromSummary: false });
  });

  it('a large federal text splits by division', async () => {
    const base = await readFile(join(VERSIONS_FIXTURES, 'zz-three-divisions.txt'), 'utf8');
    const text = padAfter(base, /^DIVISION /u, 900);
    expect(estimate(text)).toBeGreaterThan(LABEL_TOKEN_LIMIT);
    const out = textToLabel({
      tier: 'congress',
      versionKey: 'congress:119:hr:1@enr',
      text,
      crsSummary: null,
      labelBlockChars: BLOCK,
    });
    expect(out.basis).toBe('capped');
    expect(out.units.map((unit) => unit.division)).toEqual([
      'DIVISION A—FIXTURE AGRICULTURE',
      'DIVISION B—FIXTURE DEFENSE',
      'DIVISION C—FIXTURE RESCISSIONS',
    ]);
    expect(out.unitsFromSummary).toBe(false);
    expect(out.codeHalf).toEqual({ mixed: true, quote: 'DIVISION A—FIXTURE AGRICULTURE' });
    expect(new Set(out.units.map((unit) => unit.sha256)).size).toBe(3);
  });

  it('an omnibus of 45 divisions (A to SS) keeps one unit per division, and the version row takes every hash', () => {
    // Made-up text: past the old bound of 40, under DIVISION_TEXTS_MAX.
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
    const designations = [...letters, ...letters.slice(0, 19).map((l) => `${l}${l}`)];
    expect(designations.at(-1)).toBe('SS');
    const headings = designations.map((d, i) => `DIVISION ${d}—FIXTURE PART ${String(i + 1)}`);
    const text = padAfter(headings.join('\n'), /^DIVISION /u, 60);
    expect(estimate(text)).toBeGreaterThan(LABEL_TOKEN_LIMIT);
    const out = textToLabel({
      tier: 'congress',
      versionKey: 'congress:117:hr:9999@enr',
      text,
      crsSummary: null,
      labelBlockChars: BLOCK,
    });
    expect(out.basis).toBe('capped');
    expect(out.units.map((unit) => unit.division)).toEqual(headings);
    const hashes = out.units.map((unit) => unit.sha256);
    expect(new Set(hashes).size).toBe(45);
    expect(hashes.length).toBeLessThanOrEqual(DIVISION_TEXTS_MAX);
    expect(RecordsVersionRowSchema.shape.division_text_sha256.safeParse(hashes).success).toBe(true);
  });

  it('CRS divisions when the text has none', async () => {
    const summary = await readFile(join(VERSIONS_FIXTURES, 'zz-crs-summary-divisions.txt'), 'utf8');
    const text = Array<string>(2400).fill(FILLER).join('\n');
    expect(estimate(text)).toBeGreaterThan(LABEL_TOKEN_LIMIT);
    const out = textToLabel({
      tier: 'congress',
      versionKey: 'congress:119:hr:1@enr',
      text,
      crsSummary: summary,
      labelBlockChars: BLOCK,
    });
    expect(out.basis).toBe('capped');
    expect(out.unitsFromSummary).toBe(true);
    expect(out.units.map((unit) => unit.division)).toEqual([
      null,
      'Division A—Fixture Agriculture Appropriations Act',
      'Division B—Fixture Defense Appropriations Act',
    ]);
    expect(out.codeHalf.mixed).toBe(true);
  });

  it('a text over the token limit with title headings and no division headings is split at its titles', () => {
    const text = padAfter(
      'TITLE I—FIXTURE ONE\nTITLE II—FIXTURE TWO\nTITLE III—FIXTURE THREE',
      /^TITLE /u,
      900,
    );
    expect(estimate(text)).toBeGreaterThan(LABEL_TOKEN_LIMIT);
    const out = textToLabel({
      tier: 'congress',
      versionKey: 'congress:119:hr:1@eh',
      text,
      crsSummary: 'A fixture summary with no division heading.',
      labelBlockChars: BLOCK,
    });
    expect(out.basis).toBe('capped');
    expect(out.unitsFromSummary).toBe(false);
    expect(out.units.map((unit) => unit.division)).toEqual([
      'TITLE I—FIXTURE ONE',
      'TITLE II—FIXTURE TWO',
      'TITLE III—FIXTURE THREE',
    ]);
    expect(out.codeHalf).toEqual({ mixed: true, quote: 'TITLE I—FIXTURE ONE' });
  });

  it('a part over the limit is cut at a line break', () => {
    const text = Array<string>(2600).fill(FILLER).join('\n');
    const out = textToLabel({
      tier: 'congress',
      versionKey: 'congress:119:hr:1@eh',
      text,
      crsSummary: null,
      labelBlockChars: BLOCK,
    });
    expect(out.basis).toBe('capped');
    expect(out.units).toHaveLength(1);
    const unit = out.units[0]?.text ?? '';
    expect(estimate(unit)).toBeLessThanOrEqual(LABEL_TOKEN_LIMIT);
    expect(text.startsWith(`${unit}\n`)).toBe(true);
    // The same holds for one oversized division of a split text.
    const split = textToLabel({
      tier: 'congress',
      versionKey: 'congress:119:hr:1@eh',
      text: `DIVISION A—FIXTURE ONE\n${text}\nDIVISION B—FIXTURE TWO\n${FILLER}`,
      crsSummary: null,
      labelBlockChars: BLOCK,
    });
    expect(split.units).toHaveLength(2);
    for (const part of split.units)
      expect(estimate(part.text)).toBeLessThanOrEqual(LABEL_TOKEN_LIMIT);
    expect(split.units[0]?.text.endsWith(FILLER)).toBe(true);
  });

  it('a whole text under the limit is one unit with no division', () => {
    const out = textToLabel({
      tier: 'congress',
      versionKey: 'congress:119:hr:1@eh',
      text: 'A fixture text.',
      crsSummary: null,
      labelBlockChars: BLOCK,
    });
    expect(out).toMatchObject({
      basis: 'whole',
      unitsFromSummary: false,
      codeHalf: { mixed: false, quote: null },
    });
    expect(out.units.map((unit) => unit.division)).toEqual([null]);
  });

  it('H.R. 6126 is mixed by the code half', async () => {
    const eh = billXmlToText(
      await savedText(join(fixturesDir('us-house'), 'texts/BILLS-118hr6126eh.xml')),
    );
    const out = textToLabel({
      tier: 'congress',
      versionKey: 'congress:118:hr:6126@eh',
      text: eh.text,
      crsSummary: null,
      labelBlockChars: BLOCK,
    });
    expect(out.basis).toBe('whole');
    expect(out.codeHalf.mixed).toBe(true);
    expect(out.codeHalf.quote).toMatch(/rescinded|rescission|TITLE/iu);
  });
});

describe('local text basis', () => {
  it('whole at 20,000 code points, capped at 20,001', () => {
    expect(LOCAL_TEXT_CAP).toBe(20_000);
    const at = '\u{1D538}'.repeat(20_000);
    const over = `${at}b`;
    expect(localLabelText(at).basis).toBe('whole');
    expect(localLabelText(at).parts[0]?.text).toBe(at);
    const capped = localLabelText(over);
    expect(capped.basis).toBe('capped');
    expect(capped.parts[0]?.text).toBe(at);
    expect(textToLabel({ tier: 'local', title: 'Fixture', text: over })).toMatchObject({
      basis: 'capped',
      unitsFromSummary: false,
    });
    expect(textToLabel({ tier: 'local', title: 'Fixture', text: at }).units[0]?.text).toBe(at);
  });

  it('no text is title with no unit', () => {
    expect(textToLabel({ tier: 'local', title: 'Fixture', text: null })).toMatchObject({
      basis: 'title',
      units: [],
    });
    expect(localLabelText('   ').basis).toBe('title');
  });

  it('a local body is never tied by the Congress and state rule', () => {
    expect(() => tieVersions('local', [], [], '2025-12-20')).toThrow(RangeError);
  });

  it('only a selected measure with a text is tied', () => {
    const text = 'Fixture text.';
    const sha = createHash('sha256').update(text, 'utf8').digest('hex');
    const rollCall = (item: string, matter: string) =>
      classifiedRow({
        source_key: `legistar:fixture-city:${item}`,
        body_key: 'legistar:fixture-city',
        measure_key: `legistar:fixture-city:${matter}`,
        measure_type: 'local_matter',
      });
    const tie = tieLocalVersions({
      rollCalls: [rollCall('1', '500'), rollCall('2', '501')],
      selection: [
        { measure_key: 'legistar:fixture-city:500', selected: true },
        { measure_key: 'legistar:fixture-city:501', selected: false },
      ],
      snapshot: snapshotOf(
        [itemFixture('1'), itemFixture('2', { matter_id: '501' })],
        [],
        [matterFixture('500', '1', sha, text.length), matterFixture('501', '1', sha, text.length)],
      ),
      titles: new Map([['legistar:fixture-city:500', 'Fixture title']]),
      texts: new Map([[sha, text]]),
    });
    expect(tie.versionMap.map((row) => [row.roll_call_key, row.version_key, row.reason])).toEqual([
      ['legistar:fixture-city:1', `legistar:fixture-city:500@t${sha.slice(0, 12)}`, null],
      ['legistar:fixture-city:2', null, 'no_version'],
    ]);
    expect(tie.tagDocuments.map((doc) => doc.text)).toEqual([`Fixture title\n${text}`]);
    for (const row of tie.versionMap) expect(VersionMapRowSchema.safeParse(row).success).toBe(true);
  });
});
