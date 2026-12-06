BeforeAll {
    $installer = Split-Path $PSScriptRoot
    . "$installer/lib/Engine.ps1"
    . "$installer/steps/Windows.ps1"
    . "$installer/steps/Distro.ps1"
    . "$installer/steps/Services.ps1"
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
}

Describe 'WSL feature and distro selection' {
    BeforeEach {
        $ctx = New-InstallContext (Join-Path $TestDrive ([guid]::NewGuid())) $installer @{ McctlSpec = '3.2.0' }
    }

    It 'schedules resume and stops the engine before provisioning on reboot-required' {
        Mock Invoke-WslAdminBatch { 3010 }
        Mock Register-InstallResume {}
        { Install-WslFeature $ctx } | Should -Throw '*reboot*'
        $ctx.RebootRequired | Should -BeTrue
        Should -Invoke Register-InstallResume -Times 1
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
        Mock Invoke-Wsl { [pscustomobject]@{ ExitCode = 1; Output = '' } }
        Mock Get-ProvisionReport { [pscustomobject]@{ blockers = @('turn off integration'); warnings = @(); changes = @(); existingInstall = $false } }
        { Set-Distribution $ctx } | Should -Throw '*turn off integration*'
        $ctx.State.DistroId | Should -BeNullOrEmpty
    }

    It 'requires consent before adopting an eligible existing distro and records original data' {
        $ctx.State.Mode = 'existing'
        Mock Find-Distribution { [pscustomobject]@{ Id = '{user}'; Version = 2 } }
        Mock Get-DefaultLinuxUser { 'alex' }
        Mock Invoke-Wsl { [pscustomobject]@{ ExitCode = 1; Output = '' } }
        Mock Get-ProvisionReport { [pscustomobject]@{ blockers = @(); warnings = @('shells close'); changes = @('install docker'); existingInstall = $true } }
        { Set-Distribution $ctx } | Should -Throw '*-Yes*'
        $ctx.State.Yes = $true
        Set-Distribution $ctx
        $ctx.State.ExistingInstall | Should -BeTrue
        $ctx.State.DistroId | Should -Be '{user}'
        $ctx.State.LinuxUser | Should -Be 'alex'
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
    }

    It 'rechecks six completed steps on a second install without invoking their actions' {
        Invoke-InstallWorkflow $ctx
        (Get-Content "$($ctx.Directory)/state.json" -Raw | ConvertFrom-Json).Completed | Should -Be @(
            'Preflight','WSL','Distribution','Provision','Services','Verify'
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
}

Describe 'Windows native WSL argument transport' {
    It 'passes quotes, spaces, trailing backslashes and Unicode passwords through their intended channels' -Skip:($PSVersionTable.PSEdition -ne 'Desktop') {
        $exe = Join-Path $TestDrive 'wsl.exe'
        Add-Type -OutputAssembly $exe -OutputType ConsoleApplication -TypeDefinition @'
using System;
using System.Text;
class ArgEcho {
    static void Main(string[] args) {
        Console.InputEncoding = new UTF8Encoding(false);
        Console.OutputEncoding = new UTF8Encoding(false);
        foreach (string arg in args) Console.WriteLine(arg);
        Console.WriteLine(Console.ReadLine());
    }
}
'@
        $oldPath = $env:PATH
        try {
            $env:PATH = "$TestDrive;$oldPath"
            $line = [string][char]0x263A + ' password'
            $result = Invoke-Wsl @('admin "one"','C:\has space\') -InputLine $line
            ($result.Output -split '\r?\n') | Should -Be @('admin "one"','C:\has space\', $line)
        } finally { $env:PATH = $oldPath }
    }
}
