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
param([switch]$KeepDistro, [string]$ExportPath, [ValidateSet('en','ko','ja')][string]$Locale)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/lib/Engine.ps1"
. "$PSScriptRoot/steps/Windows.ps1"
. "$PSScriptRoot/steps/Settings.ps1"
. "$PSScriptRoot/steps/Guest.ps1"
. "$PSScriptRoot/steps/Network.ps1"
. "$PSScriptRoot/steps/Integration.ps1"
. "$PSScriptRoot/steps/Removal.ps1"

$directory = Join-Path $env:LOCALAPPDATA 'mcctl/installer'
$path = Join-Path $directory 'state.json'
if (!(Test-Path -LiteralPath $path -PathType Leaf)) { Write-Host 'No recorded installation.'; exit 0 }
$lock = [IO.File]::Open((Join-Path $directory 'install.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
try {
    $context = New-InstallContext $directory $PSScriptRoot @{ Resume=$true; Locale=$Locale }
    Remove-McctlInstallation $context -KeepDistro:$KeepDistro -ExportPath $ExportPath
    $key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce'
    $resume = Get-ItemPropertyValue -LiteralPath $key -Name 'mcctlInstall' -ErrorAction SilentlyContinue
    $locations = @((Join-Path $PSScriptRoot 'install.ps1'), (Join-Path $PSScriptRoot 'Wizard.ps1'))
    if ($context.State.ResumeRoot) { $locations += Join-Path $context.State.ResumeRoot 'install.ps1' }
    if ($resume -and ($locations | Where-Object { $resume.Contains($_) })) {
        Remove-ItemProperty -LiteralPath $key -Name 'mcctlInstall'
    }
    [IO.File]::Delete((Join-Path $directory 'resume.clixml'))
    foreach ($file in 'credentials.clixml','credentials.clixml.tmp','credentials.clixml.bak') {
        [IO.File]::Delete((Join-Path $directory $file))
    }
    [IO.File]::Delete($path)
    Write-StepProgress $context 'Windows integration removed.'
} finally { $lock.Dispose() }
