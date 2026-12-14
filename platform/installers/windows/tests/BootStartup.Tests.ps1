BeforeAll {
    $installer = Split-Path $PSScriptRoot
    . "$installer/lib/Engine.ps1"
    . "$installer/steps/Windows.ps1"
    . "$installer/steps/Network.ps1"
    . "$installer/steps/Startup.ps1"
    . "$installer/mcctl-boot.ps1"
    . "$installer/steps/Services.ps1"
}

Describe 'Windows startup before sign-in' {
    BeforeEach {
        $owner = [pscustomobject]@{ Id=[guid]::NewGuid().ToString(); Sid='S-1-5-21-1234'; Tasks=@() }
        $password = ConvertTo-SecureString 'fixture-password' -AsPlainText -Force
        $credential = [pscredential]::new($owner.Sid, $password)
        Mock Save-MachineState {}
        Mock Install-BootFiles {}
        Mock Get-ScheduledTask { $null }
        Mock Register-ScheduledTask {}
        Mock Unregister-ScheduledTask {}
        Mock Stop-ScheduledTask {}
        Mock Remove-ItemProperty {}
    }

    It 'uses an actual boot trigger and separate privilege levels for the same owner' {
        Register-BootJob $owner 'mcctl-boot-at-startup' $credential
        Register-BootJob $owner 'mcctl-forward-at-startup' $credential -Forward
        Should -Invoke Register-ScheduledTask -Times 1 -Exactly -ParameterFilter {
            $TaskName -eq 'mcctl-boot-at-startup' -and $User -eq $owner.Sid -and $Password -eq 'fixture-password' -and
            $RunLevel -eq 'Limited' -and $Trigger[0].CimClass.CimClassName -eq 'MSFT_TaskBootTrigger' -and
            $Action[0].Arguments -match ' -AtBoot$' -and $Action[0].Arguments -notmatch 'fixture-password'
        }
        Should -Invoke Register-ScheduledTask -Times 1 -Exactly -ParameterFilter {
            $TaskName -eq 'mcctl-forward-at-startup' -and $User -eq $owner.Sid -and $RunLevel -eq 'Highest' -and
            $Action[0].Arguments -match ' -Forward -AtBoot$'
        }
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
        Mock Get-ScheduledTask { [pscustomobject]@{Description='another owner'} } -ParameterFilter {
            $TaskName -eq 'mcctl-forward-at-startup'
        }
        { Set-McctlBootStartup $owner $installer $credential } | Should -Throw '*already exists*'
        Should -Invoke Register-ScheduledTask -Times 0
        Should -Invoke Install-BootFiles -Times 0
    }

    It 'rolls back the new service task if the forwarding task could not be registered' {
        $owner.Tasks=@('mcctl-boot','mcctl-forward')
        $script:bootServiceRegistered=$false
        Mock Register-ScheduledTask { $script:bootServiceRegistered=$true } -ParameterFilter {
            $TaskName -eq 'mcctl-boot-at-startup'
        }
        Mock Register-ScheduledTask { throw 'fixture rejected the batch credential' } -ParameterFilter {
            $TaskName -eq 'mcctl-forward-at-startup'
        }
        Mock Get-ScheduledTask {
            if ($script:bootServiceRegistered) { [pscustomobject]@{Description=$owner.Id;State='Ready'} }
        } -ParameterFilter { $TaskName -eq 'mcctl-boot-at-startup' }
        { Set-McctlBootStartup $owner $installer $credential } | Should -Throw '*Windows could not register startup*'
        $owner.Tasks | Should -Be @('mcctl-boot','mcctl-forward')
        Should -Invoke Unregister-ScheduledTask -Times 1 -Exactly -ParameterFilter { $TaskName -eq 'mcctl-boot-at-startup' }
        Should -Invoke Unregister-ScheduledTask -Times 0 -ParameterFilter { $TaskName -in 'mcctl-boot','mcctl-forward' }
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
