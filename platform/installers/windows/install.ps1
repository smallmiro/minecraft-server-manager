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
.PARAMETER RestartWhenReady
Request a normal restart after a cancellable countdown when setup requires a reboot.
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
    [switch]$TerminalInput,
    [string]$LinuxUser,
    [string]$Locale,
    [ValidateRange(1,4096)][int]$MemoryGB,
    [ValidateSet('Enabled','Disabled')][string]$LanConsole,
    [ValidateSet('Enabled','Disabled')][string]$LanMinecraft,
    [switch]$PublicNetwork,
    [switch]$KeepAwake,
    [string]$UseExistingDistro,
    [string]$DistroName,
    [switch]$Yes,
    [switch]$Resume,
    [switch]$RestartWhenReady,
    [ValidatePattern('^[a-f0-9]{32}$')][string]$RestartPending,
    [string]$McctlSpec
)
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Run install.ps1 from Windows 11.' }
if ($WizardInput -and $TerminalInput) { throw 'Choose one setup input format.' }
. "$PSScriptRoot/lib/Engine.ps1"
. "$PSScriptRoot/lib/InstallerLanguage.ps1"
. "$PSScriptRoot/lib/Batch.ps1"
. "$PSScriptRoot/steps/Windows.ps1"
. "$PSScriptRoot/steps/Distro.ps1"
. "$PSScriptRoot/steps/Services.ps1"
. "$PSScriptRoot/steps/Settings.ps1"
. "$PSScriptRoot/steps/Guest.ps1"
. "$PSScriptRoot/steps/Network.ps1"
. "$PSScriptRoot/steps/Startup.ps1"
. "$PSScriptRoot/steps/Integration.ps1"
. "$PSScriptRoot/lib/Runtime.ps1"

$directory = Join-Path $env:LOCALAPPDATA 'mcctl/installer'
[IO.Directory]::CreateDirectory($directory) | Out-Null
try {
    $lock = [IO.File]::Open((Join-Path $directory 'install.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
} catch [IO.IOException] { throw 'Cannot acquire installer lock. Check for another running installer.' }

$code = 0
$retry = $false
$restart = $false
$restartId = $null
$interactive = !$WizardInput -and !$TerminalInput -and ![Console]::IsInputRedirected
try {
    $options = @{} + $PSBoundParameters
    if ($Locale) { $options.Locale = Resolve-InstallerLocale $Locale }
    $options.EnforcePendingVersion = $true
    if ($RestartPending) {
        $messages = Get-InstallerOperationMessages $PSScriptRoot (Join-Path $directory 'state.json') $Locale
        try {
            $restartOptions = @{ Resume = $true }
            if ($McctlSpec) { $restartOptions.McctlSpec = $McctlSpec }
            $context = New-InstallContext $directory $PSScriptRoot $restartOptions
            Invoke-InstallerRestart $context $messages $RestartPending
        } catch {
            Write-Warning $messages.RestartFailed
            exit 1
        }
        exit 0
    }
    Clear-InstallerRestartCheckpoint $directory
    $context = New-InstallContext $directory $PSScriptRoot $options
    if ($interactive) {
        $context.Messages = Get-InstallerMessages $PSScriptRoot $context.State.Locale
        if (!$Resume -and $context.State.Mode -eq 'new' -and !$context.State.Completed) {
            Read-InstallerStartupChoices $context $options
        }
    }
    foreach ($asset in 'wsl/provision.sh','wsl/rootfs.json') {
        if (!(Test-Path -LiteralPath (Join-Path $PSScriptRoot $asset) -PathType Leaf)) { throw "Missing installer asset: $asset" }
    }
    [Console]::InputEncoding = New-Object Text.UTF8Encoding($false)
    if ($WizardInput -or $TerminalInput) {
        [Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
        if (![Console]::IsInputRedirected) { throw 'This setup input format requires redirected input.' }
        # With a UTF-8 console the redirected StreamWriter can prefix a BOM.
        # Strip it only at the JSON envelope boundary, never inside credentials.
        try { $secretInput = [Console]::ReadLine().TrimStart([char]0xFEFF) | ConvertFrom-Json -ErrorAction Stop }
        catch { throw 'Cannot read setup input.' }
        if ($context.State.Mode -eq 'existing') {
            $planHash = if ($secretInput.PlanHash) { $secretInput.PlanHash } else { $context.State.PlanHash }
            if ($planHash -notmatch '^[a-fA-F0-9]{64}$') { throw 'Review the distribution changes first.' }
            $context.State | Add-Member NoteProperty PlanHash $planHash -Force
        }
        if ($TerminalInput) {
            foreach ($field in 'AdminEmail','AdminName') {
                if ($secretInput.$field -is [string] -and $secretInput.$field) {
                    $context.State.$field = $secretInput.$field
                }
            }
            if (Test-LinuxCredentialRequired $context) {
                if ($secretInput.LinuxPassword -isnot [string] -or !$secretInput.LinuxPassword) {
                    throw 'A Linux password is required for the selected account.'
                }
                Save-LinuxCredential $context (ConvertTo-SecureString $secretInput.LinuxPassword -AsPlainText -Force)
            }
        }
        $context.Password = $secretInput.Password
        $context.PlayitKey = $secretInput.PlayitKey
        $secretInput = $null
    }
    if ($context.Messages) {
        Read-InstallerLinuxCredential $context -PromptForNewUsername:(!$Resume -and !$LinuxUser -and !$context.State.DistroId)
    }
    if (!$WizardInput -and !$TerminalInput -and !$Resume -and ![Console]::IsInputRedirected -and
        $context.State.Mode -eq 'new' -and !$context.State.Completed) {
        if (!$context.State.AdminEmail) { $context.State.AdminEmail = Read-Host $context.Messages.AdminEmail }
        if (!$context.State.AdminName) { $context.State.AdminName = Read-Host $context.Messages.AdminName }
        $context.Password = Read-SecretLine $context.Messages.AdminPassword
    }
    Restore-RebootCredentials $context
    Invoke-InstallWorkflow $context
    if ($context.Messages) {
        Write-StepProgress $context $context.Messages.Dashboard
        try { Start-Process -FilePath 'http://localhost:5000' }
        catch { Write-Warning $context.Messages.DashboardBrowser }
        try { Write-WindowsLanStatus (Get-WindowsLanStatus $context) $context.Messages -AddressesOnly }
        catch { Write-Warning $context.Messages.LanUnavailable }
    } else { Write-StepProgress $context 'Console ready at http://localhost:5000' }
} catch {
    if ($context -and $context.RebootRequired) {
        if ([Console]::IsInputRedirected -and !$context.Password) { $context.Password = [Console]::ReadLine() }
        Save-RebootCredentials $context
        $code = 3010
        if (!$WizardInput) {
            $restartId = [guid]::NewGuid().ToString('N')
            $context.State | Add-Member NoteProperty RestartCheckpoint $restartId -Force
            Save-InstallState $context
        }
        $restart = $RestartWhenReady -and !$WizardInput -and !$TerminalInput
    } else {
        $code = 1
        $cause = $_.Exception
        while ($cause) {
            if ($cause.NativeErrorCode -eq 1223) { $code = 1223; break }
            $cause = $cause.InnerException
        }
    }
    $failure = Get-TerminalInstallFailure $context $code $_.Exception.Message
    if ($TerminalInput) {
        if ($failure.Code -eq 'elevated') {
            [Console]::WriteLine("MCCTL_FAILURE`tsystem`televated`t{0}`t{1}", $failure.Phase, $failure.NativeExit)
        } else {
            [Console]::WriteLine("MCCTL_FAILURE`t{0}`t{1}", $failure.Component, $failure.Code)
        }
        if ($restartId) { [Console]::WriteLine("MCCTL_RESTART`t{0}", $restartId) }
    } elseif ($interactive) {
        $messages = Get-InstallerOperationMessages $PSScriptRoot (Join-Path $directory 'state.json') $Locale
        if ($code -eq 3010) {
            Write-Host $messages.RebootRequired
            if (!$RestartWhenReady) { $restart = Read-InstallerRestartChoice $messages }
        }
        elseif ($code -eq 1223) { Write-Warning $messages.UacCancelled }
        elseif ($context) { $retry = Invoke-InstallerRecovery $context $failure }
        else {
            $suggestion = $messages.Remediation.($failure.Code)
            if (!$suggestion) { $suggestion = $messages.Remediation.internal }
            Write-Warning $suggestion
        }
    } else { Write-Error -Message $_.Exception.Message -ErrorAction Continue }
} finally {
    Close-AdminBatch $context
    $lock.Dispose()
}
if ($retry) {
    $retryOptions = @{} + $PSBoundParameters
    if ($failure.Code -eq 'linux-account-conflict') {
        $retryOptions.Remove('LinuxUser')
        $retryOptions.Resume = $true
    }
    & $PSCommandPath @retryOptions
    $code = $LASTEXITCODE
}
if ($restart -and $restartId) {
    & $PSCommandPath -RestartPending $restartId -Locale $context.State.Locale -McctlSpec $context.State.McctlSpec
}
exit $code
