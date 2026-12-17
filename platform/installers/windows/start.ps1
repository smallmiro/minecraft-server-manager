#requires -Version 5.1
[CmdletBinding()]
param([switch]$Open, [string]$Locale)
$ErrorActionPreference = 'Stop'
if ([Console]::IsOutputRedirected) { [Console]::OutputEncoding = New-Object Text.UTF8Encoding($false) }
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
    Write-Host $Context.Messages.Dashboard
    if ($Open) {
        try { $status = Get-WindowsLanStatus $Context }
        catch { Write-Warning $Context.Messages.LanUnavailable; return }
        Write-WindowsLanStatus $status $Context.Messages -AddressesOnly
    }
}
