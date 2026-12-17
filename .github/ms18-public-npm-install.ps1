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
[IO.Directory]::CreateDirectory($root) | Out-Null
    $archive = Join-Path $root 'minecraft-docker-mcctl-wsl-3.4.0.tgz'
    Push-Location (Join-Path $env:GITHUB_WORKSPACE 'platform/services/windows-installer')
    try {
        & npm.cmd pack --pack-destination $root --silent | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'Candidate pack failed.' }
    } finally { Pop-Location }
$utf8 = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = $utf8
$integrity=(Get-FileHash $archive).Hash
$artifact=$env:GITHUB_SHA
& npm.cmd install --global --prefix $root --no-audit --no-fund --ignore-scripts $archive
if ($LASTEXITCODE -ne 0) { throw 'Could not install the published Windows package.' }
$package = Join-Path $root 'node_modules/@minecraft-docker/mcctl-wsl'
$installer = Join-Path $package 'installer'
$version = & (Join-Path $root 'mcctl-wsl.cmd') --version
if ($LASTEXITCODE -ne 0 -or $version -cne '3.4.0') { throw 'Unexpected candidate npm launcher version.' }
Write-Host 'Candidate npm package verified and installed.'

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

# RunAs opens a separate console. Capture only categories from failures in the
# disposable copy so its errors survive cleanup without retaining user input.
$admin = Join-Path $installer 'lib/Admin.ps1'
$adminSource = [IO.File]::ReadAllText($admin)
$anchor = '$ErrorActionPreference = ''Stop'''
if ([regex]::Matches($adminSource,[regex]::Escape($anchor)).Count -ne 1) { throw 'Admin error handling changed.' }
$capture = @'
trap {
    $reason = switch -Regex ($_.Exception.Message) {
        '^Windows LAN integration verification failed\.$' { 'lan-verification'; break }
        '^Windows integration verification failed\.$' { 'integration-verification'; break }
        '^Cannot confirm the WSL NAT network\.' { 'nat-unconfirmed'; break }
        '^The verified WSL NAT address is missing or out of date\.' { 'nat-address-changed'; break }
        '^The LAN address is no longer assigned to this computer\.' { 'lan-address-changed'; break }
        'subnet|network profile' { 'network-profile'; break }
        'Test-LoginJob|ScheduledTask|Task Scheduler' { 'scheduled-task'; break }
        '^Installer session cancelled' { 'installer-session'; break }
        'Access is denied|액세스가 거부' { 'access-denied'; break }
        default { 'other' }
    }
    $summary = [ordered]@{
        Action=$Action; Reason=$reason; Type=$_.Exception.GetType().Name
        Source=[IO.Path]::GetFileName($_.InvocationInfo.ScriptName)
        Line=$_.InvocationInfo.ScriptLineNumber
    }
    [IO.File]::WriteAllText((Join-Path $PSScriptRoot 'ms18-admin-failure.json'),
        ($summary | ConvertTo-Json -Compress),[Text.UTF8Encoding]::new($false))
    break
}
'@
[IO.File]::WriteAllText($admin,$adminSource.Replace($anchor,($anchor + [Environment]::NewLine + $capture)),$utf8)

$entrypoint = Join-Path $installer 'install.ps1'
$installSource = [IO.File]::ReadAllText($entrypoint)
$outerAnchor = '    $failure = Get-TerminalInstallFailure $context $code $_.Exception.Message'
if ([regex]::Matches($installSource,[regex]::Escape($outerAnchor)).Count -ne 1) { throw 'Installer error handling changed.' }
$captureOuter = @'
    $provisionError = $_
    $adminExitCode = $null
    if ($provisionError.Exception.Message -match '^Windows integration failed \(exit (-?\d+)\)\.') {
        $adminExitCode = [int]$Matches[1]
    }
    $summary = [ordered]@{
        Component=$failure.Component; Code=$failure.Code; Phase=$failure.Phase; NativeExit=$failure.NativeExit; AdminExitCode=$adminExitCode
        Type=$provisionError.Exception.GetType().Name
        Source=[IO.Path]::GetFileName($provisionError.InvocationInfo.ScriptName)
        Line=$provisionError.InvocationInfo.ScriptLineNumber
    }
    [IO.File]::WriteAllText((Join-Path $PSScriptRoot 'ms18-installer-failure.json'),
        ($summary | ConvertTo-Json -Compress),[Text.UTF8Encoding]::new($false))
'@
[IO.File]::WriteAllText($entrypoint,
    $installSource.Replace($outerAnchor,($outerAnchor + [Environment]::NewLine + $captureOuter)),$utf8)

# Compare the already elevated runner's child without an additional RunAs
# shell transition. Never retain stderr or publish command argument values.
$integration = Join-Path $installer 'steps/Integration.ps1'
$code = [IO.File]::ReadAllText($integration)
$code = $code.Replace('-Verb RunAs -PassThru', '-WindowStyle Hidden -RedirectStandardError (Join-Path $env:RUNNER_TEMP "ms18-admin-test-stderr.txt") -PassThru')
[IO.File]::WriteAllText($integration,$code,$utf8)
$receipt = Join-Path $root 'run-proof.json'
$report = [ordered]@{
    Platform=$windows.Caption; NpmVersion=$version; NpmIntegrity=$integrity
    CandidateCommit=$artifact
    Windows11AndUnelevatedGatesSubstituted=$true
    DedicatedWsl2=$false; WindowsReady=$false; SavedJapaneseLocale=$false; CustomLinuxUser=$false
    Ubuntu26Lts=$false; GuestCliVersionMatches=$false; DockerAndComposeAsLinuxUser=$false
    LinuxDpapiCredential=$false; ResumeSecretRemoved=$false; CleanedUp=$false
    PersistedSteps=@(); LastInstallerEvents=@(); MachineReadyBeforeCleanup=$false
    AdminFailure=$null; InstallerFailure=$null; GuestNatVerifiedAfterFailure=$null
}
[IO.File]::WriteAllText($receipt,($report | ConvertTo-Json),$utf8)
$settings = Join-Path $env:USERPROFILE '.wslconfig'
$previousSettings = if ([IO.File]::Exists($settings)) { ,([IO.File]::ReadAllBytes($settings)) }
$ctx = $null
try {
    [IO.File]::WriteAllLines($settings,[string[]]@('[wsl2]','networkingMode=nat'))
    Invoke-Wsl @('--shutdown') | Out-Null
    Write-Host 'Clean fixture confirmed. Starting the public Clack terminal.'
    & python.exe -X utf8 (Join-Path $PSScriptRoot 'ms18-public-npm-install.py') $root
    if ($LASTEXITCODE -ne 0) { throw 'The candidate npm setup failed its interactive check.' }
    $ctx = New-InstallContext $stateDir $installer @{ Resume=$true }
    $registered = Find-Distribution 'minecraft-os'
    $machine = Get-MachineState
    $report.DedicatedWsl2 = $registered -and $registered.Version -eq 2 -and $registered.Id -ceq $ctx.State.DistroId
    $report.WindowsReady = $machine -and $machine.Ready -and $machine.DistroId -ceq $registered.Id -and $ctx.State.Completed -contains 'System'
    $report.SavedJapaneseLocale = $ctx.State.Locale -ceq 'ja'
    $report.CustomLinuxUser = $ctx.State.LinuxUser -ceq 'clackfixture'
    $osRelease = Invoke-Linux $ctx @('cat','/etc/os-release')
    $report.Ubuntu26Lts = $osRelease -match '(?m)^ID=ubuntu\r?$' -and $osRelease -match '(?m)^VERSION_ID="26\.04"\r?$'
    $guestVersion = Invoke-Linux $ctx @('mcctl','--version')
    $report.GuestCliVersionMatches = $guestVersion -ceq "mcctl version $version"
    $groups = (Invoke-Linux $ctx @('id','-nG')) -split '\s+'
    $docker = Invoke-Linux $ctx @('docker','info','--format','{{.ServerVersion}}') -AllowFailure
    $compose = Invoke-Linux $ctx @('docker','compose','version') -AllowFailure
    $report.DockerAndComposeAsLinuxUser = $groups -contains 'docker' -and $docker.ExitCode -eq 0 -and
        $compose.ExitCode -eq 0 -and $compose.Output -match '^Docker Compose version '
    $report.LinuxDpapiCredential = (Read-LinuxCredential $ctx) -is [pscredential]
    $report.ResumeSecretRemoved = !(Test-Path -LiteralPath (Join-Path $stateDir 'resume.clixml'))
    foreach ($test in 'DedicatedWsl2','WindowsReady','SavedJapaneseLocale','CustomLinuxUser','Ubuntu26Lts',
        'GuestCliVersionMatches','DockerAndComposeAsLinuxUser','LinuxDpapiCredential','ResumeSecretRemoved') {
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
        $adminFailure = Join-Path $installer 'lib/ms18-admin-failure.json'
        if (Test-Path -LiteralPath $adminFailure -PathType Leaf) {
            $report.AdminFailure = Get-Content -LiteralPath $adminFailure -Raw -Encoding UTF8 | ConvertFrom-Json
        }
        $installerFailure = Join-Path $installer 'ms18-installer-failure.json'
        if (Test-Path -LiteralPath $installerFailure -PathType Leaf) {
            $report.InstallerFailure = Get-Content -LiteralPath $installerFailure -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($registered -and $ctx -and $registered.Id -ceq $ctx.State.DistroId) {
                . (Join-Path $installer 'steps/Integration.ps1')
                try { $report.GuestNatVerifiedAfterFailure = [bool](Get-GuestAddress $ctx) }
                catch { $report.GuestNatVerifiedAfterFailure = $false }
            }
        }
        $machine = Get-MachineState
        $report.MachineReadyBeforeCleanup = $machine -and $machine.Ready
        $stderrFile=Join-Path $env:RUNNER_TEMP "ms18-admin-test-stderr.txt"
        if (Test-Path $stderrFile) {
            $raw=[IO.File]::ReadAllText($stderrFile)
            $report.ChildError = switch -Regex ($raw) {
                'ParameterBinding|parameter.*cannot|ParameterArgument' {'binding';break}
                'ParserError|Unexpected token' {'parse';break}
                'FileNotFound|cannot find|does not exist' {'missing';break}
                'access.*denied' {'permissions';break}
                'UnauthorizedAccess|PSSecurity' {'policy';break}
                '^$' {'none';break}
                default {'other'}
            }
            [IO.File]::Delete($stderrFile)
        }
        $report.HostComparison='already elevated server process, direct child launch'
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
