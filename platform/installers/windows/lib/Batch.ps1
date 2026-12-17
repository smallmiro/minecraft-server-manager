# Only needed when this run has to install WSL first. One elevated process
# waits for the ordinary installer to provision the guest. The session-local
# mapping carries one status byte, a 16-byte registration GUID and an IPv4.
# 0 preparing, 1 WSL ready, 2 integrate, 3 abort.
# Byte 21 is diagnostic only. The child writes a fixed phase ID and the
# parent obtains the exit code directly from the process it started.
$adminPhases = @('admin-start','wsl-feature','wsl-install','wsl-update','handoff','integration',
    'lan-address','startup','forwarding','firewall','lan-check','power','verification')

function Set-AdminPhase($View, [string]$Phase) {
    if ($View) { $View.Write(21, [byte][array]::IndexOf($adminPhases, $Phase)) }
}

function Get-AdminFailure($Batch) {
    if (!$Batch -or !$Batch.NativeExit) { return }
    $phase = $adminPhases[$Batch.View.ReadByte(21)]
    if (!$phase) { $phase = 'admin-start' }
    return [pscustomobject]@{
        Component='system'; Code='elevated'; Phase=$phase; NativeExit=[int]$Batch.NativeExit
    }
}

function New-AdminBatch {
    $name = "Local\mcctl-$([guid]::NewGuid())"
    $map = [IO.MemoryMappedFiles.MemoryMappedFile]::CreateNew($name, 22)
    return @{ Name=$name; Map=$map; View=$map.CreateViewAccessor(); Process=$null }
}

function Close-AdminBatch($Context) {
    if (!$Context.Batch) { return }
    $batch = $Context.Batch
    if ($batch.View.ReadByte(0) -ne 2) { $batch.View.Write(0,[byte]3) }
    $batch.View.Dispose()
    $batch.Map.Dispose()
    $Context.Batch = $null
}

function Send-BatchRequest($Context, $Address) {
    $view = $Context.Batch.View
    $id = ([guid]$Context.State.DistroId).ToByteArray()
    $ip = ([Net.IPAddress]$Address).GetAddressBytes()
    if ($ip.Length -ne 4) { throw 'Expected a WSL IPv4 address.' }
    for ($i=0; $i -lt 16; $i++) { $view.Write(1+$i,$id[$i]) }
    for ($i=0; $i -lt 4; $i++) { $view.Write(17+$i,$ip[$i]) }
    $view.Write(0,[byte]2)
}

function Read-BatchRequest($View, $Config) {
    $id = [byte[]]::new(16)
    $ip = [byte[]]::new(4)
    for ($i=0; $i -lt 16; $i++) { $id[$i] = $View.ReadByte(1+$i) }
    for ($i=0; $i -lt 4; $i++) { $ip[$i] = $View.ReadByte(17+$i) }
    $Config.DistroId = [guid]::new($id).ToString('B')
    $Config.Destination = [Net.IPAddress]::new($ip).IPAddressToString
}

function Wait-BatchRequest($Name, $Config) {
    if ($Name -notmatch '^Local\\mcctl-[a-f0-9-]{36}$') { throw 'Invalid installer session.' }
    $map = [IO.MemoryMappedFiles.MemoryMappedFile]::OpenExisting($Name)
    $view = $map.CreateViewAccessor()
    try {
        if ($view.ReadByte(0) -ne 0) { throw 'Installer session cancelled.' }
        $view.Write(0,[byte]1)
        $limit = [DateTime]::UtcNow.AddHours(1)
        while ($view.ReadByte(0) -eq 1 -and [DateTime]::UtcNow -lt $limit) { Start-Sleep -Milliseconds 500 }
        if ($view.ReadByte(0) -ne 2) { throw 'Installer session cancelled or timed out.' }
        Read-BatchRequest $view $Config
    } finally { $view.Dispose(); $map.Dispose() }
}
