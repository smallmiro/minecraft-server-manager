Describe 'Windows installer lifecycle language' {
    BeforeAll {
        $installer = Split-Path -Parent $PSScriptRoot
        . "$installer/lib/Engine.ps1"
        . "$installer/lib/InstallerLanguage.ps1"
        . "$installer/lib/Runtime.ps1"
        . "$installer/steps/Removal.ps1"
    }

    BeforeEach {
        $previousLocalAppData = $env:LOCALAPPDATA
        $env:LOCALAPPDATA = Join-Path $TestDrive ([guid]::NewGuid())
    }

    AfterEach {
        $env:LOCALAPPDATA = $previousLocalAppData
    }

    It 'selects explicit, saved, supported Windows and fallback languages in that order' {
        $culture = [Globalization.CultureInfo]::GetCultureInfo('ko-KR')
        Resolve-InstallerLocale 'ja-JP' 'en' $culture | Should -Be 'ja'
        Resolve-InstallerLocale '' 'ja' $culture | Should -Be 'ja'
        Resolve-InstallerLocale '' '' $culture | Should -Be 'ko'
        Resolve-InstallerLocale 'fr-FR' 'ja' $culture | Should -Be 'en'
        Resolve-InstallerLocale '' '' ([Globalization.CultureInfo]::GetCultureInfo('fr-FR')) | Should -Be 'en'
    }

    It 'localizes runtime errors before opening a Windows installation context' {
        $english = Get-InstallerMessages $installer 'en'
        $korean = Get-InstallerMessages $installer 'ko'
        $korean.RuntimeMissing | Should -Not -BeNullOrEmpty
        $korean.RuntimeMissing | Should -Not -Be $english.RuntimeMissing
        { Invoke-WindowsRuntimeOperation $installer @{ Locale='ko' } { throw 'must not run' } } |
            Should -Throw $korean.RuntimeMissing
    }

    It 'uses the saved locale when the runtime operation is locked and respects an override' {
        $directory = Join-Path $env:LOCALAPPDATA 'mcctl/installer'
        $context = New-InstallContext $directory $installer @{ McctlSpec='3.2.1'; Locale='ja' }
        Save-InstallState $context
        $lock = [IO.File]::Open((Join-Path $directory 'install.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
        try {
            $japanese = Get-InstallerMessages $installer 'ja'
            $korean = Get-InstallerMessages $installer 'ko'
            $japanese.OperationBusy | Should -Not -BeNullOrEmpty
            $japanese.OperationBusy | Should -Not -Be $korean.OperationBusy
            { Invoke-WindowsRuntimeOperation $installer @{} { throw 'must not run' } } |
                Should -Throw $japanese.OperationBusy
            { Invoke-WindowsRuntimeOperation $installer @{ Locale='ko-KR' } { throw 'must not run' } } |
                Should -Throw $korean.OperationBusy
        } finally { $lock.Dispose() }
    }

    It 'loads the correct language for a normal runtime operation without changing saved state' {
        $directory = Join-Path $env:LOCALAPPDATA 'mcctl/installer'
        $context = New-InstallContext $directory $installer @{ McctlSpec='3.2.1'; Locale='ja' }
        Save-InstallState $context
        $japanese = Get-InstallerMessages $installer 'ja'
        $korean = Get-InstallerMessages $installer 'ko'
        (Invoke-WindowsRuntimeOperation $installer @{} { param($Context) $Context.Messages.Dashboard }) |
            Should -Be $japanese.Dashboard
        (Invoke-WindowsRuntimeOperation $installer @{ Locale='ko-KR' } { param($Context) $Context.Messages.Dashboard }) |
            Should -Be $korean.Dashboard
        (Get-Content (Join-Path $directory 'state.json') -Encoding UTF8 -Raw | ConvertFrom-Json).Locale |
            Should -Be 'ja'
    }

    It 'prints translated LAN status and only announces configured connection addresses' {
        $messages = Get-InstallerMessages $installer 'ko'
        $status = [pscustomobject]@{ HostIp='192.168.1.20'; PublicNetwork=$false; Services=@(
            [pscustomobject]@{ Name='console'; Port=5000; Enabled=$true; Configured=$true; Pending=$false }
            [pscustomobject]@{ Name='minecraft'; Port=25565; Enabled=$false; Configured=$false; Pending=$true }
        ) }
        $record = $status | ConvertTo-Json -Depth 4
        Mock Write-Host {}
        Write-WindowsLanStatus $status $messages
        Should -Invoke Write-Host -Times 1 -Exactly -ParameterFilter {
            $Object -eq ($messages.LanService -f $messages.LanMinecraft,25565,$messages.LanNeedsRepair)
        }
        Should -Invoke Write-Host -Times 1 -Exactly -ParameterFilter {
            $Object -eq ($messages.LanConsoleAddress -f '192.168.1.20',5000)
        }
        Should -Invoke Write-Host -Times 0 -ParameterFilter { $Object -like '*25565*' -and $Object -like '*nip.io*' }
        ($status | ConvertTo-Json -Depth 4) | Should -Be $record
    }

    It 'prints the hostname-based router address for Minecraft' {
        $messages = Get-InstallerMessages $installer 'ja'
        $status = [pscustomobject]@{ HostIp='192.168.1.20'; Services=@(
            [pscustomobject]@{ Name='minecraft'; Port=25565; Enabled=$true; Configured=$true; Pending=$false }
        ) }
        Mock Write-Host {}
        Write-WindowsLanStatus $status $messages -AddressesOnly
        Should -Invoke Write-Host -Times 1 -Exactly -ParameterFilter { $Object -like '*<server>.192.168.1.20.nip.io:25565*' }
    }

    It 'keeps network.ps1 JSON independent of the human-readable locale' {
        $fixture = Join-Path $TestDrive 'network-command'
        foreach ($directory in 'lib','steps') {
            New-Item -ItemType Directory -Path (Join-Path $fixture $directory) -Force | Out-Null
        }
        Copy-Item -LiteralPath "$installer/network.ps1" -Destination $fixture
        foreach ($relative in 'lib/Engine.ps1','steps/Windows.ps1','steps/Network.ps1','steps/Integration.ps1','mcctl-boot.ps1') {
            [IO.File]::WriteAllText((Join-Path $fixture $relative), '# No Windows operations in this fixture.')
        }
        [IO.File]::WriteAllText((Join-Path $fixture 'lib/Runtime.ps1'), @'
function Invoke-WindowsRuntimeOperation($Root, $Options, $Operation) { & $Operation @{} }
function Write-WindowsLanStatus { throw 'Human output was requested for JSON.' }
function Get-WindowsLanStatus($Context) {
    [pscustomobject]@{ HostIp='192.168.1.20'; PublicNetwork=$false; Services=@(
        [pscustomobject]@{ Name='console'; Port=5000; Enabled=$true; Configured=$true; Pending=$false }
    ) }
}
'@)
        $english = & "$fixture/network.ps1" -Json -Locale en
        $korean = & "$fixture/network.ps1" -Json -Locale ko
        $korean | Should -BeExactly $english
        $json = $korean | ConvertFrom-Json
        $json.HostIp | Should -Be '192.168.1.20'
        $json.PublicNetwork | Should -BeFalse
        $json.Services[0].Name | Should -Be 'console'
        $json.Services[0].Configured | Should -BeTrue
        $json.Services[0].Pending | Should -BeFalse
    }

    It 'warns and asks for the exact distro name and SKIP in the saved removal language' {
        $context = New-InstallContext (Join-Path $env:LOCALAPPDATA 'mcctl/installer') $installer @{
            McctlSpec='3.2.1'; Locale='ja'
        }
        $messages = Get-InstallerMessages $installer 'ja'
        Mock Write-Warning {}
        Mock Read-Host { 'minecraft-os' } -ParameterFilter {
            $Prompt -eq ($messages.RemoveConfirm -f 'minecraft-os')
        }
        Mock Read-Host { 'SKIP' } -ParameterFilter { $Prompt -eq $messages.RemoveBackup }
        Confirm-DistroRemoval $context | Should -BeTrue
        Should -Invoke Write-Warning -Times 1 -Exactly -ParameterFilter {
            $Message -eq ($messages.RemoveWarning -f 'minecraft-os')
        }
        Should -Invoke Read-Host -Times 2 -Exactly
    }
}
