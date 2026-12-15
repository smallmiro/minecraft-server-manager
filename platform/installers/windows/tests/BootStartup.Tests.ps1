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
    It 'compiles the restricted token helper as a managed assembly in the requested directory' {
        $directory = Join-Path $TestDrive 'boot-helper'
        [IO.Directory]::CreateDirectory($directory) | Out-Null
        Install-BootTokenHelper $installer $directory
        $assemblyPath = Join-Path $directory 'BootToken.dll'
        $bytes = [IO.File]::ReadAllBytes($assemblyPath)
        $bytes.Length | Should -BeGreaterThan 1024
        [Text.Encoding]::ASCII.GetString($bytes, 0, 2) | Should -Be 'MZ'
        Install-BootTokenHelper $installer $directory
        @(Get-ChildItem -LiteralPath $directory -File).Name | Should -Be @('BootToken.dll')
    }
}

Describe 'Windows startup before sign-in' {
    BeforeEach {
        $owner = [pscustomobject]@{ Id=[guid]::NewGuid().ToString(); Sid='S-1-5-21-1234'; Tasks=@() }
        $password = ConvertTo-SecureString 'fixture-password' -AsPlainText -Force
        $credential = [pscredential]::new($owner.Sid, $password)
        Mock Save-MachineState {}
        Mock Install-BootFiles {}
        Mock Test-BootTokenHelper { $true }
        Mock Get-ScheduledTask { $null }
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
        Get-McctlBootStartupStatus $owner | Should -Be 'needsRepair'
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
        Get-McctlBootStartupStatus $owner | Should -Be 'enabled'
        Should -Invoke Register-BootJob -Times 1 -Exactly
        Should -Invoke Unregister-ScheduledTask -Times 0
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
