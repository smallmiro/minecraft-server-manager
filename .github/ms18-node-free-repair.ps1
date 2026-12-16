#requires -Version 5.1
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Artifacts, [switch]$Repair, [switch]$NpmRepair)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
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
$zipName = 'mcctl-wsl-3.3.1.zip'
$zip = Join-Path $Artifacts $zipName
$sha = '25919A610515572082ECA29D928B7C968388169DD1B7C58EEAA7534B55D8256A'
$manifest = (Get-Content -LiteralPath (Join-Path $Artifacts 'SHA256SUMS') -Raw).Trim() -split '\s+'
if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -cne $sha -or
    $manifest.Count -ne 2 -or $manifest[0] -ine $sha -or $manifest[1] -cne $zipName) {
    throw 'The published PowerShell ZIP checksum did not match.'
}
$payload = Join-Path $Artifacts 'verified-installer'
if (!$Repair) { Expand-Archive -LiteralPath $zip -DestinationPath $payload }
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
if ($Repair) {
    $context = New-InstallContext $stateDir $payload @{ Resume=$true }
    if ($context.State.Completed -notcontains 'System' -or $context.State.McctlSpec -cne '3.3.1') {
        throw 'Repair requires the completed public ZIP installation.'
    }
    Invoke-LockedWorkflow $context
    return
}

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

function Install-RepairLauncher {
    $env:PATH = $windowsPathWithNode
    $public = 'https://registry.npmjs.org/@minecraft-docker/mcctl-wsl/-/mcctl-wsl-3.3.2.tgz'
    $tarball = Join-Path $Artifacts 'mcctl-wsl-3.3.2.tgz'
    Invoke-WebRequest -UseBasicParsing -Uri $public -OutFile $tarball
    if ((Get-FileHash -LiteralPath $tarball -Algorithm SHA256).Hash -cne
        'D9F161859918A6058B86D44FA9024F4649F24FCFE9322380813694128D77326E') {
        throw 'The 3.3.2 public Windows tarball failed its official build digest.'
    }
    $prefix = Join-Path $Artifacts 'installed-npm'
    & npm.cmd install --global --prefix $prefix --ignore-scripts --no-audit --no-fund --loglevel error $tarball | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not install the public repair launcher.' }
    $launcher = Join-Path $prefix 'mcctl-wsl.cmd'
    $version = & $launcher --version --locale ja
    if ($LASTEXITCODE -ne 0 -or $version -cne '3.3.2') { throw 'Unexpected repair launcher version.' }

    # Leave the package intact except for the hosted runner eligibility checks.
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

function Set-GuestUpdateCache($Context, [string]$Latest) {
    $script = 'require("fs").writeFileSync(require("os").homedir()+"/.mcctl-update-check.json",JSON.stringify({lastCheck:Date.now(),latestVersion:process.argv[1]}))'
    Invoke-Linux $Context @('node','-e',$script,$Latest) | Out-Null
}

function Get-StoppedWorldPath($Context, [string]$Server) {
    Invoke-Linux $Context @('mcctl','create',$Server,'-t','VANILLA','-v','1.21.8','--no-start') | Out-Null
    foreach ($setting in @(@('MEMORY','2G'),@('VIEW_DISTANCE','4'),@('SIMULATION_DISTANCE','4'))) {
        Invoke-Linux $Context (@('mcctl','config',$Server)+$setting) | Out-Null
    }
    Invoke-Linux $Context @('mcctl','start',$Server) | Out-Null
    $container = "mc-$Server"
    $deadline = [datetime]::UtcNow.AddMinutes(5)
    do {
        $health = Invoke-Linux $Context @('docker','inspect','--format','{{.State.Status}}/{{.State.Health.Status}}',$container) -AllowFailure
        if ($health.Output -ceq 'running/healthy') { break }
        Start-Sleep -Seconds 3
    } while ([datetime]::UtcNow -lt $deadline)
    if ($health.Output -cne 'running/healthy') { throw 'The fixture Minecraft world did not become healthy.' }
    $level = Invoke-Linux $Context @('docker','exec',$container,'find','-L','/data','/worlds','-type','f','-name','level.dat','-print','-quit') -User root
    if (!$level) { throw 'The running Minecraft container did not create level.dat.' }
    $resolved = Invoke-Linux $Context @('docker','exec',$container,'readlink','-f','--',$level) -User root
    $inspect = Invoke-Linux $Context @('docker','inspect',$container) -User root | ConvertFrom-Json
    $world = $null
    foreach ($path in $resolved,$level) {
        $mount = $inspect.Mounts | Where-Object {
            $path.StartsWith($_.Destination.TrimEnd('/') + '/', [StringComparison]::Ordinal)
        } | Sort-Object { $_.Destination.Length } -Descending | Select-Object -First 1
        if ($mount) {
            $world = $mount.Source.TrimEnd('/') + $path.Substring($mount.Destination.Length)
            break
        }
    }
    if (!$world) { throw 'The world was not backed by a persistent mount.' }
    Invoke-Linux $Context @('mcctl','stop',$Server) | Out-Null
    $stopped = Invoke-Linux $Context @('docker','inspect','--format','{{.State.Running}}',$container) -AllowFailure
    if ($stopped.ExitCode -eq 0 -and $stopped.Output -ceq 'true') { throw 'Stop the test world before comparing its checksum.' }
    return $world
}

$proof = [ordered]@{
    Windows=$windows.Caption
    ZipSha256=$sha
    WindowsNodeOutsidePath=$true
    Windows11PreflightSubstituted=$true
    InitialDashboardLogin=$false
    RepairDashboardLogin=$false
    AllStepsReused=$false
    RegistrationPreserved=$false
    LinuxCredentialPreserved=$false
    InstalledConfigurationPreserved=$false
    NoResumeSecret=$false
    CleanedUp=$false
}
$launcher = $null
if ($NpmRepair) {
    $proof.OldGuestUpdateNoticeBreaksStatus = $false
    $proof.DirectNpmRepairExitCode = $null
    $proof.DirectNpmRepairFailure = $null
    $proof.UpdatedLegacyCliBeforeRepair = $false
    $proof.PublicNpmRepair = $false
    $proof.GuestVersionUpdated = $false
    $proof.UpdatedGuestStatusIsPlainJson = $false
    $proof.GeneratedWorldPreserved = $false
    $proof.ManualStartAfterWslStop = $false

    # A stored 3.3.1 deployment would have passed the health probe when it was
    # the latest release. Capture its current JSON regression before recreating
    # that original registry state in the disposable installation's cache.
    $originalWait = ${function:Wait-McctlHealth}
    function Wait-McctlHealth($Context) {
        Set-GuestUpdateCache $Context '3.3.2'
        $report = Invoke-Linux $Context @('mcctl','console','service','status','--json') -AllowFailure
        $plain = $false
        try { $null = $report.Output | ConvertFrom-Json -ErrorAction Stop; $plain = $true } catch {}
        $proof.OldGuestUpdateNoticeBreaksStatus = $report.ExitCode -eq 0 -and
            !$plain -and $report.Output -match 'Update available: 3\.3\.1'
        if (!$proof.OldGuestUpdateNoticeBreaksStatus) {
            throw 'The legacy guest did not reproduce the update notice in JSON status.'
        }
        Set-GuestUpdateCache $Context '3.3.1'
        & $originalWait $Context
    }
}
$proofFile = Join-Path $env:RUNNER_TEMP 'mcctl-node-free-repair.json'
function Save-Proof {
    [IO.File]::WriteAllText($proofFile,($proof | ConvertTo-Json -Depth 5),[Text.UTF8Encoding]::new($false))
}
Save-Proof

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
$stage = 'Starting a clean WSL installation'
try {
    [IO.File]::WriteAllLines($settings, [string[]]@('[wsl2]','networkingMode=nat'))
    Invoke-Wsl @('--shutdown') | Out-Null
    [IO.Directory]::CreateDirectory($stateDir) | Out-Null
    $context = New-InstallContext $stateDir $payload @{
        DistroName=$name; LinuxUser='ziprepair'; HostIp=$address; McctlSpec='3.3.1'
        AdminEmail=$email; AdminName='ZIP Repair'; NoTelemetry=$true; LanConsole='Disabled'; LanMinecraft='Disabled'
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
    if ($NpmRepair) {
        $stage = 'Create a persistent Minecraft world and stop it before repair'
        Write-Host $stage
        $world = Get-StoppedWorldPath $context 'repairworld'
        $worldArg = @('sha256sum','--',$world)
        $worldHash = Invoke-Linux $context $worldArg -User root
        if ($worldHash -cnotmatch '^[a-f0-9]{64}\s') { throw 'Could not hash the generated world.' }
        $stage = 'Repair the ZIP installation using the public Windows npm launcher'
        Write-Host $stage
        $launcher = Install-RepairLauncher
        Set-GuestUpdateCache $context '99.0.0'
        $repairOutput = (& $launcher repair --locale ja) -join [Environment]::NewLine
        $proof.DirectNpmRepairExitCode = $LASTEXITCODE
        if ($LASTEXITCODE -ne 0) {
            if ($repairOutput -match '\b(port-in-use|prerequisites|interactive-required|setup-version|apt|lifecycle|npm-install|internal)\b') {
                $proof.DirectNpmRepairFailure = $Matches[1]
            }
            if ($proof.DirectNpmRepairFailure -cne 'port-in-use') {
                throw "Direct npm repair failed with diagnostic $($proof.DirectNpmRepairFailure)."
            }
            $stage = 'Update the legacy guest CLI before retrying the public repair'
            Write-Host $stage
            Invoke-Linux $context @('npm','install','--global','--no-audit','--no-fund','@minecraft-docker/mcctl@3.3.2') -User root | Out-Null
            $proof.UpdatedLegacyCliBeforeRepair = (Invoke-Linux $context @('mcctl','--version')) -match '\b3\.3\.2\b'
            if (!$proof.UpdatedLegacyCliBeforeRepair) { throw 'Could not update the old guest CLI.' }
            & $launcher repair --locale ja | Out-Null
            if ($LASTEXITCODE -ne 0) { throw 'The public npm repair failed after updating the legacy guest CLI.' }
        }
        $repairState = Get-Content -LiteralPath $statePath -Raw -Encoding UTF8 | ConvertFrom-Json
        $proof.PublicNpmRepair = $repairState.McctlSpec -ceq '3.3.2' -and $repairState.Locale -ceq 'ja'
        $proof.GuestVersionUpdated = (Invoke-Linux $context @('mcctl','--version')) -match '\b3\.3\.2\b'
        $report = Invoke-Linux $context @('mcctl','console','service','status','--json')
        $proof.UpdatedGuestStatusIsPlainJson = ($report | ConvertFrom-Json -ErrorAction Stop).healthy -eq $true
        $proof.GeneratedWorldPreserved = (Invoke-Linux $context $worldArg -User root) -ceq $worldHash
        if (!$proof.PublicNpmRepair -or !$proof.GuestVersionUpdated -or !$proof.UpdatedGuestStatusIsPlainJson -or
            !$proof.GeneratedWorldPreserved) {
            throw 'The cross-channel repair did not update and preserve the installed instance.'
        }
        $proof.RepairDashboardLogin = Test-DashboardLogin $email $password
        if (!$proof.RepairDashboardLogin) { throw 'The original administrator could not log in after the npm repair.' }
    }
    $before = @(Get-Content -LiteralPath $log).Count
    Save-Proof

    $stage = 'Reopening the completed installation in another process'
    if ($NpmRepair) { & $launcher repair --locale ja | Out-Null }
    else { & $shell -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File $PSCommandPath -Artifacts $Artifacts -Repair }
    if ($LASTEXITCODE -ne 0) { throw 'The second installer workflow returned a failure.' }
    $reused = @(Get-Content -LiteralPath $log | Select-Object -Skip $before | ForEach-Object {
        if ($_ -match '\sReused: (Preflight|WSL|Distribution|Provision|Services|Verify|System)$') { $Matches[1] }
    })
    $proof.ReusedSteps = $reused
    $proof.AllStepsReused = ($reused -join ',') -ceq 'Preflight,WSL,Distribution,Provision,Services,Verify,System'
    $after = Get-MachineState
    $proof.RegistrationPreserved = $after.Id -ceq $first.Id -and $after.DistroId -ceq $registration.Id -and
        (Find-Distribution $name).Id -ceq $registration.Id
    $proof.LinuxCredentialPreserved = (Get-FileHash -LiteralPath $credential).Hash -ceq $credentialHash
    $proof.InstalledConfigurationPreserved = (Invoke-Linux $context $check) -ceq $guestConfig
    $proof.NoResumeSecret = !(Test-Path -LiteralPath (Join-Path $stateDir 'resume.clixml'))
    $proof.RepairDashboardLogin = Test-DashboardLogin $email $password
    if (!$proof.AllStepsReused -or !$proof.RegistrationPreserved -or !$proof.LinuxCredentialPreserved -or
        !$proof.InstalledConfigurationPreserved -or !$proof.NoResumeSecret -or !$proof.RepairDashboardLogin) {
        throw 'The second installer workflow did not preserve the completed installation.'
    }
    if ($NpmRepair) {
        $stage = 'Start the dashboard from the public npm launcher after stopping the fixture WSL registration'
        Write-Host $stage
        Invoke-Wsl @('--terminate',$name) | Out-Null
        & $launcher start --open --locale ja | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'The public npm start command failed after WSL stopped.' }
        $proof.ManualStartAfterWslStop = Test-DashboardLogin $email $password
        $proof.GeneratedWorldPreserved = (Invoke-Linux $context $worldArg -User root) -ceq $worldHash
        if (!$proof.ManualStartAfterWslStop -or !$proof.GeneratedWorldPreserved) {
            throw 'The dashboard or persistent world did not survive the WSL restart.'
        }
    }
} catch {
    $proof.FailedStage = $stage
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
            Invoke-Wsl @('--unregister',$name) | Out-Null
        }
        $proof.CleanedUp = !(Find-Distribution $name) -and !(Get-MachineState)
    } finally {
        if ($settingsExisted) { [IO.File]::WriteAllBytes($settings,$oldSettings) }
        elseif ([IO.File]::Exists($settings)) { [IO.File]::Delete($settings) }
        Save-Proof
    }
}
if (!$proof.CleanedUp) { throw 'The disposable Windows installation was not removed.' }
