Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()

function Add-SetupControl($Parent, $Kind, $Text, $X, $Y, $Width, $Height) {
    $control=New-Object "System.Windows.Forms.$Kind"
    $control.Text=$Text
    $control.SetBounds($X,$Y,$Width,$Height)
    if ($Kind -eq 'TextBox') {
        $control.BorderStyle='FixedSingle'
        $control.BackColor=[Drawing.Color]::FromArgb(244,248,247)
    }
    if ($Kind -in 'Button','CheckBox','RadioButton') { $control.UseVisualStyleBackColor=$true }
    $Parent.Controls.Add($control)
    return $control
}

function New-SetupForm($Version) {
    $form=New-Object Windows.Forms.Form
    $form.Text="mcctl $Version Setup"
    $form.StartPosition='CenterScreen'
    $form.FormBorderStyle='FixedDialog'
    $form.MaximizeBox=$false
    $form.Font=[Drawing.Font]::new('Segoe UI', 10)
    $form.BackColor=[Drawing.Color]::White
    $form.ForeColor=[Drawing.Color]::FromArgb(28,47,54)
    $form.ClientSize=[Drawing.Size]::new(780,650)
    $form.AutoScaleMode='Dpi'
    $ui=@{Window=$form; Pages=@(); StepLabels=@()}
    $brand=Add-SetupControl $form Panel '' 0 0 780 98
    $brand.BackColor=[Drawing.Color]::FromArgb(18,54,52)
    $brand.ForeColor=[Drawing.Color]::White
    $ui.Step=Add-SetupControl $brand Label 'MCCTL    /    WINDOWS SETUP' 32 14 670 22
    $ui.Step.ForeColor=[Drawing.Color]::FromArgb(156,220,191)
    $ui.Title=Add-SetupControl $brand Label 'Check this computer' 30 37 730 48
    $ui.Title.Font=[Drawing.Font]::new('Segoe UI Semibold',20)
    foreach ($index in 0..4) {
        $page=Add-SetupControl $form Panel '' 32 116 716 454
        $page.Visible=($index -eq 0)
        $ui.Pages+=$page
    }
    $ui.Preflight=Add-SetupControl $ui.Pages[0] Label 'Checking Windows, virtualization, storage and ports...' 0 4 710 156
    $ui.Plan=Add-SetupControl $ui.Pages[0] Label '' 0 160 710 214
    $ui.Remove=Add-SetupControl $ui.Pages[0] Button 'Uninstall mcctl' 0 386 176 36
    $ui.Remove.Visible=$false
    $ui.Distributions=Add-SetupControl $ui.Pages[1] Panel '' 0 0 708 176
    $ui.Distributions.AutoScroll=$true
    $ui.Details=Add-SetupControl $ui.Pages[1] TextBox '' 1 186 705 208
    $ui.Details.Multiline=$true
    $ui.Details.Height=208
    $ui.Details.ScrollBars='Vertical'
    $ui.Details.ReadOnly=$true
    $ui.Consent=Add-SetupControl $ui.Pages[1] CheckBox 'I accept these changes and have closed open sessions in this distribution.' 0 403 710 43
    $settings=$ui.Pages[2]
    $ui.Credentials=Add-SetupControl $settings Panel '' 0 0 716 114
    foreach ($f in @(
        @('AdminEmail','Admin email',0,0),@('AdminName','Display name',364,0),
        @('Password','Password (8+ chars, upper, lower, digit)',0,57),@('PlayitKey','Playit.gg key (optional)',364,57)
    )) {
        $null=Add-SetupControl $ui.Credentials Label $f[1] $f[2] $f[3] 350 23
        $ui[$f[0]]=Add-SetupControl $ui.Credentials TextBox '' $f[2] ($f[3]+23) 342 28
    }
    $ui.AdminName.Text='Admin'
    $ui.Password.UseSystemPasswordChar=$true
    $ui.PlayitKey.UseSystemPasswordChar=$true
    $ui.KeepData=Add-SetupControl $settings Label 'Existing mcctl data will be kept. Account creation and platform initialization are skipped.' 0 16 700 64
    $ui.KeepData.Visible=$false
    $null=Add-SetupControl $settings Label 'Windows LAN IPv4 address' 0 120 340 22
    $ui.HostIp=Add-SetupControl $settings TextBox '' 0 143 342 28
    $null=Add-SetupControl $settings Label 'WSL memory in GiB (blank keeps current)' 364 120 350 22
    $ui.MemoryGB=Add-SetupControl $settings TextBox '' 364 143 342 28
    $ui.StartAtLogin=Add-SetupControl $settings CheckBox 'Start at Windows sign-in and refresh the LAN forwarding address' 0 177 708 27
    $ui.StartAtLogin.Checked=$true
    $ui.KeepAwake=Add-SetupControl $settings CheckBox 'Disable sleep and hibernation on AC power for the active power plan' 0 205 708 27
    $ui.Telemetry=Add-SetupControl $settings CheckBox 'Send console usage analytics' 0 233 708 27
    $ui.Telemetry.Checked=$true
    $ui.Notice=Add-SetupControl $settings Label 'Console usage analytics is on (anonymous install ID and page paths, sent to Google Analytics). To turn it off, set "telemetry": false in <root>/.mcctl.json.' 20 263 686 49
    $ui.Privacy=Add-SetupControl $settings LinkLabel 'Privacy policy' 20 312 330 25
    $ui.Changes=Add-SetupControl $settings Label 'Setup enables or updates WSL 2, merges the idle and optional memory settings in .wslconfig for all distros, and forwards TCP 5000 and 25565 on the selected LAN address. Firewall rules apply to Private networks. Automatic startup creates two sign-in tasks. Windows will ask for administrator approval.' 0 345 706 106
    $progress=$ui.Pages[3]
    $ui.Progress=Add-SetupControl $progress ProgressBar '' 0 2 708 12
    $ui.Progress.Maximum=7
    foreach ($index in 0..6) {
        $x=if ($index -lt 4) {0} else {356}
        $y=27+($index%4)*26
        $item=Add-SetupControl $progress Label '' $x $y 342 26
        $ui.StepLabels+=$item
    }
    $ui.Log=Add-SetupControl $progress TextBox '' 0 142 707 302
    $ui.Log.Multiline=$true
    $ui.Log.Height=302
    $ui.Log.ReadOnly=$true
    $ui.Log.ScrollBars='Vertical'
    $ui.Log.BackColor=[Drawing.Color]::FromArgb(245,248,247)
    $ui.Result=Add-SetupControl $ui.Pages[4] Label '' 0 14 705 270
    $ui.Open=Add-SetupControl $ui.Pages[4] Button 'Open console' 0 301 180 40
    $footer=Add-SetupControl $form Panel '' 0 578 780 72
    $footer.BackColor=[Drawing.Color]::FromArgb(239,244,243)
    $ui.Cancel=Add-SetupControl $footer Button 'Cancel' 30 17 110 38
    $ui.Back=Add-SetupControl $footer Button 'Back' 488 17 110 38
    $ui.Next=Add-SetupControl $footer Button 'Next' 610 17 138 38
    $ui.Next.FlatStyle='Flat'
    $ui.Next.FlatAppearance.BorderSize=0
    $ui.Next.BackColor=[Drawing.Color]::FromArgb(14,100,77)
    $ui.Next.ForeColor=[Drawing.Color]::White
    $form.AcceptButton=$ui.Next
    return $ui
}

function Set-WizardExisting($Ui, [bool]$Existing) {
    $Ui.Credentials.Enabled=!$Existing
    $Ui.Credentials.Visible=!$Existing
    $Ui.KeepData.Visible=$Existing
    $Ui.Telemetry.Enabled=!$Existing
    $Ui.Notice.Visible=!$Existing
    if ($Existing) {
        $Ui.Password.Clear()
        $Ui.PlayitKey.Clear()
        $Ui.Telemetry.Text='Existing usage analytics preferences will be kept'
    } else { $Ui.Telemetry.Text='Send console usage analytics' }
}

function Update-SetupProgress($Ui, $Line) {
    $steps=@('Preflight','WSL','Distribution','Provision','Services','Verify','System')
    $Ui.Log.AppendText($Line+[Environment]::NewLine)
    if ($Line -match '^(Done|Reused|Verified|Running|Stopped): (\w+)') {
        $status=if ($Matches[1] -in 'Reused','Verified') { 'Done' } else { $Matches[1] }
        $index=[Array]::IndexOf($steps,$Matches[2])
        if ($index -ge 0) {
            for ($prior=0; $prior -lt $index; $prior++) {
                $Ui.StepLabels[$prior].Text="$($steps[$prior])   /   Done"
            }
            $Ui.Progress.Value=$index+[int]($status -eq 'Done')
            $Ui.StepLabels[$index].Text="$($steps[$index])   /   $status"
        }
    }
    if ($Line -like 'Console ready at *') {
        $Ui.Progress.Value=$steps.Count
        $Ui.StepLabels[-1].Text='System   /   Done'
    }
}
