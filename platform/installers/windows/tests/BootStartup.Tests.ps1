BeforeAll {
    $installer = Split-Path $PSScriptRoot
    . "$installer/lib/Engine.ps1"
    . "$installer/steps/Windows.ps1"
    . "$installer/steps/Network.ps1"
    . "$installer/steps/Startup.ps1"
    . "$installer/mcctl-boot.ps1"
    . "$installer/steps/Services.ps1"
}

Describe 'Restricted Windows boot helper' {
    It 'installs the boot payload without compiling an unsigned DLL' {
        $directory = Join-Path $TestDrive 'installed-boot'
        Mock Get-BootDirectory { Join-Path $TestDrive 'installed-boot' }
        $owner = @{ Tasks = @('mcctl-boot-at-startup') }

        Install-BootFiles $owner $installer

        (Join-Path $directory 'mcctl-boot.ps1') | Should -Exist
        (Join-Path $directory 'BootToken.dll') | Should -Not -Exist
    }

    It 'reports the reduced-token worker result <Result> to Task Scheduler' -TestCases @(
        @{ Result = 0; Expected = 0 }
        @{ Result = 1; Expected = 1 }
        @{ Result = 42; Expected = 1 }
    ) {
        param($Result, $Expected)
        $worker = Join-Path $TestDrive "worker-$Result.ps1"
        $script = @'
param([switch]$AtBoot, [switch]$RestrictedBoot, [string]$BootControlChannel)
$ErrorActionPreference = 'Stop'
if (!$AtBoot -or !$RestrictedBoot) { exit 2 }
$name = $BootControlChannel
. '__BOOT_SCRIPT__'
$channel = Connect-BootWorkerChannel $name
Complete-BootWorkerChannel $channel __STATUS__
[IO.File]::WriteAllText('__RECEIPT__','closed')
'@
        $receipt = Join-Path $TestDrive "completed-$Result"
        $source = (Join-Path $installer 'mcctl-boot.ps1').Replace("'", "''")
        [IO.File]::WriteAllText($worker, $script.Replace('__BOOT_SCRIPT__', $source).Replace('__STATUS__', [string]$Result).Replace('__RECEIPT__', $receipt.Replace("'", "''")))

        Invoke-RestrictedBootWorker $worker ([Security.Principal.WindowsIdentity]::GetCurrent().User) | Should -Be $Expected
        for ($i = 0; $i -lt 30 -and !(Test-Path -LiteralPath $receipt); $i++) { Start-Sleep -Milliseconds 100 }
        $receipt | Should -Exist
    }

    It 'rejects an installed boot script from a previous package' {
        $directory = Join-Path $TestDrive 'old-boot'
        [IO.Directory]::CreateDirectory($directory) | Out-Null
        Mock Get-BootDirectory { Join-Path $TestDrive 'old-boot' }
        $destination = Join-Path $directory 'mcctl-boot.ps1'
        [IO.File]::WriteAllText($destination, '# Previous boot action')
        Test-InstalledBootScript @{} $installer | Should -BeFalse
        Copy-Item -LiteralPath (Join-Path $installer 'mcctl-boot.ps1') -Destination $destination -Force
        Test-InstalledBootScript @{} $installer | Should -BeTrue
    }

    It 'ends the reduced-token worker when its launcher is stopped' {
        $worker = Join-Path $TestDrive 'holding-worker.ps1'
        $receipt = Join-Path $TestDrive 'holding-worker.json'
        $source = (Join-Path $installer 'mcctl-boot.ps1').Replace("'", "''")
        $script = @'
param([switch]$AtBoot, [switch]$RestrictedBoot, [string]$BootControlChannel)
$ErrorActionPreference = 'Stop'
$name = $BootControlChannel
. '__BOOT_SCRIPT__'
$channel = Connect-BootWorkerChannel $name
$worker = Get-Process -Id $PID
$powershell = Join-Path ([Environment]::SystemDirectory) 'WindowsPowerShell/v1.0/powershell.exe'
$child = Start-Process -FilePath $powershell -ArgumentList '-NoProfile','-NonInteractive','-Command','"Start-Sleep -Seconds 45"' -WindowStyle Hidden -PassThru
$receipt = @{
    Id = $PID; Started = $worker.StartTime.ToUniversalTime().Ticks
    ChildId = $child.Id; ChildStarted = $child.StartTime.ToUniversalTime().Ticks
} | ConvertTo-Json -Compress
[IO.File]::WriteAllText('__RECEIPT__.tmp', $receipt)
[IO.File]::Move('__RECEIPT__.tmp', '__RECEIPT__')
Start-Sleep -Seconds 45
Complete-BootWorkerChannel $channel 0
'@
        [IO.File]::WriteAllText($worker, $script.Replace('__BOOT_SCRIPT__', $source).Replace('__RECEIPT__', $receipt.Replace("'", "''")))
        $command = ". '$source'; Invoke-RestrictedBootWorker '" + $worker.Replace("'", "''") + "' ([Security.Principal.WindowsIdentity]::GetCurrent().User)"
        $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))
        $launcher = Start-Process -FilePath (Get-BootPowerShellPath) -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand',$encoded -WindowStyle Hidden -PassThru
        $running = $null
        $child = $null
        try {
            # Allow the launcher its full connection window before judging worker readiness.
            $deadline = [datetime]::UtcNow.AddSeconds(25)
            while (!(Test-Path -LiteralPath $receipt) -and !$launcher.HasExited -and [datetime]::UtcNow -lt $deadline) {
                Start-Sleep -Milliseconds 200
            }
            if (!(Test-Path -LiteralPath $receipt)) {
                if ($launcher.HasExited) { throw "The boot fixture launcher exited with code $($launcher.ExitCode) before the worker was ready." }
                throw 'The boot fixture worker did not become ready within 25 seconds.'
            }
            $reported = Get-Content -LiteralPath $receipt -Raw | ConvertFrom-Json
            # Accessing the process handle pins this instance even if Windows recycles the ID.
            $running = Get-Process -Id $reported.Id
            $null = $running.Handle
            $running.StartTime.ToUniversalTime().Ticks | Should -Be $reported.Started
            $child = Get-Process -Id $reported.ChildId
            $null = $child.Handle
            $child.StartTime.ToUniversalTime().Ticks | Should -Be $reported.ChildStarted
            Stop-Process -InputObject $launcher
            $running.WaitForExit(5000) | Should -BeTrue
            $child.WaitForExit(5000) | Should -BeTrue
        } finally {
            if (!$launcher.HasExited) { Stop-Process -InputObject $launcher }
            if ($running -and !$running.HasExited -and $running.StartTime.ToUniversalTime().Ticks -eq $reported.Started) {
                Stop-Process -InputObject $running
            }
            if ($child -and !$child.HasExited -and $child.StartTime.ToUniversalTime().Ticks -eq $reported.ChildStarted) {
                Stop-Process -InputObject $child
            }
        }
    }
}

Describe 'Windows startup before sign-in' {
    BeforeEach {
        $owner = [pscustomobject]@{ Id=[guid]::NewGuid().ToString(); Sid='S-1-5-21-1234'; Tasks=@() }
        $password = ConvertTo-SecureString 'fixture-password' -AsPlainText -Force
        $credential = [pscredential]::new($owner.Sid, $password)
        Mock Save-MachineState {}
        Mock Install-BootFiles {}
        Mock Test-InstalledBootScript { $true }
        Mock Get-ScheduledTask { $null }
        Mock Get-ScheduledTaskInfo { [pscustomobject]@{LastTaskResult=0} }
        Mock Unregister-ScheduledTask {}
        Mock Stop-ScheduledTask {}
        Mock Remove-ItemProperty {}
    }

    It 'preserves the caller operation while dispatching startup under the machine lock' {
        $operation = 'enable'
        $dispatched = Invoke-McctlMachineLock {
            if ($operation -eq 'enable') { 'enable' } else { 'disable' }
        }
        $dispatched | Should -Be 'enable'
    }

    It 'builds native boot task definitions with separate privilege levels and no password' {
        $scheduler = New-Object -ComObject 'Schedule.Service'
        $scheduler.Connect()
        $service = New-BootTaskDefinition $scheduler $owner $credential
        $forward = New-BootTaskDefinition $scheduler $owner $credential -Forward
        $service.Principal.UserId | Should -Be $owner.Sid
        $service.Principal.LogonType | Should -Be 1
        $service.Principal.RunLevel | Should -Be 0
        $forward.Principal.UserId | Should -Be $owner.Sid
        $forward.Principal.LogonType | Should -Be 1
        $forward.Principal.RunLevel | Should -Be 1
        ([xml]$service.XmlText).Task.Triggers.BootTrigger.Delay | Should -Be 'PT30S'
        ([xml]$forward.XmlText).Task.Actions.Exec.Arguments | Should -Match ' -Forward -AtBoot$'
        $service.XmlText | Should -Not -Match 'fixture-password'
        $forward.XmlText | Should -Not -Match 'fixture-password'
    }

    It 'pins the scheduled executable to the Windows system directory' {
        $scheduler = New-Object -ComObject 'Schedule.Service'
        $scheduler.Connect()
        $previous = $env:SystemRoot
        try {
            $env:SystemRoot = Join-Path $TestDrive 'user-controlled'
            $definition = New-BootTaskDefinition $scheduler $owner $credential -Forward
        } finally { $env:SystemRoot = $previous }
        $definition.Actions.Item(1).Path | Should -Be (Join-Path ([Environment]::SystemDirectory) 'WindowsPowerShell/v1.0/powershell.exe').Replace('/','\')
    }

    It 'verifies password logon, owner, boot trigger and action from an existing task' {
        $task = [pscustomobject]@{
            Description=$owner.Id;State='Ready'
            Actions=@([pscustomobject]@{
                Execute="$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
                Arguments=(Get-LoginArguments $owner -AtBoot)
            })
            Principal=[pscustomobject]@{UserId=$owner.Sid;LogonType='Password';RunLevel='Limited'}
            Triggers=@([pscustomobject]@{Enabled=$true;CimClass=@{CimClassName='MSFT_TaskBootTrigger'}})
        }
        Test-BootJob $owner $task 'mcctl-boot-at-startup' | Should -BeTrue
        $task.Principal.LogonType='Interactive'
        Test-BootJob $owner $task 'mcctl-boot-at-startup' | Should -BeFalse
        $task.Principal.LogonType='Password'
        $task.Triggers[0].CimClass.CimClassName='MSFT_TaskLogonTrigger'
        Test-BootJob $owner $task 'mcctl-boot-at-startup' | Should -BeFalse
    }

    It 'does not overwrite a colliding task or touch another startup task' {
        Mock Register-BootJob {}
        Mock Get-ScheduledTask { [pscustomobject]@{Description='another owner'} } -ParameterFilter {
            $TaskName -eq 'mcctl-forward-at-startup'
        }
        { Set-McctlBootStartup $owner $installer $credential } | Should -Throw '*already exists*'
        Should -Invoke Register-BootJob -Times 0
        Should -Invoke Install-BootFiles -Times 0
    }

    It 'rolls back the new service task if the forwarding task could not be registered' {
        $owner.Tasks=@('mcctl-boot','mcctl-forward')
        $script:bootServiceRegistered=$false
        Mock Register-BootJob { $script:bootServiceRegistered=$true } -ParameterFilter {
            $Name -eq 'mcctl-boot-at-startup'
        }
        Mock Register-BootJob { throw 'fixture rejected the batch credential' } -ParameterFilter {
            $Name -eq 'mcctl-forward-at-startup'
        }
        Mock Get-ScheduledTask {
            if ($script:bootServiceRegistered) { [pscustomobject]@{Description=$owner.Id;State='Ready'} }
        } -ParameterFilter { $TaskName -eq 'mcctl-boot-at-startup' }
        { Set-McctlBootStartup $owner $installer $credential } | Should -Throw '*fixture rejected*'
        $owner.Tasks | Should -Be @('mcctl-boot','mcctl-forward')
        Should -Invoke Unregister-ScheduledTask -Times 1 -Exactly -ParameterFilter { $TaskName -eq 'mcctl-boot-at-startup' }
        Should -Invoke Unregister-ScheduledTask -Times 0 -ParameterFilter { $TaskName -in 'mcctl-boot','mcctl-forward' }
    }

    It 'does not claim a partially refreshed credential pair is enabled' {
        $owner.Tasks=@('mcctl-boot-at-startup','mcctl-forward-at-startup')
        Mock Get-ScheduledTask { [pscustomobject]@{Description=$owner.Id;State='Ready'} }
        Mock Test-BootJob { $true }
        Mock Register-BootJob {} -ParameterFilter { $Name -eq 'mcctl-boot-at-startup' }
        Mock Register-BootJob { throw 'fixture interrupted credential refresh' } -ParameterFilter {
            $Name -eq 'mcctl-forward-at-startup'
        }
        { Set-McctlBootStartup $owner $installer $credential } | Should -Throw '*interrupted*'
        Get-McctlBootStartupStatus $owner $installer | Should -Be 'needsRepair'
        Should -Invoke Unregister-ScheduledTask -Times 0
    }

    It 'preserves working tasks if Windows rejects the password before the first update' {
        $owner.Tasks=@('mcctl-boot-at-startup','mcctl-forward-at-startup')
        Mock Get-ScheduledTask { [pscustomobject]@{Description=$owner.Id;State='Ready'} }
        Mock Test-BootJob { $true }
        Mock Register-BootJob {
            $error = [InvalidOperationException]::new('fixture invalid password')
            $error.Data['BootCredentialRejected'] = $true
            throw $error
        }
        { Set-McctlBootStartup $owner $installer $credential } | Should -Throw '*invalid password*'
        Get-McctlBootStartupStatus $owner $installer | Should -Be 'enabled'
        Should -Invoke Register-BootJob -Times 1 -Exactly
        Should -Invoke Unregister-ScheduledTask -Times 0
    }

    It 'reports failure from either verified boot job even when both task definitions are valid' -ForEach @(
        @{ failedTask='mcctl-boot-at-startup' }
        @{ failedTask='mcctl-forward-at-startup' }
    ) {
        $owner.Tasks=@(Get-BootTaskNames)
        Mock Get-ScheduledTask { [pscustomobject]@{Description=$owner.Id;State='Ready'} }
        Mock Test-BootJob { $true }
        Mock Get-ScheduledTaskInfo { [pscustomobject]@{LastTaskResult=1} } -ParameterFilter {
            $TaskName -eq $failedTask
        }

        Get-McctlBootStartupStatus $owner $installer | Should -Be 'runFailed'
    }

    It 'reports an unverified run when a verified task has not run yet' {
        $owner.Tasks=@(Get-BootTaskNames)
        Mock Get-ScheduledTask { [pscustomobject]@{Description=$owner.Id;State='Ready'} }
        Mock Test-BootJob { $true }
        Mock Get-ScheduledTaskInfo { [pscustomobject]@{LastTaskResult=0x00041303} } -ParameterFilter {
            $TaskName -eq 'mcctl-forward-at-startup'
        }

        Get-McctlBootStartupStatus $owner $installer | Should -Be 'runUnverified'
    }

    It 'reports an unverified run when Windows denies access to the last run information' {
        $owner.Tasks=@(Get-BootTaskNames)
        Mock Get-ScheduledTask { [pscustomobject]@{Description=$owner.Id;State='Ready'} }
        Mock Test-BootJob { $true }
        Mock Get-ScheduledTaskInfo { throw 'access denied' }

        Get-McctlBootStartupStatus $owner $installer | Should -Be 'runUnverified'
    }

    It 'waits for a running job to finish before judging its previous result' {
        $owner.Tasks=@(Get-BootTaskNames)
        Mock Get-ScheduledTask { [pscustomobject]@{Description=$owner.Id;State='Ready'} }
        Mock Get-ScheduledTask { [pscustomobject]@{Description=$owner.Id;State='Running'} } -ParameterFilter {
            $TaskName -eq 'mcctl-boot-at-startup'
        }
        Mock Test-BootJob { $true }

        Get-McctlBootStartupStatus $owner $installer | Should -Be 'runUnverified'
        Should -Invoke Get-ScheduledTaskInfo -Times 0 -Exactly -ParameterFilter { $TaskName -eq 'mcctl-boot-at-startup' }
    }

    It 'can verify registration before the jobs have a completed run' {
        $owner.Tasks=@(Get-BootTaskNames)
        Mock Get-ScheduledTask { [pscustomobject]@{Description=$owner.Id;State='Ready'} }
        Mock Test-BootJob { $true }
        Mock Register-BootJob {}

        { Set-McctlBootStartup $owner $installer $credential } | Should -Not -Throw
        Should -Invoke Register-BootJob -Times 2 -Exactly
        Should -Invoke Get-ScheduledTaskInfo -Times 0 -Exactly
    }

    It 'never reads run information for an incomplete or replaced boot pair' {
        $owner.Tasks=@(Get-BootTaskNames)
        Mock Get-ScheduledTask { [pscustomobject]@{Description=$owner.Id;State='Ready'} }
        Mock Get-ScheduledTask { [pscustomobject]@{Description='replacement';State='Ready'} } -ParameterFilter {
            $TaskName -eq 'mcctl-forward-at-startup'
        }
        Mock Test-BootJob { $Task.Description -eq $Owner.Id }

        Get-McctlBootStartupStatus $owner $installer | Should -Be 'needsRepair'
        Should -Invoke Get-ScheduledTaskInfo -Times 0 -Exactly
    }

    It 'disables the installed boot pair while preserving the independently installed login pair' {
        $owner.Tasks=@('mcctl-boot','mcctl-forward','mcctl-boot-at-startup','mcctl-forward-at-startup')
        Mock Get-ScheduledTask { [pscustomobject]@{Description=$owner.Id;State='Ready'} }
        Remove-McctlBootStartup $owner
        $owner.Tasks | Should -Be @('mcctl-boot','mcctl-forward')
        Should -Invoke Unregister-ScheduledTask -Times 2 -Exactly
        Should -Invoke Unregister-ScheduledTask -Times 0 -ParameterFilter { $TaskName -in 'mcctl-boot','mcctl-forward' }
    }

    It 'uninstalls owned boot tasks without removing a replacement with a different owner' {
        $owner.Tasks=@('mcctl-boot','mcctl-boot-at-startup','mcctl-forward-at-startup')
        Mock Get-ScheduledTask { [pscustomobject]@{Description=$owner.Id;State='Running'} } -ParameterFilter {
            $TaskName -in 'mcctl-boot','mcctl-boot-at-startup'
        }
        Mock Get-ScheduledTask { [pscustomobject]@{Description='replacement'} } -ParameterFilter {
            $TaskName -eq 'mcctl-forward-at-startup'
        }
        Remove-McctlStartup $owner
        Should -Invoke Stop-ScheduledTask -Times 1 -Exactly -ParameterFilter { $TaskName -eq 'mcctl-boot-at-startup' }
        Should -Invoke Unregister-ScheduledTask -Times 1 -Exactly -ParameterFilter { $TaskName -eq 'mcctl-boot-at-startup' }
        Should -Invoke Unregister-ScheduledTask -Times 0 -ParameterFilter { $TaskName -eq 'mcctl-forward-at-startup' }
    }

    It 'checks guest dashboard health at boot before publishing its forwarding address' {
        Mock Find-Distribution { [pscustomobject]@{ Id='distro-id' } }
        Mock Invoke-Wsl { @{ Output='1.0.0.0 dev eth0 src 172.27.102.69' } }
        Mock Get-BootContext { @{ State=@{} } }
        Mock Test-McctlHealth { $true }
        Mock Publish-BootAddress {}
        Mock Write-BootTailscaleStatus {}
        $owner | Add-Member NoteProperty DistroId 'distro-id'
        $owner | Add-Member NoteProperty Distro 'minecraft-os'
        Invoke-BootSession $owner -AtBoot
        Should -Invoke Test-McctlHealth -Times 1 -Exactly -ParameterFilter { $GuestConsole }
        Should -Invoke Publish-BootAddress -Times 1 -Exactly -ParameterFilter { $AtBoot -and $Address -eq '172.27.102.69' }
    }

    It 'ignores a cached address from before the current Windows boot' {
        Mock Get-Item {
            $key=[pscustomobject]@{}
            $key | Add-Member ScriptMethod GetValue { "$([DateTime]::UtcNow.AddSeconds(-20).Ticks) 172.27.102.69" }
            return $key
        }
        Mock Get-CimInstance { @{ LastBootUpTime=[DateTime]::Now.AddSeconds(-10) } }
        Read-BootAddress $owner -AtBoot | Should -BeNullOrEmpty
        Read-BootAddress $owner | Should -Be '172.27.102.69'
    }
}
