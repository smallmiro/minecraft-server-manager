function Read-SecretLine($Prompt) {
    if ([Console]::IsInputRedirected) { return [Console]::ReadLine() }
    $secure = Read-Host $Prompt -AsSecureString
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}

function Test-DistroPort($Context, [int]$Port) {
    # Docker publishes 25565 even when there are no game servers yet.
    $probe = 'exec 3<>/dev/tcp/127.0.0.1/' + $Port
    return (Invoke-Linux $Context @('bash', '-c', $probe) -User root -AllowFailure).ExitCode -eq 0
}

function Test-ConsoleHttp {
    try {
        return (Invoke-WebRequest -UseBasicParsing -Uri 'http://localhost:5000' -TimeoutSec 5 -ErrorAction Stop).StatusCode -eq 200
    } catch { return $false }
}

function Test-McctlHealth($Context) {
    return (Test-ConsoleHttp) -and (Test-DistroPort $Context 25565)
}

function Test-McctlServices($Context) {
    if ($Context.State.Completed -notcontains 'Services') { return $false }
    $unit = 'pm2-' + $Context.State.LinuxUser
    return (Test-McctlHealth $Context) -and
        (Invoke-Linux $Context @('systemctl', 'is-enabled', '--quiet', $unit) -User root -AllowFailure).ExitCode -eq 0
}

function Install-McctlServices($Context) {
    $account = Invoke-Linux $Context @('getent', 'passwd', $Context.State.LinuxUser)
    $userHome = ($account -split ':')[5]
    if (!$userHome -or !$userHome.StartsWith('/')) { throw 'Could not resolve the mcctl Linux home directory.' }
    if (!$Context.State.ExistingInstall) {
        if ($Context.State.Completed -notcontains 'Platform init') {
            $init = @('mcctl', 'init', '--host-ip', $Context.State.HostIp)
            if ($Context.PlayitKey) { $init += @('--playit-key', $Context.PlayitKey) }
            else { $init += '--no-playit' }
            if ($Context.State.NoTelemetry) { $init += '--no-telemetry' }
            Invoke-Linux $Context $init | Out-Null
            $Context.State.Completed += 'Platform init'
            Save-InstallState $Context
        }
        if ($Context.State.Completed -notcontains 'Console init') {
            if (!$Context.State.AdminEmail -or !$Context.State.AdminName) { throw 'Supply -AdminEmail and -AdminName for console init.' }
            if (!$Context.Password) { $Context.Password = Read-SecretLine 'Console admin password' }
            if (!$Context.Password) { throw 'A console admin password is required on stdin or at the prompt.' }
            $console = @('mcctl','console','init','--services','api,console','--admin-email',$Context.State.AdminEmail,
                '--admin-name',$Context.State.AdminName,'--access-mode','internal','--password-stdin')
            Invoke-Linux $Context $console -InputLine $Context.Password | Out-Null
            $Context.Password = $null
            $Context.State.Completed += 'Console init'
            Save-InstallState $Context
        }
    }
    Invoke-Linux $Context @('mcctl','router','start') | Out-Null
    Invoke-Linux $Context @('mcctl','console','service','start','--console') | Out-Null
    Invoke-Linux $Context @('/usr/bin/env','PATH=/usr/bin:/usr/local/bin:/usr/sbin:/bin:/sbin',
        'pm2','startup','systemd','-u',$Context.State.LinuxUser,'--hp',$userHome) -User root | Out-Null
}

function Wait-McctlHealth($Context) {
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        if (Test-McctlHealth $Context) { return }
        Start-Sleep -Seconds 2
    }
    throw 'Verification failed. Check mcctl console service status and mcctl router status inside the selected distro.'
}
