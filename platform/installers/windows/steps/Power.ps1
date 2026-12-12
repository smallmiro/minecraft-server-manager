function Get-ActivePowerScheme {
    $line = & "$env:SystemRoot\System32\powercfg.exe" /getactivescheme
    if ($LASTEXITCODE -or $line -notmatch '[0-9a-fA-F-]{36}') { throw 'Cannot identify active power scheme.' }
    return ([guid]$Matches[0]).ToString()
}

function ConvertFrom-AcTimeout([string[]]$Lines) {
    # Localized powercfg output ends with the AC and DC indices, in that order.
    $indexes = [regex]::Matches(($Lines -join [char]10), '(?im)0x([0-9a-f]{8})[ \t]*$')
    if ($indexes.Count -lt 2) { throw 'Unknown powercfg output.' }
    return [Convert]::ToUInt32($indexes[$indexes.Count-2].Groups[1].Value, 16)
}

function Get-AcTimeout($Scheme, $Name) {
    $lines = & "$env:SystemRoot\System32\powercfg.exe" /query $Scheme SUB_SLEEP $Name
    if ($LASTEXITCODE) { throw "Cannot read power setting $Name." }
    return ConvertFrom-AcTimeout $lines
}

function Set-AcTimeout($Scheme, $Name, [uint32]$Seconds) {
    & "$env:SystemRoot\System32\powercfg.exe" /setacvalueindex $Scheme SUB_SLEEP $Name $Seconds | Out-Null
    if ($LASTEXITCODE) { throw "Cannot set power setting $Name." }
}

function Update-ActivePowerScheme($Scheme) {
    if ((Get-ActivePowerScheme) -ne $Scheme) { return }
    & "$env:SystemRoot\System32\powercfg.exe" /setactive $Scheme | Out-Null
    if ($LASTEXITCODE) { throw 'Cannot apply power settings.' }
}

function Set-McctlPower($Owner) {
    if (!$Owner.KeepAwake) { return }
    if (!$Owner.Power) {
        $scheme = Get-ActivePowerScheme
        $Owner.Power = [pscustomobject]@{
            Scheme=$scheme
            STANDBYIDLE=(Get-AcTimeout $scheme STANDBYIDLE)
            HIBERNATEIDLE=(Get-AcTimeout $scheme HIBERNATEIDLE)
        }
        Save-MachineState $Owner
    }
    $scheme = $Owner.Power.Scheme
    foreach ($name in 'STANDBYIDLE','HIBERNATEIDLE') {
        $current = Get-AcTimeout $scheme $name
        if ($current -eq $Owner.Power.$name -and $current -ne 0) { Set-AcTimeout $scheme $name 0 }
    }
    Update-ActivePowerScheme $scheme
}

function Restore-McctlPower($Owner) {
    if (!$Owner.Power) { return }
    $scheme = $Owner.Power.Scheme
    foreach ($name in 'STANDBYIDLE','HIBERNATEIDLE') {
        if ($Owner.Power.$name -and (Get-AcTimeout $scheme $name) -eq 0) {
            Set-AcTimeout $scheme $name $Owner.Power.$name
        }
    }
    Update-ActivePowerScheme $scheme
}
