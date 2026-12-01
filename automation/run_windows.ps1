param([switch]$RealproValidation)
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$ProjectRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $ProjectRoot

if ($RealproValidation) {
  foreach ($checkPort in 8765..8775) {
    if (Get-NetTCPConnection -LocalPort $checkPort -State Listen -ErrorAction SilentlyContinue) {
      throw 'Close the existing application before starting isolated Realpro validation. No process was stopped.'
    }
  }
}

function Resolve-NodeRuntime {
  $BundledNode = Join-Path $ProjectRoot "runtime\node\node.exe"
  if (Test-Path $BundledNode) {
    return $BundledNode
  }
  $PathNode = Get-Command node -ErrorAction SilentlyContinue
  if ($PathNode) {
    return $PathNode.Source
  }
  throw "Node.js が見つかりません。同梱Node.jsが壊れている可能性があります。インストーラーを再ダウンロードして入れ直してください。"
}

function Resolve-NpmRuntime {
  $BundledNpmCmd = Join-Path $ProjectRoot "runtime\node\npm.cmd"
  if (Test-Path $BundledNpmCmd) {
    return @{ Command = $BundledNpmCmd; Prefix = @() }
  }

  $BundledNpmCli = Join-Path $ProjectRoot "runtime\node\node_modules\npm\bin\npm-cli.js"
  if (Test-Path $BundledNpmCli) {
    return @{ Command = $script:NodeExe; Prefix = @($BundledNpmCli) }
  }

  $PathNpm = Get-Command npm -ErrorAction SilentlyContinue
  if ($PathNpm) {
    return @{ Command = $PathNpm.Source; Prefix = @() }
  }

  throw "npm が見つかりません。同梱Node.jsが壊れている可能性があります。インストーラーを再ダウンロードして入れ直してください。"
}

function Resolve-PythonRuntime {
  $BundledPython = Join-Path $ProjectRoot "runtime\python\python.exe"
  if (Test-Path $BundledPython) {
    return @{ Command = $BundledPython; Prefix = @() }
  }

  if (Get-Command py -ErrorAction SilentlyContinue) {
    & py -3 --version *> $null
    if ($LASTEXITCODE -eq 0) {
      return @{ Command = "py"; Prefix = @("-3") }
    }
  }

  $PathPython = Get-Command python -ErrorAction SilentlyContinue
  if ($PathPython) {
    & $PathPython.Source --version *> $null
    if ($LASTEXITCODE -eq 0) {
      return @{ Command = $PathPython.Source; Prefix = @() }
    }
  }

  throw "Python 3 が見つかりません。同梱Pythonが壊れている可能性があります。インストーラーを再ダウンロードして入れ直してください。"
}

$script:NodeExe = Resolve-NodeRuntime
$NpmRuntime = Resolve-NpmRuntime
$PythonRuntime = Resolve-PythonRuntime
$NpmCommand = $NpmRuntime["Command"]
$PythonCommand = $PythonRuntime["Command"]

$NodeDir = Split-Path $script:NodeExe -Parent
$PythonDir = Split-Path $PythonCommand -Parent
$env:PATH = "$NodeDir;$PythonDir;$env:PATH"
if (@($PythonRuntime["Prefix"]).Count -eq 0) {
  $env:PYTHON = $PythonCommand
} else {
  Remove-Item Env:PYTHON -ErrorAction SilentlyContinue
}

Write-Host "使用するNode.js: $script:NodeExe"
Write-Host "使用するPython: $PythonCommand"

if (-not (Test-Path (Join-Path $ProjectRoot "node_modules\playwright\package.json"))) {
  Write-Host "初回準備として必要な部品をインストールします..."
  $NpmArgs = @($NpmRuntime["Prefix"]) + @("install", "--omit=dev", "--no-audit", "--no-fund")
  & $NpmCommand @NpmArgs
  if ($LASTEXITCODE -ne 0) {
    throw "npm install に失敗しました。"
  }
}

$ChromeCandidates = @(@(
  $(if ($env:PROGRAMFILES) { Join-Path $env:PROGRAMFILES "Google\Chrome\Application\chrome.exe" }),
  $(if (${env:PROGRAMFILES(X86)}) { Join-Path ${env:PROGRAMFILES(X86)} "Google\Chrome\Application\chrome.exe" }),
  $(if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA "Google\Chrome\Application\chrome.exe" })
) | Where-Object { $_ -and (Test-Path $_) })

if (-not $ChromeCandidates.Count) {
  throw "Google Chrome が見つかりません。Chromeをインストールしてください。"
}

$ChromePath = $ChromeCandidates[0]
$ChromeProfile = Join-Path $ProjectRoot "data\chrome-profile-windows"
$ChromeRuntimeFile = Join-Path $ProjectRoot "data\chrome-runtime.json"
New-Item -ItemType Directory -Force -Path $ChromeProfile | Out-Null

# Select the existing dedicated profile explicitly so Chrome cannot stop at
# its profile picker before exposing a page to the connection check.
$ChromeProfileDirectory = "Default"
$ChromeLocalState = Join-Path $ChromeProfile "Local State"
if (Test-Path -LiteralPath $ChromeLocalState) {
  try {
    $profileState = Get-Content -LiteralPath $ChromeLocalState -Raw -Encoding UTF8 | ConvertFrom-Json
    $lastProfile = [string]$profileState.profile.last_used
    if ($lastProfile -match '^(Default|Profile [0-9]+)$' -and
        (Test-Path -LiteralPath (Join-Path $ChromeProfile $lastProfile) -PathType Container)) {
      $ChromeProfileDirectory = $lastProfile
    }
  } catch {
    # Keep the existing Default profile when metadata is unavailable.
  }
}

function Get-ChromeOwnerProcess {
  param([int]$Port)
  $connection = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $connection) { return $null }
  return Get-CimInstance Win32_Process -Filter "ProcessId=$($connection.OwningProcess)" -ErrorAction SilentlyContinue
}

function Test-DedicatedChromeProcess {
  param([int]$Port)
  $process = Get-ChromeOwnerProcess -Port $Port
  if (-not $process -or $process.Name -ne "chrome.exe") { return $false }
  $commandLine = ([string]$process.CommandLine).Replace('"', '').Replace("'", '').ToLowerInvariant()
  if ([string]::IsNullOrWhiteSpace($commandLine)) { return $false }
  $normalizedProfile = ([IO.Path]::GetFullPath($ChromeProfile)).TrimEnd('\').ToLowerInvariant()
  return $commandLine -like "*--user-data-dir=$normalizedProfile*"
}

function Test-ChromeHasPages {
  param([int]$Port)
  try {
    $pages = @(Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/list" -TimeoutSec 2)
    return @($pages | Where-Object { $_.type -eq "page" }).Count -gt 0
  } catch {
    return $false
  }
}

function Find-FreeChromePort {
  # 9223 is reserved for the local Chrome bridge.
  foreach ($Port in @(9222) + @(9224..9242)) {
    if (-not (Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue)) {
      return $Port
    }
  }
  throw "専用Chrome用の接続ポートを確保できませんでした。"
}

function Save-ChromeRuntime {
  param([int]$Port, [int]$ProcessId)
  $runtime = [pscustomobject]@{
    schemaVersion = 1
    pid = $ProcessId
    port = $Port
    cdpUrl = "http://127.0.0.1:$Port"
    profile = ([IO.Path]::GetFullPath($ChromeProfile))
    chromePath = ([IO.Path]::GetFullPath($ChromePath))
    startedAt = (Get-Date).ToUniversalTime().ToString("o")
  }
  $temp = "$ChromeRuntimeFile.tmp"
  $runtime | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $temp -Encoding UTF8
  Move-Item -LiteralPath $temp -Destination $ChromeRuntimeFile -Force
}

$ChromePort = 0
if (Test-Path -LiteralPath $ChromeRuntimeFile) {
  try {
    $savedRuntime = Get-Content -LiteralPath $ChromeRuntimeFile -Raw | ConvertFrom-Json
    if ($savedRuntime.port -and (Test-DedicatedChromeProcess -Port ([int]$savedRuntime.port))) {
      $ChromePort = [int]$savedRuntime.port
    }
  } catch {
    $ChromePort = 0
  }
}
if (-not $ChromePort) {
  foreach ($candidatePort in @(9222) + @(9224..9242)) {
    if (Test-DedicatedChromeProcess -Port $candidatePort) {
      $ChromePort = $candidatePort
      break
    }
  }
}
if (-not $ChromePort) { $ChromePort = Find-FreeChromePort }
$env:CHROME_CDP_URL = "http://127.0.0.1:$ChromePort"

$CdpReady = $false
try {
  Invoke-WebRequest -Uri "$env:CHROME_CDP_URL/json/version" -UseBasicParsing -TimeoutSec 2 | Out-Null
  $CdpReady = (Test-DedicatedChromeProcess -Port $ChromePort) -and (Test-ChromeHasPages -Port $ChromePort)
} catch {
  $CdpReady = $false
}

if (-not $CdpReady) {
  Write-Host "Windows取得用Chromeを起動します。初回はリアプロといい生活へログインしてください。"
  $ChromeArgs = @(
    "--remote-debugging-address=127.0.0.1",
    "--remote-debugging-port=$ChromePort",
    "--user-data-dir=`"$ChromeProfile`"",
    "--profile-directory=`"$ChromeProfileDirectory`"",
    "--no-first-run",
    "--new-window",
    "https://www.realnetpro.com/"
  )
  Start-Process -FilePath $ChromePath -ArgumentList $ChromeArgs
  foreach ($Attempt in 1..15) {
    Start-Sleep -Seconds 1
    try {
      Invoke-WebRequest -Uri "$env:CHROME_CDP_URL/json/version" -UseBasicParsing -TimeoutSec 2 | Out-Null
      $CdpReady = (Test-DedicatedChromeProcess -Port $ChromePort) -and (Test-ChromeHasPages -Port $ChromePort)
      if (-not $CdpReady) { throw "専用Chromeの起動確認に失敗しました。" }
      break
    } catch {
      # Chromeの起動完了を待つ。
    }
  }
}

if (-not $CdpReady) {
  if ((Test-DedicatedChromeProcess -Port $ChromePort) -and -not (Test-ChromeHasPages -Port $ChromePort)) {
    throw "専用Chromeは起動していますが、表示中のページがありません。Chromeを閉じずに、もう一度 START_WINDOWS.bat を実行してください。"
  }
  if (Test-DedicatedChromeProcess -Port $ChromePort) {
    throw "専用Chromeは起動しましたが、接続確認に失敗しました。Chromeを閉じてから、もう一度このファイルを開いてください。"
  }
  throw "Windows取得用Chromeへ接続できませんでした。Chromeを閉じてから、もう一度このファイルを開いてください。"
}
$chromeOwner = Get-ChromeOwnerProcess -Port $ChromePort
Save-ChromeRuntime -Port $ChromePort -ProcessId ([int]$chromeOwner.ProcessId)

function Write-BridgeRecoveryNotice {
  param([string]$State)
  try {
    $file = Join-Path $ProjectRoot 'data\bridge-recovery-notice.json'
    $temporary = "$file.$([guid]::NewGuid().ToString('N')).tmp"
    [pscustomobject]@{ id = [guid]::NewGuid().ToString('N'); state = $State; at = (Get-Date).ToUniversalTime().ToString('o') } |
      ConvertTo-Json | Set-Content -LiteralPath $temporary -Encoding UTF8
    Move-Item -LiteralPath $temporary -Destination $file -Force
  } catch {
    Write-Warning '接続復旧通知を保存できませんでした。'
  }
}

function Stop-StaleOwnedChromeBridge {
  param($Status)
  $listeners = @(Get-NetTCPConnection -State Listen -LocalPort 9223 -ErrorAction Stop)
  $owners = @($listeners.OwningProcess | Select-Object -Unique)
  if ($owners.Count -ne 1 -or @($listeners | Where-Object { $_.LocalAddress -ne '127.0.0.1' }).Count) {
    throw "Chromeブリッジの所有者を確認できないため、自動再起動しません。"
  }
  $ownerId = [int]$owners[0]
  $owner = Get-CimInstance Win32_Process -Filter "ProcessId=$ownerId"
  $bundledNode = Join-Path $ProjectRoot 'runtime\node\node.exe'
  if (-not $owner -or $owner.ExecutablePath -ne $bundledNode -or
      $owner.CommandLine -notmatch '\s"?automation[/\\]chrome_bridge\.mjs"?\s*$' -or
      ($Status -and $Status.PSObject.Properties['pid'] -and $Status.pid -ne $ownerId)) {
    throw "アプリ専用Chromeブリッジと確認できないため、自動再起動しません。"
  }
  $runtimeRoot = (Join-Path $ProjectRoot 'runtime') + '\'
  $otherAppProcesses = @(Get-CimInstance Win32_Process | Where-Object {
    $_.ProcessId -ne $ownerId -and $_.ExecutablePath -and
    $_.ExecutablePath.StartsWith($runtimeRoot, [StringComparison]::OrdinalIgnoreCase)
  })
  if ($otherAppProcesses.Count -or @(Get-NetTCPConnection -State Listen -LocalPort (8765..8775) -ErrorAction SilentlyContinue).Count) {
    throw "アプリが稼働中のためChromeブリッジを再起動しません。取得終了後にアプリを終了し、再度起動してください。"
  }
  $current = Get-CimInstance Win32_Process -Filter "ProcessId=$ownerId"
  if (-not $current -or $current.CreationDate -ne $owner.CreationDate -or $current.ExecutablePath -ne $owner.ExecutablePath) {
    throw "Chromeブリッジのプロセスが変わったため、自動再起動しません。"
  }
  Stop-Process -Id $ownerId -ErrorAction Stop
  Wait-Process -Id $ownerId -Timeout 5 -ErrorAction SilentlyContinue
}

$BridgeReady = $false
$BridgeRecoveryPending = $false
$BridgeStatus = $null
try {
  $BridgeStatus = Invoke-RestMethod -Uri "http://127.0.0.1:9223/identity" -TimeoutSec 2
} catch {
  try { $BridgeStatus = Invoke-RestMethod -Uri "http://127.0.0.1:9223/status" -TimeoutSec 3 } catch {}
}
if (($BridgeStatus -and $BridgeStatus.cdpUrl -ne $env:CHROME_CDP_URL) -or
    (-not $BridgeStatus -and (Get-NetTCPConnection -State Listen -LocalPort 9223 -ErrorAction SilentlyContinue))) {
  Write-BridgeRecoveryNotice -State 'recovering'
  try {
    Stop-StaleOwnedChromeBridge -Status $BridgeStatus
  } catch {
    Write-BridgeRecoveryNotice -State 'failed'
    throw
  }
  $BridgeRecoveryPending = $true
  $BridgeStatus = $null
}
if (-not $BridgeStatus) {
  Write-Host "Chrome接続ブリッジを起動します..."
  $BridgeLog = Join-Path $ProjectRoot "data\chrome-bridge-windows.log"
  $BridgeErrorLog = Join-Path $ProjectRoot "data\chrome-bridge-windows-error.log"
  if (Test-Path -LiteralPath $BridgeErrorLog) {
    Copy-Item -LiteralPath $BridgeErrorLog -Destination "$BridgeErrorLog.previous" -Force
  }
  Start-Process -FilePath $script:NodeExe `
    -ArgumentList @("automation/chrome_bridge.mjs") `
    -WorkingDirectory $ProjectRoot `
    -WindowStyle Hidden `
    -RedirectStandardOutput $BridgeLog `
    -RedirectStandardError $BridgeErrorLog
  foreach ($Attempt in 1..10) {
    Start-Sleep -Seconds 1
    try {
      $BridgeStatus = Invoke-RestMethod -Uri "http://127.0.0.1:9223/status" -TimeoutSec 2
      break
    } catch {
      # 接続ブリッジの起動完了を待つ。
    }
  }
}

$BridgeReady = $BridgeStatus -and $BridgeStatus.ok
if (-not $BridgeReady) {
  if ($BridgeRecoveryPending) { Write-BridgeRecoveryNotice -State 'failed' }
  throw "Chrome接続ブリッジを起動できませんでした。data\chrome-bridge-windows-error.log を確認してください。"
}
if ($BridgeStatus.cdpUrl -ne $env:CHROME_CDP_URL) {
  if ($BridgeRecoveryPending) { Write-BridgeRecoveryNotice -State 'failed' }
  throw "Chrome接続先が一致しません。システムを終了してから起動し直してください。接続中: $($BridgeStatus.cdpUrl) / 必要: $env:CHROME_CDP_URL"
}

try {
  $bridgeReconnect = Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:9223/reconnect" -TimeoutSec 5
  if (-not $bridgeReconnect.ok -or $bridgeReconnect.cdpUrl -ne $env:CHROME_CDP_URL) {
    throw "Chrome接続ブリッジの再接続確認に失敗しました。"
  }
  Write-Host "専用Chromeへ再接続しました。タブ数: $($bridgeReconnect.tabCount)"
} catch {
  if ($BridgeRecoveryPending) { Write-BridgeRecoveryNotice -State 'failed' }
  throw "専用Chromeへの再接続に失敗しました。Chromeを閉じずに、もう一度 START_WINDOWS.bat を実行してください。詳細: $($_.Exception.Message)"
}
if ($BridgeRecoveryPending) { Write-BridgeRecoveryNotice -State 'recovered' }

if ($RealproValidation) {
  # Do not prepare ESeikatsu tabs or navigate to the application's auto-update UI.
  $env:PROPERTY_LIST_REALPRO_VALIDATION = '1'
  $env:OPEN_BROWSER = '0'
  $env:PORT = '8765'
  Write-Host 'ESeikatsu updates are blocked. Live-list adoption requires explicit review and approval.'
  & $script:NodeExe automation/server.mjs
  exit $LASTEXITCODE
}

try {
  $serviceTabsBody = @{
    realproUrl = "https://www.realnetpro.com/"
    eSeikatsuUrl = "https://rent.e-bukken.app/login"
  } | ConvertTo-Json -Compress
  $serviceTabs = Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:9223/prepare" -ContentType "application/json" -Body $serviceTabsBody -TimeoutSec 15
  Write-Host "専用Chromeのリアプロ・いい生活タブを確認しました。新規作成: $($serviceTabs.created -join ', ')"
} catch {
  throw "専用Chromeのリアプロ・いい生活タブ準備に失敗しました。専用Chromeを閉じずに再実行してください。詳細: $($_.Exception.Message)"
}

Write-Host "画面を起動します。8765番が使用中の場合は別ポートを自動で試します。"
foreach ($Port in 8765..8775) {
  try {
    $response = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/api/status" -UseBasicParsing -TimeoutSec 2
    if ($response.StatusCode -eq 200) {
      Write-Host "既に起動しています。ブラウザで画面を開きます。"
      $appUrl = "http://127.0.0.1:$Port/index.html"
      $tabs = Invoke-RestMethod -Uri "http://127.0.0.1:9223/tabs" -TimeoutSec 10
      $existingApp = @($tabs.tabs | Where-Object { [string]$_.url -match '^http://127\.0\.0\.1:\d+/(index\.html)?' }) | Select-Object -First 1
      $blankTab = @($tabs.tabs | Where-Object { [string]$_.url -eq 'chrome://newtab/' }) | Select-Object -First 1
      $targetTab = if ($existingApp) { $existingApp } else { $blankTab }
      if ($targetTab) {
        $navigation = @{ index = [int]$targetTab.index; url = $appUrl } | ConvertTo-Json -Compress
        Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:9223/navigate" -ContentType "application/json" -Body $navigation -TimeoutSec 10 | Out-Null
      } else {
        $navigation = @{ url = $appUrl } | ConvertTo-Json -Compress
        Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:9223/new" -ContentType "application/json" -Body $navigation -TimeoutSec 10 | Out-Null
      }
      exit 0
    }
  } catch {
    # このポートで起動していない場合は次のポートを確認する。
  }
}

$env:OPEN_BROWSER = "1"
& $script:NodeExe automation/server.mjs
