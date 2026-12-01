param([Parameter(Mandatory = $true)][ValidatePattern('^[A-Fa-f0-9]{64}$')][string]$ExpectedHash,
      [string]$PreviewVersion = '2026.12.01.7')
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($env:USERNAME -ne 'WDAGUtilityAccount' -or $PSScriptRoot -ne 'C:\Input') {
  throw 'This test may only run inside the disposable Windows Sandbox.'
}
$work = 'C:\InstallerTest'
$out = 'C:\Results'
$app = Join-Path $env:LOCALAPPDATA 'PropertyListAutomation'
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\PropertyListAutomation'
$report = [ordered]@{ startedAt = (Get-Date).ToUniversalTime().ToString('o'); state = 'running'; results = @() }
New-Item -ItemType Directory -Path $work -Force | Out-Null
Start-Transcript -LiteralPath (Join-Path $out 'installer-tests-transcript.txt') -Force | Out-Null
function Save-Report {
  $report | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath (Join-Path $out 'installer-tests.json') -Encoding UTF8
}
function Check($condition, $message) { if (-not $condition) { throw $message } }
function Record($name, $details) {
  $report.results += [ordered]@{ name = $name; passed = $true; details = $details; at = (Get-Date).ToUniversalTime().ToString('o') }
  Save-Report
}
function Install($name, $timeout = 150, $allowTimeout = $false) {
  $p = Start-Process -FilePath (Join-Path $work $name) -ArgumentList '/S' -WindowStyle Hidden -PassThru
  if (-not $p.WaitForExit($timeout * 1000)) {
    Stop-Process -Id $p.Id -Force
    if ($allowTimeout) { return [pscustomobject]@{ exitCode = $null; timedOut = $true } }
    throw "Installer timeout: $name"
  }
  $p.Refresh()
  return [pscustomobject]@{ exitCode = $p.ExitCode; timedOut = $false }
}
function Version { return (Get-Content -LiteralPath (Join-Path $app 'app-version.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version }
function Core-Hashes {
  $map = @{}
  foreach($relative in @('app-version.json','automation/server.mjs','src/app.js','src/index.html','START_WINDOWS.bat','automation/run_windows.ps1')) {
    $map[$relative] = (Get-FileHash -LiteralPath (Join-Path $app $relative) -Algorithm SHA256).Hash
  }
  return $map
}
function Equal-Hashes($before, $after, $label) {
  foreach($relative in $before.Keys) { Check ($before[$relative] -eq $after[$relative]) "$label changed: $relative" }
}
function Data-Hashes {
  $map = @{}
  foreach($relative in @('data/chrome_capture.json','data/realpro_chunk_cache.json','exports/fixture.csv','outputs/fixture.txt')) {
    $map[$relative] = (Get-FileHash -LiteralPath (Join-Path $app $relative) -Algorithm SHA256).Hash
  }
  return $map
}
function App-Links {
  $shell = New-Object -ComObject WScript.Shell
  $target = Join-Path $app 'START_WINDOWS.bat'
  $desktop = @()
  $menu = @()
  foreach($scope in @('Desktop','Programs')) {
    $folder = [Environment]::GetFolderPath($scope)
    foreach($file in @(Get-ChildItem -LiteralPath $folder -Filter '*.lnk' -Recurse -File)) {
      $shortcut = $shell.CreateShortcut($file.FullName)
      if ($shortcut.TargetPath -eq $target) {
        if ($scope -eq 'Desktop') { $desktop += $file.FullName } else { $menu += $file.FullName }
      }
    }
  }
  Check ($desktop.Count -eq 1 -and $menu.Count -eq 1) 'Launch shortcut count is not one per location.'
  return [pscustomobject]@{ desktop = $desktop; startMenu = $menu; target = $target }
}
function Stop-App {
  foreach($p in @(Get-CimInstance Win32_Process | Where-Object {
    ($_.ExecutablePath -and $_.ExecutablePath.StartsWith((Join-Path $app 'runtime'), [StringComparison]::OrdinalIgnoreCase)) -or
    ($_.Name -in @('powershell.exe','cmd.exe') -and $_.CommandLine -and $_.CommandLine.Contains($app))
  })) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 2
}
function Launch-Shortcut($expected) {
  $links = App-Links
  Start-Process -FilePath $links.desktop[0] -WindowStyle Hidden | Out-Null
  $deadline = (Get-Date).AddSeconds(100)
  $status = $null
  while((Get-Date) -lt $deadline) {
    try {
      $status = Invoke-RestMethod 'http://127.0.0.1:8765/api/status' -TimeoutSec 3
      if ($status.appVersion.version -eq $expected) { break }
    } catch {}
    Start-Sleep -Seconds 2
  }
  Check ($null -ne $status -and $status.appVersion.version -eq $expected) "Shortcut launch did not serve version $expected."
  $deadline = (Get-Date).AddSeconds(25)
  $system = $null
  while((Get-Date) -lt $deadline) {
    try {
      $tabs = Invoke-RestMethod 'http://127.0.0.1:9223/tabs' -TimeoutSec 4
      $system = @($tabs.tabs | Where-Object { $_.url -match '^http://127\.0\.0\.1:8765/' }) | Select-Object -First 1
      if ($system) { break }
    } catch {}
    Start-Sleep -Seconds 1
  }
  Check ($null -ne $system) 'The dedicated Chrome did not show the local application page.'
  $body = @{ id = $system.id; script = '({ready:document.readyState,textLength:document.body.innerText.length})' } | ConvertTo-Json
  $evaluated = Invoke-RestMethod 'http://127.0.0.1:9223/eval' -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 10
  $page = $evaluated.result | ConvertFrom-Json
  Check ($page.ready -eq 'complete' -and $page.textLength -gt 100) 'Application DOM did not render.'
  return [pscustomobject]@{ servedVersion = $status.appVersion.version; requiredFilesAvailable = $status.requiredFilesAvailable; localPageRendered = $true }
}
try {
  Save-Report
  Check (-not (Test-Path -LiteralPath $app)) 'Sandbox application folder is not empty.'
  Check (-not (Test-Path -LiteralPath $key)) 'Sandbox already has an uninstall registration.'
  foreach($name in @('old.exe','new.exe','home-base.exe')) { Copy-Item -LiteralPath (Join-Path 'C:\Input' $name) -Destination (Join-Path $work $name) }
  Check ((Get-FileHash (Join-Path $work 'new.exe')).Hash -eq $ExpectedHash) 'New EXE hash mismatch.'
  Check ((Get-FileHash (Join-Path $work 'old.exe')).Hash -eq 'AF15A0D790589DEB45E91EE2A93EA89B2A579B00FDF40C4490EB378869C042BA') 'Old EXE hash mismatch.'
  Check ((Get-FileHash (Join-Path $work 'home-base.exe')).Hash -eq '778902B2302245501BA451E4FC55F7B98F66B672A7BFA73495FB7DFE85879C83') 'Home baseline EXE hash mismatch.'
  $chrome = Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application'
  & robocopy.exe 'C:\ChromeSource' $chrome /E /NFL /NDL /NJH /NJS | Out-Null
  Check ($LASTEXITCODE -lt 8) 'Could not copy Chrome program files into Sandbox.'
  $fresh = Install 'new.exe'
  Check ($fresh.exitCode -eq 0) 'Fresh install failed.'
  Check ((Version) -eq $PreviewVersion) 'Fresh install version mismatch.'
  $launch = Launch-Shortcut $PreviewVersion
  Record '1-fresh-exe-install-and-shortcut-launch' $launch
  Stop-App
  $uninstaller = Start-Process -FilePath (Join-Path $app 'Uninstall-PropertyListAutomation.exe') -ArgumentList '/S' -PassThru -WindowStyle Hidden
  Check ($uninstaller.WaitForExit(60000)) 'Sandbox uninstall timed out.'
  Start-Sleep -Seconds 3
  $old = Install 'old.exe'
  Check ($old.exitCode -eq 0 -and (Version) -eq '2026.11.22.1') 'Old baseline install failed.'
  $applicationName = (Get-ItemProperty -LiteralPath $key).DisplayName
  $programs = [Environment]::GetFolderPath('Programs')
  $legacy = @((Join-Path $programs 'Property List Automation.lnk'),
    (Join-Path $programs ($applicationName + '.lnk')),
    (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Property List Automation.lnk'),
    (Join-Path $programs 'Property List Automation\Property List Automation.lnk'))
  $linkShell = New-Object -ComObject WScript.Shell
  foreach($legacyPath in $legacy) {
    New-Item -ItemType Directory -Path (Split-Path $legacyPath) -Force | Out-Null
    $shortcut = $linkShell.CreateShortcut($legacyPath)
    $shortcut.TargetPath = Join-Path $app 'START_WINDOWS.bat'
    $shortcut.Save()
  }
  $keepFile = Join-Path (Split-Path $legacy[3]) 'keep-unrelated.txt'
  'Unrelated folder content must survive migration.' | Set-Content -LiteralPath $keepFile -Encoding UTF8
  foreach($relative in @('data/chrome_capture.json','data/realpro_chunk_cache.json','exports/fixture.csv','outputs/fixture.txt')) {
    $destination = Join-Path $app $relative
    New-Item -ItemType Directory -Path (Split-Path $destination) -Force | Out-Null
    if ($relative.EndsWith('.json')) {
      '{"meta":{"fixture":true},"realpro":{"rooms":[],"pageCaptures":[]},"eSeikatsu":{"rooms":[]}}' | Set-Content -LiteralPath $destination -Encoding UTF8
    } else { "protected-fixture:$relative" | Set-Content -LiteralPath $destination -Encoding UTF8 }
  }
  $dataHashes = Data-Hashes
  $oldCore = Core-Hashes
  Copy-Item -LiteralPath 'C:\Input\capture_fixture.py' -Destination (Join-Path $app 'automation\capture_fixture.py')
  $busy = Start-Process -FilePath (Join-Path $app 'runtime\python\python.exe') -ArgumentList ('"' + (Join-Path $app 'automation\capture_fixture.py') + '"') -PassThru -WindowStyle Hidden
  Start-Sleep -Seconds 2
  try { $blocked = Install 'new.exe' } finally { Stop-Process -Id $busy.Id -Force -ErrorAction SilentlyContinue }
  Check ($blocked.exitCode -eq 20) 'Busy acquisition was not rejected with exit code 20.'
  Equal-Hashes $oldCore (Core-Hashes) 'Busy update application'
  Equal-Hashes $dataHashes (Data-Hashes) 'Busy update data'
  Check ((Get-ItemProperty -LiteralPath $key).DisplayVersion -eq '2026.11.22.1') 'Busy update changed registry version.'
  Record '3a-real-exe-busy-preflight-rejection' @{ exitCode = $blocked.exitCode; appHashesUnchanged = $true; dataHashesUnchanged = $true; acquisition = 'isolated long-running bundled Python fixture, not live collection' }
  $upgraded = Install 'new.exe'
  Check ($upgraded.exitCode -eq 0 -and (Version) -eq $PreviewVersion) 'Actual EXE upgrade failed.'
  Equal-Hashes $dataHashes (Data-Hashes) 'EXE upgrade data'
  $launch = Launch-Shortcut $PreviewVersion
  Record '2-old-to-new-exe-upgrade-and-data-preservation' @{ oldVersion = '2026.11.22.1'; newVersion = $PreviewVersion; dataHashes = $dataHashes; launch = $launch }
  $links = App-Links
  foreach($legacyPath in $legacy) { Check (-not (Test-Path -LiteralPath $legacyPath)) 'Matching legacy shortcut survived the upgrade.' }
  $migrationBackups = @(Get-ChildItem -LiteralPath (Join-Path $app 'backups') -Directory -Filter 'shortcut-migration-*')
  $backedUpLinks = @($migrationBackups | ForEach-Object { Get-ChildItem -LiteralPath $_.FullName -File -Filter '*.lnk' })
  Check ($backedUpLinks.Count -eq 4) 'Legacy shortcuts were not all backed up before removal.'
  Check (@($backedUpLinks.FullName | Select-Object -Unique).Count -eq 4) 'Legacy link backups collided.'
  foreach($folder in $migrationBackups) {
    $entries = Get-Content -LiteralPath (Join-Path $folder.FullName 'migration.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach($entry in $entries) {
      Check ((Get-FileHash -LiteralPath $entry.backup).Hash -eq $entry.sha256) 'A legacy backup was overwritten by another matching link.'
    }
  }
  Check (Test-Path -LiteralPath $keepFile) 'Unrelated content in the English group was removed.'
  Check ((Get-ItemProperty -LiteralPath $key).DisplayVersion -eq $PreviewVersion) 'Uninstall version not updated.'
  Record '4-single-shortcut-per-location' $links
  Stop-App
  $unrelated = $linkShell.CreateShortcut($legacy[0])
  $unrelated.TargetPath = Join-Path $env:WINDIR 'System32\notepad.exe'
  $unrelated.Save()
  $repeatInstall = Install 'new.exe'
  Check ($repeatInstall.exitCode -eq 0) 'Same-version reinstall failed.'
  Check ((Test-Path -LiteralPath $legacy[0]) -and $linkShell.CreateShortcut($legacy[0]).TargetPath -eq $unrelated.TargetPath) 'A nonmatching user shortcut was removed.'
  Equal-Hashes $dataHashes (Data-Hashes) 'Same-version install data'
  Record '4b-matching-legacy-backup-and-nonmatching-shortcut-preservation' @{ backedUpLegacyLinks = $backedUpLinks.Count; nonmatchingShortcutPreserved = $true }
  $homeBase = Install 'home-base.exe'
  Check ($homeBase.exitCode -eq 0 -and (Version) -eq '2026.12.01.6') 'Could not reproduce the home-PC .6 baseline.'
  $homeLegacy = $linkShell.CreateShortcut($legacy[3])
  $homeLegacy.TargetPath = Join-Path $app 'START_WINDOWS.bat'
  $homeLegacy.Arguments = ''
  $homeLegacy.Save()
  $beforeMenuCount = 0
  foreach($file in @(Get-ChildItem -LiteralPath $programs -Recurse -File -Filter '*.lnk')) {
    if ($linkShell.CreateShortcut($file.FullName).TargetPath -eq (Join-Path $app 'START_WINDOWS.bat')) { $beforeMenuCount += 1 }
  }
  Check ($beforeMenuCount -eq 2) 'The exact home-PC two-link condition was not reproduced.'
  $homeUpgrade = Install 'new.exe'
  Check ($homeUpgrade.exitCode -eq 0 -and (Version) -eq $PreviewVersion) 'Home .6-to-preview EXE upgrade failed.'
  $homeLinks = App-Links
  Check (-not (Test-Path -LiteralPath $legacy[3])) 'The observed nested English link survived.'
  Check (Test-Path -LiteralPath $keepFile) 'English group contents were recursively removed.'
  Equal-Hashes $dataHashes (Data-Hashes) 'Home baseline upgrade data'
  Record '4c-home-exact-nested-English-group' @{ baselineVersion = '2026.12.01.6'; beforeStartMenuLinks = $beforeMenuCount; afterStartMenuLinks = $homeLinks.startMenu.Count; legacyLinkRemoved = $true; unrelatedFolderContentsPreserved = $true; dataHashesUnchanged = $true }
  foreach($mode in @('other-target','custom-arguments')) {
    $protectedLink = $linkShell.CreateShortcut($legacy[3])
    $protectedLink.TargetPath = if($mode -eq 'other-target') { Join-Path $env:WINDIR 'System32\notepad.exe' } else { Join-Path $app 'START_WINDOWS.bat' }
    $protectedLink.Arguments = if($mode -eq 'custom-arguments') { '--keep-fixture' } else { '' }
    $protectedLink.Save()
    $repeatInstall = Install 'new.exe'
    Check ($repeatInstall.exitCode -eq 0) 'Protected-link repeat install failed.'
    Check (Test-Path -LiteralPath $legacy[3]) 'A protected nested link was removed.'
    $afterLink = $linkShell.CreateShortcut($legacy[3])
    Check ($afterLink.TargetPath -eq $protectedLink.TargetPath -and $afterLink.Arguments -eq $protectedLink.Arguments) 'A protected nested link was changed.'
    Remove-Item -LiteralPath $legacy[3]
  }
  Equal-Hashes $dataHashes (Data-Hashes) 'Nested protected-link test data'
  Record '4d-nested-other-target-and-custom-arguments-preserved' @{ passed = $true }
  $restored = Install 'old.exe'
  Check ($restored.exitCode -eq 0) 'Could not establish old version for failure injection.'
  Equal-Hashes $oldCore (Core-Hashes) 'Old baseline before failure'
  $lock = [IO.File]::Open((Join-Path $app 'src\app.js'), [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
  try { $failed = Install 'new.exe' 45 $true } finally { $lock.Dispose() }
  $afterFailure = Core-Hashes
  $changed = @($oldCore.Keys | Where-Object { $oldCore[$_] -ne $afterFailure[$_] })
  Check ($failed.timedOut -or $failed.exitCode -ne 0) 'Injected write lock did not fail the real installer.'
  Check (-not $failed.timedOut -and $failed.exitCode -eq 21) 'Copy failure must promptly return code 21.'
  Check ((Get-ItemProperty -LiteralPath $key).DisplayVersion -eq '2026.11.22.1') 'Copy failure registered a new version.'
  Check ($changed.Count -gt 0) 'No partial application write was observed; rollback path remains unverified.'
  Equal-Hashes $dataHashes (Data-Hashes) 'Failed EXE update data'
  $restored = Install 'old.exe'
  Check ($restored.exitCode -eq 0) 'Recovery using the old EXE failed.'
  Equal-Hashes $oldCore (Core-Hashes) 'Recovered old application'
  Equal-Hashes $dataHashes (Data-Hashes) 'Recovered data'
  Check ((Get-ItemProperty -LiteralPath $key).DisplayVersion -eq '2026.11.22.1') 'Recovery did not restore old registry version.'
  $launch = Launch-Shortcut '2026.11.22.1'
  Record '3b-write-failure-and-explicit-old-exe-recovery' @{ injection = 'exclusive writer denial on src/app.js'; installer = $failed; partiallyChangedFiles = $changed; oldCoreHashesRestored = $true; dataHashesUnchanged = $true; recoveryMode = 'explicit reinstall of saved old EXE, not automatic rollback'; launch = $launch }
  $report.state = 'passed'
} catch {
  $report.state = 'failed'
  $report.error = $_.Exception.Message
  $report.stack = $_.ScriptStackTrace
} finally {
  $report.finishedAt = (Get-Date).ToUniversalTime().ToString('o')
  Save-Report
  Stop-Transcript | Out-Null
}
