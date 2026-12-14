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
$feature = Get-WindowsOptionalFeature -Online -FeatureName VirtualMachinePlatform
if ($feature.State -eq 'EnablePending') { exit 3010 }
& "$env:SystemRoot/System32/wsl.exe" --version *> $null
if ($feature.State -ne 'Enabled' -or $LASTEXITCODE -ne 0) {
    & "$env:SystemRoot/System32/wsl.exe" --install --no-distribution
    if ($LASTEXITCODE -notin 0,3010) { exit $LASTEXITCODE }
    if ($feature.State -ne 'Enabled' -or $LASTEXITCODE -eq 3010) { exit 3010 }
}
& "$env:SystemRoot/System32/wsl.exe" --update
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
if ($Action -eq 'Prepare') {
    . "$PSScriptRoot/Batch.ps1"
    Wait-BatchRequest $Channel $config
}
if ($Action -in 'Install','Prepare') { Invoke-McctlMachineLock { Invoke-MachineSetup $config $root } }
exit 0
