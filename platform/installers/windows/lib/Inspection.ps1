function Get-WindowsSetupInspection($Directory, $InstallerRoot, [string]$Version, [string]$Locale) {
    $options = @{}
    $saved = Test-Path -LiteralPath (Join-Path $Directory 'state.json') -PathType Leaf
    if ($Version -and !$saved) { $options.McctlSpec = $Version }
    $ctx = New-InstallContext $Directory $InstallerRoot $options
    $state = $ctx.State
    $registered = Find-Distribution $state.Distro
    $newAvailable = $state.Mode -eq 'new' -and (!$registered -or
        ($state.DistroId -and $registered.Id -eq $state.DistroId))
    $completed = $state.Completed -contains 'System'
    if ($completed -and $Version) { $state.McctlSpec = $Version }
    $distributions = @()
    $result = Invoke-Wsl @('--list','--quiet') -AllowFailure
    if ($result.ExitCode -eq 0) {
        foreach ($line in ($result.Output -split '[\r\n]+')) {
            $name = $line.Trim().Trim([char]0)
            if (!$name -or $name -like 'docker-desktop*') { continue }
            $choice = Get-DistributionChoice $Directory $InstallerRoot $name $state.McctlSpec
            $distributions += [pscustomobject]@{
                name=$choice.Name; eligible=[bool]$choice.Eligible
                existingInstall=[bool]$choice.ExistingInstall
                details=$choice.Details; planHash=$choice.PlanHash
            }
        }
    }
    return [pscustomobject]@{
        installed=$saved -and $completed
        pending=$saved -and !$completed
        pendingVersion=if ($saved -and !$completed -and $state.McctlSpec -cmatch '^\d{1,6}\.\d{1,6}\.\d{1,6}$') { $state.McctlSpec } else { '' }
        distro=$state.Distro
        linuxUser=$state.LinuxUser
        mode=$state.Mode
        locale=if ($Locale) { $Locale } else { $state.Locale }
        dashboardCredentialsRequired=!$state.ExistingInstall -and $state.Completed -notcontains 'Services'
        linuxCredentialsRequired=Test-LinuxCredentialRequired $ctx
        linuxUserReselectRequired=($state.LinuxAccountConflict -ceq $state.LinuxUser) -and (Test-LinuxAccountReselection $state)
        autoStart=![bool]$state.NoAutoStart
        lanConsole=![bool]$state.DisableLanConsole
        lanMinecraft=![bool]$state.DisableLanMinecraft
        newAvailable=$newAvailable
        distributions=$distributions
    }
}
