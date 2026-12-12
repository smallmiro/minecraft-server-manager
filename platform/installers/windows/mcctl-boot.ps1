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

function Test-BootConsole {
    try {
        $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:5000' -TimeoutSec 3 -MaximumRedirection 0
        return $r.StatusCode -eq 200
    } catch { return $false }
}

function Invoke-BootSession($Owner) {
    $registration = Find-Distribution $Owner.Distro
    if (!$registration -or $registration.Id -ne $Owner.DistroId) { throw 'WSL registration changed.' }
    $route = Invoke-Wsl @('-d',$Owner.Distro,'--cd','/','--exec','ip','-4','route','get','1')
    $address = Get-RouteSource $route.Output
    Publish-BootAddress $Owner $address
    for ($i=0; $i -lt 45; $i++) {
        if (Test-BootConsole) { return }
        Start-Sleep -Seconds 2
    }
    throw 'Console did not become ready.'
}

function Invoke-BootForward($Owner, $Attempts=90) {
    for ($i=0; $i -lt $Attempts; $i++) {
        $address = Read-BootAddress $Owner
        if ($address -and (Test-WslNatPeer $address)) {
            Set-McctlForward $Owner $address
            return
        }
        Start-Sleep -Seconds 2
    }
    throw 'No verified WSL NAT address at logon.'
}

if ($MyInvocation.InvocationName -eq '.') { return }

$ErrorActionPreference = 'Stop'
# Installed beside the helper in an administrator-owned Program Files directory.
. "$PSScriptRoot/Network.ps1"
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
. "$PSScriptRoot/Windows.ps1"
$log = Join-Path $env:LOCALAPPDATA 'mcctl/installer/boot.log'
try {
    Invoke-BootSession $owner
    Add-Content -LiteralPath $log -Encoding UTF8 -Value "$(Get-Date -Format o) Console ready"
} catch {
    Add-Content -LiteralPath $log -Encoding UTF8 -Value "$(Get-Date -Format o) Startup failed. Check WSL and console status."
    throw
}
