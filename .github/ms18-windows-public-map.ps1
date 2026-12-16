#requires -Version 5.1
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Artifacts)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($identity)
$windows = Get-CimInstance Win32_OperatingSystem
if ($env:GITHUB_ACTIONS -cne 'true' -or $windows.ProductType -eq 1 -or
    !$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Use the disposable hosted Windows runner.'
}

$name = 'minecraft-os'
$version = '3.3.2'
$zipName = "mcctl-wsl-$version.zip"
$zip = Join-Path $Artifacts $zipName
$sha = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash
$expected = 'D3494318B14F8EDF12520256DAAFD62039604640F09AEC8578FA9CCA337B664A'
$manifest = (Get-Content -LiteralPath (Join-Path $Artifacts 'SHA256SUMS') -Raw).Trim() -split '\s+'
if ($sha -cne $expected -or $manifest.Count -ne 2 -or $manifest[0] -ine $sha -or $manifest[1] -cne $zipName) {
    throw 'Published Windows ZIP checksum mismatch.'
}
$lab = Join-Path $env:RUNNER_TEMP ('mcctl-public-map-' + [guid]::NewGuid().ToString('N'))
$payload = Join-Path $lab 'payload'
Expand-Archive -LiteralPath $zip -DestinationPath $payload
foreach ($script in 'lib/Engine.ps1','steps/Windows.ps1','steps/Distro.ps1','steps/Settings.ps1',
    'steps/Guest.ps1','steps/Services.ps1') {
    . (Join-Path $payload $script)
}

$lxx = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Lxss'
if (Get-ChildItem -LiteralPath $lxx -ErrorAction SilentlyContinue | Where-Object { $_.GetValue('DistributionName') }) {
    throw 'The hosted runner already has a distro.'
}
$receipt = Join-Path $env:RUNNER_TEMP 'mcctl-public-world-map.json'
$proof = [ordered]@{
    Windows = $windows.Caption
    Version = $version
    ZipSha256 = $sha
    Wsl2 = $false
    Packages = $false
    InternalMode = $false
    InstalledMapRouteSha256 = $null
    BrowserRequests = $null
    Repair = $false
    DistroRemoved = $false
    Stage = 'preparing the guest'
}
function Save-Proof {
    [IO.File]::WriteAllText($receipt, ($proof | ConvertTo-Json -Depth 5), [Text.UTF8Encoding]::new($false))
}

$stateDir = Join-Path $lab 'state'
$ctx = New-InstallContext $stateDir $payload @{
    DistroName = $name; HostIp = '127.0.0.1'; McctlSpec = $version; LinuxUser = 'mapcheck'
    AdminEmail = 'map-check@example.test'; AdminName = 'Map Check'; NoTelemetry = $true
}
$ctx.State | Add-Member NoteProperty LinuxAccountChecked $false
$password = 'Aa1!' + [guid]::NewGuid().ToString('N')
$guestPassword = 'Aa1!' + [guid]::NewGuid().ToString('N')
Write-Host "::add-mask::$password"
Write-Host "::add-mask::$guestPassword"
$ctx.Password = $password
$settings = Join-Path $env:USERPROFILE '.wslconfig'
$hadSettings = [IO.File]::Exists($settings)
$original = if ($hadSettings) { [IO.File]::ReadAllBytes($settings) }
$registration = $null
Save-Proof
try {
    [IO.File]::WriteAllText($settings, "[wsl2]`r`nnetworkingMode=nat`r`n")
    Invoke-Wsl @('--shutdown') | Out-Null
    if (!(Test-WslFeature $ctx)) { throw 'WSL2 is unavailable on the hosted runner.' }
    Save-LinuxCredential $ctx (ConvertTo-SecureString $guestPassword -AsPlainText -Force)
    Set-Distribution $ctx
    $registration = Find-Distribution $name
    if (!$registration -or $registration.Version -ne 2 -or $registration.Id -ne $ctx.State.DistroId) {
        throw 'The ZIP did not register the expected WSL2 guest.'
    }
    $proof.Wsl2 = $true
    $proof.Stage = 'provisioning the released packages'
    Save-Proof

    Assert-DedicatedLinuxAccount $ctx
    Initialize-GuestRecord $ctx
    Invoke-InstallStep $ctx 'Provision' { Test-Provisioned $ctx } { Install-Provision $ctx }
    Set-NewDistroPassword $ctx
    Invoke-InstallStep $ctx 'Services' { Test-McctlServices $ctx } {
        Install-McctlServices $ctx
        Save-GuestServices $ctx
    }
    Wait-McctlHealth $ctx
    $apiRoot = Get-LinuxDataRoot $ctx
    if (!$apiRoot -or (Invoke-Linux $ctx @('mcctl','--version')) -cne "mcctl version $version") {
        throw 'Unexpected installed CLI.'
    }
    $packages = Invoke-Linux $ctx @('npm','--prefix',"$apiRoot/.services",'list','--json','--depth','0') | ConvertFrom-Json
    foreach ($package in '@minecraft-docker/mcctl-api','@minecraft-docker/mcctl-console') {
        if ($packages.dependencies.$package.version -cne $version) { throw "Unexpected installed package version for $package." }
    }
    $proof.Packages = $true
    $check = @'
const assert = require('node:assert/strict');
const config = require(process.argv[2] + '/ecosystem.config.cjs');
const api = config.apps.find(app => app.name === 'mcctl-api').env;
const consoleEnv = config.apps.find(app => app.name === 'mcctl-console').env;
assert.equal(api.HOST, '127.0.0.1');
assert.equal(consoleEnv.MCCTL_API_URL, 'http://127.0.0.1:5001');
assert(!consoleEnv.MCCTL_API_KEY);
'@
    Invoke-Linux $ctx @('node','-',$apiRoot) -InputLine $check | Out-Null
    $proof.InternalMode = $true
    $appRoutes = "$apiRoot/.services/node_modules/@minecraft-docker/mcctl-console/.next/standalone/platform/services/mcctl-console/.next/server/app/api/worlds/[name]"
    $hashes = Invoke-Linux $ctx @('sha256sum','--',"$appRoutes/stats/analyze/route.js",
        "$appRoutes/map/render/route.js","$appRoutes/map/web/[...path]/route.js")
    $routeDigests = @($hashes -split '\r?\n' | ForEach-Object {
        if ($_ -cmatch '^([0-9a-f]{64})\s') { $Matches[1].ToUpperInvariant() }
    })
    if ($routeDigests.Count -ne 3) { throw 'Expected three installed console route digests.' }
    $proof.InstalledMapRouteSha256 = @{
        Analyze=$routeDigests[0]; Render=$routeDigests[1]; Viewer=$routeDigests[2]
    }
    $proof.Stage = 'starting the disposable Minecraft world'
    Save-Proof

    Invoke-Linux $ctx @('mcctl','create','mapfixture','-t','VANILLA','-v','1.21.8','--no-start') | Out-Null
    Invoke-Linux $ctx @('mcctl','start','mapfixture') | Out-Null
    for ($attempt=0; $attempt -lt 100; $attempt++) {
        $game = Invoke-Linux $ctx @('docker','exec','mc-mapfixture','rcon-cli','save-all flush') -User root -AllowFailure
        if ($game.ExitCode -eq 0) { break }
        Start-Sleep -Seconds 3
    }
    if ($game.ExitCode -ne 0) { throw 'Minecraft did not finish preparing the world.' }
    $proof.Stage = 'checking authenticated analysis and map rendering in Chromium'
    Save-Proof
    $env:MCCTL_TEST_MAP_PASSWORD = $password
    $result = & node.exe (Join-Path $PSScriptRoot 'ms18-windows-public-map.cjs')
    if ($LASTEXITCODE) { throw 'One or more authenticated map checks failed.' }
    $proof.BrowserRequests = $result | ConvertFrom-Json
    $proof.Stage = 'verifying state reuse and the original dashboard login'
    Save-Proof

    $stored = Join-Path $stateDir 'credentials.clixml'
    $storedHash = (Get-FileHash -LiteralPath $stored).Hash
    $savedConfig = Invoke-Linux $ctx @('sha256sum',"$apiRoot/ecosystem.config.cjs","$apiRoot/.mcctl-admin.yml")
    $again = New-InstallContext $stateDir $payload @{ Resume = $true; McctlSpec = $version }
    Invoke-InstallStep $again 'Provision' { Test-Provisioned $again } { throw 'Repair did not reuse verified dependencies.' }
    Set-NewDistroPassword $again
    Invoke-InstallStep $again 'Services' { Test-McctlServices $again } { throw 'Repair did not reuse the initialized console.' }
    if ($again.State.DistroId -ne $registration.Id -or (Get-FileHash -LiteralPath $stored).Hash -cne $storedHash -or
        (Invoke-Linux $again @('sha256sum',"$apiRoot/ecosystem.config.cjs","$apiRoot/.mcctl-admin.yml")) -cne $savedConfig) {
        throw 'The second guest run changed initialization or the saved credential.'
    }
    & node.exe (Join-Path $PSScriptRoot 'ms18-windows-public-map.cjs') --login-only | Out-Null
    if ($LASTEXITCODE) { throw 'The original dashboard password failed after repair.' }
    $proof.Repair = $true
    $proof.Stage = 'complete'
} finally {
    Remove-Item Env:MCCTL_TEST_MAP_PASSWORD -ErrorAction SilentlyContinue
    try {
        $current = Find-Distribution $name
        if ($registration -and $current -and $current.Id -eq $registration.Id) {
            Invoke-Wsl @('--unregister',$name) | Out-Null
            $proof.DistroRemoved = $null -eq (Find-Distribution $name)
        }
    } finally {
        if ($hadSettings) { [IO.File]::WriteAllBytes($settings,$original) }
        elseif ([IO.File]::Exists($settings)) { [IO.File]::Delete($settings) }
        Save-Proof
    }
}
if (!$proof.DistroRemoved) { throw 'The disposable guest was not removed.' }
