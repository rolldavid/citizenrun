import { createRequire } from 'node:module';
import { load } from 'cheerio';
import { describe, expect, it } from 'vitest';

type TreeNode = { id: number; parent: TreeNode | null };
type Feed = { items: { title?: string; media: unknown[] }[] };
type Helpers = {
  removeSubsets: (nodes: TreeNode[]) => TreeNode[];
  getFeed: (nodes: unknown[]) => Feed | null;
};

// domutils is cheerio's dependency, not this package's, so it is resolved from cheerio's own folder.
const fromCheerio = createRequire(createRequire(import.meta.url).resolve('cheerio'));
const entry = fromCheerio.resolve('domutils');

const node = (id: number, parent: TreeNode | null = null): TreeNode => ({ id, parent });

/** The rule removeSubsets keeps: drop repeats and every node with an ancestor in the list, in order. */
function expected(nodes: readonly TreeNode[]): TreeNode[] {
  return [...new Set(nodes)].filter((each) => {
    for (let up = each.parent; up !== null; up = up.parent) if (nodes.includes(up)) return false;
    return true;
  });
}

describe.each([
  ['the require build', () => Promise.resolve(fromCheerio(entry) as Helpers)],
  [
    'the import build',
    async () => (await import(entry.replace(/index\.js$/, 'esm/index.js'))) as Helpers,
  ],
])('the patched domutils, %s', (_name, read) => {
  it('drops repeats and contained nodes and keeps the order', async () => {
    const { removeSubsets } = await read();
    const root = node(0);
    const child = node(1, root);
    const grandchild = node(2, child);
    const other = node(3);
    const cases = [
      [],
      [child],
      [grandchild, root, other, child],
      [other, grandchild, child, other],
      [grandchild, grandchild],
    ];
    for (const nodes of cases) expect(removeSubsets([...nodes])).toEqual(expected(nodes));
  });

  it('agrees with the rule on random trees', async () => {
    const { removeSubsets } = await read();
    let seed = 7;
    const next = (limit: number) => (seed = (seed * 48271) % 2147483647) % limit;
    for (let round = 0; round < 200; round += 1) {
      const tree: TreeNode[] = [node(0)];
      for (let id = 1; id < 30; id += 1) tree.push(node(id, tree[next(id + 1)] ?? null));
      const picked = Array.from({ length: next(20) }, () => tree[next(tree.length)] as TreeNode);
      expect(removeSubsets([...picked])).toEqual(expected(picked));
    }
  });

  it('reads each ancestor a bounded number of times on a deep and wide document', async () => {
    const { removeSubsets } = await read();
    let reads = 0;
    const counted = (id: number, parent: TreeNode | null): TreeNode => ({
      id,
      get parent() {
        reads += 1;
        return parent;
      },
    });
    let deep: TreeNode | null = null;
    for (let id = 0; id < 2000; id += 1) deep = counted(id, deep);
    const leaves = Array.from({ length: 2000 }, (_, id) => counted(10_000 + id, deep));
    expect(removeSubsets(leaves)).toHaveLength(2000);
    // The unpatched function reads the whole chain for every leaf: 4,000,000 reads.
    expect(reads).toBeLessThan(40_000);
  });

  it('counts an item nested in another as part of it, so its media are read once', async () => {
    const { getFeed } = await read();
    const parse = (xml: string) => load(xml, { xml: true }).root()[0]?.children ?? [];
    const nested = `<rss><channel>${'<item>'.repeat(50)}${'<media:content url="x"/>'.repeat(50)}${'</item>'.repeat(50)}</channel></rss>`;
    expect(getFeed(parse(nested))?.items.map((item) => item.media.length)).toEqual([50]);
    const plain =
      '<rss><channel><item><title>a</title><media:content url="x"/></item><item><title>b</title></item></channel></rss>';
    expect(getFeed(parse(plain))?.items.map((item) => [item.title, item.media.length])).toEqual([
      ['a', 1],
      ['b', 0],
    ]);
    const atom = '<feed><entry><title>c</title><entry><title>d</title></entry></entry></feed>';
    expect(getFeed(parse(atom))?.items).toHaveLength(1);
  });
});

it('cheerio still selects inside nested matches', () => {
  const $ = load('<div><p>a</p><div><p>b</p></div></div>');
  expect($('div').find('p').length).toBe(2);
});
