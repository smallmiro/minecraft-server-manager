#requires -Version 5.1
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Artifacts,
    [Parameter(Mandatory)][string]$GuestPackages
)

$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
[Console]::InputEncoding=[Text.Encoding]::UTF8
$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
if($env:GITHUB_ACTIONS -cne 'true' -or
    !([Security.Principal.WindowsPrincipal]::new($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){
    throw 'Use only a disposable elevated hosted runner.'
}
$lab=Join-Path $env:RUNNER_TEMP ('mcctl-peer-'+[guid]::NewGuid().ToString('N').Substring(0,8))
$zip=Join-Path $Artifacts 'mcctl-wsl-3.3.0.zip'
$zipSha=(Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash
$zipRecord=(Get-Content -LiteralPath (Join-Path $Artifacts 'SHA256SUMS') -Raw).Trim() -split '\s+'
if($zipRecord.Count -ne 2 -or $zipRecord[1] -cne 'mcctl-wsl-3.3.0.zip' -or $zipSha -ine $zipRecord[0] -or $zipSha -cne 'FE05507FF622204D59EAC47EB81BF097B58B00C64CBF1A5B0D2FC5908363333D'){throw 'Unexpected Windows candidate archive.'}
$guestSums=Get-Content -LiteralPath (Join-Path $GuestPackages 'SHA256SUMS')
if($guestSums.Count -ne 5){throw 'Expected five locked guest packages.'}
foreach($line in $guestSums){
    if($line -cnotmatch '^([0-9a-f]{64})  \./(minecraft-docker-[a-z-]+-3\.3\.0\.tgz)$'){throw 'Invalid guest package receipt.'}
    if((Get-FileHash -LiteralPath (Join-Path $GuestPackages $Matches[2]) -Algorithm SHA256).Hash -ine $Matches[1]){throw 'Guest package receipt mismatch.'}
}
$root=Join-Path $lab 'payload'
Expand-Archive -LiteralPath $zip -DestinationPath $root
foreach($script in 'lib/Engine.ps1','steps/Windows.ps1','steps/Distro.ps1','steps/Network.ps1','steps/Settings.ps1','steps/Startup.ps1','steps/Integration.ps1','steps/Power.ps1','steps/Guest.ps1','steps/Services.ps1','lib/Machine.ps1','mcctl-boot.ps1'){
    . (Join-Path $root $script)
}
$receiptPath=Join-Path $env:RUNNER_TEMP 'ms18-tailscale-upstream-result.json'
$proof=[ordered]@{Windows=(Get-CimInstance Win32_OperatingSystem).Caption;ZipSha256=$zipSha;Wsl2=$false;GuestPrerequisites=$false;GuestPasswordApplied=$false;GuestReleaseInstalled=$false;GuestServices=$false;ProductionSidecarConfig=$false;SidecarNotEnrolled=$false;TargetsOnRealSidecar=$false;SidecarDashboardLogin=$false;SidecarMinecraftJoin=$false;PrivateApiInaccessible=$false;GameLog=$false;OwnedPowerShellStatus=$false;NpmLocalizedStatus=$false;NpmStoppedSidecar=$false;DashboardAfterStop=$false;NoWindowsInboundRules=$false;Removed=$false}
function Save-Proof {
    [IO.File]::WriteAllText($receiptPath,($proof|ConvertTo-Json -Depth 5),[Text.UTF8Encoding]::new($false))
}
Save-Proof
$registry='HKCU:\Software\Microsoft\Windows\CurrentVersion\Lxss'
$stateDir=Join-Path $env:LOCALAPPDATA 'mcctl/installer'
if ((Get-ChildItem -LiteralPath $registry -ErrorAction SilentlyContinue | Where-Object { $_.GetValue('DistributionName') }) -or
    (Get-MachineState) -or (Test-Path -LiteralPath $stateDir)){
    throw 'Runner is not a clean fixture.'
}
if (Get-ScheduledTask -TaskName mcctl-boot,mcctl-forward -ErrorAction SilentlyContinue){throw 'Unexpected login tasks.'}
if (Get-NetFirewallRule -Name mcctl-console,mcctl-router -ErrorAction SilentlyContinue){throw 'Unexpected firewall rules.'}

$name='mcctl-peer-lab'
$identityName='peerqa'
$player='MS18PeerPlayer'
$server='ms18realm'
$namespace='mcctl-ms18-peer'
$clientDir='/opt/mcctl-ms18-client'
$safePassword='FixturePeer-'+[guid]::NewGuid().ToString('N')
$secureLinux=ConvertTo-SecureString ('FixtureLinux-'+[guid]::NewGuid().ToString('N')) -AsPlainText -Force
$ctx=New-InstallContext $stateDir $root @{
    DistroName=$name;LinuxUser=$identityName;McctlSpec='3.3.0';AdminName='Peer Fixture';AdminEmail='mcctl-peer@example.test'
    Locale='en';NoAutoStart=$true;NoTelemetry=$true;LanConsole='Enabled';LanMinecraft='Enabled'
}
$ctx.State|Add-Member NoteProperty LinuxAccountChecked $false
Save-LinuxCredential $ctx $secureLinux
$ctx.Password=$safePassword
$wslConfig=Join-Path $HOME '.wslconfig'
$settingsExisted=[IO.File]::Exists($wslConfig)
[byte[]]$settingsBackup=[byte[]]::new(0)
if($settingsExisted){$settingsBackup=[IO.File]::ReadAllBytes($wslConfig)}
$registration=$null
$settingsCreated=$false
$owner=$null
$peerCreated=$false
$cleanup=@()

function GuestRoot([string[]]$Command,[string]$InputLine) {
    $params=@{Arguments=@('--distribution',$name,'--user','root','--exec')+$Command}
    if($PSBoundParameters.ContainsKey('InputLine')){$params.InputLine=$InputLine}
    (Invoke-Wsl @params).Output
}
function Game([string[]]$Command) {
    $result=Invoke-Linux $ctx (@('bash','-c','exec "$@" 2>&1','--','mcctl')+$Command) -AllowFailure
    if($result.ExitCode -ne 0){throw $result.Output}
    $result.Output
}
try{
    [IO.File]::WriteAllText($wslConfig,"[wsl2]`r`nnetworkingMode=nat`r`n")
    $settingsCreated=$true
    Set-WslSettings $ctx
    Invoke-Wsl -Arguments @('--shutdown') | Out-Null
    if(!(Test-WslFeature $ctx)){throw 'Runner WSL 2 unavailable.'}
    Import-McctlDistribution $ctx
    $registration=Find-Distribution $name
    if(!$registration -or $registration.Version -ne 2){throw 'Real WSL 2 registration missing.'}
    if((GuestRoot @('wslinfo','--networking-mode')) -cne 'nat'){throw 'Actual NAT required.'}
    $route=GuestRoot @('ip','-4','route','show','default','dev','eth0')
    if($route -notmatch '^default via (\d+\.\d+\.\d+\.\d+) '){throw 'Could not find the Windows WSL gateway.'}
    $hostIp=$Matches[1]
    $interface=Get-NetIPAddress -AddressFamily IPv4 -IPAddress $hostIp -ErrorAction Stop | Select-Object -First 1
    if($interface.InterfaceAlias -notlike 'vEthernet (WSL*'){throw 'Gateway does not belong to the WSL NAT adapter.'}
    $profile=Get-NetConnectionProfile -InterfaceIndex $interface.InterfaceIndex -ErrorAction SilentlyContinue
    $public=(!$profile -or $profile.NetworkCategory -ne 'Private')
    $ctx.State.HostIp=$hostIp
    $ctx.State.PublicNetwork=[bool]$public
    $domain="$server.$hostIp.nip.io"
    $ctx.State.DistroId=$registration.Id
    Save-InstallState $ctx
    Assert-DedicatedLinuxAccount $ctx
    $proof.Wsl2=$true
    Save-Proof
    $packageMount=GuestRoot @('wslpath','-a',$GuestPackages)
    $registryMount=GuestRoot @('wslpath','-a',(Join-Path $PSScriptRoot 'ms18-fixture-registry.py'))
    $stage=@'
set -eu
install -d -m 0755 /opt/mcctl-ms18-release
install -m 0644 "$1"/*.tgz /opt/mcctl-ms18-release/
install -m 0644 "$2" /opt/mcctl-ms18-release/registry.py
printf '%s\n' '@minecraft-docker:registry=http://127.0.0.1:49185/' | tee /root/.npmrc /etc/skel/.npmrc /etc/npmrc >/dev/null
cat > /etc/systemd/system/mcctl-peer-registry.service <<'EOF'
[Unit]
Description=Scoped unpublished mcctl fixture registry
[Service]
ExecStart=/usr/bin/python3 /opt/mcctl-ms18-release/registry.py
Restart=on-failure
[Install]
WantedBy=multi-user.target
EOF
systemctl enable --now mcctl-peer-registry
for try in $(seq 1 10); do
    if python3 -c 'import urllib.request; urllib.request.urlopen("http://127.0.0.1:49185/@minecraft-docker%2fmcctl", timeout=2).close()' >/dev/null 2>&1; then exit 0; fi
    sleep 1
done
exit 1
'@
    $stage=$stage.Replace("`r`n","`n")
    GuestRoot @('bash','-c',$stage,'--',$packageMount,$registryMount)|Out-Null
    Install-Provision $ctx
    $proof.GuestPrerequisites=$true
    Save-Proof
    'Applying the candidate installer Linux account credential.'
    $script:GuestWslOriginal=${function:Invoke-Wsl}
    function Invoke-Wsl([string[]]$Arguments,[AllowNull()][string]$InputLine,[switch]$AllowFailure,[string]$Executable,[scriptblock]$OnOutputLine) {
        if($Arguments[-1] -cne '/usr/sbin/chpasswd') { return (& $script:GuestWslOriginal @PSBoundParameters) }
        $wrapped=$Arguments[0..($Arguments.Length-2)]+@('bash','-c','exec /usr/sbin/chpasswd 2>&1')
        $attempt=& $script:GuestWslOriginal -Arguments $wrapped -InputLine $InputLine -AllowFailure
        if($attempt.ExitCode -ne 0){
            $safe=@(($attempt.Output -split '\r?\n') | Where-Object { $_ -match 'chpasswd:|pam_|Authentication token|Read-only file system|Permission denied|cannot open|Permission Denied' } |
                ForEach-Object { $_ -replace '(?i)\bpeerqa\b','[fixture account]' -replace 'FixtureLinux-[a-f0-9]{32}','[credential]' })
            if(!$safe.Count){$safe=@('No recognized Linux credential diagnostic was returned.')}
            throw ("Linux password command exited " + $attempt.ExitCode + ": " + ($safe -join ' '))
        }
        return $attempt
    }
    try {Set-NewDistroPassword $ctx} finally { Set-Item Function:\Invoke-Wsl $script:GuestWslOriginal }
    if(!$ctx.State.LinuxPasswordApplied){throw 'Linux fixture password was not applied.'}
    $proof.GuestPasswordApplied=$true
    Save-Proof
    'Checking the candidate CLI in the configured Linux account.'
    $version=Invoke-Linux $ctx @('bash','-c','exec mcctl --version 2>&1') -AllowFailure
    if($version.ExitCode -ne 0 -or $version.Output -notmatch '\b3\.3\.0\b'){throw ('Candidate CLI failed: '+$version.Output)}
    $proof.GuestReleaseInstalled=$true
    Save-Proof
    'Initializing the candidate dashboard and services.'
    $script:FixtureLinuxOriginal=${function:Invoke-Linux}
    function Invoke-Linux($Context,[string[]]$Command,$User=$Context.State.LinuxUser,[string]$InputLine,[switch]$AllowFailure,[scriptblock]$OnOutputLine) {
        $commandName=($Command | Select-Object -First 4 | Where-Object {$_ -notmatch '[@=]'}) -join ' '
        Write-Host "Guest service step: $commandName"
        $options=@{Context=$Context;User=$User;AllowFailure=$true;Command=@('bash','-c','exec timeout -k 5s 150s "$@" 2>&1','--')+$Command}
        if($PSBoundParameters.ContainsKey('InputLine')){$options.InputLine=$InputLine}
        if($OnOutputLine){$options.OnOutputLine=$OnOutputLine}
        $result=& $script:FixtureLinuxOriginal @options
        if(!$AllowFailure -and $result.ExitCode -ne 0){throw "Guest service step failed with code $($result.ExitCode): $commandName"}
        if($AllowFailure){return $result}
        return $result.Output
    }
    try {Install-McctlServices $ctx} finally { Set-Item Function:\Invoke-Linux $script:FixtureLinuxOriginal }
    'Waiting for the Windows localhost dashboard and the guest router.'
    Wait-McctlHealth $ctx
    $guestRoot="/home/$identityName/minecraft-servers"
    $versions=(Invoke-Linux $ctx @('npm','--prefix',"$guestRoot/.services",'list','--json','--depth','0')|ConvertFrom-Json)
    foreach($package in '@minecraft-docker/mcctl-api','@minecraft-docker/mcctl-console'){
        if($versions.dependencies.$package.version -cne '3.3.0'){throw "Unexpected installed candidate dependency $package"}
    }
    $proof.GuestServices=$true
    Save-Proof
    $clientSource=GuestRoot @('wslpath','-a',(Join-Path $PSScriptRoot 'ms18-tailscale-client.cjs'))
    GuestRoot @('install','-d','-m','0755',$clientDir)|Out-Null
    GuestRoot @('install','-m','0644',$clientSource,"$clientDir/client.cjs")|Out-Null
    GuestRoot @('npm','install','--prefix',$clientDir,'--no-audit','--no-fund','--save-exact','mineflayer@4.33.0')|Out-Null
    Game @('create',$server,'-t','VANILLA','-v','1.21.8','--no-start')|Out-Null
    Game @('config',$server,'MEMORY','2G')|Out-Null
    Game @('config',$server,'ONLINE_MODE','FALSE')|Out-Null
    Game @('config',$server,'VIEW_DISTANCE','4')|Out-Null
    Game @('config',$server,'SIMULATION_DISTANCE','4')|Out-Null
    Game @('start',$server)|Out-Null
    $wait=[DateTime]::UtcNow.AddMinutes(4)
    do {
        $gameStatus=Invoke-Linux $ctx @('docker','inspect','--format','{{.State.Status}}/{{.State.Health.Status}}',"mc-$server") -AllowFailure
        if($gameStatus.Output -eq 'running/healthy'){break}
        if($gameStatus.Output -like 'exited/*'){break}
        Start-Sleep -Seconds 3
    } until ([DateTime]::UtcNow -gt $wait)
    if($gameStatus.Output -ne 'running/healthy'){
        (Invoke-Linux $ctx @('bash','-c','exec docker logs --tail 25 "$1" 2>&1','--',"mc-$server") -AllowFailure).Output
        throw 'Vanilla fixture failed on the clean runner.'
    }
    $adapterSource=GuestRoot @('wslpath','-a',(Join-Path $PSScriptRoot 'ms18-tailscale-compose.mjs'))
    $adapterPath="$guestRoot/.services/ms18-tailscale-compose.mjs"
    Invoke-Linux $ctx @('install','-m','0644',$adapterSource,$adapterPath)|Out-Null
    $network='minecraft-net'
    $subnetJson=Invoke-Linux $ctx @('docker','network','inspect',$network,'--format','{{json .IPAM.Config}}')
    $subnet=@(($subnetJson|ConvertFrom-Json)|Where-Object {$_.Subnet -match '^\d+\.\d+\.\d+\.\d+/'} | Select-Object -First 1).Subnet
    if(!$subnet){throw 'The production Minecraft network has no IPv4 subnet.'}
    $sidecarInfo=(Invoke-Linux $ctx @('node',$adapterPath,$guestRoot,$subnet)|ConvertFrom-Json)
    if($sidecarInfo.composeService -ne 'added' -or !$sidecarInfo.fixedAddress){throw 'The packaged adapter did not produce a fixed sidecar profile.'}
    $proof.ProductionSidecarConfig=$true
    Save-Proof
    $launch=Invoke-Linux $ctx @('bash','-c','exec timeout 150 docker compose --project-directory "$1" --profile tailscale up -d --no-deps tailscale 2>&1','--',$guestRoot) -AllowFailure
    if($launch.ExitCode -ne 0){throw ('Sidecar launch failed: '+$launch.Output)}
    $until=[DateTime]::UtcNow.AddSeconds(30)
    do {
        $status=Invoke-Linux $ctx @('mcctl','tailscale','status','--json') -AllowFailure
        if($status.ExitCode -eq 0){
            $details=$status.Output|ConvertFrom-Json
            if($details.container -ceq 'running'){break}
        }
        Start-Sleep -Seconds 1
    } until ([DateTime]::UtcNow -gt $until)
    if($details.container -cne 'running' -or $details.online -ne $false){throw 'Expected the genuine sidecar to run without enrollment.'}
    $proof.SidecarNotEnrolled=$true

    $hosts=GuestRoot @('docker','exec','mcctl-tailscale','/bin/cat','/etc/hosts')
    if($hosts -notmatch '(?m)^(\d{1,3}(?:\.\d{1,3}){3})[ \t]+host\.docker\.internal(?:[ \t]|\r?$)'){
        throw 'Docker did not materialize the production host-gateway entry.'
    }
    $consoleTarget=$Matches[1]
    $netFormat='{{json .NetworkSettings.Networks}}'
    $sidecarIp=((GuestRoot @('docker','inspect','--format',$netFormat,'mcctl-tailscale'))|ConvertFrom-Json).$network.IPAddress
    $routerIp=((GuestRoot @('docker','inspect','--format',$netFormat,'mc-router'))|ConvertFrom-Json).$network.IPAddress
    $sidecarPid=GuestRoot @('docker','inspect','--format','{{.State.Pid}}','mcctl-tailscale')
    if(!$routerIp -or $sidecarIp -cne $sidecarInfo.ip -or $sidecarPid -notmatch '^[1-9]\d*$'){
        throw 'Could not verify the live target addresses and actual sidecar namespace.'
    }
    $proof.TargetsOnRealSidecar=$true
    Save-Proof
    $clientConf=@{consoleTarget=$consoleTarget;routerTarget=$routerIp;peer=$sidecarIp;adminEmail=$ctx.State.AdminEmail;password=$safePassword;player=$player;routingName=$domain}|ConvertTo-Json -Compress
    GuestRoot @('bash','-c','umask 077; cat > "$1"','--',"$clientDir/fixture.json") -InputLine $clientConf|Out-Null
    $clientResult=Invoke-Wsl -Arguments @('--distribution',$name,'--user','root','--exec','bash','-c','exec "$@" 2>&1','--','nsenter',"--net=/proc/$sidecarPid/ns/net",'--','/usr/bin/node',"$clientDir/client.cjs","$clientDir/fixture.json") -AllowFailure
    if($clientResult.ExitCode -ne 0){throw ('The client inside the sidecar network namespace failed: '+$clientResult.Output)}
    $result=$clientResult.Output|ConvertFrom-Json
    if(!$result.separateAddress -or !$result.dashboardLogin -or !$result.spawned -or !$result.apiPrivate -or $result.player -cne $player){
        throw 'The sidecar upstream checks did not all pass.'
    }
    $proof.SidecarDashboardLogin=$true
    $proof.SidecarMinecraftJoin=$true
    $proof.PrivateApiInaccessible=$true
    $logs=Invoke-Linux $ctx @('docker','logs','--tail','150',"mc-$server")
    if($logs -notmatch 'MS18PeerPlayer joined the game'){throw 'Vanilla did not log the test player.'}
    $proof.GameLog=$true
    Save-Proof
    'The authenticated dashboard and a live Vanilla world were reached from the real unenrolled Tailscale sidecar network namespace.'
    $guestAddress=Get-GuestAddress $ctx
    $owner=[pscustomobject]@{Id=[guid]::NewGuid().ToString();Sid=$identity.User.Value;Distro=$name;DistroId=$registration.Id;Mode='new';HostIp=$hostIp;Destination=$guestAddress;NoAutoStart=$true;KeepAwake=$false;PublicNetwork=$false;DisableLanConsole=$true;DisableLanMinecraft=$true;LanPorts=@()}
    Invoke-McctlMachineLock { Invoke-MachineSetup $owner $root }
    $ctx.State.Completed=@('Preflight','WSL','Distribution','Provision','Services','Verify','System')
    $ctx.State.NoAutoStart=$true
    $ctx.State.DisableLanConsole=$true
    $ctx.State.DisableLanMinecraft=$true
    $ctx.State.Integration=Get-MachineState
    Save-InstallState $ctx

    $powershell=Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'
    $facadeArguments=@('-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',(Join-Path $root 'tailscale.ps1'),'-Action','status','-Json')
    $status=Invoke-Wsl -Executable $powershell -Arguments $facadeArguments -AllowFailure
    if($status.ExitCode -ne 0){throw ('Packaged PowerShell status failed: '+$status.Output)}
    $reported=$status.Output|ConvertFrom-Json
    if($reported.container -cne 'running' -or $reported.online -ne $false -or 'authUrl' -in $reported.PSObject.Properties.Name){
        throw 'The PowerShell status did not show the owned unenrolled sidecar with filtered fields.'
    }
    $proof.OwnedPowerShellStatus=$true
    Save-Proof

    $npmPackage=Join-Path $Artifacts 'minecraft-docker-mcctl-wsl-3.3.0.tgz'
    if((Get-FileHash -LiteralPath $npmPackage).Hash -cne '3ECB30E8E20FE22BB94395498897F3A9D2CFF5F35DD6248E95D9B2E565359A2A'){throw 'Unexpected npm candidate digest.'}
    $env:npm_config_cache=Join-Path $lab 'npm-cache'
    Push-Location -LiteralPath $lab
    try {
        $npmVersion=(npm.cmd exec --yes --ignore-scripts --package $npmPackage -- mcctl-wsl --version) -join [Environment]::NewLine
        if($LASTEXITCODE -or $npmVersion.Trim() -cne '3.3.0'){throw 'Windows npm candidate failed.'}
        $installed=@(Get-ChildItem -LiteralPath (Join-Path $env:npm_config_cache '_npx') -Directory | ForEach-Object {
            Join-Path $_.FullName 'node_modules/@minecraft-docker/mcctl-wsl/src/index.mjs'
        } | Where-Object {Test-Path -LiteralPath $_ -PathType Leaf})
        if($installed.Count -ne 1){throw 'Expected a single exact npm candidate.'}
        $node=(Get-Command node.exe -ErrorAction Stop).Source
        $npmStatus=Invoke-Wsl -Executable $node -Arguments @($installed[0],'tailscale','status','--locale','ja') -AllowFailure
        $npmStop=Invoke-Wsl -Executable $node -Arguments @($installed[0],'tailscale','stop','--locale','ko') -AllowFailure
        if($npmStatus.ExitCode -ne 0 -or $npmStatus.Output -cnotmatch 'Tailscale を設定するには'){throw 'Japanese npm status did not identify the optional unenrolled sidecar.'}
        $proof.NpmLocalizedStatus=$true
        if($npmStop.ExitCode -ne 0 -or $npmStop.Output -cnotmatch 'Tailscale을 중지했습니다'){throw 'The Korean npm stop command did not succeed.'}
    } finally {Pop-Location}
    $statusAfter=Invoke-Wsl -Executable $powershell -Arguments $facadeArguments -AllowFailure
    if($statusAfter.ExitCode -ne 0 -or ($statusAfter.Output|ConvertFrom-Json).container -cne 'exited'){throw 'The npm action did not stop the actual sidecar.'}
    $proof.NpmStoppedSidecar=$true
    $proof.DashboardAfterStop=[bool](Test-McctlHealth $ctx)
    $proof.NoWindowsInboundRules=!(Get-NetFirewallRule -Name mcctl-console,mcctl-router -ErrorAction SilentlyContinue) -and
        !(Get-ForwardTarget $hostIp 5000) -and !(Get-ForwardTarget $hostIp 25565)
    Save-Proof
    if(!$proof.DashboardAfterStop -or !$proof.NoWindowsInboundRules){throw 'The Windows Tailscale controls changed local service health or inbound access.'}
    'The packaged PowerShell and localized npm controls observed and stopped the owned sidecar. Local services stayed ready without Windows inbound rules.'
    Game @('stop',$server)|Out-Null
}finally{
    try{
        if($owner -and (Get-MachineState).Id -ceq $owner.Id){
            Invoke-McctlMachineLock { Invoke-MachineSetup $owner $root -Remove }
            if((Get-MachineState) -or (Get-NetFirewallRule -Name mcctl-console,mcctl-router -ErrorAction SilentlyContinue) -or
                (Get-ForwardTarget $hostIp 5000) -or (Get-ForwardTarget $hostIp 25565)){
                throw 'An owned integration resource survived.'
            }
            $proof.Removed=$true
        }
    }catch{$cleanup+=$_.Exception.Message}
    if($registration){
        try{
            $live=Find-Distribution $name
            if($live -and $live.Id -ceq $registration.Id){
                if($peerCreated){GuestRoot @('ip','netns','delete',$namespace)|Out-Null}
                Invoke-Wsl -Arguments @('--unregister',$name)|Out-Null
                $proof.Removed=!(Find-Distribution $name) -and !(Get-MachineState)
            }
        }catch{$cleanup+=$_.Exception.Message}
    }
    if($settingsCreated){
        try {Restore-WslSettings $ctx}catch{$cleanup+=$_.Exception.Message}
        if($settingsExisted){[IO.File]::WriteAllBytes($wslConfig,$settingsBackup)}
        else{[IO.File]::Delete($wslConfig)}
    }
    foreach($secret in 'credentials.clixml','resume.clixml'){[IO.File]::Delete((Join-Path $stateDir $secret))}
    Save-Proof
    if($cleanup.Count){throw ($cleanup -join [Environment]::NewLine)}
}
