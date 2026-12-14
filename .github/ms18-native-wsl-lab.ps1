#requires -Version 5.1
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Artifacts,[ValidateRange(0,30)][int]$IdleMinutes=30)

$ErrorActionPreference='Stop'
$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
$principal=[Security.Principal.WindowsPrincipal]::new($identity)
if($env:GITHUB_ACTIONS -cne 'true' -or !$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){
    throw 'This lab requires an elevated disposable GitHub runner.'
}
$lab=Join-Path $env:RUNNER_TEMP ('mcctl-native-'+[guid]::NewGuid().ToString('N').Substring(0,8))
$zip=Join-Path $Artifacts 'mcctl-wsl-3.3.0.zip'
$check=(Get-Content -LiteralPath (Join-Path $Artifacts 'SHA256SUMS') -Raw).Trim() -split '\s+'
if($check.Count -ne 2 -or $check[1] -cne 'mcctl-wsl-3.3.0.zip' -or
    (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ine $check[0]){
    throw 'Hosted candidate checksum mismatch.'
}
$root=Join-Path $lab 'installer-payload'
Expand-Archive -LiteralPath $zip -DestinationPath $root
foreach($script in 'lib/Engine.ps1','steps/Windows.ps1','steps/Distro.ps1','steps/Network.ps1','steps/Settings.ps1','steps/Startup.ps1','steps/Integration.ps1','steps/Power.ps1','lib/Machine.ps1','mcctl-boot.ps1'){
    . (Join-Path $root $script)
}
$result=[ordered]@{Windows=(Get-CimInstance Win32_OperatingSystem).Caption; ZipSha256=$check[0]; Wsl2=$false; GuestTraffic=$false; ApiPrivate=$false; FirewallRules=$false; OwnerTasks=$false; Toggles=$false; AliasForwarded=$false; IdleMinutes=0; Removed=$false}
$labResult=Join-Path $env:RUNNER_TEMP 'mcctl-native-result.json'
function Save-Proof {
    [IO.File]::WriteAllText($labResult, ($result | ConvertTo-Json -Depth 4), [Text.UTF8Encoding]::new($false))
}
function Guest([string[]]$Command, [string]$InputLine) {
    $params=@{Arguments=@('--distribution',$name,'--user','root','--exec')+$Command}
    if($PSBoundParameters.ContainsKey('InputLine')){$params.InputLine=$InputLine}
    (Invoke-Wsl @params).Output
}
function Get-ProxyProbe([int]$Port, [string]$Expected) {
    $response=Invoke-WebRequest -UseBasicParsing -Uri ("http://{0}:{1}/" -f $hostIp,$Port) -TimeoutSec 6
    if($response.StatusCode -ne 200 -or $response.Content.Trim() -cne $Expected){
        throw "Port $Port did not receive the expected WSL listener response."
    }
}
function Test-Port([string]$Address,[int]$Port) {
    $socket=[Net.Sockets.TcpClient]::new()
    try {
        $pending=$socket.ConnectAsync($Address,$Port)
        return $pending.Wait(1000) -and $socket.Connected
    } catch { return $false }
    finally { $socket.Dispose() }
}
function Assert-SourcePort([int]$Port) {
    if((Get-ForwardTarget $hostIp $Port) -ne "$($guestAddress)/$Port"){ throw "Incorrect forward for port $Port." }
}
$lxx='HKCU:\Software\Microsoft\Windows\CurrentVersion\Lxss'
if ((Get-ChildItem -LiteralPath $lxx -ErrorAction SilentlyContinue | Where-Object { $_.GetValue('DistributionName') }) -or (Get-MachineState)){
    throw 'Runner has a WSL distribution or existing mcctl owner. Stop the disposable lab.'
}
if (Get-NetFirewallRule -Name mcctl-console,mcctl-router -ErrorAction SilentlyContinue){throw 'Runner has unexpected named firewall rules.'}
if (Get-ScheduledTask -TaskName mcctl-boot,mcctl-forward -ErrorAction SilentlyContinue){throw 'Runner has unexpected named scheduled tasks.'}
$adapter=Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.IPv4Address } | Select-Object -First 1
$hostIp=@($adapter.IPv4Address)[0].IPAddress
if(!$hostIp -or $hostIp -notmatch '^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)'){throw 'Runner default NIC needs a private IPv4 address.'}
foreach($port in 5000,5001,25565){
    if((Get-ForwardTarget $hostIp $port) -or (Get-ForwardTarget '0.0.0.0' $port) -or (Test-Port $hostIp $port)){
        throw "Runner already has a listener or mapping on test port $port."
    }
}
$name='mcctl-native-lab'
$ctx=New-InstallContext (Join-Path $lab 'state') $root @{DistroName=$name;HostIp=$hostIp;McctlSpec='3.3.0'}
$settings=Join-Path $HOME '.wslconfig'
$settingsExisted=Test-Path -LiteralPath $settings
[byte[]]$savedSettings=[byte[]]::new(0)
if($settingsExisted){$savedSettings=[IO.File]::ReadAllBytes($settings)}
$registration=$null
$owner=$null
$createdConfig=$false
$fixtureConfig=$null
$cleanupErrors=@()
try{
    [IO.File]::WriteAllText($settings,"[wsl2]`r`nnetworkingMode=nat`r`n")
    $createdConfig=$true
    $fixtureConfig=(Get-FileHash -LiteralPath $settings).Hash
    Set-WslSettings $ctx
    Invoke-Wsl -Arguments @('--shutdown') | Out-Null
    if(!(Test-WslFeature $ctx)){throw 'WSL 2 is unavailable on this runner.'}
    Import-McctlDistribution $ctx
    $registration=Find-Distribution $name
    if(!$registration -or $registration.Version -ne 2){throw 'Real WSL 2 registration was not created.'}
    if((Guest @('wslinfo','--networking-mode')) -cne 'nat'){throw 'The fixture needs actual WSL NAT networking.'}
    $release=Guest @('cat','/etc/os-release')
    if($release -notmatch 'Ubuntu 26\.04'){throw 'Unexpected fixture Ubuntu version.'}
    $result.Wsl2=$true
    Save-Proof
    $server=@'
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from time import sleep

class Probe(BaseHTTPRequestHandler):
    def do_GET(self):
        payload = f"mcctl-wsl-peer-{self.server.server_port}".encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)
    def log_message(self, *args):
        pass

for port in (5000, 5001, 25565):
    listener = ThreadingHTTPServer(("0.0.0.0", port), Probe)
    Thread(target=listener.serve_forever, daemon=True).start()
while True:
    sleep(10)
'@
    Guest @('test','-x','/usr/bin/python3') | Out-Null
    Guest @('tee','/run/mcctl-lab-peers.py') -InputLine $server | Out-Null
    Guest @('systemd-run','--unit=mcctl-lab-peers','/usr/bin/python3','/run/mcctl-lab-peers.py') | Out-Null
    $guestAddress=Get-RouteSource (Guest @('ip','-4','route','get','1'))
    if(!(Test-WslNatPeer $guestAddress)){throw 'Guest not on the real WSL NAT interface.'}
    $until=(Get-Date).AddSeconds(30)
    while(!(Test-Port $guestAddress 5000) -or !(Test-Port $guestAddress 25565)){
        if((Get-Date) -gt $until){throw 'WSL fixture listeners did not open.'}
        Start-Sleep -Seconds 1
    }
    $owner=[pscustomobject]@{Id=[guid]::NewGuid().ToString();Sid=$identity.User.Value;Distro=$name;DistroId=$registration.Id;Mode='new';HostIp=$hostIp;Destination=$guestAddress;NoAutoStart=$false;KeepAwake=$false;PublicNetwork=$false;DisableLanConsole=$false;DisableLanMinecraft=$false;LanPorts=@(5000,25565)}
    Invoke-McctlMachineLock { Invoke-MachineSetup $owner $root }
    foreach($port in 5000,25565){
        Assert-SourcePort $port
        Get-ProxyProbe $port "mcctl-wsl-peer-$port"
    }
    $result.GuestTraffic=$true
    if((Get-ForwardTarget $hostIp 5001) -or (Test-Port $hostIp 5001) -or !(Test-Port $guestAddress 5001)){
        throw 'The internal WSL listener must exist without a Windows NIC forward.'
    }
    $result.ApiPrivate=$true
    $rules=@(Get-NetFirewallRule -Name mcctl-console,mcctl-router)
    if($rules.Count -ne 2 -or ($rules | Where-Object { $_.Profile -ne 'Private' -or $_.Enabled -ne 'True' })){
        throw 'Expected two Windows Private profile rules.'
    }
    $result.FirewallRules=$true
    foreach($taskName in 'mcctl-boot','mcctl-forward'){
        $task=Get-ScheduledTask -TaskName $taskName -TaskPath '\'
        if(!(Test-LoginJob (Get-MachineState) $task $taskName)){throw "Bad task $taskName."}
    }
    $result.OwnerTasks=$true
    Publish-BootAddress (Get-MachineState) $guestAddress
    $owner.DisableLanConsole=$true
    $owner.LanPorts=@(5000)
    Invoke-McctlMachineLock { Invoke-MachineSetup $owner $root -NetworkOnly }
    if((Get-ForwardTarget $hostIp 5000) -or (Get-NetFirewallRule -Name mcctl-console -ErrorAction SilentlyContinue)){throw 'Dashboard stayed forwarded when disabled.'}
    Get-ProxyProbe 25565 'mcctl-wsl-peer-25565'
    $owner.DisableLanConsole=$false
    Invoke-McctlMachineLock { Invoke-MachineSetup $owner $root -NetworkOnly }
    $owner.DisableLanMinecraft=$true
    $owner.LanPorts=@(25565)
    Invoke-McctlMachineLock { Invoke-MachineSetup $owner $root -NetworkOnly }
    if((Get-ForwardTarget $hostIp 25565) -or (Get-NetFirewallRule -Name mcctl-router -ErrorAction SilentlyContinue)){throw 'Minecraft stayed forwarded when disabled.'}
    Get-ProxyProbe 5000 'mcctl-wsl-peer-5000'
    $owner.DisableLanMinecraft=$false
    Invoke-McctlMachineLock { Invoke-MachineSetup $owner $root -NetworkOnly }
    $result.Toggles=$true
    $addressPlan=@'
import ipaddress,json,subprocess
data=json.loads(subprocess.check_output(["ip","-j","-4","address","show","dev","eth0"]))[0]["addr_info"]
iface=ipaddress.ip_interface(data[0]["local"]+"/"+str(data[0]["prefixlen"]))
assert iface.network.num_addresses >= 16
print(str(iface.network.broadcast_address-3)+"/"+str(iface.network.prefixlen))
'@
    $alias=Guest @('python3','-') -InputLine $addressPlan
    $aliasIp=$alias.Split('/')[0]
    if($aliasIp -eq $guestAddress -or !(Test-WslNatPeer $aliasIp) -or (Test-Port $aliasIp 5000)){
        throw 'Alternate address is unsuitable.'
    }
    Guest @('ip','address','add',$alias,'dev','eth0') | Out-Null
    Publish-BootAddress (Get-MachineState) $aliasIp
    $installed=Join-Path (Get-BootDirectory $owner) 'mcctl-boot.ps1'
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $installed -Forward
    if($LASTEXITCODE -ne 0){throw 'Installed forwarding task script failed.'}
    $guestAddress=$aliasIp
    Assert-SourcePort 5000
    Assert-SourcePort 25565
    Get-ProxyProbe 5000 'mcctl-wsl-peer-5000'
    Get-ProxyProbe 25565 'mcctl-wsl-peer-25565'
    $result.AliasForwarded=$true
    Save-Proof
    Write-Host 'Both actual WSL listeners are forwarded to the runner NIC. Beginning Windows-only idle observations.'
    $clock=[Diagnostics.Stopwatch]::StartNew()
    while($clock.Elapsed.TotalMinutes -lt $IdleMinutes){
        Start-Sleep -Seconds 60
        Get-ProxyProbe 5000 'mcctl-wsl-peer-5000'
        Get-ProxyProbe 25565 'mcctl-wsl-peer-25565'
        $result.IdleMinutes=[math]::Round($clock.Elapsed.TotalMinutes,2)
        Save-Proof
        Write-Host ("Verified both forwarded ports at {0:N1} elapsed minutes." -f $clock.Elapsed.TotalMinutes)
    }
}finally{
    if($owner){
        try{
            if((Get-MachineState).Id -eq $owner.Id){
                Invoke-McctlMachineLock { Invoke-MachineSetup $owner $root -Remove }
            }
            if((Get-MachineState) -or (Get-NetFirewallRule -Name mcctl-console,mcctl-router -ErrorAction SilentlyContinue) -or
                (Get-ScheduledTask -TaskName mcctl-boot,mcctl-forward -ErrorAction SilentlyContinue) -or
                (Get-ForwardTarget $hostIp 5000) -or (Get-ForwardTarget $hostIp 25565) -or
                (Test-Path -LiteralPath (Get-BootDirectory $owner))){
                throw 'An owned Windows resource survived removal.'
            }
            $result.Removed=$true
        }catch{$cleanupErrors+=$_.Exception.Message}
    }
    if($registration){
        try {
            $live=Find-Distribution $name
            if($live -and $live.Id -ceq $registration.Id){Invoke-Wsl -Arguments @('--unregister',$name) | Out-Null}
        }catch{$cleanupErrors+=$_.Exception.Message}
    }
    if($createdConfig){
        try{
            Restore-WslSettings $ctx
            if(!(Test-Path -LiteralPath $settings) -or (Get-FileHash -LiteralPath $settings).Hash -ne $fixtureConfig){
                throw 'Installer did not restore its fixture .wslconfig changes.'
            }
        }catch{$cleanupErrors+=$_.Exception.Message}
        if($settingsExisted){[IO.File]::WriteAllBytes($settings,$savedSettings)}
        else{[IO.File]::Delete($settings)}
    }
    Save-Proof
    if($cleanupErrors.Count){throw ($cleanupErrors -join [Environment]::NewLine)}
}
