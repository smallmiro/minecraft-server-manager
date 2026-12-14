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
$receiptPath=Join-Path $env:RUNNER_TEMP 'ms18-private-profile-result.json'
$proof=[ordered]@{Windows=(Get-CimInstance Win32_OperatingSystem).Caption;ZipSha256=$zipSha;Wsl2=$false;GuestPrerequisites=$false;GuestPasswordApplied=$false;IndependentPeer=$false;GuestReleaseInstalled=$false;GuestServices=$false;TestIdentityRoute=$false;InitialCategory='';DefaultPrivateRules=$false;PublicDashboardBlocked=$false;PublicMinecraftBlocked=$false;PrivateDashboardTcp=$false;PrivateMinecraftTcp=$false;PrivateDashboardLogin=$false;PrivateMinecraftWorld=$false;ApiPrivate=$false;GameLog=$false;DeniedAgainOnPublic=$false;ProfileRestored=$false;Removed=$false}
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
$initialCategory=$null
$categoryRoute=$null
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
    $clientSource=GuestRoot @('wslpath','-a',(Join-Path $PSScriptRoot 'ms18-idle-client.cjs'))
    GuestRoot @('install','-d','-m','0755',$clientDir)|Out-Null
    GuestRoot @('install','-m','0644',$clientSource,"$clientDir/client.cjs")|Out-Null
    GuestRoot @('npm','install','--prefix',$clientDir,'--no-audit','--no-fund','--save-exact','mineflayer@4.33.0')|Out-Null
    $addressPlan=@'
import ipaddress,json,subprocess
data=json.loads(subprocess.check_output(["ip","-j","-4","address","show","dev","eth0"]))[0]["addr_info"]
iface=ipaddress.ip_interface(data[0]["local"]+"/"+str(data[0]["prefixlen"]))
assert iface.network.num_addresses >= 16
print(str(iface.network.broadcast_address-5)+"/"+str(iface.network.prefixlen))
'@
    $peerCidr=GuestRoot @('python3','-') -InputLine $addressPlan
    $peerIp=$peerCidr.Split('/')[0]
    if($peerIp -in @($hostIp,(Get-GuestAddress $ctx)) -or !(Test-WslNatPeer $peerIp)){
        throw 'Could not allocate a separate fixture address.'
    }
    GuestRoot @('ip','netns','add',$namespace)|Out-Null
    $peerCreated=$true
    $link=Invoke-Wsl -Arguments @('--distribution',$name,'--user','root','--exec','bash','-c','exec ip link add link eth0 name ms18peer0 type ipvlan mode l2 2>&1') -AllowFailure
    if($link.ExitCode -ne 0){throw ('WSL runner could not create the IPvlan peer: '+$link.Output)}
    GuestRoot @('ip','link','set','ms18peer0','netns',$namespace)|Out-Null
    GuestRoot @('ip','-n',$namespace,'addr','add',$peerCidr,'dev','ms18peer0')|Out-Null
    GuestRoot @('ip','-n',$namespace,'link','set','lo','up')|Out-Null
    GuestRoot @('ip','-n',$namespace,'link','set','ms18peer0','up')|Out-Null
    $peerRoute=GuestRoot @('ip','-n',$namespace,'-4','route','get',$hostIp)
    if($peerRoute -notmatch ('src\s+'+[regex]::Escape($peerIp)+'(?:\s|$)')){throw 'Peer route does not select its assigned address.'}
    $proof.IndependentPeer=$true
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
    function Set-FixtureProfile([string]$Category) {
        Set-NetConnectionProfile -InterfaceIndex $interface.InterfaceIndex -NetworkCategory $Category
        $deadline=(Get-Date).AddSeconds(15)
        do {
            $live=Get-NetConnectionProfile -InterfaceIndex $interface.InterfaceIndex -ErrorAction SilentlyContinue
            if($live.NetworkCategory -eq $Category){return}
            Start-Sleep -Seconds 1
        } while((Get-Date) -lt $deadline)
        throw "The WSL network profile did not become $Category."
    }

    function Test-GuestPeerPorts {
        $probe=@'
import json
import socket
import sys

results = {}
for port in (5000, 25565):
    try:
        with socket.create_connection((sys.argv[1], port), timeout=3):
            results[str(port)] = True
    except OSError:
        results[str(port)] = False
print(json.dumps(results))
'@
        $request=Invoke-Wsl -Arguments @('--distribution',$name,'--user','root','--exec','ip','netns','exec',$namespace,
            'python3','-c',$probe.Replace([string][char]13,''),$hostIp)
        return $request.Output|ConvertFrom-Json
    }

    $category=Get-NetConnectionProfile -InterfaceIndex $interface.InterfaceIndex -ErrorAction SilentlyContinue
    if(!$category -and !(Get-NetRoute -DestinationPrefix '0.0.0.0/0' -InterfaceIndex $interface.InterfaceIndex -ErrorAction SilentlyContinue)){
        # A low-priority test route gives NLA a gateway identity for this virtual adapter.
        $categoryRoute=New-NetRoute -DestinationPrefix '0.0.0.0/0' -InterfaceIndex $interface.InterfaceIndex -NextHop $peerIp -RouteMetric 64000 -PolicyStore ActiveStore
        $proof.TestIdentityRoute=$true
        Save-Proof
        $deadline=(Get-Date).AddSeconds(30)
        do {
            $category=Get-NetConnectionProfile -InterfaceIndex $interface.InterfaceIndex -ErrorAction SilentlyContinue
            if($category){break}
            Start-Sleep -Seconds 1
        } while((Get-Date) -lt $deadline)
    }
    if(!$category -or $category.NetworkCategory -notin 'Public','Private'){throw 'Windows did not classify the test WSL adapter as a configurable network.'}
    $initialCategory=[string]$category.NetworkCategory
    $proof.InitialCategory=$initialCategory
    Set-FixtureProfile 'Public'
    $publicPolicy=Get-NetFirewallProfile -Name Public -PolicyStore ActiveStore
    $privatePolicy=Get-NetFirewallProfile -Name Private -PolicyStore ActiveStore
    if($publicPolicy.Enabled -ne 'True' -or $privatePolicy.Enabled -ne 'True'){throw 'The disposable fixture requires Windows Firewall enabled on both profiles.'}

    $guestAddress=Get-GuestAddress $ctx
    $owner=[pscustomobject]@{Id=[guid]::NewGuid().ToString();Sid=$identity.User.Value;Distro=$name;DistroId=$registration.Id;Mode='new';HostIp=$hostIp;Destination=$guestAddress;NoAutoStart=$true;KeepAwake=$false;PublicNetwork=$false;DisableLanConsole=$false;DisableLanMinecraft=$false;LanPorts=@(5000,25565)}
    Invoke-McctlMachineLock { Invoke-MachineSetup $owner $root }
    if(!(Test-McctlLanResources (Get-MachineState) $guestAddress)){throw 'Default Windows LAN rules failed verification.'}
    $rules=@(Get-NetFirewallRule -Name mcctl-console,mcctl-router)
    if($rules.Count -ne 2 -or ($rules|Where-Object {$_.Profile -ne 'Private' -or $_.Enabled -ne 'True'})){throw 'Expected only enabled installer-owned Private rules.'}
    $proof.DefaultPrivateRules=$true
    $blocked=Test-GuestPeerPorts
    $proof.PublicDashboardBlocked=$blocked.'5000' -eq $false
    $proof.PublicMinecraftBlocked=$blocked.'25565' -eq $false
    Save-Proof
    if(!$proof.PublicDashboardBlocked -or !$proof.PublicMinecraftBlocked){throw 'The independent client reached a Private-only port from the Public profile.'}

    Set-FixtureProfile 'Private'
    $open=Test-GuestPeerPorts
    $proof.PrivateDashboardTcp=$open.'5000' -eq $true
    $proof.PrivateMinecraftTcp=$open.'25565' -eq $true
    Save-Proof
    if(!$proof.PrivateDashboardTcp -or !$proof.PrivateMinecraftTcp){throw 'The independent client could not reach the ports after the test adapter became Private.'}

    $clientConf=@{host=$hostIp;peer=$peerIp;routingName=$domain;adminEmail=$ctx.State.AdminEmail;password=$safePassword;player='MS18PrivatePlayer'}|ConvertTo-Json -Compress
    GuestRoot @('bash','-c','umask 077; cat > "$1"','--',"$clientDir/fixture.json") -InputLine $clientConf|Out-Null
    $client=Invoke-Wsl -Arguments @('--distribution',$name,'--user','root','--exec','bash','-c','exec "$@" 2>&1','--','ip','netns','exec',$namespace,'/usr/bin/node',"$clientDir/client.cjs","$clientDir/fixture.json") -AllowFailure
    if($client.ExitCode -ne 0){throw ('The Private client failed: '+$client.Output)}
    $details=$client.Output|ConvertFrom-Json
    $proof.PrivateDashboardLogin=$details.separateAddress -eq $true -and $details.dashboardLogin -eq $true
    $proof.PrivateMinecraftWorld=$details.separateAddress -eq $true -and $details.spawned -eq $true -and $details.player -ceq 'MS18PrivatePlayer'
    $proof.ApiPrivate=$details.apiPrivate -eq $true
    $logs=(Invoke-Linux $ctx @('bash','-c','exec docker logs --tail 100 "$1" 2>&1','--',"mc-$server"))
    $proof.GameLog=$logs -match 'MS18PrivatePlayer joined the game'
    Save-Proof
    if(!$proof.PrivateDashboardLogin -or !$proof.PrivateMinecraftWorld -or !$proof.ApiPrivate -or !$proof.GameLog){
        throw 'The complete Private-only applications check failed.'
    }

    Set-FixtureProfile 'Public'
    $blockedAgain=Test-GuestPeerPorts
    $proof.DeniedAgainOnPublic=$blockedAgain.'5000' -eq $false -and $blockedAgain.'25565' -eq $false
    Save-Proof
    if(!$proof.DeniedAgainOnPublic){throw 'The independent client still connected after the test adapter returned to Public.'}
    'The independent IPv4 client was blocked on Public, authenticated to the dashboard and entered the Minecraft world on Private, and was blocked again on Public.'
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
    if($initialCategory){
        try { Set-NetConnectionProfile -InterfaceIndex $interface.InterfaceIndex -NetworkCategory $initialCategory; $proof.ProfileRestored=$true }
        catch { $cleanup+=$_.Exception.Message }
    }
    if($categoryRoute){
        try { Remove-NetRoute -InputObject $categoryRoute -Confirm:$false }
        catch { $cleanup+=$_.Exception.Message }
    }
    if($registration){
        try{
            $live=Find-Distribution $name
            if($live -and $live.Id -ceq $registration.Id){
                if($peerCreated){GuestRoot @('ip','netns','delete',$namespace)|Out-Null}
                Invoke-Wsl -Arguments @('--unregister',$name)|Out-Null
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
