#requires -Version 7.3
# Run with the workspace CLI's locked PM2 on Linux. Substitute only guest
# transport and the presence of the system package and unit, never a real WSL.
$ErrorActionPreference = 'Stop'
if (!$IsLinux) { throw 'This integration test needs Linux.' }
$root = Split-Path $PSScriptRoot
. "$root/lib/Engine.ps1"
. "$root/steps/Guest.ps1"
. "$root/steps/Removal.ps1"

function Get-GuestFileStamp($Context, $Kind) { return "preexisting-$Kind" }
function Invoke-Linux($Context, [string[]]$Command, $User, [switch]$AllowFailure) {
    if ($User -or $Command[0] -notin 'bash','pm2' -or $env:PM2_HOME -ne $temp.FullName) {
        throw 'Unexpected operation outside the PM2 fixture.'
    }
    $argv = $Command[1..($Command.Count-1)]
    $output = & $Command[0] @argv
    if ($AllowFailure) { return @{ ExitCode=$LASTEXITCODE } }
    if ($LASTEXITCODE) { throw "Guest command failed with exit $LASTEXITCODE" }
    return $output -join [char]10
}

function Start-FixtureApp($Name) {
    Invoke-Linux $ctx @('pm2','start','/usr/bin/sleep','--force','--cwd',$temp.FullName,
        '--name',$Name,'--interpreter','none','--','120') | Out-Null
}

$temp = [IO.Directory]::CreateTempSubdirectory('mcctl-guest-')
$previous = $env:PM2_HOME
$env:PM2_HOME = $temp.FullName
try {
    $ctx = New-InstallContext $temp.FullName $root @{ McctlSpec='test'; UseExistingDistro='fixture' }
    $ctx.State.LinuxRoot = $temp.FullName
    if (@(Get-GuestApps $ctx).Count) { throw 'Expected an empty first PM2 inventory.' }
    Start-FixtureApp 'unrelated'
    Start-FixtureApp 'mcctl-api'
    Initialize-GuestRecord $ctx
    $ctx.State.Completed = @('Provision')
    Start-FixtureApp 'mcctl-console'
    Save-GuestServices $ctx

    $reloaded = New-InstallContext $temp.FullName $root @{ Resume=$true }
    $owned = @($reloaded.State.Guest.Apps)
    if ($owned.Count -ne 1 -or $owned[0].Name -ne 'mcctl-console') { throw 'Wrong PM2 ownership record.' }
    Remove-ExistingServices $reloaded
    $remaining = @(Get-GuestApps $reloaded | Sort-Object Name)
    if (($remaining.Name -join ',') -ne 'mcctl-api,unrelated') { throw 'Unexpected PM2 services after removal.' }
    Write-Host 'Verified cold PM2 startup and selective removal after checkpoint reload.'
} finally {
    try { Invoke-Linux $ctx @('pm2','kill') | Out-Null }
    finally {
        $env:PM2_HOME = $previous
        $temp.Delete($true)
    }
}
