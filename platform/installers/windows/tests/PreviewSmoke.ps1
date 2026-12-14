#requires -Version 5.1
# Execute only in a disposable, hosted Windows image. Never click Next, approve
# elevation, activate WSL, or run this against an installed platform.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Setup)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
    throw 'Requires a disposable GitHub-hosted Windows runner.'
}
$source = Split-Path $PSScriptRoot
. "$source/Release.ps1"
$target = Join-Path $env:LOCALAPPDATA 'Programs\mcctl'
$state = Join-Path $env:LOCALAPPDATA 'mcctl\installer'
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\mcctl'
foreach ($path in $target,$state,$key,'HKLM:\SOFTWARE\mcctl\Installer') {
    if (Test-Path -LiteralPath $path) { throw "Runner already has mcctl data at $path" }
}
$exe = Get-Item -LiteralPath $Setup
$version = $exe.VersionInfo.ProductVersion
if ($exe.Name -cne "mcctl-setup-$version.exe") { throw 'Unexpected preview filename.' }
$original = (Get-FileHash -LiteralPath $exe.FullName).Hash

# Windows Server should stop at preflight. Check the NSIS -> native PowerShell
# boundary on the real output of this run without simulating a Windows 11 install.
$launcher = Start-Process -FilePath $exe.FullName -WindowStyle Hidden -PassThru
$deadline = [DateTime]::UtcNow.AddSeconds(45)
$wizard = $null
do {
    if ($launcher.HasExited) { throw "Setup exited before a wizard was observed (exit $($launcher.ExitCode))." }
    $children = Get-CimInstance Win32_Process -Filter "ParentProcessId=$($launcher.Id) AND Name='powershell.exe'"
    foreach ($child in $children) {
        if (!$child.CommandLine.Contains((Join-Path $target 'Wizard.ps1'))) { continue }
        if ($child.ExecutablePath -ne "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe") {
            throw 'Setup must launch native Windows PowerShell.'
        }
        $childProcess = Get-Process -Id $child.ProcessId
        if ($childProcess.MainWindowTitle -ceq "mcctl $version Setup") { $wizard = $childProcess }
    }
    if (!$wizard) { Start-Sleep -Milliseconds 250 }
} until ($wizard -or [DateTime]::UtcNow -gt $deadline)
if (!$wizard) { throw 'The packaged wizard did not display the expected setup window.' }
$entry = Get-ItemProperty -LiteralPath $key
Assert-PreviewPayload $source $target $version $entry
Write-Host 'Verified native wizard window, release files and Installed apps registration.'
if (!$wizard.CloseMainWindow() -or !$launcher.WaitForExit(20000) -or $launcher.ExitCode -ne 1223) {
    throw 'The wizard did not return the expected cancellation status.'
}
if (Test-Path -LiteralPath "$state/state.json") { throw 'Preflight created installation state.' }
Write-Host 'Preflight closed without creating installation state.'

# Exercise the installed Windows adapters on this disposable runner. The VM
# has no test distro. Only the registration and both network peers are fixtures.
# Use loopback for both sides, never the runner's LAN address.
. "$target/lib/Engine.ps1"
foreach ($step in 'Windows','Network','Settings','Startup','Integration','Power') {
    . "$target/steps/$step.ps1"
}
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
if (!([Security.Principal.WindowsPrincipal]::new($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'The hosted runner cannot exercise the Windows adapters.'
}
$taskNames = 'mcctl-boot','mcctl-forward'
$rules = 'mcctl-console','mcctl-router'
function Assert-NoPreviewResources {
    foreach ($name in $taskNames) {
        if (Get-ScheduledTask -TaskName $name -TaskPath '\' -ErrorAction SilentlyContinue) { throw "Unexpected scheduled task $name" }
    }
    foreach ($name in $rules) {
        if (Get-NetFirewallRule -Name $name -ErrorAction SilentlyContinue) { throw "Unexpected firewall rule $name" }
    }
    foreach ($port in 5000,5001,25565) {
        if (Get-ForwardTarget '127.0.0.1' $port) { throw "Unexpected loopback forwarding on $port" }
    }
    if (Get-MachineState) { throw 'Unexpected machine ownership journal.' }
}
Assert-NoPreviewResources
$settingsPath = Join-Path $HOME '.wslconfig'
$baseline = if (Test-Path -LiteralPath $settingsPath) { (Get-FileHash -LiteralPath $settingsPath).Hash }
$id = [guid]::NewGuid().ToString()
$ctx = New-InstallContext $state $target @{
    DistroName="mcctl-ci-$id"; HostIp='127.0.0.1'; McctlSpec=$version; MemoryGB=2; KeepAwake=$true
}
if (Find-Distribution $ctx.State.Distro) { throw 'Test name was unexpectedly registered.' }
$ctx.State.DistroId = [guid]::NewGuid().ToString('B')
$journal = [pscustomobject]@{
    Id=$id; Sid=$identity.User.Value; Distro=$ctx.State.Distro; DistroId=$ctx.State.DistroId
    Mode='new'; HostIp=$ctx.State.HostIp; PublicNetwork=$false; KeepAwake=$ctx.State.KeepAwake
    NoAutoStart=$false; Power=$null; Tasks=@(); Rules=@(); Ports=@(); Ready=$false
}
$bootFolder = Get-BootDirectory $journal
if (Test-Path -LiteralPath $bootFolder) { throw 'Unexpected existing boot directory.' }
$ctx.State.Integration = $journal
Set-WslSettings $ctx
Install-BootFiles $journal $target
Set-McctlStartup $journal
Set-McctlFirewall $journal
Set-McctlForward $journal '127.0.0.2'
# Exercise power opt-in on an isolated copy. Seed values with sub-minute
# precision so a rounded or no-op restore cannot pass on an always-on runner.
$powercfg = Join-Path $env:SystemRoot 'System32/powercfg.exe'
$originalScheme = Get-ActivePowerScheme
$scheme = [guid]::NewGuid().ToString()
& $powercfg /duplicatescheme $originalScheme $scheme | Out-Null
if ($LASTEXITCODE) { throw 'Cannot copy the runner power scheme.' }
try {
    Set-AcTimeout $scheme STANDBYIDLE 1801
    Set-AcTimeout $scheme HIBERNATEIDLE 3602
    & $powercfg /setactive $scheme | Out-Null
    if ($LASTEXITCODE -or (Get-ActivePowerScheme) -ne $scheme) { throw 'Cannot activate the test power scheme.' }
    $journal.Ready = $true
    Save-MachineState $journal
    if (!(Test-SystemResources $ctx (Get-MachineState) '127.0.0.2')) { throw 'Initial Windows resources failed verification.' }
    Set-McctlForward $journal '127.0.0.3'
    if (!(Test-SystemResources $ctx (Get-MachineState) '127.0.0.3')) { throw 'Loopback destination refresh failed.' }
    if (Get-ForwardTarget $journal.HostIp 5001) { throw 'Unexpected API forwarding.' }
    $journal | Add-Member NoteProperty DisableLanConsole $true
    $ctx.State.DisableLanConsole = $true
    Set-McctlForward $journal '127.0.0.3'
    Set-McctlFirewall $journal
    if ((Get-ForwardTarget $journal.HostIp 5000) -or
        (Get-NetFirewallRule -Name mcctl-console -ErrorAction SilentlyContinue) -or
        (Get-ForwardTarget $journal.HostIp 25565) -ne '127.0.0.3/25565' -or
        !(Test-SystemResources $ctx (Get-MachineState) '127.0.0.3')) {
        throw 'Turning off dashboard LAN access changed the Minecraft listener or left dashboard resources behind.'
    }
    $journal.DisableLanConsole = $false
    $ctx.State.DisableLanConsole = $false
    Set-McctlForward $journal '127.0.0.3'
    Set-McctlFirewall $journal
    if (!(Test-SystemResources $ctx (Get-MachineState) '127.0.0.3')) { throw 'Dashboard LAN access did not recover.' }
    Set-McctlPower $journal
    if ($journal.Power.Scheme -ne $scheme -or (Get-AcTimeout $scheme STANDBYIDLE) -ne 0 -or
        (Get-AcTimeout $scheme HIBERNATEIDLE) -ne 0) { throw 'AC sleep opt-in did not take effect.' }
    Save-InstallState $ctx
    $checkpoint = (Get-FileHash -LiteralPath "$state/state.json").Hash
    Set-WslSettings $ctx
    Set-McctlStartup $journal
    Set-McctlFirewall $journal
    Set-McctlForward $journal '127.0.0.3'
    Set-McctlPower $journal
    Save-InstallState $ctx
    if ((Get-FileHash -LiteralPath "$state/state.json").Hash -ne $checkpoint -or
        !(Test-SystemResources $ctx (Get-MachineState) '127.0.0.3')) {
        throw 'Repeated adapter setup did not preserve the checkpoint and managed resources.'
    }
    Write-Host 'Repeated the packaged Windows adapters and verified an unchanged checkpoint.'
    Write-Host 'Registered and verified two login tasks, two Private firewall rules and refreshed two loopback mappings.'

    # A user-owned file in the application directory must survive shell removal.
    $marker = Join-Path $target 'unrelated.txt'
    [IO.File]::WriteAllText($marker,'preserve')
    $remove = Start-Process -FilePath $entry.UninstallString.Trim('"') -WindowStyle Hidden -PassThru
    if (!$remove.WaitForExit(20000) -or $remove.ExitCode -ne 0) { throw 'Uninstall launcher failed.' }
    # NSIS relaunches its uninstaller from a temporary location.
    $deadline = [DateTime]::UtcNow.AddSeconds(60)
    do {
        $left = @(Get-ChildItem -LiteralPath $target -Force | Where-Object FullName -ne $marker)
        if (!$left.Count -and !(Test-Path -LiteralPath $key)) { break }
        if ([DateTime]::UtcNow -gt $deadline) {
            $entryExists = Test-Path -LiteralPath $key
            throw "Uninstall left the package entry ($entryExists) or files ($($left.Name -join ', '))."
        }
        Start-Sleep -Milliseconds 250
    } while ($true)
    if ([IO.File]::ReadAllText($marker) -cne 'preserve') { throw 'Unrelated data changed during removal.' }
    if ((Get-FileHash -LiteralPath $exe.FullName).Hash -ne $original) { throw 'Installer bytes changed during the test.' }
    Write-Host 'Removed the registered package and preserved the unrelated file.'
    Assert-NoPreviewResources
    if ((Test-Path -LiteralPath "$state/state.json") -or (Test-Path -LiteralPath $bootFolder)) {
        throw 'Installer state or protected boot files remain after uninstall.'
    }
    $after = if (Test-Path -LiteralPath $settingsPath) { (Get-FileHash -LiteralPath $settingsPath).Hash }
    if ($baseline -ne $after) { throw 'The WSL configuration was not restored.' }
    Write-Host 'Uninstall restored WSL settings and removed tasks, forwarding, firewall rules, setup state and boot files.'
    if ((Get-AcTimeout $scheme STANDBYIDLE) -ne 1801 -or (Get-AcTimeout $scheme HIBERNATEIDLE) -ne 3602) {
        throw 'Uninstall did not restore the original AC sleep settings.'
    }
    Write-Host 'Uninstall restored both non-zero AC timeouts to the exact second.'
} finally {
    & $powercfg /setactive $originalScheme | Out-Null
    if ($LASTEXITCODE -or (Get-ActivePowerScheme) -ne $originalScheme) { throw 'Cannot restore the original power scheme.' }
    & $powercfg /delete $scheme | Out-Null
    if ($LASTEXITCODE) { throw 'Cannot delete the temporary power scheme.' }
}
