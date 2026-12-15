// The real dependencies of `records-documents`: the readers of the House Clerk, House Ethics, Senate
// Ethics, CourtListener's judges' disclosure index and the Washington PDC; the full bundle's people; congress-legislators' terms; the House
// candidates stage 8 filed (F9 `filing:` keys); the national nickname list; the reviewed aliases;
// and the stored texts. Every request goes through the run's fetcher.
import { join } from 'node:path';
import { z } from 'zod';
import { loadSources } from '../lib/data-files.ts';
import { dataDir } from '../lib/paths.ts';
import type { StageModule } from '../lib/runner.ts';
import { readYamlFile } from '../lib/yaml.ts';
import { loadFederalFilings, loadFederalOffices } from '../money/inputs.ts';
import { loadCongressTerms } from '../sources/congress-terms.ts';
import { checkHouseEthics, readHouseEthics, storedText } from '../sources/house-ethics.ts';
import { readHouseFd } from '../sources/house-fd.ts';
import { readCourtListenerFd } from '../sources/judicial-disclosures.ts';
import { NICKNAMES_DATASET, loadNicknames } from '../sources/nicknames.ts';
import { checkSenateEthics, readSenateEthics } from '../sources/senate-ethics.ts';
import { readWaPdcEnforcement, readWaPdcStatements } from '../sources/states/wa-pdc-ethics.ts';
import { readPeopleFacts } from './own-words-people.ts';
import { loadDocumentAliases, nicknameIndex } from './documents-match.ts';
import type { CandidateFiling } from './documents-match.ts';
import { makeDocumentsStage } from './documents.ts';
import type { DocumentsDeps, DocumentsStageOptions } from './documents.ts';

/** data/sources.yaml has no `nicknames` entry, so M1 and M2 cannot compare given names. */
export class NicknamesEntryMissingError extends Error {
  override readonly name = 'NicknamesEntryMissingError';

  constructor() {
    super('data/sources.yaml has no nicknames entry');
  }
}

const OfficeTypeIdsSchema = z.array(z.looseObject({ id: z.string().min(1) }));

/** The House candidates of stage 8's filings with a name, a seat and an election year. */
async function houseCandidates(
  ctx: Parameters<DocumentsDeps['candidates']>[0],
): Promise<CandidateFiling[]> {
  const offices = await loadFederalOffices(ctx);
  const out: CandidateFiling[] = [];
  for (const filing of await loadFederalFilings(ctx, offices)) {
    const year = Number(filing.electionDate.slice(0, 4));
    if (
      filing.officeType !== 'us-house' ||
      filing.firstName === null ||
      filing.lastName === null ||
      !Number.isInteger(year)
    ) {
      continue;
    }
    out.push({
      personKey: `filing:${filing.filingKey}`,
      state: filing.state,
      district: filing.district === null ? null : Number(filing.district),
      electionYear: year,
      firstName: filing.firstName,
      lastName: filing.lastName,
    });
  }
  return out;
}

/** The real readers and inputs, each loaded once per run where it is shared between scopes. */
export function defaultDocumentsDeps(): DocumentsDeps {
  let candidates: ReturnType<DocumentsDeps['candidates']> | null = null;
  let nicknames: ReturnType<DocumentsDeps['nicknames']> | null = null;
  let people: ReturnType<DocumentsDeps['people']> | null = null;
  return {
    readHouseFd,
    readHouseEthics,
    checkHouseEthics,
    readSenateEthics,
    checkSenateEthics,
    readWaEnforcement: readWaPdcEnforcement,
    readWaStatements: readWaPdcStatements,
    readCourtListenerFd: (ctx, opts) => readCourtListenerFd(ctx, opts),
    people(ctx) {
      people ??= readPeopleFacts(ctx);
      return people;
    },
    async congress(ctx) {
      return (await loadCongressTerms(ctx)).members;
    },
    candidates(ctx) {
      candidates ??= houseCandidates(ctx);
      return candidates;
    },
    nicknames(ctx) {
      nicknames ??= (async () => {
        const entry = (await loadSources()).find((source) => source.id === NICKNAMES_DATASET);
        if (entry === undefined) throw new NicknamesEntryMissingError();
        return nicknameIndex((await loadNicknames(ctx, entry.url)).rows);
      })();
      return nicknames;
    },
    aliases: (state) => loadDocumentAliases(state),
    async officeTypeIds() {
      const rows = await readYamlFile(join(dataDir(), 'office-types.yaml'), OfficeTypeIdsSchema);
      return rows.map((row) => row.id);
    },
    text: (ctx, sha) => storedText(ctx, sha),
  };
}

/** The stage with the real readers. */
export function documentsStage(opts: DocumentsStageOptions): StageModule {
  return makeDocumentsStage(defaultDocumentsDeps(), opts);
}
