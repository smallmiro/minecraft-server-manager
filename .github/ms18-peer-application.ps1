#requires -Version 5.1
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Artifacts,
    [Parameter(Mandatory)][string]$GuestPackages
)

$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
if($env:GITHUB_ACTIONS -cne 'true' -or
    !([Security.Principal.WindowsPrincipal]::new($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){
    throw 'Use only a disposable elevated hosted runner.'
}
$lab=Join-Path $env:RUNNER_TEMP ('mcctl-peer-'+[guid]::NewGuid().ToString('N').Substring(0,8))
$zip=Join-Path $Artifacts 'mcctl-wsl-3.3.0.zip'
$zipSha=(Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash
if($zipSha -ine '26B11C98F64DF47E65752E690739F9ABE821288A94EF11FE883AF63BB8415387'){throw 'Unexpected Windows candidate archive.'}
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
$receiptPath=Join-Path $env:RUNNER_TEMP 'ms18-virtual-peer-result.json'
$proof=[ordered]@{Windows=(Get-CimInstance Win32_OperatingSystem).Caption;ZipSha256=$zipSha;Wsl2=$false;GuestReleaseInstalled=$false;GuestServices=$false;HostFirewall=$false;PublicProfileOptIn=$false;DashboardFromPeer=$false;GameFromPeer=$false;GameLog=$false;ApiPrivate=$false;Removed=$false}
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

$env:DOCKER_CONTEXT=$null
$env:DOCKER_HOST=$null
Start-Service -Name docker
if((docker info --format '{{.OSType}}') -cne 'windows' -or $LASTEXITCODE){throw 'Windows client engine unavailable.'}
$network=docker network inspect nat | ConvertFrom-Json
if($LASTEXITCODE -or $network[0].Driver -cne 'nat'){throw 'Windows client NAT unavailable.'}
$hostIp=@($network[0].IPAM.Config | Where-Object Gateway)[0].Gateway
$interface=Get-NetIPAddress -AddressFamily IPv4 -IPAddress $hostIp -ErrorAction Stop | Select-Object -First 1
if($hostIp -notmatch '^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)'){throw 'Client gateway must be private.'}
$profile=Get-NetConnectionProfile -InterfaceIndex $interface.InterfaceIndex -ErrorAction SilentlyContinue
$public=(!$profile -or $profile.NetworkCategory -ne 'Private')
$proof.PublicProfileOptIn=[bool]$public
$clientDir=Join-Path $lab 'peer-client'
[IO.Directory]::CreateDirectory($clientDir)|Out-Null
$node=(Get-Command node.exe).Source
Copy-Item -LiteralPath $node -Destination (Join-Path $clientDir 'node.exe')
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'ms18-virtual-client.cjs') -Destination (Join-Path $clientDir 'client.cjs')
npm.cmd install --prefix $clientDir --no-audit --no-fund --save-exact mineflayer@4.33.0
if($LASTEXITCODE){throw 'Peer dependency installation failed.'}
$image='mcr.microsoft.com/windows/servercore:ltsc2025'
docker pull --quiet $image
if($LASTEXITCODE){throw 'Cannot pull the isolated Windows client image.'}

$name='mcctl-peer-lab'
$identityName='peerqa'
$player='MS18PeerPlayer'
$server='ms18realm'
$domain="$server.$hostIp.nip.io"
$safePassword='FixturePeer-'+[guid]::NewGuid().ToString('N')
$secureLinux=ConvertTo-SecureString ('FixtureLinux-'+[guid]::NewGuid().ToString('N')) -AsPlainText -Force
$ctx=New-InstallContext $stateDir $root @{
    DistroName=$name;LinuxUser=$identityName;McctlSpec='3.3.0';AdminName='Peer Fixture';AdminEmail='mcctl-peer@example.test'
    HostIp=$hostIp;Locale='en';NoAutoStart=$true;NoTelemetry=$true;LanConsole='Enabled';LanMinecraft='Enabled';PublicNetwork=[bool]$public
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
$container='ms18-app-peer'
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
    if curl -fsS http://127.0.0.1:49185/@minecraft-docker%2fmcctl >/dev/null; then exit 0; fi
    sleep 1
done
exit 1
'@
    $stage=$stage.Replace("`r`n","`n")
    GuestRoot @('bash','-c',$stage,'--',$packageMount,$registryMount)|Out-Null
    Install-Provision $ctx
    Set-NewDistroPassword $ctx
    if((Invoke-Linux $ctx @('mcctl','--version')) -notmatch '\b3\.3\.0\b'){throw 'Unexpected installed mcctl candidate.'}
    $proof.GuestReleaseInstalled=$true
    Save-Proof
    Install-McctlServices $ctx
    Wait-McctlHealth $ctx
    $guestRoot="/home/$identityName/minecraft-servers"
    $versions=(Invoke-Linux $ctx @('npm','--prefix',"$guestRoot/.services",'list','--json','--depth','0')|ConvertFrom-Json)
    foreach($package in '@minecraft-docker/mcctl-api','@minecraft-docker/mcctl-console'){
        if($versions.dependencies.$package.version -cne '3.3.0'){throw "Unexpected installed candidate dependency $package"}
    }
    $proof.GuestServices=$true
    Save-Proof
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
    $guestAddress=Get-GuestAddress $ctx
    $owner=[pscustomobject]@{Id=[guid]::NewGuid().ToString();Sid=$identity.User.Value;Distro=$name;DistroId=$registration.Id;Mode='new';HostIp=$hostIp;Destination=$guestAddress;NoAutoStart=$true;KeepAwake=$false;PublicNetwork=[bool]$public;DisableLanConsole=$false;DisableLanMinecraft=$false;LanPorts=@(5000,25565)}
    Invoke-McctlMachineLock { Invoke-MachineSetup $owner $root }
    if(!(Test-McctlLanResources (Get-MachineState) $guestAddress)){throw 'Windows LAN rules failed verification.'}
    $proof.HostFirewall=$true
    Save-Proof
    $clientConf=@{host=$hostIp;routingName=$domain;adminEmail=$ctx.State.AdminEmail;password=$safePassword}|ConvertTo-Json -Compress
    [IO.File]::WriteAllText((Join-Path $clientDir 'fixture.json'),$clientConf,[Text.UTF8Encoding]::new($false))
    $clientResult=docker run --rm --name $container --isolation=hyperv --network nat --mount "type=bind,source=$clientDir,target=C:\peer,readonly" --entrypoint 'C:\peer\node.exe' $image 'C:\peer\client.cjs' 'C:\peer\fixture.json'
    if($LASTEXITCODE){throw 'The isolated client failed to reach the dashboard or world.'}
    $details=$clientResult|ConvertFrom-Json
    if(!$details.separateAddress -or !$details.dashboardLogin -or !$details.spawned -or $details.player -cne $player){
        throw 'The isolated client proof is incomplete.'
    }
    $proof.DashboardFromPeer=$true
    $proof.GameFromPeer=$true
    $proof.ApiPrivate=[bool]$details.apiPrivate
    $logs=(Invoke-Linux $ctx @('bash','-c','exec docker logs --tail 100 "$1" 2>&1','--',"mc-$server"))
    if($logs -notmatch 'MS18PeerPlayer joined the game'){throw 'Vanilla did not log the peer joining.'}
    $proof.GameLog=$true
    Save-Proof
    'The virtual Windows client authenticated at the dashboard and joined the real Vanilla world via the Windows LAN address.'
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
    try{
        $id=docker ps --all --filter "name=^/$container`$" --format '{{.ID}}'
        if($id){docker rm -f $id|Out-Null}
    }catch{$cleanup+=$_.Exception.Message}
    if($registration){
        try{
            $live=Find-Distribution $name
            if($live -and $live.Id -ceq $registration.Id){Invoke-Wsl -Arguments @('--unregister',$name)|Out-Null}
        }catch{$cleanup+=$_.Exception.Message}
    }
    if($settingsCreated){
        try {Restore-WslSettings $ctx}catch{$cleanup+=$_.Exception.Message}
        if($settingsExisted){[IO.File]::WriteAllBytes($wslConfig,$settingsBackup)}
        else{[IO.File]::Delete($wslConfig)}
    }
    [IO.File]::Delete((Join-Path $clientDir 'fixture.json'))
    foreach($secret in 'credentials.clixml','resume.clixml'){[IO.File]::Delete((Join-Path $stateDir $secret))}
    Save-Proof
    if($cleanup.Count){throw ($cleanup -join [Environment]::NewLine)}
}
