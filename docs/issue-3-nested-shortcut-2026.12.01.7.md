# Preview 2026.12.01.7: Nested Legacy Start-Menu Link

Date: 2026-12-01 JST. Related home-PC report: Issue #3, comment 7302083798.

## Cause and Scope

2026.12.01.6 covered the old top-level English start-menu link but not `Programs\Property List Automation\Property List Automation.lnk`. The home-PC report identified this exact missing legacy layout. The report's unchanged 148-file hashes are home-PC results, not a company-PC measurement.

The migration whitelist now includes that exact grouped English link. It still requires this installation's START_WINDOWS.bat target and empty arguments. The new candidate's parent must not be a reparse point. No broad name matching, recursive link deletion or group-folder removal is added.

The grouped candidate uses a different backup scope from the top-level English candidate. This prevents two same-basename links from overwriting each other's saved backup. Every removed link retains a verified SHA-256 backup and journal entry.

The candidate-search server, frontend business rules, retry limits, count tolerance, caches and manifest settings are unchanged from the .6 source. The product version is .7; the .6 EXE was not replaced.

## Exact EXE Verification on the Company PC

The exact .7 EXE ran inside a new Windows Sandbox on the company PC, with network/clipboard disabled, read-only binary/test inputs, a separate writable report folder and mock data. No home-PC connection or live property acquisition was performed.

Passed:
- Fresh EXE install and launch from the installed shortcut; .7 served and DOM rendered.
- Busy capture fixture rejected with exit 20 before changing old code/data/registration.
- 2026.11.22.1-to-.7 real EXE overwrite, launch and mock JSON/cache/CSV/output hash preservation.
- Four simultaneous legacy links (including grouped and flat English links) removed only after distinct backups; all four journal hashes verified and unrelated group-folder contents retained.
- A same-name unrelated top-level link retained.
- Exact home layout reproduced using the frozen .6 EXE, then one grouped English launcher plus one canonical Japanese launcher. The real .7 EXE changed start-menu launch count from TWO to ONE, retained the desktop launcher and unrelated folder contents, and preserved mock data hashes.
- Grouped links with a different target or nonempty custom arguments retained through real EXE reinstall.
- Write-lock failure returned 21 without new-version registration; explicit saved-old-EXE recovery restored six checked critical hashes, mock data, old registration and a working old UI. This is not automatic rollback.

The first verification-script run incorrectly compared an entire JSON array as one item under Windows PowerShell. The backup inspection showed all four actual hashes matched. The test's enumeration was corrected and the entire suite rerun in a fresh Sandbox. The application EXE was not rebuilt or changed for that test-only correction.

Source guards, update preflight and boundary-repair tests (136 reported assertions) also passed. Parent-reparse refusal is statically guarded; a live junction fixture is not claimed as tested.

## Frozen Artifacts

EXE: property-list-automation-windows-2026.12.01.7.exe

SHA-256: d0da3a8764dac6a94b524cb7be1f83c79b2916fa1f9e237227f7ad9eed122683

Unsigned validation build. ZIP packaging does not change the tested EXE. Download checksum verification is recorded separately in Issue #3.

## Deployment Boundaries

The company-PC production install remains .6; it was not needlessly overwritten for this installer-only fix. The home-PC install remains .6 pending explicit user approval and a real home-PC retest. Its saved 148-file set and morning backups must remain untouched.

Next home-PC test is ONLY .6-to-.7 overwrite, original saved-file/settings hashes and pre-startup shortcut counts. Stop and report before application startup. No Realpro capture/boundary retry/reset/full recapture, detail acquisition or CSV generation is authorized. Provider authentication and actual saved-list repair remain separate, unverified work. Main, formal distribution and update manifest are unchanged.
