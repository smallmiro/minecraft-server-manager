#requires -Version 5.1
# Single elevation boundary. WSL distros and HKCU settings belong to the
# unelevated installer; this batch only configures machine-wide features.
$ErrorActionPreference = 'Stop'
$env:WSL_UTF8 = '1'
$feature = Get-WindowsOptionalFeature -Online -FeatureName VirtualMachinePlatform
if ($feature.State -eq 'EnablePending') { exit 3010 }
& wsl.exe --version *> $null
if ($feature.State -ne 'Enabled' -or $LASTEXITCODE -ne 0) {
    & wsl.exe --install --no-distribution
    if ($LASTEXITCODE -notin 0,3010) { exit $LASTEXITCODE }
    if ($feature.State -ne 'Enabled' -or $LASTEXITCODE -eq 3010) { exit 3010 }
}
& wsl.exe --update
exit $LASTEXITCODE
