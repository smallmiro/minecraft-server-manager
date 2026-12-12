# CI tooling only. Never include this script in the installer payload.
function Get-SetupVersion([string]$Project, [string]$Cli, [string]$Ref) {
    if ($Project -cne $Cli -or $Project -cnotmatch '^(0|[1-9][0-9]{0,4})(\.(0|[1-9][0-9]{0,4})){2}$') {
        throw 'Expected matching numeric project and CLI versions.'
    }
    foreach ($part in $Project.Split('.')) {
        if ([int]$part -gt 65535) { throw 'Version exceeds a Windows file version component.' }
    }
    if ($Ref -clike 'refs/tags/*' -and $Ref -cne "refs/tags/v$Project") { throw 'Tag does not match the CLI.' }
    return $Project
}

function Assert-SetupMetadata($Info, $Version, $SignatureStatus) {
    if ($Info.ProductName -cne 'mcctl' -or $Info.ProductVersion -cne $Version -or $Info.FileVersion -cne $Version) {
        throw 'Setup metadata does not match the release.'
    }
    if ($SignatureStatus -cne 'NotSigned') { throw 'Expected the unsigned preview build.' }
}

function Write-SetupChecksum([string]$File) {
    $digest=(Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash.ToLowerInvariant()
    $name=[IO.Path]::GetFileName($File)
    $output=Join-Path (Split-Path $File) 'SHA256SUMS'
    [IO.File]::WriteAllText($output,"$digest  $name`n",[Text.Encoding]::ASCII)
}
