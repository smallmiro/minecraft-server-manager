#requires -Version 5.1
[CmdletBinding()]
param([switch]$Open, [ValidateSet('en','ko','ja')][string]$Locale)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/lib/Engine.ps1"
. "$PSScriptRoot/steps/Windows.ps1"
. "$PSScriptRoot/steps/Services.ps1"
. "$PSScriptRoot/steps/Network.ps1"
. "$PSScriptRoot/steps/Integration.ps1"
. "$PSScriptRoot/mcctl-boot.ps1"
. "$PSScriptRoot/lib/Runtime.ps1"

Invoke-WindowsRuntimeOperation $PSScriptRoot @{ Resume = $true; Locale = $Locale } {
    param($Context)
    Start-WindowsMcctl $Context -Open:$Open
}
Write-Host 'Console ready at http://localhost:5000'
