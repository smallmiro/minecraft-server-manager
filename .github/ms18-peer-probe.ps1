#requires -Version 5.1
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
if($env:GITHUB_ACTIONS -cne 'true' -or !([Security.Principal.WindowsPrincipal]::new($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Use only a disposable elevated hosted runner.'
}
$result=[ordered]@{Windows=(Get-CimInstance Win32_OperatingSystem).Caption;WindowsEngine=$false;SeparateAddress=$false;HttpResponse=$false;NetworkProfile=$null;TemporaryFirewallRule=$false}
$out=Join-Path $env:RUNNER_TEMP 'ms18-peer-receipt.json'
$listener=$null
$peerName='mcctl-ms18-isolated-peer'
$ruleName='mcctl-ms18-peer-probe-'+[guid]::NewGuid().ToString('N')
$ruleCreated=$false
$peerAttempted=$false
$port=49180
$env:DOCKER_CONTEXT=$null
$env:DOCKER_HOST=$null
try {
    $engine=Get-Service -Name docker -ErrorAction Stop
    if($engine.Status -ne 'Running'){Start-Service -Name docker}
    $type=docker info --format '{{.OSType}}'
    if($LASTEXITCODE -or $type -cne 'windows'){throw 'Hosted Windows container engine is unavailable.'}
    $result.WindowsEngine=$true
    $net=docker network inspect nat | ConvertFrom-Json
    if($LASTEXITCODE -or $net[0].Driver -cne 'nat'){throw 'Windows container NAT network is unavailable.'}
    $addressConfig=@($net[0].IPAM.Config | Where-Object Gateway)[0]
    $hostIp=$addressConfig.Gateway
    if($addressConfig.Subnet -notmatch '^\d+\.\d+\.\d+\.\d+/(\d|[12]\d|30)$'){throw 'Unexpected NAT subnet.'}
    $adapter=Get-NetIPAddress -AddressFamily IPv4 -IPAddress $hostIp -ErrorAction Stop | Select-Object -First 1
    $profile=Get-NetConnectionProfile -InterfaceIndex $adapter.InterfaceIndex -ErrorAction SilentlyContinue
    if($profile){$result.NetworkProfile=[string]$profile.NetworkCategory}
    if(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue){throw 'Probe port already in use.'}
    New-NetFirewallRule -Name $ruleName -DisplayName $ruleName -Direction Inbound -Action Allow -Protocol TCP -LocalAddress $hostIp -LocalPort $port -RemoteAddress $addressConfig.Subnet -Profile Any | Out-Null
    $ruleCreated=$true
    $result.TemporaryFirewallRule=$true
    $listener=Start-Job -ArgumentList $hostIp,$port -ScriptBlock {
        param($Ip,$Port)
        $server=[Net.Sockets.TcpListener]::new(([Net.IPAddress]$Ip),$Port)
        try {
            $server.Start()
            $client=$server.AcceptTcpClient()
            try {
                $stream=$client.GetStream()
                $stream.ReadTimeout=5000
                $read=[IO.StreamReader]::new($stream)
                do {$line=$read.ReadLine()} while($line)
                $body='ms18-peer-ok'
                $http="HTTP/1.1 200 OK`r`nContent-Type: text/plain`r`nContent-Length: $($body.Length)`r`nConnection: close`r`n`r`n$body"
                $bytes=[Text.Encoding]::ASCII.GetBytes($http)
                $stream.Write($bytes,0,$bytes.Length)
                $client.Client.RemoteEndPoint.Address.IPAddressToString
            } finally {$client.Dispose()}
        } finally {$server.Stop()}
    }
    $deadline=[DateTime]::UtcNow.AddSeconds(15)
    do {
        $listening=Get-NetTCPConnection -LocalAddress $hostIp -LocalPort $port -State Listen -ErrorAction SilentlyContinue
        if(!$listening){Start-Sleep -Milliseconds 250}
    } until ($listening -or ([DateTime]::UtcNow -gt $deadline))
    if(!$listening){throw 'Host probe did not bind to the container network gateway.'}
    $url="http://$($hostIp):$port/"
    $query='$req = [Net.WebRequest]::Create('+"'$url'"+'); $req.Proxy = $null; $req.Timeout = 8000; $res = $req.GetResponse(); try { $reader = [IO.StreamReader]::new($res.GetResponseStream()); $reader.ReadToEnd() } finally { $res.Dispose() }'
    $encoded=[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($query))
    $image='mcr.microsoft.com/windows/servercore:ltsc2025'
    docker pull --quiet $image
    if($LASTEXITCODE){throw 'Cannot pull the Windows test container.'}
    $peerAttempted=$true
    $response=docker run --rm --name $peerName --isolation=hyperv --network nat --entrypoint powershell.exe $image -NoProfile -EncodedCommand $encoded
    if($LASTEXITCODE -or $response -cne 'ms18-peer-ok'){throw 'Container did not receive the gateway listener response.'}
    $result.HttpResponse=$true
    $peerAddress=Receive-Job -Job $listener -Wait
    $parsed=$null
    if(![Net.IPAddress]::TryParse([string]$peerAddress,[ref]$parsed)){throw 'No peer source address observed.'}
    if($peerAddress -ceq $hostIp -or $peerAddress -match '^127\.'){throw 'Request did not come from an independent network address.'}
    $result.SeparateAddress=$true
} finally {
    if($listener){Remove-Job -Job $listener -Force}
    if($ruleCreated){Remove-NetFirewallRule -Name $ruleName -ErrorAction Stop}
    if($peerAttempted) {
        $id=docker ps --all --filter "name=^/$peerName`$" --format '{{.ID}}'
        if($id){docker rm -f $id | Out-Null}
    }
    [IO.File]::WriteAllText($out,($result | ConvertTo-Json -Depth 3),[Text.UTF8Encoding]::new($false))
}
