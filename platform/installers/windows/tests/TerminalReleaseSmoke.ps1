#requires -Version 5.1
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$Artifacts,
    [Parameter(Mandatory=$true)][string]$Version
)
$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -ne 5) { throw 'Run this test with Windows PowerShell 5.1.' }
if ($Version -cnotmatch '^(0|[1-9][0-9]*)(\.(0|[1-9][0-9]*)){2}$') { throw 'Expected a numeric release version.' }

$zip = Join-Path $Artifacts "mcctl-wsl-$Version.zip"
$archiveName = Split-Path -Leaf $zip
$digest = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
$checksums = [IO.File]::ReadAllText((Join-Path $Artifacts 'SHA256SUMS'))
if ($checksums -cne "$digest  $archiveName`n") { throw 'The ZIP SHA-256 does not match.' }
$tarball = Join-Path $Artifacts "minecraft-docker-mcctl-wsl-$Version.tgz"
$smoke = Join-Path ([IO.Path]::GetTempPath()) ('mcctl-wsl-release-' + [guid]::NewGuid().ToString('N'))
$previousPath = $env:PATH
$previousLocalAppData = $env:LOCALAPPDATA
try {
    New-Item -ItemType Directory -Path $smoke | Out-Null
    $payload = Join-Path $smoke 'PowerShell ZIP'
    Expand-Archive -LiteralPath $zip -DestinationPath $payload
    if ([IO.File]::ReadAllText((Join-Path $payload 'version.txt')) -cne $Version) { throw 'Unexpected ZIP version.' }
    foreach ($script in Get-ChildItem -LiteralPath $payload -Recurse -Filter '*.ps1') {
        $tokens = $null
        $errors = $null
        $null = [System.Management.Automation.Language.Parser]::ParseFile($script.FullName, [ref]$tokens, [ref]$errors)
        if ($errors) { throw ('Cannot parse ' + $script.Name + ' on Windows PowerShell 5.1: ' + ($errors -join ', ')) }
        if ((Get-AuthenticodeSignature -LiteralPath $script.FullName).Status -ne 'NotSigned') {
            throw "Unexpected Authenticode status for $($script.Name)."
        }
    }

    $env:LOCALAPPDATA = Join-Path $smoke 'isolated-user'
    New-Item -ItemType Directory -Path $env:LOCALAPPDATA | Out-Null
    $system = Join-Path $env:SystemRoot 'System32'
    $env:PATH = @($system, $env:SystemRoot, (Join-Path $system 'WindowsPowerShell/v1.0')) -join ';'
    if (Get-Command node.exe -ErrorAction SilentlyContinue) { throw 'Node.js is available in the ZIP smoke environment.' }
    $powershell = Join-Path $system 'WindowsPowerShell/v1.0/powershell.exe'
    $inspect = Join-Path $payload 'inspect.ps1'
    $start = New-Object Diagnostics.ProcessStartInfo
    $start.FileName = $powershell
    $start.Arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$inspect`" -Locale ja"
    $start.WorkingDirectory = $smoke
    $start.UseShellExecute = $false
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    $start.StandardOutputEncoding = New-Object Text.UTF8Encoding($false)
    $start.StandardErrorEncoding = $start.StandardOutputEncoding
    $process = [Diagnostics.Process]::Start($start)
    try {
        $stdout = $process.StandardOutput.ReadToEndAsync()
        $stderr = $process.StandardError.ReadToEndAsync()
        if (!$process.WaitForExit(60000)) { $process.Kill(); throw 'The ZIP inspection timed out.' }
        if ($process.ExitCode) { throw ('The ZIP inspection failed: ' + $stderr.GetAwaiter().GetResult()) }
        $inspection = $stdout.GetAwaiter().GetResult() | ConvertFrom-Json
        if ($inspection.installed -ne $false -or $inspection.locale -cne 'ja' -or
            !$inspection.PSObject.Properties['distributions']) {
            throw 'The ZIP did not return usable read-only inspection data in a clean user directory.'
        }
        if (Test-Path -LiteralPath (Join-Path $env:LOCALAPPDATA 'mcctl/installer/state.json')) {
            throw 'Read-only inspection wrote installer state.'
        }
    } finally { $process.Dispose() }
    $install = Join-Path $payload 'install.ps1'
    if (!(Get-Help $install -ErrorAction Stop).Name) { throw 'Windows PowerShell could not load ZIP installer help.' }
    $env:PATH = $previousPath

    Push-Location $smoke
    try {
        $cache = Join-Path $smoke 'npm-cache'
        $npmPackage = "--package=$tarball"
        $npmVersion = & npm.cmd exec --loglevel=error --cache $cache --yes $npmPackage -- mcctl-wsl --version --locale en
        if ($LASTEXITCODE -or $npmVersion -cne $Version) { throw 'The Windows npm bin did not report the verified version.' }
        $help = & npm.cmd exec --loglevel=error --cache $cache --yes $npmPackage -- mcctl-wsl --help --locale en
        if ($LASTEXITCODE -or ($help -join "`n") -notmatch 'Usage: mcctl-wsl') { throw 'The Windows npm bin did not display installer help.' }
    } finally { Pop-Location }
} finally {
    $env:PATH = $previousPath
    $env:LOCALAPPDATA = $previousLocalAppData
    if (Test-Path -LiteralPath $smoke) { Remove-Item -LiteralPath $smoke -Recurse -Force }
}
