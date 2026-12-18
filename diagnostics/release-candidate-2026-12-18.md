# Windows 2026.12.18.1 release candidate

The final candidate has not been published or installed on the company PC.
The Windows update manifest remains at 2026.12.04.1.

EXE: `dist/property-list-automation-windows-2026.12.18.1.exe`.
SHA-256: `01C19D69950545CEA41ADA50338D94FD521F5DC60CF90888F4F0FC6F1C00CD4E`.

## Authentication stop

The Japanese guidance describes the observed redirect and how to sign in
and use the existing resume action, without claiming why the login expired.
The packaged UI, server, Python, and isolated Chrome were exercised against
an actual HTTP redirect from a local fixture. The HTTP 200 login responses
did not count as successful details. The first 20 verified rooms remained
unchanged, CSV was blocked while stopped, and the UI resume button completed
the other 40 rooms with zero confirmed-room or saved-list rereads. Details
and saved data matched at the end. The focused resume and delta tests passed.

## Installer

An earlier candidate refused the upgrade in Sandbox before changing files.
Windows CIM returned 0x80070005. The update check now fails closed if a
bundled runtime is active or its identity cannot be determined, even when
CIM rejects enumeration. The 32-bit NSIS installer uses native PowerShell
to inspect paths of 64-bit runtimes.

The exact candidate EXE passed a fresh Sandbox install of the previous
stable build, silent upgrade, busy and pending-adoption refusal, SHA-256
equality for all six data/CSV/backup fixtures, preservation of unrelated
Node, a single launcher at each location, installed UI startup, and four
installed regression suites. CIM was still denied in that test.

## Live release gate

The isolated Windows validation launcher was refused by the host PowerShell
script policy; settings were not changed. The user opened the normal dedicated
Chrome and signed in. A read-only capture of one live page (32 rooms) saved
to a separate QA directory. The first background launch attempt was refused.
A later foreground launch of the bundled test server succeeded without a
policy change. With the normal app idle, the real detail endpoint confirmed
four rooms: two successful details with reusable proof and two out-of-scope
results. The QA checkpoint is saved and the test server is stopped. The
normal app was not used as a substitute.

After the user logged out, only the Realpro login tab remained. The packaged
detail endpoint failed at the missing-list guard (HTTP 500, details phase)
and the saved QA snapshot hash did not change. A separate one-room probe in
the real Chrome session observed HTTP 200 with `LOGIN_REQUIRED`, no known
application count, and Japanese guidance. The probe did not write data.
After reauthentication, a fresh read of the same sorted first page matched
all eight IDs. Only the four remaining rooms were requested and all four
were confirmed. The previous four results and saved page capture were
byte-equivalent as records, the two reusable details passed the proof check,
and the live installed data and CSV hashes were unchanged. The QA server
was stopped. This is bounded live coverage; the stale-list-tab scenario
itself was exercised in the isolated Chrome test.
