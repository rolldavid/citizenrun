import { describe, expect, it } from 'vitest';
import { FixtureBaseSchema, FixtureDetailSchema } from './__fixtures__/zz-schemas.fixtures.ts';
import { leafPaths } from './leaf-paths.ts';
import type { Leaf } from './leaf-paths.ts';

// The pinned leaves of the fixture schemas, worked out by hand: `<shape> <kind> <key>`.
const PINNED = [
  'FixtureBase.fee~ number FixtureBase#fee',
  'FixtureBase.id string FixtureBase#id',
  'FixtureBase.title string FixtureBase#title',
  'FixtureBase.viewer.following boolean FixtureBase#viewer.following',
  'FixtureDetail.bbox tuple FixtureDetail#bbox',
  'FixtureDetail.either~ number|string FixtureDetail#either',
  'FixtureDetail.fee~ number FixtureBase#fee',
  'FixtureDetail.id string FixtureBase#id',
  'FixtureDetail.item.handle string FixtureDetail#item.handle',
  'FixtureDetail.item.kind literal FixtureDetail#item.kind',
  'FixtureDetail.item.ref.id string FixtureRef#id',
  'FixtureDetail.item.ref.name string FixtureRef#name',
  'FixtureDetail.note? string FixtureDetail#note',
  'FixtureDetail.ref~.id string FixtureRef#id',
  'FixtureDetail.ref~.name string FixtureRef#name',
  'FixtureDetail.tags[] string FixtureDetail#tags[]',
  'FixtureDetail.title string FixtureBase#title',
  'FixtureDetail.tracks[].fieldMeta.opensOn? evidence FixtureDetail#tracks[].fieldMeta.opensOn',
  'FixtureDetail.tracks[].kind enum FixtureDetail#tracks[].kind',
  'FixtureDetail.tracks[].opensOn~ string FixtureDetail#tracks[].opensOn',
  'FixtureDetail.tree.children[] recursive FixtureDetail#tree.children[]',
  'FixtureDetail.tree.label string FixtureDetail#tree.label',
  'FixtureDetail.values{} boolean FixtureDetail#values{}',
  'FixtureDetail.viewer.following boolean FixtureDetail#viewer.following',
  'FixtureDetail.viewer.running boolean FixtureDetail#viewer.running',
];

const ROOTS = [
  { name: 'FixtureBase', schema: FixtureBaseSchema },
  { name: 'FixtureDetail', schema: FixtureDetailSchema },
];

describe('leafPaths', () => {
  it('reconciles nested, optional, nullable, listed and keyed paths against the pinned leaves', () => {
    const lines = leafPaths(ROOTS).map((leaf) => `${leaf.shape} ${leaf.kind} ${leaf.key}`);
    expect(lines).toEqual(PINNED);
  });

  it('gives an extended component’s inherited keys to its base and keeps an overridden key', () => {
    const leaves = leafPaths(ROOTS).filter((leaf) => leaf.path.startsWith('FixtureDetail.'));
    expect(leaves.find((leaf) => leaf.path === 'FixtureDetail.title')?.component).toBe(
      'FixtureBase',
    );
    expect(leaves.find((leaf) => leaf.path === 'FixtureDetail.viewer.following')?.component).toBe(
      'FixtureDetail',
    );
  });

  it('gives inherited keys to a base that no root reaches, once it is named', () => {
    const roots = [{ name: 'FixtureDetail', schema: FixtureDetailSchema }];
    const componentOf = (leaves: readonly Leaf[], path: string): string | undefined =>
      leaves.find((leaf) => leaf.path === path)?.component;
    expect(componentOf(leafPaths(roots), 'FixtureDetail.title')).toBe('FixtureDetail');
    const named = leafPaths(roots, [FixtureBaseSchema]);
    expect(componentOf(named, 'FixtureDetail.title')).toBe('FixtureBase');
    expect(componentOf(named, 'FixtureDetail.viewer.following')).toBe('FixtureDetail');
    // It gives a name and no leaf.
    expect(named.every((leaf) => leaf.path.startsWith('FixtureDetail.'))).toBe(true);
  });

  it('keeps a proof block whole as one evidence leaf', () => {
    const leaf = leafPaths(ROOTS).find(
      (item) => item.path === 'FixtureDetail.tracks[].fieldMeta.opensOn',
    );
    expect(leaf).toMatchObject({
      kind: 'evidence',
      shape: 'FixtureDetail.tracks[].fieldMeta.opensOn?',
    });
  });

  it('walks a proof block that is itself a root', () => {
    const proof = FixtureDetailSchema.shape.tracks.element.shape.fieldMeta.shape.opensOn.unwrap();
    expect(leafPaths([{ name: 'FieldMeta', schema: proof }]).map((leaf) => leaf.shape)).toEqual([
      'FieldMeta.checkedAt',
      'FieldMeta.sourceUrl~',
    ]);
  });

  it('lists the same leaves on every walk', () => {
    expect(leafPaths(ROOTS)).toEqual(leafPaths(ROOTS));
  });
});
