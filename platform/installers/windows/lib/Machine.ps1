function Remove-BootFiles($Owner) {
    $folder = Get-BootDirectory $Owner
    if (!(Test-Path -LiteralPath $folder)) { return }
    if ((Get-Item -LiteralPath $folder).Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw 'Unexpected link in boot directory.'
    }
    foreach ($file in 'mcctl-boot.ps1','Network.ps1','Engine.ps1','Windows.ps1','Services.ps1','BootToken.dll') {
        [IO.File]::Delete((Join-Path $folder $file))
    }
    if (!(Get-ChildItem -LiteralPath $folder -Force)) { [IO.Directory]::Delete($folder) }
}

function Invoke-MachineSetup($Config, $Root, [switch]$Remove, [switch]$NetworkOnly, [scriptblock]$OnPhase = {}) {
    $owner = Get-MachineState
    if ($Config.Sid -ne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value -or
        ($owner -and ($owner.Id -ne $Config.Id -or $owner.Sid -ne $Config.Sid))) {
        throw 'This integration belongs to another account or installation.'
    }
    if ($Remove) {
        if (!$owner) { return }
        Remove-McctlStartup $owner
        Remove-McctlFirewall $owner
        Remove-McctlForward $owner
        Restore-McctlPower $owner
        Remove-BootFiles $owner
        Remove-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\mcctl\Installer' -Name State
        return
    }
    if ($NetworkOnly -and (!$owner -or !$owner.Ready)) {
        throw 'Windows integration must finish setup or repair before managing LAN access.'
    }
    $registration = Find-Distribution $Config.Distro
    if (!$registration -or $registration.Id -ne $Config.DistroId -or $registration.Version -ne 2) {
        throw 'Windows integration cannot use a changed WSL registration.'
    }
    if ($owner) {
        foreach ($field in 'Distro','DistroId','Mode','HostIp','PublicNetwork','KeepAwake','NoAutoStart') {
            if ($owner.$field -ne $Config.$field) { throw "Cannot change $field while integration is installed." }
        }
    } else {
        $owner = [pscustomobject]@{
            Id=$Config.Id; Sid=$Config.Sid; Distro=$Config.Distro; DistroId=$Config.DistroId
            Mode=$Config.Mode; HostIp=$Config.HostIp; PublicNetwork=$Config.PublicNetwork
            KeepAwake=$Config.KeepAwake; NoAutoStart=$Config.NoAutoStart; Power=$null; Tasks=@(); Rules=@(); Ports=@(); Ready=$false
        }
    }
    $ports = if ($NetworkOnly) { @($Config.LanPorts) } else { @(5000,25565) }
    if (5000 -in $ports) { $owner | Add-Member NoteProperty DisableLanConsole ([bool]$Config.DisableLanConsole) -Force }
    if (25565 -in $ports) { $owner | Add-Member NoteProperty DisableLanMinecraft ([bool]$Config.DisableLanMinecraft) -Force }
    if ($NetworkOnly) {
        if (!$owner.NoAutoStart -or 'mcctl-boot-at-startup' -in $owner.Tasks) { Install-BootFiles $owner $Root }
        Save-MachineState $owner
        $active = @(Get-McctlLanPorts $owner)
        $disabled = @($ports | Where-Object { $_ -notin $active })
        if ($disabled.Count) {
            Set-McctlFirewall $owner -Ports $disabled
            Set-McctlForward $owner $null -Ports $disabled
        }
        $enabled = @($ports | Where-Object { $_ -in $active })
        $destination = $null
        if ($enabled.Count) {
            if (!$Config.Destination) { throw 'Start WSL and retry enabling LAN access for the remaining services.' }
            $destination = Read-BootAddress $owner
            Assert-McctlLanAddress $owner.HostIp $destination
            Set-McctlForward $owner $destination -Ports $enabled
            Set-McctlFirewall $owner -Ports $enabled
        }
        if (!(Wait-McctlLanResources $owner $destination -Ports $ports)) { throw 'Windows LAN integration verification failed.' }
        return
    }
    & $OnPhase 'lan-address'
    Assert-McctlLanAddress $Config.HostIp $Config.Destination
    & $OnPhase 'startup'
    $owner.Ready = $false
    Save-MachineState $owner
    if (!$owner.NoAutoStart -or 'mcctl-boot-at-startup' -in $owner.Tasks) { Install-BootFiles $owner $Root }
    Set-McctlStartup $owner
    & $OnPhase 'forwarding'
    Set-McctlForward $owner $Config.Destination
    & $OnPhase 'firewall'
    Set-McctlFirewall $owner
    & $OnPhase 'lan-check'
    if (!(Wait-McctlLanResources $owner $Config.Destination)) { throw 'Windows LAN integration verification failed.' }
    & $OnPhase 'power'
    Set-McctlPower $owner
    & $OnPhase 'verification'
    $owner.Ready = $true
    $probe = @{ State=$owner; InstallerRoot=$Root }
    if (!(Test-SystemResources $probe $owner $Config.Destination)) { throw 'Windows integration verification failed.' }
    Save-MachineState $owner
}

function Assert-McctlLanAddress([string]$HostIp, [string]$Destination) {
    if (!(Test-WslNatPeer $Destination)) { throw 'The verified WSL NAT address is missing or out of date. Start mcctl and retry.' }
    if (!(Get-NetIPAddress -AddressFamily IPv4 -IPAddress $HostIp -ErrorAction SilentlyContinue)) {
        throw 'The LAN address is no longer assigned to this computer.'
    }
}
