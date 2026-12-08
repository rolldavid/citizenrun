import {
  AI_MODEL,
  ScreenAbortedError,
  ScreenKindError,
  reserveForScreen,
  screenCostMicroUsd,
} from '@citizenrun/ai';
import type { ScreenKind, ScreenResult, ScreenTextInput } from '@citizenrun/ai';
import { describe, expect, it } from 'vitest';
import { FakeAi } from './ai.ts';
import type { FakeScreenOutcome } from './ai.ts';
import { UnexpectedOutboundCall } from './outbound.ts';

const USAGE = {
  inputTokens: 1200,
  outputTokens: 40,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  cacheReadTokens: 1000,
};
const COST = screenCostMicroUsd(USAGE);

const signal = (): AbortSignal => new AbortController().signal;

function text(value: string, kind: ScreenKind = 'comment'): ScreenTextInput {
  return { kind, text: value, parentCaption: null };
}

async function outcomeOf(outcome: FakeScreenOutcome): Promise<ScreenResult> {
  return new FakeAi({ defaultOutcome: outcome }).screenText(text('fixture text'), {
    signal: signal(),
  });
}

describe('the worker FakeAi', () => {
  it('each outcome gives the client result', async () => {
    expect(COST).toBeGreaterThan(0);
    expect(await outcomeOf('allow')).toEqual({
      status: 'ok',
      verdict: { decision: 'allow', category: 'none', reason: 'fixture: no rule broken' },
      usage: USAGE,
      costMicroUsd: COST,
    });
    expect(await outcomeOf('hold:threat')).toEqual({
      status: 'ok',
      verdict: { decision: 'hold', category: 'threat', reason: 'fixture: threat' },
      usage: USAGE,
      costMicroUsd: COST,
    });
    expect(await outcomeOf('hold:voting_misinfo')).toEqual({
      status: 'ok',
      verdict: { decision: 'hold', category: 'voting_misinfo', reason: 'fixture: voting_misinfo' },
      usage: USAGE,
      costMicroUsd: COST,
    });
    expect(await outcomeOf('hold:none')).toEqual({
      status: 'error',
      failure: 'invalid_verdict',
      usage: USAGE,
      costMicroUsd: COST,
    });
    expect(await outcomeOf('refusal')).toEqual({
      status: 'refused',
      failure: 'refusal',
      usage: USAGE,
      costMicroUsd: COST,
    });
    expect(await outcomeOf('max_tokens')).toEqual({
      status: 'error',
      failure: 'max_tokens',
      usage: USAGE,
      costMicroUsd: COST,
    });
    expect(await outcomeOf('schema_error')).toEqual({
      status: 'error',
      failure: 'schema',
      usage: USAGE,
      costMicroUsd: COST,
    });
    expect(await outcomeOf('timeout')).toEqual({
      status: 'error',
      failure: 'timeout',
      usage: null,
      costMicroUsd: 0,
    });
    expect(await outcomeOf('budget_limit')).toEqual({
      status: 'budget',
      failure: 'workspace_limit',
      usage: null,
      costMicroUsd: 0,
    });
  });

  it('scripted text wins over the default', async () => {
    const ai = new FakeAi({ defaultOutcome: 'allow' });
    ai.scriptText('a scripted fixture', 'hold:harassment');
    const held = await ai.screenText(text('a scripted fixture'), { signal: signal() });
    expect(held.status === 'ok' && held.verdict.decision).toBe('hold');
    const allowed = await ai.screenText(text('another fixture'), { signal: signal() });
    expect(allowed.status === 'ok' && allowed.verdict.decision).toBe('allow');
    ai.setDefaultOutcome('refusal');
    expect((await ai.screenText(text('another fixture'), { signal: signal() })).status).toBe(
      'refused',
    );
    expect(ai.model).toBe(AI_MODEL);
    const input = text('a reserve fixture');
    expect(ai.reserveMicroUsd(input)).toBe(reserveForScreen(input));
  });

  it('an unscripted request throws UnexpectedOutboundCall', async () => {
    const ai = new FakeAi();
    await expect(ai.screenText(text('fixture'), { signal: signal() })).rejects.toBeInstanceOf(
      UnexpectedOutboundCall,
    );
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    await expect(
      ai.screenPhoto({ jpeg, width: 4, height: 3 }, { signal: signal() }),
    ).rejects.toBeInstanceOf(UnexpectedOutboundCall);
    // Recorded first, so a test sees what was attempted.
    expect(ai.screenRequests).toHaveLength(2);
  });

  it('records requests without bytes', async () => {
    const ai = new FakeAi({ defaultOutcome: 'allow', photoOutcome: 'hold:violence' });
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const photo = await ai.screenPhoto({ jpeg, width: 768, height: 512 }, { signal: signal() });
    expect(photo.status === 'ok' && photo.verdict.category).toBe('violence');
    await ai.screenText(
      { kind: 'caption', text: 'a caption fixture', parentCaption: 'a parent fixture' },
      { signal: signal() },
    );
    expect(ai.screenRequests).toEqual([
      { type: 'photo', width: 768, height: 512, byteLength: 6 },
      {
        type: 'text',
        kind: 'caption',
        text: 'a caption fixture',
        parentCaption: 'a parent fixture',
      },
    ]);
    // Without a photo outcome, a photo takes the default.
    const plain = new FakeAi({ defaultOutcome: 'allow' });
    const allowed = await plain.screenPhoto({ jpeg, width: 2, height: 2 }, { signal: signal() });
    expect(allowed.status === 'ok' && allowed.verdict.decision).toBe('allow');
    plain.setPhotoOutcome('budget_limit');
    expect(
      (await plain.screenPhoto({ jpeg, width: 2, height: 2 }, { signal: signal() })).status,
    ).toBe('budget');
  });

  it('a message kind is refused', async () => {
    const ai = new FakeAi({ defaultOutcome: 'allow' });
    const message = {
      kind: 'message',
      text: 'fixture',
      parentCaption: null,
    } as unknown as ScreenTextInput; // a kind the type refuses, as a caller bug would send
    await expect(ai.screenText(message, { signal: signal() })).rejects.toBeInstanceOf(
      ScreenKindError,
    );
    expect(ai.screenRequests).toEqual([]);
  });

  it('an aborted signal is refused before anything is recorded', async () => {
    const ai = new FakeAi({ defaultOutcome: 'allow' });
    const controller = new AbortController();
    controller.abort();
    await expect(
      ai.screenText(text('fixture'), { signal: controller.signal }),
    ).rejects.toBeInstanceOf(ScreenAbortedError);
    await expect(
      ai.screenPhoto(
        { jpeg: new Uint8Array([0xff, 0xd8, 0xff]), width: 1, height: 1 },
        { signal: controller.signal },
      ),
    ).rejects.toBeInstanceOf(ScreenAbortedError);
    expect(ai.screenRequests).toEqual([]);
  });
});
