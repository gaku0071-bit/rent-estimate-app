# Company-PC Installed Preview 2026.12.01.6

Date: 2026-12-01 JST. Validation-only distribution; formal manifest unchanged.

## Company Installation

The company installation was initially 2026.11.22.1. With no acquisition/runtime or dedicated Chrome running, the entire installed directory, settings, registry and old EXE were backed up locally. SHA-256 manifests covered 555 existing JSON/CSV files. Backup copies and original files matched before installation.

2026.12.01.4 installed successfully and preserved all 555 files plus update settings, but the real company environment had two legacy top-level start-menu launch links in addition to the canonical folder link. This legacy layout was not represented by the earlier clean-Sandbox shortcut case.

2026.12.01.5 added exact-target legacy-link migration. Sandbox tests passed, but its company installation correctly stopped with exit code 21. An exact NSIS/nsExec diagnostic reproduced the cause: Get-FileHash was unavailable in that PowerShell context. The old application was restored to 2026.12.01.4; saved business data remained unchanged. Direct PowerShell success was NOT treated as proof of installer-context success.

2026.12.01.6 removes that module-dependent command from the migration helper, using framework SHA-256 with disposed streams instead. The exact NSIS-context diagnostic then returned zero and migrated both links. Migration failures now retain their diagnostic output locally.

The two legacy links were restored from their verified backups for the final real-EXE test. 2026.12.01.6 then installed on the company PC with exit code 0, migrated/backed up the two known links and registered 2026.12.01.6. Immediately before startup, ALL 555 original JSON/CSV hashes and the update settings/manifest were unchanged. Desktop and start-menu application launch counts are each one.

## Startup and Data Boundaries

The installed desktop shortcut launched the dedicated Chrome and the application at http://127.0.0.1:8765/index.html. API version is 2026.12.01.6, required files and bridge are available, and the application DOM is complete and rendered.

Startup produced an ESeikatsu login-required error during the pre-capture total-count check. The capture progress has no startedAt and no active job. Provider authentication and live business acquisition are NOT passed by this report. No credential entry, Realpro boundary retry, reset, full recapture or CSV production was requested.

After startup, 93 of the original 555 files differed: one Chrome runtime file, 91 Chrome-profile JSON files and loop_test_history.json. The history change was verified as one new diagnostic report and one oldest-record rotation at the existing 50-record limit; the retained 49 records were identical. No other protected business-file differences were found. The all-555-equal assertion applies to the pre-startup checkpoint, not to volatile browser/diagnostic state after startup.

## Sandbox Coverage for the Exact 2026.12.01.6 EXE

A new disposable Windows Sandbox ran with network/clipboard disabled, read-only test/program inputs and a separate writable results folder. Chrome program binaries were provided as a prerequisite; host Chrome profiles and business data were not shared.

Passed: fresh EXE install and shortcut launch; 2026.11.22.1-to-preview EXE overwrite and fixture hash preservation; busy bundled-Python capture fixture rejected with exit 20; three matching legacy links backed up and removed; nonmatching same-name shortcut preserved; write-lock failure exits 21 before new-version registration; explicit old-EXE recovery restores the six checked critical files, fixture hashes, registry version and working old UI. Recovery is NOT automatic rollback or proof against every failure class.

Source guards, update preflight, boundary repair (136 reported assertions), and full-list workflow tests passed as well. Retry limits, room-count tolerance and generation-proof requirements are unchanged.

## Legacy-Link Safety

Only the known old English desktop link and old top-level English/Japanese start-menu links are candidates. The target must exactly equal this installation's START_WINDOWS.bat and arguments must be empty. Reparse points, custom arguments, unrelated targets and other names are left alone. Each removed link is copied and SHA-256 verified first; a local journal maps it back to the original location. No recursive user-folder deletion occurs.

## Frozen EXE

File: property-list-automation-windows-2026.12.01.6.exe

SHA-256: 778902b2302245501ba451e4fc55f7b98f66b672a7bfa73495fb7dfe85879c83

This is the exact binary used in Sandbox and company-PC installation. It is unsigned. Do not replace it under the same version after adding reports or tests.

## Remaining Work

- ESeikatsu needs the user's login. Live acquisition, detailed room verification, exports and whole-workflow success remain unverified.
- Home-PC data and morning backups remain untouched. The validation ZIP is not permission for additional acquisition or reset.
- Realpro mixed-generation partial replacement still cannot be adopted without source-generation proof; this build does not claim to repair the saved home-PC list.
- Main merge, formal publication and update-manifest change are not performed.
