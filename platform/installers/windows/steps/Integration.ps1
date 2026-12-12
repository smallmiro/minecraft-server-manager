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

function Invoke-SystemBatch($Context, [ValidateSet('Install','Remove')]$Action, $Address) {
    $script = Join-Path $Context.InstallerRoot 'lib/Admin.ps1'
    $state = $Context.State
    $options = @('-NoProfile','-ExecutionPolicy','Bypass','-File',$script,'-Action',$Action,
        '-Id',$state.Integration.Id,'-Sid',[Security.Principal.WindowsIdentity]::GetCurrent().User.Value)
    if ($Action -eq 'Install') {
        $options += @('-Distro',$state.Distro,'-DistroId',$state.DistroId,'-Mode',$state.Mode,
            '-HostIp',$state.HostIp,'-Destination',$Address)
        if ($state.KeepAwake) { $options += '-KeepAwake' }
        if ($state.PublicNetwork) { $options += '-PublicNetwork' }
    }
    $arguments = $options | ForEach-Object { ConvertTo-NativeArgument $_ }
    $powershell = Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'
    $process = Start-Process -FilePath $powershell -Verb RunAs -Wait -PassThru -ArgumentList $arguments
    return $process.ExitCode
}

function Test-SystemResources($Context, $Owner, $Address) {
    if (!$Owner.Ready -or $Owner.HostIp -ne $Context.State.HostIp -or
        $Owner.KeepAwake -ne $Context.State.KeepAwake -or $Owner.PublicNetwork -ne $Context.State.PublicNetwork) { return $false }
    foreach ($port in 5000,25565) {
        if ((Get-ForwardTarget $Owner.HostIp $port) -ne "$Address/$port") { return $false }
    }
    foreach ($name in 'mcctl-console','mcctl-router') {
        $rule = Get-NetFirewallRule -Name $name -ErrorAction SilentlyContinue
        if (!$rule -or $rule.Description -ne $Owner.Id -or $rule.Enabled -ne 'True') { return $false }
    }
    foreach ($name in 'mcctl-boot','mcctl-forward') {
        $task = Get-ScheduledTask -TaskName $name -TaskPath '\' -ErrorAction SilentlyContinue
        if (!$task -or $task.Description -ne $Owner.Id -or $task.State -eq 'Disabled') { return $false }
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
    if (!$Context.State.Integration.Id) { return $false }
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
    if (!$state.Integration) {
        $state.Integration = [pscustomobject]@{ Id=[guid]::NewGuid().ToString(); Power=$null }
        Save-InstallState $Context
    }
    Set-WslSettings $Context
    Write-StepProgress $Context 'WSL settings take effect on the next WSL virtual machine start.'
    $code = Invoke-SystemBatch $Context Install $address
    if ($code -ne 0) { throw "Windows integration failed (exit $code). Review the elevated output and retry." }
    $owner = Get-MachineState
    if (!$owner.Ready -or $owner.Id -ne $state.Integration.Id) { throw 'Windows integration did not complete.' }
    $state.Integration = $owner
    Save-InstallState $Context
}
