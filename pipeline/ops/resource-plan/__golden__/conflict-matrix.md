# Shared resources and their writers

Generated from the pipeline workflows by `matrix.test.ts` (run it with `UPDATE_GOLDEN=1` and
read the change before committing it). Do not edit by hand.

Verdicts: `serialized`, GitHub keeps one writer (a shared group, needs order or one run group);
`dispatcher`, only the dispatch admission keeps one writer, so a dispatcher that cannot
coordinate falls back to one dispatch at a time; `unsafe`, two writers can run at once today.
Schedule overlaps are counted over the 52 weeks from
2027-01-04, each run lasting its job's chain of time limits.

## Resources

| Resource | Kind | Scope | Shared | Writers |
| --- | --- | --- | --- | --- |
| ai-ledger | budget_ledger | global | the AI budget ledger and queue | pipeline-ai-collect.yml#ai-collect<br>pipeline-ai-submit.yml#ai-calibrate<br>pipeline-ai-submit.yml#ai-submit<br>pipeline-ai-submit.yml#ai-submit-urgent<br>pipeline-ai-submit.yml#phrases-draft<br>pipeline-ai-submit.yml#spike-labels<br>pipeline-ai-submit.yml#summary-measure |
| corpus-law-ledger | budget_ledger | global | the month's Corpus Law call ledger, read then written with no condition | pipeline-crawl.yml#collect<br>pipeline-local.yml#charters |
| fec-api-key | provider_budget | global | the FEC key's 1,000 requests an hour, paced in each process alone | pipeline-base.yml#finance-links<br>pipeline-base.yml#people<br>pipeline-filings.yml#national<br>pipeline-money.yml#daily<br>pipeline-money.yml#dispatch<br>pipeline-money.yml#weekly<br>pipeline-results.yml#money<br>pipeline-results.yml#spike-fec-selftest |
| pipeline-crawl-state | state_store | state | a state's crawl pages and body discovery output | pipeline-crawl-registered.yml#crawl<br>pipeline-crawl.yml#bodies<br>pipeline-crawl.yml#crawl |
| pipeline-results-state | state_store | state | a state's stored results exports, contests and results output | pipeline-ops.yml#results-rekey<br>pipeline-results.yml#browser-exports<br>pipeline-results.yml#history<br>pipeline-results.yml#results |
| publish-filings | publish_pointer | global | filings' pointer | pipeline-filings.yml#publish |
| publish-full | publish_pointer | global | the full bundle's pointer | pipeline-bundle.yml#bundle |
| publish-money | publish_pointer | global | money's pointer | pipeline-money.yml#categories<br>pipeline-money.yml#daily<br>pipeline-money.yml#lobbying<br>pipeline-money.yml#own-spending<br>pipeline-money.yml#state-daily<br>pipeline-money.yml#state-due<br>pipeline-money.yml#weekly |
| publish-records | publish_pointer | global | records' pointer | pipeline-records-daily.yml#congress<br>pipeline-records-daily.yml#local<br>pipeline-records-daily.yml#states-build<br>pipeline-records.yml#congress-build<br>pipeline-records.yml#dispatch<br>pipeline-records.yml#documents-bundle<br>pipeline-records.yml#executive-checks<br>pipeline-records.yml#local<br>pipeline-records.yml#minutes<br>pipeline-records.yml#states-build |

## Pairs

| Resource | Job | With | Protection | Verdict | First overlap | Overlapping runs |
| --- | --- | --- | --- | --- | --- | --- |
| ai-ledger | pipeline-ai-collect.yml#ai-collect | (itself) | shared_job_group | serialized |  |  |
| ai-ledger | pipeline-ai-collect.yml#ai-collect | pipeline-ai-submit.yml#ai-calibrate | shared_job_group | serialized |  |  |
| ai-ledger | pipeline-ai-collect.yml#ai-collect | pipeline-ai-submit.yml#ai-submit | shared_job_group | serialized |  |  |
| ai-ledger | pipeline-ai-collect.yml#ai-collect | pipeline-ai-submit.yml#ai-submit-urgent | shared_job_group | serialized |  |  |
| ai-ledger | pipeline-ai-collect.yml#ai-collect | pipeline-ai-submit.yml#phrases-draft | shared_job_group | serialized |  |  |
| ai-ledger | pipeline-ai-collect.yml#ai-collect | pipeline-ai-submit.yml#spike-labels | shared_job_group | serialized |  |  |
| ai-ledger | pipeline-ai-collect.yml#ai-collect | pipeline-ai-submit.yml#summary-measure | shared_job_group | serialized |  |  |
| ai-ledger | pipeline-ai-submit.yml#ai-calibrate | (itself) | shared_job_group | serialized |  |  |
| ai-ledger | pipeline-ai-submit.yml#ai-calibrate | pipeline-ai-submit.yml#ai-submit | shared_job_group | serialized |  |  |
| ai-ledger | pipeline-ai-submit.yml#ai-calibrate | pipeline-ai-submit.yml#ai-submit-urgent | shared_job_group | serialized |  |  |
| ai-ledger | pipeline-ai-submit.yml#ai-calibrate | pipeline-ai-submit.yml#phrases-draft | shared_job_group | serialized |  |  |
| ai-ledger | pipeline-ai-submit.yml#ai-calibrate | pipeline-ai-submit.yml#spike-labels | shared_job_group | serialized |  |  |
| ai-ledger | pipeline-ai-submit.yml#ai-calibrate | pipeline-ai-submit.yml#summary-measure | shared_job_group | serialized |  |  |
| ai-ledger | pipeline-ai-submit.yml#ai-submit | (itself) | shared_job_group | serialized |  |  |
| ai-ledger | pipeline-ai-submit.yml#ai-submit | pipeline-ai-submit.yml#ai-submit-urgent | shared_job_group | serialized |  |  |
| ai-ledger | pipeline-ai-submit.yml#ai-submit | pipeline-ai-submit.yml#phrases-draft | shared_job_group | serialized |  |  |
| ai-ledger | pipeline-ai-submit.yml#ai-submit | pipeline-ai-submit.yml#spike-labels | shared_job_group | serialized |  |  |
| ai-ledger | pipeline-ai-submit.yml#ai-submit | pipeline-ai-submit.yml#summary-measure | shared_job_group | serialized |  |  |
| ai-ledger | pipeline-ai-submit.yml#ai-submit-urgent | (itself) | shared_job_group | serialized |  |  |
| ai-ledger | pipeline-ai-submit.yml#ai-submit-urgent | pipeline-ai-submit.yml#phrases-draft | shared_job_group | serialized |  |  |
| ai-ledger | pipeline-ai-submit.yml#ai-submit-urgent | pipeline-ai-submit.yml#spike-labels | shared_job_group | serialized |  |  |
| ai-ledger | pipeline-ai-submit.yml#ai-submit-urgent | pipeline-ai-submit.yml#summary-measure | shared_job_group | serialized |  |  |
| ai-ledger | pipeline-ai-submit.yml#phrases-draft | (itself) | shared_job_group | serialized |  |  |
| ai-ledger | pipeline-ai-submit.yml#phrases-draft | pipeline-ai-submit.yml#spike-labels | shared_job_group | serialized |  |  |
| ai-ledger | pipeline-ai-submit.yml#phrases-draft | pipeline-ai-submit.yml#summary-measure | shared_job_group | serialized |  |  |
| ai-ledger | pipeline-ai-submit.yml#spike-labels | (itself) | shared_job_group | serialized |  |  |
| ai-ledger | pipeline-ai-submit.yml#spike-labels | pipeline-ai-submit.yml#summary-measure | shared_job_group | serialized |  |  |
| ai-ledger | pipeline-ai-submit.yml#summary-measure | (itself) | shared_job_group | serialized |  |  |
| corpus-law-ledger | pipeline-crawl.yml#collect | (itself) | one_shard | serialized |  |  |
| corpus-law-ledger | pipeline-crawl.yml#collect | pipeline-local.yml#charters | separate_groups | dispatcher |  |  |
| corpus-law-ledger | pipeline-local.yml#charters | (itself) | run_group | serialized |  |  |
| fec-api-key | pipeline-base.yml#finance-links | (itself) | matrix_parallel | unsafe |  |  |
| fec-api-key | pipeline-base.yml#finance-links | pipeline-base.yml#people | run_group | serialized |  |  |
| fec-api-key | pipeline-base.yml#finance-links | pipeline-filings.yml#national | schedule_overlap | unsafe | 2027-01-04T08:29:00.000Z | 364 |
| fec-api-key | pipeline-base.yml#finance-links | pipeline-money.yml#daily | schedule_overlap | unsafe | 2027-01-04T08:29:00.000Z | 364 |
| fec-api-key | pipeline-base.yml#finance-links | pipeline-money.yml#dispatch | separate_groups | dispatcher |  |  |
| fec-api-key | pipeline-base.yml#finance-links | pipeline-money.yml#weekly | schedule_overlap | unsafe | 2027-01-04T08:29:00.000Z | 52 |
| fec-api-key | pipeline-base.yml#finance-links | pipeline-results.yml#money | schedule_overlap | unsafe | 2027-01-04T08:29:00.000Z | 52 |
| fec-api-key | pipeline-base.yml#finance-links | pipeline-results.yml#spike-fec-selftest | separate_groups | dispatcher |  |  |
| fec-api-key | pipeline-base.yml#people | (itself) | run_group | serialized |  |  |
| fec-api-key | pipeline-base.yml#people | pipeline-filings.yml#national | schedule_overlap | unsafe | 2027-01-04T05:41:00.000Z | 364 |
| fec-api-key | pipeline-base.yml#people | pipeline-money.yml#daily | schedule_overlap | unsafe | 2027-01-04T05:41:00.000Z | 364 |
| fec-api-key | pipeline-base.yml#people | pipeline-money.yml#dispatch | separate_groups | dispatcher |  |  |
| fec-api-key | pipeline-base.yml#people | pipeline-money.yml#weekly | schedule_overlap | unsafe | 2027-01-04T05:41:00.000Z | 56 |
| fec-api-key | pipeline-base.yml#people | pipeline-results.yml#money | schedule_overlap | unsafe | 2027-01-04T05:41:00.000Z | 52 |
| fec-api-key | pipeline-base.yml#people | pipeline-results.yml#spike-fec-selftest | separate_groups | dispatcher |  |  |
| fec-api-key | pipeline-filings.yml#national | (itself) | run_group | serialized |  |  |
| fec-api-key | pipeline-filings.yml#national | pipeline-money.yml#daily | schedule_overlap | unsafe | 2027-01-04T10:29:00.000Z | 1820 |
| fec-api-key | pipeline-filings.yml#national | pipeline-money.yml#dispatch | separate_groups | dispatcher |  |  |
| fec-api-key | pipeline-filings.yml#national | pipeline-money.yml#weekly | schedule_overlap | unsafe | 2027-01-04T09:29:00.000Z | 448 |
| fec-api-key | pipeline-filings.yml#national | pipeline-results.yml#money | schedule_overlap | unsafe | 2027-01-04T10:29:00.000Z | 156 |
| fec-api-key | pipeline-filings.yml#national | pipeline-results.yml#spike-fec-selftest | separate_groups | dispatcher |  |  |
| fec-api-key | pipeline-money.yml#daily | (itself) | run_group | serialized |  |  |
| fec-api-key | pipeline-money.yml#daily | pipeline-money.yml#dispatch | run_group | serialized |  |  |
| fec-api-key | pipeline-money.yml#daily | pipeline-money.yml#weekly | run_group | serialized |  |  |
| fec-api-key | pipeline-money.yml#daily | pipeline-results.yml#money | schedule_overlap | unsafe | 2027-01-04T11:37:00.000Z | 52 |
| fec-api-key | pipeline-money.yml#daily | pipeline-results.yml#spike-fec-selftest | separate_groups | dispatcher |  |  |
| fec-api-key | pipeline-money.yml#dispatch | (itself) | run_group | serialized |  |  |
| fec-api-key | pipeline-money.yml#dispatch | pipeline-money.yml#weekly | run_group | serialized |  |  |
| fec-api-key | pipeline-money.yml#dispatch | pipeline-results.yml#money | separate_groups | dispatcher |  |  |
| fec-api-key | pipeline-money.yml#dispatch | pipeline-results.yml#spike-fec-selftest | separate_groups | dispatcher |  |  |
| fec-api-key | pipeline-money.yml#weekly | (itself) | run_group | serialized |  |  |
| fec-api-key | pipeline-money.yml#weekly | pipeline-results.yml#money | schedule_overlap | unsafe | 2027-01-04T10:37:00.000Z | 52 |
| fec-api-key | pipeline-money.yml#weekly | pipeline-results.yml#spike-fec-selftest | separate_groups | dispatcher |  |  |
| fec-api-key | pipeline-results.yml#money | (itself) | run_group | serialized |  |  |
| fec-api-key | pipeline-results.yml#money | pipeline-results.yml#spike-fec-selftest | run_group | serialized |  |  |
| fec-api-key | pipeline-results.yml#spike-fec-selftest | (itself) | run_group | serialized |  |  |
| pipeline-crawl-state | pipeline-crawl-registered.yml#crawl | (itself) | job_group | serialized |  |  |
| pipeline-crawl-state | pipeline-crawl-registered.yml#crawl | pipeline-crawl.yml#bodies | job_group | serialized |  |  |
| pipeline-crawl-state | pipeline-crawl-registered.yml#crawl | pipeline-crawl.yml#crawl | job_group | serialized |  |  |
| pipeline-crawl-state | pipeline-crawl.yml#bodies | (itself) | job_group | serialized |  |  |
| pipeline-crawl-state | pipeline-crawl.yml#bodies | pipeline-crawl.yml#crawl | job_group | serialized |  |  |
| pipeline-crawl-state | pipeline-crawl.yml#crawl | (itself) | job_group | serialized |  |  |
| pipeline-results-state | pipeline-ops.yml#results-rekey | (itself) | run_group | serialized |  |  |
| pipeline-results-state | pipeline-ops.yml#results-rekey | pipeline-results.yml#browser-exports | separate_groups | dispatcher |  |  |
| pipeline-results-state | pipeline-ops.yml#results-rekey | pipeline-results.yml#history | separate_groups | dispatcher |  |  |
| pipeline-results-state | pipeline-ops.yml#results-rekey | pipeline-results.yml#results | separate_groups | dispatcher |  |  |
| pipeline-results-state | pipeline-results.yml#browser-exports | (itself) | job_group | serialized |  |  |
| pipeline-results-state | pipeline-results.yml#browser-exports | pipeline-results.yml#history | job_group | serialized |  |  |
| pipeline-results-state | pipeline-results.yml#browser-exports | pipeline-results.yml#results | job_group | serialized |  |  |
| pipeline-results-state | pipeline-results.yml#history | (itself) | job_group | serialized |  |  |
| pipeline-results-state | pipeline-results.yml#history | pipeline-results.yml#results | job_group | serialized |  |  |
| pipeline-results-state | pipeline-results.yml#results | (itself) | job_group | serialized |  |  |
| publish-filings | pipeline-filings.yml#publish | (itself) | run_group | serialized |  |  |
| publish-full | pipeline-bundle.yml#bundle | (itself) | run_group | serialized |  |  |
| publish-money | pipeline-money.yml#categories | (itself) | run_group | serialized |  |  |
| publish-money | pipeline-money.yml#categories | pipeline-money.yml#daily | run_group | serialized |  |  |
| publish-money | pipeline-money.yml#categories | pipeline-money.yml#lobbying | run_group | serialized |  |  |
| publish-money | pipeline-money.yml#categories | pipeline-money.yml#own-spending | run_group | serialized |  |  |
| publish-money | pipeline-money.yml#categories | pipeline-money.yml#state-daily | run_group | serialized |  |  |
| publish-money | pipeline-money.yml#categories | pipeline-money.yml#state-due | run_group | serialized |  |  |
| publish-money | pipeline-money.yml#categories | pipeline-money.yml#weekly | run_group | serialized |  |  |
| publish-money | pipeline-money.yml#daily | (itself) | run_group | serialized |  |  |
| publish-money | pipeline-money.yml#daily | pipeline-money.yml#lobbying | run_group | serialized |  |  |
| publish-money | pipeline-money.yml#daily | pipeline-money.yml#own-spending | run_group | serialized |  |  |
| publish-money | pipeline-money.yml#daily | pipeline-money.yml#state-daily | run_group | serialized |  |  |
| publish-money | pipeline-money.yml#daily | pipeline-money.yml#state-due | run_group | serialized |  |  |
| publish-money | pipeline-money.yml#daily | pipeline-money.yml#weekly | run_group | serialized |  |  |
| publish-money | pipeline-money.yml#lobbying | (itself) | run_group | serialized |  |  |
| publish-money | pipeline-money.yml#lobbying | pipeline-money.yml#own-spending | run_group | serialized |  |  |
| publish-money | pipeline-money.yml#lobbying | pipeline-money.yml#state-daily | run_group | serialized |  |  |
| publish-money | pipeline-money.yml#lobbying | pipeline-money.yml#state-due | run_group | serialized |  |  |
| publish-money | pipeline-money.yml#lobbying | pipeline-money.yml#weekly | run_group | serialized |  |  |
| publish-money | pipeline-money.yml#own-spending | (itself) | run_group | serialized |  |  |
| publish-money | pipeline-money.yml#own-spending | pipeline-money.yml#state-daily | run_group | serialized |  |  |
| publish-money | pipeline-money.yml#own-spending | pipeline-money.yml#state-due | run_group | serialized |  |  |
| publish-money | pipeline-money.yml#own-spending | pipeline-money.yml#weekly | run_group | serialized |  |  |
| publish-money | pipeline-money.yml#state-daily | (itself) | run_group | serialized |  |  |
| publish-money | pipeline-money.yml#state-daily | pipeline-money.yml#state-due | run_group | serialized |  |  |
| publish-money | pipeline-money.yml#state-daily | pipeline-money.yml#weekly | run_group | serialized |  |  |
| publish-money | pipeline-money.yml#state-due | (itself) | run_group | serialized |  |  |
| publish-money | pipeline-money.yml#state-due | pipeline-money.yml#weekly | run_group | serialized |  |  |
| publish-money | pipeline-money.yml#weekly | (itself) | run_group | serialized |  |  |
| publish-records | pipeline-records-daily.yml#congress | (itself) | run_group | serialized |  |  |
| publish-records | pipeline-records-daily.yml#congress | pipeline-records-daily.yml#local | run_group | serialized |  |  |
| publish-records | pipeline-records-daily.yml#congress | pipeline-records-daily.yml#states-build | run_group | serialized |  |  |
| publish-records | pipeline-records-daily.yml#congress | pipeline-records.yml#congress-build | run_group | serialized |  |  |
| publish-records | pipeline-records-daily.yml#congress | pipeline-records.yml#dispatch | run_group | serialized |  |  |
| publish-records | pipeline-records-daily.yml#congress | pipeline-records.yml#documents-bundle | run_group | serialized |  |  |
| publish-records | pipeline-records-daily.yml#congress | pipeline-records.yml#executive-checks | run_group | serialized |  |  |
| publish-records | pipeline-records-daily.yml#congress | pipeline-records.yml#local | run_group | serialized |  |  |
| publish-records | pipeline-records-daily.yml#congress | pipeline-records.yml#minutes | run_group | serialized |  |  |
| publish-records | pipeline-records-daily.yml#congress | pipeline-records.yml#states-build | run_group | serialized |  |  |
| publish-records | pipeline-records-daily.yml#local | (itself) | run_group | serialized |  |  |
| publish-records | pipeline-records-daily.yml#local | pipeline-records-daily.yml#states-build | needs_order | serialized |  |  |
| publish-records | pipeline-records-daily.yml#local | pipeline-records.yml#congress-build | run_group | serialized |  |  |
| publish-records | pipeline-records-daily.yml#local | pipeline-records.yml#dispatch | run_group | serialized |  |  |
| publish-records | pipeline-records-daily.yml#local | pipeline-records.yml#documents-bundle | run_group | serialized |  |  |
| publish-records | pipeline-records-daily.yml#local | pipeline-records.yml#executive-checks | run_group | serialized |  |  |
| publish-records | pipeline-records-daily.yml#local | pipeline-records.yml#local | run_group | serialized |  |  |
| publish-records | pipeline-records-daily.yml#local | pipeline-records.yml#minutes | run_group | serialized |  |  |
| publish-records | pipeline-records-daily.yml#local | pipeline-records.yml#states-build | run_group | serialized |  |  |
| publish-records | pipeline-records-daily.yml#states-build | (itself) | run_group | serialized |  |  |
| publish-records | pipeline-records-daily.yml#states-build | pipeline-records.yml#congress-build | run_group | serialized |  |  |
| publish-records | pipeline-records-daily.yml#states-build | pipeline-records.yml#dispatch | run_group | serialized |  |  |
| publish-records | pipeline-records-daily.yml#states-build | pipeline-records.yml#documents-bundle | run_group | serialized |  |  |
| publish-records | pipeline-records-daily.yml#states-build | pipeline-records.yml#executive-checks | run_group | serialized |  |  |
| publish-records | pipeline-records-daily.yml#states-build | pipeline-records.yml#local | run_group | serialized |  |  |
| publish-records | pipeline-records-daily.yml#states-build | pipeline-records.yml#minutes | run_group | serialized |  |  |
| publish-records | pipeline-records-daily.yml#states-build | pipeline-records.yml#states-build | run_group | serialized |  |  |
| publish-records | pipeline-records.yml#congress-build | (itself) | run_group | serialized |  |  |
| publish-records | pipeline-records.yml#congress-build | pipeline-records.yml#dispatch | run_group | serialized |  |  |
| publish-records | pipeline-records.yml#congress-build | pipeline-records.yml#documents-bundle | run_group | serialized |  |  |
| publish-records | pipeline-records.yml#congress-build | pipeline-records.yml#executive-checks | run_group | serialized |  |  |
| publish-records | pipeline-records.yml#congress-build | pipeline-records.yml#local | run_group | serialized |  |  |
| publish-records | pipeline-records.yml#congress-build | pipeline-records.yml#minutes | run_group | serialized |  |  |
| publish-records | pipeline-records.yml#congress-build | pipeline-records.yml#states-build | run_group | serialized |  |  |
| publish-records | pipeline-records.yml#dispatch | (itself) | run_group | serialized |  |  |
| publish-records | pipeline-records.yml#dispatch | pipeline-records.yml#documents-bundle | run_group | serialized |  |  |
| publish-records | pipeline-records.yml#dispatch | pipeline-records.yml#executive-checks | run_group | serialized |  |  |
| publish-records | pipeline-records.yml#dispatch | pipeline-records.yml#local | run_group | serialized |  |  |
| publish-records | pipeline-records.yml#dispatch | pipeline-records.yml#minutes | run_group | serialized |  |  |
| publish-records | pipeline-records.yml#dispatch | pipeline-records.yml#states-build | run_group | serialized |  |  |
| publish-records | pipeline-records.yml#documents-bundle | (itself) | run_group | serialized |  |  |
| publish-records | pipeline-records.yml#documents-bundle | pipeline-records.yml#executive-checks | run_group | serialized |  |  |
| publish-records | pipeline-records.yml#documents-bundle | pipeline-records.yml#local | run_group | serialized |  |  |
| publish-records | pipeline-records.yml#documents-bundle | pipeline-records.yml#minutes | run_group | serialized |  |  |
| publish-records | pipeline-records.yml#documents-bundle | pipeline-records.yml#states-build | run_group | serialized |  |  |
| publish-records | pipeline-records.yml#executive-checks | (itself) | run_group | serialized |  |  |
| publish-records | pipeline-records.yml#executive-checks | pipeline-records.yml#local | run_group | serialized |  |  |
| publish-records | pipeline-records.yml#executive-checks | pipeline-records.yml#minutes | run_group | serialized |  |  |
| publish-records | pipeline-records.yml#executive-checks | pipeline-records.yml#states-build | run_group | serialized |  |  |
| publish-records | pipeline-records.yml#local | (itself) | run_group | serialized |  |  |
| publish-records | pipeline-records.yml#local | pipeline-records.yml#minutes | run_group | serialized |  |  |
| publish-records | pipeline-records.yml#local | pipeline-records.yml#states-build | run_group | serialized |  |  |
| publish-records | pipeline-records.yml#minutes | (itself) | run_group | serialized |  |  |
| publish-records | pipeline-records.yml#minutes | pipeline-records.yml#states-build | run_group | serialized |  |  |
| publish-records | pipeline-records.yml#states-build | (itself) | run_group | serialized |  |  |

## Unsafe resources and their repair

| Resource | Unsafe pairs | Repair |
| --- | --- | --- |
| fec-api-key | 14 | one pace for the key across runners; until then the dispatcher starts one FEC job at a time (D-1025 item 3) |
