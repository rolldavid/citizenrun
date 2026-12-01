import { describe, expect, it } from 'vitest';
import { SVIX_TOLERANCE_SECONDS, signSvixPayload, verifySvixSignature } from './svix.ts';

// CTL-10, E-NOTIF-03 step 1: the Svix scheme Resend signs its webhooks with.

// Svix's published example for manual verification.
const EXAMPLE = {
  secret: 'whsec_plJ3nmyCDGBKInavdOK15jsl',
  msgId: 'msg_loFOjxBNrRLzqYUf',
  timestamp: '1731705121',
  rawBody: '{"event_type":"ping","data":{"success":true}}',
  signatureHeader: 'v1,rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0=',
};
const EXAMPLE_NOW = new Date(Number(EXAMPLE.timestamp) * 1000);

// A fixture secret made for these tests: 32 bytes, base64.
const SECRET = `whsec_${Buffer.alloc(32, 7).toString('base64')}`;
const NOW = new Date('2027-03-02T12:00:00.000Z');
const NOW_SECONDS = String(NOW.getTime() / 1000);
const BODY = '{"type":"email.bounced","data":{"to":["someone@example.test"]}}';

function signed(overrides: { timestamp?: string; rawBody?: string; secret?: string } = {}) {
  const timestamp = overrides.timestamp ?? NOW_SECONDS;
  const rawBody = overrides.rawBody ?? BODY;
  return {
    secret: SECRET,
    msgId: 'msg_fixture_1',
    timestamp,
    rawBody,
    signatureHeader: signSvixPayload({
      secret: overrides.secret ?? SECRET,
      msgId: 'msg_fixture_1',
      timestamp,
      rawBody,
    }),
    now: NOW,
  };
}

describe('verifySvixSignature', () => {
  it("verifies Svix's published example", () => {
    expect(verifySvixSignature({ ...EXAMPLE, now: EXAMPLE_NOW })).toBe(true);
    expect(
      signSvixPayload({
        secret: EXAMPLE.secret,
        msgId: EXAMPLE.msgId,
        timestamp: EXAMPLE.timestamp,
        rawBody: EXAMPLE.rawBody,
      }),
    ).toBe(EXAMPLE.signatureHeader);
    // The example's timestamp is long past: checked against today it is refused.
    expect(verifySvixSignature({ ...EXAMPLE, now: NOW })).toBe(false);
  });

  it('a wrong secret fails', () => {
    const other = `whsec_${Buffer.alloc(32, 8).toString('base64')}`;
    expect(verifySvixSignature(signed())).toBe(true);
    expect(verifySvixSignature(signed({ secret: other }))).toBe(false);
  });

  it('one changed byte of the body fails', () => {
    const input = signed();
    expect(verifySvixSignature({ ...input, rawBody: BODY.replace('bounced', 'bounceD') })).toBe(
      false,
    );
    expect(verifySvixSignature({ ...input, rawBody: `${BODY} ` })).toBe(false);
    expect(verifySvixSignature({ ...input, msgId: 'msg_fixture_2' })).toBe(false);
  });

  it('a timestamp 301 seconds away fails and 299 passes', () => {
    const seconds = NOW.getTime() / 1000;
    for (const offset of [-301, 301]) {
      expect(
        verifySvixSignature(signed({ timestamp: String(seconds + offset) })),
        String(offset),
      ).toBe(false);
    }
    for (const offset of [-299, 299, -SVIX_TOLERANCE_SECONDS, SVIX_TOLERANCE_SECONDS]) {
      expect(
        verifySvixSignature(signed({ timestamp: String(seconds + offset) })),
        String(offset),
      ).toBe(true);
    }
  });

  it('one good entry among several passes', () => {
    const input = signed();
    const wrong = `v1,${Buffer.alloc(32, 1).toString('base64')}`;
    expect(
      verifySvixSignature({
        ...input,
        signatureHeader: `${wrong} ${input.signatureHeader} ${wrong}`,
      }),
    ).toBe(true);
    expect(verifySvixSignature({ ...input, signatureHeader: `${wrong} ${wrong}` })).toBe(false);
  });

  it('a v2 entry is ignored', () => {
    const input = signed();
    const good = input.signatureHeader.slice('v1,'.length);
    expect(verifySvixSignature({ ...input, signatureHeader: `v2,${good}` })).toBe(false);
    expect(verifySvixSignature({ ...input, signatureHeader: `v1a,${good}` })).toBe(false);
    expect(verifySvixSignature({ ...input, signatureHeader: `v2,${good} v1,${good}` })).toBe(true);
  });

  it('bad base64 fails without throwing', () => {
    const input = signed();
    for (const header of ['v1,***', 'v1,', 'v1,abc', 'v1,ab=c', '', ' ', 'v1']) {
      expect(() => verifySvixSignature({ ...input, signatureHeader: header })).not.toThrow();
      expect(verifySvixSignature({ ...input, signatureHeader: header }), header).toBe(false);
    }
    expect(verifySvixSignature({ ...input, secret: 'whsec_***' })).toBe(false);
    expect(verifySvixSignature({ ...input, secret: 'whsec_' })).toBe(false);
  });

  it('a non-numeric timestamp fails', () => {
    const input = signed();
    for (const timestamp of ['abc', '', '1e9', '-1', ' 1', '1234567890123', `${NOW_SECONDS}.0`]) {
      expect(verifySvixSignature({ ...input, timestamp }), timestamp).toBe(false);
    }
    expect(verifySvixSignature({ ...input, now: new Date(Number.NaN) })).toBe(false);
  });
});
