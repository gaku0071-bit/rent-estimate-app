# Live-list drift: offline diagnosis, 2026-12-03

## What is established

The home PC's single attempt saved 244 pages / 5,029 unique rooms. Displayed totals
were 5,030, 5,031 and 5,032; final difference was +3. No missing pages, invalid rows
or duplicate IDs were reported. The candidate was rejected and originals retained.
The positive difference is NOT proof that exactly three identifiable rooms are
missing. Insertions, removals or movements during live pagination cannot be
reconstructed from the final total alone. No additional attempt is authorized.

The code fetches numbered building-list pages sorted by address, two requests in
parallel inside each five-page batch. It does not use a verified provider snapshot
or a stable cursor. It checks aggregate consistency at the end. Faster capture,
early rejection, unchanged totals, or more retries would not prove a common
snapshot. Provider support for a fixed result/export remains unverified.

## Independent offline tool

`automation/diagnose_realpro_staged_capture.mjs` reads one existing attempt. It does
not import the app, start Chrome/server/capture, make network calls, write files,
adopt data, change retry counts/tolerance, or generate business CSVs.

It recomputes page coverage, row/ID counts, duplicates, final count difference,
numeric-page-order total ranges, batch metadata and displayed building totals. It
also compares candidate pages with the saved batches. Every direct input file is
hashed before and after; file-list changes are checked too. No source hashes,
property names, addresses, IDs, query URLs or raw text are printed.

Batch timestamps are not individual response times. Numeric page order is not a
proven chronological order because requests run in parallel. The tool reports this
limitation, `missingRoomCount=null`, `providerSnapshotProof=not-recorded`, and
`adoptionAllowed=false` even for a consistent fixture. This is not a repair tool.

## Home PC instructions

1. Keep the app/Chrome closed if already closed. No login is needed.
2. Download ONLY the diagnostic script into a NEW work directory outside the app,
   backups and stage. Verify the SHA-256 recorded in Issue #3. No installer update.
3. Identify the existing Dec 3 attempt by its report (244 pages, rejected); do not
   use the older Dec 1 200-page directory. Do not edit any input file.
4. Run with the installed bundled Node:

   ```powershell
   & '<APP>\runtime\node\node.exe' '<WORK>\diagnose_realpro_staged_capture.mjs' --stage '<APP>\data\realpro-recapture-<existing-attempt>'
   ```

5. If saving stdout, save it ONLY to the new work directory, not into the stage or
   app. The script itself writes only stdout/stderr, not files.
6. Report aggregate counts/reason codes, total ranges by page, building totals,
   batch times, batch/candidate differences and filesUnchanged. Do not attach raw
   candidate/batch/original JSON or CSVs. Keep the complete safe diagnostic locally.
7. Recheck the original/CSV/backups/extension/stage hashes and stop.

No capture, retry, adoption, repair, reset, deletion, rename, browser refresh,
detail check, CSV output, main merge, manifest change or formal release.

## Next decision

Use the aggregate evidence to choose the next investigation, including whether
provider-supported fixed-result enumeration can be verified. Stable building totals
alone do not prove stable page membership. Until a consistent acquisition route is
verified, do not declare repair complete or relax adoption criteria.
