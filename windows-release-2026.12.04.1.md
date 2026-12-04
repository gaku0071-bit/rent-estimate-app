# Windows 2026.12.04.1

Published with user approval on 2026-12-04. This is the candidate-list application,
not the separate property-updater or an automatic ESeikatsu registration system.

## Changes

- Permit candidate creation from structurally verified captured pages even if
  Realpro's changing displayed total differs from the saved unique-room count.
- Retain a visible warning and CSV scope notice. Do not claim full inventory
  completeness or treat the difference as a known number of missing rooms.
- Deduplicate identical IDs, hold conflicting IDs, and continue blocking missing
  pages, row/ID/query/sort inconsistencies and failed reads.
- For limited coverage require fresh successful details and explicit availability.
  Keep ESeikatsu checks, ad permissions, application checks and fixed-term lease
  exclusion. Keep same-day and adoption/backup/recovery safeguards.
- Retain prior startup, connection, incremental saving and legacy-shortcut fixes.

## Artifact And Source

- EXE: `downloads/property-list-automation-windows-2026.12.04.1.exe`
- SHA-256: `24c3efaa3523f659a4377652bc77f84ab2032cc59baa4aa51fd123a66337b716`
- Source: branch `codex/release-20261204`, commit `90e5e8e`, based on verified
  candidate-workset commit `117c171`.
- Stable promotion changes only version/channel/date and two validation CLI
  version guards; candidate logic is unchanged from 2026.12.03.2.
- Mac and extension entries are unchanged. No main merge or property registration.

## Verification And Limits

- 21 candidate-policy cases, 22 adoption/recovery scenarios, 19 staged-capture
  scenarios and 136 boundary-repair assertions passed; HTTP/validation guards,
  isolated browser scope display and basic sample checks passed.
- Update/restore flow passed with 186 application files and synthetic protected
  data preserved. Update preflight first-install/idle/busy/check-only tests passed.
- Exact stable NSIS EXE in a fresh Windows Sandbox: fresh install and validation
  server startup passed; shared policy JavaScript served successfully; over-install
  from 2026.12.03.2 passed; busy update rejected before writes (exit 20); four
  protected synthetic files unchanged; desktop/start-menu launch links each one;
  seven installed regression scripts passed. Sandbox harness used PowerShell
  Bypass, not proof of arbitrary endpoint execution-policy compatibility.
- Home PC verified preview over-install with 248 files unchanged and a moving-total
  5,029-room workset review. Later same-day 5,037-room data supported candidate
  filtering. User reported final separate CSV with 18 candidates, five held for
  possible duplicates; no automatic registration was performed.
- Actual adoption of the older moving-total workset was not performed. Full
  provider snapshot completeness is not guaranteed; unobserved rooms are not
  inferred to be closed. Unknown/conflicting/duplicate-risk rooms require review.

Existing user JSON/CSV/backups/Chrome profile must be preserved by updates. No
acquisition, adoption, business CSV regeneration or registration is part of this
publication. The current installed company app is not automatically modified by
publishing; installation remains a separate operation.

## Publication Order

Push the immutable EXE first, download it from GitHub and verify SHA-256, then
update only the Windows entry of `update-manifest.json`. Keep the prior Windows
EXE and previous manifest in Git history for rollback. Verify the live manifest
and artifact after publication.
