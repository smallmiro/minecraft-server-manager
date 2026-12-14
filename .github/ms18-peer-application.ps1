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
if($zipRecord.Count -ne 2 -or $zipRecord[1] -cne 'mcctl-wsl-3.3.0.zip' -or $zipSha -ine $zipRecord[0]){throw 'Unexpected Windows candidate archive.'}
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
$proof=[ordered]@{Windows=(Get-CimInstance Win32_OperatingSystem).Caption;ZipSha256=$zipSha;Wsl2=$false;GuestPrerequisites=$false;GuestPasswordApplied=$false;IndependentPeer=$false;GuestReleaseInstalled=$false;GuestServices=$false;HostFirewall=$false;PublicProfileOptIn=$false;DashboardFromPeer=$false;GameFromPeer=$false;GameLog=$false;ApiPrivate=$false;RegisteredTasksRan=$false;RecoveredDashboard=$false;RefreshedTaskForwarding=$false;Removed=$false}
function Save-Proof {
    [IO.File]::WriteAllText($receiptPath,($proof|ConvertTo-Json -Depth 5),[Text.UTF8Encoding]::new($false))
}
Save-Proof
"Hosted agent session: $([Diagnostics.Process]::GetCurrentProcess().SessionId)."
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
    Locale='en';NoAutoStart=$false;NoTelemetry=$true;LanConsole='Enabled';LanMinecraft='Enabled'
}
$ctx.State|Add-Member NoteProperty LinuxAccountChecked $false
Save-LinuxCredential $ctx $secureLinux
$ctx.Password=$safePassword
$wslConfig=Join-Path $HOME '.wslconfig'
$settingsExisted=[IO.File]::Exists($wslConfig)
$fixtureConfig="[wsl2]`r`nnetworkingMode=nat`r`n"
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
    [IO.File]::WriteAllText($wslConfig,$fixtureConfig)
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
    $proof.PublicProfileOptIn=[bool]$public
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
    $addressPlan=@"
import ipaddress
network = ipaddress.ip_network('$hostIp/$($interface.PrefixLength)', strict=False)
print(network.broadcast_address - 5)
"@
    $peerIp=(GuestRoot @('python3','-') -InputLine $addressPlan).Trim()
    $guestAddress=Get-GuestAddress $ctx
    if($peerIp -in @($hostIp,$guestAddress) -or !(Test-WslNatPeer $peerIp)){throw 'Could not select a disposable stale NAT destination.'}
    $owner=[pscustomobject]@{Id=[guid]::NewGuid().ToString();Sid=$identity.User.Value;Distro=$name;DistroId=$registration.Id;Mode='new';HostIp=$hostIp;Destination=$guestAddress;NoAutoStart=$false;KeepAwake=$false;PublicNetwork=[bool]$public;DisableLanConsole=$false;DisableLanMinecraft=$false;LanPorts=@(5000,25565)}
    Invoke-McctlMachineLock { Invoke-MachineSetup $owner $root }
    if(!(Test-McctlLanResources (Get-MachineState) $guestAddress)){throw 'Windows LAN rules failed verification.'}
    $proof.HostFirewall=$true
    Save-Proof
    'Candidate services and Windows rules are ready. Testing the two registered owner tasks.'
    $ctx.State.Completed=@('Preflight','WSL','Distribution','Provision','Services','Verify','System')
    $ctx.State.Integration=Get-MachineState
    Save-InstallState $ctx
    $ctx.State.Integration.Tasks | ForEach-Object {
        $task=Get-ScheduledTask -TaskName $_ -TaskPath '\'
        if(!(Test-LoginJob $ctx.State.Integration $task $_)){throw "Invalid fixture login task $_"}
    }
    Invoke-McctlMachineLock { Set-McctlForward (Get-MachineState) $peerIp }
    if((Get-ForwardTarget $hostIp 5000) -cne "$peerIp/5000"){throw 'The forwarding recovery fixture was not seeded.'}
    Remove-ItemProperty -LiteralPath 'HKCU:\Volatile Environment' -Name "mcctl-$($owner.Id)" -ErrorAction SilentlyContinue
    Invoke-Wsl -Arguments @('--terminate',$name)|Out-Null
    $taskStart=Get-Date
    'Starting both registered tasks after terminating only the fixture distro.'
    Start-ScheduledTask -TaskName 'mcctl-boot' -TaskPath '\'
    Start-ScheduledTask -TaskName 'mcctl-forward' -TaskPath '\'
    $bootLog=Join-Path $stateDir 'boot.log'
    $until=[DateTime]::UtcNow.AddMinutes(4)
    $ran=$false
    $forwarded=$false
    do {
        $bootTask=Get-ScheduledTaskInfo -TaskName 'mcctl-boot' -TaskPath '\'
        $forwardTask=Get-ScheduledTaskInfo -TaskName 'mcctl-forward' -TaskPath '\'
        $ran=$bootTask.LastRunTime -ge $taskStart.AddSeconds(-2) -and $forwardTask.LastRunTime -ge $taskStart.AddSeconds(-2) -and
            $bootTask.LastTaskResult -eq 0 -and $forwardTask.LastTaskResult -eq 0
        $ready=(Test-Path -LiteralPath $bootLog) -and ((Get-Content -LiteralPath $bootLog -Raw) -match 'Console ready')
        $bootAddress=Read-BootAddress (Get-MachineState)
        $forwarded=$bootAddress -and $bootAddress -cne $peerIp -and (Get-ForwardTarget $hostIp 5000) -ceq "$bootAddress/5000" -and
            (Get-ForwardTarget $hostIp 25565) -ceq "$bootAddress/25565"
        if($ran -and $ready -and $forwarded){break}
        Start-Sleep -Seconds 3
    } until ([DateTime]::UtcNow -gt $until)
    $proof.RegisteredTasksRan=[bool]$ran
    $proof.RefreshedTaskForwarding=[bool]$forwarded
    $proof.RecoveredDashboard=[bool]($ready -and (Test-ConsoleHttp))
    Save-Proof
    if(!$proof.RegisteredTasksRan -or !$proof.RecoveredDashboard -or !$proof.RefreshedTaskForwarding){
        if(Test-Path -LiteralPath $bootLog){Get-Content -LiteralPath $bootLog -Tail 8 | Write-Host}
        throw "Task runtime recovery incomplete (boot result $($bootTask.LastTaskResult); forwarding result $($forwardTask.LastTaskResult))."
    }
    'Task Scheduler ran both installed owner actions after WSL termination, restored the dashboard, and replaced the stale forwarding destination.'
    $proof.ManualStart=$false
    $proof.UninstallKeptDistro=$false
    $proof.UninstallRestoredWindows=$false
    Save-Proof

    Invoke-McctlMachineLock { Set-McctlForward (Get-MachineState) $peerIp }
    Invoke-Wsl -Arguments @('--terminate',$name)|Out-Null
    'Starting the exact packaged PowerShell entry point on the stopped guest.'
    & (Join-Path $root 'start.ps1') -Locale en
    $manualAddress=Get-GuestAddress $ctx
    if(!(Test-McctlHealth $ctx) -or !(Test-McctlLanResources (Get-MachineState) $manualAddress)){
        throw 'Packaged start did not restore both the dashboard and Windows forwarding.'
    }
    $proof.ManualStart=$true
    Save-Proof

    $dataDirectory="$guestRoot/servers/ms18-uninstall/world"
    $dataFile="$dataDirectory/retention-probe.txt"
    $expectedData=[guid]::NewGuid().ToString('N')
    Invoke-Linux $ctx @('mkdir','-p',$dataDirectory)|Out-Null
    Invoke-Linux $ctx @('bash','-c','cat > "$1"','--',$dataFile) -InputLine $expectedData|Out-Null
    $bootDirectory=Get-BootDirectory (Get-MachineState)
    $credentialPath=Join-Path $stateDir 'credentials.clixml'
    $removalSecret=ConvertTo-SecureString ('Removal-fixture-'+[guid]::NewGuid().ToString('N')) -AsPlainText -Force
    [pscustomobject]@{Id=[guid]::NewGuid().ToString();Distro=$name;Credential=[PSCredential]::new($identityName,$removalSecret)} |
        Export-Clixml -LiteralPath $credentialPath
    if(!(Test-Path -LiteralPath $credentialPath)){throw 'Missing test DPAPI credential.'}
    'Running the exact packaged uninstall entry point with KeepDistro.'
    & (Join-Path $root 'uninstall.ps1') -KeepDistro -Locale en
    if((Find-Distribution $name).Id -cne $registration.Id -or (Invoke-Linux $ctx @('cat',$dataFile)) -cne $expectedData){
        throw 'Packaged uninstall removed the disposable registration or its world-path marker.'
    }
    $proof.UninstallKeptDistro=$true
    if((Get-MachineState) -or (Test-Path -LiteralPath $bootDirectory) -or
        (Get-ScheduledTask -TaskName mcctl-boot,mcctl-forward -ErrorAction SilentlyContinue) -or
        (Get-NetFirewallRule -Name mcctl-console,mcctl-router -ErrorAction SilentlyContinue) -or
        (Get-ForwardTarget $hostIp 5000) -or (Get-ForwardTarget $hostIp 25565) -or
        (Test-Path -LiteralPath (Join-Path $stateDir 'state.json')) -or
        (Test-Path -LiteralPath (Join-Path $stateDir 'credentials.clixml')) -or
        [IO.File]::ReadAllText($wslConfig) -cne $fixtureConfig){
        throw 'Packaged uninstall reported success with an owned resource still present.'
    }
    $proof.UninstallRestoredWindows=$true
    $proof.Removed=$true
    Save-Proof
    'The packaged start and keep-distro uninstall completed with intact fixture data and restored Windows resources.'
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
