function Get-BootDirectory($Owner) {
    Join-Path ([Environment]::GetFolderPath('ProgramFiles')) "mcctl-wsl-$([guid]$Owner.Id)"
}

function Install-BootFiles($Owner, $Root) {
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

function Register-LoginJob($Owner, $Name, [switch]$Forward) {
    $script = Join-Path (Get-BootDirectory $Owner) 'mcctl-boot.ps1'
    $arguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $script + '"'
    $level = 'Limited'
    if ($Forward) { $arguments += ' -Forward'; $level = 'Highest' }
    $action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Argument $arguments
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $Owner.Sid
    $principal = New-ScheduledTaskPrincipal -UserId $Owner.Sid -LogonType Interactive -RunLevel $level
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 5)
    Register-ScheduledTask -TaskName $Name -Description $Owner.Id -Action $action -Trigger $trigger -Principal $principal -Settings $settings | Out-Null
}

function Set-McctlStartup($Owner) {
    foreach ($name in 'mcctl-boot','mcctl-forward') {
        $task = Get-ScheduledTask -TaskName $name -TaskPath '\' -ErrorAction SilentlyContinue
        if ($task) {
            if ($name -notin $Owner.Tasks -or $task.Description -ne $Owner.Id) { throw "Scheduled task $name already exists." }
            continue
        }
        Register-LoginJob $Owner $name -Forward:($name -eq 'mcctl-forward')
        if ($name -notin $Owner.Tasks) { $Owner.Tasks += $name; Save-MachineState $Owner }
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
