function Get-InstallerMessages($Root, [ValidateSet('en','ko','ja')][string]$Locale) {
    if (!$Locale) { $Locale = 'en' }
    $path = Join-Path $Root "locales/installer.$Locale.json"
    return Get-Content -LiteralPath $path -Raw -Encoding UTF8 | ConvertFrom-Json -ErrorAction Stop
}

function Get-InstallerSearchUrl($Failure, [string]$Version) {
    $terms = @{
        apt='APT package repository problem'
        'plan-changed'='review WSL provisioning changes'
        'port-in-use'='Windows TCP port already in use'
        prerequisites='Windows 11 WSL 2 required components'
        'not-found'='installation files missing'
        internal='Windows installation troubleshooting'
    }
    $component = if ($Failure.Component -cmatch '^[a-z][a-z0-9-]{0,40}$') { $Failure.Component } else { 'setup' }
    $suggestion = $terms[$Failure.Code]
    if (!$suggestion) { $suggestion = $terms.internal }
    $product = if ($Version -cmatch '^\d{1,6}\.\d{1,6}\.\d{1,6}$') { "mcctl $Version" } else { 'mcctl' }
    $query = [Uri]::EscapeDataString("Ubuntu 26.04 WSL $product $component $suggestion")
    return "https://www.google.com/search?q=$query"
}

function Invoke-InstallerRecovery($Context, $Failure) {
    $messages = $Context.Messages
    $suggestion = $messages.Remediation.($Failure.Code)
    if (!$suggestion) { $suggestion = $messages.Remediation.internal }
    $log = Join-Path $Context.Directory 'install.log'
    Write-Warning ("{0}: {1}. {2}" -f $messages.StatusFailed, $Failure.Component, $suggestion)
    Write-Host ("{0}: {1}" -f $messages.RecoveryLogLabel, $log)
    while ($true) {
        Write-Host ("1. {0}   2. {1}   3. {2}   4. {3}" -f
            $messages.RecoverySearch,$messages.RecoveryLog,$messages.RecoveryRetry,$messages.RecoveryExit)
        switch (Read-Host $messages.RecoverySelect) {
            '1' { Start-Process -FilePath (Get-InstallerSearchUrl $Failure $Context.State.McctlSpec) }
            '2' {
                if (Test-Path -LiteralPath $log -PathType Leaf) {
                    Start-Process -FilePath notepad.exe -ArgumentList (ConvertTo-NativeArgument $log)
                } else { Write-Host $messages.RecoveryLogMissing }
            }
            '3' { return $true }
            default { return $false }
        }
    }
}
