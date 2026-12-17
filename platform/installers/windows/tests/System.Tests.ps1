BeforeAll {
    $installer = Split-Path $PSScriptRoot
    . "$installer/lib/Engine.ps1"
    . "$installer/steps/Windows.ps1"
    . "$installer/steps/Services.ps1"
    . "$installer/steps/Settings.ps1"
}

Describe 'Legacy console status during repair' {
    BeforeEach {
        $ctx = @{State=@{ DistroId='{installed}'; LinuxUser='alex' }}
        $json = '{"healthy":true,"console":{"status":"online","url":"http://localhost:5000"}}'
        # The 3.3.1 CLI prints a yellow box unless NO_COLOR is set.
        $lines = @(
            [regex]::Unescape('\u250c' + ('\u2500' * 41) + '\u2510')
            [regex]::Unescape('\u2502                                         \u2502')
            [regex]::Unescape('\u2502  Update available: 3.3.1 \u2192 3.4.0        \u2502')
            [regex]::Unescape('\u2502  Run: npm i -g @minecraft-docker/mcctl  \u2502')
            [regex]::Unescape('\u2502                                         \u2502')
            [regex]::Unescape('\u2514' + ('\u2500' * 41) + '\u2518')
        )
        $response = [pscustomobject]@{ExitCode=0; Output=$json}
        Mock Invoke-Linux { $response }
    }

    It 'accepts clean JSON and both forms of the exact old CLI notice' {
        Test-ManagedListener $ctx 5000 | Should -BeTrue
        $response.Output = ($lines -join "`n") + "`n`n$json"
        Test-ManagedListener $ctx 5000 | Should -BeTrue
        $colored = $lines | ForEach-Object { "$([char]27)[33m$_$([char]27)[0m" }
        $response.Output = "`r`n" + ($colored -join "`r`n") + "`r`n`r`n$json"
        Test-ManagedListener $ctx 5000 | Should -BeTrue
    }

    It 'allows repair of a stopped API when the same guest still owns the online console' {
        $response.ExitCode = 1
        $response.Output = $json.Replace('true','false')
        Test-ManagedListener $ctx 5000 | Should -BeTrue
        (Get-ServiceReport $ctx).healthy | Should -BeFalse
    }

    It 'does not combine ownership claims from multiple services or coerce malformed values' {
        foreach ($bad in @(
            '{"healthy":true,"console":[{"status":"online","url":"http://localhost:5002"},{"status":"offline","url":"http://localhost:5000"}]}'
            $json.Replace('"online"','["online"]')
            $json.Replace('true','"true"')
            $json.Replace('"http://localhost:5000"','["http://localhost:5000"]')
        )) {
            $response.Output = $bad
            Test-ManagedListener $ctx 5000 | Should -BeFalse
        }
    }

    It 'rejects extra output, wrong targets and malformed or failed reports' {
        $notice = ($lines -join "`n") + "`n`n"
        foreach ($bad in @("warning`n$json", "$notice$json extra", "$notice{", "[$json]",
                           ($notice.Replace('mcctl','other') + $json), $json.Replace('5000','5002'))) {
            $response.Output = $bad
            Test-ManagedListener $ctx 5000 | Should -BeFalse
        }
        $response.Output = $json
        $response.ExitCode = 1
        Test-ManagedListener $ctx 5000 | Should -BeFalse
    }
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

Describe 'Private LAN and forwarding ownership' {
    BeforeAll { . "$installer/steps/Network.ps1" }
    BeforeEach {
        $owner = [pscustomobject]@{ HostIp='192.168.10.15'; Id=[guid]::NewGuid().ToString(); PublicNetwork=$false; Ports=@(); Rules=@() }
        Mock Save-MachineState {}
        Mock Get-ForwardTarget { $null }
        Mock Invoke-PortProxy {}
        Mock Get-NetTCPConnection { @() }
        Mock Get-NetFirewallRule { $null }
        Mock New-NetFirewallRule {}
        Mock Remove-NetFirewallRule {}
    }

    It 'derives the WSL source from the route and rejects malformed addresses' {
        Get-RouteSource '1.0.0.0 via 172.20.0.1 dev eth0 src 172.20.0.8 uid 1001' | Should -Be '172.20.0.8'
        { Get-RouteSource 'dev docker0 src 10.0.0.999' } | Should -Throw
        { Get-RouteSource 'src 127.0.0.1' } | Should -Throw
    }
    It 'remembers each LAN option independently through repair and resume' {
        $directory = Join-Path $TestDrive ([guid]::NewGuid())
        $ctx = New-InstallContext $directory $installer @{ McctlSpec = '3.2.1'; LanConsole = 'Disabled' }
        $ctx.State.DisableLanConsole | Should -BeTrue
        $ctx.State.DisableLanMinecraft | Should -BeFalse
        Save-InstallState $ctx
        $repaired = New-InstallContext $directory $installer @{ Resume = $true; LanMinecraft = 'Disabled' }
        $repaired.State.DisableLanConsole | Should -BeTrue
        $repaired.State.DisableLanMinecraft | Should -BeTrue
        Save-InstallState $repaired
        $enabled = New-InstallContext $directory $installer @{ LanConsole = 'Enabled' }
        $enabled.State.DisableLanConsole | Should -BeFalse
        $enabled.State.DisableLanMinecraft | Should -BeTrue
    }
    It 'restricts the refresh target to the active WSL NAT subnet' {
        Mock Get-NetIPAddress { [pscustomobject]@{ InterfaceAlias='vEthernet (WSL (Hyper-V firewall))'; IPAddress='172.27.96.1'; PrefixLength=20 } }
        Test-WslNatPeer '172.27.102.69' | Should -BeTrue
        Test-WslNatPeer '172.27.96.1' | Should -BeFalse
        Test-WslNatPeer '172.27.1.2' | Should -BeFalse
        Test-WslNatPeer '192.168.10.15' | Should -BeFalse
    }
    It 'opens only the two Private ports and leaves API loopback alone' {
        Set-McctlFirewall $owner
        Should -Invoke New-NetFirewallRule -Times 2 -Exactly
        Should -Invoke New-NetFirewallRule -Times 1 -Exactly -ParameterFilter {
            $Name -eq 'mcctl-router' -and $LocalPort -eq 25565 -and $Profile -eq 'Private' -and $Direction -eq 'Inbound'
        }
        Should -Invoke New-NetFirewallRule -Times 1 -Exactly -ParameterFilter {
            $Name -eq 'mcctl-console' -and $LocalPort -eq 5000 -and $Profile -eq 'Private' -and $LocalAddress -eq '192.168.10.15'
        }
    }
    It 'refuses a pre-existing rule and never adopts it' {
        Mock Get-NetFirewallRule { [pscustomobject]@{ Description='other app' } }
        { Set-McctlFirewall $owner } | Should -Throw '*already*'
        $owner.Rules.Count | Should -Be 0
    }
    It 'opens Minecraft without creating a console rule or forwarding its port' {
        $owner | Add-Member NoteProperty DisableLanConsole $true
        Set-McctlFirewall $owner
        Set-McctlForward $owner '172.27.102.69'
        Should -Invoke New-NetFirewallRule -Times 1 -Exactly -ParameterFilter { $LocalPort -eq 25565 }
        Should -Invoke New-NetFirewallRule -Times 0 -ParameterFilter { $LocalPort -eq 5000 }
        Should -Invoke Invoke-PortProxy -Times 1 -Exactly -ParameterFilter { $Operation -eq 'add' -and $Port -eq 25565 }
        Should -Invoke Invoke-PortProxy -Times 0 -ParameterFilter { $Port -eq 5000 }
    }
    It 'removes only the disabled Minecraft port and owned firewall rule without altering the console' {
        $owner.Id = 'owned-installation'
        $owner | Add-Member NoteProperty DisableLanMinecraft $true
        $owner.Rules = @('mcctl-router')
        $owner.Ports = @(
            [pscustomobject]@{ Port=5000; Destination='172.27.102.69' },
            [pscustomobject]@{ Port=25565; Destination='172.27.102.69' }
        )
        Mock Get-ForwardTarget { "172.27.102.69/$Port" } -ParameterFilter { $Address -eq '192.168.10.15' }
        Mock Get-NetFirewallRule { [pscustomobject]@{ Description='owned-installation' } } -ParameterFilter { $Name -eq 'mcctl-router' }
        Mock Get-NetTCPConnection { [pscustomobject]@{ LocalPort=5000 } } -ParameterFilter { $LocalPort -eq 5000 }
        Set-McctlFirewall $owner
        Set-McctlForward $owner '172.27.102.69'
        Should -Invoke Remove-NetFirewallRule -Times 1 -Exactly -ParameterFilter { $Name -eq 'mcctl-router' }
        Should -Invoke New-NetFirewallRule -Times 0 -ParameterFilter { $LocalPort -eq 25565 }
        Should -Invoke Invoke-PortProxy -Times 1 -Exactly -ParameterFilter { $Operation -eq 'delete' -and $Port -eq 25565 }
        Should -Invoke Invoke-PortProxy -Times 0 -ParameterFilter { $Port -eq 5000 }
        @($owner.Ports.Port) | Should -Be @(5000)
        @($owner.Rules) | Should -Be @('mcctl-console')
    }
    It 'leaves foreign console listeners and firewall rules in place when console LAN access is disabled' {
        $owner | Add-Member NoteProperty DisableLanConsole $true
        $owner.Rules = @('mcctl-console')
        $owner.Ports = @([pscustomobject]@{ Port=5000; Destination='172.27.102.69' })
        Mock Get-ForwardTarget { '10.0.0.5/5000' } -ParameterFilter { $Address -eq '192.168.10.15' -and $Port -eq 5000 }
        Mock Get-NetFirewallRule { [pscustomobject]@{ Description='other app' } } -ParameterFilter { $Name -eq 'mcctl-console' }
        Set-McctlFirewall $owner
        Set-McctlForward $owner '172.27.102.69'
        Should -Invoke Remove-NetFirewallRule -Times 0
        Should -Invoke Invoke-PortProxy -Times 0 -ParameterFilter { $Port -eq 5000 }
        $owner.Ports.Port | Should -Be 25565
        $owner.Rules | Should -Be 'mcctl-router'
    }
    It 'preflights both ports before changing either' {
        Mock Get-ForwardTarget { '10.0.0.5/25565' } -ParameterFilter { $Port -eq 25565 }
        { Set-McctlForward $owner '172.27.102.69' } | Should -Throw '*25565*'
        Should -Invoke Invoke-PortProxy -Times 0
    }
    It 'recreates a saved LAN mapping only when the owned listener is missing' {
        $owner.Ports = @(
            [pscustomobject]@{ Port=5000; Destination='172.27.102.69' },
            [pscustomobject]@{ Port=25565; Destination='172.27.102.69' }
        )
        Mock Get-ForwardTarget { "172.27.102.69/$Port" } -ParameterFilter { $Address -eq '192.168.10.15' }
        Mock Get-NetTCPConnection { [pscustomobject]@{ LocalPort=25565 } } -ParameterFilter { $LocalPort -eq 25565 }
        Set-McctlForward $owner '172.27.102.69'
        Should -Invoke Invoke-PortProxy -Times 1 -Exactly -ParameterFilter { $Operation -eq 'delete' -and $Port -eq 5000 }
        Should -Invoke Invoke-PortProxy -Times 1 -Exactly -ParameterFilter { $Operation -eq 'add' -and $Port -eq 5000 -and $Destination -eq '172.27.102.69' }
        Should -Invoke Invoke-PortProxy -Times 0 -ParameterFilter { $Operation -eq 'set' }
        Should -Invoke Invoke-PortProxy -Times 0 -ParameterFilter { $Port -eq 25565 }
    }
    It 'restores the previous recorded mapping if recreating its listener fails' {
        $owner.Ports = @([pscustomobject]@{ Port=5000; Destination='172.27.102.69' })
        $script:forwardTarget = '172.27.102.69/5000'
        Mock Get-ForwardTarget { $script:forwardTarget } -ParameterFilter { $Address -eq '192.168.10.15' }
        Mock Invoke-PortProxy {
            if ($Operation -eq 'delete') { $script:forwardTarget = $null; return }
            if ($Destination -eq '172.27.102.70') { throw 'Cannot create the new binding.' }
            $script:forwardTarget = "$Destination/$Port"
        }
        { Set-McctlForward $owner '172.27.102.70' -Ports @(5000) } | Should -Throw '*new binding*'
        $script:forwardTarget | Should -BeExactly '172.27.102.69/5000'
        $owner.Ports[0].Destination | Should -BeExactly '172.27.102.69'
        Should -Invoke Invoke-PortProxy -Times 1 -Exactly -ParameterFilter { $Operation -eq 'add' -and $Destination -eq '172.27.102.69' }
    }
    It 'keeps an interrupted owned destination verifiable if the next refresh rolls back' {
        $owner.Ports = @([pscustomobject]@{ Port=5000; Destination='172.27.102.69'; Pending='172.27.102.70' })
        $script:forwardTarget = '172.27.102.70/5000'
        Mock Get-ForwardTarget { $script:forwardTarget } -ParameterFilter { $Address -eq '192.168.10.15' }
        Mock Invoke-PortProxy {
            if ($Operation -eq 'delete') { $script:forwardTarget = $null; return }
            if ($Destination -eq '172.27.102.71') { throw 'Cannot create the next binding.' }
            $script:forwardTarget = "$Destination/$Port"
        }
        { Set-McctlForward $owner '172.27.102.71' -Ports @(5000) } | Should -Throw '*next binding*'
        $script:forwardTarget | Should -BeExactly '172.27.102.70/5000'
        $owner.Ports[0].Destination | Should -BeExactly '172.27.102.70'
        $owner.Ports[0].Pending | Should -BeExactly '172.27.102.71'
        Test-RecordedTarget $owner.Ports[0] $script:forwardTarget | Should -BeTrue
    }
    It 'uses the LAN address, refreshes changed targets and never touches a replacement on removal' {
        Set-McctlForward $owner '172.27.102.69'
        Should -Invoke Invoke-PortProxy -Times 2 -Exactly -ParameterFilter { $Operation -eq 'add' -and $Address -eq '192.168.10.15' -and $Port -in 5000,25565 }
        Mock Get-ForwardTarget { "172.27.102.69/$Port" } -ParameterFilter { $Address -ne '0.0.0.0' }
        Mock Get-NetTCPConnection { [pscustomobject]@{ LocalPort=$LocalPort } }
        Set-McctlForward $owner '172.27.102.69'
        Should -Invoke Invoke-PortProxy -Times 2 -Exactly
        Set-McctlForward $owner '172.27.102.70'
        Should -Invoke Invoke-PortProxy -Times 2 -Exactly -ParameterFilter { $Operation -eq 'set' -and $Destination -eq '172.27.102.70' }
        Mock Get-ForwardTarget { '172.27.102.70/5000' } -ParameterFilter { $Port -eq 5000 }
        Remove-McctlForward $owner
        Should -Invoke Invoke-PortProxy -Times 1 -Exactly -ParameterFilter { $Operation -eq 'delete' -and $Port -eq 5000 }
        Should -Invoke Invoke-PortProxy -Times 0 -ParameterFilter { $Operation -eq 'delete' -and $Port -eq 25565 }
    }
}

Describe 'AC sleep and hibernation' {
    BeforeAll {
        . "$installer/steps/Network.ps1"
        . "$installer/steps/Power.ps1"
    }
    BeforeEach {
        $owner = [pscustomobject]@{ KeepAwake=$false; Power=$null }
        Mock Save-MachineState {}
        Mock Get-ActivePowerScheme { '381b4222-f694-41f0-9685-ff5bb260df2e' }
        Mock Get-AcTimeout { 1801 }
        Mock Set-AcTimeout {}
        Mock Update-ActivePowerScheme {}
    }
    It 'does not alter default power settings' {
        Set-McctlPower $owner
        Should -Invoke Set-AcTimeout -Times 0
        Should -Invoke Get-ActivePowerScheme -Times 0
    }
    It 'stores AC seconds once and restores only unchanged installer settings' {
        $owner.KeepAwake = $true
        Set-McctlPower $owner
        $owner.Power.STANDBYIDLE | Should -Be 1801
        Should -Invoke Set-AcTimeout -Times 2 -Exactly -ParameterFilter { $Seconds -eq 0 }
        Mock Get-AcTimeout { 0 }
        Set-McctlPower $owner
        Mock Get-AcTimeout { 600 } -ParameterFilter { $Name -eq 'HIBERNATEIDLE' }
        Restore-McctlPower $owner
        Should -Invoke Set-AcTimeout -Times 1 -Exactly -ParameterFilter { $Seconds -eq 1801 -and $Name -eq 'STANDBYIDLE' }
        Should -Invoke Set-AcTimeout -Times 0 -ParameterFilter { $Seconds -eq 1801 -and $Name -eq 'HIBERNATEIDLE' }
    }
    It 'parses localized output using the AC and DC indices at the end' {
        ConvertFrom-AcTimeout @('maximum: 0xffffffff','AC: 0x00000708','DC: 0x00000005') | Should -Be 1800
        { ConvertFrom-AcTimeout @('invalid') } | Should -Throw
    }
}

Describe 'Login startup' {
    BeforeAll {
        . "$installer/steps/Network.ps1"
        . "$installer/steps/Startup.ps1"
    }
    BeforeEach {
        $owner = [pscustomobject]@{ Id=[guid]::NewGuid().ToString(); Sid='S-1-5-21-1234'; Tasks=@() }
        Mock Save-MachineState {}
        Mock Register-LoginJob {}
        Mock Unregister-ScheduledTask {}
        Mock Get-ScheduledTask { $null }
    }
    It 'runs WSL with a limited interactive token and separates forwarding' {
        Set-McctlStartup $owner
        $owner.Tasks.Count | Should -Be 2
        Should -Invoke Register-LoginJob -Times 1 -Exactly -ParameterFilter { $Name -eq 'mcctl-boot' -and !$Forward }
        Should -Invoke Register-LoginJob -Times 1 -Exactly -ParameterFilter { $Name -eq 'mcctl-forward' -and $Forward }
    }
    It 'refuses an existing task and preserves a replacement task' {
        Mock Get-ScheduledTask { [pscustomobject]@{ Description='not ours' } }
        { Set-McctlStartup $owner } | Should -Throw '*already*'
        $owner.Tasks = @('mcctl-boot')
        Remove-McctlStartup $owner
        Should -Invoke Unregister-ScheduledTask -Times 0
    }
    It 'quiesces only an owned running legacy forwarding task before updating its script' {
        $owner.Id = 'legacy-owned'
        $owner.Tasks = @('mcctl-forward')
        $file = Join-Path $TestDrive 'mcctl-boot.ps1'
        [IO.File]::WriteAllText($file, '# previous forwarding runner')
        Mock Get-BootDirectory { $TestDrive }
        $script:legacyRunning = $true
        Mock Get-ScheduledTask {
            $state = if ($script:legacyRunning) { 'Running' } else { 'Ready' }
            [pscustomobject]@{ Description='legacy-owned'; State=$state }
        }
        Mock Stop-ScheduledTask { $script:legacyRunning = $false }
        Stop-LegacyMcctlForward $owner $installer
        Should -Invoke Stop-ScheduledTask -Times 1 -Exactly -ParameterFilter { $TaskName -eq 'mcctl-forward' }
        Mock Get-ScheduledTask { [pscustomobject]@{ Description='someone else'; State='Running' } }
        Stop-LegacyMcctlForward $owner $installer
        Should -Invoke Stop-ScheduledTask -Times 1 -Exactly
    }
}

Describe 'Logon orchestration' {
    BeforeAll {
        . "$installer/steps/Network.ps1"
        . "$installer/mcctl-boot.ps1"
    }
    BeforeEach {
        $owner = [pscustomobject]@{ Id=[guid]::NewGuid().ToString(); Distro='mcctl'; DistroId='{test}'; HostIp='192.168.10.15' }
        Mock Find-Distribution { [pscustomobject]@{ Id='{test}' } }
        Mock Invoke-Wsl { [pscustomobject]@{ Output='1.0.0.0 via 172.27.96.1 dev eth0 src 172.27.102.69 uid 1001' } }
        Mock Publish-BootAddress {}
        Mock Test-BootConsole { $true }
        Mock Read-BootAddress { '172.27.102.69' }
        Mock Test-WslNatPeer { $true }
        Mock Set-McctlForward {}
        Mock Get-NetIPAddress { [pscustomobject]@{ IPAddress=$IPAddress } }
        Mock Get-NetTCPConnection { [pscustomobject]@{ LocalPort=$LocalPort } }
        Mock Get-MachineState { $owner }
        Mock Invoke-McctlMachineLock { & $LockedAction }
        Mock Start-Sleep {}
        Mock Write-BootTailscaleStatus {}
    }
    It 'starts the registered distribution, publishes its route and waits for the console' {
        Invoke-BootSession $owner
        Should -Invoke Invoke-Wsl -ParameterFilter { $Arguments -contains 'mcctl' -and $Arguments -contains 'route' } -Times 1
        Should -Invoke Publish-BootAddress -ParameterFilter { $Address -eq '172.27.102.69' } -Times 1
        Should -Invoke Write-BootTailscaleStatus -Times 1
        Should -Invoke Test-BootConsole -Times 1
        Should -Invoke Set-McctlForward -Times 0
    }
    It 'starts unhealthy console services before publishing a route' {
        Mock Test-BootConsole { $false }
        Mock Start-BootServices {}
        { Invoke-BootSession $owner } | Should -Throw '*ready*'
        Should -Invoke Start-BootServices -Times 1 -Exactly
        Should -Invoke Publish-BootAddress -Times 0
        Should -Invoke Write-BootTailscaleStatus -Times 0
    }
    It 'starts a stopped Docker service in the guest before recovering the router' {
        $guest = @{ State = [pscustomobject]@{ LinuxUser='builder' } }
        $script:dockerStarted = $false
        Mock Get-BootContext { $guest }
        Mock Invoke-Linux {
            if ($Command -contains 'is-active') { return [pscustomobject]@{ ExitCode=3 } }
            if ($Command -contains 'systemctl' -and $Command -contains 'start') {
                $script:dockerStarted = $true
            }
            if ($Command -contains 'router' -and !$script:dockerStarted) { throw 'Docker was not started first.' }
        }
        Mock Test-Router { $false }
        Mock Get-ServiceReport { @{ healthy=$true } }
        Start-BootServices $owner
        Should -Invoke Invoke-Linux -Times 1 -Exactly -ParameterFilter {
            $User -eq 'root' -and ($Command -join ' ') -eq 'systemctl start docker'
        }
        Should -Invoke Invoke-Linux -Times 1 -Exactly -ParameterFilter { $Command -contains 'router' }
    }
    It 'does not touch a different registration with the old name' {
        $owner.DistroId='{other}'
        { Invoke-BootSession $owner } | Should -Throw '*registration*'
        Should -Invoke Invoke-Wsl -Times 0
    }
    It 'refreshes forwarding with settings reloaded inside the machine lock' {
        $owner | Add-Member NoteProperty DisableLanMinecraft $false
        Mock Get-MachineState {
            [pscustomobject]@{ Id=$owner.Id; DistroId=$owner.DistroId; HostIp=$owner.HostIp; DisableLanMinecraft=$true }
        }
        Invoke-BootForward $owner
        Should -Invoke Invoke-McctlMachineLock -Times 1 -Exactly
        Should -Invoke Set-McctlForward -Times 1 -Exactly -ParameterFilter { $Owner.DisableLanMinecraft }
    }
    It 'does not apply an older guest address after receiving a new signal while waiting' {
        $script:insideMachineLock = $false
        Mock Invoke-McctlMachineLock { $script:insideMachineLock = $true; & $LockedAction }
        Mock Read-BootAddress { if ($script:insideMachineLock) { '172.27.102.70' } else { '172.27.102.69' } }
        Invoke-BootForward $owner
        Should -Invoke Set-McctlForward -Times 1 -Exactly -ParameterFilter { $Destination -eq '172.27.102.70' }
        Should -Invoke Set-McctlForward -Times 0 -ParameterFilter { $Destination -eq '172.27.102.69' }
    }
    It 'updates forwarding without invoking WSL in the elevated job' {
        Invoke-BootForward $owner
        Should -Invoke Set-McctlForward -ParameterFilter { $Destination -eq '172.27.102.69' } -Times 1
        Should -Invoke Invoke-Wsl -Times 0
    }
    It 'waits for the LAN listener before completing the elevated boot task' {
        $owner | Add-Member NoteProperty DisableLanMinecraft $true
        $script:attempts = 0
        Mock Set-McctlForward { $script:attempts++ }
        Mock Get-NetTCPConnection {
            if ($script:attempts -ge 2) { [pscustomobject]@{ LocalPort=5000 } }
        }
        Invoke-BootForward $owner -Attempts 2
        Should -Invoke Set-McctlForward -Times 2 -Exactly
        Should -Invoke Start-Sleep -Times 1 -Exactly
        Should -Invoke Invoke-Wsl -Times 0
    }
    It 'does not bind forwarding until the configured LAN address is assigned' {
        $script:lanAddressChecks = 0
        Mock Get-NetIPAddress {
            if (++$script:lanAddressChecks -ge 2) { [pscustomobject]@{ IPAddress=$IPAddress } }
        } -ParameterFilter { $IPAddress -eq '192.168.10.15' }
        Invoke-BootForward $owner -Attempts 2
        Should -Invoke Set-McctlForward -Times 1 -Exactly
        Should -Invoke Start-Sleep -Times 1 -Exactly
    }
    It 'refuses to forward an unverified target' {
        Mock Test-WslNatPeer { $false }
        { Invoke-BootForward $owner -Attempts 2 } | Should -Throw '*NAT*'
        Should -Invoke Set-McctlForward -Times 0
    }
}

Describe 'Manual Windows runtime and LAN control' {
    BeforeAll {
        . "$installer/steps/Network.ps1"
        . "$installer/steps/Integration.ps1"
        . "$installer/mcctl-boot.ps1"
        . "$installer/lib/Runtime.ps1"
    }
    BeforeEach {
        $ctx = New-InstallContext (Join-Path $TestDrive ([guid]::NewGuid())) $installer @{
            McctlSpec = '3.2.1'; HostIp = '192.168.10.15'; NoAutoStart = $true
        }
        $ctx.State.Integration = [pscustomobject]@{ Id = 'managed' }
        $ctx.State.DistroId = '{test}'
        $owner = [pscustomobject]@{
            Id='managed'; DistroId='{test}'; HostIp='192.168.10.15'; Ready=$true
            Sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
        }
        Mock Get-MachineState { $owner }
        Mock Find-Distribution { [pscustomobject]@{ Id='{test}'; Version=2 } }
        Mock Invoke-BootSession {}
        Mock Get-GuestAddress { '172.27.102.70' }
        Mock Publish-BootAddress {}
        Mock Test-McctlLanResources { $true }
        Mock Invoke-SystemBatch { 0 }
        Mock Start-Process {}
    }
    It 'opens the dashboard after service startup without requiring a scheduled task or unnecessary UAC' {
        Start-WindowsMcctl $ctx -Open
        Should -Invoke Invoke-BootSession -Times 1
        Should -Invoke Invoke-SystemBatch -Times 0
        Should -Invoke Start-Process -Times 1 -ParameterFilter { $FilePath -eq 'http://localhost:5000' }
    }
    It 'refreshes a stale WSL destination through the network-only elevation path' {
        Mock Test-McctlLanResources { $false }
        Start-WindowsMcctl $ctx
        Should -Invoke Invoke-SystemBatch -Times 1 -Exactly -ParameterFilter { $Action -eq 'Network' -and $Address -eq '172.27.102.70' }
        Should -Invoke Start-Process -Times 0
    }
    It 'never opens the browser before the service responds' {
        Mock Invoke-BootSession { throw 'Console did not become ready.' }
        { Start-WindowsMcctl $ctx -Open } | Should -Throw '*ready*'
        Should -Invoke Start-Process -Times 0
        Should -Invoke Invoke-SystemBatch -Times 0
    }
    It 'reports network status without launching WSL or requesting elevation' {
        $result = Get-WindowsLanStatus $ctx
        $result.HostIp | Should -Be '192.168.10.15'
        $result.Services.Port | Should -Be @(5000,25565)
        Should -Invoke Invoke-BootSession -Times 0
        Should -Invoke Get-GuestAddress -Times 0
        Should -Invoke Invoke-SystemBatch -Times 0
    }
    It 'does not apply network changes to another live registration using the same name' {
        Mock Find-Distribution { [pscustomobject]@{ Id='{replaced}'; Version=2 } }
        { Get-WindowsRuntimeOwner $ctx } | Should -Throw '*registration*'
        Should -Invoke Get-GuestAddress -Times 0
    }
    It 'closes only the selected LAN service without waking WSL for a destination' {
        $ctx.State.DisableLanConsole = $true
        Update-WindowsLan $ctx $owner -Ports @(5000)
        Should -Invoke Get-GuestAddress -Times 0
        Should -Invoke Invoke-SystemBatch -Times 1 -Exactly -ParameterFilter {
            $Action -eq 'Network' -and !$Address -and $Ports.Count -eq 1 -and $Ports[0] -eq 5000
        }
    }
    It 'reports a pending closure when an owned rule or proxy is still present' {
        Mock Get-MachineState {
            [pscustomobject]@{
                Id='managed'; DistroId='{test}'; HostIp='192.168.10.15'; Ready=$true
                Sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
                DisableLanConsole=$true; Rules=@('mcctl-console')
                Ports=@([pscustomobject]@{ Port=5000; Destination='172.27.102.69' })
            }
        }
        Mock Get-NetFirewallRule { [pscustomobject]@{ Description='managed' } } -ParameterFilter { $Name -eq 'mcctl-console' }
        Mock Get-ForwardTarget { '172.27.102.69/5000' } -ParameterFilter { $Port -eq 5000 }
        $console = (Get-WindowsLanStatus $ctx).Services | Where-Object Port -eq 5000
        $console.Enabled | Should -BeFalse
        $console.Pending | Should -BeTrue
    }
}

Describe 'Installation and repair' {
    BeforeAll {
        . "$installer/steps/Network.ps1"
        . "$installer/steps/Integration.ps1"
    }
    BeforeEach {
        $ctx = New-InstallContext (Join-Path $TestDrive ([guid]::NewGuid())) $installer @{ McctlSpec = '3.2.1' }
        $ctx.State.HostIp = '192.168.10.15'
        $ctx.State.DistroId = [guid]::NewGuid().ToString('B')
        Mock Get-MachineState { $null }
        Mock Get-GuestAddress { '172.27.102.69' }
        Mock Invoke-SystemBatch { 0 }
        Mock Set-WslSettings {}
        Mock Test-SystemResources { $true }
    }
    It 'allows the LAN listener time to bind after changing Windows forwarding' {
        $script:lanChecks = 0
        Mock Test-McctlLanResources { (++$script:lanChecks -eq 2) }
        Mock Start-Sleep {}
        Wait-McctlLanResources @{} '172.27.102.69' -Ports @(5000) | Should -BeTrue
        Should -Invoke Test-McctlLanResources -Times 2 -Exactly -ParameterFilter { $Ports -eq 5000 }
        Should -Invoke Start-Sleep -Times 1 -Exactly
    }
    It 'keeps a repair token after a failed batch and never checkpoints success' {
        Mock Invoke-SystemBatch { 1 }
        { Install-McctlIntegration $ctx } | Should -Throw '*integration*'
        $ctx.State.Integration.Id | Should -Not -BeNullOrEmpty
        $ctx.State.Completed | Should -Not -Contain 'System'
        (New-InstallContext $ctx.Directory $installer @{}).State.Integration.Id | Should -Be $ctx.State.Integration.Id
    }
    It 'preserves prior power values and skips a second batch on a healthy repair' {
        Mock Get-MachineState {
            if ($ctx.State.Integration) {
                [pscustomobject]@{ Id=$ctx.State.Integration.Id; DistroId=$ctx.State.DistroId; Ready=$true; Power=@{ STANDBYIDLE=901 } }
            }
        }
        Install-McctlIntegration $ctx
        $ctx.State.Integration.Power.STANDBYIDLE | Should -Be 901
        Test-McctlIntegration $ctx | Should -BeTrue
        Should -Invoke Invoke-SystemBatch -Times 1 -Exactly
        Mock Test-SystemResources { $false }
        Test-McctlIntegration $ctx | Should -BeFalse
    }
    It 'rejects a different install with the same ports' {
        Mock Get-MachineState { [pscustomobject]@{ Id='other' } }
        { Install-McctlIntegration $ctx } | Should -Throw '*another*'
        Should -Invoke Invoke-SystemBatch -Times 0
    }
    It 'allows a managed portproxy in preflight only on its recorded listener' {
        $ctx.State.Integration = [pscustomobject]@{Id='current'}
        Mock Get-MachineState { [pscustomobject]@{ Id='current'; HostIp='192.168.10.15'; Ports=@(@{Port=5000;Destination='172.27.102.69'}) } }
        Mock Get-ForwardTarget { '172.27.102.69/5000' }
        Test-ManagedProxy $ctx '192.168.10.15' 5000 | Should -BeTrue
        Test-ManagedProxy $ctx '0.0.0.0' 5000 | Should -BeFalse
        Test-ManagedProxy $ctx '192.168.10.15' 25565 | Should -BeFalse
        Mock Get-ForwardTarget { '172.27.100.79/5000' }
        Test-ManagedProxy $ctx '192.168.10.15' 5000 | Should -BeFalse
    }
}

Describe 'Data-safe removal' {
    BeforeAll {
        . "$installer/steps/Network.ps1"
        . "$installer/steps/Integration.ps1"
        . "$installer/steps/Guest.ps1"
        . "$installer/steps/Removal.ps1"
    }
    BeforeEach {
        $ctx = New-InstallContext (Join-Path $TestDrive ([guid]::NewGuid())) $installer @{ McctlSpec = '3.2.1' }
        $ctx.State.DistroId = '{test}'
        $ctx.State.LinuxUser = 'tester'
        $ctx.State.LinuxRoot = '/srv/mcctl'
        $ctx.State.Completed = @('WSL','Distribution','Provision','Services','Verify','System')
        $ctx.State.Integration = [pscustomobject]@{ Id='test-install'; Mode='new' }
        Mock Get-MachineState { $null }
        Mock Find-Distribution { [pscustomobject]@{ Id='{test}' } }
        Mock Invoke-Wsl { throw 'unexpected distro operation' }
        Mock Invoke-SystemBatch { 0 }
        Mock Restore-WslSettings {}
        Mock Invoke-Linux { throw 'unexpected guest change' }
        Mock Read-Host { '' }
    }
    It 'keeps a dedicated distro by default and still restores Windows settings' {
        Remove-McctlInstallation $ctx
        Should -Invoke Invoke-Wsl -Times 0
        Should -Invoke Restore-WslSettings -Times 1
        Should -Invoke Read-Host -Times 1
    }
    It 'aborts on failed backup and never unregisters' {
        Mock Read-Host { 'minecraft-os' }
        Mock Invoke-Wsl { throw 'export failed' } -ParameterFilter { $Arguments[0] -eq '--export' }
        { Remove-McctlInstallation $ctx -ExportPath (Join-Path $TestDrive 'backup.tar') } | Should -Throw '*export failed*'
        Should -Invoke Invoke-Wsl -Times 0 -ParameterFilter { $Arguments[0] -eq '--unregister' }
        Should -Invoke Restore-WslSettings -Times 0
    }
    It 'offers export before deleting a dedicated distro with two explicit choices' {
        Mock Read-Host { 'minecraft-os' } -ParameterFilter { $Prompt -like 'Type*' }
        Mock Read-Host { 'SKIP' } -ParameterFilter { $Prompt -like 'Backup*' }
        Mock Invoke-Wsl {} -ParameterFilter { $Arguments[0] -eq '--unregister' }
        Remove-McctlInstallation $ctx
        Should -Invoke Invoke-Wsl -Times 1 -Exactly -ParameterFilter { $Arguments[0] -eq '--unregister' -and $Arguments[1] -eq 'minecraft-os' }
    }
    It 'leaves existing and legacy guest services in place without an ownership record' {
        $ctx.State.Mode='existing'
        $ctx.State.ExistingInstall=$true
        $ctx.State.Integration.Mode='existing'
        Remove-McctlInstallation $ctx
        Should -Invoke Invoke-Linux -Times 0
    }
    It 'does not uninstall a replacement package or PM2 service' {
        $ctx.State.Mode='existing'
        $ctx.State.Integration.Mode='existing'
        $ctx.State | Add-Member NoteProperty Guest ([pscustomobject]@{ Cli='first'; Unit='old'; Apps=@(@{ Name='mcctl-api'; Created=101 }) })
        Mock Invoke-Linux {
            if ($Command -contains 'jlist') {
                return '[{"name":"mcctl-api","pm2_env":{"pm_cwd":"/srv/mcctl","created_at":501}}]'
            }
            return 'replaced'
        }
        Remove-McctlInstallation $ctx
        Should -Invoke Invoke-Linux -Times 0 -ParameterFilter { $Command -contains 'uninstall' -or $Command -contains 'delete' -or $Command -contains 'unstartup' }
    }
    It 'preserves an existing distro and unrelated PM2 services' {
        $ctx.State.Mode='existing'
        $ctx.State.Integration.Mode='existing'
        Mock Invoke-Linux {
            if ($Command -contains 'jlist') {
                return '[{"name":"mcctl-api","pm2_env":{"pm_cwd":"/srv/mcctl","created_at":101}},{"name":"other"}]'
            }
            return 'stamp'
        }
        $ctx.State | Add-Member NoteProperty Guest ([pscustomobject]@{ Cli='stamp'; Unit='stamp'; Apps=@(@{ Name='mcctl-api'; Created=101 }) })
        Remove-McctlInstallation $ctx
        Should -Invoke Invoke-Wsl -Times 0
        Should -Invoke Invoke-Linux -Times 1 -Exactly -ParameterFilter { $Command -contains 'delete' -and $Command -contains 'mcctl-api' }
        Should -Invoke Invoke-Linux -Times 0 -ParameterFilter { $Command -contains 'unstartup' -or $Command -contains 'other' }
        Should -Invoke Invoke-Linux -Times 1 -Exactly -ParameterFilter { $Command -contains 'uninstall' -and $Command -contains '@minecraft-docker/mcctl' }
    }
    It 'fails closed on conflicting modes, a replaced registration or an unrecognized machine owner' {
        $ctx.State.Integration.Mode='existing'
        { Remove-McctlInstallation $ctx } | Should -Throw '*mode*'
        $ctx.State.Integration.Mode='new'
        Mock Find-Distribution { [pscustomobject]@{ Id='{different}' } }
        { Remove-McctlInstallation $ctx } | Should -Throw '*registration*'
        Mock Get-MachineState { [pscustomobject]@{ Id='unrelated' } }
        { Remove-McctlInstallation $ctx } | Should -Throw '*owner*'
        Should -Invoke Invoke-Wsl -Times 0
        Should -Invoke Invoke-SystemBatch -Times 0
    }
    It 'does not remove guest services or settings if elevation fails' {
        Mock Get-MachineState { [pscustomobject]@{ Id='test-install'; DistroId='{test}'; Mode='new' } }
        Mock Invoke-SystemBatch { 1 }
        { Remove-McctlInstallation $ctx -KeepDistro } | Should -Throw '*removal*'
        Should -Invoke Invoke-Wsl -Times 0
        Should -Invoke Restore-WslSettings -Times 0
    }
}

Describe 'Guest startup unit ownership across repair' {
    BeforeAll { . "$installer/steps/Guest.ps1" }
    BeforeEach {
        $ctx = New-InstallContext (Join-Path $TestDrive ([guid]::NewGuid())) $installer @{ McctlSpec='3.2.1'; UseExistingDistro='test' }
        $ctx.State.ExistingInstall = $true
        $ctx.State.LinuxUser = 'alex'
        Mock Invoke-Linux {
            if ($Command[0] -eq 'getent') { return 'alex:x:1000:1000::/home/alex:/bin/bash' }
            if ($Command[0] -eq 'systemctl') { return @{ ExitCode=0 } }
        }
        Mock Get-GuestFileStamp { 'original unit' }
    }

    It 'does not rewrite an enabled user unit or invalidate a captured unit stamp on repair' {
        Install-McctlServices $ctx
        $ctx.State | Add-Member NoteProperty Guest ([pscustomobject]@{ Unit='original unit'; Captured=$true })
        Install-McctlServices $ctx
        Should -Invoke Invoke-Linux -Times 0 -ParameterFilter { $Command -contains 'startup' }
        Should -Invoke Invoke-Linux -Times 2 -Exactly -ParameterFilter {
            $Command -contains 'is-enabled' -and $Command -contains 'pm2-alex'
        }
        Should -Invoke Invoke-Linux -Times 2 -Exactly -ParameterFilter { $Command -contains 'router' }
    }

    It 'leaves a disabled custom unit intact and stops before starting services' {
        Mock Invoke-Linux { @{ ExitCode=1 } } -ParameterFilter { $Command[0] -eq 'systemctl' }
        { Install-McctlServices $ctx } | Should -Throw '*pm2-alex*'
        Should -Invoke Invoke-Linux -Times 0 -ParameterFilter { $Command -contains 'startup' -or $Command -contains 'start' }
    }

    It 'still creates a startup unit for a reused distribution with no service' {
        Mock Invoke-Linux { @{ ExitCode=1 } } -ParameterFilter { $Command[0] -eq 'systemctl' }
        Mock Get-GuestFileStamp { $null }
        Install-McctlServices $ctx
        Should -Invoke Invoke-Linux -Times 1 -Exactly -ParameterFilter {
            $Command -contains 'startup' -and $Command -contains '/home/alex'
        }
    }
}

Describe 'Guest ownership capture' {
    BeforeAll { . "$installer/steps/Guest.ps1" }
    It 'reads an empty PM2 inventory even when the first query starts the daemon' {
        $ctx = New-InstallContext (Join-Path $TestDrive ([guid]::NewGuid())) $installer @{ McctlSpec='3.2.1'; UseExistingDistro='test' }
        Mock Invoke-Linux {
            if ($Command -notcontains 'pm2 --silent "$1" | node -e "$2"') {
                throw 'A new PM2 home printed its startup banner before the JSON array.'
            }
            return '[]'
        }
        @(Get-GuestApps $ctx).Count | Should -Be 0
        Should -Invoke Invoke-Linux -Times 1 -Exactly -ParameterFilter {
            $Command -contains 'jlist' -and $Command -contains 'pipefail'
        }
    }
    It 'records only newly created PM2 resources and trims guest environment data' {
        $ctx = New-InstallContext (Join-Path $TestDrive ([guid]::NewGuid())) $installer @{ McctlSpec='3.2.1'; UseExistingDistro='test' }
        $ctx.State.LinuxRoot='/data'
        Mock Get-GuestFileStamp { 'existing' }
        Mock Invoke-Linux {
            if ($Command -contains 'jlist') {
                if ($Command -notcontains 'pm2 --silent "$1" | node -e "$2"') { throw 'Unfiltered PM2 environment' }
                return '[{"name":"mcctl-api","pm2_env":{"pm_cwd":"/data","created_at":10}}]'
            }
            return [pscustomobject]@{ ExitCode=0 }
        }
        Initialize-GuestRecord $ctx
        $ctx.State.Guest.ExistingCli | Should -BeTrue
        Mock Get-GuestApps { @(
            [pscustomobject]@{Name='mcctl-api';Created=10;Root='/data'}
            [pscustomobject]@{Name='mcctl-console';Created=20;Root='/data'}
        ) }
        Save-GuestServices $ctx
        $ctx.State.Guest.Apps.Count | Should -Be 1
        $ctx.State.Guest.Apps[0].Name | Should -Be 'mcctl-console'
        $ctx.State.Guest.Unit | Should -BeNullOrEmpty
        Mock Get-GuestApps { throw 'Repair attempted to adopt replacement apps' }
        Save-GuestServices $ctx
    }
}

Describe 'Repair after interruption' {
    BeforeAll {
        . "$installer/steps/Network.ps1"
        . "$installer/steps/Integration.ps1"
    }
    It 'restores the original memory after a failed second replacement' {
        $dir = Join-Path $TestDrive ([guid]::NewGuid())
        $ctx = New-InstallContext $dir $installer @{MemoryGB=6;McctlSpec='3.2.1'}
        $file = Join-Path $dir '.wslconfig'
        [IO.File]::WriteAllText($file, "[wsl2]`nmemory=2GB`n")
        Set-WslSettings $ctx $file
        $ctx.State.MemoryGB=8
        Mock Write-WslDocument { throw 'simulated disk error' } -ParameterFilter { ($Doc.Lines -join '') -match 'memory=8GB' }
        { Set-WslSettings $ctx $file } | Should -Throw '*disk error*'
        Restore-WslSettings (New-InstallContext $dir $installer @{}) $file
        [IO.File]::ReadAllText($file) | Should -BeExactly "[wsl2]`nmemory=2GB`n"
    }
    It 'permits a known portproxy listener to remain while the guest is down' {
        Mock Test-ManagedProxy { $true }
        Mock Test-ManagedListener { $false }
        $listeners=@([pscustomobject]@{ LocalAddress='192.168.10.15'; OwningProcess=4 })
        Test-InstallerListeners @{} 5000 $listeners | Should -BeTrue
        Should -Invoke Test-ManagedListener -Times 0
    }
}

Describe 'Windows resource journal and verification' {
    BeforeAll {
        . "$installer/steps/Network.ps1"
        . "$installer/steps/Startup.ps1"
    }
    BeforeEach {
        $owner = [pscustomobject]@{ Id=[guid]::NewGuid().ToString(); Sid='S-1-5-21-1234'; Tasks=@(); Rules=@(); Ports=@(); HostIp='192.168.10.15'; PublicNetwork=$false }
        Mock Save-MachineState { throw 'journal unavailable' }
        Mock Invoke-PortProxy {}
        Mock New-NetFirewallRule {}
        Mock Register-LoginJob {}
        Mock Get-ForwardTarget { $null }
        Mock Get-NetTCPConnection { @() }
        Mock Get-NetFirewallRule { $null }
        Mock Get-ScheduledTask { $null }
    }
    It 'journals before touching machine resources' {
        { Set-McctlForward $owner '172.27.102.69' } | Should -Throw '*journal*'
        { Set-McctlFirewall $owner } | Should -Throw '*journal*'
        { Set-McctlStartup $owner } | Should -Throw '*journal*'
        Should -Invoke New-NetFirewallRule -Times 0
        Should -Invoke Register-LoginJob -Times 0
        Should -Invoke Invoke-PortProxy -Times 0
    }
    It 'recovers ownership of an exact pending port mapping on removal' {
        $owner.Ports=@([pscustomobject]@{Port=5000;Destination='172.27.102.60';Pending='172.27.102.69'})
        Mock Get-ForwardTarget { '172.27.102.69/5000' }
        Remove-McctlForward $owner
        Should -Invoke Invoke-PortProxy -Times 1 -Exactly -ParameterFilter { $Operation -eq 'delete' }
    }
    It 'rejects a widened public rule and checks both the address and port' {
        $rule = [pscustomobject]@{Description=$owner.Id;Enabled='True';Profile='Private';Direction='Inbound';Action='Allow'}
        Mock Get-McctlRuleFilters { @{ Port=@{Protocol='TCP';LocalPort='5000'}; Address=@{LocalAddress='192.168.10.15'} } }
        Test-McctlRule $owner $rule 5000 | Should -BeTrue
        Test-McctlRule $owner $rule 25565 | Should -BeFalse
        $rule.Profile='Private, Public'
        Test-McctlRule $owner $rule 5000 | Should -BeFalse
        $owner.PublicNetwork=$true
        Test-McctlRule $owner $rule 5000 | Should -BeTrue
        $rule.Enabled='False'
        Test-McctlRule $owner $rule 5000 | Should -BeFalse
    }
    It 'rejects changed or disabled startup actions' {
        $task=[pscustomobject]@{ Description=$owner.Id; State='Ready'
            Actions=@([pscustomobject]@{Execute="$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"; Arguments=(Get-LoginArguments $owner)})
            Principal=[pscustomobject]@{UserId=$owner.Sid; LogonType='Interactive'; RunLevel='Limited'}
            Triggers=@([pscustomobject]@{UserId=$owner.Sid; Enabled=$true; CimClass=@{CimClassName='MSFT_TaskLogonTrigger'}})
        }
        Test-LoginJob $owner $task 'mcctl-boot' | Should -BeTrue
        $task.State='Disabled'
        Test-LoginJob $owner $task 'mcctl-boot' | Should -BeFalse
        $task.State='Ready'
        $task.Actions[0].Arguments=''
        Test-LoginJob $owner $task 'mcctl-boot' | Should -BeFalse
    }
}

Describe 'Single elevation batch' {
    BeforeAll {
        . "$installer/steps/Integration.ps1"
        . "$installer/lib/Batch.ps1"
        . "$installer/steps/Network.ps1"
    }
    BeforeEach {
        $ctx = New-InstallContext (Join-Path $TestDrive ([guid]::NewGuid())) $installer @{ McctlSpec='3.2.1' }
        $ctx.State.HostIp='192.168.10.15'
        $ctx.State.DistroId=[guid]::NewGuid().ToString('B')
        Mock Get-GuestAddress { '172.27.102.69' }
        Mock Get-MachineState { if ($ctx.State.Integration.Id) {
            [pscustomobject]@{Id=$ctx.State.Integration.Id; DistroId=$ctx.State.DistroId; Ready=$true}
        } }
        Mock Set-WslSettings {}
    }
    AfterEach { Close-AdminBatch $ctx }
    It 'keeps a single elevated process across guest preparation when WSL needs no reboot' {
        Mock Invoke-Wsl { [pscustomobject]@{ ExitCode=0; Output='' } } -ParameterFilter { $Arguments -contains '--status' }
        Mock Invoke-Wsl { [pscustomobject]@{ ExitCode=0; Output='WSL version: 2.4.10.0' } } -ParameterFilter { $Arguments -contains '--version' }
        Mock Start-SystemBatch {
            $ctx.Batch.View.Write(0,[byte]1)
            $fake = [pscustomobject]@{ ExitCode=0; HasExited=$false }
            $fake | Add-Member ScriptMethod WaitForExit {}
            return $fake
        }
        Install-WslFeature $ctx
        Install-McctlIntegration $ctx
        Should -Invoke Start-SystemBatch -Times 1 -Exactly
        $ctx.Batch.View.ReadByte(0) | Should -Be 2
        $config = [pscustomobject]@{DistroId=$null;Destination=$null}
        Read-BatchRequest $ctx.Batch.View $config
        $config.DistroId | Should -Be $ctx.State.DistroId
        $config.Destination | Should -Be '172.27.102.69'
    }
    It 'releases the waiting elevated process on failed guest preparation' {
        $ctx.Batch = New-AdminBatch
        $reader = [IO.MemoryMappedFiles.MemoryMappedFile]::OpenExisting($ctx.Batch.Name)
        $view = $reader.CreateViewAccessor()
        try {
            Close-AdminBatch $ctx
            $view.ReadByte(0) | Should -Be 3
        } finally { $view.Dispose(); $reader.Dispose() }
    }
    It 'reports a failed privileged phase without forwarding exception details' {
        Mock Start-SystemBatch {
            $writer = [IO.MemoryMappedFiles.MemoryMappedFile]::OpenExisting($ctx.Batch.Name)
            $view = $writer.CreateViewAccessor()
            try { Set-AdminPhase $view 'firewall' }
            finally { $view.Dispose(); $writer.Dispose() }
            $fake = [pscustomobject]@{ ExitCode=87 }
            $fake | Add-Member ScriptMethod WaitForExit {}
            return $fake
        }
        Invoke-SystemBatch $ctx Install '172.27.102.69' | Should -Be 87
        $failure = Get-TerminalInstallFailure $ctx 1 'private username and secret'
        $failure.Code | Should -Be 'elevated'
        $failure.Phase | Should -Be 'firewall'
        $failure.NativeExit | Should -Be 87
        ($failure | ConvertTo-Json) | Should -Not -Match 'private|secret'
        Close-AdminBatch $ctx
        (Get-TerminalInstallFailure $ctx 1 'retry').Code | Should -Be 'internal'
    }

    It 'distinguishes native WSL exits, early exits and reboot requests' {
        Mock Start-SystemBatch { [pscustomobject]@{ ExitCode=55; HasExited=$true } }
        Invoke-WslAdminBatch $ctx | Should -Be 55
        (Get-TerminalInstallFailure $ctx 1 '').Phase | Should -Be 'admin-start'
        Set-AdminPhase $ctx.Batch.View 'wsl-update'
        $failure = Get-TerminalInstallFailure $ctx 1 ''
        $failure.Phase | Should -Be 'wsl-update'
        $failure.NativeExit | Should -Be 55
        (Get-TerminalInstallFailure $ctx 3010 '').Code | Should -Be 'reboot-required'
        (Get-TerminalInstallFailure $ctx 1223 '').Code | Should -Be 'uac-cancelled'
    }

    It 'requests reboot resume when the final batch returns 3010' {
        Mock Register-InstallResume {}
        Mock Invoke-SystemBatch { 3010 }
        { Install-McctlIntegration $ctx } | Should -Throw '*reboot*'
        $ctx.RebootRequired | Should -BeTrue
        Should -Invoke Register-InstallResume -Times 1 -Exactly
    }
}
