# Company-PC Sandbox EXE Validation: 2026.12.01.4

Date: 2026-12-01 (JST). Test execution: 13:41:09 through 13:44:19.

## Discovered Defect in 2026.12.01.3

The real 2026.12.01.3 NSIS EXE passed fresh install, old-to-new update, fixture-data preservation and shortcut checks, but FAILED the injected write-error test. While `src/app.js` was held open without write sharing, silent installation returned success and registered 2026.12.01.3. The installed server matched the new payload while app.js retained its old hash. A separate direct-write check confirmed the file lock was effective.

Cause: NSIS permits skipping files by default. In silent mode an unwritable file can be ignored. The installer did not check extraction errors before registering the new version.

References: [NSIS silent example](https://github.com/NSIS-Dev/nsis/blob/master/Examples/silent.nsi), [AllowSkipFiles](https://nsis.sourceforge.io/Reference/AllowSkipFiles), [File error flag](https://nsis.sourceforge.io/Reference/File).

Do NOT approve or deploy 2026.12.01.3 on the basis of its earlier mock ZIP tests.

## Fix in 2026.12.01.4

- `AllowSkipFiles off` prevents silently ignoring unwritable payload files.
- Exit code 21 is set before extraction, so an extraction abort cannot look successful.
- Extraction, uninstaller, shortcut and registry-write errors are checked.
- Exit code 0 is set only after the main installation operations complete.
- Busy-acquisition preflight exit code 20 is unchanged.
- No automatic rollback was added. A failed extraction can leave partially updated application files; the saved old EXE is required for the tested explicit recovery procedure.
- Realpro repair logic and its no-generation-proof adoption refusal are unchanged.

## Actual Windows Test Environment

Company-PC Windows Sandbox, separate disposable Windows user registry and desktop/start-menu directories. Guest network and clipboard redirection disabled. Only test input/program binaries are shared read-only; a dedicated results folder is writable. Chrome program files were copied as the browser prerequisite; no host browser profile, credentials or saved property data were shared.

Old baseline EXE: 2026.11.22.1, SHA-256 `af15a0d790589deb45e91ee2a93ea89b2a579b00fdf40c4490eb378869c042ba`.

Tested new EXE: 2026.12.01.4, SHA-256 `43cfbd846cea661dd11f0635ce255ae0c302dd1653b9328a317a0caedd7e32f6`.

## Results

1. PASS: install the real EXE with no existing application directory or uninstall registration; launch the installed desktop shortcut; `/api/status` reports 2026.12.01.4 and required files available; the dedicated Chrome renders the local application DOM.
2. PASS: install 2026.11.22.1, create fixture JSON/cache/CSV/output files, overwrite using the real new EXE, compare their SHA-256 hashes, then launch the installed shortcut and confirm 2026.12.01.4 renders.
3. PASS in two controlled scenarios:
   - A long-running bundled Python capture fixture causes the real EXE to exit 20 before changing the six checked application files, fixture data or old registry version. This is simulated acquisition, not a live Realpro capture.
   - Deny writes to src/app.js during real EXE extraction. The new EXE exits 21 without timeout and does not register the new version. Partial changes to app-version.json and automation/server.mjs are observed. Release the lock, run the saved old EXE, compare six critical old-file hashes and the fixture-data hashes, check the old registry version, and launch the restored 2026.11.22.1 application successfully.
4. PASS: after old-to-new overwrite, exactly one application launch shortcut exists on the desktop and one in the start menu, both targeting the installed START_WINDOWS.bat. Registry version is 2026.12.01.4. The separate uninstall shortcut is not counted as an application launch shortcut.

Additional company-PC tests passed: installer source guards, update preflight, boundary repair (136 reported assertions), full-list workflow, stop popup desktop/mobile and capture lock/atomic JSON writes.

## Repeating the Sandbox Test

The test runner and Python fixture are in `installer/windows/sandbox/`. Copy them with the frozen old/new EXEs into a dedicated read-only input folder mapped to `C:\Input`. Map Chrome application binaries read-only to `C:\ChromeSource` and a separate writable result folder to `C:\Results`. Start a NEW disposable Sandbox, not a normal Windows user session. The runner refuses to run outside the WDAGUtilityAccount and C:\Input context.

Execute with the supported Sandbox CLI, in the ExistingLogin context:

`powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:\Input\Run-InstallerTests.ps1 -ExpectedHash 43CFBD846CEA661DD11F0635CE255AE0C302DD1653B9328A317A0CAEDD7E32F6`

Inputs must be named new.exe (2026.12.01.4) and old.exe (the exact 2026.11.22.1 baseline above). The runner mutates/uninstalls/reinstalls ONLY the disposable guest application. Keep its host output and configuration separate from all production data.

## Remaining Boundaries

- This is an unsigned preview, not a formal release.
- Exact silent EXE install/update/error/recovery paths are tested. Manual wizard interactions and every possible disk/ACL/power-loss failure are not covered.
- Recovery was explicit old-EXE reinstall, not automatic rollback and not a full file-tree equality proof. Six critical old files, registry, application launch and the four fixture-data hashes were checked.
- No live Realpro/ESeikatsu collection, boundary repair on saved user data, detail acquisition, CSV production, production overwrite, main merge or formal manifest change was performed.
- The company PC's production install and the home PC's morning data/backups remain unchanged. A company-PC production overwrite and live-data validation remain separate deployment gates.
