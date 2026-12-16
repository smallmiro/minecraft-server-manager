#requires -Version 5.1
[CmdletBinding()]
param([ValidateSet('Import','Capture','Record','Cleanup')][string]$Phase)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$windows = Get-CimInstance Win32_OperatingSystem
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($identity)
if ($env:GITHUB_ACTIONS -cne 'true' -or $windows.ProductType -eq 1 -or
    !$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Use the disposable Windows Server runner.'
}

$root = Join-Path $env:RUNNER_TEMP 'mcctl-wsl-progress'
$payload = Join-Path $root 'payload'
$stateDir = Join-Path $root 'state'
$receipt = Join-Path $root 'progress.json'
$originalSettings = Join-Path $root 'original.wslconfig'
$settingsMarker = Join-Path $root 'settings-managed'
$settings = Join-Path $env:USERPROFILE '.wslconfig'
$distro = 'minecraft-os'
$version = '3.3.2'
$expectedZip = 'D3494318B14F8EDF12520256DAAFD62039604640F09AEC8578FA9CCA337B664A'
$utf8 = [Text.UTF8Encoding]::new($false)

function Save-Proof($Proof) {
    [IO.File]::WriteAllText($receipt,($Proof | ConvertTo-Json -Depth 6),$utf8)
}

if ($Phase -eq 'Import') {
    if (Test-Path -LiteralPath $root) { throw 'A prior fixture directory exists.' }
    [IO.Directory]::CreateDirectory($root) | Out-Null
    $proof = [ordered]@{
        Platform=$windows.Caption; Release=$version; ZipVerified=$false; Stage='checking the archive'
        ImportedWsl2=$false; NativeConsole=$false; Provisioned=$false; CleanedUp=$false
        PackageColumns=[ordered]@{}; UnmatchedPackageRows=[ordered]@{}
    }
    Save-Proof $proof
    $zipName = "mcctl-wsl-$version.zip"
    $release = "https://github.com/smallmiro/minecraft-server-manager/releases/download/v$version"
    foreach ($asset in $zipName,'SHA256SUMS') {
        Invoke-WebRequest -UseBasicParsing -Uri "$release/$asset" -OutFile (Join-Path $root $asset) -TimeoutSec 60
    }
    $zip = Join-Path $root $zipName
    $manifest = (Get-Content -LiteralPath (Join-Path $root 'SHA256SUMS') -Raw).Trim() -split '\s+'
    if ((Get-FileHash -LiteralPath $zip).Hash -cne $expectedZip -or $manifest.Count -ne 2 -or
        $manifest[0] -ine $expectedZip -or $manifest[1] -cne $zipName) { throw 'Published ZIP checksum mismatch.' }
    Expand-Archive -LiteralPath $zip -DestinationPath $payload
    $proof.ZipVerified = $true
    $proof.Stage = 'importing WSL 2'
    Save-Proof $proof
}

if ($Phase -eq 'Cleanup' -and !(Test-Path -LiteralPath $settingsMarker -PathType Leaf)) { return }
foreach ($file in 'lib/Engine.ps1','lib/InstallerLanguage.ps1','steps/Windows.ps1','steps/Distro.ps1','steps/Guest.ps1') {
    . (Join-Path $payload $file)
}
if ($Phase -ne 'Import') { $proof = Get-Content -LiteralPath $receipt -Raw -Encoding UTF8 | ConvertFrom-Json }

switch ($Phase) {
    'Import' {
        $lxx = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Lxss'
        if (Get-ChildItem -LiteralPath $lxx -ErrorAction SilentlyContinue | Where-Object { $_.GetValue('DistributionName') }) {
            throw 'A pre-existing WSL registration was found.'
        }
        if ([IO.File]::Exists($settings)) { [IO.File]::Copy($settings,$originalSettings) }
        [IO.File]::WriteAllText($settingsMarker,'fixture')
        [IO.File]::WriteAllLines($settings,[string[]]@('[wsl2]','networkingMode=nat'))
        Invoke-Wsl @('--shutdown') | Out-Null
        $context = New-InstallContext $stateDir $payload @{
            DistroName=$distro; LinuxUser='progressfixture'; McctlSpec=$version; Locale='ko'; NoTelemetry=$true
        }
        if (!(Test-WslFeature $context)) { throw 'The Windows fixture has no working WSL2 runtime.' }
        Set-Distribution $context
        $registration = Find-Distribution $distro
        $proof.ImportedWsl2 = $registration.Version -eq 2 -and $registration.Id -ceq $context.State.DistroId
        Save-Proof $proof
        if (!$proof.ImportedWsl2) { throw 'Could not verify the imported WSL2 fixture.' }
    }
    'Capture' {
        if (!$proof.ImportedWsl2) { throw 'No verified fixture for native progress capture.' }
        $arguments = @('-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',
            ('"' + $PSCommandPath + '"'),'-Phase','Record')
        $shell = Join-Path ([Environment]::SystemDirectory) 'WindowsPowerShell/v1.0/powershell.exe'
        $worker = Start-Process -FilePath $shell -ArgumentList $arguments -WindowStyle Hidden -PassThru
        if (!$worker.WaitForExit(720000)) {
            Stop-Process -InputObject $worker -Force
            throw 'The isolated provisioning console did not finish within twelve minutes.'
        }
        Get-Content -LiteralPath $receipt -Raw -Encoding UTF8
        if ($worker.ExitCode -ne 0) { throw 'The isolated provisioning console failed its check.' }
    }
    'Record' {
        $expectedPackages = 'ca-certificates','docker-engine','docker-compose','nodejs','npm','pm2','mcctl','sqlite'
        $proof.PackageColumns = [ordered]@{}
        $proof.UnmatchedPackageRows = [ordered]@{}
        $proof.Stage = 'opening the native console'
        Save-Proof $proof
        try {
            if ([Console]::IsOutputRedirected) { throw 'There is no native console output buffer.' }
            $script:terminal = $Host.UI.RawUI
            $proof.NativeConsole = $script:terminal.BufferSize.Width -gt 60
            if (!$proof.NativeConsole) { throw 'The native console is too narrow for the verification.' }
            $context = New-InstallContext $stateDir $payload @{ Resume=$true }
            $registration = Find-Distribution $distro
            if (!$proof.ImportedWsl2 -or $context.State.Distro -cne $distro -or
                !$registration -or $registration.Id -cne $context.State.DistroId -or $registration.Version -ne 2) {
                throw 'The isolated guest registration changed.'
            }
            $context.Messages = Get-InstallerMessages $payload 'ko'
            $script:bundledProgress = (Get-Command Write-StepProgress -CommandType Function).ScriptBlock
            function Write-StepProgress($Context, $Message, [switch]$GuestProgress) {
                & $script:bundledProgress @PSBoundParameters
                if (!$GuestProgress) { return }
                $event = [regex]::Match($Message,'^(?<status>Verified|Reused|Done): (?<name>[\w-]+)$')
                if (!$event.Success -or $event.Groups['name'].Value -cnotin $expectedPackages) { return }
                $name = $event.Groups['name'].Value
                $caption = $Context.Messages.Components.$name
                if (!$caption) { $caption = $name }
                $label = '{0}: {1}' -f $Context.Messages.('Status' + $event.Groups['status'].Value),$caption
                # Some Windows consoles return the wide Hangul glyph in both cells without a trailing flag.
                $wideLabel = [regex]::Replace($label,'[\uAC00-\uD7A3]','$0$0')
                $cursor = $script:terminal.CursorPosition
                $width = $script:terminal.BufferSize.Width
                $column = -1
                $nearby = @()
                for ($row=$cursor.Y; $row -ge [Math]::Max(0,$cursor.Y - 4); $row--) {
                    $rectangle = [Management.Automation.Host.Rectangle]::new(0,$row,$width - 1,$row)
                    $cells = $script:terminal.GetBufferContents($rectangle)
                    $line = [Text.StringBuilder]::new()
                    $columns = [Collections.Generic.List[int]]::new()
                    for ($i=0; $i -lt $width; $i++) {
                        $cell = $cells[0,$i]
                        if ($cell.BufferCellType -eq [Management.Automation.Host.BufferCellType]::Trailing) { continue }
                        $null = $line.Append($cell.Character)
                        $columns.Add($i)
                    }
                    $text = $line.ToString()
                    $offset = $text.IndexOf($label,[StringComparison]::Ordinal)
                    if ($offset -lt 0) { $offset = $text.IndexOf($wideLabel,[StringComparison]::Ordinal) }
                    if ($offset -ge 0) {
                        $column = $columns[$offset]
                        break
                    }
                    $package = $text.IndexOf($name,[StringComparison]::Ordinal)
                    if ($package -ge 0 -and $package -le 28 -and $text.TrimEnd().EndsWith($name,[StringComparison]::Ordinal)) {
                        $prefix = $text.Substring(0,$package)
                        $nearby += @{ Row=$row - $cursor.Y; PackageColumn=$columns[$package]
                            PrefixCodes=@($prefix.ToCharArray() | ForEach-Object { [int]$_ }) }
                    }
                }
                if ($column -lt 0) { $proof.UnmatchedPackageRows[$name] = @{ CursorX=$cursor.X; Nearby=$nearby } }
                if (!$proof.PackageColumns.Contains($name) -or $column -ne 0) { $proof.PackageColumns[$name] = $column }
                Save-Proof $proof
            }
            $proof.Stage = 'real Linux package provisioning'
            Save-Proof $proof
            Assert-DedicatedLinuxAccount $context
            Invoke-InstallStep $context 'Provision' { Test-Provisioned $context } { Install-Provision $context }
            $proof.Provisioned = $context.State.Completed -contains 'Provision'
            foreach ($component in $expectedPackages) {
                if (!$proof.PackageColumns.Contains($component) -or $proof.PackageColumns[$component] -ne 0) {
                    throw "The native console did not display $component in column zero."
                }
            }
            $proof.Stage = 'verified'
        } catch {
            $proof | Add-Member NoteProperty FailureType $_.Exception.GetType().Name -Force
            throw
        } finally { Save-Proof $proof }
    }
    'Cleanup' {
        try {
            $statePath = Join-Path $stateDir 'state.json'
            if (Test-Path -LiteralPath $statePath) {
                $state = Get-Content -LiteralPath $statePath -Raw -Encoding UTF8 | ConvertFrom-Json
                $guest = Find-Distribution $distro
                if ($guest -and $guest.Id -ceq $state.DistroId -and $state.Distro -ceq $distro) {
                    Invoke-Wsl @('--unregister',$distro) | Out-Null
                }
                $proof.CleanedUp = !(Find-Distribution $distro)
            }
        } finally {
            if (Test-Path -LiteralPath $settingsMarker) {
                if ([IO.File]::Exists($originalSettings)) { [IO.File]::Copy($originalSettings,$settings,$true) }
                else { [IO.File]::Delete($settings) }
            }
            Save-Proof $proof
        }
        if ($proof.ImportedWsl2 -and !$proof.CleanedUp) { throw 'The isolated fixture registration survived cleanup.' }
    }
}
