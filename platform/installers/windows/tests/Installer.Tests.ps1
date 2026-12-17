BeforeAll {
    $installer = Split-Path $PSScriptRoot
    . "$installer/lib/Engine.ps1"
    . "$installer/steps/Windows.ps1"
    . "$installer/steps/Distro.ps1"
    . "$installer/steps/Services.ps1"
    . "$installer/steps/Guest.ps1"
    . "$installer/steps/Network.ps1"
    . "$installer/steps/Settings.ps1"
    . "$installer/steps/Integration.ps1"
}

Describe 'Native guest input' {
    It 'sends only the requested UTF-8 bytes with streaming set to <Streaming>' -TestCases @(
        @{ Streaming = $false }
        @{ Streaming = $true }
    ) {
        param([bool]$Streaming)

        $reader = @'
$bytes = New-Object IO.MemoryStream
[Console]::OpenStandardInput().CopyTo($bytes)
[Console]::WriteLine([Convert]::ToBase64String($bytes.ToArray()))
'@
        $encodedReader = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($reader))
        $payload = 'fixture-user:' + [char]0xAC00 + [char]0x30C6
        $expected = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($payload + [char]10))
        $request = @{
            Executable = Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'
            Arguments = @('-NoProfile','-NonInteractive','-EncodedCommand',$encodedReader)
            InputLine = $payload
        }
        $lines = [Collections.Generic.List[string]]::new()
        if ($Streaming) { $request.OnOutputLine = { param($Line) $lines.Add($Line) } }

        $original = [Console]::InputEncoding
        try {
            [Console]::InputEncoding = [Text.Encoding]::UTF8
            $result = Invoke-Wsl @request
            if ($Streaming) { ($lines -join '') | Should -BeExactly $expected }
            else { $result.Output | Should -BeExactly $expected }
            [BitConverter]::ToString([Console]::InputEncoding.GetPreamble()) | Should -BeExactly 'EF-BB-BF'
        } finally { [Console]::InputEncoding = $original }
    }
}

Describe 'Native WSL feature setup' {
    It 'decodes elevated UTF-8 output and restores the caller legacy code page' {
        $admin = (Join-Path $installer 'lib/Admin.ps1').Replace("'", "''")
        $sample = 'WSL: ' + [char]0xD14C + [char]0x30C6
        $expected = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($sample))
        $nativeFixture = @'
$utf8 = [Text.UTF8Encoding]::new($false)
$bytes = $utf8.GetBytes(('WSL: ' + [char]0xD14C + [char]0x30C6 + "`n"))
[Console]::OpenStandardOutput().Write($bytes, 0, $bytes.Length)
exit 55
'@
        $nativePayload = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($nativeFixture))
        $child = @"
`$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::GetEncoding(949)
`$captured = [Collections.Generic.List[string]]::new()
function Get-WindowsOptionalFeature { [pscustomobject]@{State='Enabled'} }
function Out-Host {
    param([Parameter(ValueFromPipeline=`$true)]`$InputObject)
    process { `$captured.Add([string]`$InputObject) }
}
function Invoke-WslFeatureFixture {
    `$ps = Join-Path `$env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'
    if (`$args[0] -eq '--version') {
        & `$ps -NoProfile -NonInteractive -Command 'exit 0'
    } else {
        & `$ps -NoProfile -NonInteractive -EncodedCommand '$nativePayload'
    }
}
Set-Alias -Scope Global -Option AllScope -Name "`$env:SystemRoot/System32/wsl.exe" -Value Invoke-WslFeatureFixture
& '$admin' -Action Features
`$savedExit = `$LASTEXITCODE
[Console]::WriteLine([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((`$captured -join ''))))
[Console]::WriteLine('Encoding:' + [Console]::OutputEncoding.CodePage)
exit `$savedExit
"@
        $payload = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($child))
        $powershell = Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'
        $actual = Invoke-Wsl -Executable $powershell -Arguments @('-NoProfile','-NonInteractive','-EncodedCommand',$payload) -AllowFailure

        $actual.ExitCode | Should -Be 55 -Because $actual.Output
        ($actual.Output -split '\r?\n') | Should -Be @($expected, 'Encoding:949')
    }

    It 'uses native exit codes when WSL writes stderr (<Name>)' -TestCases @(
        @{ Name='missing runtime'; Feature='Enabled'; Version=23; Install=0; Update=0; Result=0; Steps='--version|--install --no-distribution|--update' }
        @{ Name='feature disabled'; Feature='Disabled'; Version=23; Install=0; Update=0; Result=3010; Steps='--install --no-distribution' }
        @{ Name='install requests reboot'; Feature='Enabled'; Version=23; Install=3010; Update=0; Result=3010; Steps='--version|--install --no-distribution' }
        @{ Name='install fails'; Feature='Enabled'; Version=23; Install=87; Update=0; Result=87; Steps='--version|--install --no-distribution' }
        @{ Name='update fails'; Feature='Enabled'; Version=0; Install=0; Update=55; Result=55; Steps='--version|--update' }
    ) {
        param($Name, $Feature, $Version, $Install, $Update, $Result, $Steps)
        $record = Join-Path $TestDrive ([guid]::NewGuid().ToString() + '.txt')
        $recordLiteral = $record.Replace("'", "''")
        $adminLiteral = (Join-Path $installer 'lib/Admin.ps1').Replace("'", "''")
        $child = @"
`$ErrorActionPreference = 'Stop'
function Get-WindowsOptionalFeature { [pscustomobject]@{State='$Feature'} }
function Invoke-WslFeatureFixture {
    Add-Content -LiteralPath '$recordLiteral' -Value (`$args -join ' ')
    `$code = @{ '--version' = $Version; '--install' = $Install; '--update' = $Update }[`$args[0]]
    `$command = "if (`$code -ne 0) { [Console]::Error.WriteLine('fixture native diagnostic') }; exit `$code"
    & "`$env:SystemRoot/System32/WindowsPowerShell/v1.0/powershell.exe" -NoProfile -NonInteractive -Command `$command 2>&1
}
Set-Alias -Scope Global -Option AllScope -Name "`$env:SystemRoot/System32/wsl.exe" -Value Invoke-WslFeatureFixture
try { & '$adminLiteral' -Action Features }
catch { [Console]::WriteLine(`$_.Exception.Message); exit 1 }
exit `$LASTEXITCODE
"@
        $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($child))
        $powershell = Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'
        $actual = Invoke-Wsl -Executable $powershell -Arguments @('-NoProfile','-NonInteractive','-EncodedCommand',$encoded) -AllowFailure
        $actual.ExitCode | Should -Be $Result -Because $actual.Output
        ((Get-Content -LiteralPath $record) -join '|') | Should -BeExactly $Steps
    }
}

Describe 'Installer state and repair' {
    BeforeEach {
        $directory = Join-Path $TestDrive ([guid]::NewGuid())
        $ctx = New-InstallContext $directory $installer @{ AdminName = 'Admin'; PlayitKey = 'private-key'; Yes = $true; McctlSpec = '3.2.0' }
    }

    It 'persists options for resume and excludes transient secrets from state and log' {
        $ctx.Password = 'private-password'
        Invoke-InstallStep $ctx 'example' { $false } {}
        $resumed = New-InstallContext $directory $installer @{ Resume = $true }
        $resumed.State.AdminName | Should -Be 'Admin'
        $resumed.State.Completed | Should -Contain 'example'
        $resumed.State.McctlSpec | Should -Be '3.2.0'
        $resumed.State.Yes | Should -BeTrue
        (Get-Content "$directory/state.json","$directory/install.log" -Raw) -join '' | Should -Not -Match 'private-key|private-password'
    }

    It 'tests actual conditions on repair and never checkpoints a failed action' {
        Invoke-InstallStep $ctx 'example' { $true } { throw 'already done' }
        { Invoke-InstallStep $ctx 'example' { $false } { throw 'failed action' } } | Should -Throw '*failed action*'
        $ctx.State.Completed | Should -Not -Contain 'example'
        (Get-Content "$directory/state.json" -Raw | ConvertFrom-Json).Completed | Should -Not -Contain 'example'
    }

    It 'cannot switch a registered target during repair' {
        $ctx.State.DistroId = '{old-registration}'
        Save-InstallState $ctx
        { New-InstallContext $directory $installer @{ UseExistingDistro = 'Ubuntu' } } | Should -Throw '*target*'
    }

    It 'refuses to resume a missing or unreadable state file' {
        { New-InstallContext $directory $installer @{ Resume = $true } } | Should -Throw '*state*'
        Set-Content "$directory/state.json" '{partial'
        { New-InstallContext $directory $installer @{} } | Should -Throw
    }
    It 'keeps a pending version through resume and permits a version change after system setup' {
        Save-InstallState $ctx
        { New-InstallContext $directory $installer @{ Resume=$true; McctlSpec='3.3.0' } } | Should -Throw '*saved installer version*'
        $ctx.State.Completed = @('System')
        Save-InstallState $ctx
        (New-InstallContext $directory $installer @{ Resume=$true; McctlSpec='3.3.0' }).State.McctlSpec |
            Should -BeExactly '3.3.0'
    }

    It 'keeps a pending reboot credential attached to its chosen distro before registration' {
        $ctx.Password = 'test-admin-secret'
        Save-InstallState $ctx
        Save-RebootCredentials $ctx
        { New-InstallContext $directory $installer @{ UseExistingDistro='Ubuntu' } } | Should -Throw '*different target*'
        { New-InstallContext $directory $installer @{ DistroName='other' } } | Should -Throw '*different target*'
    }

    It 'reports completed changes and reused checks as distinct results' {
        Mock Write-StepProgress {}
        Invoke-InstallStep $ctx 'Preflight' { $false } {}
        Invoke-InstallStep $ctx 'Preflight' { $true } {}
        Should -Invoke Write-StepProgress -Times 1 -Exactly -ParameterFilter { $Message -eq 'Verified: Preflight' }
        Should -Invoke Write-StepProgress -Times 1 -Exactly -ParameterFilter { $Message -eq 'Reused: Preflight' }
    }
    It 'explicitly returns to the first console column for each localized guest progress row (<Locale>)' -ForEach @(
        @{ Locale='en' }, @{ Locale='ko' }, @{ Locale='ja' }
    ) {
        . "$installer/lib/InstallerLanguage.ps1"
        $ctx.Messages = Get-InstallerMessages $installer $Locale

        $rows = @(
            Write-ProvisionProgress $ctx "MCCTL_PROVISION`tinstalling`tdocker-service" 6>&1
            Write-ProvisionProgress $ctx "MCCTL_PROVISION`tverified`tdocker-service" 6>&1
        )

        $label = $ctx.Messages.Components.'docker-service'
        $installing = $ctx.Messages.StatusInstalling
        $verified = $ctx.Messages.StatusVerified
        $rows.Count | Should -Be 2
        $rows[0].MessageData.Message | Should -BeExactly "`r${installing}: $label`r`n"
        $rows[1].MessageData.Message | Should -BeExactly "`r${verified}: $label`r`n"
        $rows[0].MessageData.NoNewLine | Should -BeTrue
        $rows[1].MessageData.NoNewLine | Should -BeTrue
        Get-Content -LiteralPath (Join-Path $ctx.Directory 'install.log') | ForEach-Object {
            ($_ -split ' ', 2)[1]
        } | Should -Be @('Installing: docker-service', 'Verified: docker-service')
    }

    It 'keeps <Frontend> guest progress messages free of console cursor controls' -ForEach @(
        @{ Frontend='Clack' }, @{ Frontend='GUI' }
    ) {
        $ctx.TerminalInput = $Frontend -eq 'Clack'
        $ctx.WizardInput = $Frontend -eq 'GUI'
        Mock Write-Host {}

        Write-ProvisionProgress $ctx "MCCTL_PROVISION`tinstalling`tdocker-compose"

        Should -Invoke Write-Host -Times 1 -Exactly -ParameterFilter {
            !$NoNewline -and $Object -ceq 'Installing: docker-compose'
        }
    }

    It 'uses only the release version declared by a flat PowerShell ZIP' {
        $root = Join-Path $TestDrive 'zip'
        [IO.Directory]::CreateDirectory($root) | Out-Null
        [IO.File]::WriteAllText((Join-Path $root 'version.txt'), "3.3.0`n")
        $new = New-InstallContext (Join-Path $TestDrive 'zip-state') $root @{}
        $new.State.McctlSpec | Should -BeExactly '3.3.0'
        [IO.File]::WriteAllText((Join-Path $root 'version.txt'), 'latest')
        { New-InstallContext (Join-Path $TestDrive 'other-zip-state') $root @{} } | Should -Throw '*version.txt*'
    }
}

Describe 'Linux account credentials' {
    BeforeEach {
        $directory = Join-Path $TestDrive ([guid]::NewGuid())
        $ctx = New-InstallContext $directory $installer @{ McctlSpec='3.2.1'; LinuxUser='builder' }
        $password = 'local-test:' + [char]0xD14C + [char]0xC2A4
        $secret = ConvertTo-SecureString $password -AsPlainText -Force
    }

    It 'stores the selected account separately and restores the encrypted record after a reopen' {
        Save-LinuxCredential $ctx $secret
        $resumed = New-InstallContext $directory $installer @{ Resume=$true }
        $credential = Read-LinuxCredential $resumed
        $credential.UserName | Should -BeExactly 'builder'
        $credential.GetNetworkCredential().Password | Should -BeExactly $password
        Get-Content "$directory/state.json","$directory/credentials.clixml" -Raw |
            Should -Not -Match ([regex]::Escape($password))
    }

    It 'sets the password over guest stdin once and keeps it off the command line' {
        Save-LinuxCredential $ctx $secret
        $ctx.State.DistroId = '{registered-new-distro}'
        Mock Find-Distribution { [pscustomobject]@{ Id='{registered-new-distro}'; Version=2 } }
        Mock Invoke-Linux {}
        Set-NewDistroPassword $ctx
        $resumed = New-InstallContext $directory $installer @{ Resume=$true }
        Set-NewDistroPassword $resumed
        Should -Invoke Invoke-Linux -Times 1 -Exactly -ParameterFilter {
            $User -eq 'root' -and ($Command -join ' ') -eq '/usr/sbin/chpasswd' -and
            $InputLine -ceq "builder:$password"
        }
        $resumed.State.LinuxPasswordApplied | Should -BeTrue
    }

    It 'stops before distribution changes when the saved credential cannot be read' {
        Save-LinuxCredential $ctx $secret
        [IO.File]::WriteAllText("$directory/credentials.clixml", 'invalid private receipt')
        Mock Test-WindowsHost { $true }
        Mock Test-WslFeature { $true }
        Mock Test-Distribution { throw 'Unexpected distribution access' }

        { Invoke-InstallWorkflow $ctx } | Should -Throw '*saved Linux credentials*'
        Should -Invoke Test-Distribution -Times 0 -Exactly
        (Test-LinuxCredentialRequired $ctx) | Should -BeTrue
    }

    It 'accepts credential recovery only before application and for the same owned WSL 2 registration' {
        Save-LinuxCredential $ctx $secret
        $ctx.State.DistroId = '{registered-new-distro}'
        [IO.File]::Delete("$directory/credentials.clixml")
        Mock Find-Distribution { [pscustomobject]@{ Id='{different}'; Version=2 } }

        { Save-LinuxCredential $ctx $secret } | Should -Throw '*registration*'
        Mock Find-Distribution { [pscustomobject]@{ Id='{registered-new-distro}'; Version=2 } }
        Save-LinuxCredential $ctx $secret
        (Test-LinuxCredentialRequired $ctx) | Should -BeFalse
        $ctx.State.LinuxPasswordApplied = $true
        { Save-LinuxCredential $ctx $secret } | Should -Throw '*dedicated*'
    }

    It 'rejects cross-installation credential reuse' {
        Save-LinuxCredential $ctx $secret
        $ctx.State.Distro = 'other-distro'
        { Read-LinuxCredential $ctx } | Should -Throw '*installation*'
    }

    It 'keeps an existing WSL account out of the managed credential workflow' {
        $existing = New-InstallContext $directory $installer @{ McctlSpec='3.2.1'; UseExistingDistro='Ubuntu' }
        { Save-LinuxCredential $existing $secret } | Should -Throw '*dedicated*'
        Test-Path -LiteralPath "$directory/credentials.clixml" | Should -BeFalse
    }
}

Describe 'Terminal account input' {
    It 'accepts separate Unicode secrets through native stdin and retains only the encrypted Linux credential' {
        $copy = Join-Path $TestDrive 'terminal assets'
        New-Item -ItemType Directory -Path $copy | Out-Null
        foreach ($asset in 'lib','steps','wsl') {
            Copy-Item -LiteralPath (Join-Path $installer $asset) -Destination $copy -Recurse
        }
        $script = [IO.File]::ReadAllText((Join-Path $installer 'install.ps1'))
        $fake = @'
    if ($context.Password -cne 'dashboard-only-secret') { throw 'Wrong dashboard credential' }
    $credential = Read-LinuxCredential $context
    if ($credential.UserName -cne 'builder' -or
        $credential.GetNetworkCredential().Password -cne ('linux-secret:' + [char]0x30C6)) { throw 'Wrong Linux credential' }
'@
        [IO.File]::WriteAllText((Join-Path $copy 'install.ps1'), $script.Replace('Invoke-InstallWorkflow $context',$fake))
        $start = New-Object Diagnostics.ProcessStartInfo
        $start.FileName = Join-Path $PSHOME 'powershell.exe'
        $arguments = @('-NoProfile','-ExecutionPolicy','RemoteSigned','-File',(Join-Path $copy 'install.ps1'),
            '-TerminalInput','-LinuxUser','builder','-McctlSpec','3.2.1')
        $start.Arguments = ($arguments | ForEach-Object { ConvertTo-NativeArgument $_ }) -join ' '
        $start.UseShellExecute = $false
        $start.RedirectStandardInput = $true
        $start.RedirectStandardOutput = $true
        $start.RedirectStandardError = $true
        $start.EnvironmentVariables['LOCALAPPDATA'] = $TestDrive
        $process = [Diagnostics.Process]::Start($start)
        try {
            $stdout = $process.StandardOutput.ReadToEndAsync()
            $stderr = $process.StandardError.ReadToEndAsync()
            $payload = @{ Password='dashboard-only-secret'; LinuxPassword=('linux-secret:' + [char]0x30C6) } |
                ConvertTo-Json -Compress
            $bytes = [Text.Encoding]::UTF8.GetBytes($payload + [char]10)
            $process.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length)
            $process.StandardInput.Close()
            $process.WaitForExit(15000) | Should -BeTrue
            $process.ExitCode | Should -Be 0 -Because $stderr.Result
            $folder = Join-Path $TestDrive 'mcctl/installer'
            $disk = Get-Content "$folder/state.json","$folder/install.log","$folder/credentials.clixml" -Raw
            ($stdout.Result + $stderr.Result + ($disk -join '')) | Should -Not -Match 'dashboard-only-secret|linux-secret'
            Test-Path "$folder/resume.clixml" | Should -BeFalse
        } finally { $process.Dispose() }
    }
}

Describe 'Dedicated WSL account conflicts' {
    BeforeAll {
        . "$installer/lib/Wizard.ps1"
        . "$installer/lib/Inspection.ps1"
        . "$installer/lib/InstallerLanguage.ps1"
    }

    BeforeEach {
        $directory = Join-Path $TestDrive ([guid]::NewGuid())
        $ctx = New-InstallContext $directory $installer @{ McctlSpec='3.2.1'; LinuxUser='daemon' }
        $secret = ConvertTo-SecureString 'synthetic-password' -AsPlainText -Force
        Save-LinuxCredential $ctx $secret
        Mock Import-McctlDistribution {}
        Mock Find-Distribution { [pscustomobject]@{ Id='{owned-distro}'; Version=2 } }
        Mock Test-WindowsHost { $true }
        Mock Test-WslFeature { $true }
        Mock Test-Provisioned { $false }
        Mock Install-Provision { throw 'Unexpected provision' }
        Mock Set-NewDistroPassword { throw 'Unexpected password application' }
        Mock Invoke-Linux { [pscustomobject]@{ ExitCode=2; Output='' } }
        Mock Invoke-Wsl { [pscustomobject]@{ ExitCode=0; Output='' } }
        Set-Distribution $ctx
    }

    It 'records a <conflictingDatabase> conflict before provisioning and offers replacement on the same distribution' -ForEach @(
        @{ conflictingDatabase='passwd' }
        @{ conflictingDatabase='group' }
    ) {
        Mock Invoke-Linux { [pscustomobject]@{ ExitCode=0; Output='internal guest account data' } } -ParameterFilter {
            $User -eq 'root' -and $Command[0] -eq '/usr/bin/getent' -and
                $Command[1] -eq $conflictingDatabase -and $Command[2] -eq 'daemon'
        }
        { Invoke-InstallWorkflow $ctx } | Should -Throw '*conflicts with an existing user or group*'
        Should -Invoke Install-Provision -Times 0 -Exactly
        Should -Invoke Set-NewDistroPassword -Times 0 -Exactly
        Should -Invoke Invoke-Linux -Times 1 -Exactly -ParameterFilter { $Command[1] -eq $conflictingDatabase }
        $state = Get-Content "$directory/state.json" -Raw | ConvertFrom-Json
        $state.DistroId | Should -BeExactly '{owned-distro}'
        $state.LinuxAccountConflict | Should -BeExactly 'daemon'
        $state.LinuxCredentialId | Should -BeNullOrEmpty
        $inspection = Get-WindowsSetupInspection $directory $installer '3.2.1' 'en'
        $inspection.linuxUserReselectRequired | Should -BeTrue
        $inspection.linuxCredentialsRequired | Should -BeTrue
        { Save-LinuxCredential $ctx $secret } | Should -Throw '*conflicts with an existing user or group*'
        (Get-TerminalInstallFailure $ctx 1 'The Linux username conflicts with an existing user or group in this WSL distribution.').Code |
            Should -BeExactly 'linux-account-conflict'
    }

    It 'binds a replacement credential to the new name and keeps a previously verified account through a partial retry' {
        $ctx.State | Add-Member NoteProperty LinuxAccountConflict 'daemon' -Force
        $ctx.State.LinuxCredentialId = ''
        Save-InstallState $ctx
        $replacement = New-InstallContext $directory $installer @{ Resume=$true; LinuxUser='builder' }
        Save-LinuxCredential $replacement $secret
        Assert-DedicatedLinuxAccount $replacement
        (Read-LinuxCredential $replacement).UserName | Should -BeExactly 'builder'
        $replacement.State.LinuxAccountChecked | Should -BeTrue
        $replacement.State.LinuxAccountConflict | Should -BeNullOrEmpty
        $resumed = New-InstallContext $directory $installer @{ Resume=$true }
        Assert-DedicatedLinuxAccount $resumed
        Should -Invoke Invoke-Linux -Times 2 -Exactly
        { New-InstallContext $directory $installer @{ Resume=$true; LinuxUser='different' } } |
            Should -Throw '*new dedicated distribution*'
    }

    It 'asks for a new username and masked credential on plain interactive resume' {
        $ctx.State | Add-Member NoteProperty LinuxAccountConflict 'daemon' -Force
        $ctx.State.LinuxCredentialId = ''
        Save-InstallState $ctx
        $resumed = New-InstallContext $directory $installer @{ Resume=$true }
        $resumed.Messages = Get-InstallerMessages $installer 'en'
        Mock Read-Host { 'builder' } -ParameterFilter { !$AsSecureString }
        Mock Read-Host { $secret } -ParameterFilter { $AsSecureString }
        Read-InstallerLinuxCredential $resumed
        Should -Invoke Read-Host -Times 1 -Exactly -ParameterFilter {
            $Prompt -eq $resumed.Messages.LinuxUserReplacement
        }
        Should -Invoke Read-Host -Times 2 -Exactly -ParameterFilter { $AsSecureString }
        (Read-LinuxCredential $resumed).UserName | Should -BeExactly 'builder'
    }

    It 'rejects a replacement after provisioning, password application or registration replacement' {
        $ctx.State | Add-Member NoteProperty LinuxAccountConflict 'daemon' -Force
        $ctx.State.Completed = @('Provision')
        Save-InstallState $ctx
        { New-InstallContext $directory $installer @{ Resume=$true; LinuxUser='builder' } } | Should -Throw
        $ctx.State.Completed = @('Distribution')
        $ctx.State.LinuxPasswordApplied = $true
        Save-InstallState $ctx
        { New-InstallContext $directory $installer @{ Resume=$true; LinuxUser='builder' } } | Should -Throw
        $ctx.State.LinuxPasswordApplied = $false
        Save-InstallState $ctx
        Mock Find-Distribution { [pscustomobject]@{ Id='{replacement}'; Version=2 } }
        $inspection = Get-WindowsSetupInspection $directory $installer '3.2.1' 'en'
        $inspection.linuxUserReselectRequired | Should -BeFalse
        { New-InstallContext $directory $installer @{ Resume=$true; LinuxUser='builder' } } | Should -Throw
    }

    It 'distinguishes lookup failures from a confirmed conflict' {
        Mock Invoke-Linux { [pscustomobject]@{ ExitCode=1; Output='unexpected failure' } }
        { Invoke-InstallWorkflow $ctx } | Should -Throw '*check the Linux username*'
        $ctx.State.LinuxAccountConflict | Should -BeNullOrEmpty
        Should -Invoke Install-Provision -Times 0 -Exactly
    }
}

Describe 'Terminal Windows inspection' {
    BeforeAll {
        . "$installer/lib/Wizard.ps1"
        if (Test-Path "$installer/lib/Inspection.ps1") { . "$installer/lib/Inspection.ps1" }
    }

    It 'returns safe distro choices, locale, and a reason to avoid a taken default name' {
        $directory = Join-Path $TestDrive ([guid]::NewGuid())
        Mock Invoke-Wsl { [pscustomobject]@{ ExitCode=0; Output="Games`nminecraft-os`ndocker-desktop" } }
        Mock Find-Distribution { [pscustomobject]@{ Id='{other}' } } -ParameterFilter { $Name -eq 'minecraft-os' }
        Mock Get-DistributionChoice {
            [pscustomobject]@{ Name=$Name; Eligible=$true; ExistingInstall=$false; Details='Install Docker'; PlanHash='hash' }
        }
        $result = Get-WindowsSetupInspection $directory $installer '3.2.1' 'ja'
        $result.locale | Should -Be 'ja'
        $result.newAvailable | Should -BeFalse
        $result.installed | Should -BeFalse
        $result.distro | Should -Be 'minecraft-os'
        $result.distributions.name | Should -Be @('Games','minecraft-os')
        $result.distributions[0].planHash | Should -Be 'hash'
    }
}

Describe 'Plain PowerShell localization and recovery' {
    BeforeAll {
        if (Test-Path "$installer/lib/InstallerLanguage.ps1") { . "$installer/lib/InstallerLanguage.ps1" }
    }

    It 'loads matching English, Korean and Japanese recovery messages' {
        $english = Get-InstallerMessages $installer en
        $korean = Get-InstallerMessages $installer ko
        $japanese = Get-InstallerMessages $installer ja
        $english.RecoverySearch | Should -Be 'Search Google for a fix'
        $korean.RecoverySearch | Should -Not -Be $english.RecoverySearch
        $japanese.RecoverySearch | Should -Not -Be $english.RecoverySearch
        ($japanese.PSObject.Properties.Name | Sort-Object) | Should -Be @($english.PSObject.Properties.Name | Sort-Object)
    }

    It 'resets the console column for each recovery line in <Locale>' -TestCases @(
        @{ Locale = 'en' }
        @{ Locale = 'ko' }
        @{ Locale = 'ja' }
    ) {
        param([string]$Locale)
        $messages = Get-InstallerMessages $installer $Locale
        $context = @{ Directory=$TestDrive; Messages=$messages }
        $choices = [Collections.Generic.Queue[string]]::new([string[]]@('2','4'))
        Mock Read-Host { $choices.Dequeue() }
        Mock Write-Warning {}
        Mock Write-Host {}

        Invoke-InstallerRecovery $context @{ Code='internal'; Component='docker-compose' } | Should -BeFalse

        $log = Join-Path $TestDrive 'install.log'
        Should -Invoke Write-Host -Times 1 -Exactly -ParameterFilter {
            $NoNewline -and $Object -ceq ("`r{0}: {1}`r`n" -f $messages.RecoveryLogLabel,$log)
        }
        Should -Invoke Write-Host -Times 2 -Exactly -ParameterFilter {
            $NoNewline -and $Object -ceq ("`r1. {0}   2. {1}   3. {2}   4. {3}`r`n" -f
                $messages.RecoverySearch,$messages.RecoveryLog,$messages.RecoveryRetry,$messages.RecoveryExit)
        }
        Should -Invoke Write-Host -Times 1 -Exactly -ParameterFilter {
            $NoNewline -and $Object -ceq ("`r{0}`r`n" -f $messages.RecoveryLogMissing)
        }
    }

    It 'builds a Google recovery query from safe classifications without including raw diagnostics' {
        $failure = Get-TerminalInstallFailure @{ FailedComponent='package-index' } 1 'apt source failed for private-user at C:\private'
        $link = Get-InstallerSearchUrl $failure '3.3.0'
        $link | Should -Match '^https://www\.google\.com/search\?q='
        [Uri]::UnescapeDataString($link) | Should -Match 'Ubuntu 26\.04.*mcctl 3\.3\.0.*package-index'
        $link | Should -Not -Match 'private-user|private'
        Get-InstallerSearchUrl $failure 'C:\private\guest-package.tgz' | Should -Not -Match 'private|guest-package'
    }

    It 'reports a bounded npm registry error without writing raw package diagnostics' {
        $ctx = New-InstallContext (Join-Path $TestDrive 'npm-error') $installer @{ McctlSpec = '3.3.1' }
        Write-ProvisionProgress $ctx "MCCTL_NPM_FAILURE`tmcctl`tnpm-unavailable"
        Write-ProvisionProgress $ctx "MCCTL_NPM_FAILURE`tpm2`tnpm-network`thttps://alice:private-token@registry.example"
        $failure = Get-TerminalInstallFailure $ctx 1 'wsl installation failed'

        $failure.Code | Should -BeExactly 'npm-unavailable'
        $failure.Component | Should -BeExactly 'mcctl'
        Get-Content -LiteralPath (Join-Path $ctx.Directory 'install.log') -Raw | Should -Match 'mcctl.*npm-unavailable'
        Get-Content -LiteralPath (Join-Path $ctx.Directory 'install.log') -Raw | Should -Not -Match 'private-token|registry.example'
        [uri]::UnescapeDataString((Get-InstallerSearchUrl $failure $ctx.State.McctlSpec)) | Should -Match '3\.3\.1.*mcctl.*npm-unavailable'
    }

    It 'makes interactive LAN and sign-in choices opt in while honoring explicit options' {
        $ctx = New-InstallContext (Join-Path $TestDrive 'interactive-state') $installer @{ LanConsole='Enabled'; McctlSpec='3.3.0' }
        $ctx.Messages = Get-InstallerMessages $installer ja
        Mock Read-Host { '' }

        Read-InstallerStartupChoices $ctx @{ LanConsole='Enabled' }

        $ctx.State.DisableLanConsole | Should -BeFalse
        $ctx.State.DisableLanMinecraft | Should -BeTrue
        $ctx.State.NoAutoStart | Should -BeTrue
        Should -Invoke Read-Host -Times 2 -Exactly
    }
}

Describe 'WSL feature and distro selection' {
    BeforeEach {
        $ctx = New-InstallContext (Join-Path $TestDrive ([guid]::NewGuid())) $installer @{ McctlSpec = '3.2.0' }
    }

    It 'uses minecraft-os for a new WSL installation' {
        $ctx.State.Distro | Should -BeExactly 'minecraft-os'
        $ctx.State.LinuxUser | Should -BeExactly 'mcctl'
    }

    It 'keeps the original WSL name on resume from an older installation' {
        $ctx.State.Distro = 'mcctl'
        $ctx.State.DistroId = '{existing}'
        Save-InstallState $ctx
        $resumed = New-InstallContext $ctx.Directory $installer @{ Resume = $true }
        $resumed.State.Distro | Should -BeExactly 'mcctl'
        $resumed.State.DistroId | Should -BeExactly '{existing}'
    }

    It 'schedules resume and stops the engine before provisioning on reboot-required' {
        Mock Invoke-WslAdminBatch { 3010 }
        Mock Register-InstallResume {}
        { Install-WslFeature $ctx } | Should -Throw '*reboot*'
        $ctx.RebootRequired | Should -BeTrue
        Should -Invoke Register-InstallResume -Times 1
    }

    It 'enters the WSL enablement and resume path when the CLI works but the WSL 2 VM cannot start' {
        Mock Test-WindowsHost { $true }
        Mock Invoke-Wsl { [pscustomobject]@{ ExitCode=0; Output='' } }
        Mock Invoke-Wsl { [pscustomobject]@{ ExitCode=0; Output="$([char]0x6709): wsl.exe --install --no-distribution`nhttps://aka.ms/enablevirtualization" } } -ParameterFilter {
            $Arguments -contains '--status'
        }
        Mock Invoke-Wsl { [pscustomobject]@{ ExitCode=0; Output='WSL version: 3.0.5.0' } } -ParameterFilter {
            $Arguments -contains '--version'
        }
        Mock Invoke-WslAdminBatch { 3010 }
        Mock Register-InstallResume {}
        Mock Test-Distribution { throw 'Distribution setup ran before WSL was usable.' }

        { Invoke-InstallWorkflow $ctx } | Should -Throw '*reboot*'
        $ctx.RebootRequired | Should -BeTrue
        Should -Invoke Register-InstallResume -Times 1 -Exactly
        Should -Invoke Test-Distribution -Times 0 -Exactly
    }

    It 'requires a WSL release that can import the current Ubuntu image regardless of Windows display language' {
        Mock Invoke-Wsl { [pscustomobject]@{ ExitCode=0; Output='ready' } }
        Mock Invoke-Wsl { [pscustomobject]@{ ExitCode=0; Output="WSL $([char]0x30D0): 2.4.9.0`nKernel version: 6.18.58.1" } } -ParameterFilter { $Arguments -contains '--version' }
        Test-WslFeature $ctx | Should -BeFalse
        Mock Invoke-Wsl { [pscustomobject]@{ ExitCode=0; Output="WSL $([char]0x30D0): 2.4.10.0`nKernel version: 6.18.58.1" } } -ParameterFilter { $Arguments -contains '--version' }
        Test-WslFeature $ctx | Should -BeTrue
    }

    It 'registers a terminal resume against a local copy with the same saved version' {
        $ctx.TerminalInput = $true
        Mock New-ItemProperty {}
        Register-InstallResume $ctx
        $staged = $ctx.State.ResumeRoot
        $staged | Should -Not -Be $installer
        $staged.StartsWith($ctx.Directory + [IO.Path]::DirectorySeparatorChar) | Should -BeTrue
        Test-Path -LiteralPath (Join-Path $staged 'install.ps1') | Should -BeTrue
        Test-Path -LiteralPath (Join-Path $staged 'wsl/rootfs.json') | Should -BeTrue
        $restored = New-InstallContext $ctx.Directory $staged @{ Resume = $true }
        $restored.State.McctlSpec | Should -Be '3.2.0'
        Get-ResumeCommand $ctx | Should -Match ([regex]::Escape($staged))
        Get-ResumeCommand $ctx | Should -Match 'install\.ps1.*-Resume'
    }

    It 'removes only the installer-owned resume value and tolerates an empty RunOnce key' {
        Mock Get-ItemProperty { [pscustomobject]@{ AnotherApplication='keep' } }
        Mock Remove-ItemProperty {}
        { Remove-InstallResume $ctx } | Should -Not -Throw
        Should -Invoke Remove-ItemProperty -Times 0 -Exactly

        Mock Get-ItemProperty { [pscustomobject]@{ mcctlInstall=(Get-ResumeCommand $ctx) } }
        Remove-InstallResume $ctx
        Should -Invoke Remove-ItemProperty -Times 1 -Exactly -ParameterFilter { $Name -eq 'mcctlInstall' }
    }

    It 'does not adopt a distro registered by another installer or user' {
        Mock Find-Distribution { [pscustomobject]@{ Id = '{other}'; Version = 2 } }
        { Test-Distribution $ctx } | Should -Throw '*already*'
        $ctx.State.DistroId = '{old}'
        { Test-Distribution $ctx } | Should -Throw '*registration*'
    }

    It 'rejects an ineligible existing distro and never provisions it' {
        $ctx.State.Mode = 'existing'
        Mock Find-Distribution { [pscustomobject]@{ Id = '{user}'; Version = 2 } }
        Mock Get-DefaultLinuxUser { 'alex' }
        Mock Get-LinuxDataRoot { '/srv/existing-mcctl' }
        Mock Get-ProvisionReport { [pscustomobject]@{ blockers = @('turn off integration'); warnings = @(); changes = @(); existingInstall = $false } }
        { Set-Distribution $ctx } | Should -Throw '*turn off integration*'
        $ctx.State.DistroId | Should -BeNullOrEmpty
    }

    It 'requires consent before adopting an eligible existing distro and records original data' {
        $ctx.State.Mode = 'existing'
        Mock Find-Distribution { [pscustomobject]@{ Id = '{user}'; Version = 2 } }
        Mock Get-DefaultLinuxUser { 'alex' }
        Mock Get-LinuxDataRoot { '/srv/existing-mcctl' }
        Mock Get-ProvisionReport { [pscustomobject]@{ blockers = @(); warnings = @('shells close'); changes = @('install docker'); existingInstall = $true } }
        { Set-Distribution $ctx } | Should -Throw '*-Yes*'
        $ctx.State.Yes = $true
        Set-Distribution $ctx
        $ctx.State.ExistingInstall | Should -BeTrue
        $ctx.State.DistroId | Should -Be '{user}'
        $ctx.State.LinuxUser | Should -Be 'alex'
        $ctx.State.LinuxRoot | Should -Be '/srv/existing-mcctl'
    }

    It 'requires an explicit new approval in plain PowerShell when the saved plan changes' {
        $ctx.State.Mode = 'existing'
        $ctx.State.DistroId = '{existing}'
        $ctx.State | Add-Member NoteProperty PlanHash ('a' * 64) -Force
        $ctx.Messages = @{ ApproveUpdatedPlan = 'Approve the updated plan [y/N]' }
        Mock Find-Distribution { [pscustomobject]@{ Id='{existing}'; Version=2 } }
        Mock Read-Host { 'n' }
        $report = [pscustomobject]@{ existingInstall=$true; warnings=@(); changes=@('Update Node') }

        { Confirm-ProvisionPlan $ctx $report $true } | Should -Throw '*Review the listed changes*'
        $ctx.State.PlanHash | Should -BeExactly ('a' * 64)
        Mock Read-Host { 'y' }
        Confirm-ProvisionPlan $ctx $report $true
        $ctx.State.PlanHash | Should -BeExactly (Get-ProvisionPlanHash $ctx (Find-Distribution 'existing') $report)
    }

    It 'verifies the pinned download before wsl --import' {
        Mock Get-RootfsEntry { @{ url = 'https://example.com/rootfs'; sha256 = 'a' * 64 } }
        Mock Invoke-WebRequest { Set-Content -Path $OutFile -Value 'wrong archive' }
        Mock Invoke-Wsl { throw 'import was reached' }
        { Import-McctlDistribution $ctx } | Should -Throw '*SHA256*'
        Should -Invoke Invoke-Wsl -Times 0
    }
}

Describe 'mcctl initialization' {
    BeforeEach {
        $ctx = New-InstallContext (Join-Path $TestDrive ([guid]::NewGuid())) $installer @{
            AdminName = 'Game Admin'; AdminEmail = 'admin@example.com'; HostIp = '192.168.1.10'; NoTelemetry = $true; McctlSpec = '3.2.0'
        }
        $ctx.State.LinuxUser = 'alex'
        $ctx.Password = 'private-password'
        Mock Test-InitFiles { $false }
        Mock Assert-UnattendedCli {}
        Mock Invoke-Linux { if ($Command[0] -eq 'getent') { 'alex:x:1000:1000::/home/alex:/bin/bash' } }
    }

    It 'passes the password only on stdin, starts both services and the router' {
        Install-McctlServices $ctx
        Should -Invoke Invoke-Linux -Times 1 -ParameterFilter {
            $Command[1] -eq 'init' -and $Command -contains '--no-telemetry' -and $Command -contains '--no-playit' -and $Command -contains '192.168.1.10'
        }
        Should -Invoke Invoke-Linux -Times 1 -ParameterFilter {
            $Command -contains '--password-stdin' -and $Command -contains 'Game Admin' -and $InputLine -eq 'private-password'
        }
        Should -Invoke Invoke-Linux -Times 0 -ParameterFilter { $Command -contains 'private-password' -or $Command -contains '--force' }
        Should -Invoke Invoke-Linux -Times 1 -ParameterFilter { ($Command -join ' ') -eq 'mcctl console service start --console' }
        Should -Invoke Invoke-Linux -Times 1 -ParameterFilter { ($Command -join ' ') -eq 'mcctl router start' }
        Should -Invoke Invoke-Linux -Times 1 -ParameterFilter { $User -eq 'root' -and $Command -contains 'startup' -and $Command -contains '/home/alex' }
    }

    It 'clears reboot credentials once console initialization succeeds even if the router fails' {
        Save-RebootCredentials $ctx
        Mock Invoke-Linux { throw 'Test router failed.' } -ParameterFilter { ($Command -join ' ') -eq 'mcctl router start' }
        { Install-McctlServices $ctx } | Should -Throw '*router failed*'
        Test-Path -LiteralPath "$($ctx.Directory)/resume.clixml" | Should -BeFalse
    }

    It 'skips console init when Linux completed before the Windows checkpoint' {
        Mock Test-InitFiles { $true }
        Install-McctlServices $ctx
        Should -Invoke Invoke-Linux -Times 0 -ParameterFilter { $Command -contains 'init' }
    }

    It 'retries initialization when the local checkpoint survives but guest files are absent' {
        $ctx.State.Completed = @('Platform init', 'Console init')
        Install-McctlServices $ctx
        Should -Invoke Invoke-Linux -Times 1 -ParameterFilter { $Command -contains '--password-stdin' }
    }

    It 'never initializes existing data even when services need repair' {
        $ctx.State.ExistingInstall = $true
        Install-McctlServices $ctx
        Should -Invoke Invoke-Linux -Times 0 -ParameterFilter { $Command -contains 'init' }
    }
}

Describe 'Installation workflow' {
    BeforeEach {
        $ctx = New-InstallContext (Join-Path $TestDrive ([guid]::NewGuid())) $installer @{ McctlSpec = '3.2.0' }
        Mock Test-WindowsHost { $true }
        Mock Test-WslFeature { $true }
        Mock Test-Distribution { $true }
        Mock Test-Provisioned { $true }
        Mock Test-McctlServices { $true }
        Mock Test-McctlHealth { $true }
        Mock Test-McctlIntegration { $true }
    }

    It 'rechecks seven completed steps on a second install without invoking their actions' {
        Invoke-InstallWorkflow $ctx
        (Get-Content "$($ctx.Directory)/state.json" -Raw | ConvertFrom-Json).Completed | Should -Be @(
            'Preflight','WSL','Distribution','Provision','Services','Verify','System'
        )
        $timestamp = (Get-Item "$($ctx.Directory)/state.json").LastWriteTimeUtc
        Invoke-InstallWorkflow $ctx
        (Get-Item "$($ctx.Directory)/state.json").LastWriteTimeUtc | Should -Be $timestamp
        Should -Invoke Test-WindowsHost -Times 2
        Should -Invoke Test-McctlHealth -Times 2
    }

    It 'does not provision past a WSL reboot' {
        Mock Test-WslFeature { $false }
        Mock Invoke-WslAdminBatch { 3010 }
        Mock Register-InstallResume {}
        { Invoke-InstallWorkflow $ctx } | Should -Throw '*reboot*'
        Should -Invoke Test-Distribution -Times 0
        (Get-Content "$($ctx.Directory)/state.json" -Raw | ConvertFrom-Json).Completed | Should -Be @('Preflight')
    }

    It 'resumes with a redirected password and playit key without storing plaintext' -Skip:($env:OS -ne 'Windows_NT') {
        $ctx.Password = 'test-pw'
        $ctx.PlayitKey = 'test-playit'
        Save-RebootCredentials $ctx
        Get-Content -Raw "$($ctx.Directory)/resume.clixml" | Should -Not -Match 'test-pw|test-playit'
        $ctx.Password = $null
        $ctx.PlayitKey = ''
        Restore-RebootCredentials $ctx
        $ctx.Password | Should -Be 'test-pw'
        $ctx.PlayitKey | Should -Be 'test-playit'
    }

    It 'uses a newly entered dashboard credential if a stale reboot receipt cannot be opened' {
        [IO.File]::WriteAllText("$($ctx.Directory)/resume.clixml", 'corrupt old receipt')
        $ctx.Password = 'new-test-password'
        { Restore-RebootCredentials $ctx } | Should -Not -Throw
        $ctx.Password | Should -BeExactly 'new-test-password'
    }

    It 'lets an interactive resume replace an unreadable receipt and keeps headless errors safe' {
        [IO.File]::WriteAllText("$($ctx.Directory)/resume.clixml", 'private fixture data')
        { Restore-RebootCredentials $ctx } | Should -Throw '*saved dashboard resume credentials*'
        $ctx.Messages = @{ AdminPassword = 'Localized dashboard password' }

        { Restore-RebootCredentials $ctx } | Should -Not -Throw
        $ctx.Password | Should -BeNullOrEmpty
    }

    It 'discards an unexpected credential type before restoring any values' {
        $valid = ConvertTo-SecureString 'valid-test-password' -AsPlainText -Force
        @{ Password=$valid; PlayitKey='unexpected private data' } |
            Export-Clixml -LiteralPath "$($ctx.Directory)/resume.clixml"
        $ctx.Password = 'new-test-password'

        { Restore-RebootCredentials $ctx } | Should -Not -Throw
        $ctx.Password | Should -BeExactly 'new-test-password'
        $ctx.PlayitKey | Should -BeNullOrEmpty
    }
}

Describe 'Windows native WSL argument transport' {
    It 'passes quotes, spaces, trailing backslashes and Unicode passwords through their intended channels' -Skip:($PSVersionTable.PSEdition -ne 'Desktop') {
        # Application Control can block an unsigned, locally compiled test executable.
        # Keep the native process boundary using the inbox Windows PowerShell host.
        $exe = Join-Path $PSHOME 'powershell.exe'
        $scriptPath = Join-Path $TestDrive 'echo arguments.ps1'
        @'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
foreach ($arg in $args) { [Console]::WriteLine($arg) }
[Console]::WriteLine("stdin:" + [Console]::ReadLine())
'@ | Set-Content -LiteralPath $scriptPath -Encoding ASCII
        $line = [string][char]0x263A + ' password'
        $arguments = @('-NoProfile', '-NonInteractive', '-File', $scriptPath, 'admin "one"', 'C:\has space\')
        $result = Invoke-Wsl $arguments -InputLine $line -Executable $exe
        ($result.Output -split '\r?\n') | Should -Be @('admin "one"','C:\has space\', "stdin:$line")
    }
}

Describe 'Preflight access in a split-token Windows session' {
    It 'recognizes the Administrators SID when UAC marks it deny-only' {
        $groups = @('"BUILTIN\Administratoren","Alias","S-1-5-32-544","Nur zum Verweigern"')
        Test-LocalAdminGroup $groups | Should -BeTrue
    }
    It 'rejects a standard user whose group name contains Administrators' {
        Test-LocalAdminGroup @('"HOST\Administrators-Test","Group","S-1-5-21-1001","Enabled"') | Should -BeFalse
    }
}

Describe 'Guest readiness' {
    BeforeEach {
        $ctx = New-InstallContext (Join-Path $TestDrive ([guid]::NewGuid())) $installer @{ McctlSpec = '3.2.0' }
        Mock Test-ConsoleHttp { $true }
        Mock Test-DistroPort { $true }
        Mock Invoke-Linux {
            $output = if ($Command[0] -eq 'docker') { 'mc-router' } else { '{"healthy":false}' }
            [pscustomobject]@{ ExitCode = 0; Output = $output }
        }
    }
    It 'does not declare a healthy console when the API has stopped' {
        Test-McctlHealth $ctx | Should -BeFalse
    }
    It 'verifies both the managed router and the console services' {
        Mock Invoke-Linux { [pscustomobject]@{ ExitCode = 0; Output = '{"healthy":true}' } } -ParameterFilter { $Command[0] -eq 'mcctl' }
        Test-McctlHealth $ctx | Should -BeTrue
        Mock Invoke-Linux { [pscustomobject]@{ ExitCode = 0; Output = 'unrelated-service' } } -ParameterFilter { $Command[0] -eq 'docker' }
        Test-McctlHealth $ctx | Should -BeFalse
    }
    It 'rejects a CLI that lacks unattended flags before creating platform data' {
        Mock Invoke-Linux { 'mcctl init [--playit-key]' }
        { Assert-UnattendedCli $ctx } | Should -Throw '*-McctlSpec*'
    }
    It 'discovers a custom root in the default Linux user login environment' {
        Mock Invoke-Wsl {
            if ($Arguments -contains 'getent') { return [pscustomobject]@{Output = 'alex:x:1000:1000::/home/alex:/bin/bash'} }
            if ($Arguments -contains '/bin/bash' -and $Arguments -contains '-l') {
                return [pscustomobject]@{Output = "welcome" + [char]10 + '/srv/world data'; ExitCode = 0}
            }
            throw 'Login environment was not consulted'
        }
        $ctx.State.LinuxUser = 'alex'
        Get-LinuxDataRoot $ctx | Should -Be '/srv/world data'
    }
}

Describe 'Preflight on an installed console' {
    It 'accepts the running console on its reported localhost URL' {
        $ctx = New-InstallContext $TestDrive $installer @{ McctlSpec = '3.2.0' }
        $ctx.State.DistroId = '{installed}'
        Mock Get-ServiceReport { [pscustomobject]@{ console = [pscustomobject]@{ status = 'online'; url = 'http://localhost:5000' } } }
        Test-ManagedListener $ctx 5000 | Should -BeTrue
    }
}

Describe 'Consent when repairing an existing distro' {
    It 'shows a newly required package migration before changing a registered distro' {
        $ctx = New-InstallContext $TestDrive $installer @{ McctlSpec = '3.2.0'; UseExistingDistro = 'Debian' }
        $ctx.State.DistroId = '{installed}'
        $ctx.State.Yes = $true # consent from the original install
        Mock Get-ProvisionReport { [pscustomobject]@{
            blockers=@(); warnings=@('Docker will stop'); changes=@('Migrate docker.io'); existingInstall=$true
        } }
        Mock Invoke-ProvisionScript { throw 'apply started' }
        { Install-Provision $ctx } | Should -Throw '*-Yes*'
        Should -Invoke Invoke-ProvisionScript -Times 0
    }

    It 'clears consent if the user selects another target before importing' {
        $ctx = New-InstallContext $TestDrive $installer @{ McctlSpec = '3.2.0'; UseExistingDistro = 'Debian'; Yes = $true }
        Save-InstallState $ctx
        $changed = New-InstallContext $TestDrive $installer @{ UseExistingDistro = 'Ubuntu' }
        $changed.State.Yes | Should -BeFalse
    }
}

Describe 'Failed package provisioning' {
    It 'gives a recovery hint without logging child output or restarting the distro' {
        $ctx = New-InstallContext $TestDrive $installer @{ McctlSpec = '3.2.0' }
        Mock Invoke-ProvisionScript { throw 'child output with private-test-token' }
        Mock Invoke-Wsl { throw 'unexpected restart' }
        $problem = try { Install-Provision $ctx } catch { $_.Exception.Message }
        $problem | Should -Match 'provision.sh --check'
        $problem | Should -Not -Match 'private-test-token'
        Should -Invoke Invoke-Wsl -Times 0
    }
}

Describe 'Provisioning progress' {
    It 'rejects a running Docker server older than the supported engine' {
        $directory = Join-Path $TestDrive ([guid]::NewGuid())
        $ctx = New-InstallContext $directory $installer @{ McctlSpec = '3.2.1' }
        Mock Invoke-Linux { [pscustomobject]@{ ExitCode = 0; Output = '23.0.6' } }
        { Assert-GuestDockerAccess $ctx } | Should -Throw '*Docker Engine 24*'
        Get-Content -LiteralPath "$directory/install.log" -Raw | Should -Match 'Failed: Docker service'
    }

    It 'reports reused prerequisites without applying provisioning to a complete distro' {
        $ctx = New-InstallContext $TestDrive $installer @{ McctlSpec = '3.2.1' }
        $ctx.State.Completed = @('Provision')
        Mock Get-ProvisionReport {
            [pscustomobject]@{ blockers = @(); warnings = @(); changes = @(); existingInstall = $true }
        }
        Mock Invoke-Linux { [pscustomobject]@{ ExitCode = 0 } } -ParameterFilter { $Command[0] -eq 'systemctl' }
        Mock Invoke-Linux { [pscustomobject]@{ ExitCode = 0; Output = '29.1.0' } } -ParameterFilter { $Command -contains 'info' }
        Mock Invoke-Linux { [pscustomobject]@{ ExitCode = 0; Output = 'v2.29.0' } } -ParameterFilter { $Command -contains 'compose' }
        Mock Invoke-ProvisionScript { throw 'Apply was called during verification' }
        Mock Invoke-ProvisionScript {} -ParameterFilter { $VerifyOnly }
        Test-Provisioned $ctx | Should -BeTrue
        Should -Invoke Invoke-ProvisionScript -Times 1 -Exactly -ParameterFilter { $VerifyOnly }
        Should -Invoke Invoke-ProvisionScript -Times 0 -ParameterFilter { !$VerifyOnly }
        Should -Invoke Invoke-Linux -Times 1 -Exactly -ParameterFilter {
            $User -eq 'mcctl' -and $Command -contains 'unix:///var/run/docker.sock' -and $Command -contains 'info'
        }
        Should -Invoke Invoke-Linux -Times 1 -Exactly -ParameterFilter { $User -eq 'mcctl' -and $Command -contains 'compose' }
    }

    It 'prints and records only known provisioning events while apply runs' {
        $directory = Join-Path $TestDrive ([guid]::NewGuid())
        $ctx = New-InstallContext $directory $installer @{ McctlSpec = '3.2.1' }
        Mock Invoke-Linux {
            if ($Command -notcontains '--progress' -or !$OnOutputLine) { throw 'No progress stream requested' }
            & $OnOutputLine "MCCTL_PROVISION`tinstalling`tdocker-engine"
            & $OnOutputLine "repository output private-test-token"
            & $OnOutputLine "MCCTL_PROVISION`tfailed`tprivate-test-token"
            & $OnOutputLine "MCCTL_PROVISION`tverified`tdocker-engine"
        }
        Invoke-ProvisionScript $ctx | Out-Null
        $log = Get-Content -LiteralPath "$directory/install.log" -Raw
        $log | Should -Match 'Installing: docker-engine'
        $log | Should -Match 'Verified: docker-engine'
        $log | Should -Not -Match 'private-test-token'
    }

    It 'delivers output to a consumer before the native child can exit' {
        $marker = Join-Path $TestDrive 'progress-seen'
        $quotedMarker = $marker.Replace("'", "''")
        $child = @"
[Console]::WriteLine('installing')
for (`$i = 0; `$i -lt 80; `$i++) {
    if ([IO.File]::Exists('$quotedMarker')) { exit 0 }
    Start-Sleep -Milliseconds 50
}
exit 31
"@
        $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($child))
        $consumer = {
            param($Line)
            [IO.File]::WriteAllText($marker, $Line)
        }.GetNewClosure()
        $result = Invoke-Wsl -Executable (Join-Path $PSHOME 'powershell.exe') `
            -Arguments @('-NoProfile','-EncodedCommand',$encoded) -AllowFailure -OnOutputLine $consumer
        $result.ExitCode | Should -Be 0
        Get-Content -LiteralPath $marker | Should -Be 'installing'
    }

    It 'returns only an exit/result object when it sends native stdin' {
        $child = 'exit [int]([Console]::ReadLine())'
        $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($child))
        $arguments = @('-NoProfile','-EncodedCommand',$encoded)
        foreach ($options in @(@{},@{ OnOutputLine = {} })) {
            $result = @(Invoke-Wsl -Executable (Join-Path $PSHOME 'powershell.exe') `
                -Arguments $arguments -InputLine '17' -AllowFailure @options)
            $result.Count | Should -Be 1
            $result[0].ExitCode | Should -Be 17
        }
    }
}
