BeforeAll {
    . "$PSScriptRoot/../bootstrap/Launcher.ps1"
    $version = '3.2.1'
    $hash = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    $file = "mcctl-setup-$version.exe"
    $release = "https://github.com/smallmiro/minecraft-server-manager/releases/download/v$version"
}

Describe 'Windows release launcher' {
    BeforeEach {
        $script:paths = @()
        $script:binary = 'abc'
        $script:checksum = "$hash  $file`n"
        $script:signature = 'NotSigned'
        $script:product = 'mcctl'
        $script:approved = $true
        Mock Invoke-WebRequest {
            $script:paths += $Uri
            if ($Uri -eq "$release/SHA256SUMS") {
                [IO.File]::WriteAllText($OutFile,$script:checksum)
            } elseif ($Uri -eq "$release/$file") {
                [IO.File]::WriteAllText($OutFile,$script:binary)
            } else { throw "Unexpected URL $Uri" }
        }
        Mock Get-McctlSetupIdentity {
            @{ProductName=$script:product; ProductVersion=$version; FileVersion=$version; Status=$script:signature}
        }
        Mock Confirm-McctlPreview { $script:approved }
        Mock Start-Process {
            $script:launched = $FilePath
            if ([IO.File]::ReadAllText($FilePath) -cne 'abc') { throw 'Wrong bytes' }
            [pscustomobject]@{ExitCode=0}
        }
    }
    It 'starts only the verified release, waits and cleans up' {
        Invoke-McctlLauncher $version $hash
        $script:paths | Should -Be @("$release/SHA256SUMS","$release/$file")
        Should -Invoke Start-Process -Times 1 -Exactly -ParameterFilter { $Wait -and $PassThru -and !$Verb }
        Test-Path -LiteralPath $script:launched | Should -BeFalse
    }
    It 'rejects malformed version input before downloading' {
        { Invoke-McctlLauncher '../latest' $hash } | Should -Throw
        Should -Not -Invoke Invoke-WebRequest
    }
    It 'rejects a checksum for a different release even when the file digest matches' {
        $script:checksum = "$hash  mcctl-setup-3.2.2.exe`n"
        { Invoke-McctlLauncher $version $hash } | Should -Throw
        Should -Not -Invoke Start-Process
    }
    It 'rejects a changed executable before asking for permission' {
        $script:binary = 'tampered'
        { Invoke-McctlLauncher $version $hash } | Should -Throw
        Should -Not -Invoke Confirm-McctlPreview
        Should -Not -Invoke Start-Process
    }
    It 'stops on missing release files' {
        Mock Invoke-WebRequest { throw '404' }
        { Invoke-McctlLauncher $version $hash } | Should -Throw
        Should -Not -Invoke Start-Process
    }
    It 'stops on incorrect product metadata or an unexpected signature' {
        $script:product = 'unrelated'
        { Invoke-McctlLauncher $version $hash } | Should -Throw
        $script:product = 'mcctl'
        $script:signature = 'HashMismatch'
        { Invoke-McctlLauncher $version $hash } | Should -Throw
        Should -Not -Invoke Start-Process
    }
    It 'leaves the computer unchanged when the user declines the unsigned preview' {
        $script:approved = $false
        Invoke-McctlLauncher $version $hash
        Should -Invoke Confirm-McctlPreview -Times 1 -Exactly
        Should -Not -Invoke Start-Process
    }
    It 'reports an installer failure and cleans up' {
        Mock Start-Process { $script:launched=$FilePath; [pscustomobject]@{ExitCode=2} }
        { Invoke-McctlLauncher $version $hash } | Should -Throw '*2*'
        Test-Path -LiteralPath $script:launched | Should -BeFalse
    }
    It 'lets the wizard handle cancellation and reboot requests (<Code>)' -TestCases @(
        @{ Code = 1223 }, @{ Code = 3010 }
    ) {
        param($Code)
        $script:exitCode = $Code
        Mock Start-Process { [pscustomobject]@{ExitCode=$script:exitCode} }
        { Invoke-McctlLauncher $version $hash } | Should -Not -Throw
        Should -Invoke Start-Process -Times 1 -Exactly
    }
}
