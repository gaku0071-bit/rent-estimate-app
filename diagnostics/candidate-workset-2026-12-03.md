# Candidate workset preview 2026.12.03.2

## Approved policy

The application finds positive registration candidates, not a guaranteed atomic
inventory snapshot. A changing provider total or a total/unique-ID difference is
a warning, not proof that a particular number of rooms is missing.

- Retain strict full-list reconciliation separately; never relabel a mismatch as
  full inventory success or infer recruitment closure from absent rooms.
- Permit a candidate workset only when every requested page, row count, room ID,
  query and sort check passes. No extra retries or numeric tolerance increase.
- Deduplicate identical room IDs. Hold conflicting IDs out of candidate selection.
- In limited coverage, require successful current-rule detail observation after
  the list capture, including explicit availability. Unknown/stale results cannot
  become positive candidates. Existing advertisement, application, fixed-term
  lease exclusion and ESeikatsu checks remain in force.
- Keep warning/count/scope in the UI even with zero candidates and in CSV output.
- Same-day protection, original-file hashes, mode-bound approval tokens, explicit
  acknowledgement, transaction backups and recovery guards remain required.

## Verification

Synthetic tests cover the reported 244-page / 5,029 unique-room / 5,032 final-total
shape, changing totals, duplicate/conflicting IDs, missing/invalid pages, query,
sort, row errors, unknown/stale details, stale date and transactional preservation.
A static-only isolated browser test loads actual UI scripts; it does not launch
the application server, Chrome bridge or any live provider requests.

Company validation: candidate policy 21 cases; adoption/recovery 22 scenarios;
staged capture 19 scenarios; boundary repair 136 assertions; HTTP adoption and
validation guards, checkpoint, async jobs, source selection, atomic write and
detail coverage tests passed. Status parser tests and three generated Chrome
scripts passed. Basic sample/rules/document verification passed.

The actual NSIS EXE was silently over-installed in Windows Sandbox, then seven
installed regression scripts passed. All 168 protected files retained their
SHA-256 hashes. This is isolated installation verification, not home-PC real-data
adoption/detail/export success. Sandbox test harness used execution-policy Bypass;
it does not establish home-PC execution-policy compatibility.
Company installed application remains 2026.12.01.6; its 168 protected hashes also
remain unchanged.

The detail parser now records positive availability from the labeled status field;
an unrelated mention of vacancy is not accepted as availability evidence.

## Home-PC handoff

Preview only. No stable release, update manifest or main merge is authorized.
No real-data adoption/capture/export has been performed for this change.

After installation and preservation checks, review the existing current-day attempt
with `node automation/run_realpro_adoption.mjs --review ATTEMPT --candidate-workset`.
Report the review before an actual adoption transaction. Do not re-fetch just to
erase a count warning. A stale attempt still requires a new approved capture.
Retain originals, CSVs, extension capture and backups; do not rename/delete them.

Actual adoption requires the workset-mode review token and
`--ack-incomplete-coverage`. It replaces the active list via the existing guarded
two-file transaction and backup, not silently and not as full-list reconciliation.
The validation-only launcher does not run detail collection or business CSV export.
Those require a separately controlled normal workflow after review approval.
