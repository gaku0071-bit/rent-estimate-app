param(
  [Parameter(Mandatory = $true)][string]$InstallRoot,
  [Parameter(Mandatory = $true)][string]$ApplicationName,
  [switch]$CheckOnly
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
function Get-ShortcutHash([string]$LiteralPath) {
  $stream = $null
  $sha = $null
  try {
    $stream = [IO.File]::OpenRead($LiteralPath)
    $sha = [Security.Cryptography.SHA256]::Create()
    return [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '')
  } finally {
    if ($sha) { $sha.Dispose() }
    if ($stream) { $stream.Dispose() }
  }
}
try {
  if ([IO.Path]::GetFileName($ApplicationName) -ne $ApplicationName) { throw 'Invalid application name.' }
  $root = [IO.Path]::GetFullPath($InstallRoot)
  $target = Join-Path $root 'START_WINDOWS.bat'
  if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { throw 'Installed launcher is missing.' }
  $programs = [Environment]::GetFolderPath('Programs')
  $desktop = [Environment]::GetFolderPath('Desktop')
  $candidates = @(
    @{ Scope = 'programs'; Path = (Join-Path $programs 'Property List Automation.lnk') },
    @{ Scope = 'programs-legacy-group'; Path = (Join-Path $programs 'Property List Automation\Property List Automation.lnk'); GuardParent = $true },
    @{ Scope = 'programs'; Path = (Join-Path $programs ($ApplicationName + '.lnk')) },
    @{ Scope = 'desktop'; Path = (Join-Path $desktop 'Property List Automation.lnk') }
  )
  $shell = New-Object -ComObject WScript.Shell
  $matches = @()
  foreach ($candidate in $candidates) {
    if (-not (Test-Path -LiteralPath $candidate.Path -PathType Leaf)) { continue }
    if ($candidate.ContainsKey('GuardParent') -and
        ((Get-Item -LiteralPath (Split-Path $candidate.Path)).Attributes -band [IO.FileAttributes]::ReparsePoint)) { continue }
    $file = Get-Item -LiteralPath $candidate.Path
    if ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) { continue }
    $link = $shell.CreateShortcut($candidate.Path)
    if (-not $link.TargetPath -or -not [string]::IsNullOrWhiteSpace($link.Arguments)) { continue }
    if ([IO.Path]::GetFullPath($link.TargetPath) -ne $target) { continue }
    $matches += $candidate
  }
  if ($CheckOnly -or -not $matches.Count) {
    Write-Output ('Matching legacy shortcuts: ' + $matches.Count)
    exit 0
  }
  $backup = Join-Path $root ('backups\shortcut-migration-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $backup | Out-Null
  $records = @()
  foreach ($candidate in $matches) {
    $saved = Join-Path $backup ($candidate.Scope + '--' + [IO.Path]::GetFileName($candidate.Path))
    Copy-Item -LiteralPath $candidate.Path -Destination $saved
    $hash = Get-ShortcutHash $candidate.Path
    if ((Get-ShortcutHash $saved) -ne $hash) { throw 'Shortcut backup hash mismatch.' }
    $records += [ordered]@{ original = $candidate.Path; backup = $saved; sha256 = $hash }
    $records | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $backup 'migration.json') -Encoding UTF8
    Remove-Item -LiteralPath $candidate.Path -ErrorAction Stop
  }
  Write-Output ('Backed up and removed matching legacy shortcuts: ' + $records.Count)
  exit 0
} catch {
  Write-Output $_.Exception.Message
  exit 21
}
