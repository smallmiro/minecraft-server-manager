#requires -Version 5.1
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$windows = Get-CimInstance Win32_OperatingSystem
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
if ($env:GITHUB_ACTIONS -cne 'true' -or $windows.ProductType -eq 1 -or
    !([Security.Principal.WindowsPrincipal]::new($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Use the disposable elevated Windows Server runner.'
}

$root = Join-Path $env:RUNNER_TEMP 'mcctl-public-npm'
$archive = Join-Path $env:RUNNER_TEMP 'mcctl-wsl-3.3.1.tgz'
$utf8 = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = $utf8
$integrity = 'sha512-+gV3uRZcWsc/PdBECYywkt+mNVksvpO4+kVI7F7yJBPtLV0C0TQJH3QL1fn/gAoOquPyQJyPEVuiDlj6kV6nWw=='
$download = 'https://registry.npmjs.org/@minecraft-docker/mcctl-wsl/-/mcctl-wsl-3.3.1.tgz'
Invoke-WebRequest -Uri $download -UseBasicParsing -OutFile $archive
$bytes = [byte[]]@((Get-FileHash -LiteralPath $archive -Algorithm SHA512).Hash -split '(?<=\G..)(?!$)' |
    ForEach-Object { [Convert]::ToByte($_,16) })
if (('sha512-' + [Convert]::ToBase64String($bytes)) -cne $integrity) { throw 'Published package digest mismatch.' }
& npm.cmd install --global --prefix $root --no-audit --no-fund --ignore-scripts $archive
if ($LASTEXITCODE -ne 0) { throw 'Could not install the public Windows package.' }
$package = Join-Path $root 'node_modules/@minecraft-docker/mcctl-wsl'
$installer = Join-Path $package 'installer'
$version = & (Join-Path $root 'mcctl-wsl.cmd') --version
if ($LASTEXITCODE -ne 0 -or $version -cne '3.3.1') { throw 'Unexpected public npm launcher version.' }
Write-Host 'Pinned public npm package verified and installed.'

$moduleUrl = ([uri](Join-Path $package 'src/messages.mjs')).AbsoluteUri
$catalog = & node.exe --input-type=module -e "import { catalogs } from '$moduleUrl'; console.log(JSON.stringify(catalogs.ja))"
if ($LASTEXITCODE -ne 0) { throw 'Could not load the released Clack catalog.' }
[IO.File]::WriteAllText((Join-Path $root 'messages.json'),$catalog,$utf8)

foreach ($file in 'lib/Engine.ps1','steps/Windows.ps1','steps/Distro.ps1','steps/Network.ps1') {
    . (Join-Path $installer $file)
}
$stateDir = Join-Path $env:LOCALAPPDATA 'mcctl/installer'
$state = Join-Path $stateDir 'state.json'
$lxx = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Lxss'
if ((Test-Path -LiteralPath $stateDir) -or (Get-MachineState) -or
    (Get-ChildItem -LiteralPath $lxx -ErrorAction SilentlyContinue | Where-Object { $_.GetValue('DistributionName') }) -or
    (Get-NetTCPConnection -State Listen -LocalPort 5000,5001,25565 -ErrorAction SilentlyContinue)) {
    throw 'The Windows runner is not clean.'
}

# Limit the test-only changes to two Windows Server host eligibility checks.
$backend = Join-Path $installer 'steps/Windows.ps1'
$source = [IO.File]::ReadAllText($backend)
$clientOnly = ' -or $os.ProductType -ne 1'
$requireUnelevated = 'if ((New-Object Security.Principal.WindowsPrincipal($identity)).IsInRole($admins))'
foreach ($clause in $clientOnly,$requireUnelevated) {
    if ([regex]::Matches($source,[regex]::Escape($clause)).Count -ne 1) { throw 'Host eligibility check changed.' }
}
$source = $source.Replace($clientOnly,'').Replace($requireUnelevated,'if ($false)')
[IO.File]::WriteAllText($backend,$source,$utf8)

# The Clack spinner owns the console during the Windows PowerShell web transfer.
# Suppress only the native web progress stream for this diagnostic comparison.
$distroBackend = Join-Path $installer 'steps/Distro.ps1'
$distroSource = [IO.File]::ReadAllText($distroBackend)
$importHeader = 'function Import-McctlDistribution($Context) {'
if ([regex]::Matches($distroSource,[regex]::Escape($importHeader)).Count -ne 1) {
    throw 'Distribution import entry point changed.'
}
$importHeaderWithProgress = $importHeader + [Environment]::NewLine + '    $ProgressPreference = ''SilentlyContinue'''
[IO.File]::WriteAllText($distroBackend,$distroSource.Replace($importHeader,$importHeaderWithProgress),$utf8)

$receipt = Join-Path $root 'run-proof.json'
$report = [ordered]@{
    Platform=$windows.Caption; NpmVersion=$version; NpmIntegrity=$integrity
    Windows11AndUnelevatedGatesSubstituted=$true
    NativeRootfsWebProgressSuppressed=$true
    DedicatedWsl2=$false; WindowsReady=$false; SavedJapaneseLocale=$false; CustomLinuxUser=$false
    LinuxDpapiCredential=$false; ResumeSecretRemoved=$false; CleanedUp=$false
    PersistedSteps=@(); LastInstallerEvents=@(); MachineReadyBeforeCleanup=$false
}
$settings = Join-Path $env:USERPROFILE '.wslconfig'
$previousSettings = if ([IO.File]::Exists($settings)) { ,([IO.File]::ReadAllBytes($settings)) }
$ctx = $null
try {
    [IO.File]::WriteAllLines($settings,[string[]]@('[wsl2]','networkingMode=nat'))
    Invoke-Wsl @('--shutdown') | Out-Null
    Write-Host 'Clean fixture confirmed. Starting the public Clack terminal.'
    & python.exe -X utf8 (Join-Path $PSScriptRoot 'ms18-public-npm-install.py') $root
    if ($LASTEXITCODE -ne 0) { throw 'The public npm setup failed its interactive check.' }
    $ctx = New-InstallContext $stateDir $installer @{ Resume=$true }
    $registered = Find-Distribution 'minecraft-os'
    $machine = Get-MachineState
    $report.DedicatedWsl2 = $registered -and $registered.Version -eq 2 -and $registered.Id -ceq $ctx.State.DistroId
    $report.WindowsReady = $machine -and $machine.Ready -and $machine.DistroId -ceq $registered.Id -and $ctx.State.Completed -contains 'System'
    $report.SavedJapaneseLocale = $ctx.State.Locale -ceq 'ja'
    $report.CustomLinuxUser = $ctx.State.LinuxUser -ceq 'clackfixture'
    $report.LinuxDpapiCredential = (Read-LinuxCredential $ctx) -is [pscredential]
    $report.ResumeSecretRemoved = !(Test-Path -LiteralPath (Join-Path $stateDir 'resume.clixml'))
    foreach ($test in 'DedicatedWsl2','WindowsReady','SavedJapaneseLocale','CustomLinuxUser','LinuxDpapiCredential','ResumeSecretRemoved') {
        if (!$report[$test]) { throw "Failed to verify $test." }
    }
} finally {
    try {
        if (!$ctx -and (Test-Path -LiteralPath $state)) {
            $ctx = New-InstallContext $stateDir $installer @{ Resume=$true }
        }
        $registered = Find-Distribution 'minecraft-os'
        if ($ctx) {
            $report.PersistedSteps = @($ctx.State.Completed | Where-Object {
                $_ -cmatch '^(Preflight|WSL|Distribution|Provision|Services|Verify|System)$'
            })
        }
        $machine = Get-MachineState
        $report.MachineReadyBeforeCleanup = $machine -and $machine.Ready
        $log = Join-Path $stateDir 'install.log'
        if (Test-Path -LiteralPath $log -PathType Leaf) {
            $events = Get-Content -LiteralPath $log -Tail 40 | ForEach-Object {
                if ($_ -cmatch '^[^ ]+ ((?:Running|Installing|Done|Verified|Reused|Stopped|Failed): [a-zA-Z0-9-]{1,40})$') {
                    $Matches[1]
                }
            }
            $report.LastInstallerEvents = @($events)
        }
        if ($registered -and $ctx -and $registered.Id -ceq $ctx.State.DistroId) {
            if ($machine) {
                & (Join-Path $root 'mcctl-wsl.cmd') uninstall --keep-distro --locale ja
                if ($LASTEXITCODE -ne 0) { throw 'Could not remove disposable Windows integration.' }
            }
            Invoke-Wsl @('--unregister','minecraft-os') | Out-Null
        }
        $report.CleanedUp = !(Find-Distribution 'minecraft-os') -and !(Get-MachineState)
    } finally {
        if ($null -ne $previousSettings) { [IO.File]::WriteAllBytes($settings,$previousSettings) }
        else { [IO.File]::Delete($settings) }
        [IO.File]::WriteAllText($receipt,($report | ConvertTo-Json),$utf8)
    }
}
if (!$report.CleanedUp) { throw 'Disposable Windows installation remains.' }
