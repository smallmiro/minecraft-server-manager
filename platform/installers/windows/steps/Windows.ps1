function Find-Distribution($Name) {
    $lxss = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Lxss'
    if (!(Test-Path -LiteralPath $lxss)) { return }
    foreach ($key in Get-ChildItem -LiteralPath $lxss) {
        if ($key.GetValue('DistributionName') -eq $Name) {
            return [pscustomobject]@{ Id = $key.PSChildName; Version = $key.GetValue('Version') }
        }
    }
}

function Test-LocalAdminGroup([string[]]$GroupCsv) {
    # WindowsIdentity.Groups omits deny-only SIDs from a UAC filtered token.
    $groups = $GroupCsv | ConvertFrom-Csv -Header Name,Type,Sid,Attributes
    return $null -ne ($groups | Where-Object Sid -eq 'S-1-5-32-544' | Select-Object -First 1)
}

function Test-InstallerListeners($Context, $Port, $Listeners, [switch]$BeforeSelection) {
    $guest = @($Listeners | Where-Object { !(Test-ManagedProxy $Context $_.LocalAddress $Port) })
    if (!$guest.Count) { return $true }
    foreach ($listener in $guest) {
        $process = Get-Process -Id $listener.OwningProcess -ErrorAction SilentlyContinue
        if ($process.ProcessName -notin 'wslrelay','wslhost') { return $false }
    }
    # Only the wizard's first page defers WSL ownership to the selected target.
    if ($BeforeSelection) { return $true }
    return Test-ManagedListener $Context $Port
}

function Test-WindowsHost($Context, [switch]$BeforeSelection) {
    $os = Get-CimInstance Win32_OperatingSystem
    if ([int]$os.BuildNumber -lt 22621 -or $os.ProductType -ne 1) { throw 'Windows 11 22H2 (build 22621) or later is required.' }
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $admins = New-Object Security.Principal.SecurityIdentifier('S-1-5-32-544')
    if (!(Test-LocalAdminGroup (& "$env:SystemRoot/System32/whoami.exe" /groups /fo csv /nh))) { throw 'Sign in as a member of the local Administrators group.' }
    if ((New-Object Security.Principal.WindowsPrincipal($identity)).IsInRole($admins)) {
        throw 'Start the installer from a normal (unelevated) session. It requests elevation when needed.'
    }
    $machine = Get-CimInstance Win32_ComputerSystem
    if (!$machine.HypervisorPresent -and !(Get-CimInstance Win32_Processor | Where-Object VirtualizationFirmwareEnabled)) {
        throw 'Enable hardware virtualization in your PC firmware.'
    }
    if ($os.FreePhysicalMemory * 1KB -lt 2GB) { throw 'Free at least 2 GiB of RAM for installation.' }
    $drive = New-Object IO.DriveInfo([IO.Path]::GetPathRoot($Context.Directory))
    if ($drive.AvailableFreeSpace -lt 8GB) { throw 'Free at least 8 GiB on the installer data drive.' }
    # Previously installed services can own these listeners during repair.
    foreach ($port in 25565,5000) {
        $listeners = @(Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue)
        if (!$listeners.Count) { continue }
        if ($BeforeSelection -and (Test-InstallerListeners $Context $port $listeners -BeforeSelection)) { continue }
        $target = Find-Distribution $Context.State.Distro
        if ($target -and ($Context.State.Mode -eq 'existing' -or $Context.State.DistroId -eq $target.Id)) {
            if (Test-InstallerListeners $Context $port $listeners) { continue }
        }
        throw "Port $port is in use on Windows. Free the port before installing."
    }
    if (Test-Path -LiteralPath (Join-Path $env:ProgramFiles 'Docker/Docker/Docker Desktop.exe')) {
        Write-Warning 'Docker Desktop is installed. Turn off WSL integration for the chosen distribution.'
    }
    if (!$Context.State.HostIp) {
        $adapter = Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.IPv4Address } |
            Sort-Object { $_.NetIPv4Interface.InterfaceMetric } | Select-Object -First 1
        $Context.State.HostIp = $adapter.IPv4Address.IPAddress | Select-Object -First 1
    }
    $ip = $null
    if ($Context.State.HostIp -notmatch '^\d{1,3}(\.\d{1,3}){3}$' -or
        ![Net.IPAddress]::TryParse($Context.State.HostIp, [ref]$ip) -or $ip.AddressFamily -ne 'InterNetwork') {
        throw 'Supply a Windows LAN IPv4 address with -HostIp.'
    }
    return $true
}

function Test-WslFeature($Context) {
    $status = Invoke-Wsl @('--status') -AllowFailure
    # WSL reports unavailable virtualization with exit code zero and a command that is not localized.
    if ($status.ExitCode -ne 0 -or $status.Output -match '\bwsl(?:\.exe)?[ \t]+--install[ \t]+--no-distribution\b') {
        return $false
    }
    $wsl = Invoke-Wsl @('--version') -AllowFailure
    # The first line is the WSL package version. Later lines describe its components.
    $versionLine = ($wsl.Output -split '\r?\n' | Where-Object { $_.Trim() } | Select-Object -First 1)
    return $wsl.ExitCode -eq 0 -and $versionLine -match '\b(\d+\.\d+\.\d+(?:\.\d+)?)\b' -and
        [version]$Matches[1] -ge [version]'2.4.10'
}

function Invoke-WslAdminBatch($Context) {
    Initialize-IntegrationId $Context
    $Context.Batch = New-AdminBatch
    $process = Start-SystemBatch $Context Prepare
    $Context.Batch.Process = $process
    while ($Context.Batch.View.ReadByte(0) -eq 0) {
        if ($process.HasExited) {
            if ($process.ExitCode -eq 0) { throw 'The WSL batch exited before setup completed.' }
            $Context.Batch.NativeExit = $process.ExitCode
            return $process.ExitCode
        }
        Start-Sleep -Milliseconds 250
    }
    return 0
}

function Get-ResumeCommand($Context) {
    $entry = 'install.ps1'
    $root = $Context.InstallerRoot
    if ($Context.WizardInput -and !$Context.TerminalInput) { $entry = 'Wizard.ps1' }
    elseif ($Context.State.ResumeRoot) { $root = $Context.State.ResumeRoot }
    $script = Join-Path $root $entry
    return 'powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File ' + (ConvertTo-NativeArgument $script) + ' -Resume'
}

function Get-InstallerResumeFiles([string]$Root) {
    foreach ($file in (Get-ChildItem -LiteralPath $Root -File -Recurse -ErrorAction Stop)) {
        [pscustomobject]@{
            Path = $file.FullName.Substring($Root.Length + 1)
            Hash = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256 -ErrorAction Stop).Hash
        }
    }
}

function Assert-InstallerResumeAssets([string]$Root) {
    $assets = @(
        'install.ps1','mcctl-boot.ps1',
        'lib/Admin.ps1','lib/Batch.ps1','lib/Engine.ps1','lib/InstallerLanguage.ps1','lib/Machine.ps1','lib/Runtime.ps1',
        'steps/Windows.ps1','steps/Distro.ps1','steps/Services.ps1','steps/Settings.ps1','steps/Guest.ps1',
        'steps/Network.ps1','steps/Startup.ps1','steps/Integration.ps1','steps/Power.ps1',
        'locales/installer.en.json','locales/installer.ko.json','locales/installer.ja.json',
        'wsl/provision.sh','wsl/rootfs.json'
    )
    foreach ($asset in $assets) {
        if (![IO.File]::Exists((Join-Path $Root $asset))) { throw "Missing installer resume asset: $asset" }
    }
}

function Register-InstallResume($Context) {
    $key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce'
    if (!$Context.WizardInput -or $Context.TerminalInput) {
        if (!$Context.State.ResumeRoot -or $Context.InstallerRoot -ne $Context.State.ResumeRoot) {
            $parent = Join-Path $Context.Directory 'r'
            $payload = Join-Path $parent ([guid]::NewGuid().ToString('N').Substring(0,12))
            [IO.Directory]::CreateDirectory($payload) | Out-Null
            foreach ($item in 'install.ps1','uninstall.ps1','mcctl-boot.ps1','lib','steps','wsl','inspect.ps1','start.ps1','network.ps1','startup.ps1','tailscale.ps1','locales','version.txt') {
                $source = Join-Path $Context.InstallerRoot $item
                if (Test-Path -LiteralPath $source) { Copy-Item -LiteralPath $source -Destination $payload -Recurse }
            }
            $versionPath = Join-Path $payload 'version.txt'
            if (![IO.File]::Exists($versionPath) -and $Context.State.McctlSpec -cmatch '^\d+\.\d+\.\d+$') {
                [IO.File]::WriteAllText($versionPath, $Context.State.McctlSpec)
            }
            Assert-InstallerResumeAssets $payload
            $Context.State | Add-Member NoteProperty ResumeRoot $payload -Force
            $Context.State | Add-Member NoteProperty ResumeFiles @(Get-InstallerResumeFiles $payload) -Force
        }
        Save-InstallState $Context
    }
    $command = Get-ResumeCommand $Context
    if ($command.Length -gt 260) { throw 'Installer path too long for RunOnce. Move the installer to a shorter path and rerun.' }
    if (!(Test-Path -LiteralPath $key)) { New-Item -Path $key | Out-Null }
    New-ItemProperty -Path $key -Name 'mcctlInstall' -PropertyType String -Value $command -Force | Out-Null
}

function Remove-InstallResume($Context) {
    $key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce'
    $resume = (Get-ItemProperty -LiteralPath $key -ErrorAction SilentlyContinue).mcctlInstall
    if (!$resume) { return }
    $locations = @((Join-Path $Context.InstallerRoot 'install.ps1'), (Join-Path $Context.InstallerRoot 'Wizard.ps1'))
    if ($Context.State.ResumeRoot) { $locations += Join-Path $Context.State.ResumeRoot 'install.ps1' }
    if ($locations | Where-Object { $resume.Contains($_) }) {
        Remove-ItemProperty -LiteralPath $key -Name 'mcctlInstall'
    }
}

function Clear-InstallerRestartCheckpoint([string]$Directory) {
    $path = Join-Path $Directory 'state.json'
    if (![IO.File]::Exists($path)) { return }
    $state = Get-Content -LiteralPath $path -Encoding UTF8 -Raw | ConvertFrom-Json -ErrorAction Stop
    if ($state.RestartCheckpoint) {
        $state.PSObject.Properties.Remove('RestartCheckpoint')
        Save-InstallState @{ State = $state; Directory = $Directory }
    }
}

function Assert-InstallerRestartCheckpoint($Context, [string]$RestartId) {
    $savedOptions = @{ Resume = $true; McctlSpec = $Context.State.McctlSpec }
    $savedContext = New-InstallContext $Context.Directory $Context.InstallerRoot $savedOptions
    $state = $savedContext.State
    if ($RestartId -cnotmatch '^[a-f0-9]{32}$' -or $state.RestartCheckpoint -cne $RestartId) {
        throw 'The reboot checkpoint has changed.'
    }
    $key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce'
    $registered = (Get-ItemProperty -LiteralPath $key -Name 'mcctlInstall' -ErrorAction SilentlyContinue).mcctlInstall
    if (!$state.ResumeRoot -or $state.Completed -contains 'System' -or !$registered -or
        $registered -cne (Get-ResumeCommand $savedContext)) { throw 'Missing installer resume entry.' }
    Assert-InstallerResumeAssets $state.ResumeRoot
    if (!$state.ResumeFiles -or
        (Compare-Object @($state.ResumeFiles) @(Get-InstallerResumeFiles $state.ResumeRoot) -Property Path,Hash)) {
        throw 'The installer resume payload changed.'
    }
    if ($state.McctlSpec -cmatch '^\d+\.\d+\.\d+$') {
        $stagedVersion = [IO.File]::ReadAllText((Join-Path $state.ResumeRoot 'version.txt')).Trim()
        if ($stagedVersion -cne $state.McctlSpec) { throw 'Installer resume version mismatch.' }
    }
    if (Test-LinuxCredentialRequired $savedContext) { throw 'Missing Linux resume credentials.' }
    if (!$state.ExistingInstall -and $state.Completed -notcontains 'Services') {
        $saved = @{ State = $state; Directory = $Context.Directory }
        Restore-RebootCredentials $saved
        if (!$saved.Password -or !$state.AdminEmail -or !$state.AdminName) { throw 'Missing dashboard resume credentials.' }
    }
}

function Invoke-InstallerRestart($Context, $Messages, [string]$RestartId) {
    Assert-InstallerRestartCheckpoint $Context $RestartId
    for ($seconds = 30; $seconds -gt 0; $seconds -= 5) {
        Write-Host ($Messages.RestartCountdown -f $seconds)
        Start-Sleep -Seconds 5
    }
    Assert-InstallerRestartCheckpoint $Context $RestartId
    # A Windows shutdown timeout greater than zero implicitly forces apps to close.
    $shutdown = Join-Path ([Environment]::SystemDirectory) 'shutdown.exe'
    $result = Start-Process -FilePath $shutdown -ArgumentList '/r','/t','0' -Wait -PassThru -WindowStyle Hidden
    if ($result.ExitCode -ne 0) { throw 'Windows declined the restart request.' }
}

function Install-WslFeature($Context) {
    $code = Invoke-WslAdminBatch $Context
    if ($code -eq 3010) {
        Register-InstallResume $Context
        $Context.RebootRequired = $true
        throw 'Windows requires a reboot. Installation resumes at the next sign-in.'
    }
    if ($code -ne 0) { throw "WSL setup failed (exit $code). Check elevation and Windows Update, then retry." }
    if (!(Test-WslFeature $Context)) { throw 'WSL 2.4.10 or newer is required. Update WSL and retry setup.' }
}
