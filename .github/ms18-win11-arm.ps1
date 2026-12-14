#requires -Version 5.1
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Artifacts)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$os = Get-CimInstance Win32_OperatingSystem
$windowsIdentity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($windowsIdentity)
$arch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
if ($env:GITHUB_ACTIONS -cne 'true' -or $arch -ne 'ARM64' -or $os.ProductType -ne 1 -or
    !$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Use this check only on a disposable elevated Windows 11 ARM64 runner.'
}
$lab = Join-Path $env:RUNNER_TEMP ('ms18-arm-' + [guid]::NewGuid().ToString('N').Substring(0,8))
$receipt = Join-Path $env:RUNNER_TEMP 'ms18-windows11-arm-result.json'
$proof = [ordered]@{
    Windows = $os.Caption; Build = $os.BuildNumber; Architecture = $arch; SupportedWindowsEdition = $true
    NodeArm64 = $false; CandidateNpm = $false; ZipChecksumVerified = $false; ZipSha256 = ''; SelectedArm64Image = $false
    VirtualMachinePlatformBefore = ''; WslUsableBefore = $false; FeatureExit = $null
    WebDownloadAttempted = $false; WebDownloadExit = $null
    MicrosoftMsiVerified = $false; MsiExit = $null
    VirtualMachinePlatformAfter = ''; WslUsableAfter = $false; FeatureRestartRequired = $false
    ArmImportExit = $null; ArmImportDiagnostic = ''; ArmGuestImported = $false; ArmGuestStarted = $false; FixtureRemoved = $false
}
function Write-Proof {
    [IO.File]::WriteAllText($receipt, ($proof | ConvertTo-Json), [Text.UTF8Encoding]::new($false))
}
Write-Proof
$zip = Join-Path $Artifacts 'mcctl-wsl-3.3.0.zip'
$tgz = Join-Path $Artifacts 'minecraft-docker-mcctl-wsl-3.3.0.tgz'
$actualHash = (Get-FileHash -LiteralPath $zip).Hash
if ($actualHash -cne 'FE05507FF622204D59EAC47EB81BF097B58B00C64CBF1A5B0D2FC5908363333D') { throw 'Unexpected release candidate ZIP.' }
$proof.ZipChecksumVerified = $true
$proof.ZipSha256 = $actualHash
$payload = Join-Path $lab 'payload'
Expand-Archive -LiteralPath $zip -DestinationPath $payload
. (Join-Path $payload 'lib/Engine.ps1')
. (Join-Path $payload 'steps/Windows.ps1')
. (Join-Path $payload 'steps/Distro.ps1')
$distribution = 'minecraft-os'
$state = New-InstallContext (Join-Path $lab 'installer') $payload @{ DistroName = $distribution; Locale = 'en' }
$manifest = Get-RootfsEntry $state
if ($manifest.url -notmatch 'arm64\.wsl$') { throw 'The runtime did not select the official ARM64 WSL image.' }
$proof.SelectedArm64Image = $true

Push-Location -LiteralPath $lab
try {
    $proof.NodeArm64 = (node --print 'process.arch') -ceq 'arm64'
    if (!$proof.NodeArm64) { throw 'Expected a native ARM64 Node.js process.' }
    $reportedVersion = (npm.cmd exec --yes --ignore-scripts --package $tgz -- mcctl-wsl --version) -join [Environment]::NewLine
    if ($LASTEXITCODE -or $reportedVersion.Trim() -cne '3.3.0') { throw 'The exact npm candidate failed to run on ARM64.' }
    $proof.CandidateNpm = $true
} finally { Pop-Location; Write-Proof }

$featureName = 'VirtualMachinePlatform'
$proof.VirtualMachinePlatformBefore = [string](Get-WindowsOptionalFeature -Online -FeatureName $featureName).State
$proof.WslUsableBefore = [bool](Test-WslFeature $state)
$registration = $null
try {
    if (!$proof.WslUsableBefore -or $proof.VirtualMachinePlatformBefore -ne 'Enabled') {
        'The runner is entering the candidate feature setup path.'
        $powershell = Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'
        & $powershell -NoProfile -ExecutionPolicy RemoteSigned -File (Join-Path $payload 'lib/Admin.ps1') -Action Features
        $proof.FeatureExit = $LASTEXITCODE
        $proof.FeatureRestartRequired = $LASTEXITCODE -eq 3010
        if ($proof.FeatureExit -notin 0,3010) {
            'Trying the Microsoft-documented web download on this disposable runner.'
            $info = [Diagnostics.ProcessStartInfo]::new()
            $info.FileName = Join-Path $env:SystemRoot 'System32/wsl.exe'
            $info.Arguments = '--install --no-distribution --web-download'
            $info.UseShellExecute = $false
            $info.RedirectStandardOutput = $true
            $info.RedirectStandardError = $true
            $info.RedirectStandardInput = $true
            $native = [Diagnostics.Process]::Start($info)
            $proof.WebDownloadAttempted = $true
            try {
                $native.StandardInput.Close()
                $stdout = $native.StandardOutput.ReadToEndAsync()
                $stderr = $native.StandardError.ReadToEndAsync()
                if (!$native.WaitForExit(180000)) { $native.Kill(); throw 'The WSL web download did not exit within three minutes.' }
                $proof.WebDownloadExit = $native.ExitCode
                $proof.FeatureRestartRequired = $native.ExitCode -eq 3010
                ($stdout.GetAwaiter().GetResult() + $stderr.GetAwaiter().GetResult()).Replace([string][char]0,'') | Write-Host
            } finally { $native.Dispose() }
        }
    }
    $proof.VirtualMachinePlatformAfter = [string](Get-WindowsOptionalFeature -Online -FeatureName $featureName).State
    $proof.WslUsableAfter = [bool](Test-WslFeature $state)
    Write-Proof
    if (!$proof.WslUsableAfter -and !$proof.FeatureRestartRequired) {
        'Testing the signed Microsoft ARM64 MSI on this disposable runner.'
        $msi = Join-Path $lab 'wsl.3.0.5.0.arm64.msi'
        Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/microsoft/WSL/releases/download/3.0.5/wsl.3.0.5.0.arm64.msi' -OutFile $msi
        if ((Get-FileHash -LiteralPath $msi).Hash -ine '0596d4e3f4df1d7c78eed39ac83576863a9fd663c90fac35f76ba7d2c8d79157') { throw 'Unexpected Microsoft installer checksum.' }
        $signature = Get-AuthenticodeSignature -LiteralPath $msi
        if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(?:^|,\s*)(?:O|CN)=Microsoft Corporation(?:,|$)') {
            throw 'WSL MSI did not have the expected valid Microsoft signature.'
        }
        $proof.MicrosoftMsiVerified = $true
        Write-Proof
        $msiLog = Join-Path $lab 'msi-test.log'
        $install = Start-Process -FilePath (Join-Path $env:SystemRoot 'System32/msiexec.exe') -ArgumentList @('/i',('"'+$msi+'"'),'/qn','/norestart','/l*v',('"'+$msiLog+'"')) -WindowStyle Hidden -Wait -PassThru
        $proof.MsiExit = $install.ExitCode
        $proof.FeatureRestartRequired = $install.ExitCode -eq 3010
        $proof.VirtualMachinePlatformAfter = [string](Get-WindowsOptionalFeature -Online -FeatureName $featureName).State
        $proof.WslUsableAfter = [bool](Test-WslFeature $state)
        if ($install.ExitCode -notin 0,3010) {
            Get-Content -LiteralPath $msiLog | Where-Object { $_ -match 'MainEngineThread is returning|Error [0-9]{3,5}|Return value 3' } | Select-Object -Last 18 | Write-Host
        }
        Write-Proof
    }
    if ($proof.WslUsableAfter -and $proof.VirtualMachinePlatformAfter -eq 'Enabled' -and !$proof.FeatureRestartRequired) {
        if (Find-Distribution $distribution) { throw 'The expected disposable distro name is already in use.' }
        $archive = Join-Path $state.Directory 'rootfs.download'
        $destination = Join-Path (Split-Path $state.Directory) 'wsl'
        try {
            Invoke-WebRequest -UseBasicParsing -Uri $manifest.url -OutFile $archive
            if ((Get-FileHash -LiteralPath $archive).Hash -ine $manifest.sha256) { throw 'The downloaded official ARM64 rootfs checksum does not match.' }
            $arguments = @('--import',$distribution,$destination,$archive,'--version','2')
            $info = [Diagnostics.ProcessStartInfo]::new()
            $info.FileName = Join-Path $env:SystemRoot 'System32/wsl.exe'
            $info.Arguments = ($arguments | ForEach-Object { ConvertTo-NativeArgument $_ }) -join ' '
            $info.UseShellExecute = $false
            $info.RedirectStandardOutput = $true
            $info.RedirectStandardError = $true
            $info.EnvironmentVariables['WSL_UTF8'] = '1'
            $native = [Diagnostics.Process]::Start($info)
            try {
                $stdout = $native.StandardOutput.ReadToEndAsync()
                $stderr = $native.StandardError.ReadToEndAsync()
                if (!$native.WaitForExit(150000)) { $native.Kill(); throw 'The ARM64 import did not exit within the diagnostic deadline.' }
                $proof.ArmImportExit = $native.ExitCode
                $proof.ArmImportDiagnostic = ($stdout.GetAwaiter().GetResult() + $stderr.GetAwaiter().GetResult()).Replace([string][char]0,'').Trim()
                $proof.ArmImportDiagnostic = $proof.ArmImportDiagnostic.Replace($lab, '[fixture directory]')
                Write-Host $proof.ArmImportDiagnostic
            } finally { $native.Dispose() }
        } finally { [IO.File]::Delete($archive) }
        $registration = Find-Distribution $distribution
        $proof.ArmGuestImported = $registration -and $registration.Version -eq 2
        if ($proof.ArmGuestImported) {
            $boot = Invoke-Wsl -Arguments @('--distribution',$distribution,'--user','root','--exec','uname','-m') -AllowFailure
            $proof.ArmGuestStarted = $boot.ExitCode -eq 0 -and $boot.Output -ceq 'aarch64'
            if (!$proof.ArmGuestStarted) { Write-Host ('WSL guest start exit code: ' + $boot.ExitCode) }
        }
    }
} finally {
    $live = Find-Distribution $distribution
    if ($registration -and $live -and $live.Id -ceq $registration.Id) {
        Invoke-Wsl -Arguments @('--unregister',$distribution) | Out-Null
        $proof.FixtureRemoved = !(Find-Distribution $distribution)
    }
    Write-Proof
}
Get-Content -LiteralPath $receipt -Raw
