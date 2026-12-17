BeforeAll {
    $installer = Split-Path $PSScriptRoot
    . "$installer/lib/Engine.ps1"
    . "$installer/steps/Distro.ps1"
}

Describe 'Official Ubuntu rootfs archive' {
    BeforeEach {
        $directory = Join-Path $TestDrive ([guid]::NewGuid().ToString('N'))
        [IO.Directory]::CreateDirectory($directory) | Out-Null
        $ctx = @{ Directory=$directory; State=@{Distro='minecraft-os'} }
        $primary = 'https://releases.ubuntu.com/26.04/ubuntu-26.04.1-wsl-amd64.wsl'
        $archive = 'https://old-releases.ubuntu.com/releases/26.04.1/ubuntu-26.04.1-wsl-amd64.wsl'
        $pinned = [Text.Encoding]::UTF8.GetBytes('verified Ubuntu fixture')
        $sha = [Security.Cryptography.SHA256]::Create()
        try { $hash = [BitConverter]::ToString($sha.ComputeHash($pinned)).Replace('-','') }
        finally { $sha.Dispose() }
        Mock Get-RootfsEntry { @{ url=$primary; archiveUrl=$archive; sha256=$hash } }
        Mock Invoke-Wsl {}
        Mock Invoke-WebRequest { [IO.File]::WriteAllBytes($OutFile, $pinned) }
    }

    It 'uses the primary URL when the pinned content is available' {
        Import-McctlDistribution $ctx
        Should -Invoke Invoke-WebRequest -Times 1 -Exactly
        Should -Invoke Invoke-Wsl -Times 1 -Exactly
        Test-Path -LiteralPath (Join-Path $directory 'rootfs.download') | Should -BeFalse
    }

    It 'uses <Expected> web progress when TerminalInput is <TerminalInput>' -TestCases @(
        @{ TerminalInput=$true; Expected='SilentlyContinue' }
        @{ TerminalInput=$false; Expected='Continue' }
    ) {
        param($TerminalInput, $Expected)
        $ProgressPreference = 'Continue'
        $ctx.TerminalInput = $TerminalInput
        $progressReceipt = Join-Path $directory 'progress.txt'
        Mock Invoke-WebRequest {
            [IO.File]::WriteAllText($progressReceipt, $ProgressPreference.ToString())
            [IO.File]::WriteAllBytes($OutFile, $pinned)
        }
        Import-McctlDistribution $ctx
        Get-Content -LiteralPath $progressReceipt -Raw | Should -BeExactly $Expected
        $ProgressPreference | Should -Be 'Continue'
    }

    It 'uses only the pinned copy from the official archive when the primary source times out' {
        Mock Invoke-WebRequest {
            [IO.File]::WriteAllText($OutFile, 'partial download')
            throw [Net.WebException]::new('fixture timed out', [Net.WebExceptionStatus]::Timeout)
        } -ParameterFilter { $Uri -eq $primary }
        Import-McctlDistribution $ctx
        Should -Invoke Invoke-WebRequest -Times 1 -Exactly -ParameterFilter { $Uri -eq $archive -and $MaximumRedirection -eq 0 }
        Should -Invoke Invoke-Wsl -Times 1 -Exactly -ParameterFilter { $Arguments[0] -eq '--import' }
        Test-Path -LiteralPath (Join-Path $directory 'rootfs.download') | Should -BeFalse
    }

    It 'reports exhausted sources without importing an incomplete download' {
        Mock Invoke-WebRequest { throw [Net.WebException]::new('fixture unavailable', [Net.WebExceptionStatus]::Timeout) }
        { Import-McctlDistribution $ctx } | Should -Throw '*Ubuntu WSL rootfs download is unavailable*'
        Should -Invoke Invoke-WebRequest -Times 2 -Exactly
        Should -Invoke Invoke-Wsl -Times 0
    }

    It 'rejects mismatched content at the <Source> without registering it' -TestCases @(
        @{Source='primary'}
        @{Source='archive'}
    ) {
        param($Source)
        if ($Source -eq 'archive') {
            Mock Invoke-WebRequest { throw [Net.WebException]::new('fixture unavailable', [Net.WebExceptionStatus]::Timeout) } -ParameterFilter { $Uri -eq $primary }
            Mock Invoke-WebRequest { [IO.File]::WriteAllText($OutFile, 'changed bytes') } -ParameterFilter {
                $Uri -like 'https://old-releases.ubuntu.com/releases/*'
            }
        } else {
            Mock Invoke-WebRequest { [IO.File]::WriteAllText($OutFile, 'changed bytes') }
        }
        { Import-McctlDistribution $ctx } | Should -Throw '*SHA256*'
        Should -Invoke Invoke-Wsl -Times 0
        if ($Source -eq 'primary') {
            Should -Invoke Invoke-WebRequest -Times 0 -ParameterFilter { $Uri -eq $archive }
        }
    }

    It 'does not switch archives when TLS certificate verification fails' {
        Mock Invoke-WebRequest { throw [Net.WebException]::new('fixture certificate failure', [Net.WebExceptionStatus]::TrustFailure) }
        { Import-McctlDistribution $ctx } | Should -Throw
        Should -Invoke Invoke-WebRequest -Times 1 -Exactly
        Should -Invoke Invoke-Wsl -Times 0
    }

    It 'keeps source and checksum diagnostics actionable in the terminal' {
        (Get-TerminalInstallFailure @{} 1 'Ubuntu WSL rootfs download is unavailable.').Code | Should -Be 'rootfs-download'
        (Get-TerminalInstallFailure @{} 1 'Downloaded WSL rootfs SHA256 does not match the installer manifest.').Code | Should -Be 'rootfs-checksum'
    }
}

Describe 'Ubuntu archive pin by Windows architecture' {
    It 'uses the exact official URL for <Architecture>' -TestCases @(
        @{Architecture='AMD64';FileArch='amd64'}
        @{Architecture='ARM64';FileArch='arm64'}
    ) {
        param($Architecture, $FileArch)
        $previous = $env:PROCESSOR_ARCHITEW6432
        try {
            $env:PROCESSOR_ARCHITEW6432 = $Architecture
            $entry = Get-RootfsEntry @{ InstallerRoot = $installer }
            $entry.archiveUrl | Should -BeExactly "https://old-releases.ubuntu.com/releases/26.04.1/ubuntu-26.04.1-wsl-$FileArch.wsl"
            $entry.sha256 | Should -Match '^[0-9a-f]{64}$'
        } finally { $env:PROCESSOR_ARCHITEW6432 = $previous }
    }

    It 'rejects a different archive host, version or image filename' -TestCases @(
        @{Url='https://example.com/releases/26.04.1/ubuntu-26.04.1-wsl-amd64.wsl'}
        @{Url='https://old-releases.ubuntu.com/releases/24.04.2/ubuntu-26.04.1-wsl-amd64.wsl'}
        @{Url='https://old-releases.ubuntu.com/releases/26.04.1/ubuntu-26.04.1-wsl-arm64.wsl'}
    ) {
        param($Url)
        $fixture = Join-Path $TestDrive 'manifest'
        [IO.Directory]::CreateDirectory((Join-Path $fixture 'wsl')) | Out-Null
        $pin = @{
            ubuntuVersion='26.04.1'
            architectures=@{ amd64=@{
                url='https://releases.ubuntu.com/26.04/ubuntu-26.04.1-wsl-amd64.wsl'
                sha256='a' * 64
                archiveUrl=$Url
            } }
        }
        [IO.File]::WriteAllText((Join-Path $fixture 'wsl/rootfs.json'), ($pin|ConvertTo-Json -Depth 5))
        $previous = $env:PROCESSOR_ARCHITEW6432
        try {
            $env:PROCESSOR_ARCHITEW6432 = 'AMD64'
            { Get-RootfsEntry @{ InstallerRoot=$fixture } } | Should -Throw '*Invalid official*'
        } finally { $env:PROCESSOR_ARCHITEW6432 = $previous }
    }
}
