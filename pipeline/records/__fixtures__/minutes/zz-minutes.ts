// Made-up minutes of a made-up fixture city for the minutes stage's tests: the texts a pass reads,
// the two passes' scripted answers, the index page and the document as a site would serve them.
// Every name is `Fixture Member <n>` or a made-up `Fixture <word>`; no host is real (`.example`).
import type { MinutesItem, MinutesOutput } from '@citizenrun/ai';
import { MINUTES_A_PROMPT_VERSION, MINUTES_B_PROMPT_VERSION } from '@citizenrun/ai';
import type { DataBucket } from '../../../lib/bucket.ts';
import { MinutesFindingsSchema } from '../../../extract/minutes-collect.ts';
import { labelFindingsKey } from '../../label-queue.ts';

export const MEETING_DATE_QUOTE = 'Minutes of the Regular Meeting of January 13, 2026';
export const TITLE = 'Item 5. Contract for street resurfacing with Fixture Paving Company.';
export const MOTION = 'Motion to approve the contract';
export const VOTES = 'Ayes: Fixture Member 1, Fixture Member 2, Fixture Member 3. Nays: Fixture Member 4.';
export const OUTCOME = 'Motion carried 3-1.';
export const ATTENDANCE =
  'Present: Fixture Member 1, Fixture Member 2, Fixture Member 3. Absent: Fixture Member 4.';

/** The text of one fixture meeting: the heading, then each line given. */
export function minutesText(lines: readonly string[]): string {
  return ['FIXTURE CITY COUNCIL', `${MEETING_DATE_QUOTE}.`, ...lines, 'Meeting adjourned at 8:02 p.m.'].join(
    '\n',
  );
}

/** The agreed roll call's text: one item, four recorded votes. */
export const AGREED_TEXT = minutesText([TITLE, `${MOTION} by Fixture Member 1, seconded by Fixture Member 2.`, VOTES, OUTCOME]);

export const MEMBERS = [1, 2, 3, 4].map((n) => `Fixture Member ${String(n)}`);

/** An item as a pass answers it; every field not given is the agreed roll call's. */
export function item(over: Partial<MinutesItem> = {}): MinutesItem {
  return {
    ordinal: 1,
    item_label: '5',
    title_quote: TITLE,
    motion_quote: MOTION,
    outcome: 'passed',
    outcome_quote: OUTCOME,
    unanimous: false,
    votes: [
      { name: 'Fixture Member 1', option: 'yes' },
      { name: 'Fixture Member 2', option: 'yes' },
      { name: 'Fixture Member 3', option: 'yes' },
      { name: 'Fixture Member 4', option: 'no' },
    ],
    votes_quote: VOTES,
    ...over,
  };
}

/** A pass's answer: the meeting date, no attendance unless given, and the items. */
export function answer(
  items: readonly MinutesItem[],
  over: Partial<MinutesOutput> = {},
): MinutesOutput {
  return {
    meeting_date: '2026-01-13',
    meeting_date_quote: MEETING_DATE_QUOTE,
    attendance: null,
    items: [...items],
    ...over,
  };
}

export const OPTIONS = {
  documentDate: null,
  today: '2026-03-01',
  windowFrom: '2024-03-01',
  seats: null,
} as const;

/** Writes both passes' findings of a text as `ai-collect` would (status ok). */
export async function writeFindings(
  bucket: DataBucket,
  textSha256: string,
  body: string,
  a: MinutesOutput,
  b: MinutesOutput,
): Promise<void> {
  for (const [pass, output] of [
    ['MA', a],
    ['MB', b],
  ] as const) {
    await bucket.putJson(
      labelFindingsKey(textSha256, pass),
      {
        kind: pass === 'MA' ? 'minutes_a' : 'minutes_b',
        pass,
        text_sha256: textSha256,
        body,
        batch_id: 'msgbatch_fixture',
        custom_id: `M${textSha256.slice(0, 40)}${pass === 'MA' ? 'A' : 'B'}`,
        model: 'fixture-model',
        prompt_version: pass === 'MA' ? MINUTES_A_PROMPT_VERSION : MINUTES_B_PROMPT_VERSION,
        attempt: 1,
        collected_at: '2026-03-01T12:00:00.000Z',
        status: 'ok',
        output,
        usage: { input_tokens: 1, output_tokens: 1 },
      },
      MinutesFindingsSchema,
    );
  }
}

// --- the fixture city's site ---

export const SITE = 'https://www.fixture-city.example';
export const INDEX_URL = `${SITE}/government/council-minutes`;
export const DOCUMENT_URL = `${SITE}/minutes/2026-01-13-council-minutes.html`;

/** The index page: one minutes document, one agenda, one link to a denied platform. */
export function indexHtml(extra = ''): string {
  return `<!doctype html><html><head><title>Council Meeting Minutes</title></head><body><main>
<h1>City Council Minutes</h1>
<ul>
<li><a href="/minutes/2026-01-13-council-minutes.html">Council Minutes January 13, 2026</a></li>
<li><a href="/agendas/2026-02-10-agenda.pdf">Agenda February 10, 2026</a></li>
<li><a href="https://go.boarddocs.com/zz/fixture/Board.nsf/Public">Board minutes archive 2025-06-01</a></li>
${extra}
</ul></main></body></html>`;
}

/** The minutes document as an HTML page whose main text is the agreed meeting's paragraphs. */
export function documentHtml(text: string): string {
  const body = text
    .split('\n')
    .map((line) => `<p>${line.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p>`)
    .join('\n');
  return `<!doctype html><html><head><title>Minutes</title></head><body><main>${body}</main></body></html>`;
}

/** The home page: a link to the minutes index among others. */
export function homeHtml(): string {
  return `<!doctype html><html><head><title>Fixture City</title></head><body>
<nav><a href="/government/council-minutes">Meeting Minutes</a></nav>
<main><a href="/parks">Parks</a> <a href="https://fixture.civicweb.net/Portal">Portal</a></main></body></html>`;
}
