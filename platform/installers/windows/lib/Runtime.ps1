. "$PSScriptRoot/InstallerLanguage.ps1"

function Get-WindowsRuntimeOwner($Context) {
    $state = $Context.State
    $owner = Get-MachineState
    if (!$state.Integration.Id -or !$owner -or $owner.Id -ne $state.Integration.Id -or
        $owner.DistroId -ne $state.DistroId -or
        $owner.Sid -ne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value) {
        throw (Get-InstallerContextMessages $Context).RuntimeOwner
    }
    $registration = Find-Distribution $state.Distro
    if (!$registration -or $registration.Id -ne $state.DistroId -or $registration.Version -ne 2) {
        throw (Get-InstallerContextMessages $Context).RuntimeRegistration
    }
    return $owner
}

function Update-WindowsLan($Context, $Owner, [int[]]$Ports = @(5000,25565)) {
    $state = $Context.State
    $targetPorts = @(Get-McctlLanPorts $state)
    $appliedPorts = @(Get-McctlLanPorts $Owner)
    $destination = $null
    if ($Ports | Where-Object { $_ -in $targetPorts }) {
        try { $destination = Get-GuestAddress $Context }
        catch {
            # A combined request can still close the ports that do not need a guest address.
            if (!($Ports | Where-Object { $_ -notin $targetPorts })) {
                throw (Get-InstallerContextMessages $Context).LanGuestAddress
            }
        }
    }
    $changed = $Ports | Where-Object { ($_ -in $targetPorts) -ne ($_ -in $appliedPorts) }
    if ($Owner.Ready -and !$changed -and (Test-McctlLanResources $Owner $destination -Ports $Ports)) { return }

    # Persist the requested configuration so a partial UAC operation can be retried.
    Save-InstallState $Context
    if ($destination) { Publish-BootAddress $Owner $destination }
    $code = Invoke-SystemBatch $Context Network $destination -Ports $Ports
    if ($code -ne 0) { throw ((Get-InstallerContextMessages $Context).LanApply -f $code) }
    $owner = Get-WindowsRuntimeOwner $Context
    if (!$owner.Ready) { throw (Get-InstallerContextMessages $Context).LanIncomplete }
    $state.Integration = $owner
    Save-InstallState $Context
}

function Start-WindowsMcctl($Context, [switch]$Open) {
    $owner = Get-WindowsRuntimeOwner $Context
    try { Invoke-BootSession $owner }
    catch { throw (Get-InstallerContextMessages $Context).DashboardUnavailable }
    Update-WindowsLan $Context $owner
    if ($Open) {
        try { Start-Process -FilePath 'http://localhost:5000' }
        catch { throw (Get-InstallerContextMessages $Context).DashboardBrowser }
    }
}

function Get-WindowsLanStatus($Context) {
    $owner = Get-WindowsRuntimeOwner $Context
    $enabled = @(Get-McctlLanPorts $owner)
    $services = foreach ($port in 5000,25565) {
        $name = if ($port -eq 5000) { 'mcctl-console' } else { 'mcctl-router' }
        $entry = $owner.Ports | Where-Object Port -eq $port
        $rule = Get-NetFirewallRule -Name $name -ErrorAction SilentlyContinue
        $forward = Get-ForwardTarget $owner.HostIp $port
        $configured = $owner.Ready -and $port -in $enabled -and $entry.Destination -and
            $forward -eq "$($entry.Destination)/$port" -and (Test-McctlForwardListener $owner $port) -and
            (Test-McctlRule $owner $rule $port)
        $ownedRule = $name -in $owner.Rules -and $rule -and $rule.Description -eq $owner.Id
        $pending = if ($port -in $enabled) { !$configured } else {
            $ownedRule -or (Test-RecordedTarget $entry $forward)
        }
        [pscustomobject]@{
            Name = if ($port -eq 5000) { 'console' } else { 'minecraft' }
            Port = $port
            Enabled = $port -in $enabled
            Configured = $configured
            Pending = [bool]$pending
        }
    }
    return [pscustomobject]@{
        HostIp = $owner.HostIp
        PublicNetwork = [bool]$owner.PublicNetwork
        Services = @($services)
    }
}

function Write-WindowsLanStatus($Status, $Messages, [switch]$AddressesOnly) {
    if (!$AddressesOnly) { Write-Host ($Messages.LanHost -f $Status.HostIp) }
    foreach ($service in $Status.Services) {
        $isConsole = $service.Name -eq 'console'
        $name = if ($isConsole) { $Messages.LanConsole } else { $Messages.LanMinecraft }
        if (!$AddressesOnly) {
            $result = if ($service.Configured) { $Messages.LanConfigured }
            elseif ($service.Pending) { $Messages.LanNeedsRepair }
            else { $Messages.LanDisabled }
            Write-Host ($Messages.LanService -f $name, $service.Port, $result)
        }
        if ($service.Configured -and !$service.Pending -and $Status.HostIp) {
            $format = if ($isConsole) { $Messages.LanConsoleAddress } else { $Messages.LanMinecraftAddress }
            Write-Host ($format -f $Status.HostIp, $service.Port)
        }
    }
}

function Invoke-WindowsRuntimeOperation($InstallerRoot, $Options, [scriptblock]$Operation) {
    $directory = Join-Path $env:LOCALAPPDATA 'mcctl/installer'
    $path = Join-Path $directory 'state.json'
    if (!(Test-Path -LiteralPath $path -PathType Leaf)) {
        throw (Get-InstallerOperationMessages $InstallerRoot $path $Options.Locale).RuntimeMissing
    }
    try {
        $lock = [IO.File]::Open((Join-Path $directory 'install.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
    } catch [IO.IOException] {
        throw (Get-InstallerOperationMessages $InstallerRoot $path $Options.Locale).OperationBusy
    }
    try {
        & $Operation (New-InstallerOperationContext $directory $InstallerRoot $Options)
    } finally {
        $lock.Dispose()
    }
}
