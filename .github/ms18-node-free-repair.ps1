#requires -Version 5.1
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Artifacts)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$windows = Get-CimInstance Win32_OperatingSystem
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($identity)
if ($env:GITHUB_ACTIONS -cne 'true' -or $windows.ProductType -eq 1 -or
    !$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Use the disposable elevated Windows Server runner.'
}

$system = [Environment]::SystemDirectory
$shell = Join-Path $system 'WindowsPowerShell/v1.0/powershell.exe'
$windowsPathWithNode = $env:PATH
$env:PATH = ($system, $env:SystemRoot, (Split-Path $shell -Parent)) -join ';'
if (Get-Command -Name node.exe,npm.cmd -ErrorAction SilentlyContinue) {
    throw 'Windows Node.js or npm is accessible to the ZIP test.'
}

$name = 'minecraft-os'
$version = '3.3.2'
$zipName = "mcctl-wsl-$version.zip"
$zip = Join-Path $Artifacts $zipName
$sha = 'D3494318B14F8EDF12520256DAAFD62039604640F09AEC8578FA9CCA337B664A'
$manifest = (Get-Content -LiteralPath (Join-Path $Artifacts 'SHA256SUMS') -Raw).Trim() -split '\s+'
if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -cne $sha -or
    $manifest.Count -ne 2 -or $manifest[0] -ine $sha -or $manifest[1] -cne $zipName) {
    throw 'The published PowerShell ZIP checksum did not match.'
}
$payload = Join-Path $Artifacts 'verified-installer'
Expand-Archive -LiteralPath $zip -DestinationPath $payload
foreach ($file in 'lib/Engine.ps1','lib/Batch.ps1','steps/Windows.ps1','steps/Distro.ps1',
    'steps/Guest.ps1','steps/Services.ps1','steps/Settings.ps1','steps/Network.ps1',
    'steps/Startup.ps1','steps/Integration.ps1') {
    . (Join-Path $payload $file)
}

# The published preflight deliberately rejects Server and elevated sessions.
# The hosted fixture substitutes only that eligibility check.
function Test-WindowsHost($Context) {
    $state = $Context.State
    if ($state.Distro -cne 'minecraft-os') { throw 'Unexpected WSL distribution in the disposable state.' }
    if (!$state.HostIp -or !(Get-NetIPAddress -AddressFamily IPv4 -IPAddress $state.HostIp -ErrorAction SilentlyContinue)) {
        throw 'The recorded address does not belong to the disposable Windows NIC.'
    }
    return $true
}

function Invoke-LockedWorkflow($Context) {
    $lock = [IO.File]::Open((Join-Path $Context.Directory 'install.lock'),'OpenOrCreate','ReadWrite','None')
    try { Invoke-InstallWorkflow $Context } finally { $lock.Dispose() }
}

$stateDir = Join-Path $env:LOCALAPPDATA 'mcctl/installer'
$statePath = Join-Path $stateDir 'state.json'

$lxx = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Lxss'
if ((Test-Path -LiteralPath $stateDir) -or (Get-MachineState) -or
    (Get-ChildItem -LiteralPath $lxx -ErrorAction SilentlyContinue | Where-Object { $_.GetValue('DistributionName') }) -or
    (Get-NetTCPConnection -State Listen -LocalPort 5000,5001,25565 -ErrorAction SilentlyContinue)) {
    throw 'The Windows runner is not clean.'
}

function Test-DashboardLogin([string]$Email, [string]$Password) {
    $origin = 'http://localhost:5000'
    $body = @{ email=$Email; password=$Password; callbackURL='/dashboard' } | ConvertTo-Json -Compress
    $request = @{
        Method='Post'; UseBasicParsing=$true; ContentType='application/json'
        Headers=@{Origin=$origin}; Body=$body; SessionVariable='dashboard'; TimeoutSec=15
    }
    $login = Invoke-WebRequest -Uri "$origin/api/auth/sign-in/email" @request
    $session = Invoke-RestMethod -Uri "$origin/api/auth/get-session" -UseBasicParsing -WebSession $dashboard -TimeoutSec 15
    $page = Invoke-WebRequest -Uri "$origin/dashboard" -UseBasicParsing -WebSession $dashboard -TimeoutSec 15 -MaximumRedirection 0
    return $login.StatusCode -eq 200 -and $session.user.email -ceq $Email -and $page.StatusCode -eq 200
}

$proof = [ordered]@{
    Windows=$windows.Caption
    Version=$version
    ZipSha256=$sha
    WindowsNodeOutsidePath=$true
    Windows11PreflightSubstituted=$true
    InitialDashboardLogin=$false
    RepairDashboardLogin=$false
    ExistingInstallationReused=$false
    WindowsIntegration=$null
    WindowsIntegrationReady=$false
    RegistrationPreserved=$false
    LinuxCredentialPreserved=$false
    InstalledConfigurationPreserved=$false
    NoResumeSecret=$false
    KeepDistroPreservedData=$false
    CleanedUp=$false
    NpmTarballSha256=$null
    RepairExitCode=$null
    NpmManualStart=$null
    ZipManualStart=$null
    Stage='initializing'
}
$proofFile = Join-Path $env:RUNNER_TEMP 'mcctl-node-free-repair.json'
function Save-Proof {
    [IO.File]::WriteAllText($proofFile,($proof | ConvertTo-Json -Depth 5),[Text.UTF8Encoding]::new($false))
}

function Set-Stage([string]$Stage) {
    $proof.Stage = $Stage
    Write-Host "Test phase: $Stage"
    Save-Proof
}

function Install-RepairLauncher {
    $env:PATH = $windowsPathWithNode
    $registry = 'https://registry.npmjs.org/@minecraft-docker/mcctl-wsl/-'
    $tarball = Join-Path $Artifacts "mcctl-wsl-$version.tgz"
    Invoke-WebRequest -UseBasicParsing -Uri "$registry/mcctl-wsl-$version.tgz" -OutFile $tarball -TimeoutSec 60
    $digest = (Get-FileHash -LiteralPath $tarball -Algorithm SHA256).Hash
    if ($digest -cne 'D9F161859918A6058B86D44FA9024F4649F24FCFE9322380813694128D77326E') {
        throw 'The public Windows npm tarball checksum did not match.'
    }
    $proof.NpmTarballSha256 = $digest
    $prefix = Join-Path $Artifacts 'installed-npm'
    & npm.cmd install --global --prefix $prefix --ignore-scripts --no-audit --no-fund --loglevel error $tarball | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not install the public repair launcher.' }
    $launcher = Join-Path $prefix 'mcctl-wsl.cmd'
    $launcherVersion = & $launcher --version --locale ja
    if ($LASTEXITCODE -ne 0 -or $launcherVersion -cne $version) { throw 'Unexpected repair launcher version.' }

    # Substitute only the hosted runner eligibility checks in the isolated package.
    $backend = Join-Path $prefix 'node_modules/@minecraft-docker/mcctl-wsl/installer/steps/Windows.ps1'
    $source = [IO.File]::ReadAllText($backend)
    $clientOnly = ' -or $os.ProductType -ne 1'
    $requireUnelevated = 'if ((New-Object Security.Principal.WindowsPrincipal($identity)).IsInRole($admins))'
    foreach ($clause in $clientOnly,$requireUnelevated) {
        if ([regex]::Matches($source,[regex]::Escape($clause)).Count -ne 1) { throw 'Host eligibility check changed.' }
    }
    $source = $source.Replace($clientOnly,'').Replace($requireUnelevated,'if ($false)')
    [IO.File]::WriteAllText($backend,$source,[Text.UTF8Encoding]::new($false))
    return $launcher
}

function Test-ManualRecovery($Context, [scriptblock]$Start) {
    $owner = Get-MachineState
    if (!$owner.Ready -or !$owner.NoAutoStart -or $owner.Tasks.Count -ne 0 -or
        $owner.Id -cne $Context.State.Integration.Id -or $owner.DistroId -cne $Context.State.DistroId) {
        throw 'The manual-start fixture is not ready or has automatic startup enabled.'
    }
    # Replace only the fixture's two owned mappings with a documentation-only address.
    $target = '192.0.2.91'
    $ports = @(5000,25565)
    Invoke-McctlMachineLock { Set-McctlForward $owner $target -Ports $ports }
    foreach ($port in $ports) {
        if ((Get-ForwardTarget $owner.HostIp $port) -cne "$target/$port") {
            throw 'The fixture did not acquire its stale forwarding destination.'
        }
    }
    Invoke-Wsl @('--terminate',$name) | Out-Null
    $running = Invoke-Wsl @('--list','--running','--quiet') -AllowFailure
    $names = $running.Output.Replace([string][char]0,'') -split '\r?\n' |
        ForEach-Object { $_.Trim([char]0xFEFF).Trim() }
    if ($running.ExitCode -ne 0 -or $name -in $names) {
        throw 'Could not verify that the registered fixture guest stopped.'
    }
    & $Start | Out-Host

    $after = Get-MachineState
    $address = Get-GuestAddress $Context
    $forwarding = $after.Ready -and $after.Id -ceq $owner.Id -and $after.DistroId -ceq $owner.DistroId -and
        $address -cne $target -and (Test-McctlLanResources $after $address -Ports $ports)
    $deadline = [DateTime]::UtcNow.AddSeconds(20)
    do {
        $open = Get-NetTCPConnection -State Listen -LocalAddress $owner.HostIp -LocalPort $ports -ErrorAction SilentlyContinue
        $listening = @($open | Select-Object -ExpandProperty LocalPort | Sort-Object -Unique)
        if (($listening -join ',') -ceq '5000,25565') { break }
        Start-Sleep -Seconds 1
    } while ([DateTime]::UtcNow -lt $deadline)
    $apiPrivate = !(Get-ForwardTarget $owner.HostIp 5001) -and
        !(Get-NetTCPConnection -State Listen -LocalAddress $owner.HostIp,'0.0.0.0' -LocalPort 5001 -ErrorAction SilentlyContinue)
    $authenticated = Test-DashboardLogin $email $password
    if (!$forwarding -or ($listening -join ',') -cne '5000,25565' -or !$apiPrivate -or !$authenticated) {
        throw 'Manual start did not restore the dashboard and expected Windows forwarding.'
    }
    return @{
        GuestWasStopped=$true; SameWindowsIntegration=$true; AuthenticatedDashboard=$authenticated
        RecoveredForwarding=$forwarding; WindowsListenPorts=$listening; NoLanApiListener=$apiPrivate
    }
}

Set-Stage 'Starting a clean WSL installation'

$windowsAdapter = Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.IPv4Address } |
    Sort-Object { $_.NetIPv4Interface.InterfaceMetric } | Select-Object -First 1
$address = $windowsAdapter.IPv4Address.IPAddress | Select-Object -First 1
if (!$address) { throw 'The Windows runner has no IPv4 address.' }
$password = 'FixtureAa1!' + [guid]::NewGuid().ToString('N')
$linuxPassword = 'FixtureAa1!' + [guid]::NewGuid().ToString('N')
Write-Host "::add-mask::$password"
Write-Host "::add-mask::$linuxPassword"
$email = 'node-free-repair@example.test'
$settings = Join-Path $env:USERPROFILE '.wslconfig'
$settingsExisted = [IO.File]::Exists($settings)
$oldSettings = if ($settingsExisted) { ,([IO.File]::ReadAllBytes($settings)) }
$context = $null
$guestConfig = $null
try {
    [IO.File]::WriteAllLines($settings, [string[]]@('[wsl2]','networkingMode=nat'))
    Invoke-Wsl @('--shutdown') | Out-Null
    [IO.Directory]::CreateDirectory($stateDir) | Out-Null
    $context = New-InstallContext $stateDir $payload @{
        DistroName=$name; LinuxUser='ziprepair'; HostIp=$address; McctlSpec=$version; Locale='ja'
        AdminEmail=$email; AdminName='ZIP Repair'; NoTelemetry=$true; NoAutoStart=$true
    }
    $context.Password = $password
    Save-LinuxCredential $context (ConvertTo-SecureString $linuxPassword -AsPlainText -Force)
    Invoke-LockedWorkflow $context
    if ($context.State.Completed -notcontains 'System') { throw 'The initial installer workflow did not configure Windows.' }
    $first = Get-MachineState
    $registration = Find-Distribution $name
    $proof.InitialDashboardLogin = Test-DashboardLogin $email $password
    if (!$first.Ready -or $first.DistroId -cne $registration.Id -or !$proof.InitialDashboardLogin) {
        throw 'The initial Windows installation did not provide a ready authenticated dashboard.'
    }
    $credential = Join-Path $stateDir 'credentials.clixml'
    $credentialHash = (Get-FileHash -LiteralPath $credential).Hash
    $dataRoot = Get-LinuxDataRoot $context
    $check = @('sha256sum',"$dataRoot/ecosystem.config.cjs","$dataRoot/.mcctl-admin.yml")
    $guestConfig = Invoke-Linux $context $check
    $log = Join-Path $stateDir 'install.log'
    $before = @(Get-Content -LiteralPath $log).Count
    Set-Stage 'Installing the public Windows npm launcher'
    $launcher = Install-RepairLauncher
    Set-Stage 'Repairing with the same version of the public Windows npm launcher'
    & $launcher repair --locale ja
    $proof.RepairExitCode = $LASTEXITCODE
    Save-Proof
    if ($proof.RepairExitCode -ne 0) { throw 'The public npm repair command returned a failure.' }
    $repairLog = Get-Content -LiteralPath $log | Select-Object -Skip $before
    $reused = @($repairLog | ForEach-Object {
        if ($_ -match '\sReused: (Preflight|WSL|Distribution|Provision|Services|Verify)$') { $Matches[1] }
    })
    $proof.ReusedSteps = $reused
    $proof.ExistingInstallationReused = ($reused -join ',') -ceq 'Preflight,WSL,Distribution,Provision,Services,Verify'
    # The isolated npm copy patches Windows.ps1, which the installer fingerprints in its boot resources.
    # Repair may refresh those resources while preserving the same Windows integration identity.
    $proof.WindowsIntegration = @($repairLog | ForEach-Object {
        if ($_ -match '\s(Reused|Verified): System$') { $Matches[1] }
    })
    $after = Get-MachineState
    $repairedContext = New-InstallContext $stateDir $payload @{ Resume=$true }
    $proof.WindowsIntegrationReady = $proof.WindowsIntegration.Count -eq 1 -and $after.Ready -and
        $after.HostIp -ceq $first.HostIp -and [bool]$after.PublicNetwork -eq [bool]$first.PublicNetwork -and
        [bool]$after.DisableLanConsole -eq [bool]$first.DisableLanConsole -and
        [bool]$after.DisableLanMinecraft -eq [bool]$first.DisableLanMinecraft -and
        [bool]$after.NoAutoStart -eq [bool]$first.NoAutoStart -and $repairedContext.State.Locale -ceq 'ja'
    $proof.RegistrationPreserved = $after.Id -ceq $first.Id -and $after.DistroId -ceq $registration.Id -and
        (Find-Distribution $name).Id -ceq $registration.Id
    $proof.LinuxCredentialPreserved = (Get-FileHash -LiteralPath $credential).Hash -ceq $credentialHash
    $proof.InstalledConfigurationPreserved = (Invoke-Linux $context $check) -ceq $guestConfig
    $proof.NoResumeSecret = !(Test-Path -LiteralPath (Join-Path $stateDir 'resume.clixml'))
    $proof.RepairDashboardLogin = Test-DashboardLogin $email $password
    if (!$proof.ExistingInstallationReused -or !$proof.WindowsIntegrationReady -or
        !$proof.RegistrationPreserved -or !$proof.LinuxCredentialPreserved -or
        !$proof.InstalledConfigurationPreserved -or !$proof.NoResumeSecret -or !$proof.RepairDashboardLogin) {
        throw 'The second installer workflow did not preserve the completed installation.'
    }

    Set-Stage 'Starting the stopped guest with the public Windows npm command'
    $proof.NpmManualStart = Test-ManualRecovery $repairedContext {
        & $launcher start --open --locale ja
        if ($LASTEXITCODE -ne 0) { throw 'The published npm start command failed.' }
    }
    Set-Stage 'Starting the stopped guest with the public PowerShell ZIP'
    $env:PATH = ($system, $env:SystemRoot, (Split-Path $shell -Parent)) -join ';'
    if (Get-Command -Name node.exe,npm.cmd -ErrorAction SilentlyContinue) {
        throw 'Windows Node.js or npm is accessible to the ZIP start test.'
    }
    $proof.ZipManualStart = Test-ManualRecovery $repairedContext {
        & $shell -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "$payload/start.ps1" -Open -Locale ja
        if ($LASTEXITCODE -ne 0) { throw 'The published PowerShell start command failed.' }
    }
} catch {
    $proof.FailedStage = $proof.Stage
    if ($context) {
        $failure = Get-TerminalInstallFailure $context 1 $_.Exception.Message
        $proof.Failure = @{ Component=$failure.Component; Code=$failure.Code }
    }
    throw
} finally {
    try {
        $registered = Find-Distribution $name
        if ($registered -and $context -and $registered.Id -ceq $context.State.DistroId) {
            if (Test-Path -LiteralPath $statePath) { & "$payload/uninstall.ps1" -KeepDistro }
            if ($guestConfig -and (Find-Distribution $name).Id -ceq $registered.Id) {
                $retainedConfig = Invoke-Linux $context $check -AllowFailure
                $proof.KeepDistroPreservedData = $retainedConfig.ExitCode -eq 0 -and $retainedConfig.Output -ceq $guestConfig
            }
            Invoke-Wsl @('--unregister',$name) | Out-Null
        }
        $proof.CleanedUp = !(Find-Distribution $name) -and !(Get-MachineState)
    } finally {
        if ($settingsExisted) { [IO.File]::WriteAllBytes($settings,$oldSettings) }
        elseif ([IO.File]::Exists($settings)) { [IO.File]::Delete($settings) }
        Save-Proof
    }
}
if (!$proof.KeepDistroPreservedData -or !$proof.CleanedUp) {
    throw 'Cleanup did not preserve the Linux configuration before removing the disposable guest.'
}
Set-Stage 'Complete'
