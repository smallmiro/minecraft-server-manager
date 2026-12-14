#requires -Version 5.1
[CmdletBinding()]
param([switch]$Forward)

function Publish-BootAddress($Owner, [string]$Address) {
    # Volatile Environment is per logon. Never put executable data into the request.
    $stamp = [DateTime]::UtcNow.Ticks
    Set-ItemProperty -LiteralPath 'HKCU:\Volatile Environment' -Name "mcctl-$($Owner.Id)" -Value "$stamp $Address"
}

function Read-BootAddress($Owner) {
    $key = Get-Item -LiteralPath 'HKCU:\Volatile Environment' -ErrorAction SilentlyContinue
    if (!$key) { return }
    $value = $key.GetValue("mcctl-$($Owner.Id)")
    if ($value -isnot [string] -or $value -notmatch '^(\d{18}) ([0-9.]{7,15})$') { return }
    $age = [DateTime]::UtcNow.Ticks - [long]$Matches[1]
    if ($age -ge 0 -and $age -lt [TimeSpan]::FromMinutes(3).Ticks) { return $Matches[2] }
}

function Get-BootContext($Owner) {
    $ctx = New-InstallContext (Join-Path $env:LOCALAPPDATA 'mcctl/installer') $PSScriptRoot @{ Resume=$true }
    if ($ctx.State.DistroId -ne $Owner.DistroId -or $ctx.State.Distro -ne $Owner.Distro) {
        throw 'Boot registration mismatch.'
    }
    return $ctx
}

function Test-BootConsole($Owner) {
    try { return Test-McctlHealth (Get-BootContext $Owner) } catch { return $false }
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

function Invoke-BootSession($Owner) {
    $registration = Find-Distribution $Owner.Distro
    if (!$registration -or $registration.Id -ne $Owner.DistroId) { throw 'WSL registration changed.' }
    $route = Invoke-Wsl @('-d',$Owner.Distro,'--cd','/','--exec','ip','-4','route','get','1')
    $address = Get-RouteSource $route.Output
    for ($i=0; $i -lt 30; $i++) {
        if (Test-BootConsole $Owner) {
            if ($i -gt 0) {
                $address = Get-RouteSource (Invoke-Wsl @('-d',$Owner.Distro,'--cd','/','--exec','ip','-4','route','get','1')).Output
            }
            Publish-BootAddress $Owner $address
            Write-BootTailscaleStatus $Owner
            return
        }
        if ($i -eq 3) { Start-BootServices $Owner }
        Start-Sleep -Seconds 2
    }
    throw 'Console did not become ready.'
}

function Invoke-BootForward($Owner, $Attempts=90) {
    for ($i=0; $i -lt $Attempts; $i++) {
        $address = Read-BootAddress $Owner
        if ($address -and (Test-WslNatPeer $address)) {
            $updated = Invoke-McctlMachineLock {
                $installed = Get-MachineState
                if (!$installed -or $installed.Id -ne $Owner.Id -or $installed.DistroId -ne $Owner.DistroId) {
                    throw 'Windows integration ownership changed.'
                }
                $registration = Find-Distribution $Owner.Distro
                if (!$registration -or $registration.Id -ne $Owner.DistroId) { throw 'WSL registration changed.' }
                $latest = Read-BootAddress $installed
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
# Installed beside the helper in an administrator-owned Program Files directory.
. "$PSScriptRoot/Network.ps1"
. "$PSScriptRoot/Windows.ps1"
$owner = Get-MachineState
if (!$owner -or $owner.Sid -ne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value) {
    throw 'No installation for this Windows account.'
}
if ($Forward) {
    # No guest commands or access to user-selected files in the elevated job.
    Invoke-BootForward $owner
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
    return
}
try {
    $current = Get-MachineState
    if (!$current -or $current.Id -ne $owner.Id -or $current.Sid -ne $owner.Sid) { return }
    $null = Get-BootContext $current
    Invoke-BootSession $current
    Add-Content -LiteralPath $log -Encoding UTF8 -Value "$(Get-Date -Format o) Console ready"
} catch {
    Add-Content -LiteralPath $log -Encoding UTF8 -Value "$(Get-Date -Format o) Startup failed. Check WSL and console status."
    throw
} finally {
    $lock.Dispose()
}
