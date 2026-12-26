// The leaf paths of a response shape: every scalar a client can read, with the component it belongs
// to. Walks zod schemas only; it never sees a value, so nothing it returns can hold one.
import { z } from 'zod';

/** What a leaf holds. `evidence` and `media` are whole components read as one leaf. */
export type LeafKind =
  | 'string'
  | 'number'
  | 'boolean'
  | 'enum'
  | 'literal'
  | 'null'
  | 'tuple'
  | 'unknown'
  | 'evidence'
  | 'media'
  | 'recursive';

/** One leaf of a projection root. */
export type Leaf = {
  /** The root's name, then the keys: `OfficeDetail.upcomingElections[].tracks[].feeCents`. */
  readonly path: string;
  /** The same path with `?` after an optional key and `~` after a nullable step. */
  readonly shape: string;
  /** The nearest named object the leaf belongs to (the base of an extended object owns its keys). */
  readonly component: string;
  /** The path inside that component: `feeCents`, `fieldMeta.feeCents`, `issues[].issueId`. */
  readonly local: string;
  /** `Component#local`: the key catalog entries match. */
  readonly key: string;
  /** One kind, or several joined by `|` for a union of scalars, in byte order. */
  readonly kind: string;
};

/** Named components read as one leaf instead of walked: the proof block and the media object. */
export const ATOM_COMPONENTS: Readonly<Record<string, LeafKind>> = Object.freeze({
  FieldMeta: 'evidence',
  Media: 'media',
});

type Def = { readonly type: string; readonly [key: string]: unknown };

function defOf(schema: z.ZodType): Def {
  // zod 4 keeps a schema's definition on `_zod.def`, typed per schema class; the walker reads it
  // through one loose view because it handles every class.
  return (schema as unknown as { _zod: { def: Def } })._zod.def;
}

function idOf(schema: z.ZodType): string | null {
  return z.globalRegistry.get(schema)?.id ?? null;
}

function shapeOf(schema: z.ZodType): Readonly<Record<string, z.ZodType>> | null {
  const def = defOf(schema);
  return def.type === 'object' ? (def['shape'] as Record<string, z.ZodType>) : null;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** Every named object reachable from the roots, by id. */
function collectComponents(roots: readonly z.ZodType[]): Map<string, z.ZodType> {
  const found = new Map<string, z.ZodType>();
  const seen = new Set<z.ZodType>();
  const visit = (schema: z.ZodType): void => {
    if (seen.has(schema)) {
      return;
    }
    seen.add(schema);
    const id = idOf(schema);
    const def = defOf(schema);
    if (id !== null && def.type === 'object' && !found.has(id)) {
      found.set(id, schema);
    }
    for (const child of childrenOf(def)) {
      visit(child);
    }
  };
  for (const root of roots) {
    visit(root);
  }
  return found;
}

function childrenOf(def: Def): z.ZodType[] {
  switch (def.type) {
    case 'object':
      return Object.values(def['shape'] as Record<string, z.ZodType>);
    case 'array':
      return [def['element'] as z.ZodType];
    case 'nullable':
    case 'optional':
    case 'nonoptional':
    case 'default':
    case 'prefault':
    case 'readonly':
    case 'catch':
      return [def['innerType'] as z.ZodType];
    case 'pipe':
      return [def['in'] as z.ZodType];
    case 'lazy':
      return [(def['getter'] as () => z.ZodType)()];
    case 'union':
      return [...(def['options'] as z.ZodType[])];
    case 'intersection':
      return [def['left'] as z.ZodType, def['right'] as z.ZodType];
    case 'record':
      return [def['valueType'] as z.ZodType];
    default:
      return [];
  }
}

/**
 * The base of each extended component: the other, smaller component that shares the most keys with
 * the same schema, when it shares at least half of its own keys (zod's `extend` keeps the base's key
 * schemas; an overridden key stays with the extended component).
 */
function basesOf(components: Map<string, z.ZodType>): Map<string, string> {
  const bases = new Map<string, string>();
  const ids = [...components.keys()].sort(byteOrder);
  for (const id of ids) {
    const shape = shapeOf(components.get(id) as z.ZodType);
    if (shape === null) {
      continue;
    }
    const size = Object.keys(shape).length;
    let best: { id: string; shared: number } | null = null;
    for (const other of ids) {
      const otherShape = other === id ? null : shapeOf(components.get(other) as z.ZodType);
      if (otherShape === null) {
        continue;
      }
      const keys = Object.keys(otherShape);
      if (keys.length === 0 || keys.length >= size) {
        continue;
      }
      const shared = keys.filter((key) => shape[key] === otherShape[key]).length;
      if (shared * 2 >= keys.length && (best === null || shared > best.shared)) {
        best = { id: other, shared };
      }
    }
    if (best !== null) {
      bases.set(id, best.id);
    }
  }
  return bases;
}

type Walk = {
  readonly root: string;
  readonly components: Map<string, z.ZodType>;
  readonly bases: Map<string, string>;
  readonly out: Map<string, { leaf: Omit<Leaf, 'kind'>; kinds: Set<string> }>;
};

type Position = {
  readonly path: string;
  readonly shape: string;
  readonly component: string;
  readonly local: string;
};

function join(local: string, key: string): string {
  return local === '' ? key : `${local}.${key}`;
}

function emit(walk: Walk, at: Position, kind: string): void {
  const existing = walk.out.get(at.path);
  if (existing !== undefined) {
    // Two union branches reach the same path: one leaf with both kinds.
    for (const part of kind.split('|')) {
      existing.kinds.add(part);
    }
    return;
  }
  walk.out.set(at.path, {
    leaf: {
      path: at.path,
      shape: at.shape,
      component: at.component,
      local: at.local,
      key: `${at.component}#${at.local}`,
    },
    kinds: new Set(kind.split('|')),
  });
}

/** The component that owns key `key` of component `id`: the furthest base holding the same schema. */
function ownerOf(walk: Walk, id: string, key: string, child: z.ZodType): string {
  let owner = id;
  for (;;) {
    const base = walk.bases.get(owner);
    const baseShape = base === undefined ? null : shapeOf(walk.components.get(base) as z.ZodType);
    if (base === undefined || baseShape === null || baseShape[key] !== child) {
      return owner;
    }
    owner = base;
  }
}

function scalarKind(def: Def): LeafKind {
  switch (def.type) {
    case 'string':
    case 'number':
    case 'boolean':
    case 'enum':
    case 'literal':
    case 'null':
    case 'tuple':
      return def.type;
    case 'int':
    case 'bigint':
      return 'number';
    case 'date':
      return 'string';
    default:
      return 'unknown';
  }
}

function visit(
  walk: Walk,
  schema: z.ZodType,
  at: Position,
  stack: readonly z.ZodType[],
  isRoot: boolean,
): void {
  const def = defOf(schema);
  const id = idOf(schema);
  if (!isRoot && id !== null && Object.hasOwn(ATOM_COMPONENTS, id)) {
    emit(walk, at, ATOM_COMPONENTS[id] as LeafKind);
    return;
  }
  if (stack.includes(schema)) {
    emit(walk, at, 'recursive');
    return;
  }
  const inner = [...stack, schema];
  switch (def.type) {
    case 'object': {
      const shape = def['shape'] as Record<string, z.ZodType>;
      const keys = Object.keys(shape);
      if (keys.length === 0) {
        emit(walk, at, 'unknown');
        return;
      }
      const named = id !== null && walk.components.has(id) ? id : null;
      for (const key of keys) {
        const child = shape[key] as z.ZodType;
        const owner = named === null ? at.component : ownerOf(walk, named, key, child);
        const optional = defOf(child).type === 'optional';
        visit(
          walk,
          child,
          {
            path: `${at.path}.${key}`,
            shape: `${at.shape}.${key}${optional ? '?' : ''}`,
            component: owner,
            local: named === null ? join(at.local, key) : key,
          },
          inner,
          false,
        );
      }
      return;
    }
    case 'array':
      visit(
        walk,
        def['element'] as z.ZodType,
        { ...at, path: `${at.path}[]`, shape: `${at.shape}[]`, local: `${at.local}[]` },
        inner,
        false,
      );
      return;
    case 'record':
      visit(
        walk,
        def['valueType'] as z.ZodType,
        { ...at, path: `${at.path}{}`, shape: `${at.shape}{}`, local: `${at.local}{}` },
        inner,
        false,
      );
      return;
    case 'nullable':
      visit(walk, def['innerType'] as z.ZodType, { ...at, shape: `${at.shape}~` }, inner, false);
      return;
    case 'optional':
      // The `?` is written on the key by the object case.
      visit(walk, def['innerType'] as z.ZodType, at, inner, isRoot);
      return;
    case 'tuple':
      emit(walk, at, 'tuple');
      return;
    case 'union': {
      const options = def['options'] as z.ZodType[];
      const nonNull = options.filter((option) => defOf(option).type !== 'null');
      const position = nonNull.length < options.length ? { ...at, shape: `${at.shape}~` } : at;
      for (const option of nonNull.length === 0 ? options : nonNull) {
        visit(walk, option, position, inner, false);
      }
      return;
    }
    default: {
      const next = childrenOf(def);
      if (next.length > 0) {
        for (const child of next) {
          visit(walk, child, at, inner, isRoot);
        }
        return;
      }
      emit(walk, at, scalarKind(def));
    }
  }
}

/** A root of a projection: its name and its response schema. */
export type LeafRoot = { readonly name: string; readonly schema: z.ZodType };

/**
 * Every leaf of every root, in root order and then path byte order. A root that is itself a named
 * component keeps its name as the component of its own keys. `named` are the components that no root
 * reaches but by what extends them: they own the keys they hand on, and add no leaf.
 */
export function leafPaths(roots: readonly LeafRoot[], named: readonly z.ZodType[] = []): Leaf[] {
  const components = collectComponents([...roots.map((root) => root.schema), ...named]);
  const bases = basesOf(components);
  const leaves: Leaf[] = [];
  for (const root of roots) {
    const walk: Walk = { root: root.name, components, bases, out: new Map() };
    const rootId = idOf(root.schema);
    visit(
      walk,
      root.schema,
      {
        path: root.name,
        shape: root.name,
        component: rootId !== null && components.has(rootId) ? rootId : root.name,
        local: '',
      },
      [],
      true,
    );
    const found = [...walk.out.values()]
      .map(({ leaf, kinds }) => ({ ...leaf, kind: [...kinds].sort(byteOrder).join('|') }))
      .sort((a, b) => byteOrder(a.path, b.path));
    leaves.push(...found);
  }
  return leaves;
}
