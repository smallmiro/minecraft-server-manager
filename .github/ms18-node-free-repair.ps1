#requires -Version 5.1
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Artifacts, [switch]$Repair)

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
        AdminEmail=$email; AdminName='ZIP Repair'; NoTelemetry=$true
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
    Save-Proof

    $stage = 'Reopening the completed installation in another PowerShell process'
    & $shell -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File $PSCommandPath -Artifacts $Artifacts -Repair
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
