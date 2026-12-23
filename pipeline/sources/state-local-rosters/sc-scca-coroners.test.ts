import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  SC_SCCA_CORONERS,
  SC_SCCA_CORONERS_URL,
  parseScSccaCoronersHtml,
  readScSccaCoroners,
  scSccaCoronerTitle,
} from './sc-scca-coroners.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        const match = responses[req.url];
        if (match === undefined) return Promise.resolve({ kind: 'error', status: 404 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(match.body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'text/html',
        });
      },
    },
  } as unknown as RunContext;
}

describe('South Carolina SCCA county coroners adapter', () => {
  it('maps county coroner titles to the canonical SC county template title', () => {
    expect(scSccaCoronerTitle('Abbeville County', 'Coroner')).toBe('Abbeville County Coroner');
    expect(scSccaCoronerTitle('Abbeville County', 'Sheriff')).toBeNull();
  });

  it('parses coroner repeater cards while ignoring phone, fax, email, and street address paragraphs', () => {
    const html = `
      <div class="wixui-repeater__item">
        <div data-testid="richTextElement"><p><a href="https://abbevillecountysc.com/coroner/">Abbeville County</a></p></div>
        <div data-testid="richTextElement"><h3>Coroners Office</h3></div>
        <div data-testid="richTextElement">
          <p>Jordan K. Mercer</p>
          <p>(p) 864-555-0100</p>
          <p>(f) 864-555-0101</p>
          <p><a href="mailto:example@example.invalid">example@example.invalid</a></p>
          <p>100 Main Street Abbeville, SC 29620</p>
        </div>
      </div>
      <div class="wixui-repeater__item">
        <div data-testid="richTextElement"><p>Pickens County</p></div>
        <div data-testid="richTextElement"><h3>Coroners Office</h3></div>
        <div data-testid="richTextElement"><p>Casey R. Vance</p></div>
      </div>
      <div class="wixui-repeater__item">
        <div data-testid="richTextElement"><p>Williamburg County</p></div>
        <div data-testid="richTextElement"><h3>Coroners Office</h3></div>
        <div data-testid="richTextElement"><p>Morgan L. Ellis</p></div>
      </div>
      <div class="wixui-repeater__item">
        <div data-testid="richTextElement"><p>Union County</p></div>
        <div data-testid="richTextElement"><h3>Coroners Office</h3></div>
        <div data-testid="richTextElement"><p>Interim Taylor Brooks</p></div>
      </div>
    `;
    const parsed = parseScSccaCoronersHtml(
      html,
      { sourceUrl: SC_SCCA_CORONERS_URL, readOn: '2026-12-23' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.officePage]),
    ).toEqual([
      ['Abbeville County', 'Coroner', 'Jordan K. Mercer', 'https://abbevillecountysc.com/coroner/'],
      ['Pickens County', 'Coroner', 'Casey R. Vance', null],
      ['Williamsburg County', 'Coroner', 'Morgan L. Ellis', null],
    ]);
    expect(parsed?.unread).toEqual(['Union County | Interim Taylor Brooks']);
  });

  it('fails closed when fewer than the minimum expected counties parse', async () => {
    const html = `<div class="wixui-repeater__item"><div data-testid="richTextElement"><p>Abbeville County</p></div><div data-testid="richTextElement"><p>Jordan K. Mercer</p></div></div>`;
    const ctx = mockContext({ [SC_SCCA_CORONERS_URL]: { status: 200, body: html } });
    expect(await readScSccaCoroners(ctx)).toEqual({
      kind: 'format',
      directory: SC_SCCA_CORONERS.key,
      url: SC_SCCA_CORONERS_URL,
    });
  });
});
