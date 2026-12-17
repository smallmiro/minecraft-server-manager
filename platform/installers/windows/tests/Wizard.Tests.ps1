BeforeAll {
    $installer = Split-Path $PSScriptRoot
    . "$installer/lib/Engine.ps1"
    . "$installer/steps/Windows.ps1"
    . "$installer/steps/Distro.ps1"
    . "$installer/steps/Integration.ps1"
    . "$installer/steps/Services.ps1"
    . "$installer/lib/Wizard.ps1"
}

Describe 'Wizard selection, settings and input' {
    BeforeEach {
        $values=@{
            HostIp='192.168.0.1'; MemoryGB=4; AdminEmail='a@example.com'; AdminName='Alex "Game"'
            Password='Test-only-secret9'; PlayitKey='test-only-token'; Telemetry=$false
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

Describe 'Windows setup pages' {
    BeforeAll {
        . "$installer/lib/WizardForm.ps1"
        $ui=New-SetupForm '3.2.1'
    }
    AfterAll { if ($ui) { $ui.Window.Dispose() } }
    It 'has five pages with masked credentials and conservative defaults' {
        $ui.Pages.Count | Should -Be 5
        $ui.Password.UseSystemPasswordChar | Should -BeTrue
        $ui.PlayitKey.UseSystemPasswordChar | Should -BeTrue
        $ui.StartAtLogin.Checked | Should -BeTrue
        $ui.KeepAwake.Checked | Should -BeFalse
        $ui.Consent.Checked | Should -BeFalse
        $ui.Notice.Text | Should -Match 'anonymous install ID'
        $ui.Notice.Text | Should -Match 'Google Analytics'
    }
    It 'hides both credentials and input labels when the platform already exists' {
        Set-WizardExisting $ui $true
        $ui.Credentials.Enabled | Should -BeFalse
        Set-WizardExisting $ui $false
        $ui.Credentials.Enabled | Should -BeTrue
    }
    It 'matches the CLI password policy before modifying a distro' {
        $target=@{Eligible=$true; Name='mcctl'}
        $values=@{AdminName='User'; AdminEmail='admin@example.com';Password='weakpassword';HostIp='192.168.0.1'}
        { Get-WizardOptions $target $values '3.2.1' } | Should -Throw '*password*'
    }
}

Describe 'Setup shell and progress' {
    BeforeAll { . "$installer/lib/WizardForm.ps1" }
    It 'ships a per-user shell with matching file metadata, uninstall entry and the step assets' {
        $source=Get-Content -LiteralPath "$installer/installer.nsi" -Raw
        foreach ($item in 'RequestExecutionLevel user','ProductName','ProductVersion','UninstallString','uninstall.ps1','Wizard.ps1','rootfs.json','provision.sh') {
            $source | Should -Match ([regex]::Escape($item))
        }
        $source | Should -Not -Match '(?i)-Password|-PlayitKey'
    }
    It 'shows completion only after all steps have run' {
        $ui=New-SetupForm '3.2.1'
        try {
            Update-SetupProgress $ui 'Done: Preflight'
            $ui.Progress.Value | Should -Be 1
            Update-SetupProgress $ui 'Stopped: WSL'
            $ui.Progress.Value | Should -Be 1
            Update-SetupProgress $ui 'Done: System'
            $ui.Progress.Value | Should -Be 7
        } finally { $ui.Window.Dispose() }
    }
    It 'marks a running step complete only when the workflow advances' {
        $ui=New-SetupForm '3.2.1'
        try {
            Update-SetupProgress $ui 'Running: WSL'
            $ui.StepLabels[1].Text | Should -Match 'Running'
            Update-SetupProgress $ui 'Running: Distribution'
            $ui.StepLabels[1].Text | Should -Match 'Done'
        } finally { $ui.Window.Dispose() }
    }
    It 'can check an existing install when WSL is listening before target selection' {
        Mock Get-Process { [pscustomobject]@{ ProcessName='wslrelay' } }
        Mock Test-ManagedListener { $false }
        Mock Test-ManagedProxy { $false }
        $listeners=@([pscustomobject]@{ OwningProcess=100; LocalAddress='127.0.0.1' })
        Test-InstallerListeners @{} 5000 $listeners -BeforeSelection | Should -BeTrue
        Test-InstallerListeners @{} 5000 $listeners | Should -BeFalse
        Mock Get-Process { [pscustomobject]@{ ProcessName='unrelated' } }
        Test-InstallerListeners @{} 5000 $listeners -BeforeSelection | Should -BeFalse
    }
    It 'exposes the same usage notice as the CLI' {
        $source=Get-Content -LiteralPath "$installer/../../services/cli/src/lib/telemetry-notice.ts" -Raw -Encoding UTF8
        $ui=New-SetupForm '3.2.1'
        try { $source.Contains($ui.Notice.Text) | Should -BeTrue } finally { $ui.Window.Dispose() }
    }
}

Describe 'Wizard process boundary' {
    It 'passes Unicode on stdin without logging secrets (UTF8 preamble <Bom>)' -ForEach @(@{Bom=$true},@{Bom=$false}) {
        $copy = Join-Path $TestDrive "setup files $Bom"
        New-Item -ItemType Directory -Path $copy | Out-Null
        foreach ($asset in 'lib','steps','wsl') {
            Copy-Item -LiteralPath (Join-Path $installer $asset) -Destination $copy -Recurse
        }
        # Replace the workflow call in the disposable child. Never run the host installer.
        $script = [IO.File]::ReadAllText((Join-Path $installer 'install.ps1'))
        $fake = @'
    if ($context.Password -cne ('Password1 ' + [char]0x263a) -or $context.PlayitKey -cne 'input-892') { throw 'Input mismatch' }
    if ($context.State.AdminName -cne 'Alex "Game"') { throw 'Argument mismatch' }
    Save-InstallState $context
    Write-StepProgress $context 'Done: Preflight'
'@
        $script=$script.Replace('Invoke-InstallWorkflow $context',$fake)
        if ($script -match 'Invoke-InstallWorkflow') { throw 'Cannot isolate the workflow' }
        [IO.File]::WriteAllText((Join-Path $copy 'install.ps1'),$script)
        $options=@{McctlSpec='3.2.1';AdminName='Alex "Game"';Password='Password1';PlayitKey='input-892'}
        $child=New-Object Diagnostics.Process
        $child.StartInfo=New-SetupProcessInfo $copy $options
        $child.StartInfo.EnvironmentVariables['LOCALAPPDATA']=$TestDrive
        try {
            $child.StartInfo.Arguments | Should -Not -Match 'Password1|input-892'
            $child.Start() | Out-Null
            $stdout=$child.StandardOutput.ReadToEndAsync()
            $stderr=$child.StandardError.ReadToEndAsync()
            $options.Password+=' '+[char]0x263a
            $bytes=[Text.Encoding]::UTF8.GetBytes((Get-WizardInput @{} $options)+[char]10)
            if ($Bom) { $bytes=[Text.Encoding]::UTF8.GetPreamble()+$bytes }
            $child.StandardInput.BaseStream.Write($bytes,0,$bytes.Length)
            $child.StandardInput.Close()
            $child.WaitForExit(20000) | Should -BeTrue
            $child.ExitCode | Should -Be 0 -Because $stderr.Result
            $stdout.Result | Should -Match 'Done: Preflight'
            $disk=Get-Content "$TestDrive/mcctl/installer/state.json","$TestDrive/mcctl/installer/install.log" -Raw
            ($stdout.Result+$stderr.Result+($disk -join '')) | Should -Not -Match 'Password1|input-892'
        } finally { $child.Dispose() }
    }
}

Describe 'Wizard retries and reviewed plans' {
    BeforeEach {
        $ctx=New-InstallContext $TestDrive $installer @{ McctlSpec='4.0.0';UseExistingDistro='Games';WizardInput=$true;Yes=$true }
        $ctx.State.LinuxUser='player'
        $ctx.State.LinuxRoot='/home/player/minecraft-servers'
        $report=[pscustomobject]@{existingInstall=$false;warnings=@();changes=@('Update Node');blockers=@()}
        Mock Find-Distribution { [pscustomobject]@{ Id='original';Version=2 } }
        Mock Get-ProvisionReport { $report }
        Mock Get-DefaultLinuxUser { 'player' }
        Mock Get-LinuxDataRoot { '/home/player/minecraft-servers' }
    }
    It 'clears omitted flags on a new settings submission and preserves them on resume' {
        $ctx.State.NoAutoStart=$true
        $ctx.State.KeepAwake=$true
        $ctx.State.NoTelemetry=$true
        $ctx.State.MemoryGB=4
        Save-InstallState $ctx
        (New-InstallContext $TestDrive $installer @{WizardInput=$true;Resume=$true}).State.KeepAwake | Should -BeTrue
        $retry=New-InstallContext $TestDrive $installer @{WizardInput=$true;UseExistingDistro='Games';HostIp='192.168.0.1'}
        $retry.State.KeepAwake | Should -BeFalse
        $retry.State.NoAutoStart | Should -BeFalse
        $retry.State.NoTelemetry | Should -BeFalse
        $retry.State.MemoryGB | Should -Be 0
    }
    It 'requires credentials for an unfinished console in a previously empty distro' {
        $ctx.State.DistroId='original'
        Save-InstallState $ctx
        $report.existingInstall=$true
        Mock Test-InitFiles { $false }
        $choice=Get-DistributionChoice $TestDrive $installer Games '4.0.0'
        $choice.Eligible | Should -BeTrue
        $choice.ExistingInstall | Should -BeFalse
        $choice.Details | Should -Not -Match 'Both initialization steps are skipped'
    }
    It 'rejects a changed registration or different plan after reboot' {
        $choice=Get-DistributionChoice $TestDrive $installer Games '4.0.0'
        $inputData=Get-WizardInput $choice @{} | ConvertFrom-Json
        $inputData.PlanHash | Should -Match '^[a-fA-F0-9]{64}$'
        $ctx.State | Add-Member NoteProperty PlanHash $inputData.PlanHash -Force
        Save-InstallState $ctx
        $resume=New-InstallContext $TestDrive $installer @{WizardInput=$true;Resume=$true}
        Mock Find-Distribution { [pscustomobject]@{ Id='replacement';Version=2 } }
        { Set-Distribution $resume } | Should -Throw '*review*'
        Mock Find-Distribution { [pscustomobject]@{ Id='original';Version=2 } }
        $report.changes=@('Replace Docker')
        { Set-Distribution $resume } | Should -Throw '*review*'
        $report.changes=@('Update Node')
        Set-Distribution $resume
        $resume.State.DistroId | Should -Be 'original'
    }
    It 'normalizes a logon setting absent from an older ownership record' {
        . "$installer/steps/Network.ps1"
        $key=[pscustomobject]@{}
        $key | Add-Member ScriptMethod GetValue { '{"Id":"record"}' }
        Mock Get-Item { $key } -ParameterFilter { $LiteralPath -like 'HKLM:*' }
        $record=Get-MachineState
        $record.Id | Should -Be 'record'
        $record.PSObject.Properties.Name | Should -Contain 'NoAutoStart'
        $record.NoAutoStart | Should -BeFalse
    }
    It 'reports a failed precondition by step without echoing arbitrary errors' {
        { Invoke-InstallStep $ctx Preflight { throw 'test-only-token' } {} } | Should -Throw
        $log=Get-Content -LiteralPath "$TestDrive/install.log" -Raw
        $log | Should -Match 'Stopped: Preflight'
        $log | Should -Not -Match 'test-only-token'
    }
}
