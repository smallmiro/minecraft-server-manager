#requires -Version 5.1
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$McctlSpec,
    [ValidateSet('en','ko','ja')][string]$Locale
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
. "$PSScriptRoot/lib/Engine.ps1"
. "$PSScriptRoot/steps/Windows.ps1"
. "$PSScriptRoot/steps/Distro.ps1"
. "$PSScriptRoot/steps/Services.ps1"
. "$PSScriptRoot/lib/Wizard.ps1"
. "$PSScriptRoot/lib/Inspection.ps1"

$directory = Join-Path $env:LOCALAPPDATA 'mcctl/installer'
Get-WindowsSetupInspection $directory $PSScriptRoot $McctlSpec $Locale | ConvertTo-Json -Depth 5 -Compress
