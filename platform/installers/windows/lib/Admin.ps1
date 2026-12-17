#requires -Version 5.1
[CmdletBinding()]
param(
    [ValidateSet('Features','Prepare','Install','Network','Remove')][string]$Action = 'Features',
    [string]$Channel, [string]$Id, [string]$Sid, [string]$Distro, [string]$DistroId,
    [ValidateSet('existing','new')][string]$Mode,
    [string]$HostIp, [string]$Destination, [switch]$KeepAwake, [switch]$PublicNetwork, [switch]$NoAutoStart,
    [switch]$DisableLanConsole, [switch]$DisableLanMinecraft,
    [ValidateSet('5000','25565','5000,25565')][string]$LanPorts = '5000,25565'
)
# Guest provisioning and HKCU stay in the ordinary user process.
$ErrorActionPreference = 'Stop'
$env:WSL_UTF8 = '1'
if ($Action -ne 'Features') {
    $root = Split-Path $PSScriptRoot
    . "$root/steps/Windows.ps1"
    . "$root/steps/Network.ps1"
    . "$root/steps/Power.ps1"
    . "$root/steps/Startup.ps1"
    . "$root/steps/Integration.ps1"
    . "$root/lib/Machine.ps1"
    . "$root/mcctl-boot.ps1"
    $config = [pscustomobject]@{
        Id=([guid]$Id).ToString(); Sid=$Sid; Distro=$Distro; DistroId=$DistroId; Mode=$Mode
        NoAutoStart=[bool]$NoAutoStart
        DisableLanConsole=[bool]$DisableLanConsole; DisableLanMinecraft=[bool]$DisableLanMinecraft
        LanPorts=[int[]]($LanPorts -split ',')
        HostIp=$HostIp; Destination=$Destination; KeepAwake=[bool]$KeepAwake; PublicNetwork=[bool]$PublicNetwork
    }
    if ($Action -eq 'Remove') {
        Invoke-McctlMachineLock { Invoke-MachineSetup $config $root -Remove }
        exit 0
    }
    if ($Action -eq 'Network') {
        Invoke-McctlMachineLock { Invoke-MachineSetup $config $root -NetworkOnly }
        exit 0
    }
}
$phaseView = $null
if ($Action -in 'Prepare','Install') {
    . "$PSScriptRoot/Batch.ps1"
    if ($Channel -notmatch '^Local\\mcctl-[a-f0-9-]{36}$' -or
        $Sid -ne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value) {
        throw 'Invalid installer session.'
    }
    # This dedicated process exits after the batch and owns both handles.
    $phaseMap = [IO.MemoryMappedFiles.MemoryMappedFile]::OpenExisting($Channel)
    $phaseView = $phaseMap.CreateViewAccessor()
    Set-AdminPhase $phaseView 'wsl-feature'
}
$feature = Get-WindowsOptionalFeature -Online -FeatureName VirtualMachinePlatform
if ($feature.State -eq 'EnablePending') { exit 3010 }
$wsl = Get-Command "$env:SystemRoot/System32/wsl.exe"
function Invoke-WslFeatureCommand([string[]]$Arguments, [switch]$Quiet) {
    # Windows PowerShell can turn native stderr into a terminating error when redirected.
    $ErrorActionPreference = 'Continue'
    $previousEncoding = [Console]::OutputEncoding
    try {
        # WSL_UTF8 requests UTF-8 output, regardless of the current Windows code page.
        [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
        if ($Quiet) { & $wsl @Arguments *> $null }
        else { & $wsl @Arguments | Out-Host }
        return $LASTEXITCODE
    } finally {
        [Console]::OutputEncoding = $previousEncoding
    }
}

if ($feature.State -ne 'Enabled' -or (Invoke-WslFeatureCommand @('--version') -Quiet) -ne 0) {
    if ($phaseView) { Set-AdminPhase $phaseView 'wsl-install' }
    $code = Invoke-WslFeatureCommand @('--install','--no-distribution')
    if ($code -notin 0,3010) { exit $code }
    if ($feature.State -ne 'Enabled' -or $code -eq 3010) { exit 3010 }
}
if ($phaseView) { Set-AdminPhase $phaseView 'wsl-update' }
$code = Invoke-WslFeatureCommand @('--update')
if ($code -ne 0) { exit $code }
if ($Action -eq 'Prepare') {
    Set-AdminPhase $phaseView 'handoff'
    Wait-BatchRequest $Channel $config
}
if ($phaseView) {
    Set-AdminPhase $phaseView 'integration'
    Invoke-McctlMachineLock {
        Invoke-MachineSetup $config $root -OnPhase { param($Phase) Set-AdminPhase $phaseView $Phase }
    }
}
exit 0
