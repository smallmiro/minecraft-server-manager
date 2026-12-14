BeforeAll {
    $installer = Split-Path $PSScriptRoot -Parent
    . "$installer/lib/Engine.ps1"
    . "$installer/lib/Tailscale.ps1"
    . "$installer/mcctl-boot.ps1"
}

Describe 'Tailscale startup verification' {
    BeforeEach {
        $guest = @{ Directory=(Join-Path $TestDrive ([guid]::NewGuid().ToString('N'))) }
        [IO.Directory]::CreateDirectory($guest.Directory) | Out-Null
        Mock Get-BootContext { $guest }
        Mock Start-Sleep {}
    }

    It 'reports an enabled sidecar only after it comes online and configures Serve' {
        $script:checks = 0
        Mock Invoke-Linux {
            $ready = ++$script:checks -ge 2
            $status = @{ setUp=$true; container='running'; online=$ready; serveConfigured=$ready; authUrl='private-test-url' }
            [pscustomobject]@{ ExitCode=0; Output=($status | ConvertTo-Json -Compress) }
        }

        Write-BootTailscaleStatus @{}

        Get-Content "$($guest.Directory)/boot.log" -Raw | Should -Match 'Tailscale ready'
        Get-Content "$($guest.Directory)/boot.log" -Raw | Should -Not -Match 'private'
        Should -Invoke Invoke-Linux -Times 2 -Exactly -ParameterFilter { ($Command -join ' ') -eq 'mcctl tailscale status --json' }
    }

    It 'observes a stopped sidecar without starting it' {
        Mock Invoke-Linux {
            [pscustomobject]@{ ExitCode=0; Output='{"setUp":true,"container":"exited","online":false,"serveConfigured":false}' }
        }

        Write-BootTailscaleStatus @{}

        Get-Content "$($guest.Directory)/boot.log" -Raw | Should -Match 'Tailscale stopped'
        Should -Invoke Invoke-Linux -Times 1 -Exactly -ParameterFilter { ($Command -join ' ') -eq 'mcctl tailscale status --json' }
    }
}

Describe 'Windows Tailscale facade' {
    BeforeEach {
        $context = @{
            State = [pscustomobject]@{
                Distro = 'minecraft preview'
                DistroId = '{2692e052-63dd-4c83-a747-01a6669d9ac0}'
                Mode = 'existing'
                LinuxUser = 'player'
                LinuxRoot = '/srv/custom world'
            }
        }
        $owner = [pscustomobject]@{ Ready = $true; Distro = 'minecraft preview' }
        Mock Invoke-Linux { throw 'Unexpected guest account query.' }
        Mock Invoke-Linux { 'player:x:1001:1001::/home/player:/bin/bash' } -ParameterFilter {
            ($Command -join '|') -ceq '/usr/bin/getent|passwd|player' -and $User -ceq 'player'
        }
        Mock Invoke-Wsl { throw 'Unexpected redirected WSL invocation.' }
        Mock Start-Process { throw 'Unexpected interactive WSL invocation.' }
    }

    It 'returns the documented status for the saved account and custom data root without the enrollment URL' {
        Mock Invoke-Wsl {
            [pscustomobject]@{
                ExitCode = 0
                Output = '{"setUp":true,"container":"running","backendState":"NeedsLogin","node":"mcctl","dnsName":"mcctl.example.ts.net","tailnetIPv4":"100.64.0.5","consoleUrl":"https://mcctl.example.ts.net","httpsCertificates":true,"serveConfigured":false,"proxyProtocol":false,"proxyProtocolPending":false,"online":false,"authUrl":"https://login.tailscale.com/a/private-fixture","otherSetting":"sensitive-fixture"}'
            }
        } -ParameterFilter {
            ($Arguments -join '|') -ceq '--distribution|minecraft preview|--user|player|--cd|~|--exec|/usr/bin/env|MCCTL_ROOT=/srv/custom world|mcctl|tailscale|status|--json'
        }

        $json = Invoke-WindowsTailscale $context $owner -Action status -Json
        $status = $json | ConvertFrom-Json

        $status.setUp | Should -BeTrue
        $status.container | Should -BeExactly 'running'
        $status.backendState | Should -BeExactly 'NeedsLogin'
        $status.tailnetIPv4 | Should -BeExactly '100.64.0.5'
        $status.consoleUrl | Should -BeExactly 'https://mcctl.example.ts.net'
        $status.online | Should -BeFalse
        $json | Should -Not -Match 'authUrl|private-fixture|otherSetting|sensitive-fixture'
    }

    It 'uses the saved user home for the data root of an older dedicated install' {
        $context.State.Mode = 'new'
        $context.State.LinuxRoot = ''
        Mock Invoke-Linux { 'player:x:1001:1001::/home/custom home:/bin/bash' } -ParameterFilter {
            ($Command -join '|') -ceq '/usr/bin/getent|passwd|player' -and $User -ceq 'player'
        }
        Mock Invoke-Wsl {
            [pscustomobject]@{
                ExitCode = 0
                Output = '{"setUp":false,"container":"not_found","online":false}'
            }
        } -ParameterFilter {
            ($Arguments -join '|') -ceq '--distribution|minecraft preview|--user|player|--cd|~|--exec|/usr/bin/env|MCCTL_ROOT=/home/custom home/minecraft-servers|mcctl|tailscale|status|--json'
        }

        $status = Invoke-WindowsTailscale $context $owner -Action status -Json | ConvertFrom-Json

        $status.setUp | Should -BeFalse
        $status.container | Should -BeExactly 'not_found'
        $context.State.LinuxRoot | Should -BeExactly ''
    }

    It 'keeps the console attached for a guest <Action> without supplying a key' -TestCases @(
        @{ Action = 'setup' }
        @{ Action = 'start' }
    ) {
        param($Action)

        Mock Start-Process { [pscustomobject]@{ ExitCode = 0 } }
        $output = Invoke-WindowsTailscale $context $owner -Action $Action

        $output | Should -BeNullOrEmpty
        Should -Invoke Start-Process -Times 1 -Exactly -ParameterFilter {
            $FilePath -eq (Join-Path $env:SystemRoot 'System32/wsl.exe') -and
            $ArgumentList -ceq ('--distribution "minecraft preview" --user player --cd ~ --exec /usr/bin/env "MCCTL_ROOT=/srv/custom world" mcctl tailscale ' + $Action) -and
            $NoNewWindow -and $Wait -and $PassThru -and
            !$RedirectStandardInput -and !$RedirectStandardOutput -and !$RedirectStandardError
        }
        Should -Invoke Invoke-Wsl -Times 0 -Exactly
    }

    It 'stops only the guest sidecar and preserves the Windows installation state' {
        Mock Invoke-Wsl { [pscustomobject]@{ ExitCode = 0; Output = 'Tailscale sidecar stopped' } } -ParameterFilter {
            ($Arguments -join '|') -ceq '--distribution|minecraft preview|--user|player|--cd|~|--exec|/usr/bin/env|MCCTL_ROOT=/srv/custom world|mcctl|tailscale|stop'
        }
        $before = $context.State | ConvertTo-Json -Compress

        Invoke-WindowsTailscale $context $owner -Action stop | Should -BeExactly 'Tailscale sidecar stopped'

        ($context.State | ConvertTo-Json -Compress) | Should -BeExactly $before
        Should -Invoke Start-Process -Times 0 -Exactly
    }

    It 'declines guest access while the Windows installation is incomplete' {
        $owner.Ready = $false

        { Invoke-WindowsTailscale $context $owner -Action setup } | Should -Throw -ExpectedMessage '*finish*installation*'

        Should -Invoke Invoke-Linux -Times 0 -Exactly
        Should -Invoke Start-Process -Times 0 -Exactly
    }

    It 'declines a different registered distro before contacting the guest' {
        $owner.Distro = 'other distro'

        { Invoke-WindowsTailscale $context $owner -Action setup } | Should -Throw -ExpectedMessage '*different*distribution*'

        Should -Invoke Invoke-Linux -Times 0 -Exactly
        Should -Invoke Start-Process -Times 0 -Exactly
    }

    It 'declines a saved account that resolves to UID zero' {
        Mock Invoke-Linux { 'player:x:0:0::/root:/bin/bash' } -ParameterFilter {
            ($Command -join '|') -ceq '/usr/bin/getent|passwd|player' -and $User -ceq 'player'
        }

        { Invoke-WindowsTailscale $context $owner -Action setup } | Should -Throw -ExpectedMessage '*non-root*'

        Should -Invoke Invoke-Wsl -Times 0 -Exactly
        Should -Invoke Start-Process -Times 0 -Exactly
    }

    It 'declines a missing data root for a reused distro instead of acting on the default root' {
        $context.State.LinuxRoot = ''

        { Invoke-WindowsTailscale $context $owner -Action stop } | Should -Throw -ExpectedMessage '*data root*'

        Should -Invoke Invoke-Wsl -Times 0 -Exactly
    }

    It 'reports an invalid structured response without copying the raw guest output' {
        Mock Invoke-Wsl { [pscustomobject]@{ ExitCode = 0; Output = '{"setUp":"invalid","online":true,"secret":"fixture-private"}' } }

        $failure = try { Invoke-WindowsTailscale $context $owner -Action status -Json } catch { $_ }

        $failure.Exception.Message | Should -Match 'invalid status'
        $failure.Exception.Message | Should -Not -Match 'fixture-private'
    }

    It 'rejects <Field> when the guest returns a nested value' -TestCases @(
        @{ Field = 'consoleUrl'; Value = '{"unexpected":"fixture-private"}' }
        @{ Field = 'httpsCertificates'; Value = '["fixture-private"]' }
    ) {
        param($Field, $Value)
        Mock Invoke-Wsl {
            [pscustomobject]@{
                ExitCode = 0
                Output = '{"setUp":true,"container":"running","online":true,"' + $Field + '":' + $Value + '}'
            }
        }

        $failure = try { Invoke-WindowsTailscale $context $owner -Action status -Json } catch { $_ }

        $failure.Exception.Message | Should -Match 'invalid status'
        $failure.Exception.Message | Should -Not -Match 'fixture-private'
    }

    It 'reports optional setup failure without changing the core install state' {
        Mock Start-Process { [pscustomobject]@{ ExitCode = 1 } }
        $before = $context.State | ConvertTo-Json -Compress

        { Invoke-WindowsTailscale $context $owner -Action setup } | Should -Throw -ExpectedMessage '*Tailscale setup failed*1*'

        ($context.State | ConvertTo-Json -Compress) | Should -BeExactly $before
    }
}
