import { filingTracks, formsForDeclaration } from '@citizenrun/db';
import { FormKindSchema } from '@citizenrun/shared';
import type { FormView } from '@citizenrun/shared';
import { mediaUrl } from '@citizenrun/shared/storage';
import { and, eq } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { loadBallotContext, selectBallot } from '../run/ballot-select.ts';
import { loadOwnDeclaration } from '../run/own-declaration.ts';
import { sheetsToPrint } from '../run/petition.ts';
import { toFieldMapView } from './field-map.ts';

// E-FORM-01. The route takes no body and writes nothing: nothing the runner types into a form
// reaches the server. The form bytes come through the media bucket; nothing is fetched.

/** The selected track's signature count; null when no track is selected or its count is unknown. */
async function trackSignatures(
  deps: Deps,
  electionId: string | null,
  trackKind: string | null,
): Promise<number | null> {
  if (electionId === null || trackKind === null) {
    return null;
  }
  // index: filing_tracks_track_key
  const [row] = await deps.db
    .select({ signatures: filingTracks.signatures })
    .from(filingTracks)
    .where(and(eq(filingTracks.electionId, electionId), eq(filingTracks.track, trackKind)));
  return row?.signatures ?? null;
}

/** The official forms that apply to the viewer's declaration (L-forms-match), at most 50. */
export async function listDeclarationForms(
  deps: Deps,
  viewerId: string,
  declarationId: string,
  now: Date,
): Promise<FormView[]> {
  const row = await loadOwnDeclaration(deps.db, viewerId, declarationId);
  const ballot = await loadBallotContext(deps.db, row.officeId, now);
  const selection = selectBallot(ballot, row.ballotLine);
  const [signatures, forms] = await Promise.all([
    trackSignatures(deps, selection.electionId, selection.trackKind),
    formsForDeclaration(deps.db, declarationId),
  ]);
  const media = deps.storage.media;
  return Promise.all(
    forms.map(async (form): Promise<FormView> => {
      const kind = FormKindSchema.parse(form.kind);
      const fieldMap = form.status === 'fillable' ? toFieldMapView(form.fieldMap) : null;
      return {
        id: form.id,
        kind,
        title: form.title,
        status: form.status === 'fillable' ? 'fillable' : 'link_only',
        checkByHand: form.checkByHand,
        sourceUrl: form.sourceUrl,
        checkedAt: form.checkedAt.toISOString(),
        // The UTC calendar date (PB-39).
        preparedOn: form.checkedAt.toISOString().slice(0, 10),
        sha256: form.sha256,
        // Signed at the 12-hour floor with the 36-hour expiry, as every media URL (D-249).
        file: {
          key: form.objectKey,
          url: await mediaUrl(media.client, media.bucket, form.objectKey, now),
        },
        fieldMap,
        ballotLine: form.ballotLine,
        jurisdictionId: form.jurisdictionId,
        officeTypeId: form.officeTypeId,
        // The selected track's count only, never the office's.
        sheetsToPrint:
          kind === 'petition' ? sheetsToPrint(signatures, fieldMap?.rowsPerSheet ?? null) : null,
      };
    }),
  );
}
