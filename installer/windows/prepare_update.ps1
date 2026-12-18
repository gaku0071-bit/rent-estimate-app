param(
  [Parameter(Mandatory = $true)][string]$InstallRoot,
  [switch]$CheckOnly
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Get-AppProcesses($Root) {
  $runtime = [IO.Path]::GetFullPath((Join-Path $Root 'runtime')).TrimEnd('\') + '\'
  try {
    $processes = @(Get-CimInstance Win32_Process)
  } catch {
    if ($_.FullyQualifiedErrorId -notlike 'HRESULT 0x80070005,*') { throw }
    # Without command lines, never stop a process. Proceed only if paths rule out
    # every process that could be using the bundled runtime.
    foreach ($process in (Get-Process | Where-Object { $_.ProcessName -in @('node', 'python') })) {
      $executable = $process.Path
      if (-not $executable -or $executable.StartsWith($runtime, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Cannot confirm the app is closed without Windows process details. Close the app before updating. No process was stopped.'
      }
    }
    return @()
  }
  return @($processes | Where-Object {
    $_.ExecutablePath -and
    $_.ExecutablePath.StartsWith($runtime, [StringComparison]::OrdinalIgnoreCase) -and
    $_.Name -in @('node.exe', 'python.exe') -and
    $_.CommandLine -match 'automation[\\/](server\.mjs|chrome_bridge\.mjs|capture[^\s"'']*\.py)'
  })
}

try {
  $root = [IO.Path]::GetFullPath($InstallRoot)
  if (-not (Test-Path -LiteralPath $root -PathType Container)) { exit 0 }
  $adoptionJournal = Join-Path $root 'data\realpro-adoption-transaction.json'
  if (Test-Path -LiteralPath $adoptionJournal) {
    $transaction = Get-Content -LiteralPath $adoptionJournal -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($transaction.state -notin @('committed', 'rolled-back')) {
      throw 'Pending list adoption requires recovery before updating. No process was stopped.'
    }
  }
  $processes = @(Get-AppProcesses $root)
  foreach ($process in $processes) {
    if ($process.Name -eq 'python.exe') { throw 'Acquisition is active. Stop it in the app before updating.' }
    if ($process.CommandLine -notmatch 'automation[\\/]server\.mjs') { continue }
    $listeners = @(Get-NetTCPConnection -State Listen -OwningProcess $process.ProcessId -ErrorAction SilentlyContinue |
      Where-Object { $_.LocalAddress -in @('127.0.0.1', '0.0.0.0', '::', '::1') })
    $checked = $false
    foreach ($listener in $listeners) {
      try {
        $progress = Invoke-RestMethod -Uri ('http://127.0.0.1:' + $listener.LocalPort + '/api/capture-progress') -TimeoutSec 5
      } catch { continue }
      if (-not $progress.PSObject.Properties['status']) { continue }
      if ($progress.status -in @('running', 'stopping', 'starting')) {
        throw 'Acquisition is active. Stop it in the app before updating.'
      }
      $checked = $true
      break
    }
    if (-not $checked) { throw 'Cannot confirm app state. Close the app before updating.' }
  }
  if ($CheckOnly) {
    Write-Output ('Update preflight OK; app processes: ' + $processes.Count)
    exit 0
  }
  foreach ($process in $processes) {
    $current = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $process.ProcessId)
    if (-not $current) { continue }
    if ($current.CreationDate -ne $process.CreationDate -or $current.ExecutablePath -ne $process.ExecutablePath) {
      throw 'App process changed during update. Retry after closing the app.'
    }
    Stop-Process -Id $process.ProcessId -ErrorAction Stop
    Wait-Process -Id $process.ProcessId -Timeout 10 -ErrorAction SilentlyContinue
  }
  if (@(Get-AppProcesses $root).Count) { throw 'App processes are still running. Close the app before updating.' }
  Write-Output 'Update preflight OK; app runtime files released.'
  exit 0
} catch {
  Write-Output $_.Exception.Message
  exit 20
}
