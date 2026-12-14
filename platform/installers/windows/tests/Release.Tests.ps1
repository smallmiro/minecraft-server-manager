BeforeAll {
    $installer=Split-Path $PSScriptRoot
    . "$installer/Release.ps1"
}

Describe 'Windows release contract' {
    It 'accepts only the exact package and tag version' {
        Get-SetupVersion '3.2.1' '3.2.1' 'refs/tags/v3.2.1' | Should -Be '3.2.1'
        Get-SetupVersion '3.2.1' '3.2.1' 'refs/pull/15/merge' | Should -Be '3.2.1'
        { Get-SetupVersion '3.2.1' '3.2.0' 'refs/tags/v3.2.1' } | Should -Throw
        { Get-SetupVersion '3.2.1' '3.2.1' 'refs/tags/v4.2.1' } | Should -Throw
        { Get-SetupVersion '3.2.1' '3.2.1' 'refs/tags/v3.2.1-rc1' } | Should -Throw
        { Get-SetupVersion '1.65536.0' '1.65536.0' 'refs/pull/1/merge' } | Should -Throw
    }
    It 'rejects the wrong product, release or signature state' {
        $info=[pscustomobject]@{ ProductName='mcctl'; ProductVersion='3.2.1'; FileVersion='3.2.1' }
        Assert-SetupMetadata $info '3.2.1' 'NotSigned'
        { Assert-SetupMetadata $info '3.2.1' 'HashMismatch' } | Should -Throw
        { Assert-SetupMetadata $info '3.2.0' 'NotSigned' } | Should -Throw
        $info.ProductName='another product'
        { Assert-SetupMetadata $info '3.2.1' 'NotSigned' } | Should -Throw
    }
    It 'writes exactly the final file digest and basename in sha256sum format' {
        $exe=Join-Path $TestDrive 'mcctl-setup-3.2.1.exe'
        [IO.File]::WriteAllText($exe,'abc')
        Write-SetupChecksum $exe
        [IO.File]::ReadAllText("$TestDrive/SHA256SUMS") | Should -BeExactly "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  mcctl-setup-3.2.1.exe`n"
    }
}

Describe 'Packaged preview inspection' {
    BeforeEach {
        $target=Join-Path $TestDrive ([guid]::NewGuid().ToString())
        $null=New-Item -ItemType Directory -Path $target
        foreach ($path in 'Wizard.ps1','install.ps1','inspect.ps1','uninstall.ps1','start.ps1','network.ps1','mcctl-boot.ps1','privacy.txt','mcctl-components.txt','lib','locales','steps','wsl') {
            Copy-Item -LiteralPath (Join-Path $installer $path) -Destination $target -Recurse
        }
        Remove-Item -LiteralPath "$target/lib/Tailscale.ps1","$target/lib/BootToken.cs"
        Copy-Item -LiteralPath "$installer/../../../LICENSE" -Destination "$target/mcctl-LICENSE.txt"
        [IO.File]::WriteAllText("$target/version.txt",'3.2.1')
        $uninstall=Join-Path $target 'uninstall.exe'
        [IO.File]::WriteAllText($uninstall,'uninstaller placeholder')
        $entry=[pscustomobject]@{
            DisplayName='mcctl'; DisplayVersion='3.2.1'
            InstallLocation=$target; UninstallString='"' + $uninstall + '"'
        }
    }
    It 'accepts the exact payload and the per-user Installed apps entry' {
        Assert-PreviewPayload $installer $target '3.2.1' $entry
    }
    It 'detects a changed script or resource in the extracted package' {
        [IO.File]::AppendAllText("$target/lib/Engine.ps1",'# different')
        { Assert-PreviewPayload $installer $target '3.2.1' $entry } | Should -Throw '*Engine.ps1*'
    }
    It 'rejects a missing project license' {
        Remove-Item -LiteralPath "$target/mcctl-LICENSE.txt" -ErrorAction Stop
        { Assert-PreviewPayload $installer $target '3.2.1' $entry } | Should -Throw '*mcctl-LICENSE.txt*'
    }
    It 'compares the project license with the repository copy' {
        [IO.File]::WriteAllText("$target/mcctl-LICENSE.txt",'truncated')
        { Assert-PreviewPayload $installer $target '3.2.1' $entry } | Should -Throw 'Missing or modified*mcctl-LICENSE.txt*'
    }
    It 'rejects a missing component inventory' {
        Remove-Item -LiteralPath "$target/mcctl-components.txt" -ErrorAction Stop
        { Assert-PreviewPayload $installer $target '3.2.1' $entry } | Should -Throw '*mcctl-components.txt*'
    }
    It 'requires an intact Ubuntu provision script' {
        Remove-Item -LiteralPath "$target/wsl/provision.sh"
        { Assert-PreviewPayload $installer $target '3.2.1' $entry } | Should -Throw '*provision.sh*'
    }
    It 'requires the LAN control script in the installed runtime bundle' {
        Remove-Item -LiteralPath "$target/network.ps1"
        { Assert-PreviewPayload $installer $target '3.2.1' $entry } | Should -Throw '*network.ps1*'
    }
    It 'rejects unexpected bundled files' {
        [IO.File]::WriteAllText("$target/other.txt",'unexpected')
        { Assert-PreviewPayload $installer $target '3.2.1' $entry } | Should -Throw '*other.txt*'
    }
    It 'keeps the terminal-only <RelativePath> out of the NSIS package' -TestCases @(
        @{ RelativePath = 'tailscale.ps1' }
        @{ RelativePath = 'lib\Tailscale.ps1' }
        @{ RelativePath = 'startup.ps1' }
        @{ RelativePath = 'lib\BootToken.cs' }
    ) {
        param($RelativePath)
        Copy-Item -LiteralPath (Join-Path $installer $RelativePath) -Destination (Join-Path $target $RelativePath)
        { Assert-PreviewPayload $installer $target '3.2.1' $entry } | Should -Throw "Unexpected bundled file: $RelativePath"
    }
    It 'rejects an uninstaller outside the package directory' {
        $entry.UninstallString='"C:\other\uninstall.exe"'
        { Assert-PreviewPayload $installer $target '3.2.1' $entry } | Should -Throw '*Installed apps*'
    }
    It 'checks the version supplied to the wizard independently of registry metadata' {
        [IO.File]::WriteAllText("$target/version.txt",'3.1.0')
        { Assert-PreviewPayload $installer $target '3.2.1' $entry } | Should -Throw '*version.txt*'
    }
}
