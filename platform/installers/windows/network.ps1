#requires -Version 5.1
[CmdletBinding()]
param(
    [ValidateSet('Enabled','Disabled')][string]$LanConsole,
    [ValidateSet('Enabled','Disabled')][string]$LanMinecraft,
    [ValidateSet('en','ko','ja')][string]$Locale,
    [switch]$Json
)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/lib/Engine.ps1"
. "$PSScriptRoot/steps/Windows.ps1"
. "$PSScriptRoot/steps/Network.ps1"
. "$PSScriptRoot/steps/Integration.ps1"
. "$PSScriptRoot/mcctl-boot.ps1"
. "$PSScriptRoot/lib/Runtime.ps1"

$options = @{ Resume = $true; LanConsole = $LanConsole; LanMinecraft = $LanMinecraft; Locale = $Locale }
$status = Invoke-WindowsRuntimeOperation $PSScriptRoot $options {
    param($Context)
    if ($LanConsole -or $LanMinecraft) {
        $owner = Get-WindowsRuntimeOwner $Context
        $ports = @()
        if ($LanConsole) { $ports += 5000 }
        if ($LanMinecraft) { $ports += 25565 }
        Update-WindowsLan $Context $owner -Ports $ports
    }
    Get-WindowsLanStatus $Context
}
if ($Json) { $status | ConvertTo-Json -Depth 4; return }
Write-Host "Windows LAN address: $($status.HostIp)"
foreach ($service in $status.Services) {
    $result = if ($service.Configured) { 'configured' } elseif ($service.Pending) { 'needs repair' } else { 'disabled' }
    Write-Host "$($service.Name) (TCP $($service.Port)): $result"
}
