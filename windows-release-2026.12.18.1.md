# Windows 2026.12.18.1

Installer: `downloads/property-list-automation-windows-2026.12.18.1.exe`

SHA-256: `01C19D69950545CEA41ADA50338D94FD521F5DC60CF90888F4F0FC6F1C00CD4E`

[Source and verification](https://github.com/gaku0071-bit/rent-estimate-app/tree/7d88521641f029ed5286f9b05afe1e9f4592646f)

- Resume eligible, recently verified details from the same saved search. A stale
  or nonmatching record is not assumed to be current.
- Send incremental detail responses. On an unverified response revision, load
  the saved snapshot without resending the detail request.
- Show provisional candidates at ten verified work items; block final CSV
  output until details are complete.
- Give Japanese guidance when a detail request is redirected to Realpro login.
  HTTP 200 from the login page is not a successful detail.
- Use the native Windows PowerShell for installer process checks. Refuse an
  update before writes when the acquisition state cannot be safely established.

Verification included the live 1,004-room search, a separate live logout and
reauthenticated four-room resume, isolated login-redirect and ten-item preview
checks, and an actual Sandbox upgrade that preserved the test data and CSVs.
The live logout closed the list tab; the list-stays-open case was tested in
isolation. No private listing data is included in this release.
