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

function Assert-PreviewPayload($Source, $Target, $Version, $Entry) {
    $uninstall = Join-Path $Target 'uninstall.exe'
    if ($Entry.DisplayName -cne 'mcctl' -or $Entry.DisplayVersion -cne $Version -or
        $Entry.InstallLocation -ne $Target -or $Entry.UninstallString -ne ('"' + $uninstall + '"')) {
        throw 'Unexpected Installed apps registration.'
    }
    if (!(Test-Path -LiteralPath $uninstall -PathType Leaf) -or !(Get-Item -LiteralPath $uninstall).Length) {
        throw 'Missing uninstall.exe.'
    }
    if ([IO.File]::ReadAllText((Join-Path $Target 'version.txt')) -cne $Version) {
        throw 'Incorrect version.txt supplied to the wizard.'
    }
    $payload = @('Wizard.ps1','install.ps1','inspect.ps1','uninstall.ps1','start.ps1','network.ps1','mcctl-boot.ps1','privacy.txt',
        'locales\installer.en.json','locales\installer.ko.json','locales\installer.ja.json',
        'wsl\provision.sh','wsl\rootfs.json','mcctl-components.txt','mcctl-LICENSE.txt')
    foreach ($folder in 'lib','steps') {
        foreach ($file in Get-ChildItem -LiteralPath (Join-Path $Source $folder) -File -Filter '*.ps1') {
            if ($folder -eq 'lib' -and $file.Name -eq 'Tailscale.ps1') { continue }
            $payload += Join-Path $folder $file.Name
        }
    }
    foreach ($relative in $payload) {
        $installed = Join-Path $Target $relative
        $original = if ($relative -eq 'mcctl-LICENSE.txt') { '../../../LICENSE' } else { $relative }
        if (!(Test-Path -LiteralPath $installed -PathType Leaf) -or
            (Get-FileHash -LiteralPath $installed).Hash -ne (Get-FileHash -LiteralPath (Join-Path $Source $original)).Hash) {
            throw "Missing or modified installer file: $relative"
        }
    }
    $expected = $payload + @('version.txt','uninstall.exe')
    foreach ($file in Get-ChildItem -LiteralPath $Target -Force -Recurse -File) {
        $relative = $file.FullName.Substring($Target.Length + 1)
        if ($relative -notin $expected) { throw "Unexpected bundled file: $relative" }
    }
}
