import type { Handler } from 'hono';
import {
  ApiError,
  ErrorEnvelopeSchema,
  PersonDocumentsSchema,
  PersonRecordParamsSchema,
} from '@citizenrun/shared';
import type { PersonRecordParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { resolveRecordContext } from '../../services/records/context.ts';
import { personDocuments } from '../../services/records/documents.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-REC-11 `GET /v1/people/:id/documents`: a person's financial disclosures and ethics documents. */
export const getPersonDocumentsRoute = defineRoute({
  method: 'get',
  path: '/people/{id}/documents',
  operationId: 'getPersonDocuments',
  tags: ['records'],
  request: { params: PersonRecordParamsSchema },
  responses: {
    200: {
      description:
        "The person's financial disclosure filings and ethics documents, newest first in each family.",
      content: { 'application/json': { schema: PersonDocumentsSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    404: {
      description: 'No such person, or disclosures and ethics documents are not shown.',
      content: ERROR_RESPONSE,
    },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'optional', rateLimit: 'record.read', public: true },
  errors: [
    'invalid_request',
    'client_header_required',
    'not_found',
    'upgrade_required',
    'rate_limited',
    'daily_limit_reached',
  ],
});

type GetPersonDocumentsInput = {
  in: { param: Record<string, string> };
  out: { param: PersonRecordParams };
};

/** The handler of E-REC-11. The router sends it with `Cache-Control: no-store` (INV-87). */
export function getPersonDocumentsHandler(
  deps: Deps,
): Handler<RouterEnv, string, GetPersonDocumentsInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const record = await resolveRecordContext(deps, deps.clock.now());
    const documents = await personDocuments(deps.db, record, id);
    if (documents === 'not_found') {
      throw new ApiError('not_found');
    }
    return respond(c, PersonDocumentsSchema, documents);
  };
}
