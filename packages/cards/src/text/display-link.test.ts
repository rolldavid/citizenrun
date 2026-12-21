import { BRAND } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { casedHost, displayLink } from './display-link.ts';

// CARD-share-image: the link a shared image prints carries the product's name in its own casing.

const brand = { displayName: BRAND.displayName, slug: BRAND.slug };

describe('casedHost', () => {
  it('cases the product name in a host', () => {
    expect(casedHost(`${BRAND.slug}.test`, brand)).toBe(`${BRAND.displayName}.test`);
  });

  it('matches without regard to case', () => {
    expect(casedHost(`${BRAND.slug.toUpperCase()}.org`, brand)).toBe(`${BRAND.displayName}.org`);
  });

  it('replaces the first occurrence only', () => {
    expect(casedHost(`go.${BRAND.slug}.${BRAND.slug}.test`, brand)).toBe(
      `go.${BRAND.displayName}.${BRAND.slug}.test`,
    );
  });

  it('leaves other hosts alone', () => {
    expect(casedHost('localhost:8080', brand)).toBe('localhost:8080');
    expect(casedHost('', brand)).toBe('');
  });

  it('changes the case of nothing else', () => {
    expect(casedHost(`Staging.${BRAND.slug}.Example.TEST`, brand)).toBe(
      `Staging.${BRAND.displayName}.Example.TEST`,
    );
  });

  it('a brand with no slug changes nothing', () => {
    expect(casedHost('example.test', { displayName: 'Name', slug: '' })).toBe('example.test');
  });
});

describe('displayLink', () => {
  it('joins the path', () => {
    expect(displayLink(`${BRAND.slug}.test`, '/office/x', brand)).toBe(
      `${BRAND.displayName}.test/office/x`,
    );
  });

  it('the path is never cased', () => {
    // A slug that holds the product's own slug stays as the route spells it.
    expect(displayLink('example.test', `/office/${BRAND.slug}`, brand)).toBe(
      `example.test/office/${BRAND.slug}`,
    );
  });
});
