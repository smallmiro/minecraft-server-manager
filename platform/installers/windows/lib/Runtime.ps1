function Get-WindowsRuntimeOwner($Context) {
    $state = $Context.State
    $owner = Get-MachineState
    if (!$state.Integration.Id -or !$owner -or $owner.Id -ne $state.Integration.Id -or
        $owner.DistroId -ne $state.DistroId -or
        $owner.Sid -ne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value) {
        throw 'Run Windows setup under the account that owns this installation before starting or configuring mcctl.'
    }
    $registration = Find-Distribution $state.Distro
    if (!$registration -or $registration.Id -ne $state.DistroId -or $registration.Version -ne 2) {
        throw 'The live WSL registration differs from this installation. Review the installation before continuing.'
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
            if (!($Ports | Where-Object { $_ -notin $targetPorts })) { throw }
        }
    }
    $changed = $Ports | Where-Object { ($_ -in $targetPorts) -ne ($_ -in $appliedPorts) }
    if ($Owner.Ready -and !$changed -and (Test-McctlLanResources $Owner $destination -Ports $Ports)) { return }

    # Persist the requested configuration so a partial UAC operation can be retried.
    Save-InstallState $Context
    if ($destination) { Publish-BootAddress $Owner $destination }
    $code = Invoke-SystemBatch $Context Network $destination -Ports $Ports
    if ($code -ne 0) { throw "Windows LAN configuration failed (exit $code). Retry after checking the selected LAN adapter." }
    $owner = Get-WindowsRuntimeOwner $Context
    if (!$owner.Ready) { throw 'Windows LAN configuration did not finish.' }
    $state.Integration = $owner
    Save-InstallState $Context
}

function Start-WindowsMcctl($Context, [switch]$Open) {
    $owner = Get-WindowsRuntimeOwner $Context
    Invoke-BootSession $owner
    Update-WindowsLan $Context $owner
    if ($Open) { Start-Process -FilePath 'http://localhost:5000' }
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
            $forward -eq "$($entry.Destination)/$port" -and (Test-McctlRule $owner $rule $port)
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

function Invoke-WindowsRuntimeOperation($InstallerRoot, $Options, [scriptblock]$Operation) {
    $directory = Join-Path $env:LOCALAPPDATA 'mcctl/installer'
    if (!(Test-Path -LiteralPath (Join-Path $directory 'state.json') -PathType Leaf)) {
        throw 'Run Windows setup before starting or configuring mcctl.'
    }
    try {
        $lock = [IO.File]::Open((Join-Path $directory 'install.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
    } catch [IO.IOException] {
        throw 'Another mcctl Windows operation is running. Try again when it finishes.'
    }
    try {
        & $Operation (New-InstallContext $directory $InstallerRoot $Options)
    } finally {
        $lock.Dispose()
    }
}
