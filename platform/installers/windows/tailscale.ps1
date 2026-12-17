#requires -Version 5.1
<#
.SYNOPSIS
Manage the Tailscale sidecar in the Windows installation's WSL 2 distro.
.PARAMETER Action
Choose status, setup, start, or stop. Setup uses the guest CLI's masked terminal prompt.
.PARAMETER Json
Return structured status without the enrollment URL.
#>
[CmdletBinding()]
param(
    [ValidateSet('setup','status','start','stop')][string]$Action = 'status',
    [ValidateSet('en','ko','ja')][string]$Locale,
    [switch]$Json
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/lib/Engine.ps1"
. "$PSScriptRoot/steps/Windows.ps1"
. "$PSScriptRoot/steps/Network.ps1"
. "$PSScriptRoot/lib/Runtime.ps1"
. "$PSScriptRoot/lib/Tailscale.ps1"

Invoke-WindowsRuntimeOperation $PSScriptRoot @{ Resume = $true; Locale = $Locale } {
    param($Context)
    $owner = Get-WindowsRuntimeOwner $Context
    Invoke-WindowsTailscale $Context $owner -Action $Action -Json:$Json
}
