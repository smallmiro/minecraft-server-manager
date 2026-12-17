function Get-GuestAddress($Context) {
    $mode = Invoke-Linux $Context @('wslinfo','--networking-mode')
    if ($mode.Trim() -ne 'nat') { throw 'The installer requires WSL NAT networking.' }
    $ip = Get-RouteSource (Invoke-Linux $Context @('ip','-4','route','get','1'))
    if (!(Test-WslNatPeer $ip)) { throw 'Cannot confirm the WSL NAT network.' }
    return $ip
}

function Test-ManagedProxy($Context, $Address, $Port) {
    if (!$Context.State.Integration.Id -or $Address -ne $Context.State.HostIp) { return $false }
    $owner = Get-MachineState
    if (!$owner -or $owner.Id -ne $Context.State.Integration.Id -or $owner.HostIp -ne $Address) { return $false }
    $entry = $owner.Ports | Where-Object Port -eq $Port
    return $entry -and (Get-ForwardTarget $Address $Port) -eq "$($entry.Destination)/$Port"
}

function Initialize-IntegrationId($Context) {
    if (!$Context.State.Integration) {
        $Context.State.Integration = [pscustomobject]@{ Id=[guid]::NewGuid().ToString(); Power=$null }
        Save-InstallState $Context
    }
}

function Start-SystemBatch($Context, [ValidateSet('Prepare','Install','Network','Remove')]$Action, $Address,
    [int[]]$Ports = @(5000,25565)) {
    $script = Join-Path $Context.InstallerRoot 'lib/Admin.ps1'
    $state = $Context.State
    $options = @('-NoProfile','-ExecutionPolicy','Bypass','-File',$script,'-Action',$Action,
        '-Id',$state.Integration.Id,'-Sid',[Security.Principal.WindowsIdentity]::GetCurrent().User.Value)
    if ($Action -ne 'Remove') {
        $options += @('-Distro',$state.Distro,'-Mode',$state.Mode,'-HostIp',$state.HostIp)
        if ($Action -in 'Prepare','Install') { $options += @('-Channel',$Context.Batch.Name) }
        if ($Action -ne 'Prepare') {
            $options += @('-DistroId',$state.DistroId)
            if ($Address) { $options += @('-Destination',$Address) }
        }
        if ($Action -eq 'Network') { $options += @('-LanPorts',($Ports -join ',')) }
        if ($state.NoAutoStart) { $options += '-NoAutoStart' }
        if ($state.KeepAwake) { $options += '-KeepAwake' }
        if ($state.PublicNetwork) { $options += '-PublicNetwork' }
        if ($state.DisableLanConsole) { $options += '-DisableLanConsole' }
        if ($state.DisableLanMinecraft) { $options += '-DisableLanMinecraft' }
    }
    $arguments = $options | ForEach-Object { ConvertTo-NativeArgument $_ }
    $powershell = Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'
    return Start-Process -FilePath $powershell -Verb RunAs -PassThru -ArgumentList $arguments
}

function Invoke-SystemBatch($Context, [ValidateSet('Install','Network','Remove')]$Action, $Address, [int[]]$Ports = @(5000,25565)) {
    if ($Context.Batch -and $Action -eq 'Install') {
        $process = $Context.Batch.Process
        Send-BatchRequest $Context $Address
    } else {
        if ($Action -eq 'Install') { $Context.Batch = New-AdminBatch }
        $process = Start-SystemBatch $Context $Action $Address -Ports $Ports
    }
    $process.WaitForExit()
    if ($Action -eq 'Install') { $Context.Batch.NativeExit = $process.ExitCode }
    return $process.ExitCode
}

function Test-McctlLanResources($Owner, $Address, [int[]]$Ports = @(5000,25565)) {
    $enabled = @(Get-McctlLanPorts $Owner)
    foreach ($port in $Ports) {
        $name = if ($port -eq 5000) { 'mcctl-console' } else { 'mcctl-router' }
        if ($port -notin $enabled) {
            if ($name -in $Owner.Rules -or $Owner.Ports.Port -contains $port) { return $false }
            continue
        }
        if ((Get-ForwardTarget $Owner.HostIp $port) -ne "$Address/$port" -or
            !(Test-McctlForwardListener $Owner $port)) { return $false }
        $rule = Get-NetFirewallRule -Name $name -ErrorAction SilentlyContinue
        if (!(Test-McctlRule $Owner $rule $port)) { return $false }
    }
    return $true
}

function Wait-McctlLanResources($Owner, $Address, [int[]]$Ports = @(5000,25565)) {
    for ($attempt = 0; $attempt -lt 10; $attempt++) {
        if (Test-McctlLanResources $Owner $Address -Ports $Ports) { return $true }
        if ($attempt -lt 9) { Start-Sleep -Milliseconds 250 }
    }
    return $false
}

function Test-SystemResources($Context, $Owner, $Address) {
    if (!$Owner.Ready -or $Owner.HostIp -ne $Context.State.HostIp -or
        $Owner.KeepAwake -ne $Context.State.KeepAwake -or $Owner.PublicNetwork -ne $Context.State.PublicNetwork -or
        [bool]$Owner.DisableLanConsole -ne [bool]$Context.State.DisableLanConsole -or
        [bool]$Owner.DisableLanMinecraft -ne [bool]$Context.State.DisableLanMinecraft) { return $false }
    if (!(Test-McctlLanResources $Owner $Address)) { return $false }
    if ([bool]$Owner.NoAutoStart -ne [bool]$Context.State.NoAutoStart) { return $false }
    if ('mcctl-boot-at-startup' -in $Owner.Tasks -and !(Test-InstalledBootScript $Owner $Context.InstallerRoot)) { return $false }
    if ($Owner.NoAutoStart) { return !(@($Owner.Tasks) | Where-Object { $_ -notin (Get-BootTaskNames) }) }
    foreach ($name in 'mcctl-boot','mcctl-forward') {
        $task = Get-ScheduledTask -TaskName $name -TaskPath '\' -ErrorAction SilentlyContinue
        if (!(Test-LoginJob $Owner $task $name)) { return $false }
    }
    $directory = Get-BootDirectory $Owner
    foreach ($file in 'mcctl-boot.ps1','steps/Network.ps1','lib/Engine.ps1','steps/Windows.ps1','steps/Services.ps1') {
        $path = Join-Path $directory (Split-Path -Leaf $file)
        if (!(Test-Path -LiteralPath $path -PathType Leaf) -or
            (Get-FileHash -LiteralPath $path).Hash -ne (Get-FileHash -LiteralPath (Join-Path $Context.InstallerRoot $file)).Hash) { return $false }
    }
    return $true
}

function Test-McctlIntegration($Context) {
    if ($Context.Batch -or !$Context.State.Integration.Id) { return $false }
    $owner = Get-MachineState
    if (!$owner -or $owner.Id -ne $Context.State.Integration.Id -or $owner.DistroId -ne $Context.State.DistroId) { return $false }
    Set-WslSettings $Context
    return Test-SystemResources $Context $owner (Get-GuestAddress $Context)
}

function Install-McctlIntegration($Context) {
    $state = $Context.State
    $owner = Get-MachineState
    if ($owner -and ($owner.Id -ne $state.Integration.Id -or $owner.DistroId -ne $state.DistroId)) {
        throw 'Another mcctl installation owns the Windows integration.'
    }
    $address = Get-GuestAddress $Context
    Initialize-IntegrationId $Context
    Set-WslSettings $Context
    Write-StepProgress $Context 'WSL settings take effect on the next WSL virtual machine start.'
    $code = Invoke-SystemBatch $Context Install $address
    if ($code -eq 3010) {
        Register-InstallResume $Context
        $Context.RebootRequired = $true
        throw 'Windows requires a reboot. Installation resumes at the next sign-in.'
    }
    if ($code -ne 0) { throw "Windows integration failed (exit $code). Review the elevated output and retry." }
    $owner = Get-MachineState
    if (!$owner.Ready -or $owner.Id -ne $state.Integration.Id) { throw 'Windows integration did not complete.' }
    $state.Integration = $owner
    Save-InstallState $Context
}
