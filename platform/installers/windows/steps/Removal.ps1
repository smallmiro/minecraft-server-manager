function Remove-ExistingServices($Context) {
    $state = $Context.State
    if ($state.Completed -notcontains 'Provision') { return }
    if (!$state.LinuxRoot -or $state.LinuxUser -notmatch '^[a-z_][a-z0-9_-]*[$]?$' -or $state.LinuxUser -eq 'root') {
        throw 'Cannot verify the Linux service owner.'
    }
    $json = Invoke-Linux $Context @('pm2','jlist')
    if ($json.TrimStart() -notlike '[[]*') { throw 'Cannot inspect PM2 applications.' }
    $apps = @($json | ConvertFrom-Json -ErrorAction Stop | ForEach-Object { $_ } | Where-Object { $_ })
    $managed = @($apps | Where-Object { $_.name -in 'mcctl-api','mcctl-console' })
    foreach ($app in $managed) {
        if ($app.pm2_env.pm_cwd -cne $state.LinuxRoot) { throw 'A PM2 service belongs to another installation.' }
    }
    foreach ($app in $managed) {
        Invoke-Linux $Context @('pm2','delete',$app.name) | Out-Null
    }
    if ($managed.Count) { Invoke-Linux $Context @('pm2','save','--force') | Out-Null }
    if ($managed.Count -eq $apps.Count -and $state.Completed -contains 'Services') {
        $unit = "pm2-$($state.LinuxUser)"
        $enabled = Invoke-Linux $Context @('systemctl','is-enabled','--quiet',$unit) -User root -AllowFailure
        if ($enabled.ExitCode -eq 0) {
            Invoke-Linux $Context @('/usr/bin/env','PATH=/usr/bin:/usr/local/bin:/usr/sbin:/bin:/sbin',
                'pm2','unstartup','systemd','-u',$state.LinuxUser) -User root | Out-Null
        }
    }
    Invoke-Linux $Context @('/usr/bin/npm','uninstall','-g','--prefix','/usr/local','@minecraft-docker/mcctl') -User root | Out-Null
}

function Confirm-DistroRemoval($Context, $ExportPath) {
    $name = $Context.State.Distro
    Write-Warning "Deleting $name permanently removes all of its files and worlds."
    $confirm = Read-Host "Type the distro name '$name' to delete it, or press Enter to keep it"
    if ($confirm -cne $name) { return $false }
    if (!$ExportPath) { $ExportPath = Read-Host 'Backup file path, SKIP to delete without a backup, or Enter to cancel' }
    if ([string]::IsNullOrWhiteSpace($ExportPath)) { return $false }
    if ($ExportPath -cne 'SKIP') {
        $backup = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($ExportPath)
        if (Test-Path -LiteralPath $backup) { throw 'Choose a new backup file.' }
        Invoke-Wsl @('--export',$name,$backup) | Out-Null
        if (![IO.File]::Exists($backup) -or !(Get-Item -LiteralPath $backup).Length) { throw 'WSL export produced no backup.' }
    }
    return $true
}

function Remove-McctlInstallation($Context, [switch]$KeepDistro, [string]$ExportPath) {
    $state = $Context.State
    $owner = Get-MachineState
    if ($owner -and ($owner.Id -ne $state.Integration.Id -or $owner.DistroId -ne $state.DistroId)) {
        throw 'Windows integration owner does not match installer state.'
    }
    if ($state.Mode -notin 'new','existing' -or ($state.Integration.Mode -and $state.Integration.Mode -ne $state.Mode) -or
        ($owner -and $owner.Mode -ne $state.Mode)) { throw 'Installation mode mismatch.' }
    $registration = Find-Distribution $state.Distro
    if ($registration -and (!$state.DistroId -or $registration.Id -ne $state.DistroId)) {
        throw 'WSL registration changed. No action taken.'
    }
    $delete = $false
    if ($state.Mode -eq 'new' -and $registration -and !$KeepDistro) {
        $delete = Confirm-DistroRemoval $Context $ExportPath
    }
    if ($owner) {
        if ((Invoke-SystemBatch $Context Remove) -ne 0) { throw 'Windows integration removal failed. Retry the uninstall.' }
    }
    Restore-WslSettings $Context
    if ($registration -and (Find-Distribution $state.Distro).Id -ne $state.DistroId) { throw 'WSL registration changed.' }
    if ($registration -and $state.Mode -eq 'existing') {
        Remove-ExistingServices $Context
    } elseif ($delete -and $state.Mode -eq 'new') {
        Invoke-Wsl @('--unregister',$state.Distro) | Out-Null
    }
    if ($registration -and !$delete) { Write-StepProgress $Context "Kept WSL distribution $($state.Distro) and its data." }
}
