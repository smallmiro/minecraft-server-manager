# UI-independent planning for the NSIS launcher and Windows Forms front end.
function Get-WizardOptions($Target, $Values, $Version) {
    if (!$Target.Eligible) { throw 'Choose an eligible WSL distribution.' }
    if ($Target.Existing -and !$Values.Consent) { throw 'Confirm the changes to this distribution.' }
    $ip = $null
    if ($Values.HostIp -notmatch '^\d{1,3}(\.\d{1,3}){3}$' -or ![Net.IPAddress]::TryParse($Values.HostIp,[ref]$ip)) {
        throw 'Supply the Windows LAN IPv4 address.'
    }
    $options = @{ McctlSpec=$Version; HostIp=$Values.HostIp }
    if ($Target.Existing) {
        $options.UseExistingDistro=$Target.Name
        $options.Yes=$true
    } else { $options.DistroName=$Target.Name }
    if ("$($Values.MemoryGB)" -ne '') {
        if ($Values.MemoryGB -notmatch '^[1-9][0-9]{0,3}$' -or [int]$Values.MemoryGB -gt 4096) {
            throw 'WSL memory must be a positive whole number of GiB or blank.'
        }
        $options.MemoryGB=[int]$Values.MemoryGB
    }
    if (!$Target.ExistingInstall) {
        if ($Values.AdminEmail -notmatch '^[^@\s]+@[^@\s]+\.[^@\s]+$' -or !$Values.AdminName.Trim()) {
            throw 'Enter a valid administrator email and name.'
        }
        if (!$Values.Password -or $Values.Password.Length -lt 8 -or $Values.Password -cnotmatch '[A-Z]' -or
            $Values.Password -cnotmatch '[a-z]' -or $Values.Password -notmatch '[0-9]') {
            throw 'Use a password with eight or more characters including uppercase, lowercase and a digit.'
        }
        $options.AdminEmail=$Values.AdminEmail
        $options.AdminName=$Values.AdminName
    }
    if (!$Values.Telemetry) { $options.NoTelemetry=$true }
    if (!$Values.StartAtLogin) { $options.NoAutoStart=$true }
    if ($Values.KeepAwake) { $options.KeepAwake=$true }
    return $options
}

function Get-WizardInput($Target, $Values) {
    $line=@{}
    if ($Target.Existing) { $line.PlanHash=$Target.PlanHash }
    if (!$Target.ExistingInstall) {
        $line.Password=$Values.Password
        $line.PlayitKey=$Values.PlayitKey
    }
    return ($line | ConvertTo-Json -Compress)
}

function New-SetupProcessInfo($Root, $Options) {
    $info = New-Object Diagnostics.ProcessStartInfo
    $info.FileName = Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'
    $arguments = @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',(Join-Path $Root 'install.ps1'),'-WizardInput')
    foreach ($name in 'UseExistingDistro','DistroName','HostIp','AdminName','AdminEmail','MemoryGB','McctlSpec') {
        if ($Options.ContainsKey($name)) { $arguments += @("-$name",[string]$Options[$name]) }
    }
    foreach ($name in 'Yes','NoTelemetry','NoAutoStart','KeepAwake','Resume') {
        if ($Options[$name]) { $arguments += "-$name" }
    }
    $info.Arguments = ($arguments | ForEach-Object { ConvertTo-NativeArgument $_ }) -join ' '
    $info.UseShellExecute=$false
    $info.CreateNoWindow=$true
    $info.RedirectStandardInput=$true
    $info.RedirectStandardOutput=$true
    $info.RedirectStandardError=$true
    $info.StandardOutputEncoding=[Text.UTF8Encoding]::new($false)
    $info.StandardErrorEncoding=$info.StandardOutputEncoding
    return $info
}

function Get-SetupResult([int]$Code) {
    switch ($Code) {
        0 { 'Finished' }
        3010 { 'Restart' }
        1223 { 'Cancelled' }
        default { 'Failed' }
    }
}

function Get-DistributionChoice($Directory, $Root, $Name, $Version) {
    $choice=[pscustomobject]@{Name=$Name;Existing=$true;ExistingInstall=$false;Eligible=$false;Details=''}
    try {
        $target=Find-Distribution $Name
        if (!$target -or $target.Version -ne 2) { throw 'Requires WSL 2.' }
        $check=New-InstallContext $Directory $Root @{UseExistingDistro=$Name;McctlSpec=$Version}
        if ($check.State.DistroId) {
            if ($check.State.DistroId -ne $target.Id) { throw 'The saved distribution registration has changed.' }
        } else {
            $check.State.LinuxUser=Get-DefaultLinuxUser $check
            if ($check.State.LinuxUser -and $check.State.LinuxUser -ne 'root') {
                $check.State.LinuxRoot=Get-LinuxDataRoot $check
            }
        }
        if (!$check.State.LinuxUser -or $check.State.LinuxUser -eq 'root') { throw 'Select a distribution with a non-root default user.' }
        $report=Get-ProvisionReport $check
        Assert-ProvisionEligible $report
        $choice | Add-Member NoteProperty PlanHash (Get-ProvisionPlanHash $check $target $report)
        $choice.ExistingInstall=$report.existingInstall
        if ($check.State.DistroId) {
            $choice.ExistingInstall=$check.State.ExistingInstall -or
                (Test-InitFiles $check $check.State.LinuxRoot @('.mcctl-admin.yml','ecosystem.config.cjs'))
        }
        $details=@($report.warnings) + @($report.changes)
        $details += 'Setup may install Docker Engine, Node.js 22, mcctl and PM2. It enables systemd and a PM2 boot service, and restarts this distro. Uninstall keeps the distribution, data, Docker, Node.js and systemd.'
        if ($choice.ExistingInstall) { $details += 'Existing mcctl data stays in place. Both initialization steps are skipped.' }
        $choice.Details=$details -join [Environment]::NewLine
        $choice.Eligible=$true
    } catch { $choice.Details=$_.Exception.Message }
    return $choice
}
