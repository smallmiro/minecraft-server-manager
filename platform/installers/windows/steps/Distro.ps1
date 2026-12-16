function Get-DefaultLinuxUser($Context) {
    return (Invoke-Wsl @('-d', $Context.State.Distro, '--exec', 'id', '-un')).Output
}

function Get-LinuxDataRoot($Context) {
    $argsPrefix = @('-d', $Context.State.Distro, '-u', $Context.State.LinuxUser, '--cd', '~', '--exec')
    $account = (Invoke-Wsl ($argsPrefix + @('getent', 'passwd', $Context.State.LinuxUser))).Output
    $shell = ($account -split ':')[6]
    if (!$shell -or !$shell.StartsWith('/')) { throw 'Cannot resolve the default Linux login shell.' }
    # Consult the normal login environment as the non-root owner. Resolve a relative
    # MCCTL_ROOT against the same home directory used for subsequent commands.
    $query = 'exec /bin/sh -c ''cd "$HOME" && exec realpath -m -- "${MCCTL_ROOT:-$HOME/minecraft-servers}"'''
    $output = (Invoke-Wsl ($argsPrefix + @($shell, '-l', '-c', $query))).Output
    $root = @($output -split [char]10)[-1]
    if (!$root -or !$root.StartsWith('/')) { throw 'Cannot resolve the mcctl data root from the Linux login environment.' }
    return $root
}

function Write-ProvisionProgress($Context, [string]$Line) {
    if ($Line -cmatch '^MCCTL_NPM_FAILURE\t(mcctl|pm2|sqlite)\t(npm-(?:unavailable|network|tls|sqlite|install))$') {
        $component, $code = $Matches[1], $Matches[2]
        $Context.NpmFailure = [pscustomobject]@{ Component = $component; Code = $code }
        Write-StepProgress $Context "$component failed ($code)" -GuestProgress
        return
    }
    if ($Line -cnotmatch '^MCCTL_PROVISION\t(installing|verified|reused|failed)\t([a-z0-9-]+)$') { return }
    $state, $component = $Matches[1], $Matches[2]
    $components = @(
        'package-index','ca-certificates','curl','systemd','docker-repository','docker-engine','docker-cli',
        'containerd','docker-buildx','docker-compose','docker-service','nodejs-repository','nodejs','npm','build-essential',
        'python3','pm2','mcctl','sqlite'
    )
    if ($components -cnotcontains $component) { return }
    $status = @{ installing = 'Installing'; verified = 'Verified'; reused = 'Reused'; failed = 'Failed' }
    Write-StepProgress $Context "$($status[$state]): $component" -GuestProgress
}

function Invoke-ProvisionScript($Context, [switch]$Check, [switch]$VerifyOnly) {
    $command = @('/usr/bin/env')
    if ($Context.State.LinuxRoot) { $command += 'MCCTL_ROOT=' + $Context.State.LinuxRoot }
    $command += @('bash', '-s', '--')
    $options = @{}
    if ($Check) { $command += '--check' }
    else {
        $command += '--progress'
        if ($VerifyOnly) { $command += '--verify-only' }
        $options.OnOutputLine = { param($Line) Write-ProvisionProgress $Context $Line }
    }
    if ($Context.State.Mode -eq 'new') { $command += '--new-distro' }
    $command += @('--user', $Context.State.LinuxUser, $Context.State.McctlSpec)
    $script = Get-Content -LiteralPath (Join-Path $Context.InstallerRoot 'wsl/provision.sh') -Encoding UTF8 -Raw
    # bash reads its script from stdin, even on a distro without Windows drive mounts.
    return Invoke-Linux $Context $command -User root -InputLine ($script.Replace([string][char]13, '')) @options
}

function Get-ProvisionReport($Context) {
    $report = Invoke-ProvisionScript $Context -Check | ConvertFrom-Json -ErrorAction Stop
    foreach ($key in 'blockers','warnings','changes','existingInstall') {
        if (!$report -or $report.PSObject.Properties.Name -notcontains $key) { throw "Incomplete provision --check response: $key" }
    }
    if ($report.existingInstall -isnot [bool]) { throw 'Invalid existingInstall value in provision report.' }
    return $report
}

function Assert-ProvisionEligible($Report) {
    if ($Report.blockers.Count) { throw ('WSL distribution is ineligible: ' + ($Report.blockers -join ', ')) }
}

function Get-RootfsEntry($Context) {
    $manifest = Get-Content -LiteralPath (Join-Path $Context.InstallerRoot 'wsl/rootfs.json') -Encoding UTF8 -Raw | ConvertFrom-Json
    $architecture = $env:PROCESSOR_ARCHITEW6432
    if (!$architecture) { $architecture = $env:PROCESSOR_ARCHITECTURE }
    $entry = $manifest.architectures.$architecture
    if (!$entry -or $entry.sha256 -notmatch '^[0-9a-fA-F]{64}$' -or ([uri]$entry.url).Scheme -ne 'https') {
        throw "Missing pinned WSL rootfs for $architecture."
    }
    if ($entry.archiveUrl) {
        $archive = [uri]$entry.archiveUrl
        $version = $manifest.ubuntuVersion
        $file = ([uri]$entry.url).Segments[-1]
        if ($version -notmatch '^\d{2}\.\d{2}\.\d+$' -or $archive.Scheme -ne 'https' -or
            $archive.Host -ne 'old-releases.ubuntu.com' -or !$archive.IsDefaultPort -or
            $archive.UserInfo -or $archive.Query -or $archive.Fragment -or
            $archive.AbsolutePath -cne "/releases/$version/$file") {
            throw "Invalid official WSL rootfs archive for $architecture."
        }
    }
    return $entry
}

function Test-RootfsSourceUnavailable($Exception) {
    if ($Exception.Response -and $Exception.Response.StatusCode) {
        $status = [int]$Exception.Response.StatusCode
        return $status -in 404,410,408,429 -or ($status -ge 500 -and $status -lt 600)
    }
    return $Exception -is [Net.WebException] -and
        $Exception.Status -in 'Timeout','ConnectFailure','NameResolutionFailure','ReceiveFailure','SendFailure','ConnectionClosed'
}

function Import-McctlDistribution($Context) {
    # Clack shows the distribution step while PowerShell downloads the image.
    if ($Context.TerminalInput) { $ProgressPreference = 'SilentlyContinue' }
    $entry = Get-RootfsEntry $Context
    $archive = Join-Path $Context.Directory 'rootfs.download'
    $destination = Join-Path (Split-Path $Context.Directory) 'wsl'
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
        $sources = @($entry.url, $entry.archiveUrl | Where-Object { $_ })
        foreach ($source in $sources) {
            try {
                $options = @{ UseBasicParsing=$true; Uri=$source; OutFile=$archive; ErrorAction='Stop' }
                if ($source -eq $entry.archiveUrl) { $options.MaximumRedirection = 0 }
                Invoke-WebRequest @options
                break
            } catch {
                if (!(Test-RootfsSourceUnavailable $_.Exception)) { throw }
                if ($source -eq $sources[-1]) { throw 'Ubuntu WSL rootfs download is unavailable.' }
                [IO.File]::Delete($archive)
            }
        }
        if ((Get-FileHash -Algorithm SHA256 -LiteralPath $archive).Hash -ne $entry.sha256) {
            throw 'Downloaded WSL rootfs SHA256 does not match the installer manifest.'
        }
        Invoke-Wsl @('--import', $Context.State.Distro, $destination, $archive, '--version', '2') | Out-Null
    } finally {
        if (Test-Path -LiteralPath $archive) { Remove-Item -LiteralPath $archive }
    }
}

function Test-Distribution($Context) {
    $target = Find-Distribution $Context.State.Distro
    if ($Context.State.DistroId) {
        if (!$target -or $target.Id -ne $Context.State.DistroId) {
            throw 'The saved distribution registration has changed. Check the installed distros before repairing.'
        }
        if ($target.Version -ne 2) { throw 'This distribution must run WSL 2.' }
        if ($Context.WizardInput -and $Context.State.Mode -eq 'existing') {
            $report=Get-ProvisionReport $Context
            Assert-ProvisionEligible $report
            Assert-ReviewedPlan $Context $target $report
        }
        return $true
    }
    if ($target -and $Context.State.Mode -eq 'new') {
        throw 'This distribution name is already registered. Choose a different name with -DistroName.'
    }
    return $false
}

function Get-ProvisionPlanHash($Context, $Target, $Report) {
    $state=$Context.State
    $plan=[ordered]@{
        Id=$Target.Id; Distro=$state.Distro; User=$state.LinuxUser; Root=$state.LinuxRoot
        Spec=$state.McctlSpec; Existing=$Report.existingInstall
        Warnings=@($Report.warnings); Changes=@($Report.changes)
    } | ConvertTo-Json -Depth 4 -Compress
    $hash=[Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($plan))).Replace('-','') }
    finally { $hash.Dispose() }
}

function Assert-ReviewedPlan($Context, $Target, $Report) {
    if (($Context.WizardInput -or $Context.TerminalInput -or $Context.State.PlanHash) -and $Context.State.Mode -eq 'existing' -and
        (!$Target -or !$Context.State.PlanHash -or
        (Get-ProvisionPlanHash $Context $Target $Report) -ne $Context.State.PlanHash)) {
        throw 'The distribution or planned changes differ. Review the current plan again.'
    }
}

function Confirm-ProvisionPlan($Context, $Report, [bool]$Consent) {
    $state = $Context.State
    $target = Find-Distribution $state.Distro
    $updatedPlan = $null
    if ($Context.Messages -and $state.Mode -eq 'existing' -and $state.PlanHash -and $target -and $target.Version -eq 2 -and
        (!$state.DistroId -or $state.DistroId -eq $target.Id)) {
        $hash = Get-ProvisionPlanHash $Context $target $Report
        if ($hash -cne $state.PlanHash) { $updatedPlan = $hash }
    }
    if (!$updatedPlan) { Assert-ReviewedPlan $Context $target $Report }
    foreach ($warning in $report.warnings) { Write-Warning $warning }
    foreach ($change in $report.changes) { Write-Host "Planned: $change" }
    Write-Warning 'Provisioning restarts this distribution and closes its running shells.'
    if ($report.existingInstall) { Write-Host 'Existing mcctl data will be kept. Both init commands will be skipped.' }
    if ($updatedPlan) {
        if ((Read-Host $Context.Messages.ApproveUpdatedPlan) -ne 'y') {
            throw 'Review the listed changes before approving the updated plan.'
        }
        $state.PlanHash = $updatedPlan
        $Consent = $true
    }
    if (!$Consent) { throw 'Review the listed changes, then rerun with -Yes to accept them.' }
    $Context.PlanShown = $true
}

function Set-Distribution($Context) {
    if ($Context.State.Mode -eq 'new') {
        Import-McctlDistribution $Context
        $target = Find-Distribution $Context.State.Distro
        if (!$target) { throw 'Imported distribution was not found in the WSL registry.' }
        $Context.State | Add-Member NoteProperty LinuxAccountChecked $false -Force
    } else {
        $target = Find-Distribution $Context.State.Distro
        if (!$target) { throw 'The selected WSL distribution does not exist.' }
        if ($target.Version -ne 2) { throw 'Choose a WSL 2 distribution.' }
        $Context.State.LinuxUser = Get-DefaultLinuxUser $Context
        if ($Context.State.LinuxUser -eq 'root') { throw 'The default Linux user is root. Select a distribution owned by a non-root user.' }
        $Context.State.LinuxRoot = Get-LinuxDataRoot $Context
        $report = Get-ProvisionReport $Context
        Assert-ProvisionEligible $report
        Confirm-ProvisionPlan $Context $report $Context.State.Yes
        $Context.State.ExistingInstall = $report.existingInstall
    }
    $Context.State.DistroId = $target.Id
    Save-InstallState $Context
}

function Assert-DedicatedLinuxAccount($Context) {
    $state = $Context.State
    # A recorded availability check lets provisioning retry after it creates the account.
    # Earlier installer states have no such checkpoint and keep their original account.
    if ($state.Mode -ne 'new' -or $state.LinuxAccountChecked -ne $false -or
        $state.LinuxPasswordApplied -or $state.Completed -contains 'Provision') { return }
    Assert-LinuxCredentialRegistration $Context
    Assert-LinuxAccountNotRejected $state $state.LinuxUser
    if ($state.LinuxAccountConflict -and !$state.LinuxCredentialId) {
        throw 'A Linux password is required for the replacement account.'
    }
    foreach ($database in 'passwd','group') {
        $result = Invoke-Linux $Context @('/usr/bin/getent', $database, $state.LinuxUser) -User root -AllowFailure
        if ($result.ExitCode -eq 0) {
            $state | Add-Member NoteProperty LinuxAccountConflict $state.LinuxUser -Force
            $state | Add-Member NoteProperty LinuxCredentialId '' -Force
            Save-InstallState $Context
            Assert-LinuxAccountNotRejected $state $state.LinuxUser
        }
        if ($result.ExitCode -ne 2) { throw 'Could not check the Linux username in the dedicated WSL distribution.' }
    }
    $state.LinuxAccountChecked = $true
    if ($state.LinuxAccountConflict) { $state.LinuxAccountConflict = '' }
    Save-InstallState $Context
}

function Assert-GuestDockerAccess($Context) {
    $user = $Context.State.LinuxUser
    $engine = Invoke-Linux $Context @('docker','--host','unix:///var/run/docker.sock','info','--format','{{.ServerVersion}}') -User $user -AllowFailure
    if ($engine.ExitCode -ne 0 -or !$engine.Output) {
        Write-StepProgress $Context 'Failed: Docker service'
        throw 'Docker is not accessible to the selected Linux account. Check the service and docker group in this distribution.'
    }
    if ($engine.Output -notmatch '^v?(\d+\.\d+\.\d+)(?:[-+].+)?$' -or [version]$Matches[1] -lt [version]'24.0.0') {
        Write-StepProgress $Context 'Failed: Docker service'
        throw 'Docker Engine 24 or newer is required on the WSL Docker socket.'
    }
    $compose = Invoke-Linux $Context @('docker','compose','version','--short') -User $user -AllowFailure
    if ($compose.ExitCode -ne 0 -or $compose.Output -notmatch '^v?(\d+\.\d+\.\d+)(?:[-+].+)?$' -or
        [version]$Matches[1] -lt [version]'2.20.0') {
        Write-StepProgress $Context 'Failed: docker-compose'
        throw 'Docker Compose 2.20 or newer is required for the selected Linux account.'
    }
    Write-StepProgress $Context 'Verified: Docker service'
}

function Test-Provisioned($Context) {
    if ($Context.State.Completed -notcontains 'Provision') { return $false }
    $report = Get-ProvisionReport $Context
    Assert-ProvisionEligible $report
    if ($report.changes.Count -gt 0) { return $false }
    if ((Invoke-Linux $Context @('systemctl', 'is-active', '--quiet', 'docker') -User root -AllowFailure).ExitCode -ne 0) { return $false }
    Invoke-ProvisionScript $Context -VerifyOnly | Out-Null
    Assert-GuestDockerAccess $Context
    return $true
}

function Set-NewDistroPassword($Context) {
    $state = $Context.State
    if ($state.Mode -ne 'new' -or !$state.LinuxCredentialId -or $state.LinuxPasswordApplied) { return }
    if (!$state.DistroId) { throw 'The dedicated distribution must be registered before setting its Linux password.' }
    Assert-LinuxCredentialRegistration $Context
    $credential = Read-LinuxCredential $Context
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($credential.Password)
    try {
        $password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
        Invoke-Linux $Context @('/usr/sbin/chpasswd') -User root -InputLine "$($state.LinuxUser):$password" | Out-Null
    } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
    $state.LinuxPasswordApplied = $true
    Save-InstallState $Context
}

function Install-Provision($Context) {
    # Repairs can introduce new changes (for example replacing the distro's
    # Docker packages). An earlier installation's consent is scoped to that run.
    if ($Context.State.Mode -eq 'existing' -and !$Context.PlanShown) {
        $report = Get-ProvisionReport $Context
        Assert-ProvisionEligible $report
        Confirm-ProvisionPlan $Context $report $Context.ConfirmChanges
    }
    try {
        Invoke-ProvisionScript $Context | Out-Null
    } catch {
        throw ('Provisioning failed. Run provision.sh --check as root with the same user and mcctl spec, ' +
            'then check apt and npm connectivity. If apt would remove other packages, migrate Docker manually ' +
            'or choose a dedicated distro.')
    }
    Invoke-Wsl @('--terminate', $Context.State.Distro) | Out-Null
    # systemctl can queue this job as soon as systemd starts. A previously
    # disabled installation also needs enabling after its first systemd boot.
    try {
        Invoke-Linux $Context @('systemctl','enable','--now','docker') -User root | Out-Null
    } catch {
        Write-StepProgress $Context 'Failed: Docker service'
        throw 'Could not enable and start Docker through systemd. Inspect the Docker unit in the selected distribution and retry.'
    }
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        if ((Invoke-Linux $Context @('systemctl', 'is-active', '--quiet', 'docker') -User root -AllowFailure).ExitCode -eq 0) {
            Assert-GuestDockerAccess $Context
            return
        }
        Start-Sleep -Seconds 2
    }
    Write-StepProgress $Context 'Failed: Docker service'
    throw 'Docker did not start under systemd after the WSL distribution restarted.'
}
