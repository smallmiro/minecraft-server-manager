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

function Install-BootFiles($Owner, $Root) {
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
}

function Get-LoginArguments($Owner, [switch]$Forward) {
    $script = Join-Path (Get-BootDirectory $Owner) 'mcctl-boot.ps1'
    $arguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $script + '"'
    if ($Forward) { $arguments += ' -Forward' }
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

function Remove-McctlStartup($Owner) {
    foreach ($name in $Owner.Tasks) {
        if ($name -notin 'mcctl-boot','mcctl-forward') { throw 'Unknown task in ownership journal.' }
        $task = Get-ScheduledTask -TaskName $name -TaskPath '\' -ErrorAction SilentlyContinue
        if ($task -and $task.Description -eq $Owner.Id) {
            if ($task.State -eq 'Running') { Stop-ScheduledTask -TaskName $name -TaskPath '\' }
            Unregister-ScheduledTask -TaskName $name -TaskPath '\' -Confirm:$false
        }
    }
}
