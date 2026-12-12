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

# A user-owned file in the application directory must survive shell removal.
$marker = Join-Path $target 'unrelated.txt'
[IO.File]::WriteAllText($marker,'preserve')
$remove = Start-Process -FilePath $entry.UninstallString.Trim('"') -WindowStyle Hidden -PassThru
if (!$remove.WaitForExit(20000) -or $remove.ExitCode -ne 0) { throw 'Uninstall launcher failed.' }
# NSIS relaunches its uninstaller from a temporary location.
$deadline = [DateTime]::UtcNow.AddSeconds(30)
do {
    $left = @(Get-ChildItem -LiteralPath $target -Force | Where-Object FullName -ne $marker)
    if (!$left.Count -and !(Test-Path -LiteralPath $key)) { break }
    if ([DateTime]::UtcNow -gt $deadline) { throw 'The package entry or setup files remain after uninstall.' }
    Start-Sleep -Milliseconds 250
} while ($true)
if ([IO.File]::ReadAllText($marker) -cne 'preserve') { throw 'Unrelated data changed during removal.' }
if ((Get-FileHash -LiteralPath $exe.FullName).Hash -ne $original) { throw 'Installer bytes changed during the test.' }
Write-Host 'Removed the registered package and preserved the unrelated file.'
