import { describe, expect, it } from 'vitest';

import { pageElement } from './page-element';

describe('pageElement', () => {
  it("is the element itself when it takes listeners, as a browser's does", () => {
    const element = { addEventListener: () => undefined };
    expect(pageElement(element)).toBe(element);
  });

  it("is null for a phone's view, which names the method and holds nothing there", () => {
    const view: unknown = Object.create({ addEventListener: undefined });
    expect(view).toHaveProperty('addEventListener', undefined);
    expect(pageElement(view)).toBeNull();
  });

  it('is null before there is a view', () => {
    expect(pageElement(null)).toBeNull();
    expect(pageElement(undefined)).toBeNull();
    expect(pageElement({})).toBeNull();
  });
});
