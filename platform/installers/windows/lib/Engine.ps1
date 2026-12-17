#requires -Version 5.1
function New-InstallContext($Directory, $InstallerRoot, $Options) {
    [IO.Directory]::CreateDirectory($Directory) | Out-Null
    $path = Join-Path $Directory 'state.json'
    if (Test-Path -LiteralPath $path) {
        $state = Get-Content -LiteralPath $path -Encoding UTF8 -Raw | ConvertFrom-Json -ErrorAction Stop
        if ($state.Schema -ne 1 -or $state.Mode -notin 'new','existing' -or !$state.Distro) {
            throw "Unrecognized installer state in $path"
        }
        if (($Options.Resume -or $Options.EnforcePendingVersion) -and $state.Completed -notcontains 'System' -and $state.McctlSpec) {
            $payload = Join-Path $InstallerRoot 'version.txt'
            $proposed = $Options.McctlSpec
            if (!$proposed -and $state.McctlSpec -cmatch '^\d+\.\d+\.\d+$' -and [IO.File]::Exists($payload)) {
                $proposed = [IO.File]::ReadAllText($payload).Trim()
            }
            if ($proposed -and $proposed -cne $state.McctlSpec) {
                throw 'Use the saved installer version to finish the pending setup.'
            }
        }
    } else {
        if ($Options.Resume) { throw 'Resume requires a saved state.json.' }
        $state = [pscustomobject]@{
            Schema = 1; Mode = 'new'; Distro = 'minecraft-os'; DistroId = $null
            LinuxUser = 'mcctl'; LinuxRoot = ''; ExistingInstall = $false
            AdminName = ''; AdminEmail = ''; HostIp = ''; NoTelemetry = $false
            Yes = $false; McctlSpec = ''; Completed = @()
        }
    }
    if ($Options.UseExistingDistro -or $Options.DistroName) {
        $mode = 'new'
        $name = $Options.DistroName
        if ($Options.UseExistingDistro) {
            if ($name) { throw 'Choose either -UseExistingDistro or -DistroName.' }
            $mode = 'existing'
            $name = $Options.UseExistingDistro
        }
        if ($name -match '^[\-]|[\x00-\x1f"]') { throw 'Invalid WSL distribution name.' }
        $resumeSaved = $state.ResumeRoot -or [IO.File]::Exists((Join-Path $Directory 'resume.clixml'))
        if (($state.DistroId -or $resumeSaved) -and ($name -ne $state.Distro -or $mode -ne $state.Mode)) {
            throw 'This installation already manages a different target distribution.'
        }
        if ($name -ne $state.Distro -or $mode -ne $state.Mode) {
            $state.Yes = $false
            $state.LinuxRoot = ''
            $state | Add-Member NoteProperty LinuxCredentialId '' -Force
        }
        $state.Mode = $mode
        $state.Distro = $name
    }
    if (!$state.PSObject.Properties['LinuxPasswordApplied']) {
        $state | Add-Member NoteProperty LinuxPasswordApplied $false
    }
    if ($Options.LinuxUser) {
        Set-InstallLinuxUser $state ([string]$Options.LinuxUser)
    }
    if (!$state.PSObject.Properties['Locale']) {
        $language = [Globalization.CultureInfo]::CurrentUICulture.TwoLetterISOLanguageName
        if ($language -notin 'en','ko','ja') { $language = 'en' }
        $state | Add-Member NoteProperty Locale $language
    }
    if ($Options.Locale) { $state.Locale = $Options.Locale }
    # A submitted settings page replaces earlier choices. A resume or repair without
    # a settings page uses the checkpoint, including the original privacy preference.
    if ($Options.WizardInput -and $Options.HostIp) {
        $state.NoTelemetry = $false
        foreach ($key in 'NoAutoStart','KeepAwake','MemoryGB') {
            if ($state.PSObject.Properties[$key]) { $state.$key = if ($key -eq 'MemoryGB') { 0 } else { $false } }
        }
    }
    foreach ($key in 'AdminEmail','AdminName','HostIp','McctlSpec','NoTelemetry','Yes') {
        if ($Options.ContainsKey($key)) {
            if ($key -in 'NoTelemetry','Yes') { $state.$key = [bool]$Options[$key] }
            else { $state.$key = [string]$Options[$key] }
        }
    }
    # Keep schema 1 checkpoints written by the original six-step installer usable.
    foreach ($item in @{ MemoryGB=0; NoAutoStart=$false; KeepAwake=$false; PublicNetwork=$false; DisableLanConsole=$false; DisableLanMinecraft=$false; Settings=$null; Integration=$null }.GetEnumerator()) {
        if (!$state.PSObject.Properties[$item.Key]) { $state | Add-Member NoteProperty $item.Key $item.Value }
    }
    foreach ($key in 'MemoryGB','NoAutoStart','KeepAwake','PublicNetwork') {
        if ($Options.ContainsKey($key)) {
            if ($key -eq 'MemoryGB') { $state.MemoryGB = [int]$Options.MemoryGB }
            else { $state.$key = [bool]$Options[$key] }
        }
    }
    foreach ($service in 'LanConsole','LanMinecraft') {
        if ($Options[$service]) { $state."Disable$service" = $Options[$service] -eq 'Disabled' }
    }
    if (!$state.McctlSpec) {
        $versionFile = Join-Path $InstallerRoot 'version.txt'
        if (Test-Path -LiteralPath $versionFile -PathType Leaf) {
            $version = [IO.File]::ReadAllText($versionFile).Trim()
            if ($version -cnotmatch '^\d+\.\d+\.\d+$') { throw 'The installer version.txt must contain its numeric release version.' }
            $state.McctlSpec = $version
        } else {
            $manifest = Join-Path $InstallerRoot '../../../package.json'
            $state.McctlSpec = (Get-Content -Raw -LiteralPath $manifest | ConvertFrom-Json).version
        }
    }
    return @{
        State = $state; Directory = $Directory; InstallerRoot = $InstallerRoot
        Password = $null; PlayitKey = $Options.PlayitKey; RebootRequired = $false
        ConfirmChanges = [bool]$Options.Yes; PlanShown = $false
        WizardInput = [bool]$Options.WizardInput; TerminalInput = [bool]$Options.TerminalInput
    }
}

function Save-InstallState($Context) {
    $path = Join-Path $Context.Directory 'state.json'
    $json = $Context.State | ConvertTo-Json -Depth 8
    if ([IO.File]::Exists($path) -and [IO.File]::ReadAllText($path) -ceq $json) { return }
    $temp = "$path.tmp"
    [IO.File]::WriteAllText($temp, $json, (New-Object Text.UTF8Encoding($false)))
    if ([IO.File]::Exists($path)) {
        [IO.File]::Replace($temp, $path, "$path.bak")
        [IO.File]::Delete("$path.bak")
    } else {
        [IO.File]::Move($temp, $path)
    }
}

function Write-StepProgress($Context, $Message, [switch]$GuestProgress) {
    $display = $Message
    if ($Message -cmatch '^(Running|Installing|Done|Verified|Reused|Stopped|Failed): ([a-zA-Z0-9-]+(?: [a-zA-Z0-9-]+)*)$') {
        $status = @{ Running='active'; Installing='active'; Done='verified'; Verified='verified'; Reused='reused'; Stopped='failed'; Failed='failed' }
        $action = $Matches[1]
        $name = $Matches[2]
        $component = $name.ToLowerInvariant().Replace(' ', '-')
        if ($status[$action] -eq 'failed' -and !$Context.FailedComponent) { $Context.FailedComponent = $component }
        if ($Context.TerminalInput) { [Console]::WriteLine("MCCTL_STATUS`t{0}`t{1}", $component, $status[$action]) }
        if ($Context.Messages) {
            $label = $Context.Messages.Components.$component
            if (!$label) { $label = $name }
            $display = '{0}: {1}' -f $Context.Messages.("Status$action"),$label
        }
    }
    if ($GuestProgress -and !$Context.TerminalInput -and !$Context.WizardInput) {
        # WSL can change the shared console mode during streaming. Write both CR and LF explicitly.
        Write-Host -NoNewline "`r$display`r`n"
    } else {
        Write-Host $display
    }
    $line = '{0:o} {1}{2}' -f [DateTimeOffset]::Now, $Message, [Environment]::NewLine
    [IO.File]::AppendAllText((Join-Path $Context.Directory 'install.log'), $line)
}

function Get-TerminalInstallFailure($Context, [int]$ExitCode, [string]$Detail) {
    $component = if ($Context -and $Context.FailedComponent) { $Context.FailedComponent } else { 'setup' }
    if ($Context.Batch -and $ExitCode -notin 0,3010,1223) {
        $adminFailure = Get-AdminFailure $Context.Batch
        if ($adminFailure) { return $adminFailure }
    }
    $code = if ($ExitCode -eq 3010) { 'reboot-required' }
    elseif ($ExitCode -eq 1223) { 'uac-cancelled' }
    elseif ($Detail -match 'saved installer version') { 'setup-version' }
    elseif ($Detail -match 'Linux username conflicts with an existing user or group') {
        $component = 'distribution'
        'linux-account-conflict'
    }
    elseif ($Detail -eq 'Ubuntu WSL rootfs download is unavailable.') {
        $component = 'distribution'
        'rootfs-download'
    }
    elseif ($Detail -eq 'Downloaded WSL rootfs SHA256 does not match the installer manifest.') {
        $component = 'distribution'
        'rootfs-checksum'
    }
    elseif ($Detail -match 'planned changes differ|Review the (distribution|listed) changes') { 'plan-changed' }
    elseif ($Detail -match 'port.*(in use|already|owned|occupied)|portproxy owns') { 'port-in-use' }
    elseif ($Context -and $Context.NpmFailure) {
        $component = $Context.NpmFailure.Component
        $Context.NpmFailure.Code
    }
    elseif ($component -in 'package-index','docker-repository','nodejs-repository','ca-certificates','curl') { 'apt' }
    elseif ($component -eq 'preflight') { 'prerequisites' }
    elseif ($Detail -match 'Missing installer asset|requires a saved state|not found') { 'not-found' }
    else { 'internal' }
    return [pscustomobject]@{ Component = $component; Code = $code }
}

function Invoke-InstallStep($Context, $Name, [scriptblock]$Test, [scriptblock]$Invoke) {
    try { $done = & $Test }
    catch {
        Write-StepProgress $Context "Stopped: $Name"
        throw
    }
    if (!$done) {
        $Context.State.Completed = @($Context.State.Completed | Where-Object { $_ -ne $Name })
        Save-InstallState $Context
        Write-StepProgress $Context "Running: $Name"
        try { & $Invoke }
        catch {
            # A child's output may include secrets. Persist only the step name.
            Write-StepProgress $Context "Stopped: $Name"
            throw
        }
    }
    if ($Context.State.Completed -notcontains $Name) {
        $Context.State.Completed += $Name
    }
    Save-InstallState $Context
    $result = if ($done) { 'Reused' } else { 'Verified' }
    Write-StepProgress $Context ("${result}: $Name")
}

# Windows PowerShell 5.1 has no ProcessStartInfo.ArgumentList. Quote native argv
# using Windows' backslash/quote rules, including a trailing backslash in a path.
function ConvertTo-NativeArgument([string]$Value) {
    if ($Value -ne '' -and $Value -notmatch '[\s"]') { return $Value }
    return '"' + (($Value -replace '(\\*)"', '$1$1\"') -replace '(\\+)$', '$1$1') + '"'
}

function Invoke-Wsl([string[]]$Arguments, [AllowNull()][string]$InputLine, [switch]$AllowFailure,
    [string]$Executable = (Join-Path $env:SystemRoot 'System32/wsl.exe'), [scriptblock]$OnOutputLine) {
    $info = New-Object Diagnostics.ProcessStartInfo
    $info.FileName = $Executable
    $info.Arguments = ($Arguments | ForEach-Object { ConvertTo-NativeArgument $_ }) -join ' '
    $info.UseShellExecute = $false
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $info.StandardOutputEncoding = New-Object Text.UTF8Encoding($false)
    $info.EnvironmentVariables['WSL_UTF8'] = '1'
    $process = New-Object Diagnostics.Process
    $process.StartInfo = $info
    $bytes = $null
    $write = $null
    try {
        # Windows PowerShell 5.1 initializes the redirected input writer from
        # Console.InputEncoding and may flush its preamble before raw writes.
        $inputEncoding = [Console]::InputEncoding
        $hasPreamble = $inputEncoding.GetPreamble().Length -gt 0
        try {
            if ($hasPreamble) { [Console]::InputEncoding = [Text.UTF8Encoding]::new($false) }
            $process.Start() | Out-Null
        } finally {
            if ($hasPreamble) { [Console]::InputEncoding = $inputEncoding }
        }
        if ($OnOutputLine) { $read = $process.StandardOutput.ReadLineAsync() }
        else { $stdout = $process.StandardOutput.ReadToEndAsync() }
        $stderr = $process.StandardError.ReadToEndAsync()
        if ($PSBoundParameters.ContainsKey('InputLine')) {
            $bytes = [Text.Encoding]::UTF8.GetBytes($InputLine + [char]10)
            $write = $process.StandardInput.BaseStream.WriteAsync($bytes, 0, $bytes.Length)
        }
        if (!$write) { $process.StandardInput.Close() }
        if ($OnOutputLine) {
            while ($true) {
                if ($write) {
                    # Drain output while sending a script, then signal EOF once the write completes.
                    [Threading.Tasks.Task]::WhenAny([Threading.Tasks.Task[]]@($read, $write)).GetAwaiter().GetResult() | Out-Null
                    if ($write.IsCompleted) {
                        $null = $write.GetAwaiter().GetResult()
                        $process.StandardInput.Close()
                        $write = $null
                    }
                }
                $line = $read.GetAwaiter().GetResult()
                if ($null -eq $line) { break }
                & $OnOutputLine $line | Out-Null
                $read = $process.StandardOutput.ReadLineAsync()
            }
        }
        if ($write) {
            $null = $write.GetAwaiter().GetResult()
            $process.StandardInput.Close()
        }
        $process.WaitForExit()
        $output = if ($OnOutputLine) { '' } else { $stdout.GetAwaiter().GetResult() }
        $null = $stderr.GetAwaiter().GetResult()
        if (!$AllowFailure -and $process.ExitCode -ne 0) { throw "WSL exited with code $($process.ExitCode)." }
        return [pscustomobject]@{ ExitCode = $process.ExitCode; Output = $output.TrimEnd() }
    } finally {
        $process.Dispose()
        if ($bytes) { [Array]::Clear($bytes, 0, $bytes.Length) }
    }
}

function Invoke-Linux($Context, [string[]]$Command, $User = $Context.State.LinuxUser, [string]$InputLine, [switch]$AllowFailure, [scriptblock]$OnOutputLine) {
    $arguments = @('--distribution', $Context.State.Distro, '--user', $User, '--cd', '~', '--exec')
    if ($Context.State.LinuxRoot -and $User -ne 'root') {
        $arguments += @('/usr/bin/env', ('MCCTL_ROOT=' + $Context.State.LinuxRoot))
    }
    $options = @{ Arguments = $arguments + $Command; AllowFailure = $AllowFailure }
    if ($PSBoundParameters.ContainsKey('InputLine')) { $options.InputLine = $InputLine }
    if ($OnOutputLine) { $options.OnOutputLine = $OnOutputLine }
    $result = Invoke-Wsl @options
    if ($AllowFailure) { return $result }
    return $result.Output
}

function Invoke-InstallWorkflow($Context) {
    Invoke-InstallStep $Context 'Preflight' { Test-WindowsHost $Context } { throw 'Preflight failed.' }
    Invoke-InstallStep $Context 'WSL' { Test-WslFeature $Context } { Install-WslFeature $Context }
    if ($Context.State.Mode -eq 'new' -and $Context.State.LinuxCredentialId -and !$Context.State.LinuxPasswordApplied) {
        Read-LinuxCredential $Context | Out-Null
    }
    Invoke-InstallStep $Context 'Distribution' { Test-Distribution $Context } { Set-Distribution $Context }
    Assert-DedicatedLinuxAccount $Context
    Initialize-GuestRecord $Context
    $firstProvision = $Context.State.Completed -notcontains 'Provision'
    Invoke-InstallStep $Context 'Provision' { Test-Provisioned $Context } { Install-Provision $Context }
    Set-NewDistroPassword $Context
    $record = $Context.State.Guest
    if ($firstProvision -and $record -and !$record.ExistingCli) {
        $record.Cli = Get-GuestFileStamp $Context Cli
        Save-InstallState $Context
    }
    Invoke-InstallStep $Context 'Services' { Test-McctlServices $Context } {
        Install-McctlServices $Context
        Save-GuestServices $Context
    }
    Clear-RebootCredentials $Context
    Invoke-InstallStep $Context 'Verify' { Test-McctlHealth $Context } { Wait-McctlHealth $Context }
    Invoke-InstallStep $Context 'System' { Test-McctlIntegration $Context } { Install-McctlIntegration $Context }
}

function Set-InstallLinuxUser($State, [string]$User) {
    if ($User -cnotmatch '^[a-z_][a-z0-9_-]{0,31}$' -or $User -ceq 'root') {
        throw 'Choose a valid non-root Linux username.'
    }
    if ($State.Mode -ne 'new' -or ($State.DistroId -and $State.LinuxUser -cne $User -and
        !(Test-LinuxAccountReselection $State))) {
        throw 'The Linux account can be selected only for a new dedicated distribution.'
    }
    Assert-LinuxAccountNotRejected $State $User
    if ($State.LinuxUser -cne $User) {
        $State | Add-Member NoteProperty LinuxCredentialId '' -Force
    }
    $State.LinuxUser = $User
}

function Test-LinuxAccountReselection($State) {
    if ($State.Mode -ne 'new' -or !$State.DistroId -or $State.LinuxAccountChecked -ne $false -or
        !$State.LinuxAccountConflict -or $State.LinuxPasswordApplied -or $State.Completed -contains 'Provision') {
        return $false
    }
    $registration = Find-Distribution $State.Distro
    return [bool]($registration -and $registration.Id -eq $State.DistroId -and $registration.Version -eq 2)
}

function Assert-LinuxAccountNotRejected($State, [string]$User) {
    if ($State.LinuxAccountConflict -and $State.LinuxAccountConflict -ceq $User) {
        throw 'The Linux username conflicts with an existing user or group in this WSL distribution.'
    }
}

function Save-LinuxCredential($Context, [SecureString]$Password) {
    $state = $Context.State
    if ($state.Mode -ne 'new' -or $state.LinuxPasswordApplied -or
        ($state.DistroId -and !$state.LinuxCredentialId -and !(Test-LinuxAccountReselection $state))) {
        throw 'A saved Linux password is only accepted for an unfinished dedicated distribution.'
    }
    if ($state.DistroId) { Assert-LinuxCredentialRegistration $Context }
    Assert-LinuxAccountNotRejected $state $state.LinuxUser
    if (!$Password -or !$Password.Length) { throw 'A Linux password is required for the selected account.' }
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Password)
    try {
        if ([Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) -match '[\r\n\x00]') {
            throw 'The Linux password must be a single line.'
        }
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    }
    $id = [guid]::NewGuid().ToString()
    $record = [pscustomobject]@{
        Id = $id
        Distro = $state.Distro
        Credential = [PSCredential]::new($state.LinuxUser, $Password)
    }
    $path = Join-Path $Context.Directory 'credentials.clixml'
    $temp = "$path.tmp"
    try {
        $record | Export-Clixml -LiteralPath $temp
        if ([IO.File]::Exists($path)) {
            [IO.File]::Replace($temp, $path, "$path.bak")
            [IO.File]::Delete("$path.bak")
        } else {
            [IO.File]::Move($temp, $path)
        }
    } finally { [IO.File]::Delete($temp) }
    $state | Add-Member NoteProperty LinuxCredentialId $id -Force
    Save-InstallState $Context
}

function Read-LinuxCredential($Context) {
    $state = $Context.State
    $path = Join-Path $Context.Directory 'credentials.clixml'
    if ($state.Mode -ne 'new' -or !$state.LinuxCredentialId -or ![IO.File]::Exists($path)) {
        throw 'The Linux credentials for this installation are missing.'
    }
    try { $record = Import-Clixml -LiteralPath $path -ErrorAction Stop }
    catch { throw 'Cannot read the saved Linux credentials for this installation.' }
    if ($record.Id -cne $state.LinuxCredentialId -or $record.Distro -ne $state.Distro -or
        $record.Credential -isnot [PSCredential] -or $record.Credential.UserName -cne $state.LinuxUser -or
        !$record.Credential.Password.Length) {
        throw 'The saved Linux credentials belong to a different installation or account.'
    }
    return $record.Credential
}

function Test-LinuxCredentialRequired($Context) {
    $state = $Context.State
    if ($state.Mode -ne 'new' -or $state.LinuxPasswordApplied) { return $false }
    if ($state.DistroId -and !$state.LinuxCredentialId) { return Test-LinuxAccountReselection $state }
    try {
        Read-LinuxCredential $Context | Out-Null
        return $false
    } catch { return $true }
}

function Assert-LinuxCredentialRegistration($Context) {
    $registration = Find-Distribution $Context.State.Distro
    if (!$registration -or $registration.Id -ne $Context.State.DistroId -or $registration.Version -ne 2) {
        throw 'The WSL registration changed before the Linux password could be applied.'
    }
}

function Save-RebootCredentials($Context) {
    # Windows PowerShell serializes SecureString using the current user's DPAPI key.
    $values = @{}
    foreach ($name in 'Password','PlayitKey') {
        if ($Context[$name]) { $values[$name] = ConvertTo-SecureString $Context[$name] -AsPlainText -Force }
    }
    if ($values.Count) {
        $values.Distro = $Context.State.Distro
        $values.Mode = $Context.State.Mode
        $values.AdminEmail = $Context.State.AdminEmail
        $values | Export-Clixml -LiteralPath (Join-Path $Context.Directory 'resume.clixml')
    }
}

function Restore-RebootCredentials($Context) {
    $path = Join-Path $Context.Directory 'resume.clixml'
    if (!(Test-Path -LiteralPath $path)) { return }
    $restored = @{}
    try {
        $values = Import-Clixml -LiteralPath $path -ErrorAction Stop
        if ($values -isnot [Collections.IDictionary] -or ($values.Distro -and
            ($values.Distro -cne $Context.State.Distro -or $values.Mode -cne $Context.State.Mode -or
                $values.AdminEmail -cne $Context.State.AdminEmail))) {
            throw 'Invalid credential scope.'
        }
        foreach ($name in 'Password','PlayitKey') {
            if ($null -eq $values[$name]) { continue }
            if ($values[$name] -isnot [SecureString]) { throw 'Invalid credential type.' }
            if ($Context[$name]) { continue }
            $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($values[$name])
            try { $restored[$name] = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
            finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
        }
    } catch {
        if ($Context.Password -or $Context.Messages) { return }
        throw 'Cannot read the saved dashboard resume credentials. Re-enter the dashboard password in an interactive setup.'
    }
    foreach ($name in $restored.Keys) { $Context[$name] = $restored[$name] }
}

function Clear-RebootCredentials($Context) {
    [IO.File]::Delete((Join-Path $Context.Directory 'resume.clixml'))
    $Context.Password = $null
    $Context.PlayitKey = $null
}
