BeforeAll {
    $installer = Split-Path $PSScriptRoot
    . "$installer/lib/Engine.ps1"
    . "$installer/steps/Windows.ps1"
    . "$installer/steps/Distro.ps1"
    . "$installer/steps/Services.ps1"
    . "$installer/lib/Wizard.ps1"
}

Describe 'Wizard selection, settings and input' {
    BeforeEach {
        $values=@{
            HostIp='192.168.0.1'; MemoryGB=4; AdminEmail='a@example.com'; AdminName='Alex "Game"'
            Password='test-only-secret'; PlayitKey='test-only-token'; Telemetry=$false
            StartAtLogin=$false; KeepAwake=$false; Consent=$false
        }
        $target=[pscustomobject]@{ Name='mcctl'; Existing=$false; ExistingInstall=$false; Eligible=$true }
    }
    It 'keeps both secrets off the command line and applies privacy choices' {
        $options = Get-WizardOptions $target $values '4.0.0'
        $info = New-SetupProcessInfo $installer $options
        $info.Arguments | Should -Not -Match 'test-only|PlayitKey|Password'
        $info.Arguments | Should -Match '-NoTelemetry'
        $info.Arguments | Should -Match '-NoAutoStart'
        $info.Arguments | Should -Not -Match '-KeepAwake|-PublicNetwork'
        $info.RedirectStandardInput | Should -BeTrue
        $info.RedirectStandardOutput | Should -BeTrue
        $info.UseShellExecute | Should -BeFalse
    }
    It 'does not admit blocked distributions or an existing distro without consent' {
        $target.Existing=$true
        { Get-WizardOptions $target $values '4.0.0' } | Should -Throw '*confirm*'
        $values.Consent=$true
        $target.Eligible=$false
        { Get-WizardOptions $target $values '4.0.0' } | Should -Throw '*eligible*'
    }
    It 'omits input fields for existing data and enables selected options' {
        $values.Consent=$true
        $values.Telemetry=$true
        $values.KeepAwake=$true
        $values.StartAtLogin=$true
        $target.Existing=$true
        $target.ExistingInstall=$true
        $options=Get-WizardOptions $target $values '4.0.0'
        $options.UseExistingDistro | Should -Be 'mcctl'
        $options.Yes | Should -BeTrue
        $options.KeepAwake | Should -BeTrue
        $options.Keys | Should -Not -Contain 'AdminEmail'
        $options.Keys | Should -Not -Contain 'NoTelemetry'
        $options.Keys | Should -Not -Contain 'NoAutoStart'
        Get-WizardInput $target $values | Should -Not -Match 'test-only'
    }
    It 'refuses malformed memory, LAN address and empty password before starting' {
        $values.MemoryGB='4GB'
        { Get-WizardOptions $target $values '4.0.0' } | Should -Throw '*memory*'
        $values.MemoryGB=''
        $values.HostIp='localhost'
        { Get-WizardOptions $target $values '4.0.0' } | Should -Throw '*IPv4*'
        $values.HostIp='192.168.0.1'
        $values.Password=''
        { Get-WizardOptions $target $values '4.0.0' } | Should -Throw '*password*'
    }
    It 'reports cancellation and failure without treating either as success' {
        Get-SetupResult 0 | Should -Be 'Finished'
        Get-SetupResult 3010 | Should -Be 'Restart'
        Get-SetupResult 1223 | Should -Be 'Cancelled'
        Get-SetupResult 1 | Should -Be 'Failed'
    }
    It 'passes the Playit key only to the CLI stdin' {
        $ctx=New-InstallContext $TestDrive $installer @{ McctlSpec='4.0.0'; AdminEmail='a@example.com'; AdminName='Alex'; PlayitKey='test-only-token' }
        $ctx.State.LinuxUser='alex'
        $ctx.Password='test-only-secret'
        Mock Test-InitFiles { $false }
        Mock Assert-UnattendedCli {}
        Mock Invoke-Linux { if ($Command[0] -eq 'getent') { 'alex:x:1000:1000::/home/alex:/bin/bash' } }
        Install-McctlServices $ctx
        Should -Invoke Invoke-Linux -Times 1 -Exactly -ParameterFilter { $Command -contains '--playit-key-stdin' -and $InputLine -eq 'test-only-token' }
        Should -Invoke Invoke-Linux -Times 0 -ParameterFilter { ($Command -join ' ') -match 'test-only' }
    }
}

Describe 'Wizard resume and startup choices' {
    BeforeAll {
        . "$installer/steps/Startup.ps1"
        . "$installer/steps/Network.ps1"
    }
    It 'does not register logon tasks when automatic startup is unchecked' {
        $ctx = New-InstallContext $TestDrive $installer @{McctlSpec='3.2.1'; NoAutoStart=$true}
        Save-InstallState $ctx
        $again=New-InstallContext $TestDrive $installer @{ Resume=$true }
        $again.State.NoAutoStart | Should -BeTrue
        Mock Register-LoginJob { throw 'should not register' }
        Mock Get-ScheduledTask { $null }
        Set-McctlStartup $again.State
        Should -Invoke Register-LoginJob -Times 0
    }
    It 'returns to the wizard after reboot without putting secrets on the RunOnce command' {
        $ctx=New-InstallContext $TestDrive $installer @{ McctlSpec='3.2.1'; WizardInput=$true }
        $ctx.Password='secret-only'
        $command = Get-ResumeCommand $ctx
        $command | Should -Match 'Wizard.ps1'
        $command | Should -Match '-Resume'
        $command | Should -Not -Match 'secret-only'
    }
    It 'rejects an ineligible distro without invoking a provisioning operation' {
        Mock Find-Distribution { [pscustomobject]@{Version=2} }
        Mock Get-DefaultLinuxUser { 'root' }
        Mock Invoke-ProvisionScript { throw 'unexpected change' }
        $choice=Get-DistributionChoice $TestDrive $installer 'Debian' '4.0.0'
        $choice.Eligible | Should -BeFalse
        $choice.Details | Should -Match 'non-root'
        Should -Invoke Invoke-ProvisionScript -Times 0
    }
}
