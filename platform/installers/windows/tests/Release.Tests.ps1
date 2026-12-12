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
