BeforeAll {
    $installer = Split-Path $PSScriptRoot
    . "$installer/lib/Engine.ps1"
    . "$installer/lib/InstallerLanguage.ps1"
    . "$installer/steps/Windows.ps1"
}

Describe 'Windows installer restart' {
    BeforeEach {
        $directory = Join-Path $TestDrive ([guid]::NewGuid().ToString('N'))
        $context = New-InstallContext $directory $installer @{ UseExistingDistro = 'fixture'; McctlSpec = '3.3.1' }
        $context.State.ExistingInstall = $true
        $context.State | Add-Member NoteProperty RestartCheckpoint ('a' * 32)
        Mock New-Item {} -ParameterFilter { $Path -like 'HKCU:*' }
        Mock New-ItemProperty {}
        Register-InstallResume $context
        Mock Get-ItemProperty { [pscustomobject]@{ mcctlInstall = Get-ResumeCommand $context } }
        Mock Start-Sleep {}
        Mock Write-Host {}
        Mock Start-Process { [pscustomobject]@{ ExitCode = 0 } }
    }

    It 'runs a normal restart after the countdown and leaves the verified resume entry in place' {
        Invoke-InstallerRestart $context (Get-InstallerMessages $installer 'en') ('a' * 32)

        Should -Invoke Start-Sleep -Times 6 -Exactly
        Should -Invoke Start-Process -Times 1 -Exactly -ParameterFilter {
            $FilePath -like '*shutdown.exe' -and ($ArgumentList -join ' ') -eq '/r /t 0'
        }
        Should -Invoke Get-ItemProperty -Times 2 -Exactly
        Should -Invoke New-ItemProperty -Times 1 -Exactly
    }

    It 'refuses to restart if the current account has no matching resume entry' {
        Mock Get-ItemProperty { [pscustomobject]@{ mcctlInstall = 'other installer' } }

        { Invoke-InstallerRestart $context (Get-InstallerMessages $installer 'ko') ('a' * 32) } | Should -Throw

        Should -Invoke Start-Sleep -Times 0 -Exactly
        Should -Invoke Start-Process -Times 0 -Exactly
    }

    It 'rechecks the staged payload after the countdown' {
        $payload = Join-Path $context.State.ResumeRoot 'lib/Batch.ps1'
        Mock Start-Sleep { [IO.File]::WriteAllText($payload, '# Fixture changed during the restart countdown') }

        { Invoke-InstallerRestart $context (Get-InstallerMessages $installer 'ja') ('a' * 32) } | Should -Throw

        Should -Invoke Start-Process -Times 0 -Exactly
    }

    It 'will not restart a fresh setup with missing Linux or dashboard credentials' {
        $context.State.Mode = 'new'
        $context.State.ExistingInstall = $false
        $context.State.AdminEmail = 'admin@example.org'
        Save-InstallState $context

        { Invoke-InstallerRestart $context (Get-InstallerMessages $installer 'en') ('a' * 32) } | Should -Throw
        Should -Invoke Start-Process -Times 0 -Exactly
    }

    It 'requires dashboard credentials when adopting a distro with no initialized dashboard' {
        $context.State.ExistingInstall = $false
        $context.State.AdminEmail = 'admin@example.org'
        $context.State.AdminName = 'Test Admin'
        Save-InstallState $context

        { Invoke-InstallerRestart $context (Get-InstallerMessages $installer 'en') ('a' * 32) } | Should -Throw '*dashboard resume credentials*'
        Should -Invoke Start-Process -Times 0 -Exactly
    }

    It 'rejects a request for a different reboot checkpoint' {
        { Invoke-InstallerRestart $context (Get-InstallerMessages $installer 'en') ('b' * 32) } | Should -Throw '*reboot checkpoint*'
        Should -Invoke Start-Sleep -Times 0 -Exactly
        Should -Invoke Start-Process -Times 0 -Exactly
    }

    It 'treats an unavailable PowerShell prompt as declining the restart' {
        Mock Read-Host { throw [System.Management.Automation.PSInvalidOperationException]::new() }
        Read-InstallerRestartChoice (Get-InstallerMessages $installer 'en') | Should -BeFalse
    }

    It 'requires a complete resume payload even if its saved hashes match' {
        [IO.File]::Delete((Join-Path $context.State.ResumeRoot 'lib/Admin.ps1'))
        $context.State.ResumeFiles = @(Get-InstallerResumeFiles $context.State.ResumeRoot)
        Save-InstallState $context

        { Invoke-InstallerRestart $context (Get-InstallerMessages $installer 'en') ('a' * 32) } | Should -Throw '*lib/Admin.ps1*'
        Should -Invoke Start-Process -Times 0 -Exactly
    }

    It 'rechecks the saved installation state after the countdown' {
        $statePath = Join-Path $context.Directory 'state.json'
        Mock Start-Sleep { [IO.File]::Delete($statePath) }

        { Invoke-InstallerRestart $context (Get-InstallerMessages $installer 'en') ('a' * 32) } | Should -Throw '*saved state.json*'
        Should -Invoke Start-Process -Times 0 -Exactly
    }

    It 'invalidates a previous restart request without removing manual resume' {
        Clear-InstallerRestartCheckpoint $context.Directory

        $saved = New-InstallContext $context.Directory $installer @{ Resume = $true }
        $saved.State.ResumeRoot | Should -Be $context.State.ResumeRoot
        $saved.State.RestartCheckpoint | Should -BeNullOrEmpty
        Should -Invoke New-ItemProperty -Times 1 -Exactly
        { Invoke-InstallerRestart $context (Get-InstallerMessages $installer 'en') ('a' * 32) } | Should -Throw '*reboot checkpoint*'
        Should -Invoke Start-Process -Times 0 -Exactly
    }
}
