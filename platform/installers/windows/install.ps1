#requires -Version 5.1
<#
.SYNOPSIS
Installs or repairs mcctl in WSL 2 for the current Windows user.
.DESCRIPTION
Run from an unelevated Windows PowerShell session. The console password is
read as one UTF-8 line on stdin, or entered at a masked prompt. Exit code
3010 means that WSL requires a reboot. Sign in as the same user to resume.
.PARAMETER MemoryGB
Optional global WSL memory cap in GiB. Existing memory settings are preserved when omitted.
.PARAMETER PublicNetwork
Opt in to public as well as private network firewall rules for TCP 5000 and 25565.
.PARAMETER KeepAwake
Opt in to disabling AC sleep and hibernation on the active Windows power plan.
.PARAMETER McctlSpec
CLI version (defaults to the source checkout version) or a tarball path inside WSL.
.PARAMETER UseExistingDistro
Run a read-only check on this distribution. Pass -Yes to accept the changes.
.EXAMPLE
.\install.ps1 -AdminEmail admin@example.com -AdminName Admin -NoTelemetry
#>
[CmdletBinding()]
param(
    [string]$AdminEmail,
    [string]$AdminName,
    [string]$HostIp,
    [string]$PlayitKey,
    [switch]$NoTelemetry,
    [switch]$NoAutoStart,
    [switch]$WizardInput,
    [ValidateRange(1,4096)][int]$MemoryGB,
    [ValidateSet('Enabled','Disabled')][string]$LanConsole,
    [ValidateSet('Enabled','Disabled')][string]$LanMinecraft,
    [switch]$PublicNetwork,
    [switch]$KeepAwake,
    [string]$UseExistingDistro,
    [string]$DistroName,
    [switch]$Yes,
    [switch]$Resume,
    [string]$McctlSpec
)
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Run install.ps1 from Windows 11.' }
. "$PSScriptRoot/lib/Engine.ps1"
. "$PSScriptRoot/lib/Batch.ps1"
. "$PSScriptRoot/steps/Windows.ps1"
. "$PSScriptRoot/steps/Distro.ps1"
. "$PSScriptRoot/steps/Services.ps1"
. "$PSScriptRoot/steps/Settings.ps1"
. "$PSScriptRoot/steps/Guest.ps1"
. "$PSScriptRoot/steps/Network.ps1"
. "$PSScriptRoot/steps/Startup.ps1"
. "$PSScriptRoot/steps/Integration.ps1"

$directory = Join-Path $env:LOCALAPPDATA 'mcctl/installer'
[IO.Directory]::CreateDirectory($directory) | Out-Null
try {
    $lock = [IO.File]::Open((Join-Path $directory 'install.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
} catch [IO.IOException] { throw 'Cannot acquire installer lock. Check for another running installer.' }

$code = 0
try {
    $context = New-InstallContext $directory $PSScriptRoot $PSBoundParameters
    foreach ($asset in 'wsl/provision.sh','wsl/rootfs.json') {
        if (!(Test-Path -LiteralPath (Join-Path $PSScriptRoot $asset) -PathType Leaf)) { throw "Missing installer asset: $asset" }
    }
    [Console]::InputEncoding = New-Object Text.UTF8Encoding($false)
    if ($WizardInput) {
        [Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
        if (![Console]::IsInputRedirected) { throw 'The setup wizard requires redirected input.' }
        # With a UTF-8 console the redirected StreamWriter can prefix a BOM.
        # Strip it only at the JSON envelope boundary, never inside credentials.
        try { $secretInput = [Console]::ReadLine().TrimStart([char]0xFEFF) | ConvertFrom-Json -ErrorAction Stop }
        catch { throw 'Cannot read wizard input.' }
        if ($UseExistingDistro) {
            if ($secretInput.PlanHash -notmatch '^[a-fA-F0-9]{64}$') { throw 'Review the distribution changes first.' }
            $context.State | Add-Member NoteProperty PlanHash $secretInput.PlanHash -Force
        }
        $context.Password = $secretInput.Password
        $context.PlayitKey = $secretInput.PlayitKey
        $secretInput = $null
    }
    Restore-RebootCredentials $context
    Invoke-InstallWorkflow $context
    [IO.File]::Delete((Join-Path $directory 'resume.clixml'))
    Write-StepProgress $context 'Console ready at http://localhost:5000'
} catch {
    if ($context -and $context.RebootRequired) {
        if ([Console]::IsInputRedirected -and !$context.Password) { $context.Password = [Console]::ReadLine() }
        Save-RebootCredentials $context
        $code = 3010
    } else {
        $code = 1
        $cause = $_.Exception
        while ($cause) {
            if ($cause.NativeErrorCode -eq 1223) { $code = 1223; break }
            $cause = $cause.InnerException
        }
    }
    Write-Error -Message $_.Exception.Message -ErrorAction Continue
} finally {
    Close-AdminBatch $context
    $lock.Dispose()
}
exit $code
