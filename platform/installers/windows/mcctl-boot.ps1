#requires -Version 5.1
[CmdletBinding()]
param([switch]$Forward, [switch]$AtBoot, [switch]$RestrictedBoot)

function Publish-BootAddress($Owner, [string]$Address, [switch]$AtBoot) {
    # The two boot tasks run in separate batch sessions. Exchange only an address and a timestamp.
    $path = if ($AtBoot) { 'HKCU:\Software\mcctl\Boot' } else { 'HKCU:\Volatile Environment' }
    if ($AtBoot -and !(Test-Path -LiteralPath $path)) { New-Item -Path $path -Force | Out-Null }
    $stamp = [DateTime]::UtcNow.Ticks
    Set-ItemProperty -LiteralPath $path -Name "mcctl-$($Owner.Id)" -Value "$stamp $Address"
}

function Read-BootAddress($Owner, [switch]$AtBoot) {
    $path = if ($AtBoot) { 'HKCU:\Software\mcctl\Boot' } else { 'HKCU:\Volatile Environment' }
    $key = Get-Item -LiteralPath $path -ErrorAction SilentlyContinue
    if (!$key) { return }
    $value = $key.GetValue("mcctl-$($Owner.Id)")
    if ($value -isnot [string] -or $value -notmatch '^(\d{18}) ([0-9.]{7,15})$') { return }
    $stamp = [long]$Matches[1]
    $address = $Matches[2]
    $age = [DateTime]::UtcNow.Ticks - $stamp
    if ($age -lt 0 -or $age -ge [TimeSpan]::FromMinutes(3).Ticks) { return }
    if ($AtBoot) {
        $booted = (Get-CimInstance Win32_OperatingSystem).LastBootUpTime
        if (!$booted -or $stamp -lt $booted.ToUniversalTime().Ticks) { return }
    }
    return $address
}

function Get-BootContext($Owner) {
    $ctx = New-InstallContext (Join-Path $env:LOCALAPPDATA 'mcctl/installer') $PSScriptRoot @{ Resume=$true }
    if ($ctx.State.DistroId -ne $Owner.DistroId -or $ctx.State.Distro -ne $Owner.Distro) {
        throw 'Boot registration mismatch.'
    }
    return $ctx
}

function Test-BootConsole($Owner, [switch]$AtBoot) {
    try { return Test-McctlHealth (Get-BootContext $Owner) -GuestConsole:$AtBoot } catch { return $false }
}

function Start-BootServices($Owner) {
    $ctx = Get-BootContext $Owner
    $docker = Invoke-Linux $ctx @('systemctl','is-active','--quiet','docker') -User root -AllowFailure
    if ($docker.ExitCode -ne 0) { Invoke-Linux $ctx @('systemctl','start','docker') -User root | Out-Null }
    if (!(Test-Router $ctx)) { Invoke-Linux $ctx @('mcctl','router','start') | Out-Null }
    if (!(Get-ServiceReport $ctx).healthy) {
        Invoke-Linux $ctx @('mcctl','console','service','start','--console') | Out-Null
    }
}

function Write-BootTailscaleStatus($Owner) {
    try {
        $ctx = Get-BootContext $Owner
        for ($i=0; $i -lt 4; $i++) {
            $result = Invoke-Linux $ctx @('mcctl','tailscale','status','--json') -AllowFailure
            if ($result.ExitCode -ne 0) { return }
            $status = $result.Output | ConvertFrom-Json -ErrorAction Stop
            if ($status.setUp -isnot [bool] -or !$status.setUp) { return }
            $ready = $status.online -eq $true -and $status.serveConfigured -eq $true
            if ($ready -or $status.container -notin 'running','restarting') { break }
            if ($i -lt 3) { Start-Sleep -Seconds 2 }
        }
        $message = if ($ready) { 'Tailscale ready' }
        elseif ($status.container -eq 'exited') { 'Tailscale stopped' }
        else { 'Tailscale not ready. Check mcctl tailscale status.' }
        Add-Content -LiteralPath (Join-Path $ctx.Directory 'boot.log') -Encoding UTF8 -Value "$(Get-Date -Format o) $message"
    } catch {
        # A sidecar probe cannot interrupt the local console or LAN startup.
        return
    }
}

function Invoke-BootSession($Owner, [switch]$AtBoot) {
    $registration = Find-Distribution $Owner.Distro
    if (!$registration -or $registration.Id -ne $Owner.DistroId) { throw 'WSL registration changed.' }
    $route = Invoke-Wsl @('-d',$Owner.Distro,'--cd','/','--exec','ip','-4','route','get','1')
    $address = Get-RouteSource $route.Output
    for ($i=0; $i -lt 30; $i++) {
        if (Test-BootConsole $Owner -AtBoot:$AtBoot) {
            if ($i -gt 0) {
                $address = Get-RouteSource (Invoke-Wsl @('-d',$Owner.Distro,'--cd','/','--exec','ip','-4','route','get','1')).Output
            }
            Publish-BootAddress $Owner $address -AtBoot:$AtBoot
            Write-BootTailscaleStatus $Owner
            return
        }
        if ($i -eq 3) { Start-BootServices $Owner }
        Start-Sleep -Seconds 2
    }
    throw 'Console did not become ready.'
}

function Invoke-BootForward($Owner, $Attempts=90, [switch]$AtBoot) {
    for ($i=0; $i -lt $Attempts; $i++) {
        $address = Read-BootAddress $Owner -AtBoot:$AtBoot
        if ($address -and (Test-WslNatPeer $address)) {
            $updated = Invoke-McctlMachineLock {
                $installed = Get-MachineState
                if (!$installed -or $installed.Id -ne $Owner.Id -or $installed.DistroId -ne $Owner.DistroId -or
                    ($AtBoot -and $installed.BootStartupPending)) {
                    throw 'Windows integration ownership changed.'
                }
                $registration = Find-Distribution $Owner.Distro
                if (!$registration -or $registration.Id -ne $Owner.DistroId) { throw 'WSL registration changed.' }
                $latest = Read-BootAddress $installed -AtBoot:$AtBoot
                if (!$latest -or !(Test-WslNatPeer $latest)) { return $false }
                Set-McctlForward $installed $latest
                return $true
            }
            if ($updated) { return }
        }
        Start-Sleep -Seconds 2
    }
    throw 'No verified WSL NAT address at logon.'
}

if ($MyInvocation.InvocationName -eq '.') { return }

$ErrorActionPreference = 'Stop'
$env:PSModulePath = [IO.Path]::Combine($PSHOME, 'Modules')
# Installed beside the helper in an administrator-owned Program Files directory.
. "$PSScriptRoot/Network.ps1"
. "$PSScriptRoot/Windows.ps1"
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$owner = Get-MachineState
if (!$owner -or $owner.Sid -ne $identity.User.Value) {
    throw 'No installation for this Windows account.'
}
if ($AtBoot) {
    $principal = [Security.Principal.WindowsPrincipal]::new($identity)
    $administrator = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    if (!$owner.Ready -or $owner.BootStartupPending -or (Get-Process -Id $PID).SessionId -ne 0) {
        throw 'The installation is not ready for noninteractive boot startup.'
    }
    if ($Forward -and !$administrator) { throw 'The boot forwarding action requires an administrator token.' }
    if (!$Forward -and $administrator) {
        if ($RestrictedBoot) { throw 'The boot action still has an administrator token.' }
        # Password tasks can receive a full batch token despite a limited run level.
        # Launch the same protected entry point as a normal user before reading user-owned state.
        $library = Join-Path $PSScriptRoot 'BootToken.dll'
        $file = Get-Item -LiteralPath $library
        if ($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw 'Invalid boot token helper.'
        }
        $null = [Reflection.Assembly]::LoadFrom($library)
        $powershell = [IO.Path]::Combine([Environment]::SystemDirectory, 'WindowsPowerShell\v1.0\powershell.exe')
        $commandLine = '"' + $powershell + '" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' +
            $PSCommandPath + '" -AtBoot -RestrictedBoot'
        exit [McctlWindowsBootToken]::Run($powershell, $commandLine, $PSScriptRoot)
    }
}
if ($Forward) {
    # No guest commands or access to user-selected files in the elevated job.
    Invoke-BootForward $owner -AtBoot:$AtBoot
    exit 0
}

. "$PSScriptRoot/Engine.ps1"
. "$PSScriptRoot/Services.ps1"
$directory = Join-Path $env:LOCALAPPDATA 'mcctl/installer'
$log = Join-Path $directory 'boot.log'
try {
    $lock = [IO.File]::Open((Join-Path $directory 'install.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
} catch [IO.IOException] {
    Add-Content -LiteralPath $log -Encoding UTF8 -Value "$(Get-Date -Format o) Startup deferred while another mcctl operation was running."
    if ($AtBoot) { throw }
    return
}
try {
    $current = Get-MachineState
    if (!$current -or $current.Id -ne $owner.Id -or $current.Sid -ne $owner.Sid) { return }
    if ($AtBoot -and $current.BootStartupPending) { throw 'Boot task configuration is incomplete.' }
    $null = Get-BootContext $current
    Invoke-BootSession $current -AtBoot:$AtBoot
    Add-Content -LiteralPath $log -Encoding UTF8 -Value "$(Get-Date -Format o) Console ready"
} catch {
    Add-Content -LiteralPath $log -Encoding UTF8 -Value "$(Get-Date -Format o) Startup failed. Check WSL and console status."
    throw
} finally {
    $lock.Dispose()
}
