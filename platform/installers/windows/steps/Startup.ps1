function Get-BootDirectory($Owner) {
    Join-Path ([Environment]::GetFolderPath('ProgramFiles')) "mcctl-wsl-$([guid]$Owner.Id)"
}

function Stop-LegacyMcctlForward($Owner, $Root) {
    $name = 'mcctl-forward'
    if ($name -notin $Owner.Tasks) { return }
    $installed = Join-Path (Get-BootDirectory $Owner) 'mcctl-boot.ps1'
    $source = Join-Path $Root 'mcctl-boot.ps1'
    if ((Test-Path -LiteralPath $installed -PathType Leaf) -and
        (Get-FileHash -LiteralPath $installed).Hash -eq (Get-FileHash -LiteralPath $source).Hash) { return }
    $task = Get-ScheduledTask -TaskName $name -TaskPath '\' -ErrorAction SilentlyContinue
    if (!$task -or $task.Description -ne $Owner.Id -or $task.State -ne 'Running') { return }
    Stop-ScheduledTask -TaskName $name -TaskPath '\'
    for ($attempt=0; $attempt -lt 20; $attempt++) {
        $task = Get-ScheduledTask -TaskName $name -TaskPath '\' -ErrorAction SilentlyContinue
        if (!$task -or $task.Description -ne $Owner.Id -or $task.State -ne 'Running') { return }
        Start-Sleep -Milliseconds 250
    }
    throw 'The existing mcctl forwarding task has not stopped. Wait for it to finish and retry.'
}

function Install-BootTokenHelper($Root, $Directory) {
    $output = Join-Path $Directory 'BootToken.dll'
    if ([IO.File]::Exists($output) -and ((Get-Item -LiteralPath $output).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Unexpected link in the boot token helper.'
    }
    $workFile = Join-Path $Directory "$([guid]::NewGuid().ToString('N')).dll"
    $backup = "$workFile.bak"
    $settings = [CodeDom.Compiler.CompilerParameters]::new()
    $settings.OutputAssembly = $workFile
    $settings.TempFiles = [CodeDom.Compiler.TempFileCollection]::new($Directory, $false)
    $null = $settings.ReferencedAssemblies.Add([ComponentModel.Win32Exception].Assembly.Location)
    $compiler = [Microsoft.CSharp.CSharpCodeProvider]::new()
    try {
        $result = $compiler.CompileAssemblyFromFile($settings, (Join-Path $Root 'lib/BootToken.cs'))
        if ($result.Errors.HasErrors) { throw 'Could not build the Windows boot token helper.' }
        if ([IO.File]::Exists($output)) { [IO.File]::Replace($workFile, $output, $backup) }
        else { [IO.File]::Move($workFile, $output) }
    } finally {
        $compiler.Dispose()
        $settings.TempFiles.Dispose()
        [IO.File]::Delete($backup)
        [IO.File]::Delete($workFile)
    }
}

function Test-BootTokenHelper($Owner) {
    $path = Join-Path (Get-BootDirectory $Owner) 'BootToken.dll'
    $file = Get-Item -LiteralPath $path -ErrorAction SilentlyContinue
    return $file -and !$file.PSIsContainer -and !($file.Attributes -band [IO.FileAttributes]::ReparsePoint)
}

function Install-BootFiles($Owner, $Root, [switch]$BeforeSignIn) {
    Stop-LegacyMcctlForward $Owner $Root
    $directory = Get-BootDirectory $Owner
    if (!(Test-Path -LiteralPath $directory)) { New-Item -ItemType Directory -Path $directory | Out-Null }
    $dir = Get-Item -LiteralPath $directory
    if ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected link in boot directory.' }
    foreach ($file in 'mcctl-boot.ps1','steps/Network.ps1','lib/Engine.ps1','steps/Windows.ps1','steps/Services.ps1') {
        $dest = Join-Path $directory (Split-Path -Leaf $file)
        if ([IO.File]::Exists($dest) -and ((Get-Item -LiteralPath $dest).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw 'Unexpected link in boot files.'
        }
        Copy-Item -LiteralPath (Join-Path $Root $file) -Destination $dest -Force
    }
    if ($BeforeSignIn -or ('mcctl-boot-at-startup' -in $Owner.Tasks -and (Test-Path -LiteralPath (Join-Path $Root 'lib/BootToken.cs')))) {
        Install-BootTokenHelper $Root $directory
    }
}

function Get-LoginArguments($Owner, [switch]$Forward, [switch]$AtBoot) {
    $script = Join-Path (Get-BootDirectory $Owner) 'mcctl-boot.ps1'
    $arguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $script + '"'
    if ($Forward) { $arguments += ' -Forward' }
    if ($AtBoot) { $arguments += ' -AtBoot' }
    return $arguments
}

function Test-LoginIdentity($Account, $Sid) {
    if ($Account -eq $Sid) { return $true }
    try { return ([Security.Principal.NTAccount]$Account).Translate([Security.Principal.SecurityIdentifier]).Value -eq $Sid }
    catch { return $false }
}

function Test-LoginJob($Owner, $Task, $Name) {
    $forward = $Name -eq 'mcctl-forward'
    $level = if ($forward) { 'Highest' } else { 'Limited' }
    return $Task -and $Task.Description -eq $Owner.Id -and $Task.State -ne 'Disabled' -and
        $Task.Actions.Count -eq 1 -and $Task.Triggers.Count -eq 1 -and $Task.Triggers[0].Enabled -and
        $Task.Actions[0].Execute -eq "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -and
        $Task.Actions[0].Arguments -ceq (Get-LoginArguments $Owner -Forward:$forward) -and
        $Task.Principal.LogonType -eq 'Interactive' -and $Task.Principal.RunLevel -eq $level -and
        (Test-LoginIdentity $Task.Principal.UserId $Owner.Sid) -and
        $Task.Triggers[0].CimClass.CimClassName -eq 'MSFT_TaskLogonTrigger' -and
        (Test-LoginIdentity $Task.Triggers[0].UserId $Owner.Sid)
}

function Register-LoginJob($Owner, $Name, [switch]$Forward) {
    $arguments = Get-LoginArguments $Owner -Forward:$Forward
    $level = if ($Forward) { 'Highest' } else { 'Limited' }
    $action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Argument $arguments
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $Owner.Sid
    $principal = New-ScheduledTaskPrincipal -UserId $Owner.Sid -LogonType Interactive -RunLevel $level
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 5)
    Register-ScheduledTask -TaskName $Name -Description $Owner.Id -Action $action -Trigger $trigger -Principal $principal -Settings $settings | Out-Null
}

function Set-McctlStartup($Owner) {
    if ($Owner.NoAutoStart) { return }
    foreach ($name in 'mcctl-boot','mcctl-forward') {
        $task = Get-ScheduledTask -TaskName $name -TaskPath '\' -ErrorAction SilentlyContinue
        if ($task) {
            if ($name -notin $Owner.Tasks -or $task.Description -ne $Owner.Id) { throw "Scheduled task $name already exists." }
            if (Test-LoginJob $Owner $task $name) { continue }
            Unregister-ScheduledTask -TaskName $name -TaskPath '\' -Confirm:$false
        }
        if ($name -notin $Owner.Tasks) { $Owner.Tasks += $name; Save-MachineState $Owner }
        Register-LoginJob $Owner $name -Forward:($name -eq 'mcctl-forward')
    }
}

function Get-BootTaskNames {
    'mcctl-boot-at-startup', 'mcctl-forward-at-startup'
}

function Test-BootJob($Owner, $Task, $Name) {
    $forward = $Name -eq 'mcctl-forward-at-startup'
    $level = if ($forward) { 'Highest' } else { 'Limited' }
    return $Task -and $Task.Description -eq $Owner.Id -and $Task.State -ne 'Disabled' -and
        $Task.Actions.Count -eq 1 -and $Task.Triggers.Count -eq 1 -and $Task.Triggers[0].Enabled -and
        $Task.Actions[0].Execute -eq "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -and
        $Task.Actions[0].Arguments -ceq (Get-LoginArguments $Owner -Forward:$forward -AtBoot) -and
        $Task.Principal.LogonType -eq 'Password' -and $Task.Principal.RunLevel -eq $level -and
        (Test-LoginIdentity $Task.Principal.UserId $Owner.Sid) -and
        $Task.Triggers[0].CimClass.CimClassName -eq 'MSFT_TaskBootTrigger'
}

function New-BootTaskDefinition($Scheduler, $Owner, [pscredential]$Credential, [switch]$Forward) {
    $definition = $Scheduler.NewTask(0)
    $definition.RegistrationInfo.Description = $Owner.Id
    $definition.Principal.UserId = $Credential.UserName
    $definition.Principal.LogonType = 1 # TASK_LOGON_PASSWORD
    $definition.Principal.RunLevel = [int]$Forward.IsPresent
    $action = $definition.Actions.Create(0) # TASK_ACTION_EXEC
    $action.Path = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
    $action.Arguments = Get-LoginArguments $Owner -Forward:$Forward -AtBoot
    $trigger = $definition.Triggers.Create(8) # TASK_TRIGGER_BOOT
    $trigger.Delay = 'PT30S'
    $definition.Settings.DisallowStartIfOnBatteries = $false
    $definition.Settings.StopIfGoingOnBatteries = $false
    $definition.Settings.ExecutionTimeLimit = 'PT5M'
    $definition.Settings.RestartInterval = 'PT1M'
    $definition.Settings.RestartCount = 3
    return $definition
}

function Register-BootJob($Owner, $Name, [pscredential]$Credential, [switch]$Forward, [switch]$Replace) {
    try {
        $scheduler = New-Object -ComObject 'Schedule.Service'
        $scheduler.Connect()
        $definition = New-BootTaskDefinition $scheduler $Owner $Credential -Forward:$Forward
        $folder = $scheduler.GetFolder('\')
        $flags = if ($Replace) { 4 } else { 2 } # TASK_UPDATE or TASK_CREATE
        # Use the scheduler API directly so PowerShell module parameter logging cannot capture the password.
        $null = $folder.RegisterTaskDefinition($Name, $definition, $flags, $Credential.UserName,
            $Credential.GetNetworkCredential().Password, 1, $null)
    } catch {
        $failure = [InvalidOperationException]::new(
            'Windows could not register startup. Check the owner account password and its batch logon permission, then retry.')
        # ERROR_LOGON_FAILURE is a rejection before Task Scheduler replaces the definition.
        $failure.Data['BootCredentialRejected'] = $_.Exception.GetBaseException().HResult -eq 0x8007052E
        throw $failure
    }
}

function Get-McctlBootStartupStatus($Owner, [switch]$IgnorePending) {
    $expected = @(Get-BootTaskNames)
    $owned = 0
    $configured = 0
    foreach ($name in $expected) {
        $task = Get-ScheduledTask -TaskName $name -TaskPath '\' -ErrorAction SilentlyContinue
        if ($name -notin $Owner.Tasks) { continue }
        $owned++
        if (Test-BootJob $Owner $task $name) { $configured++ }
    }
    if ($configured -eq $expected.Count -and ($IgnorePending -or !$Owner.BootStartupPending) -and
        (Test-BootTokenHelper $Owner)) { return 'enabled' }
    if ($owned) { return 'needsRepair' }
    return 'disabled'
}

function Set-McctlBootStartup($Owner, $Root, [pscredential]$Credential) {
    if (!(Test-LoginIdentity $Credential.UserName $Owner.Sid) -or !$Credential.Password.Length) {
        throw 'Supply the installing Windows account password.'
    }
    $pending = @()
    $names = @(Get-BootTaskNames)
    foreach ($name in $names) {
        $task = Get-ScheduledTask -TaskName $name -TaskPath '\' -ErrorAction SilentlyContinue
        if ($task -and ($task.Description -ne $Owner.Id -or $name -notin $Owner.Tasks)) {
            throw "Scheduled task $name already exists."
        }
        if (!$task) { $pending += $name }
    }
    Install-BootFiles $Owner $Root -BeforeSignIn
    $wasPending = [bool]$Owner.BootStartupPending
    $registered = 0
    $Owner | Add-Member NoteProperty BootStartupPending $true -Force
    Save-MachineState $Owner
    try {
        foreach ($name in $names) {
            if ($name -notin $Owner.Tasks) {
                $Owner.Tasks += $name
                Save-MachineState $Owner
            }
            Register-BootJob $Owner $name $Credential -Forward:($name -eq 'mcctl-forward-at-startup') `
                -Replace:($name -notin $pending)
            $registered++
        }
        if ((Get-McctlBootStartupStatus $Owner -IgnorePending) -ne 'enabled') { throw 'Boot startup verification failed.' }
    } catch {
        # A refresh may already have replaced the credential of an existing task.
        # Roll back only new tasks and keep the existing pair available for retry.
        foreach ($name in $pending) {
            if ($name -in $Owner.Tasks) { Remove-OwnedStartupTask $Owner $name }
        }
        $Owner.Tasks = @($Owner.Tasks | Where-Object { $_ -notin $pending })
        if (!$registered -and !$wasPending -and $_.Exception.Data['BootCredentialRejected']) {
            $Owner.PSObject.Properties.Remove('BootStartupPending')
        }
        Save-MachineState $Owner
        throw
    }
    $Owner.PSObject.Properties.Remove('BootStartupPending')
    Save-MachineState $Owner
}

function Remove-OwnedStartupTask($Owner, $Name) {
    $task = Get-ScheduledTask -TaskName $Name -TaskPath '\' -ErrorAction SilentlyContinue
    if ($task -and $task.Description -eq $Owner.Id) {
        if ($task.State -eq 'Running') { Stop-ScheduledTask -TaskName $Name -TaskPath '\' }
        Unregister-ScheduledTask -TaskName $Name -TaskPath '\' -Confirm:$false
    }
}

function Remove-McctlBootStartup($Owner) {
    $names = @(Get-BootTaskNames)
    foreach ($name in $Owner.Tasks) {
        if ($name -in $names) { Remove-OwnedStartupTask $Owner $name }
    }
    $Owner.Tasks = @($Owner.Tasks | Where-Object { $_ -notin $names })
    $Owner.PSObject.Properties.Remove('BootStartupPending')
    Save-MachineState $Owner
    Remove-ItemProperty -LiteralPath 'HKCU:\Software\mcctl\Boot' -Name "mcctl-$($Owner.Id)" -ErrorAction SilentlyContinue
}

function Remove-McctlStartup($Owner) {
    $names = @('mcctl-boot', 'mcctl-forward') + @(Get-BootTaskNames)
    foreach ($name in $Owner.Tasks) {
        if ($name -notin $names) { throw 'Unknown task in ownership journal.' }
        Remove-OwnedStartupTask $Owner $name
    }
    Remove-ItemProperty -LiteralPath 'HKCU:\Software\mcctl\Boot' -Name "mcctl-$($Owner.Id)" -ErrorAction SilentlyContinue
}
