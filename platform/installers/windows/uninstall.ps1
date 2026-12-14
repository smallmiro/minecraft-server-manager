#requires -Version 5.1
<#
.SYNOPSIS
Remove the Windows integration. Existing WSL distributions and their data are always kept.
.PARAMETER KeepDistro
Skip the deletion prompt and keep the dedicated WSL distribution.
.PARAMETER ExportPath
New backup file for a dedicated distro. Deletion still requires typing its exact name.
#>
[CmdletBinding()]
param([switch]$KeepDistro, [string]$ExportPath, [string]$Locale)
$ErrorActionPreference = 'Stop'
if ([Console]::IsOutputRedirected) { [Console]::OutputEncoding = New-Object Text.UTF8Encoding($false) }
. "$PSScriptRoot/lib/Engine.ps1"
. "$PSScriptRoot/steps/Windows.ps1"
. "$PSScriptRoot/steps/Settings.ps1"
. "$PSScriptRoot/steps/Guest.ps1"
. "$PSScriptRoot/steps/Network.ps1"
. "$PSScriptRoot/steps/Integration.ps1"
. "$PSScriptRoot/steps/Removal.ps1"

$directory = Join-Path $env:LOCALAPPDATA 'mcctl/installer'
$path = Join-Path $directory 'state.json'
if (!(Test-Path -LiteralPath $path -PathType Leaf)) {
    Write-Host (Get-InstallerOperationMessages $PSScriptRoot $path $Locale).RemoveMissing
    exit 0
}
try { $lock = [IO.File]::Open((Join-Path $directory 'install.lock'), 'OpenOrCreate', 'ReadWrite', 'None') }
catch [IO.IOException] { throw (Get-InstallerOperationMessages $PSScriptRoot $path $Locale).OperationBusy }
try {
    $context = New-InstallerOperationContext $directory $PSScriptRoot @{ Resume=$true; Locale=$Locale }
    Remove-McctlInstallation $context -KeepDistro:$KeepDistro -ExportPath $ExportPath
    Remove-InstallResume $context
    [IO.File]::Delete((Join-Path $directory 'resume.clixml'))
    foreach ($file in 'credentials.clixml','credentials.clixml.tmp','credentials.clixml.bak') {
        [IO.File]::Delete((Join-Path $directory $file))
    }
    [IO.File]::Delete($path)
    Write-StepProgress $context $context.Messages.RemoveDone
} finally { $lock.Dispose() }
