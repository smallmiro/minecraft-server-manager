function Resolve-InstallerLocale([string]$Locale, [string]$SavedLocale,
    [Globalization.CultureInfo]$UiCulture = [Globalization.CultureInfo]::CurrentUICulture) {
    $selected = if ($Locale) { $Locale } elseif ($SavedLocale) { $SavedLocale } else { $UiCulture.Name }
    $language = ($selected -split '[-_]', 2)[0].ToLowerInvariant()
    if ($language -in 'en','ko','ja') { return $language }
    return 'en'
}

function Get-InstallerMessages($Root, [string]$Locale) {
    $Locale = Resolve-InstallerLocale $Locale
    $path = Join-Path $Root "locales/installer.$Locale.json"
    return Get-Content -LiteralPath $path -Raw -Encoding UTF8 | ConvertFrom-Json -ErrorAction Stop
}

function Get-InstallerOperationMessages($Root, $StatePath, [string]$Locale) {
    $saved = if (!$Locale -and [IO.File]::Exists($StatePath)) {
        try { (Get-Content -LiteralPath $StatePath -Raw -Encoding UTF8 -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop).Locale }
        catch { $null }
    }
    return Get-InstallerMessages $Root (Resolve-InstallerLocale $Locale $saved)
}

function New-InstallerOperationContext($Directory, $Root, $Options) {
    if ($Options.Locale) { $Options.Locale = Resolve-InstallerLocale $Options.Locale }
    try { $context = New-InstallContext $Directory $Root $Options }
    catch {
        $messages = Get-InstallerOperationMessages $Root (Join-Path $Directory 'state.json') $Options.Locale
        throw $messages.OperationState
    }
    $context.Messages = Get-InstallerMessages $Root $context.State.Locale
    return $context
}

function Get-InstallerContextMessages($Context) {
    if ($Context.Messages) { return $Context.Messages }
    return Get-InstallerMessages $Context.InstallerRoot $Context.State.Locale
}

function Read-InstallerStartupChoices($Context, $Options) {
    $state = $Context.State
    $messages = $Context.Messages
    if (!$Options.ContainsKey('LanConsole')) { $state.DisableLanConsole = (Read-Host $messages.ChooseLanConsole) -ne 'y' }
    if (!$Options.ContainsKey('LanMinecraft')) { $state.DisableLanMinecraft = (Read-Host $messages.ChooseLanMinecraft) -ne 'y' }
    if (!$Options.ContainsKey('NoAutoStart')) { $state.NoAutoStart = (Read-Host $messages.ChooseAutoStart) -ne 'y' }
}

function Read-InstallerRestartChoice($Messages) {
    try { return (Read-Host $Messages.ChooseRestart) -ieq 'y' }
    catch { return $false }
}

function Read-InstallerLinuxCredential($Context, [switch]$PromptForNewUsername) {
    if (!(Test-LinuxCredentialRequired $Context)) { return }
    $state = $Context.State
    $messages = $Context.Messages
    if ($state.LinuxAccountConflict -ceq $state.LinuxUser) {
        Set-InstallLinuxUser $state (Read-Host $messages.LinuxUserReplacement)
    } elseif ($PromptForNewUsername) {
        $name = Read-Host ($messages.LinuxUser -f $state.LinuxUser)
        if ($name) { Set-InstallLinuxUser $state $name }
    }
    $password = Read-Host $messages.LinuxPassword -AsSecureString
    $confirmation = Read-Host $messages.LinuxConfirmation -AsSecureString
    if (![PSCredential]::new('linux',$password).GetNetworkCredential().Password.Equals(
        [PSCredential]::new('linux',$confirmation).GetNetworkCredential().Password, [StringComparison]::Ordinal)) {
        throw $messages.LinuxMismatch
    }
    Save-LinuxCredential $Context $password
}

function Get-InstallerSearchUrl($Failure, [string]$Version) {
    $terms = @{
        'npm-unavailable'='npm-unavailable npm package or version unavailable'
        'npm-network'='npm-network npm registry connection failure'
        'npm-tls'='npm-tls npm registry certificate verification'
        'npm-sqlite'='npm-sqlite better-sqlite3 native build failure'
        'npm-install'='npm-install npm global package installation'
        apt='APT package repository problem'
        'plan-changed'='review WSL provisioning changes'
        'linux-account-conflict'='Linux username already exists as a user or group'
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
    if ($Failure.Code -eq 'elevated') { $suggestion = $suggestion -f $Failure.Phase, $Failure.NativeExit }
    if (!$suggestion) { $suggestion = $messages.Remediation.internal }
    $log = Join-Path $Context.Directory 'install.log'
    $component = $messages.Components.($Failure.Component)
    if (!$component) { $component = $Failure.Component }
    Write-Warning ("{0}: {1} ({2}). {3}" -f $messages.StatusFailed, $component, $Failure.Code, $suggestion)
    # Native WSL streaming can leave the console in a mode that does not return to column zero.
    Write-Host -NoNewline ("`r{0}: {1}`r`n" -f $messages.RecoveryLogLabel, $log)
    while ($true) {
        Write-Host -NoNewline ("`r1. {0}   2. {1}   3. {2}   4. {3}`r`n" -f
            $messages.RecoverySearch,$messages.RecoveryLog,$messages.RecoveryRetry,$messages.RecoveryExit)
        switch (Read-Host $messages.RecoverySelect) {
            '1' { Start-Process -FilePath (Get-InstallerSearchUrl $Failure $Context.State.McctlSpec) }
            '2' {
                if (Test-Path -LiteralPath $log -PathType Leaf) {
                    Start-Process -FilePath notepad.exe -ArgumentList (ConvertTo-NativeArgument $log)
                } else { Write-Host -NoNewline ("`r{0}`r`n" -f $messages.RecoveryLogMissing) }
            }
            '3' { return $true }
            default { return $false }
        }
    }
}
