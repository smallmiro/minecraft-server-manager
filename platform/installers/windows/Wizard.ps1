#requires -Version 5.1
[CmdletBinding()]
param([switch]$Resume)

$ErrorActionPreference='Stop'
$root=$PSScriptRoot
foreach ($lib in 'Engine','Wizard','WizardForm') { . "$root/lib/$lib.ps1" }
foreach ($step in 'Windows','Distro','Network','Services','Integration') { . "$root/steps/$step.ps1" }
$directory=Join-Path $env:LOCALAPPDATA 'mcctl/installer'
$versionFile=Join-Path $root 'version.txt'
$version=if (Test-Path -LiteralPath $versionFile) {
    [IO.File]::ReadAllText($versionFile).Trim()
} else { (Get-Content "$root/../../../package.json" -Encoding UTF8 -Raw | ConvertFrom-Json).version }

$ui=New-SetupForm $version
$state=@{
    Page=0; Code=1223; Busy=$false; Repair=$false; Ready=$false; Selection=$null
    Options=$null; Child=$null; Pending=$null; Errors=$null; Result=''
}
$timer=New-Object Windows.Forms.Timer
$timer.Interval=120
$steps=@('Preflight','WSL','Distribution','Provision','Services','Verify','System')

function Show-SetupPage([int]$Number) {
    $state.Page=$Number
    $titles=@('Check this computer','Choose a WSL distribution','Configure mcctl','Installing mcctl','Setup result')
    foreach ($i in 0..4) { $ui.Pages[$i].Visible=($i -eq $Number) }
    $ui.Step.Text="MCCTL   /   $version      $($Number+1) OF 5"
    $ui.Title.Text=$titles[$Number]
    $ui.Next.Text=if ($Number -eq 2) { 'Install' } elseif ($Number -eq 4) { 'Close' } else { 'Next' }
    $ui.Back.Visible=($Number -in 1,2)
    $ui.Cancel.Visible=($Number -lt 3)
    $ui.Next.Enabled=($Number -ne 3)
    if ($Number -eq 0 -and $state.Repair) { $ui.Next.Text='Repair' }
    if ($Number -eq 0 -and !$state.Ready) { $ui.Next.Text='Recheck' }
}

function Read-WizardValues {
    $result=@{}
    foreach ($key in 'AdminEmail','AdminName','Password','PlayitKey','HostIp','MemoryGB') {
        $result[$key]=$ui[$key].Text
    }
    foreach ($key in 'Telemetry','StartAtLogin','KeepAwake','Consent') { $result[$key]=$ui[$key].Checked }
    return $result
}

function Show-SetupResult($Code) {
    $timer.Stop()
    $state.Code=$Code
    $state.Result=Get-SetupResult $Code
    $state.Busy=$false
    Show-SetupPage 4
    $ui.Open.Visible=($state.Result -eq 'Finished')
    switch ($state.Result) {
        'Finished' {
            $ui.Title.Text='mcctl is ready'
            $ip=$ui.HostIp.Text
            $ui.Result.Text="Open http://localhost:5000 on this PC.`r`n`r`nOn a trusted Private network, use http://${ip}:5000 on another device. Create a server and replace <server> with its name.`r`n`r`n<server>.$ip.nip.io:25565`r`n`r`nWSL memory and idle settings take effect on the next WSL virtual machine start."
        }
        'Restart' {
            $ui.Title.Text='Windows needs a restart'
            $ui.Result.Text='Save your work. Sign back in with this Windows account to resume setup. Close to restart later.'
            $ui.Open.Text='Restart Windows'
            $ui.Open.Visible=$true
        }
        default {
            $ui.Title.Text=if ($state.Result -eq 'Cancelled') { 'Administrator approval cancelled' } else { 'Setup could not finish' }
            $ui.Result.Text="Review the progress and correct the problem before retrying. Completed steps will be checked again.`r`n`r`nLog file`r`n$directory\install.log`r`n`r`n" + $state.Hint
            $ui.Next.Text='Retry'
            $ui.Cancel.Visible=$true
        }
    }
}

function Start-Setup($Options, $SecretLine) {
    if ($state.Busy) { return }
    $state.Busy=$true
    $state.Hint=''
    Show-SetupPage 3
    $ui.Log.Clear()
    $ui.Progress.Value=0
    foreach ($i in 0..6) { $ui.StepLabels[$i].Text=$steps[$i] }
    $child=New-Object Diagnostics.Process
    $child.StartInfo=New-SetupProcessInfo $root $Options
    try {
        $child.Start() | Out-Null
        $state.Child=$child
        $state.Errors=$child.StandardError.ReadToEndAsync()
        $state.Pending=$child.StandardOutput.ReadLineAsync()
        $bytes=[Text.Encoding]::UTF8.GetBytes($SecretLine+[char]10)
        try { $child.StandardInput.BaseStream.Write($bytes,0,$bytes.Length) }
        finally { [Array]::Clear($bytes,0,$bytes.Length); $child.StandardInput.Close() }
        $timer.Start()
    } catch {
        $child.Dispose()
        $state.Hint='Cannot start the PowerShell step engine. Check the installed files and application policy.'
        Show-SetupResult 1
    } finally {
        $ui.Password.Clear()
        $ui.PlayitKey.Clear()
    }
}

function Read-SetupProgress {
    while ($state.Pending -and $state.Pending.IsCompleted) {
        $line=$state.Pending.GetAwaiter().GetResult()
        if ($null -eq $line) { $state.Pending=$null; break }
        Update-SetupProgress $ui $line
        if ($line -match '^Stopped: ') {
            $state.Hint=switch ($line) {
                'Stopped: Preflight' { 'Check ports 5000 and 25565 and the selected WSL distribution.' }
                'Stopped: Distribution' { 'Check the WSL registration and review the current distribution plan again.' }
                'Stopped: Provision' { 'Review the distribution changes again and check apt and npm connectivity.' }
                default { $line }
            }
        }
        $state.Pending=$state.Child.StandardOutput.ReadLineAsync()
    }
    if (!$state.Pending -and $state.Child.HasExited) {
        $code=$state.Child.ExitCode
        $state.Child.Dispose()
        $state.Child=$null
        $state.Errors=$null
        Show-SetupResult $code
    }
}

function Add-DistroChoice($Choice) {
    $y=34*$ui.Distributions.Controls.Count
    $label=if (!$Choice.Existing) { "New distribution   /   $($Choice.Name)   (recommended)" }
        elseif ($Choice.Eligible) { "Use existing   /   $($Choice.Name)" }
        else { "$($Choice.Name)   /   $($Choice.Details)" }
    $radio=Add-SetupControl $ui.Distributions RadioButton $label 0 $y 670 32
    $radio.Tag=$Choice
    $radio.Enabled=$Choice.Eligible
    $radio.AutoEllipsis=$true
    $radio.Add_CheckedChanged({
        if (!$this.Checked) { return }
        $state.Selection=$this.Tag
        $ui.Details.Text=$this.Tag.Details
        $ui.Consent.Visible=$this.Tag.Existing
        $ui.Consent.Checked=$false
        $ui.Next.Enabled=!$this.Tag.Existing
    })
    if ($Choice.Eligible -and !$state.Selection) { $radio.Checked=$true }
}

function Show-DistroChoices {
    Show-SetupPage 1
    $ui.Next.Enabled=$false
    $ui.Consent.Visible=$false
    $ui.Distributions.Controls.Clear()
    $ui.Details.Text='Checking existing WSL distributions...'
    $ui.Window.Refresh()
    $state.Selection=$null
    $distro=$state.Context.State.Distro
    $isNew=$state.Context.State.Mode -eq 'new'
    if ($isNew -and ($state.Repair -or !(Find-Distribution $distro))) {
        Add-DistroChoice ([pscustomobject]@{Name=$distro;Existing=$false;Eligible=$true;ExistingInstall=$false
            Details='Setup downloads the official Ubuntu image, verifies its SHA256 and imports it for this Windows user. The server runs inside WSL 2. Uninstall keeps the distribution unless you explicitly choose deletion.'})
    }
    $list=Invoke-Wsl @('--list','--quiet') -AllowFailure
    if ($list.ExitCode -eq 0) {
        foreach ($line in ($list.Output -split '[\r\n]+')) {
            $name=$line.Trim().Trim([char]0)
            if (!$name -or $name -like 'docker-desktop*') { continue }
            if ($state.Repair -and ($isNew -or $name -ne $distro)) { continue }
            Add-DistroChoice (Get-DistributionChoice $directory $root $name $version)
        }
    }
    if (!$state.Selection) {
        $ui.Details.Text='No eligible distribution is available. Check distribution names and WSL versions or remove the name conflict without deleting your data.'
    }
}

function Test-SetupHost {
    $state.Ready=$false
    $state.Repair=Test-Path -LiteralPath (Join-Path $directory 'state.json')
    $ui.Remove.Visible=($state.Repair -and !$Resume -and (Test-Path -LiteralPath "$root/uninstall.exe"))
    $ui.Preflight.Text='Checking Windows, memory, storage and ports...'
    $ui.Plan.Text="Setup checks WSL 2, configures Docker Engine and Node.js in Linux, and starts the mcctl services.`r`n`r`nIt merges WSL settings for all distributions. TCP 5000 and 25565 get LAN forwarding and Private firewall rules. Sign-in scheduling and AC power changes are shown before installation. Keep your work saved before any required restart."
    $ui.Window.Refresh()
    try {
        $state.Context=New-InstallContext $directory $root @{ McctlSpec=$version }
        $ctx=$state.Context
        $valid=Test-WindowsHost $ctx -BeforeSelection:(!$state.Repair)
        $ui.HostIp.Text=$ctx.State.HostIp
        $ui.StartAtLogin.Checked=!$ctx.State.NoAutoStart
        $ui.KeepAwake.Checked=[bool]$ctx.State.KeepAwake
        $ui.Telemetry.Checked=!$ctx.State.NoTelemetry
        if ($ctx.State.MemoryGB) { $ui.MemoryGB.Text=[string]$ctx.State.MemoryGB }
        $ui.Preflight.Text="Windows and account checks passed.`r`nVirtualization, RAM and disk checks passed. WSL ports are rechecked after selection.`r`nDetected LAN address   $($ctx.State.HostIp)"
        $state.Ready=$true
    } catch { $ui.Preflight.Text=$_.Exception.Message }
    Show-SetupPage 0
}

$ui.Consent.Add_CheckedChanged({ $ui.Next.Enabled=$ui.Consent.Checked })
$ui.Cancel.Add_Click({ $ui.Window.Close() })
$ui.Remove.Add_Click({ $state.Code=42; $ui.Window.Close() })
$ui.Privacy.Add_LinkClicked({ [Windows.Forms.MessageBox]::Show($ui.Window,[IO.File]::ReadAllText("$root/privacy.txt"),'mcctl privacy') | Out-Null })
$ui.Back.Add_Click({
    if ($state.Page -eq 1) { Show-SetupPage 0 } else { Show-DistroChoices }
})
$ui.Next.Add_Click({
    try {
        switch ($state.Page) {
            0 {
                if (!$state.Ready) { Test-SetupHost; return }
                if ($state.Repair -and $state.Context.State.Completed -contains 'Services' -and $state.Context.State.Mode -eq 'new') {
                    Start-Setup @{McctlSpec=$version} '{}'
                } else { Show-DistroChoices }
            }
            1 {
                if (!$state.Selection.Eligible -or ($state.Selection.Existing -and !$ui.Consent.Checked)) { return }
                Set-WizardExisting $ui $state.Selection.ExistingInstall
                Show-SetupPage 2
            }
            2 {
                $values=Read-WizardValues
                $options=Get-WizardOptions $state.Selection $values $version
                Start-Setup $options (Get-WizardInput $state.Selection $values)
            }
            4 {
                if ($state.Result -in 'Failed','Cancelled') { Test-SetupHost } else { $ui.Window.Close() }
            }
        }
    } catch { [Windows.Forms.MessageBox]::Show($ui.Window,$_.Exception.Message,'mcctl setup') | Out-Null }
})
$ui.Open.Add_Click({
    if ($state.Result -eq 'Finished') {
        [Diagnostics.Process]::Start('http://localhost:5000') | Out-Null
    } elseif ($state.Result -eq 'Restart') {
        $answer=[Windows.Forms.MessageBox]::Show($ui.Window,'Restart Windows now? Save open files first.','mcctl setup','YesNo','Question','Button2')
        if ($answer -eq 'Yes') { & "$env:SystemRoot/System32/shutdown.exe" /r /t 0 }
    }
})
$ui.Window.Add_FormClosing({ if ($state.Busy) { $_.Cancel=$true } })
$timer.Add_Tick({ Read-SetupProgress })
$ui.Window.Add_Shown({
    Test-SetupHost
    if ($Resume -and $state.Ready -and $state.Repair) { Start-Setup @{Resume=$true} '{}' }
})
try { [void]$ui.Window.ShowDialog() }
finally { $timer.Dispose(); $ui.Window.Dispose() }
exit $state.Code
