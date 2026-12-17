. "$PSScriptRoot/../lib/InstallerLanguage.ps1"

function Remove-ExistingServices($Context) {
    $state = $Context.State
    $record = $state.Guest
    # Legacy checkpoints have no ownership evidence. Keep their existing resources.
    if (!$record -or $state.Completed -notcontains 'Provision') { return }
    if (!$state.LinuxRoot -or $state.LinuxUser -notmatch '^[a-z_][a-z0-9_-]*[$]?$' -or $state.LinuxUser -eq 'root') {
        throw (Get-InstallerContextMessages $Context).RemoveLinuxOwner
    }
    $apps = @(Get-GuestApps $Context)
    $removed = 0
    foreach ($app in $apps) {
        if ($app.Name -notin 'mcctl-api','mcctl-console' -or $app.Root -cne $state.LinuxRoot -or !$app.Created) { continue }
        if (!($record.Apps | Where-Object { $_.Name -eq $app.Name -and $_.Created -eq $app.Created })) { continue }
        if (@($apps | Where-Object Name -eq $app.Name).Count -ne 1) { continue }
        Invoke-Linux $Context @('pm2','delete',$app.Name) | Out-Null
        $removed++
    }
    if ($removed) { Invoke-Linux $Context @('pm2','save','--force') | Out-Null }
    if ($removed -eq $apps.Count -and $record.Unit -and (Get-GuestFileStamp $Context Unit) -ceq $record.Unit) {
        Invoke-Linux $Context @('/usr/bin/env','PATH=/usr/bin:/usr/local/bin:/usr/sbin:/bin:/sbin',
            'pm2','unstartup','systemd','-u',$state.LinuxUser) -User root | Out-Null
    }
    if ($record.Cli -and (Get-GuestFileStamp $Context Cli) -ceq $record.Cli) {
        Invoke-Linux $Context @('/usr/bin/npm','uninstall','-g','--prefix','/usr/local','@minecraft-docker/mcctl') -User root | Out-Null
    }
}

function Confirm-DistroRemoval($Context, $ExportPath) {
    $name = $Context.State.Distro
    $messages = Get-InstallerContextMessages $Context
    Write-Warning ($messages.RemoveWarning -f $name)
    $confirm = Read-Host ($messages.RemoveConfirm -f $name)
    if ($confirm -cne $name) { return $false }
    if (!$ExportPath) { $ExportPath = Read-Host $messages.RemoveBackup }
    if ([string]::IsNullOrWhiteSpace($ExportPath)) { return $false }
    if ($ExportPath -cne 'SKIP') {
        $backup = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($ExportPath)
        if (Test-Path -LiteralPath $backup) { throw $messages.RemoveBackupExists }
        try { Invoke-Wsl @('--export',$name,$backup) | Out-Null }
        catch { throw $messages.RemoveExportFailed }
        if (![IO.File]::Exists($backup) -or !(Get-Item -LiteralPath $backup).Length) { throw $messages.RemoveExportEmpty }
    }
    return $true
}

function Remove-McctlInstallation($Context, [switch]$KeepDistro, [string]$ExportPath) {
    $state = $Context.State
    $messages = Get-InstallerContextMessages $Context
    $owner = Get-MachineState
    if ($owner -and ($owner.Id -ne $state.Integration.Id -or $owner.DistroId -ne $state.DistroId)) {
        throw $messages.RemoveOwner
    }
    if ($state.Mode -notin 'new','existing' -or ($state.Integration.Mode -and $state.Integration.Mode -ne $state.Mode) -or
        ($owner -and $owner.Mode -ne $state.Mode)) { throw $messages.RemoveMode }
    $registration = Find-Distribution $state.Distro
    if ($registration -and (!$state.DistroId -or $registration.Id -ne $state.DistroId)) {
        throw $messages.RemoveRegistrationBefore
    }
    $delete = $false
    if ($state.Mode -eq 'new' -and $registration -and !$KeepDistro) {
        $delete = Confirm-DistroRemoval $Context $ExportPath
    }
    if ($owner) {
        if ((Invoke-SystemBatch $Context Remove) -ne 0) { throw $messages.RemoveIntegration }
    }
    Restore-WslSettings $Context
    if ($registration -and (Find-Distribution $state.Distro).Id -ne $state.DistroId) { throw $messages.RemoveRegistrationAfter }
    if ($registration -and $state.Mode -eq 'existing') {
        Remove-ExistingServices $Context
    } elseif ($delete -and $state.Mode -eq 'new') {
        Invoke-Wsl @('--unregister',$state.Distro) | Out-Null
    }
    if ($registration -and !$delete) { Write-StepProgress $Context ($messages.RemoveKept -f $state.Distro) }
}
