import { createI18n } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { renderPush } from './render.ts';
import type { PushOfficeFacts, PushRow, RenderedPush } from './render.ts';

const t = createI18n({ lng: 'en' }).t;
const NOW = new Date('2027-03-01T15:00:00Z');
const ctx = { t, now: NOW };

// Fixture offices in the fixture state ZZ.
const TREASURER: PushOfficeFacts = {
  id: '0190a000-0000-7000-8000-000000000001',
  slug: 'zz-fixture-county-treasurer',
  title: 'Fixture County Treasurer',
  timezone: 'America/New_York',
};
const CLERK: PushOfficeFacts = {
  id: '0190a000-0000-7000-8000-000000000002',
  slug: 'zz-fixture-county-clerk',
  title: 'Fixture County Clerk',
  timezone: 'America/New_York',
};
const ELECTION_ID = '0190a000-0000-7000-8000-0000000000e1';
const ACTOR_A = '0190a000-0000-7000-8000-0000000000a1';
const ACTOR_B = '0190a000-0000-7000-8000-0000000000b1';
const ACTOR_C = '0190a000-0000-7000-8000-0000000000c1';

let rowNumber = 0;
function rowId(): string {
  rowNumber += 1;
  return `0190a000-0000-7000-8000-${String(rowNumber).padStart(12, '0')}`;
}

function declaration(
  actor: 'a' | 'b' | 'c',
  office: PushOfficeFacts = TREASURER,
  generic = false,
): Extract<PushRow, { type: 'public_declaration' }> {
  const actorId = { a: ACTOR_A, b: ACTOR_B, c: ACTOR_C }[actor];
  return {
    type: 'public_declaration',
    id: rowId(),
    actorId,
    actorHandle: `test_${actor}`,
    office,
    generic,
  };
}

function reminder(
  overrides: Partial<Extract<PushRow, { type: 'deadline_reminder' }>> = {},
): Extract<PushRow, { type: 'deadline_reminder' }> {
  return {
    type: 'deadline_reminder',
    id: rowId(),
    electionId: ELECTION_ID,
    closesOn: '2027-03-05',
    office: TREASURER,
    declared: true,
    generic: false,
    ...overrides,
  };
}

function changed(generic = false): Extract<PushRow, { type: 'deadline_changed' }> {
  return { type: 'deadline_changed', id: rowId(), office: TREASURER, generic };
}

function strings(push: RenderedPush): string {
  return JSON.stringify(push);
}

describe('renderPush', () => {
  it('a public declaration names the office', () => {
    const row = declaration('a');
    const push = renderPush([row], ctx);
    expect(push.body).toBe(
      "@test_a says they're running for Fixture County Treasurer. Not verified.",
    );
    expect(push.title).toBeNull();
    expect(push.data).toEqual({
      url: '/office/zz-fixture-county-treasurer',
      nid: row.id,
      t: 'public_declaration',
    });
    expect(Object.keys(push.data).sort()).toEqual(['nid', 't', 'url']);
    expect(push.ttl).toBe(3_600);
    expect(push.priority).toBe('normal');
    expect(push.channelId).toBe('civic');
    expect(push.collapseId).toBe('n:public_declaration');
    expect(push.sound).toBe('default');
  });

  it('two declarers of one office are grouped', () => {
    const newest = declaration('a');
    const two = renderPush([newest, declaration('b')], ctx);
    expect(two.body).toBe(
      "@test_a and 1 other person say they're running for Fixture County Treasurer. Not verified.",
    );
    expect(two.data).toEqual({
      url: '/office/zz-fixture-county-treasurer',
      nid: newest.id,
      t: 'public_declaration',
    });
    const three = renderPush([declaration('a'), declaration('b'), declaration('c')], ctx);
    expect(three.body).toBe(
      "@test_a and 2 other people say they're running for Fixture County Treasurer. Not verified.",
    );
    // A second row from the same actor is not another person.
    const repeat = renderPush([declaration('a'), declaration('a')], ctx);
    expect(repeat.body).toBe(
      "@test_a says they're running for Fixture County Treasurer. Not verified.",
    );
  });

  it('declarations on several offices are summed up', () => {
    const newest = declaration('a', CLERK);
    const many = renderPush([newest, declaration('b', TREASURER)], ctx);
    expect(many.body).toBe(
      "@test_a and 1 other person say they're running for offices you follow. Not verified.",
    );
    expect(many.data).toEqual({ url: '/activity', nid: newest.id, t: 'public_declaration' });
    expect(many.title).toBeNull();
    const more = renderPush(
      [declaration('a', CLERK), declaration('b', TREASURER), declaration('c', TREASURER)],
      ctx,
    );
    expect(more.body).toBe(
      "@test_a and 2 other people say they're running for offices you follow. Not verified.",
    );

    const oneActor = declaration('a', CLERK);
    const alone = renderPush([oneActor, declaration('a', TREASURER)], ctx);
    expect(alone.body).toBe("@test_a says they're running for Fixture County Clerk. Not verified.");
    expect(alone.data).toEqual({
      url: '/office/zz-fixture-county-clerk',
      nid: oneActor.id,
      t: 'public_declaration',
    });
  });

  it('a private declaration is generic', () => {
    const generic = "Someone says they're running for an office you're running for. Not verified.";
    const single = renderPush([declaration('a', TREASURER, true)], ctx);
    const grouped = renderPush(
      [declaration('a', TREASURER, true), declaration('b', TREASURER, true)],
      ctx,
    );
    for (const push of [single, grouped]) {
      expect(push.body).toBe(generic);
      expect(push.data.url).toBe('/profile');
      for (const text of [push.body, JSON.stringify(push.data), push.collapseId]) {
        expect(text).not.toContain(TREASURER.title);
        expect(text).not.toContain(TREASURER.slug);
      }
    }
  });

  it("reminders count days in the office's zone", () => {
    const at = (iso: string): RenderedPush => renderPush([reminder()], { t, now: new Date(iso) });
    expect(at('2027-03-04T04:59:59Z').body).toBe(
      'Filing for Fixture County Treasurer closes in 2 days.',
    );
    expect(at('2027-03-04T05:00:00Z').body).toBe(
      'Filing for Fixture County Treasurer closes in 1 day.',
    );
    expect(at('2027-03-05T05:00:00Z').body).toBe(
      'Filing for Fixture County Treasurer closes today.',
    );
    const push = at('2027-03-04T05:00:00Z');
    expect(push.title).toBe('Filing deadline');
    expect(push.collapseId).toBe(`n:deadline:${ELECTION_ID}`);
    expect(push.channelId).toBe('deadlines');
    expect(push.ttl).toBe(86_400);
    expect(push.priority).toBe('normal');
    expect(push.data.t).toBe('deadline_reminder');
  });

  it('a reminder links to the run plan only for a declarer', () => {
    const now = { t, now: new Date('2027-03-04T05:00:00Z') };
    expect(renderPush([reminder({ declared: true })], now).data.url).toBe(
      '/office/zz-fixture-county-treasurer/run',
    );
    expect(renderPush([reminder({ declared: false })], now).data.url).toBe(
      '/office/zz-fixture-county-treasurer',
    );
    const generic = renderPush([reminder({ generic: true })], now);
    expect(generic.data.url).toBe('/profile');
    expect(generic.body).toBe("A filing deadline for an office you're running for is in 1 day.");
    expect(
      renderPush([reminder({ generic: true })], { t, now: new Date('2027-03-04T04:00:00Z') }).body,
    ).toBe("A filing deadline for an office you're running for is in 2 days.");
    expect(
      renderPush([reminder({ generic: true })], { t, now: new Date('2027-03-05T12:00:00Z') }).body,
    ).toBe("A filing deadline for an office you're running for is today.");
    expect(strings(generic)).not.toContain(TREASURER.title);
    expect(strings(generic)).not.toContain(TREASURER.slug);
  });

  it('a past deadline is refused', () => {
    expect(() => renderPush([reminder({ closesOn: '2027-02-28' })], ctx)).toThrow(RangeError);
  });

  it('a changed deadline is urgent', () => {
    const row = changed();
    const push = renderPush([row], ctx);
    expect(push.body).toBe(
      'The filing details for Fixture County Treasurer changed. Check your run plan.',
    );
    expect(push.title).toBe('Filing details changed');
    expect(push.priority).toBe('high');
    expect(push.ttl).toBe(604_800);
    expect(push.channelId).toBe('deadlines');
    expect(push.data).toEqual({
      url: '/office/zz-fixture-county-treasurer/run',
      nid: row.id,
      t: 'deadline_changed',
    });
    expect(push.collapseId).toBe(`n:deadline_changed:${TREASURER.id}`);
    const generic = renderPush([changed(true)], ctx);
    expect(generic.body).toBe(
      "Filing details changed for an office you're running for. Check your run plan.",
    );
    expect(generic.data.url).toBe('/profile');
    expect(generic.body).not.toContain(TREASURER.title);
  });

  it('the export notice opens settings', () => {
    const id = rowId();
    const push = renderPush([{ type: 'account_notice', id, notice: 'export_ready' }], ctx);
    expect(push.body).toBe('Your data export is ready. Download it from Settings within 24 hours.');
    expect(push.title).toBeNull();
    expect(push.data).toEqual({ url: '/settings', nid: id, t: 'account_notice' });
    expect(push.channelId).toBe('account');
    expect(push.collapseId).toBe('n:account:export_ready');
    expect(push.ttl).toBe(86_400);
  });

  it('no ballot line or party reaches a push', () => {
    const office: PushOfficeFacts = { ...TREASURER, title: 'Fixture Office' };
    // The recipient's ballot line travels beside the row; the renderer must not copy it anywhere.
    const recipient = { ballotLine: 'party:fixturepartyx' };
    const now = { t, now: new Date('2027-03-04T05:00:00Z') };
    const rows: PushRow[][] = [
      [{ ...declaration('a', office), ...recipient }],
      [
        { ...declaration('a', office), ...recipient },
        { ...declaration('b', office), ...recipient },
      ],
      [{ ...reminder({ office }), ...recipient }],
      [{ ...reminder({ office, generic: true }), ...recipient }],
      [{ ...changed(), office, ...recipient }],
    ];
    for (const group of rows) {
      expect(strings(renderPush(group, now))).not.toContain('fixturepartyx');
    }
  });

  it('stays within the push size limit', () => {
    const office: PushOfficeFacts = { ...TREASURER, title: 'F'.repeat(200) };
    const to = `ExponentPushToken[${'x'.repeat(181)}]`;
    expect(to).toHaveLength(200);
    const now = { t, now: new Date('2027-03-04T05:00:00Z') };
    for (const push of [
      renderPush([declaration('a', office), declaration('b', office)], now),
      renderPush([reminder({ office })], now),
      renderPush([{ ...changed(), office }], now),
    ]) {
      expect(Buffer.byteLength(JSON.stringify({ to, ...push }), 'utf8')).toBeLessThan(4_096);
    }
  });

  it('rows of two types are refused', () => {
    expect(() => renderPush([declaration('a'), changed()], ctx)).toThrow(RangeError);
    expect(() => renderPush([changed(), declaration('a')], ctx)).toThrow(RangeError);
    expect(() => renderPush([], ctx)).toThrow(RangeError);
    expect(() => renderPush([changed(), changed()], ctx)).toThrow(RangeError);
    expect(() => renderPush([reminder(), reminder()], ctx)).toThrow(RangeError);
  });
});
