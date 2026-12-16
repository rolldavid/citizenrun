// The `donor_category` call kind (PIPE-money-categories, D-946, INV-72): a request carries only
// numbered employer, occupation or organisation texts; the answer is a scheme code and a quote per
// item, validated against the request and the scheme.
import { createHash } from 'node:crypto';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { PRICES, reservationMicroUsd } from '../pricing.ts';
import { fakeFetchFrom } from './__fixtures__/fake-fetch.ts';
import { createAnthropicClient } from './client.ts';
import { AI_MODEL } from './config.ts';
import {
  DONOR_ITEMS_PER_REQUEST,
  DONOR_MAX_TOKENS,
  DonorCategoryItemSchema,
  DonorCategoryRequestSchema,
  buildDonorCategoryRequest,
  donorCategoryJsonSchema,
  donorCustomId,
  donorReservationMicroUsd,
  parseDonorCategoryResult,
  toDonorCategoryItem,
  type DonorCategoryItem,
  type DonorCategoryRequest,
} from './donor-categories.ts';
import { toMessageParams } from './messages.ts';
import { donorUserText, type DonorSchemeCategory } from './prompts/donor-category-v1.ts';
import { estimateTokens } from './tokens.ts';
import type { AiOutcome } from './types.ts';

const MARKER = 'MARKER-d41c';

/** A made-up scheme: codes in the scheme's form, names and definitions written for the test. */
const SCHEME: readonly DonorSchemeCategory[] = [
  {
    code: 'naics-54',
    kind: 'industry',
    name: 'Fixture professional services',
    definition: 'Fixture definition of a sector of professional services.',
  },
  {
    code: 'naics-62',
    kind: 'industry',
    name: 'Fixture health care',
    definition: 'Fixture definition of a sector of health care.',
  },
  {
    code: 'ig-labor',
    kind: 'interest_group',
    name: 'Fixture labor unions',
    definition: 'Fixture definition of a labor organisation.',
  },
  {
    code: 'st-retired',
    kind: 'status',
    name: 'Fixture retired',
    definition: 'Fixture definition of a reported occupation of retired.',
  },
];

/** A made-up contributor row, beside the facts about a person no request may carry. */
const FIXTURE_ROW: Readonly<Record<string, unknown>> = {
  name: MARKER,
  first_name: MARKER,
  last_name: MARKER,
  address: MARKER,
  city: MARKER,
  state: MARKER,
  zip: MARKER,
  amount: MARKER,
  amount_cents: MARKER,
  date: MARKER,
  transaction_date: MARKER,
  committee: MARKER,
  committee_id: MARKER,
  recipient: MARKER,
  candidate: MARKER,
  person: MARKER,
  person_key: MARKER,
  contributor_hash: MARKER,
  employer: 'FIXTURE LAW GROUP',
  occupation: 'FIXTURE ATTORNEY',
};

const REQUEST: DonorCategoryRequest = {
  items: [
    { n: 1, field: 'employer', text: 'FIXTURE LAW GROUP' },
    { n: 2, field: 'occupation', text: 'FIXTURE CONSULTANT' },
    { n: 3, field: 'organisation', text: 'FIXTURE WORKERS UNION LOCAL 1' },
  ],
};

function clientFor(fixture: string) {
  const fetch = fakeFetchFrom([fixture]);
  const client = createAnthropicClient({
    apiKey: 'sk-fixture-not-a-real-key-0002',
    fetch,
    sleep: () => Promise.resolve(),
  });
  return { fetch, client };
}

/** The outcome of a scripted reply to the built request, through the client and the SDK. */
async function outcomeOf(fixture: string): Promise<AiOutcome> {
  const { client } = clientFor(fixture);
  const built = buildDonorCategoryRequest(REQUEST, SCHEME);
  return client.createMessage(built.request, { key: 'fixture-donor-call' });
}

function items(count: number): DonorCategoryItem[] {
  return Array.from({ length: count }, (_, i) => ({
    n: i + 1,
    field: 'employer' as const,
    text: `FIXTURE EMPLOYER ${String(i + 1)}`,
  }));
}

describe('donor category inputs', () => {
  it('the input type has no field for a name, amount, date, place, committee or person', () => {
    expectTypeOf<keyof DonorCategoryItem>().toEqualTypeOf<'n' | 'field' | 'text'>();
    expectTypeOf<keyof DonorCategoryRequest>().toEqualTypeOf<'items'>();
    // A row spread into an item is refused, not trimmed.
    expect(
      DonorCategoryItemSchema.safeParse({
        ...FIXTURE_ROW,
        n: 1,
        field: 'employer',
        text: 'FIXTURE LAW GROUP',
      }).success,
    ).toBe(false);
    expect(() =>
      buildDonorCategoryRequest(
        {
          items: [{ ...FIXTURE_ROW, n: 1, field: 'employer', text: 'FIXTURE LAW GROUP' }],
        },
        SCHEME,
      ),
    ).toThrow();
    expect(
      DonorCategoryRequestSchema.safeParse({ items: REQUEST.items, committee: MARKER }).success,
    ).toBe(false);
    // Picked by name, an item copies only its three fields; the serialised request holds no marker.
    const picked = [
      toDonorCategoryItem({ ...FIXTURE_ROW, n: 1, field: 'employer', text: FIXTURE_ROW.employer }),
      toDonorCategoryItem({
        ...FIXTURE_ROW,
        n: 2,
        field: 'occupation',
        text: FIXTURE_ROW.occupation,
      }),
    ];
    expect(picked).toEqual([
      { n: 1, field: 'employer', text: 'FIXTURE LAW GROUP' },
      { n: 2, field: 'occupation', text: 'FIXTURE ATTORNEY' },
    ]);
    const built = buildDonorCategoryRequest({ items: picked }, SCHEME);
    const wire = JSON.stringify(toMessageParams(AI_MODEL, built.request));
    expect(wire).toContain('FIXTURE LAW GROUP');
    expect(wire).toContain('FIXTURE ATTORNEY');
    expect(wire).not.toContain(MARKER);
    expect(JSON.stringify(built)).not.toContain(MARKER);
  });

  it('employer and occupation are separate items', () => {
    const built = buildDonorCategoryRequest(REQUEST, SCHEME);
    const text = built.request.content[0];
    expect(text?.type).toBe('text');
    const blocks = text?.type === 'text' ? text.text.match(/<item [^>]*>[^<]*<\/item>/g) : null;
    expect(blocks).toEqual([
      '<item n="1" field="employer">FIXTURE LAW GROUP</item>',
      '<item n="2" field="occupation">FIXTURE CONSULTANT</item>',
      '<item n="3" field="organisation">FIXTURE WORKERS UNION LOCAL 1</item>',
    ]);
  });

  it('100 items are accepted and 101 items are refused', () => {
    expect(DONOR_ITEMS_PER_REQUEST).toBe(100);
    expect(() => buildDonorCategoryRequest({ items: items(100) }, SCHEME)).not.toThrow();
    expect(DonorCategoryRequestSchema.safeParse({ items: items(101) }).success).toBe(false);
    expect(() => buildDonorCategoryRequest({ items: items(101) }, SCHEME)).toThrow();
    expect(() => buildDonorCategoryRequest({ items: [] }, SCHEME)).toThrow();
  });

  it('an item number twice, a text over its field limit or a line break is refused', () => {
    const twice = [
      { n: 1, field: 'employer' as const, text: 'FIXTURE A' },
      { n: 1, field: 'occupation' as const, text: 'FIXTURE B' },
    ];
    expect(DonorCategoryRequestSchema.safeParse({ items: twice }).success).toBe(false);
    const limits = { employer: 80, occupation: 60, organisation: 200 } as const;
    for (const [field, max] of Object.entries(limits)) {
      expect(
        DonorCategoryItemSchema.safeParse({ n: 1, field, text: 'X'.repeat(max) }).success,
      ).toBe(true);
      expect(
        DonorCategoryItemSchema.safeParse({ n: 1, field, text: 'X'.repeat(max + 1) }).success,
      ).toBe(false);
    }
    expect(
      DonorCategoryItemSchema.safeParse({ n: 1, field: 'employer', text: 'FIXTURE\nA' }).success,
    ).toBe(false);
    expect(
      DonorCategoryItemSchema.safeParse({ n: 1, field: 'name', text: 'FIXTURE' }).success,
    ).toBe(false);
  });
});

describe('the donor category request', () => {
  it('thinking off, low effort, 4,000 tokens, structured output, no sampling and no prefill', async () => {
    const { fetch, client } = clientFor('donor-category-items.json');
    const built = buildDonorCategoryRequest(REQUEST, SCHEME, { cache: false });
    await client.createMessage(built.request, { key: 'fixture-donor-call' });
    const body = fetch.calls[0]?.body as Record<string, unknown>;
    expect(body.model).toBe('claude-haiku-5-5');
    expect(body.max_tokens).toBe(DONOR_MAX_TOKENS);
    expect(DONOR_MAX_TOKENS).toBe(4000);
    expect(body.thinking).toEqual({ type: 'disabled' });
    expect(body.output_config).toEqual({
      effort: 'low',
      format: { type: 'json_schema', schema: donorCategoryJsonSchema(SCHEME) },
    });
    for (const key of ['temperature', 'top_p', 'top_k', 'metadata', 'stop_sequences', 'tools']) {
      expect(body).not.toHaveProperty(key);
    }
    const messages = body.messages as { role: string }[];
    expect(messages.map((m) => m.role)).toEqual(['user']);
    // Without the cache, the fixed block carries no cache_control.
    expect(JSON.stringify(body)).not.toContain('cache_control');
    expect(JSON.stringify(body)).not.toContain('fixture-donor-call');
  });

  it('the fixed block carries the one-hour cache only when the cache is on', () => {
    const on = toMessageParams(
      AI_MODEL,
      buildDonorCategoryRequest(REQUEST, SCHEME, { cache: true }).request,
    );
    expect(on.system).toEqual([
      expect.objectContaining({ cache_control: { type: 'ephemeral', ttl: '1h' } }),
    ]);
    // DONOR_CACHE is not measured (null), so the default is off.
    const byDefault = toMessageParams(AI_MODEL, buildDonorCategoryRequest(REQUEST, SCHEME).request);
    expect(JSON.stringify(byDefault)).not.toContain('cache_control');
  });

  it('the output schema: every property required, no extra, codes of the two kinds and none', () => {
    expect(donorCategoryJsonSchema(SCHEME)).toEqual({
      type: 'object',
      additionalProperties: false,
      required: ['items'],
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['n', 'code', 'quote'],
            properties: {
              n: { type: 'integer' },
              code: { type: 'string', enum: ['naics-54', 'naics-62', 'ig-labor', 'none'] },
              quote: { type: 'string' },
            },
          },
        },
      },
    });
  });

  it('the custom id is D and the first 40 hex characters of the item block hash', () => {
    const built = buildDonorCategoryRequest(REQUEST, SCHEME);
    const block = donorUserText(REQUEST.items);
    const hex = createHash('sha256').update(block).digest('hex');
    expect(built.customId).toBe(`D${hex.slice(0, 40)}`);
    expect(donorCustomId(block)).toBe(built.customId);
    expect(built.customId).toMatch(/^D[0-9a-f]{40}$/);
    // The same items give the same id; other items another.
    expect(buildDonorCategoryRequest(REQUEST, SCHEME).customId).toBe(built.customId);
    expect(buildDonorCategoryRequest({ items: items(3) }, SCHEME).customId).not.toBe(
      built.customId,
    );
  });

  it('the reservation is the worst case at batch prices', () => {
    const off = buildDonorCategoryRequest(REQUEST, SCHEME, { cache: false }).request;
    // With no measured 95th percentile: the estimated input plus max_tokens.
    expect(donorReservationMicroUsd(off)).toBe(
      reservationMicroUsd(AI_MODEL, 'batch', off.estimatedPromptTokens, DONOR_MAX_TOKENS),
    );
    const on = buildDonorCategoryRequest(REQUEST, SCHEME, { cache: true }).request;
    const fixed = estimateTokens(on.system.length);
    const card = PRICES['claude-haiku-5-5'].batch.upTo100k;
    const expected = Math.ceil(
      ((2 * fixed + (on.estimatedPromptTokens - fixed)) * card.input +
        DONOR_MAX_TOKENS * card.output) /
        1_000_000,
    );
    expect(donorReservationMicroUsd(on)).toBe(expected);
    expect(donorReservationMicroUsd(on)).toBeGreaterThan(donorReservationMicroUsd(off));
  });
});

describe('parseDonorCategoryResult', () => {
  it('reads each item with its code and quote, none accepted', async () => {
    const parsed = parseDonorCategoryResult(
      await outcomeOf('donor-category-items.json'),
      REQUEST,
      SCHEME,
    );
    expect(parsed).toEqual({
      kind: 'items',
      items: [
        { n: 1, code: 'naics-54', quote: 'LAW GROUP' },
        { n: 2, code: 'none', quote: '' },
        { n: 3, code: 'ig-labor', quote: 'WORKERS UNION' },
      ],
    });
  });

  it('none is accepted', () => {
    const outcome: AiOutcome = {
      kind: 'end_turn',
      blocks: [{ text: '{"items":[{"n":2,"code":"none","quote":""}]}', citedTexts: [] }],
      usage: {
        inputTokens: 1,
        outputTokens: 1,
        cacheWrite5mTokens: 0,
        cacheWrite1hTokens: 0,
        cacheReadTokens: 0,
      },
    };
    expect(parseDonorCategoryResult(outcome, REQUEST, SCHEME)).toEqual({
      kind: 'items',
      items: [{ n: 2, code: 'none', quote: '' }],
    });
  });

  it('an n outside the request is refused', async () => {
    expect(
      parseDonorCategoryResult(await outcomeOf('donor-category-unknown-n.json'), REQUEST, SCHEME),
    ).toEqual({ kind: 'invalid' });
  });

  it('an n given twice is refused', async () => {
    expect(
      parseDonorCategoryResult(await outcomeOf('donor-category-repeated-n.json'), REQUEST, SCHEME),
    ).toEqual({ kind: 'invalid' });
  });

  it('a code outside the scheme fails validation', async () => {
    expect(
      parseDonorCategoryResult(
        await outcomeOf('donor-category-out-of-scheme.json'),
        REQUEST,
        SCHEME,
      ),
    ).toEqual({ kind: 'invalid' });
    // A status is a code of the scheme the model is never offered.
    expect(
      parseDonorCategoryResult(await outcomeOf('donor-category-status-code.json'), REQUEST, SCHEME),
    ).toEqual({ kind: 'invalid' });
  });

  it('a refusal and a truncation are read from the stop reason', async () => {
    expect(
      parseDonorCategoryResult(await outcomeOf('donor-category-refusal.json'), REQUEST, SCHEME),
    ).toEqual({ kind: 'refusal' });
    expect(
      parseDonorCategoryResult(await outcomeOf('donor-category-max-tokens.json'), REQUEST, SCHEME),
    ).toEqual({ kind: 'truncated' });
  });

  it('an answer that is not the schema is invalid', () => {
    const usage = {
      inputTokens: 1,
      outputTokens: 1,
      cacheWrite5mTokens: 0,
      cacheWrite1hTokens: 0,
      cacheReadTokens: 0,
    };
    for (const text of [
      'not json',
      '{"items":[{"n":1,"code":"naics-54"}]}',
      '{"items":[{"n":1,"code":"naics-54","quote":"LAW","reason":"x"}]}',
      '{"items":[{"n":1.5,"code":"naics-54","quote":"LAW"}]}',
    ]) {
      const outcome: AiOutcome = { kind: 'end_turn', blocks: [{ text, citedTexts: [] }], usage };
      expect(parseDonorCategoryResult(outcome, REQUEST, SCHEME), text).toEqual({ kind: 'invalid' });
    }
    expect(
      parseDonorCategoryResult(
        { kind: 'other_stop', stopReason: 'pause_turn', usage },
        REQUEST,
        SCHEME,
      ),
    ).toEqual({ kind: 'invalid' });
  });
});
