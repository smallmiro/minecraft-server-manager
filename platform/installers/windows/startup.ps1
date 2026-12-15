#requires -Version 5.1
<#
.SYNOPSIS
Manage optional mcctl startup before Windows sign-in.
.PARAMETER Action
Show status, enable startup (or update its Windows password), or disable it.
#>
[CmdletBinding()]
param(
    [ValidateSet('status','enable','disable')][string]$Action = 'status',
    [string]$Locale,
    [switch]$Json
)

$ErrorActionPreference = 'Stop'
$originalModulePath = $env:PSModulePath
try {
    $env:PSModulePath = [IO.Path]::Combine($PSHOME, 'Modules')
    if ([Console]::IsOutputRedirected) { [Console]::OutputEncoding = New-Object Text.UTF8Encoding($false) }
    . "$PSScriptRoot/lib/Engine.ps1"
    . "$PSScriptRoot/steps/Windows.ps1"
    . "$PSScriptRoot/steps/Network.ps1"
    . "$PSScriptRoot/steps/Startup.ps1"
    . "$PSScriptRoot/lib/Runtime.ps1"

    $statePath = Join-Path $env:LOCALAPPDATA 'mcctl/installer/state.json'
    $messages = Get-InstallerOperationMessages $PSScriptRoot $statePath $Locale
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = [Security.Principal.WindowsPrincipal]::new($identity)
    if ($Action -ne 'status' -and !$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        $arguments = @('-NoProfile','-ExecutionPolicy','Bypass','-File',$PSCommandPath,'-Action',$Action)
        if ($Locale) { $arguments += @('-Locale',$Locale) }
        $commandLine = ($arguments | ForEach-Object { ConvertTo-NativeArgument $_ }) -join ' '
        try {
            $child = Start-Process -FilePath (Get-BootPowerShellPath) `
                -ArgumentList $commandLine -Verb RunAs -PassThru -Wait
        } catch {
            throw $messages.BootStartupElevation
        }
        if ($child.ExitCode) { throw $messages.BootStartupFailed }
        exit 0
    }

    Invoke-WindowsRuntimeOperation $PSScriptRoot @{ Resume = $true; Locale = $Locale } {
        param($Context)
        $owner = Get-WindowsRuntimeOwner $Context
        if (!$owner.Ready) { throw $messages.BootStartupNotReady }
        if ($Action -eq 'status') {
            $state = Get-McctlBootStartupStatus $owner $PSScriptRoot
            if ($Json) { @{ state=$state } | ConvertTo-Json -Compress }
            else { Write-Host $messages.("BootStartup" + $state) }
            return
        }
        $operation = $Action
        $credential = $null
        if ($operation -eq 'enable') {
            if ([Console]::IsInputRedirected) { throw $messages.BootStartupConsole }
            $policy = Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System' -Name EnableLUA -ErrorAction SilentlyContinue
            if ($identity.User.Value -match '-500$' -or $policy.EnableLUA -eq 0) { throw $messages.BootStartupSplitToken }
            $secret = Read-Host $messages.BootStartupPassword -AsSecureString
            if (!$secret -or !$secret.Length) { throw $messages.BootStartupPasswordRequired }
            $credential = [pscredential]::new($identity.Name, $secret)
        }
        try {
            Invoke-McctlMachineLock {
                $current = Get-WindowsRuntimeOwner $Context
                if (!$current.Ready -or $current.Id -ne $owner.Id) { throw $messages.BootStartupNotReady }
                if ($operation -eq 'enable') { Set-McctlBootStartup $current $PSScriptRoot $credential }
                else { Remove-McctlBootStartup $current }
            }
        } finally {
            if ($secret) { $secret.Dispose() }
        }
        if ($operation -eq 'enable') { Write-Host $messages.BootStartupEnabled }
        else { Write-Host $messages.BootStartupDisabled }
    }
} finally {
    $env:PSModulePath = $originalModulePath
}
