# Issue 3: isolated full-list recapture preview 2026.12.01.8

## Scope

This preview adds an operator-only POST endpoint and CLI, not an automatic retry.
The normal UI and the current list are unchanged. A successful validation means
`ready-for-review`, never adopted. No adoption endpoint is provided in this phase.
Provider-side atomic snapshot consistency remains unproven even when counts match.

## Home PC procedure (requires a separate instruction to start)

1. Keep all original backups. Record hashes before installing and before capture.
2. Install the preview only after verifying its EXE/ZIP hashes. Verify version,
   shortcut count and protected-file hashes. Stop on any unexpected difference.
3. In the dedicated Chrome, display the Realpro list for the SAME saved search
   conditions. Compare conditions with the saved list and record the CURRENT total
   page count. Do not use the morning page count without checking the screen.
4. Start exactly one attempt from the installed application directory:

   ```powershell
   .\runtime\node\node.exe automation\run_realpro_staged_capture.mjs --pages N --confirm-separate-capture
   ```

   Replace N with the current confirmed total. The CLI uses the saved criteria
   as metadata; it does NOT apply or independently prove the browser conditions.
   Do not run it unless the operator has checked those conditions.
5. Keep Chrome and the terminal open. If authentication is required, stop and
   report; do not repeatedly retry, reset or reload. No automatic retry is added.
6. Inspect `data/realpro-recapture-*/report.json`. Each attempt has a new directory
   and original-file copies, raw batches, and `candidate.json`. Old pages are
   NEVER loaded into a new attempt. Failed attempts are retained, not resumed.
7. Compare originals, CSVs, details and backup hashes. Report aggregate counts,
   status, reason codes, and remaining unknowns to Issue #3. Stop there.

## Validation

All requested pages must be present exactly once; page URLs, sort, query, row/ID
counts, final-page marker, unique IDs and displayed totals are checked using the
existing reconciliation checks. A changing displayed total is additionally
rejected. The existing room-count tolerance is NOT increased. Missing rooms that
cannot be identified individually remain `missingRoomCount=null`.

The stage runner never writes live capture/cache files, details or CSVs, and
never refreshes ESeikatsu. Concurrent server capture/update mutations use the
existing lock. External original-file changes cause a stopped report and are
not overwritten or rolled back. Do not run another application instance against
the same data directory.

## Limitations

- No real-data capture has been run by the company-side implementation tests.
- This does not repair or replace the morning list automatically.
- No production manifest, stable release, main merge, or automatic full capture.
- No raw business data, credentials, OAuth URLs or browser profiles in GitHub.
- Even ready-for-review requires a separate adoption design/approval before use.
