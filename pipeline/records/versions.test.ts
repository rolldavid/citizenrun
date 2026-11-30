import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadMotionRules } from '../lib/data-files-records.ts';
import { repoRoot } from '../lib/paths.ts';
import type { BillTextVersion } from '../sources/govinfo.ts';
import { billXmlToText } from '../sources/govinfo-text.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { compileMotionRules } from './motion-rules.ts';
import { fixturesDir, readBodyFixtures } from './motion-rules.fixtures.ts';
import type { BodyFixtures } from './motion-rules.fixtures.ts';
import {
  LABEL_TOKEN_LIMIT,
  STATE_TEXT_CAP,
  codeHalfMixed,
  congressLabelText,
  passageSubtype,
  stateLabelText,
  tieCongressVersion,
  tieStateVersion,
} from './versions.ts';
import type { LabelText } from './versions.ts';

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
