import { describe, expect, it } from 'vitest';
import { PostViewSchema } from './posts.ts';
import { SHARE_LONG_NOTE, sharedFixtures } from './shares.fixtures.ts';
import {
  CreateShareBodySchema,
  SHARE_STATES,
  SHARE_TYPES,
  SharedThingSchema,
  ShareStatementSchema,
  moneyShareKey,
  parseMoneyShareKey,
} from './shares.ts';

const ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5fb1';
const FIXTURES = Object.entries(sharedFixtures);

describe('SharedThing', () => {
  it.each(FIXTURES)('%s is what the schema reads', (_name, fixture) => {
    expect(SharedThingSchema.parse(fixture)).toEqual(fixture);
  });

  it('the fixtures hold every kind and every state', () => {
    const things = FIXTURES.map(([, fixture]) => fixture);
    expect(new Set(things.map((thing) => thing.type))).toEqual(new Set(SHARE_TYPES));
    expect(new Set(things.map((thing) => thing.state))).toEqual(new Set(SHARE_STATES));
    for (const type of SHARE_TYPES) {
      expect(things.some((thing) => thing.type === type && thing.state === 'gone')).toBe(true);
    }
  });

  it('refuses a held or a missing fact that still carries a value', () => {
    for (const state of ['under_review', 'gone'] as const) {
      expect(SharedThingSchema.safeParse({ ...sharedFixtures.voteYes, state }).success).toBe(false);
    }
    expect(
      SharedThingSchema.safeParse({
        ...sharedFixtures.voteUnderReview,
        source: sharedFixtures.voteYes.source,
      }).success,
    ).toBe(false);
    expect(
      SharedThingSchema.safeParse({ ...sharedFixtures.moneyRaised, statement: null }).success,
    ).toBe(false);
  });

  it('the details follow the kind', () => {
    expect(SharedThingSchema.safeParse({ ...sharedFixtures.voteYes, type: 'money' }).success).toBe(
      false,
    );
  });

  it('a total never stands without the day it runs through', () => {
    const { money, person } = sharedFixtures.moneyRaised.details;
    expect(
      SharedThingSchema.safeParse({
        ...sharedFixtures.moneyRaised,
        details: { person, money: { ...money, through: null } },
      }).success,
    ).toBe(false);
  });

  it('a statement holds the values of its template', () => {
    expect(
      ShareStatementSchema.safeParse({
        template: 'share.vote',
        values: { name: 'Fixture Holder', option: 'maybe', identifier: 'SB 12' },
      }).success,
    ).toBe(false);
  });
});

describe('the key of a period', () => {
  it('is read back as it was made', () => {
    for (const scope of ['federal', 'ZZ', 'ZZ-FIXT']) {
      const parts = { personId: ID, scope, cycle: 2026 };
      expect(parseMoneyShareKey(moneyShareKey(parts))).toEqual(parts);
    }
  });

  it.each(['', ID, `${ID}|federal`, `${ID}|zz|2026`, `${ID}|federal|26`, `x|federal|2026`])(
    'refuses %j',
    (key) => {
      expect(parseMoneyShareKey(key)).toBeNull();
    },
  );
});

describe('CreateShareBody', () => {
  const body = { id: ID, type: 'office', key: ID };

  it('trims the note, and an empty one is none', () => {
    expect(CreateShareBodySchema.parse({ ...body, note: '  hi  ' }).note).toBe('hi');
    expect(CreateShareBodySchema.parse({ ...body, note: ' ' }).note).toBeNull();
    expect(CreateShareBodySchema.parse({ ...body, note: SHARE_LONG_NOTE }).note).toBe(
      SHARE_LONG_NOTE.trim(),
    );
    expect(CreateShareBodySchema.safeParse({ ...body, note: 'x'.repeat(281) }).success).toBe(false);
  });

  it('names the share it replaces, or none', () => {
    expect(CreateShareBodySchema.parse({ ...body, replaces: ID }).replaces).toBe(ID);
    expect(CreateShareBodySchema.parse({ ...body, replaces: null }).replaces).toBeNull();
    expect(CreateShareBodySchema.parse(body).replaces ?? null).toBeNull();
    expect(CreateShareBodySchema.safeParse({ ...body, replaces: 'nothing' }).success).toBe(false);
  });

  it('refuses an unknown kind, an empty or an overlong key, and a NUL', () => {
    for (const change of [
      { type: 'district' },
      { key: '' },
      { key: 'k'.repeat(301) },
      { key: 'a\u0000b' },
    ]) {
      expect(CreateShareBodySchema.safeParse({ ...body, ...change }).success).toBe(false);
    }
  });

  it('takes no number or sentence of the card from a client', () => {
    expect(CreateShareBodySchema.parse({ ...body, raisedCents: 5 })).not.toHaveProperty(
      'raisedCents',
    );
  });
});

describe('PostView', () => {
  it('reads a post of an older API, which has no `shared`', () => {
    expect(PostViewSchema.shape.shared.safeParse(undefined).success).toBe(true);
    expect(PostViewSchema.shape.shared.safeParse(null).success).toBe(true);
    expect(PostViewSchema.shape.shared.safeParse(sharedFixtures.voteYes).success).toBe(true);
  });
});
