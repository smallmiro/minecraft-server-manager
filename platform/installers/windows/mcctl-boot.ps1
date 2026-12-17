#requires -Version 5.1
[CmdletBinding()]
param([switch]$Forward, [switch]$AtBoot, [switch]$RestrictedBoot, [string]$BootControlChannel)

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
    $forwardPending = $false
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
                if ((Get-McctlLanPorts $installed) -and
                    !(Get-NetIPAddress -AddressFamily IPv4 -IPAddress $installed.HostIp -ErrorAction SilentlyContinue)) { return $false }
                Set-McctlForward $installed $latest
                return !(Get-McctlLanPorts $installed | Where-Object { !(Test-McctlForwardListener $installed $_) })
            }
            if ($updated) { return }
            $forwardPending = $true
        }
        Start-Sleep -Seconds 2
    }
    if ($forwardPending) { throw 'Windows LAN forwarding did not open the configured ports.' }
    throw 'No verified WSL NAT address at logon.'
}

function Invoke-RestrictedBootWorker($ScriptPath, [Security.Principal.SecurityIdentifier]$OwnerSid) {
    $name = 'mcctl-boot-' + [guid]::NewGuid().ToString('N')
    $acl = [IO.Pipes.PipeSecurity]::new()
    $network = [Security.Principal.SecurityIdentifier]::new('S-1-5-2')
    $acl.AddAccessRule([IO.Pipes.PipeAccessRule]::new($network, 'FullControl', 'Deny'))
    $acl.AddAccessRule([IO.Pipes.PipeAccessRule]::new($OwnerSid, 'FullControl', 'Allow'))
    $pipe = [IO.Pipes.NamedPipeServerStream]::new($name, 'InOut', 1, 'Byte', 'Asynchronous', 0, 0, $acl)
    try {
        $system = [Environment]::SystemDirectory
        $powershell = Join-Path $system 'WindowsPowerShell/v1.0/powershell.exe'
        $invocation = "& '" + $ScriptPath.Replace("'", "''") + "' -AtBoot -RestrictedBoot -BootControlChannel '$name'"
        $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($invocation))
        $command = '"\"' + $powershell + '\" -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ' + $encoded + '"'
        Start-Process -FilePath (Join-Path $system 'runas.exe') -ArgumentList '/trustlevel:0x20000',$command -WindowStyle Hidden

        if (!$pipe.WaitForConnectionAsync().Wait(15000)) {
            throw 'Windows could not start the reduced-privilege mcctl worker. Check the Run As command and try manual startup.'
        }
        # RunAs reports launch status only. The worker sends one byte after checking the services.
        $result = [byte[]]::new(1)
        $read = $pipe.ReadAsync($result, 0, 1)
        if (!$read.Wait(240000) -or $read.Result -ne 1 -or $result[0] -ne 0) { return 1 }
        return 0
    } finally {
        $pipe.Dispose()
    }
}

function Connect-BootWorkerChannel([string]$Name) {
    if ($Name -cnotmatch '^mcctl-boot-[0-9a-f]{32}$') { throw 'Invalid boot worker channel.' }
    $pipe = [IO.Pipes.NamedPipeClientStream]::new('.', $Name, 'InOut', 'Asynchronous', 'Identification')
    try {
        $pipe.Connect(10000)
        $finished = [Threading.ManualResetEventSlim]::new($false)
        $watcher = [PowerShell]::Create()
        # Task Scheduler can stop the launcher without stopping the process created by RunAs.
        # The pipe closes when Task Scheduler stops the launcher.
        $null = $watcher.AddScript({
            param($Channel, $Finished)
            try { $null = $Channel.ReadByte() }
            finally {
                if (!$Finished.IsSet) {
                    $taskkill = Join-Path ([Environment]::SystemDirectory) 'taskkill.exe'
                    try { & $taskkill /PID $PID /T /F *> $null }
                    finally { [Environment]::Exit(1) }
                }
            }
        }).AddArgument($pipe).AddArgument($finished).BeginInvoke()
        return [pscustomobject]@{ Pipe=$pipe; Finished=$finished; Watcher=$watcher }
    } catch {
        $pipe.Dispose()
        throw
    }
}

function Complete-BootWorkerChannel($Channel, [byte]$Result) {
    $Channel.Finished.Set()
    try {
        $Channel.Pipe.WriteByte($Result)
        $Channel.Pipe.Flush()
    } finally {
        $Channel.Pipe.Dispose()
        $Channel.Watcher.Dispose()
        $Channel.Finished.Dispose()
    }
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
if ($RestrictedBoot -and (!$AtBoot -or $Forward)) { throw 'Unexpected restricted startup arguments.' }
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
        exit (Invoke-RestrictedBootWorker $PSCommandPath $identity.User)
    }
}
if ($Forward) {
    # No guest commands or access to user-selected files in the elevated job.
    Invoke-BootForward $owner -AtBoot:$AtBoot
    exit 0
}

$channel = if ($RestrictedBoot) { Connect-BootWorkerChannel $BootControlChannel }
$result = 1
try {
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
        $result = 0
    } catch {
        Add-Content -LiteralPath $log -Encoding UTF8 -Value "$(Get-Date -Format o) Startup failed. Check WSL and console status."
        throw
    } finally {
        $lock.Dispose()
    }
} finally {
    if ($channel) { Complete-BootWorkerChannel $channel $result }
}
