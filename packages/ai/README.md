# @citizenrun/ai

The only code that calls the AI provider. It wraps the provider's TypeScript SDK in one typed
client and holds everything a caller needs around a call:

- the model, effort, output limit and cache settings every request uses;
- the price card and the cost arithmetic, in integer millionths of a dollar (`pricing.ts`);
- the token estimate, and the refusal of any prompt estimated above 60,000 tokens;
- the extraction request with structured output and the citation request of the second pass,
  each branching on the stop reason before any text is parsed;
- the classification of provider errors, where a spend-limit error is a normal state that is
  never retried;
- the pure reserve-then-settle ledger that keeps spending within the monthly share.

Entry point: `src/index.ts` (`@citizenrun/ai`). Only the `worker` and the `pipeline` import this
package, and nothing else in the repository talks to the provider. No request carries a user id,
a handle, an email or metadata, and no error carries the provider's message text or the key.

With no key, `createAiClient(null)` returns `null` and no request is ever attempted.

## Tests

    pnpm --filter @citizenrun/ai run test

The tests never reach the provider. The SDK is served the response files in
`src/__fixtures__/responses/` through a fake `fetch`; each file is marked with its origin,
`reference` (written from the provider's API reference) or `recorded`.

`scripts/record-responses.ts` replaces the reference files with responses recorded from real calls
on a synthetic page. It spends money, needs the key in `ANTHROPIC_API_KEY`, and is run only by
hand; without the key it sends nothing and exits 2.
