// D-1076: without this, zod tries `new Function('')` when the first object schema is made, and the
// enforced policy reports the attempt. zod keeps its settings in this one global object, so they are
// written there: importing zod for it would put zod into every page's first load. The app's entry
// imports this file before any schema.
const shared: typeof globalThis & { __zod_globalConfig?: { jitless?: boolean } } = globalThis;
(shared.__zod_globalConfig ??= {}).jitless = true;

export {};
