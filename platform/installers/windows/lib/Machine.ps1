function Remove-BootFiles($Owner) {
    $folder = Get-BootDirectory $Owner
    if (!(Test-Path -LiteralPath $folder)) { return }
    if ((Get-Item -LiteralPath $folder).Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw 'Unexpected link in boot directory.'
    }
    foreach ($file in 'mcctl-boot.ps1','Network.ps1','Engine.ps1','Windows.ps1','Services.ps1') {
        [IO.File]::Delete((Join-Path $folder $file))
    }
    if (!(Get-ChildItem -LiteralPath $folder -Force)) { [IO.Directory]::Delete($folder) }
}

function Invoke-MachineSetup($Config, $Root, [switch]$Remove, [switch]$NetworkOnly) {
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
    if (!(Test-WslNatPeer $Config.Destination)) { throw 'Invalid WSL NAT destination.' }
    if (!(Get-NetIPAddress -AddressFamily IPv4 -IPAddress $Config.HostIp -ErrorAction SilentlyContinue)) {
        throw 'The LAN address is no longer assigned to this computer.'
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
    foreach ($key in 'DisableLanConsole','DisableLanMinecraft') {
        $owner | Add-Member NoteProperty $key ([bool]$Config.$key) -Force
    }
    if ($NetworkOnly) {
        Save-MachineState $owner
        Set-McctlForward $owner $Config.Destination
        Set-McctlFirewall $owner
        if (!(Test-McctlLanResources $owner $Config.Destination)) { throw 'Windows LAN integration verification failed.' }
        return
    }
    $owner.Ready = $false
    Save-MachineState $owner
    if (!$owner.NoAutoStart) { Install-BootFiles $owner $Root }
    Set-McctlStartup $owner
    Set-McctlForward $owner $Config.Destination
    Set-McctlFirewall $owner
    Set-McctlPower $owner
    $owner.Ready = $true
    $probe = @{ State=$owner; InstallerRoot=$Root }
    if (!(Test-SystemResources $probe $owner $Config.Destination)) { throw 'Windows integration verification failed.' }
    Save-MachineState $owner
}
