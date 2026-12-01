# Preview 2026.12.01.10: job polling and approved list adoption

## Capture jobs

Starting capture now requires a caller-generated UUIDv4 jobId. The server returns
HTTP202 without waiting for all pages. Repeating an identical job ID returns the
existing job, not another capture; different parameters with the same ID fail.
GET /api/realpro-staged-status?jobId=... returns progress and the final report.
The CLI writes the ID before POST, polls with bounded short requests, and on any
communication error tells the operator to CHECK that ID, never resend capture.
`--job ID` / `--resume-last` only query; they do not resume interrupted acquisition.
After server restart, incomplete jobs are interrupted, never auto-restarted.

## Existing .9 capture

The .9 200-page candidate can be reviewed without recapture. Use the exact existing
`realpro-recapture-*` directory name with `run_realpro_adoption.mjs --review NAME`.
The saved .9 report alone is insufficient: the candidate is revalidated and its
original-file copies must match both current originals. All pages, unique IDs,
one stable displayed total and ZERO count difference are required for adoption.
The existing general count tolerance is not increased. Lists must be from today.
An existing extension_capture.json causes refusal because the UI prioritizes it;
do not delete it to bypass this check. Report the conflict instead.

## Approval boundary

Review is read-only and returns aggregate results plus a token bound to the exact
report, candidate, original hashes and attempt name. Adoption rechecks everything.
It requires BOTH that token and `accept-unproven-snapshot`. The operator must get
fresh user approval for adoption; approval to capture is not approval to adopt.
Passing count/ID checks does NOT prove a provider-side atomic snapshot.
sameSnapshotProven remains false in the adopted data and result.

Only the dedicated validation mode permits adoption. Cross-site browser requests
to the new capture/review/adoption endpoints are rejected.

## Transaction and recovery

Adoption backs up exact original bytes and prepared replacement bytes to a new
realpro-adoption-* directory, then writes a durable prepared journal BEFORE live
replacement. File writes are synced. Both originals are replaced and reloaded for
verification before marking committed. Ordinary errors attempt exact-byte restore.
The original ESeikatsu data is retained. The new Realpro list/cache get one new
session. Old Realpro detail captures are not carried into the new master; the old
master, details and cache remain available in the backups. CSV files are untouched.

If process interruption or failed rollback leaves a pending/corrupt journal, all
normal data/API operations are blocked, including static data reads. Status and
explicit recovery remain available. The .10 installer preflight also refuses an
update with a pending/corrupt adoption journal. Old installer versions do not have
this new guard: do not downgrade or reinstall while recovery is pending.

`run_realpro_adoption.mjs --status` queries the transaction after any uncertain
response; never blindly repeat adoption. Explicit --recover --confirm-restore
restores originals only when current files match the recorded original or planned
replacement hashes. External edits, missing files, damaged backups or an unknown
state stop recovery instead of overwriting. Do not run another process against
the same data directory. Power-loss durability and arbitrary external concurrent
writes are NOT proven by the process-interruption fixture tests.

## Next home-PC step

Install and verify hashes, start START_REALPRO_VALIDATION.cmd, review the EXISTING
.9 candidate, compare protected files and report aggregates. Do NOT capture again,
adopt, recover, fetch details or generate CSV until separately instructed. Preserve
all existing backups and reports. No production release/manifest/main changes.
