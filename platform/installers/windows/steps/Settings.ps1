# Update individual INI lines. Never persist the user's unrelated settings in installer state.
function Read-WslDocument($Path) {
    $exists = [IO.File]::Exists($Path)
    $utf8 = [Text.UTF8Encoding]::new($false, $true)
    $text = ''
    if ($exists) {
        $reader = [IO.StreamReader]::new($Path, $utf8, $true)
        try {
            $text = $reader.ReadToEnd()
            $utf8 = $reader.CurrentEncoding
        } finally { $reader.Dispose() }
    }
    $newline = [regex]::Match($text, '\r?\n').Value
    if (!$newline) { $newline = [Environment]::NewLine }
    $lines = [Collections.Generic.List[string]]::new()
    foreach ($line in [regex]::Matches($text, '[^\n]*\n|[^\n]+$')) { $lines.Add($line.Value) }
    return @{ Exists=$exists; Original=$text; Encoding=$utf8; Lines=$lines; Newline=$newline }
}

function Write-WslDocument($Doc, $Path) {
    $text = $Doc.Lines -join ''
    if ($Doc.Exists -and $text -ceq $Doc.Original) { return }
    if ([IO.File]::Exists($Path) -ne $Doc.Exists -or
        ($Doc.Exists -and [IO.File]::ReadAllText($Path, $Doc.Encoding) -cne $Doc.Original)) {
        throw 'The WSL settings changed during installation. Retry.'
    }
    $tmp = "$Path.$([guid]::NewGuid()).tmp"
    try {
        [IO.File]::WriteAllText($tmp, $text, $Doc.Encoding)
        if ($Doc.Exists) { [IO.File]::Replace($tmp, $Path, "$tmp.bak"); [IO.File]::Delete("$tmp.bak") }
        else { [IO.File]::Move($tmp, $Path) }
    } finally { [IO.File]::Delete($tmp) }
}

function Find-WslEntry($Doc, $Section, $Key) {
    $pos = @{ Header=-1; Index=-1; End=$Doc.Lines.Count }
    $inside = $false
    for ($i=0; $i -lt $Doc.Lines.Count; $i++) {
        $line = $Doc.Lines[$i]
        if ($line -match '^\s*\[([^\]]+)\]') {
            if ($inside) { $pos.End = $i }
            $inside = $Matches[1].Trim() -eq $Section
            if ($inside) {
                if ($pos.Header -ge 0) { throw "Duplicate [$Section] in .wslconfig" }
                $pos.Header = $i
            }
        } elseif ($inside -and $line -match "^([ \t]*$Key[ \t]*=[ \t]*)([^#;\r\n]*?)([ \t]*(?:[#;][^\r\n]*)?\r?\n?)\z") {
            if ($pos.Index -ge 0) { throw "Duplicate $Key in .wslconfig" }
            $pos.Index = $i
            $pos.Value = $Matches[2]
            $pos.Prefix = $Matches[1]
            $pos.Suffix = $Matches[3]
        }
    }
    return $pos
}

function Set-WslSettings($Context, $Path = (Join-Path $HOME '.wslconfig')) {
    $doc = Read-WslDocument $Path
    $mode = Find-WslEntry $doc 'wsl2' 'networkingMode'
    if ($mode.Value -and $mode.Value -ne 'nat') { throw 'LAN integration requires NAT networking in .wslconfig.' }
    $settings = $Context.State.Settings
    if (!$settings) {
        $settings = [pscustomobject]@{ Existed=$doc.Exists; Entries=@() }
    }
    $wanted = @(@{ Section='general'; Key='instanceIdleTimeout'; Value='-1' })
    if ($Context.State.MemoryGB) {
        $wanted += @{ Section='wsl2'; Key='memory'; Value="$($Context.State.MemoryGB)GB" }
    }
    foreach ($item in $wanted) {
        $section = $item.Section
        $key = $item.Key
        $pos = Find-WslEntry $doc $section $key
        $entry = $settings.Entries | Where-Object Key -eq $key
        if ($pos.Value -eq $item.Value) { continue }
        $old = if ($pos.Index -ge 0) { $doc.Lines[$pos.Index] } else { $null }
        if ($entry -and $old -cne $entry.Written -and $old -cne $entry.Previous -and $old -cne $entry.Original) {
            throw "The user changed $key. Review .wslconfig before repair."
        }
        if (!$entry) {
            $entry = [pscustomobject]@{
                Section=$section; Key=$key; Original=$old; Written=''
                NewSection=($pos.Header -lt 0); AddedNewline=$false
            }
            $settings.Entries += $entry
        }
        # Journal the last applied line until the replacement has succeeded.
        $entry | Add-Member NoteProperty Previous $old -Force
        if ($pos.Index -ge 0) {
            $entry.Written = $pos.Prefix + $item.Value + $pos.Suffix
            $doc.Lines[$pos.Index] = $entry.Written
        } else {
            if ($pos.End -gt 0 -and !$doc.Lines[$pos.End-1].EndsWith([string][char]10)) {
                $doc.Lines[$pos.End-1] += $doc.Newline
                $entry.AddedNewline = $true
            }
            if ($pos.Header -lt 0) { $doc.Lines.Add("[$section]" + $doc.Newline); $pos.End++ }
            $entry.Written = "$key=$($item.Value)" + $doc.Newline
            $doc.Lines.Insert($pos.End, $entry.Written)
        }
    }
    $Context.State.Settings = $settings
    Save-InstallState $Context
    Write-WslDocument $doc $Path
    foreach ($item in $settings.Entries) { $item.PSObject.Properties.Remove('Previous') }
    Save-InstallState $Context
}

function Restore-WslSettings($Context, $Path = (Join-Path $HOME '.wslconfig')) {
    $settings = $Context.State.Settings
    if (!$settings -or ![IO.File]::Exists($Path)) { return }
    $doc = Read-WslDocument $Path
    for ($i=$settings.Entries.Count-1; $i -ge 0; $i--) {
        $entry = $settings.Entries[$i]
        $pos = Find-WslEntry $doc $entry.Section $entry.Key
        if ($pos.Index -lt 0 -or ($doc.Lines[$pos.Index] -cne $entry.Written -and
            $doc.Lines[$pos.Index] -cne $entry.Previous)) { continue }
        if ($null -ne $entry.Original) {
            $doc.Lines[$pos.Index] = $entry.Original
        } else {
            $doc.Lines.RemoveAt($pos.Index)
            if ($entry.NewSection -and $pos.End -eq $pos.Header+2) { $doc.Lines.RemoveAt($pos.Header) }
            if ($entry.AddedNewline -and $doc.Lines.Count -and $doc.Lines.Count -eq ($pos.Index - [int]$entry.NewSection)) {
                $doc.Lines[$doc.Lines.Count-1] = $doc.Lines[$doc.Lines.Count-1].TrimEnd([char]13,[char]10)
            }
        }
    }
    if (!$settings.Existed -and !$doc.Lines.Count) { [IO.File]::Delete($Path) }
    else { Write-WslDocument $doc $Path }
}
