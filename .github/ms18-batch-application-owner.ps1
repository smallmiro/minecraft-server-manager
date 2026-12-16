#requires -Version 5.1
param(
    [Parameter(Mandatory)]
    [ValidateSet('Prepare','Peer','LanControls','CancelStartup','FailureStatus','Disable','Manual','KeepDistro','Cleanup')]
    [string]$Phase,
    [switch]$KeepWslRunning
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$expected = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'owner.txt'))
$labPrefix = [IO.Path]::GetFullPath($env:ProgramData).TrimEnd('\') + '\mcctl-boot-app-'
if (!$PSScriptRoot.StartsWith($labPrefix, [StringComparison]::OrdinalIgnoreCase) -or
    $identity.User.Value -cne $expected -or (Get-Process -Id $PID).SessionId -ne 0) {
    throw 'Use the isolated session-zero fixture task.'
}
$root = Join-Path $PSScriptRoot 'payload'
$data = Join-Path $PSScriptRoot 'data'
$stage = 'Loading package'
$result = [ordered]@{}
$name = 'minecraft-os'
$server = 'bootfixture'
$clientRoot = '/opt/mcctl-boot-peer'
$stateDir = Join-Path $env:LOCALAPPDATA 'mcctl/installer'
$distroProof = Join-Path $data 'distro-id.txt'
$worldProof = Join-Path $data 'world-path.txt'
try {
    foreach ($script in 'lib/Engine.ps1','steps/Windows.ps1','steps/Distro.ps1','steps/Settings.ps1',
        'steps/Guest.ps1','steps/Services.ps1','steps/Network.ps1','steps/Startup.ps1','steps/Power.ps1',
        'steps/Integration.ps1','lib/Machine.ps1','mcctl-boot.ps1') {
        . (Join-Path $root $script)
    }
    function GuestRoot([string[]]$Command,[string]$InputLine) {
        $params = @{Arguments=@('--distribution',$name,'--user','root','--exec')+$Command}
        if ($PSBoundParameters.ContainsKey('InputLine')) { $params.InputLine = $InputLine }
        return (Invoke-Wsl @params).Output
    }
    function Wait-Game($Context) {
        $until = (Get-Date).AddMinutes(4)
        do {
            $state = Invoke-Linux $Context @('docker','inspect','--format','{{.State.Status}}/{{.State.Health.Status}}',"mc-$server") -AllowFailure
            if ($state.Output -ceq 'running/healthy') { return }
            Start-Sleep -Seconds 3
        } while ((Get-Date) -lt $until)
        throw 'The Vanilla world did not become healthy.'
    }
    function Get-FixtureWorldPath {
        $containerPath = GuestRoot @('docker','exec',"mc-$server",'find','-L','/data','/worlds',
            '-type','f','-name','level.dat','-print','-quit')
        if (!$containerPath) { throw 'The running Minecraft container has no level.dat under its world mounts.' }
        $resolvedPath = GuestRoot @('docker','exec',"mc-$server",'readlink','-f','--',$containerPath)
        $container = GuestRoot @('docker','inspect',"mc-$server") | ConvertFrom-Json
        foreach ($path in @($resolvedPath, $containerPath)) {
            $mount = $container.Mounts |
                Where-Object { $path.StartsWith($_.Destination.TrimEnd('/') + '/', [StringComparison]::Ordinal) } |
                Sort-Object { $_.Destination.Length } -Descending |
                Select-Object -First 1
            if ($mount) { return $mount.Source.TrimEnd('/') + $path.Substring($mount.Destination.Length) }
        }
        throw 'The live world path could not be tied to a persistent Docker mount.'
    }
    function Get-VerifiedLanState([bool]$Console, [bool]$Minecraft) {
        $network = & "$root/network.ps1" -Locale en -Json | ConvertFrom-Json
        $expected = @{ 5000=$Console; 25565=$Minecraft }
        $ports = @($network.Services.Port | Sort-Object)
        if (($ports -join ',') -cne '5000,25565' -or $network.HostIp -cne $owner.HostIp -or
            [bool]$network.PublicNetwork -ne [bool]$owner.PublicNetwork) {
            throw 'The Windows LAN identity or network profile changed.'
        }
        foreach ($service in $network.Services) {
            $enabled = $expected[$service.Port]
            if ($service.Enabled -ne $enabled -or $service.Configured -ne $enabled -or $service.Pending) {
                throw "Unexpected Windows configuration for TCP $($service.Port)."
            }
        }
        return $network
    }

    function Invoke-LanToggleMatrix([string[]]$ClientArguments) {
        $node = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'node.txt'))
        $launcher = Join-Path $PSScriptRoot 'npm/node_modules/@minecraft-docker/mcctl-wsl/src/index.mjs'
        $network = Get-VerifiedLanState $true $true
        $proof = [ordered]@{ PublicNetwork=[bool]$network.PublicNetwork }
        $proof.BothEnabled = (Invoke-Wsl $ClientArguments).Output | ConvertFrom-Json
        try {
            Invoke-Wsl -Executable $node -Arguments @($launcher,'network','--lan-console','off','--locale','en') | Out-Null
            Get-VerifiedLanState $false $true | Out-Null
            $proof.ConsoleOff = (Invoke-Wsl ($ClientArguments + 'game-only')).Output | ConvertFrom-Json
            Invoke-Wsl -Executable $node -Arguments @($launcher,'network','--lan-console','on','--locale','en') | Out-Null
            Get-VerifiedLanState $true $true | Out-Null

            & "$root/network.ps1" -LanMinecraft Disabled -Locale en | Out-Null
            Get-VerifiedLanState $true $false | Out-Null
            $proof.MinecraftOff = (Invoke-Wsl ($ClientArguments + 'console-only')).Output | ConvertFrom-Json
        } finally {
            & "$root/network.ps1" -LanConsole Enabled -LanMinecraft Enabled -Locale en | Out-Null
            Get-VerifiedLanState $true $true | Out-Null
        }
        $proof.BothRestored = (Invoke-Wsl $ClientArguments).Output | ConvertFrom-Json
        return $proof
    }

    if ($Phase -eq 'Prepare') {
        $stage = 'Isolated WSL registration'
        $lxx = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Lxss'
        if ((Get-ChildItem -LiteralPath $lxx -ErrorAction SilentlyContinue | Where-Object { $_.GetValue('DistributionName') }) -or
            (Get-MachineState) -or (Test-Path -LiteralPath $stateDir)) { throw 'The fixture owner is not clean.' }
        [IO.File]::WriteAllText((Join-Path $env:USERPROFILE '.wslconfig'), "[wsl2]`r`nnetworkingMode=nat`r`nvmIdleTimeout=600000`r`n")
        $ctx = New-InstallContext $stateDir $root @{
            DistroName=$name; LinuxUser='bootqa'; McctlSpec='3.3.1'; NoAutoStart=$false; NoTelemetry=$true; PublicNetwork=$true
            AdminEmail='boot-check@example.test'; AdminName='Boot Check'
        }
        Set-WslSettings $ctx
        if (!(Test-WslFeature $ctx)) { throw 'The hosted runner cannot start WSL2.' }
        $ctx.State | Add-Member NoteProperty LinuxAccountChecked $false
        $password = 'Aa1!' + [guid]::NewGuid().ToString('N')
        $ctx.Password = $password
        Save-LinuxCredential $ctx (ConvertTo-SecureString ('Aa1!' + [guid]::NewGuid().ToString('N')) -AsPlainText -Force)
        Set-Distribution $ctx
        $registration = Find-Distribution $name
        if (!$registration -or $registration.Id -ne $ctx.State.DistroId -or $registration.Version -ne 2) {
            throw 'The installer did not register the fixture distro.'
        }
        [IO.File]::WriteAllText($distroProof, [string]$registration.Id)
        $route = GuestRoot @('ip','-4','route','show','default','dev','eth0')
        if ($route -notmatch '^default via (\d+\.\d+\.\d+\.\d+) ') { throw 'No WSL gateway address.' }
        $ctx.State.HostIp = $Matches[1]
        Save-InstallState $ctx

        $stage = 'Published guest and application setup'
        Assert-DedicatedLinuxAccount $ctx
        Invoke-InstallStep $ctx 'Provision' { Test-Provisioned $ctx } { Install-Provision $ctx }
        Set-NewDistroPassword $ctx
        Invoke-InstallStep $ctx 'Services' { Test-McctlServices $ctx } { Install-McctlServices $ctx }
        # The owner has no Windows desktop session. Before forwarding is configured,
        # use the same guest HTTP probe as the production boot task.
        $deadline = (Get-Date).AddSeconds(65)
        do {
            $healthy = Test-McctlHealth $ctx -GuestConsole
            if ($healthy) { break }
            Start-Sleep -Seconds 2
        } while ((Get-Date) -lt $deadline)
        if (!$healthy) { throw 'The dashboard and router did not become ready inside the guest.' }
        Invoke-Linux $ctx @('mcctl','create',$server,'-t','VANILLA','-v','1.21.8','--no-start') | Out-Null
        foreach ($setting in @(@('MEMORY','2G'),@('ONLINE_MODE','FALSE'),@('VIEW_DISTANCE','4'),@('SIMULATION_DISTANCE','4'))) {
            Invoke-Linux $ctx (@('mcctl','config',$server)+$setting) | Out-Null
        }
        Invoke-Linux $ctx @('mcctl','start',$server) | Out-Null
        Wait-Game $ctx
        $result.InitialWorldReady = $true
        [IO.File]::WriteAllText($worldProof, (Get-FixtureWorldPath))
        $stage = 'JSON readiness regression'
        Invoke-Linux $ctx @('node','-e','require("node:fs").writeFileSync(require("node:os").homedir()+"/.mcctl-update-check.json",JSON.stringify({lastCheck:Date.now(),latestVersion:"99.0.0"}))') | Out-Null
        $before = Invoke-Linux $ctx @('mcctl','console','service','status','--json') -AllowFailure
        $result.BannerBeforeFix = $before.ExitCode -eq 0 -and $before.Output -match 'Update available:' -and
            $before.Output -match '"healthy":\s*true' -and $before.Output -notmatch '^\s*\{'
        if (!$result.BannerBeforeFix) { throw 'The published CLI did not reproduce the expected update banner.' }
        $guestTarball = GuestRoot @('wslpath','-a',(Join-Path $PSScriptRoot 'candidate-cli.tgz'))
        GuestRoot @('npm','install','--global','--prefix','/usr/local','--no-audit','--no-fund',$guestTarball) | Out-Null
        $after = Invoke-Linux $ctx @('mcctl','console','service','status','--json') | ConvertFrom-Json
        $result.FixedStatusJson = $after.healthy -eq $true
        if (!$result.FixedStatusJson) { throw 'The patched CLI did not return healthy JSON.' }

        $stage = 'Forwarding and peer preparation'
        $owner = [pscustomobject]@{
            Id=[guid]::NewGuid().ToString(); Sid=$identity.User.Value; Distro=$name; DistroId=$registration.Id; Mode='new'
            HostIp=$ctx.State.HostIp; Destination=(Get-GuestAddress $ctx); NoAutoStart=$false; KeepAwake=$false
            PublicNetwork=$true; DisableLanConsole=$false; DisableLanMinecraft=$false
        }
        Invoke-McctlMachineLock { Invoke-MachineSetup $owner $root }
        $ctx.State.Integration = Get-MachineState
        if ($ctx.State.Completed -notcontains 'System') { $ctx.State.Completed += 'System' }
        Save-InstallState $ctx
        GuestRoot @('install','-d','-m','0755',$clientRoot) | Out-Null
        $client = GuestRoot @('wslpath','-a',(Join-Path $PSScriptRoot 'ms18-idle-client.cjs'))
        GuestRoot @('install','-m','0644',$client,"$clientRoot/client.cjs") | Out-Null
        GuestRoot @('npm','install','--prefix',$clientRoot,'--no-fund','--no-audit','--save-exact','mineflayer@4.33.0') | Out-Null
        # The disposable peer keeps its random dashboard credential only in the distro that is removed at cleanup.
        $private = @{adminEmail=$ctx.State.AdminEmail;password=$password;player='MS18ColdBoot'}
        GuestRoot @('sh','-c','umask 077; cat > "$1"','--',"$clientRoot/private.json") -InputLine ($private | ConvertTo-Json -Compress) | Out-Null
        $result.WslStopped = -not (Invoke-Wsl @('--list','--running','--quiet')).Output.Contains($name)
        $result.DistroId = $registration.Id
        if (!$KeepWslRunning) {
            Invoke-Wsl @('--terminate',$name) | Out-Null
            $result.WslStopped = -not (Invoke-Wsl @('--list','--running','--quiet')).Output.Contains($name)
            if (!$result.WslStopped) { throw 'The guest did not stop before the boot task test.' }
        }
    } elseif ($Phase -in 'Peer','LanControls') {
        $stage = 'Boot log and separate client'
        $ctx = New-InstallContext $stateDir $root @{Resume=$true}
        if ($Phase -eq 'Peer') {
            $result.ConsoleReadyLog = [bool](Select-String -LiteralPath (Join-Path $stateDir 'boot.log') -Pattern ' Console ready$' -Quiet)
            if (!$result.ConsoleReadyLog) { throw 'The production worker did not report console readiness.' }
        }
        $owner = Get-MachineState
        if ($owner.Sid -cne $identity.User.Value -or $owner.DistroId -ne $ctx.State.DistroId) { throw 'Unexpected peer installation.' }
        $peerAddressPlan = @'
import ipaddress, json, subprocess
entry = json.loads(subprocess.check_output(["ip","-j","-4","address","show","dev","eth0"]))[0]["addr_info"][0]
source = ipaddress.ip_interface(f'{entry["local"]}/{entry["prefixlen"]}')
assert source.network.num_addresses >= 16
print(str(source.network.broadcast_address-5)+"/"+str(source.network.prefixlen))
'@
        $peerCidr = GuestRoot @('python3','-') -InputLine $peerAddressPlan
        $peer = $peerCidr.Split('/')[0]
        if ($peer -in @($owner.HostIp,(Get-GuestAddress $ctx)) -or !(Test-WslNatPeer $peer)) { throw 'The peer address is unsuitable.' }
        GuestRoot @('ip','netns','add','mcctl-boot-peer') | Out-Null
        GuestRoot @('ip','link','add','link','eth0','name','ms18peer0','type','ipvlan','mode','l2') | Out-Null
        GuestRoot @('ip','link','set','ms18peer0','netns','mcctl-boot-peer') | Out-Null
        GuestRoot @('ip','-n','mcctl-boot-peer','addr','add',$peerCidr,'dev','ms18peer0') | Out-Null
        GuestRoot @('ip','-n','mcctl-boot-peer','link','set','lo','up') | Out-Null
        GuestRoot @('ip','-n','mcctl-boot-peer','link','set','ms18peer0','up') | Out-Null
        $compose = @'
const fs = require('node:fs');
const [root, host, peer, routingName] = process.argv.slice(2);
const config = JSON.parse(fs.readFileSync(root + '/private.json', 'utf8'));
fs.writeFileSync(root + '/fixture.json', JSON.stringify({...config, host, peer, routingName}), { mode: 0o600 });
'@
        $routing = "$server.$($owner.HostIp).nip.io"
        GuestRoot @('node','-',$clientRoot,$owner.HostIp,$peer,$routing) -InputLine $compose | Out-Null
        $initialGame = GuestRoot @('docker','inspect','--format','{{.State.Status}}',"mc-$server")
        $result.WorldInitiallyStopped = $initialGame -ne 'running'
        $clientArgs = @('--distribution',$name,'--user','root','--exec','bash','-c','exec "$@" 2>&1','--',
            'ip','netns','exec','mcctl-boot-peer','node',"$clientRoot/client.cjs","$clientRoot/fixture.json")
        if ($Phase -eq 'LanControls') {
            $stage = 'Checking independent LAN switches through real peer connections'
            # This batch fixture has no interactive logon. Supply the temporary key the
            # signed-in Windows profile normally provides for the ordinary UAC handoff.
            $createdVolatileKey = !(Test-Path -LiteralPath 'HKCU:\Volatile Environment')
            if ($createdVolatileKey) {
                $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Volatile Environment',
                    [Microsoft.Win32.RegistryKeyPermissionCheck]::ReadWriteSubTree, [Microsoft.Win32.RegistryOptions]::Volatile)
                $key.Dispose()
            }
            $result = Invoke-LanToggleMatrix $clientArgs
            $result.FixtureVolatileKeyCreated = $createdVolatileKey
        } else {
            # The fixture uses the standard mc-router auto-scale policy. The first login starts a sleeping world.
            $attempt = Invoke-Wsl -Arguments $clientArgs -AllowFailure
            if ($attempt.ExitCode -ne 0 -and $attempt.Output -match 'Minecraft login did not reach the world|Peer stayed outside the game') {
                Wait-Game $ctx
                $attempt = Invoke-Wsl -Arguments $clientArgs -AllowFailure
            }
            if ($attempt.ExitCode -ne 0) { throw ('The routed client failed: ' + $attempt.Output) }
            $client = $attempt.Output | ConvertFrom-Json
            if (!$client.separateAddress -or !$client.dashboardLogin -or !$client.spawned -or !$client.apiPrivate) {
                throw 'The separate network client proof is incomplete.'
            }
            $logs = GuestRoot @('bash','-c','exec docker logs --tail 80 "$1" 2>&1','--',"mc-$server")
            if ($logs -notmatch 'MS18ColdBoot joined the game') { throw 'Vanilla did not record the join.' }
            $result.DashboardLogin = [bool]$client.dashboardLogin
            $result.MinecraftJoin = [bool]$client.spawned
            $result.SeparateAddress = [bool]$client.separateAddress
            $result.InternalApiPrivate = [bool]$client.apiPrivate
        }
    } elseif ($Phase -eq 'CancelStartup') {
        $stage = 'Cancelling the packaged Windows password prompt'
        . "$root/lib/InstallerLanguage.ps1"
        . "$PSScriptRoot/ms18-startup-prompt.ps1"
        $names = @(Get-BootTaskNames)
        $definitions = @{}
        foreach ($task in $names) { $definitions[$task] = Export-ScheduledTask -TaskName $task -TaskPath '\' }
        $prompt = (Get-InstallerMessages $root 'en').BootStartupPassword
        Stop-StartupPasswordPrompt $root $prompt
        $status = & "$root/startup.ps1" -Action status -Json | ConvertFrom-Json
        $ctx = New-InstallContext $stateDir $root @{Resume=$true}
        $result.TasksAndServicesKept = $status.state -ceq 'enabled' -and
            @($names | Where-Object { (Export-ScheduledTask -TaskName $_ -TaskPath '\') -ceq $definitions[$_] }).Count -eq $names.Count -and
            [bool](Test-McctlHealth $ctx -GuestConsole)
    } elseif ($Phase -eq 'FailureStatus') {
        $stage = 'Reporting a failed real boot task through both launchers'
        . "$root/lib/InstallerLanguage.ps1"
        $node = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'node.txt'))
        $entry = Join-Path $PSScriptRoot 'npm/node_modules/@minecraft-docker/mcctl-wsl/src/index.mjs'
        $status = & "$root/startup.ps1" -Action status -Json | ConvertFrom-Json
        if ($status.state -cne 'runFailed') { throw "The failed task was reported as $($status.state)." }
        $ctx = New-InstallContext $stateDir $root @{Resume=$true}
        $version = $ctx.State.McctlSpec
        $command = 'npx.cmd --yes "@minecraft-docker/mcctl-wsl@' + $version + '" start --open'
        $result.Locales = @(foreach ($locale in 'en','ko','ja') {
            $expected = (Get-InstallerMessages $root $locale).BootStartupRunFailed
            $zipOutput = (& "$root/startup.ps1" -Action status -Locale $locale 6>&1 |
                ForEach-Object { $_.ToString() }) -join "`n"
            $npmOutput = Invoke-Wsl -Executable $node -Arguments @($entry,'startup','status','--locale',$locale)
            $zipText = $zipOutput.Replace("`r`n","`n").Trim()
            $npmText = $npmOutput.Output.Replace("`r`n","`n").Trim()
            if ($zipText -cne $expected -or $npmText -cne $expected.Replace('.\start.ps1 -Open',$command)) {
                throw "The $locale failure or recovery command did not match the packaged messages."
            }
            $locale
        })
        $result.GuestHealthy = [bool](Test-McctlHealth $ctx -GuestConsole)
        $bootLog = Join-Path $stateDir 'boot.log'
        $result.DeferredByLock = [bool](Select-String -LiteralPath $bootLog -SimpleMatch 'Startup deferred while another mcctl operation was running.' -Quiet)
        if (!$result.GuestHealthy -or !$result.DeferredByLock) { throw 'The fixture did not observe a safe worker failure.' }
    } elseif ($Phase -eq 'Disable') {
        $stage = 'Disabling boot startup through the packaged command'
        & "$root/startup.ps1" -Action disable | Out-Null
        $status = & "$root/startup.ps1" -Action status -Json | ConvertFrom-Json
        $result.Disabled = $status.state -ceq 'disabled'
        if (!$result.Disabled) { throw 'The installed startup command did not report disabled.' }
    } elseif ($Phase -eq 'Manual') {
        $stage = 'Manual startup after disabling boot startup'
        Invoke-Wsl @('--terminate',$name) | Out-Null
        if ((Invoke-Wsl @('--list','--running','--quiet')).Output.Contains($name)) {
            throw 'The guest remained running before the manual start.'
        }
        $startError = $null
        try { & "$root/start.ps1" | Out-Null } catch { $startError = $_ }
        $ctx = New-InstallContext $stateDir $root @{Resume=$true}
        $result.StartCommandSucceeded = !$startError
        $result.GuestDashboardAndRouterReady = [bool](Test-McctlHealth $ctx -GuestConsole)
        $result.WindowsLoopbackReady = [bool](Test-ConsoleHttp)
        if (!$result.GuestDashboardAndRouterReady -or ($startError -and $result.WindowsLoopbackReady)) {
            if ($startError) { throw $startError }
            throw 'Manual startup did not restore the dashboard and router.'
        }
    } elseif ($Phase -eq 'KeepDistro') {
        $stage = 'Packaged uninstall with world preservation'
        $ctx = New-InstallContext $stateDir $root @{Resume=$true}
        $running = GuestRoot @('docker','inspect','--format','{{.State.Running}}',"mc-$server")
        if ($running -ceq 'true') { Invoke-Linux $ctx @('mcctl','stop',$server) | Out-Null }
        $world = [IO.File]::ReadAllText($worldProof)
        $levelBefore = GuestRoot @('sha256sum','--',$world)
        & "$root/uninstall.ps1" -KeepDistro
        $result.RegistrationKept = (Find-Distribution $name).Id -ceq $ctx.State.DistroId
        $result.WorldKept = $result.RegistrationKept -and (GuestRoot @('sha256sum','--',$world)) -ceq $levelBefore
        $result.IntegrationRemoved = !(Get-MachineState) -and
            !(Get-ScheduledTask -TaskName (@(Get-BootTaskNames) + @('mcctl-boot','mcctl-forward')) -ErrorAction SilentlyContinue) -and
            !(Get-NetFirewallRule -Name 'mcctl-console','mcctl-router' -ErrorAction SilentlyContinue) -and
            !(Test-Path -LiteralPath (Join-Path $stateDir 'state.json'))
        if (!$result.RegistrationKept -or !$result.WorldKept -or !$result.IntegrationRemoved) {
            throw 'The installer did not cleanly remove Windows integration while keeping the world.'
        }
    } else {
        $stage = 'Removal of the disposable installation'
        $owner = Get-MachineState
        if ($owner -and $owner.Sid -ceq $identity.User.Value) {
            Invoke-McctlMachineLock { Invoke-MachineSetup $owner $root -Remove }
        }
        if (Test-Path -LiteralPath $distroProof -PathType Leaf) {
            $distroId = [IO.File]::ReadAllText($distroProof)
            $registration = Find-Distribution $name
            if ($registration -and $registration.Id -ceq $distroId) {
                Invoke-Wsl @('--unregister',$name) | Out-Null
            }
        }
        $result.Removed = !(Find-Distribution $name) -and !(Get-MachineState) -and
            !(Get-ScheduledTask -TaskName (Get-BootTaskNames) -ErrorAction SilentlyContinue)
    }
} catch {
    $result.Stage = $stage
    $result.Error = $_.Exception.Message
}
$target = Join-Path $data ($Phase + '.json')
$staging = $target + '.tmp'
[IO.File]::WriteAllText($staging,($result | ConvertTo-Json),[Text.UTF8Encoding]::new($false))
[IO.File]::Move($staging,$target)
if ($result.Error) { exit 1 }
