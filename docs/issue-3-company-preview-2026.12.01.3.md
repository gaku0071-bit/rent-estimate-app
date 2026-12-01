# Issue #3 Company-PC Preview 2026.12.01.3

Date: 2026-12-01 (JST). Development and builds are performed on the company PC.
This is an unsigned validation build, not an approved production update.

## Sources

- Baseline: company-PC `work/release-2026.12.01.1` source, including the existing NSIS installer and update preflight.
- Reviewed overlay: commit `69ffd953ed5e1df4559eae259222a9145c91674a`, `source-overlay/automation/server.mjs`, `src/app.js`, boundary repair and popup tests.
- The Inno Setup installer and its version definitions were NOT imported.
- Version changed to 2026.12.01.3; frontend cache key changed accordingly.
- Additional company-PC tests verify actual isolated ZIP apply/restore using an application marker and unchanged SHA-256 hashes of mock data/CSV/output files. Popup tests retain screenshots at 1440px and 390px.

## Build

Use a short path, for example `C:\Users\gaku0\pla-build\2026.12.01.3`.
Long paths can exceed the NSIS file-open limit inside bundled dependencies.

1. Use the baseline bundled Node v24.18.0 to run `automation/build_windows_installer_source.mjs`.
2. Run NSIS with explicit UTF-8 input:
   `makensis.exe /INPUTCHARSET UTF8 /V2 installer/windows/property-list-automation.nsi`
3. Hash the resulting EXE, package it with the validation notes and checksum, then hash the ZIP.

The NSIS definition and prepare_update.ps1 retain their baseline behavior.
No new installer framework or production registry/shortcut changes were introduced.

## Company-PC Results

- Boundary repair: 136 reported assertions passed. Mock generation proof only; production adapter still has no verified snapshot-generation proof.
- Stop popup: desktop/mobile checks passed; no retry action at terminal stop. Screenshots inspected.
- Full-list workflow: ordering, chunking, resume, duplicate guards and failure routing passed.
- Update preflight: first install, idle release, busy protection, check-only and unrelated-process protection passed in isolation.
- Capture lock / atomic JSON writes, Realpro checkpoints, building-age options / 5,000-yen steps, and detail coverage passed.
- Sample verification: 13 samples, 12 rules, 4 documents passed.
- Isolated ZIP update: 132 files actually applied and actually restored; README marker restored and protected fixture hashes unchanged.
- Mock EXE download/hash/preparation and installer launch dry-run passed. No real installer was launched by that test.

## Not Verified / Deployment Hold

- Exact EXE fresh install, overwrite install, installed launch, real shortcuts, uninstall registry and rollback remain UNVERIFIED.
- Windows Sandbox was not found on the company PC. A directory override alone does not isolate HKCU or shortcuts, so the production installer was not executed.
- Live Realpro boundary repair with home-PC data was not run. The current adapter cannot prove a common result generation and therefore must reject partial adoption even if counts match.
- No live Chrome, credentials, saved captures, original backups, formal manifest, main branch or production distribution was modified.
- Home PC remains on hold. No retry, reset, full capture, detail capture or CSV operation is authorized by this build report.

Next gate: exact EXE install/update/launch tests in a disposable Windows VM with isolated user registry and shortcuts, on or controlled from the company PC. Do not install this preview on the home PC just to bypass this gate.
