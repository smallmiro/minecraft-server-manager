# Included verbatim in both release launchers. Keep this file ASCII for Windows PowerShell 5.1.
function Get-McctlSetupIdentity([string]$Path) {
    $info = (Get-Item -LiteralPath $Path).VersionInfo
    return @{
        ProductName = $info.ProductName
        ProductVersion = $info.ProductVersion
        FileVersion = $info.FileVersion
        Status = (Get-AuthenticodeSignature -LiteralPath $Path).Status.ToString()
    }
}

function Confirm-McctlPreview([string]$Version, [string]$Digest) {
    Add-Type -AssemblyName System.Windows.Forms
    $message = "mcctl $Version is an UNSIGNED Windows preview.`n`n" +
        "The SHA-256 checksum matches this release, but Windows cannot verify the publisher. " +
        "SmartScreen may warn you. Back up your worlds before installing.`n`n" +
        "SHA-256: $Digest`n`nOpen the setup wizard?"
    $answer = [Windows.Forms.MessageBox]::Show($message, 'mcctl setup', 'YesNo', 'Warning', 'Button2')
    return $answer -eq [Windows.Forms.DialogResult]::Yes
}

function Invoke-McctlLauncher([string]$Version, [string]$Digest) {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    if ($Version -cnotmatch '\A[0-9]+\.[0-9]+\.[0-9]+\z' -or $Digest -cnotmatch '\A[0-9a-f]{64}\z') {
        throw 'Invalid mcctl release details.'
    }
    $url = "https://github.com/smallmiro/minecraft-server-manager/releases/download/v$Version"
    $name = "mcctl-setup-$Version.exe"
    $dir = Join-Path ([IO.Path]::GetTempPath()) ("mcctl-" + [guid]::NewGuid().ToString('N'))
    $null = New-Item -ItemType Directory -Path $dir
    $exe = Join-Path $dir $name
    $sums = Join-Path $dir 'SHA256SUMS'
    try {
        Write-Host "Downloading mcctl $Version for Windows..."
        Invoke-WebRequest -UseBasicParsing -Uri "$url/SHA256SUMS" -OutFile $sums -TimeoutSec 60
        if ([IO.File]::ReadAllText($sums) -cne "$Digest  $name`n") {
            throw 'The release checksum does not match this launcher.'
        }
        Invoke-WebRequest -UseBasicParsing -Uri "$url/$name" -OutFile $exe -TimeoutSec 120
        if ((Get-FileHash -Algorithm SHA256 -LiteralPath $exe).Hash -ne $Digest) {
            throw 'The downloaded mcctl setup file failed SHA-256 verification.'
        }
        $info = Get-McctlSetupIdentity $exe
        if ($info.ProductName -cne 'mcctl' -or $info.FileVersion -cne $Version -or
            $info.ProductVersion -cne $Version -or $info.Status -cne 'NotSigned') {
            throw 'Unexpected Windows preview identity or signature status.'
        }
        if (!(Confirm-McctlPreview $Version $Digest)) {
            Write-Host 'Setup cancelled.'
            return
        }
        $process = Start-Process -FilePath $exe -Wait -PassThru
        switch ($process.ExitCode) {
            0    { return }
            1223 { Write-Host 'Setup cancelled.' }
            3010 { Write-Host 'Restart Windows and sign in again to resume setup.' }
            default { throw "mcctl setup exited with code $($process.ExitCode)." }
        }
    } finally {
        Remove-Item -LiteralPath $exe,$sums -Force -ErrorAction SilentlyContinue
        [IO.Directory]::Delete($dir)
    }
}
