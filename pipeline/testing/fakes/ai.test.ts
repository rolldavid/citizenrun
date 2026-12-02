import {
  AI_MODEL,
  buildExtractionRequest,
  buildSecondPassRequest,
  EXTRACTION_FIELDS,
  LABEL_RULES_V1,
  SCREEN_RULES_V1,
  buildIssueScreenRequest,
  buildLabelARequest,
  buildLabelBRequest,
  parseIssueScreen,
  parseLabelA,
  parseLabelB,
  parseExtraction,
  parseSecondPass,
  PromptTooLargeError,
  ProviderError,
  toMessageParams,
  UsageLimitError,
  type AiBatchResult,
  type AiRequest,
  type ExtractionPage,
  type LabelMeasureInput,
} from '@citizenrun/ai';
import { describe, expect, it } from 'vitest';
import { FakeAi, UnexpectedOutboundCall, type FakeCreateFailure, type FakeScript } from './ai.ts';

const NOW = new Date('2026-11-20T10:00:00.000Z');
const SENTENCE = 'Each member of the Fixture Town Council receives an annual salary of $12,000.';
const PAGE = {
  url: 'https://fixture-town.example.test/council',
  state: 'ZZ',
  retrievedOn: '2026-11-20',
  content: { kind: 'text', text: `Fixture Town Council\n${SENTENCE}` },
  refs: [{ ref: 'o1', kind: 'office', label: 'Council member, Fixture Town, 5 seats' }],
  fields: EXTRACTION_FIELDS,
} as const satisfies ExtractionPage;
const REQUEST: AiRequest = buildExtractionRequest(PAGE);
const ALLOWED = ['o1.pay_amount', 'o1.pay_period'];

async function collect(iterable: AsyncIterable<AiBatchResult>): Promise<AiBatchResult[]> {
  const out: AiBatchResult[] = [];
  for await (const result of iterable) out.push(result);
  return out;
}

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  throw new Error('expected a rejection');
}

async function runOne(ai: FakeAi, customId: string, request = REQUEST): Promise<AiBatchResult> {
  const { batchId } = await ai.createBatch([{ customId, request }]);
  ai.endBatch(batchId);
  const [result] = await collect(ai.batchResults(batchId));
  if (!result) throw new Error('expected one result');
  return result;
}

describe('FakeAi', () => {
  it('scripted findings come back as a succeeded end_turn', async () => {
    const ai = new FakeAi({ now: () => NOW });
    const findings = [{ field: 'o1.pay_amount', value: '12000.00', quote: SENTENCE }];
    ai.script('a1', {
      kind: 'findings',
      findings,
      usage: { outputTokens: 90, cacheReadTokens: 12 },
    });
    const result = await runOne(ai, 'a1');
    expect(result.type).toBe('succeeded');
    if (result.type !== 'succeeded') return;
    expect(result.outcome).toEqual({
      kind: 'end_turn',
      blocks: [{ text: JSON.stringify({ findings }), citedTexts: [] }],
      usage: {
        inputTokens: REQUEST.estimatedPromptTokens,
        outputTokens: 90,
        cacheWrite5mTokens: 0,
        cacheWrite1hTokens: 0,
        cacheReadTokens: 12,
      },
    });
    expect(parseExtraction(result.outcome, ALLOWED)).toEqual({
      kind: 'findings',
      findings,
      unknownFields: 0,
    });
  });

  it('each stop reason and each batch state reaches its result', async () => {
    const ai = new FakeAi({ now: () => NOW });
    ai.script('s1', { kind: 'refusal' });
    ai.script('s2', { kind: 'max_tokens' });
    ai.script('s3', { kind: 'other_stop', stopReason: 'pause_turn' });
    ai.script('s4', { kind: 'schema_error' });
    ai.script('s5', { kind: 'errored' });
    ai.script('s6', { kind: 'expired' });
    ai.script('s7', { kind: 'canceled' });
    const ids = ['s1', 's2', 's3', 's4', 's5', 's6', 's7'];
    const { batchId } = await ai.createBatch(
      ids.map((customId) => ({ customId, request: REQUEST })),
    );
    ai.endAllBatches();
    const results = await collect(ai.batchResults(batchId));
    expect(results.map((r) => r.customId)).toEqual(ids);
    const kinds = results.map((r) =>
      r.type === 'succeeded' ? `succeeded:${parseExtraction(r.outcome, ALLOWED).kind}` : r.type,
    );
    expect(kinds).toEqual([
      'succeeded:refusal',
      'succeeded:truncated',
      'succeeded:invalid',
      'succeeded:invalid',
      'errored',
      'expired',
      'canceled',
    ]);
    expect(results[2]).toMatchObject({ outcome: { kind: 'other_stop', stopReason: 'pause_turn' } });
    expect(results[3]).toMatchObject({ outcome: { kind: 'end_turn' } });
    expect(results[4]).toEqual({ customId: 's5', type: 'errored', errorType: 'api_error' });
  });

  it('a batch is in progress until ended', async () => {
    let now = NOW;
    const ai = new FakeAi({ now: () => now });
    ai.script('a1', { kind: 'refusal' });
    const { batchId } = await ai.createBatch([{ customId: 'a1', request: REQUEST }]);
    expect(batchId).toBe('msgbatch_fake_1');
    expect(await ai.retrieveBatch(batchId)).toEqual({
      batchId,
      status: 'in_progress',
      createdAt: '2026-11-20T10:00:00.000Z',
      endedAt: null,
      requestCount: 1,
    });
    expect(await rejectionOf(collect(ai.batchResults(batchId)))).toBeInstanceOf(ProviderError);
    now = new Date('2026-11-20T11:00:00.000Z');
    ai.endBatch(batchId);
    expect(await ai.retrieveBatch(batchId)).toMatchObject({
      status: 'ended',
      endedAt: '2026-11-20T11:00:00.000Z',
    });
    expect(await collect(ai.batchResults(batchId))).toHaveLength(1);
  });

  it('lists batches newest first', async () => {
    const ai = new FakeAi({ now: () => NOW });
    ai.script('a1', { kind: 'refusal' });
    await ai.createBatch([{ customId: 'a1', request: REQUEST }]);
    await ai.createBatch([{ customId: 'a1', request: REQUEST }]);
    ai.endBatch('msgbatch_fake_1');
    const listed = await ai.listBatches({ limit: 100 });
    expect(listed.map((b) => [b.batchId, b.status])).toEqual([
      ['msgbatch_fake_2', 'in_progress'],
      ['msgbatch_fake_1', 'ended'],
    ]);
    expect(await ai.listBatches({ limit: 1 })).toHaveLength(1);
    expect(ai.batches).toEqual([
      { batchId: 'msgbatch_fake_1', customIds: ['a1'] },
      { batchId: 'msgbatch_fake_2', customIds: ['a1'] },
    ]);
  });

  it("failNextCreate raises each limit as UsageLimitError and is not retried by the caller's client wrapper", async () => {
    const ai = new FakeAi({ now: () => NOW });
    ai.script('a1', { kind: 'refusal' });
    const scopes: [FakeCreateFailure, string][] = [
      ['workspace_limit', 'workspace'],
      ['organization_limit', 'organization'],
      ['tier_limit', 'tier'],
    ];
    for (const [failure, scope] of scopes) {
      ai.failNextCreate(failure);
      const err = await rejectionOf(ai.createBatch([{ customId: 'a1', request: REQUEST }]));
      expect(err).toBeInstanceOf(UsageLimitError);
      expect((err as UsageLimitError).scope).toBe(scope);
    }
    ai.failNextCreate('server_error');
    expect(await rejectionOf(ai.createMessage(REQUEST, { key: 'a1' }))).toMatchObject({
      status: 500,
      retryable: true,
    });
    ai.failNextCreate('timeout');
    const timeout = await rejectionOf(ai.createBatch([{ customId: 'a1', request: REQUEST }]));
    expect(timeout).toBeInstanceOf(ProviderError);
    expect(timeout).toMatchObject({ status: null, retryable: true });
    // Each failure is one call: nothing was recorded and no batch exists.
    expect(ai.requests).toHaveLength(0);
    expect(ai.batches).toHaveLength(0);
    // The failure is spent; the next call goes through.
    expect(await ai.createBatch([{ customId: 'a1', request: REQUEST }])).toEqual({
      batchId: 'msgbatch_fake_1',
    });
  });

  it('an unscripted custom id throws UnexpectedOutboundCall', async () => {
    const ai = new FakeAi({ now: () => NOW });
    ai.script('a1', { kind: 'refusal' });
    const err = await rejectionOf(
      ai.createBatch([
        { customId: 'a1', request: REQUEST },
        { customId: 'b2', request: REQUEST },
      ]),
    );
    expect(err).toBeInstanceOf(UnexpectedOutboundCall);
    expect(ai.batches).toHaveLength(0);
    expect(await rejectionOf(ai.createMessage(REQUEST, { key: 'nobody' }))).toBeInstanceOf(
      UnexpectedOutboundCall,
    );
    expect(await rejectionOf(ai.retrieveBatch('msgbatch_unknown'))).toBeInstanceOf(
      UnexpectedOutboundCall,
    );
  });

  it('requests are recorded with their message params', async () => {
    const ai = new FakeAi({ now: () => NOW });
    ai.script('a1', { kind: 'refusal' });
    ai.script('call-1', { kind: 'json', value: { ok: true } });
    await ai.createBatch([{ customId: 'a1', request: REQUEST }]);
    await ai.createMessage(REQUEST, { key: 'call-1' });
    expect(ai.requests).toEqual([
      { via: 'batch', key: 'a1', request: REQUEST, params: toMessageParams(AI_MODEL, REQUEST) },
      {
        via: 'message',
        key: 'call-1',
        request: REQUEST,
        params: toMessageParams(AI_MODEL, REQUEST),
      },
    ]);
    expect(ai.requests[0]?.params).toMatchObject({
      model: 'claude-haiku-5-5',
      max_tokens: 2_500,
      output_config: { effort: 'low' },
    });
  });

  it('the 60,000-token guard applies to fake batches', async () => {
    const ai = new FakeAi({ now: () => NOW });
    ai.script('a1', { kind: 'refusal' });
    const big: AiRequest = { ...REQUEST, estimatedPromptTokens: 60_001 };
    expect(await rejectionOf(ai.createBatch([{ customId: 'a1', request: big }]))).toBeInstanceOf(
      PromptTooLargeError,
    );
    expect(await rejectionOf(ai.createMessage(big, { key: 'a1' }))).toBeInstanceOf(
      PromptTooLargeError,
    );
    expect(ai.requests).toHaveLength(0);
    expect(ai.batches).toHaveLength(0);
  });

  it('pass B lines carry their cited text', async () => {
    const ai = new FakeAi({ now: () => NOW });
    ai.script('b1', {
      kind: 'lines',
      lines: [
        { line: 'o1.pay_amount: 12000.00', citedText: SENTENCE },
        { line: 'o1.pay_period: year', citedText: null },
      ],
    });
    const request = buildSecondPassRequest(PAGE, ['o1.pay_amount', 'o1.pay_period']);
    const result = await runOne(ai, 'b1', request);
    if (result.type !== 'succeeded') throw new Error('expected succeeded');
    expect(result.outcome).toMatchObject({
      kind: 'end_turn',
      blocks: [
        { text: 'o1.pay_amount: 12000.00', citedTexts: [SENTENCE] },
        { text: '\no1.pay_period: year', citedTexts: [] },
      ],
    });
    expect(parseSecondPass(result.outcome, ALLOWED)).toEqual({
      kind: 'lines',
      lines: [
        { ref: 'o1', field: 'pay_amount', value: '12000.00', citedTexts: [SENTENCE] },
        { ref: 'o1', field: 'pay_period', value: 'year', citedTexts: [] },
      ],
    });
  });

  it('createMessage answers a json script by key', async () => {
    const ai = new FakeAi({ now: () => NOW });
    ai.script('phrases:fixture-power', {
      kind: 'json',
      value: { phrases: ['Who fixes the roads?'] },
    });
    const outcome = await ai.createMessage(REQUEST, { key: 'phrases:fixture-power' });
    expect(outcome).toEqual({
      kind: 'end_turn',
      blocks: [{ text: '{"phrases":["Who fixes the roads?"]}', citedTexts: [] }],
      usage: {
        inputTokens: REQUEST.estimatedPromptTokens,
        outputTokens: 400,
        cacheWrite5mTokens: 0,
        cacheWrite1hTokens: 0,
        cacheReadTokens: 0,
      },
    });
    ai.script('lost', { kind: 'expired' });
    expect(await rejectionOf(ai.createMessage(REQUEST, { key: 'lost' }))).toBeInstanceOf(
      ProviderError,
    );
  });
});

describe('FakeAi and the label kinds', () => {
  const VOCABULARY = {
    issues: ['defund-israel'],
    families: ['defund-israel.military-aid-israel'],
    countries: ['IL'],
  };
  const MEASURE: LabelMeasureInput = {
    body: 'us-house',
    identifier: 'H.R. 9001',
    title: 'Fixture Aid Limitation Act',
    versionCode: 'ih',
    basis: 'whole',
    text: 'No funds made available by this Act may be used for military assistance to Israel.',
  };
  const PASS_A = buildLabelARequest(MEASURE, LABEL_RULES_V1, VOCABULARY, {
    maxTokens: 2500,
    cache: true,
  });
  const PASS_B = buildLabelBRequest(MEASURE, LABEL_RULES_V1, { maxTokens: 2500, cache: false });
  const SCREEN = buildIssueScreenRequest(
    [
      {
        n: 1,
        body: 'wa-house',
        identifier: 'HB 1001',
        title: 'Fixture bill',
        subjects: [],
        excerpt: 'Fixture excerpt.',
      },
    ],
    SCREEN_RULES_V1,
    VOCABULARY.issues,
  );

  it('countTokens answers the estimate and a scripted count', async () => {
    const ai = new FakeAi({ now: () => NOW });
    expect(await ai.countTokens(PASS_A, { key: 'count-1' })).toEqual({
      inputTokens: PASS_A.estimatedPromptTokens,
    });
    ai.scriptCount('count-2', 4321);
    expect(await ai.countTokens(PASS_A, { key: 'count-2' })).toEqual({ inputTokens: 4321 });
    expect(ai.requests.map((r) => [r.via, r.key])).toEqual([
      ['count', 'count-1'],
      ['count', 'count-2'],
    ]);
    expect(ai.batches).toEqual([]);
  });

  it('each label kind reaches its result', async () => {
    const ai = new FakeAi({ now: () => NOW });
    const quote = MEASURE.text;
    ai.script('LA', {
      kind: 'json',
      value: {
        labels: [
          {
            issue: 'defund-israel',
            family: 'defund-israel.military-aid-israel',
            country: 'IL',
            yes_means: 'reverses',
            quote,
          },
        ],
        has_unrelated_provisions: { value: false, quote: null },
        binding: true,
      },
    });
    ai.script('LB', {
      kind: 'lines',
      lines: [
        {
          line: 'defund-israel, defund-israel.military-aid-israel, IL, reverses, clean',
          citedText: quote,
        },
      ],
    });
    ai.script('S', { kind: 'json', value: { items: [{ n: 1, issues: ['defund-israel'] }] } });
    const results = new Map(
      (
        await collect(
          ai.batchResults(
            await ai
              .createBatch([
                { customId: 'LA', request: PASS_A },
                { customId: 'LB', request: PASS_B },
                { customId: 'S', request: SCREEN },
              ])
              .then(({ batchId }) => {
                ai.endBatch(batchId);
                return batchId;
              }),
          ),
        )
      ).map((r) => [r.customId, r]),
    );
    const outcomeOf = (id: string) => {
      const result = results.get(id);
      if (result?.type !== 'succeeded') throw new Error('expected a succeeded result');
      return result.outcome;
    };
    expect(parseLabelA(outcomeOf('LA'), VOCABULARY)).toMatchObject({
      kind: 'labels',
      labels: [{ yesMeans: 'reverses', quote }],
    });
    expect(parseLabelB(outcomeOf('LB'), VOCABULARY)).toEqual({
      kind: 'lines',
      lines: [
        {
          issue: 'defund-israel',
          family: 'defund-israel.military-aid-israel',
          country: 'IL',
          direction: 'reverses',
          clean: 'clean',
          citedTexts: [quote],
        },
      ],
      rejected: [],
    });
    expect(parseIssueScreen(outcomeOf('S'), VOCABULARY.issues, 1)).toEqual({
      kind: 'items',
      items: [{ n: 1, issues: ['defund-israel'] }],
    });

    // Each stop reason and batch state, by custom_id.
    const states: readonly [string, FakeScript, string][] = [
      ['r', { kind: 'refusal' }, 'refusal'],
      ['m', { kind: 'max_tokens' }, 'truncated'],
      ['o', { kind: 'other_stop', stopReason: 'pause_turn' }, 'invalid'],
      ['s', { kind: 'schema_error' }, 'invalid'],
    ];
    for (const [id, script, kind] of states) {
      ai.script(id, script);
      const result = await runOne(ai, id, PASS_A);
      if (result.type !== 'succeeded') throw new Error('expected a succeeded result');
      expect(parseLabelA(result.outcome, VOCABULARY)).toEqual({ kind });
    }
    for (const kind of ['errored', 'expired', 'canceled'] as const) {
      ai.script(kind, { kind });
      expect((await runOne(ai, kind, PASS_B)).type).toBe(kind);
    }
  });

  it('params record cache_control and thinking', async () => {
    const ai = new FakeAi({ now: () => NOW });
    ai.script('LA', { kind: 'refusal' });
    ai.script('LB', { kind: 'refusal' });
    ai.script('S', { kind: 'refusal' });
    await ai.createBatch([
      { customId: 'LA', request: PASS_A },
      { customId: 'LB', request: PASS_B },
      { customId: 'S', request: SCREEN },
    ]);
    const params = new Map(
      ai.requests.map((r) => [
        r.key,
        r.params as { system: { cache_control?: unknown }[]; thinking?: unknown },
      ]),
    );
    expect(params.get('LA')?.system[0]?.cache_control).toEqual({ type: 'ephemeral', ttl: '1h' });
    expect(params.get('LA')).not.toHaveProperty('thinking');
    expect(params.get('LB')?.system[0]).not.toHaveProperty('cache_control');
    expect(params.get('S')?.system[0]).not.toHaveProperty('cache_control');
    expect(params.get('S')?.thinking).toEqual({ type: 'disabled' });
  });
});
