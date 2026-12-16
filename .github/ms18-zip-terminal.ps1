#requires -Version 5.1
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$windows = Get-CimInstance Win32_OperatingSystem
$user = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if ($env:GITHUB_ACTIONS -cne 'true' -or $windows.ProductType -eq 1 -or
    !$user.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Use the disposable elevated Windows Server runner.'
}

$root = Join-Path $env:RUNNER_TEMP 'mcctl-zip-terminal'
[IO.Directory]::CreateDirectory($root) | Out-Null
$version = '3.3.2'
$zipName = "mcctl-wsl-$version.zip"
$release = "https://github.com/smallmiro/minecraft-server-manager/releases/download/v$version"
foreach ($asset in $zipName,'SHA256SUMS') {
    Invoke-WebRequest -UseBasicParsing -Uri "$release/$asset" -OutFile (Join-Path $root $asset) -TimeoutSec 60
}
$zip = Join-Path $root $zipName
$sha = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash
$manifest = (Get-Content -LiteralPath (Join-Path $root 'SHA256SUMS') -Raw).Trim() -split '\s+'
if ($sha -cne 'D3494318B14F8EDF12520256DAAFD62039604640F09AEC8578FA9CCA337B664A' -or
    $manifest.Count -ne 2 -or $manifest[0] -ine $sha -or $manifest[1] -cne $zipName) {
    throw 'The downloaded release bundle did not match its published checksum.'
}
$payload = Join-Path $root 'payload'
Expand-Archive -LiteralPath $zip -DestinationPath $payload
foreach ($file in 'lib/Engine.ps1','steps/Windows.ps1','steps/Network.ps1') {
    . (Join-Path $payload $file)
}
$stateDir = Join-Path $env:LOCALAPPDATA 'mcctl/installer'
$statePath = Join-Path $stateDir 'state.json'
$lxx = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Lxss'
if ((Test-Path -LiteralPath $stateDir) -or (Get-MachineState) -or
    (Get-ChildItem -LiteralPath $lxx -ErrorAction SilentlyContinue | Where-Object { $_.GetValue('DistributionName') }) -or
    (Get-NetTCPConnection -State Listen -LocalPort 5000,5001,25565 -ErrorAction SilentlyContinue)) {
    throw 'The Windows runner is not clean.'
}

$backend = Join-Path $payload 'steps/Windows.ps1'
$text = [IO.File]::ReadAllText($backend)
$clientOnly = ' -or $os.ProductType -ne 1'
$mustBeUnelevated = 'if ((New-Object Security.Principal.WindowsPrincipal($identity)).IsInRole($admins))'
foreach ($clause in $clientOnly,$mustBeUnelevated) {
    if ([regex]::Matches($text,[regex]::Escape($clause)).Count -ne 1) { throw 'Host eligibility check changed.' }
}
$utf8 = [Text.UTF8Encoding]::new($false)
[IO.File]::WriteAllText($backend,$text.Replace($clientOnly,'').Replace($mustBeUnelevated,'if ($false)'),$utf8)
$proof = [ordered]@{
    Windows=$windows.Caption; Version=$version; ZipSha256=$sha
    Windows11AndUnelevatedGatesSubstituted=$true; NodeAndNpmOutsidePath=$false
    Wsl2Ready=$false; SavedKoreanLocale=$false; CustomLinuxUser=$false; LinuxCredentialProtected=$false
    StateStages=@(); CleanedUp=$false; Stage='Preparing the host'
}
$receipt = Join-Path $root 'setup-proof.json'
function Save-Proof {
    [IO.File]::WriteAllText($receipt,($proof | ConvertTo-Json -Depth 5),$utf8)
}
Save-Proof
$settings = Join-Path $env:USERPROFILE '.wslconfig'
$oldSettings = if ([IO.File]::Exists($settings)) { ,([IO.File]::ReadAllBytes($settings)) }
$oldPath = $env:PATH
$python = (Get-Command python.exe -ErrorAction Stop).Source
$originalId = $null
try {
    [IO.File]::WriteAllLines($settings,[string[]]@('[wsl2]','networkingMode=nat'))
    Invoke-Wsl @('--shutdown') | Out-Null
    $system = [Environment]::SystemDirectory
    $env:PATH = ($system, $env:SystemRoot, (Join-Path $system 'WindowsPowerShell/v1.0')) -join ';'
    $proof.NodeAndNpmOutsidePath = !(Get-Command -Name node.exe,npm.cmd -ErrorAction SilentlyContinue)
    if (!$proof.NodeAndNpmOutsidePath) { throw 'Windows Node.js or npm is accessible to the ZIP setup.' }
    $proof.Stage = 'Running the packaged PowerShell entry point in ConPTY'
    Save-Proof
    & $python -X utf8 (Join-Path $PSScriptRoot 'ms18-zip-terminal.py') $payload (Join-Path $root 'terminal-proof.json')
    if ($LASTEXITCODE -ne 0) { throw 'The ZIP did not complete its interactive verification.' }
    $ctx = New-InstallContext $stateDir $payload @{ Resume=$true }
    $registration = Find-Distribution 'minecraft-os'
    $owner = Get-MachineState
    $proof.Wsl2Ready = $registration.Version -eq 2 -and $registration.Id -ceq $ctx.State.DistroId -and
        $owner.Ready -and $owner.DistroId -ceq $registration.Id -and $ctx.State.McctlSpec -ceq $version
    $proof.SavedKoreanLocale = $ctx.State.Locale -ceq 'ko'
    $proof.CustomLinuxUser = $ctx.State.LinuxUser -ceq 'zipfixture'
    $proof.LinuxCredentialProtected = (Read-LinuxCredential $ctx) -is [PSCredential] -and
        !(Test-Path -LiteralPath (Join-Path $stateDir 'resume.clixml'))
    foreach ($check in 'Wsl2Ready','SavedKoreanLocale','CustomLinuxUser','LinuxCredentialProtected') {
        if (!$proof[$check]) { throw "The interactive installation failed to verify $check." }
    }
    $proof.Stage = 'Verified'
} finally {
    $env:PATH = $oldPath
    try {
        if (Test-Path -LiteralPath $statePath -PathType Leaf) {
            $state = Get-Content -LiteralPath $statePath -Encoding UTF8 -Raw | ConvertFrom-Json
            $proof.StateStages = @($state.Completed | Where-Object {
                $_ -cmatch '^(Preflight|WSL|Distribution|Provision|Services|Verify|System)$'
            })
            $registered = Find-Distribution 'minecraft-os'
            if ($registered -and $registered.Id -ceq $state.DistroId) {
                $originalId = $registered.Id
                if (Get-MachineState) { & (Join-Path $payload 'uninstall.ps1') -KeepDistro -Locale ko }
                if ((Find-Distribution 'minecraft-os').Id -ceq $originalId) {
                    Invoke-Wsl @('--unregister','minecraft-os') | Out-Null
                }
            }
        }
        $proof.CleanedUp = !(Find-Distribution 'minecraft-os') -and !(Get-MachineState)
    } finally {
        if ($null -ne $oldSettings) { [IO.File]::WriteAllBytes($settings,$oldSettings) }
        else { [IO.File]::Delete($settings) }
        Save-Proof
    }
}
if (!$proof.CleanedUp) { throw 'The disposable installation was not removed.' }
