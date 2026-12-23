import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MS_MSCHCA_CHANCERY_CLERKS,
  MS_MSCHCA_DIRECTORY_URL,
  parseMsMschcaHtml,
  readMsMschcaChanceryClerks,
} from './ms-mschca-chancery-clerks.ts';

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

describe('Mississippi MSCHCA chancery clerks adapter', () => {
  it('parses county headings and clerk names while ignoring addresses and skipping interim rows', () => {
    const html = `
      <div class="et_pb_module et_pb_text"><div class="et_pb_text_inner"><h2>ADAMS</h2></div></div>
      <div class="et_pb_module et_pb_team_member">
        <div class="et_pb_team_member_description">
          <h4 class="et_pb_member_name">Jordan K. Mercer</h4>
          <p>100 Main St.<br>Natchez, MS 39120<br>Phone: (555) 010-1000</p>
        </div>
      </div>
      <div class="et_pb_module et_pb_text"><div class="et_pb_text_inner"><h2>DESOTO</h2></div></div>
      <div class="et_pb_module et_pb_team_member">
        <div class="et_pb_team_member_description">
          <h4 class="et_pb_member_name">Casey R. Vance, Jr.</h4>
        </div>
      </div>
      <div class="et_pb_module et_pb_text"><div class="et_pb_text_inner"><h2>HINDS</h2></div></div>
      <div class="et_pb_module et_pb_team_member">
        <div class="et_pb_team_member_description">
          <h4 class="et_pb_member_name">Interim Taylor Brooks</h4>
        </div>
      </div>
    `;
    const parsed = parseMsMschcaHtml(
      html,
      { sourceUrl: MS_MSCHCA_DIRECTORY_URL, readOn: '2026-12-23' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.selection]),
    ).toEqual([
      ['Adams County', 'Chancery Clerk', 'Jordan K. Mercer', 'elected'],
      ['DeSoto County', 'Chancery Clerk', 'Casey R. Vance, Jr.', 'elected'],
    ]);
    expect(parsed?.unread).toEqual(['Hinds County | Interim Taylor Brooks']);
  });

  it('fails closed when fewer than the minimum expected counties are present', async () => {
    const html = `
      <div class="et_pb_module et_pb_text"><div class="et_pb_text_inner"><h2>ADAMS</h2></div></div>
      <div class="et_pb_module et_pb_team_member">
        <h4 class="et_pb_member_name">Jordan K. Mercer</h4>
      </div>
    `;
    const ctx = mockContext({ [MS_MSCHCA_DIRECTORY_URL]: { status: 200, body: html } });
    expect(await readMsMschcaChanceryClerks(ctx)).toEqual({
      kind: 'format',
      directory: MS_MSCHCA_CHANCERY_CLERKS.key,
      url: MS_MSCHCA_DIRECTORY_URL,
    });
  });
});
