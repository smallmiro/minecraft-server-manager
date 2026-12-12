BeforeAll {
    $installer = Split-Path $PSScriptRoot
    . "$installer/lib/Engine.ps1"
    . "$installer/steps/Windows.ps1"
    . "$installer/steps/Services.ps1"
    . "$installer/steps/Settings.ps1"
}

Describe 'WSL settings' {
    BeforeEach {
        $dir = Join-Path $TestDrive ([guid]::NewGuid())
        $ctx = New-InstallContext $dir $installer @{ McctlSpec = '3.2.1'; MemoryGB = 6 }
        $file = Join-Path $dir '.wslconfig'
    }

    It 'merges keys and restores the original bytes across repairs and a state reload' {
        $text = "# custom`r`n[WSL2]`r`n  memory = 3GB  # old`r`nprocessors=2`r`n[general]`r`nfoo=true"
        [IO.File]::WriteAllText($file, $text, [Text.Encoding]::UTF8)
        $original = (Get-FileHash $file).Hash
        Set-WslSettings $ctx $file
        $new = [IO.File]::ReadAllText($file)
        $new | Should -Match '(?m)^  memory = 6GB  # old'
        $new | Should -Match '(?m)^instanceIdleTimeout=-1'
        $new | Should -Match 'processors=2'
        $again = New-InstallContext $dir $installer @{}
        Set-WslSettings $again $file
        [IO.File]::ReadAllText($file) | Should -BeExactly $new
        Restore-WslSettings $again $file
        (Get-FileHash $file).Hash | Should -BeExactly $original
    }

    It 'removes only the temporary file it created and leaves memory alone by default' {
        $other = New-InstallContext (Join-Path $dir 'other') $installer @{ McctlSpec = '3.2.1' }
        Set-WslSettings $other $file
        [IO.File]::ReadAllText($file) | Should -Not -Match 'memory'
        Restore-WslSettings $other $file
        Test-Path $file | Should -BeFalse
    }

    It 'keeps later user edits and unrelated settings, including another added section' {
        [IO.File]::WriteAllText($file, "[wsl2]`nmemory=2GB`n# custom`n")
        Set-WslSettings $ctx $file
        $edited = [IO.File]::ReadAllText($file).Replace('memory=6GB','memory=8GB')
        [IO.File]::WriteAllText($file, $edited + "[experimental]`nsetting=true`n")
        Restore-WslSettings $ctx $file
        $restored = [IO.File]::ReadAllText($file)
        $restored | Should -Match 'memory=8GB'
        $restored | Should -Match '# custom'
        $restored | Should -Match 'setting=true'
        $restored | Should -Not -Match 'instanceIdleTimeout|\[general\]'
    }

    It 'rejects ambiguous settings without changing the file' {
        $text = "[general]`ninstanceIdleTimeout=9`ninstanceIdleTimeout=12`n"
        [IO.File]::WriteAllText($file,$text)
        { Set-WslSettings $ctx $file } | Should -Throw '*duplicate*'
        [IO.File]::ReadAllText($file) | Should -BeExactly $text
    }

    It 'refuses to override a different networking mode' {
        [IO.File]::WriteAllText($file, "[wsl2]`nnetworkingMode=mirrored`n")
        { Set-WslSettings $ctx $file } | Should -Throw '*NAT*'
    }

    It 'preserves a pre-existing empty file on removal' {
        [IO.File]::WriteAllText($file, '')
        Set-WslSettings $ctx $file
        Restore-WslSettings $ctx $file
        [IO.File]::ReadAllText($file) | Should -BeExactly ''
    }
}
