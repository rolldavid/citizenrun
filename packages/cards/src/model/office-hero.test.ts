import { beforeAll, describe, expect, it } from 'vitest';
import {
  FIXTURE_CTX,
  NO_PHOTO_OPTIONS,
  OFFICE_HERO_FIXTURES,
  RUN_AGAINST_FIXTURES,
} from '../__fixtures__/office.fixtures.ts';
import { setStrictGlyphs } from '../layout-text.ts';
import { modelOf, t } from '../regions/testing/support.ts';
import { buildOfficeHeroModel } from './office-hero.ts';

beforeAll(() => {
  setStrictGlyphs(true);
});

describe('the office hero', () => {
  it('hero model', () => {
    const model = buildOfficeHeroModel(
      RUN_AGAINST_FIXTURES.known,
      t,
      FIXTURE_CTX,
      NO_PHOTO_OPTIONS,
    );
    expect(model).toEqual(modelOf(RUN_AGAINST_FIXTURES.known).top);
    expect(model.sticker).toBeNull();
  });

  it('the hero takes it', () => {
    const model = buildOfficeHeroModel(
      OFFICE_HERO_FIXTURES.noHolder,
      t,
      FIXTURE_CTX,
      NO_PHOTO_OPTIONS,
    );
    expect(model.kicker).toEqual({ issueId: 'property-taxes', label: 'Property taxes' });
    expect(model).toEqual(modelOf(RUN_AGAINST_FIXTURES.noHolder).top);
    expect(model.holder).toBeNull();
  });
});
