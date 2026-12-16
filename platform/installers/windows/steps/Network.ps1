# The elevated batch keeps the authoritative ownership journal in HKLM.
# The user state file is never a source of elevated command paths or port numbers.
function Invoke-McctlMachineLock([scriptblock]$LockedAction) {
    $mutex = [Threading.Mutex]::new($false, 'Global\mcctl-windows-integration')
    $held = $false
    try {
        try { $held = $mutex.WaitOne([TimeSpan]::FromSeconds(30)) }
        catch [Threading.AbandonedMutexException] { $held = $true }
        if (!$held) { throw 'Another mcctl Windows integration operation is running.' }
        & $LockedAction
    } finally {
        if ($held) { $mutex.ReleaseMutex() }
        $mutex.Dispose()
    }
}

function Get-MachineState {
    $key = Get-Item -LiteralPath 'HKLM:\SOFTWARE\mcctl\Installer' -ErrorAction SilentlyContinue
    if ($key -and $key.GetValue('State')) {
        $owner = $key.GetValue('State') | ConvertFrom-Json
        if (!$owner.PSObject.Properties['NoAutoStart']) { $owner | Add-Member NoteProperty NoAutoStart $false }
        return $owner
    }
}

function Save-MachineState($Owner) {
    $path = 'HKLM:\SOFTWARE\mcctl\Installer'
    if (!(Test-Path -LiteralPath $path)) { New-Item -Path $path -Force | Out-Null }
    Set-ItemProperty -LiteralPath $path -Name State -Value ($Owner | ConvertTo-Json -Depth 6 -Compress)
}

function Get-RouteSource([string]$Route) {
    if ($Route -notmatch '(?:^|\s)src\s+((?:\d{1,3}\.){3}\d{1,3})(?:\s|$)') { throw 'No WSL IPv4 route.' }
    $ip = $null
    if (![Net.IPAddress]::TryParse($Matches[1], [ref]$ip) -or
        $ip.IPAddressToString -notmatch '^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)') {
        throw 'Expected a private WSL NAT address.'
    }
    return $ip.IPAddressToString
}

function Test-WslNatPeer([string]$Address) {
    if ($Address -notmatch '^(?:\d{1,3}\.){3}\d{1,3}$') { return $false }
    $ip = $null
    if (![Net.IPAddress]::TryParse($Address, [ref]$ip) -or $ip.IPAddressToString -cne $Address) { return $false }
    $target = $ip.GetAddressBytes()
    foreach ($iface in Get-NetIPAddress -AddressFamily IPv4) {
        if ($iface.InterfaceAlias -notlike 'vEthernet (WSL*' -or $iface.IPAddress -eq $Address) { continue }
        $gateway = ([Net.IPAddress]$iface.IPAddress).GetAddressBytes()
        $prefix = [int]$iface.PrefixLength
        if ($prefix -lt 8 -or $prefix -gt 30) { continue }
        $same = $true
        for ($i=0; $i -lt 4; $i++) {
            $bits = [Math]::Max(0, [Math]::Min(8, $prefix-8*$i))
            $mask = (255 -shl (8-$bits)) -band 255
            if (($target[$i] -band $mask) -ne ($gateway[$i] -band $mask)) { $same=$false; break }
        }
        if ($same) { return $true }
    }
    return $false
}

function Get-ForwardTarget($Address, $Port) {
    $key = Get-Item -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Services\PortProxy\v4tov4\tcp' -ErrorAction SilentlyContinue
    if ($key) { return $key.GetValue("$Address/$Port") }
}

function Invoke-PortProxy($Operation, $Address, $Port, $Destination) {
    $options = @('interface','portproxy',$Operation,'v4tov4',"listenaddress=$Address","listenport=$Port")
    if ($Operation -ne 'delete') { $options += @("connectaddress=$Destination","connectport=$Port") }
    & ([IO.Path]::Combine([Environment]::SystemDirectory, 'netsh.exe')) @options | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Port forwarding failed for TCP $Port." }
}

function Test-RecordedTarget($Entry, $Target) {
    return $Entry -and $Target -and (
        ($Entry.Destination -and $Target -eq "$($Entry.Destination)/$($Entry.Port)") -or
        ($Entry.Pending -and $Target -eq "$($Entry.Pending)/$($Entry.Port)"))
}

function Get-McctlLanPorts($Owner) {
    if (!$Owner.DisableLanConsole) { 5000 }
    if (!$Owner.DisableLanMinecraft) { 25565 }
}

function Test-McctlForwardListener($Owner, $Port) {
    return [bool](Get-NetTCPConnection -LocalAddress $Owner.HostIp -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
}

function Reset-McctlForwardBinding($Address, $Port, $Destination, $Previous) {
    if ((Get-ForwardTarget $Address $Port) -ne "$Previous/$Port") {
        throw "The recorded forwarding entry for TCP $Port changed."
    }
    Invoke-PortProxy delete $Address $Port
    try { Invoke-PortProxy add $Address $Port $Destination }
    catch {
        $failure = $_
        if (!(Get-ForwardTarget $Address $Port)) {
            try { Invoke-PortProxy add $Address $Port $Previous }
            catch { Write-Warning "Could not restore the previous forwarding entry for TCP $Port." }
        }
        throw $failure
    }
}

function Set-McctlForward($Owner, $Destination, [int[]]$Ports = @(5000,25565)) {
    $active = @(Get-McctlLanPorts $Owner)
    $disabled = @($Ports | Where-Object { $_ -notin $active })
    if ($Owner.Ports | Where-Object { $_.Port -in $disabled }) {
        Remove-McctlForward $Owner -Ports $disabled
        $Owner.Ports = @($Owner.Ports | Where-Object { $_.Port -notin $disabled })
        Save-MachineState $Owner
    }
    $pending = @()
    foreach ($port in ($Ports | Where-Object { $_ -in $active })) {
        $entry = $Owner.Ports | Where-Object Port -eq $port
        $target = Get-ForwardTarget $Owner.HostIp $port
        if ((Get-ForwardTarget '0.0.0.0' $port) -or
            ($target -and !(Test-RecordedTarget $entry $target))) {
            throw "Another portproxy owns port $port."
        }
        if (!$target -and (Get-NetTCPConnection -LocalAddress $Owner.HostIp,'0.0.0.0' -LocalPort $port -State Listen -ErrorAction SilentlyContinue)) {
            throw "TCP port $port is already in use."
        }
        $listening = $target -and (Test-McctlForwardListener $Owner $port)
        if ($target -eq "$Destination/$port" -and $listening) {
            if ($entry.Pending) {
                $entry.Destination = $Destination
                $entry.Pending = $null
                Save-MachineState $Owner
            }
            continue
        }
        $operation = if ($target) { if ($listening) { 'set' } else { 'rebind' } } else { 'add' }
        $pending += @{ Operation=$operation; Port=$port; Previous=($target -split '/',2)[0] }
    }
    foreach ($change in $pending) {
        $entry = $Owner.Ports | Where-Object Port -eq $change.Port
        if (!$entry) {
            $entry = [pscustomobject]@{ Port=$change.Port; Destination=$null }
            $Owner.Ports += $entry
        }
        if ($change.Previous) { $entry.Destination = $change.Previous }
        $entry | Add-Member NoteProperty Pending $Destination -Force
        Save-MachineState $Owner
        if ($change.Operation -eq 'rebind') {
            Reset-McctlForwardBinding $Owner.HostIp $change.Port $Destination $change.Previous
        } else {
            Invoke-PortProxy $change.Operation $Owner.HostIp $change.Port $Destination
        }
        $entry.Destination = $Destination
        $entry.Pending = $null
        Save-MachineState $Owner
    }
}

function Remove-McctlForward($Owner, [int[]]$Ports = @(5000,25565)) {
    foreach ($entry in $Owner.Ports) {
        if ($entry.Port -notin 5000,25565) { throw 'Unknown port in ownership journal.' }
        if ($entry.Port -in $Ports -and (Test-RecordedTarget $entry (Get-ForwardTarget $Owner.HostIp $entry.Port))) {
            Invoke-PortProxy delete $Owner.HostIp $entry.Port
        }
    }
}

function Get-McctlRuleFilters($Rule) {
    return @{
        Port=(Get-NetFirewallPortFilter -AssociatedNetFirewallRule $Rule)
        Address=(Get-NetFirewallAddressFilter -AssociatedNetFirewallRule $Rule)
    }
}

function Test-McctlRule($Owner, $Rule, $Port) {
    if (!$Rule -or $Rule.Description -ne $Owner.Id -or $Rule.Enabled -ne 'True' -or
        $Rule.Direction -ne 'Inbound' -or $Rule.Action -ne 'Allow') { return $false }
    $profiles = ([string]$Rule.Profile -split ',\s*' | Sort-Object) -join ','
    $expected = if ($Owner.PublicNetwork) { 'Private,Public' } else { 'Private' }
    if ($profiles -ne $expected) { return $false }
    $filters = Get-McctlRuleFilters $Rule
    $portFilter = $filters.Port
    $addressFilter = $filters.Address
    return $portFilter.Protocol -eq 'TCP' -and ($portFilter.LocalPort -join ',') -eq "$Port" -and
        ($addressFilter.LocalAddress -join ',') -eq $Owner.HostIp
}

function Set-McctlFirewall($Owner, [int[]]$Ports = @(5000,25565)) {
    $profile = if ($Owner.PublicNetwork) { @('Private','Public') } else { 'Private' }
    $enabled = @(Get-McctlLanPorts $Owner)
    foreach ($port in $Ports) {
        $name = if ($port -eq 5000) { 'mcctl-console' } else { 'mcctl-router' }
        $rule = Get-NetFirewallRule -Name $name -ErrorAction SilentlyContinue
        if ($port -notin $enabled) {
            if ($name -in $Owner.Rules) {
                if ($rule -and $rule.Description -eq $Owner.Id) { Remove-NetFirewallRule -Name $name }
                $Owner.Rules = @($Owner.Rules | Where-Object { $_ -ne $name })
                Save-MachineState $Owner
            }
            continue
        }
        if ($rule) {
            if ($name -notin $Owner.Rules -or $rule.Description -ne $Owner.Id) { throw "Firewall rule $name already exists." }
            if (Test-McctlRule $Owner $rule $port) { continue }
            Remove-NetFirewallRule -Name $name
        }
        if ($name -notin $Owner.Rules) { $Owner.Rules += $name; Save-MachineState $Owner }
        New-NetFirewallRule -Name $name -DisplayName $name -Description $Owner.Id -Direction Inbound -Action Allow -Protocol TCP -LocalPort $port -LocalAddress $Owner.HostIp -Profile $profile | Out-Null
    }
}

function Remove-McctlFirewall($Owner) {
    foreach ($name in $Owner.Rules) {
        if ($name -notin 'mcctl-console','mcctl-router') { throw 'Unknown firewall rule in ownership journal.' }
        $rule = Get-NetFirewallRule -Name $name -ErrorAction SilentlyContinue
        if ($rule -and $rule.Description -eq $Owner.Id) { Remove-NetFirewallRule -Name $name }
    }
}
