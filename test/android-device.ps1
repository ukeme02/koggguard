# Dedicated USB test device only. Open the empty library, keep the phone unlocked and idle.
# No install, permission changes, clipboard use or blanket app-data resets.
# If interrupted, remove only the generated test drafts from the library by hand.
param([string]$Adb = 'adb.exe')
$package = 'com.koggguard.android'
$run = Get-Random -Minimum 1000000 -Maximum 9999999
$oak = "KGTestOak$run"
$elm = "KGTestElm$run"
$ash = "KGTestAsh$run"

$ErrorActionPreference='Stop'
function Assert-OurWindow {
    $line = & $adb -d shell dumpsys window displays | Select-String 'mCurrentFocus=.*com\.koggguard\.android/'
    if ("$line" -notmatch 'com\.koggguard\.android/') { throw 'koggguard does not have focus' }
}
function Read-KoggViews {
    Assert-OurWindow
    $out = (& $adb -d exec-out uiautomator dump /dev/tty) -join ''
    if ($out -notmatch '(<hierarchy.+</hierarchy>)') {throw 'No hierarchy'}
    $tree = [xml]$Matches[1]
    $nodes=$tree.SelectNodes("//node[@package='com.koggguard.android']")
    if (!$nodes.Count) { throw 'No visible koggguard views' }
    $script:views=$nodes
}
function Find-KoggItem($key) {
    $hits=@($script:views | Where-Object { $_.text -ceq $key -or $_.'content-desc' -ceq $key })
    if ($hits.Count -ne 1) {throw "Expected one '$key' in koggguard, got $($hits.Count)"}
    return $hits[0]
}
function Assert-KoggItems {
    Read-KoggViews
    foreach($item in $args) { [void](Find-KoggItem $item) }
    "PASS $args"
}
function Invoke-KoggTap($key) {
    $hit=Find-KoggItem $key
    if($hit.bounds -notmatch '^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$' -or $hit.enabled -ne 'true') {throw 'Invalid item'}
    $x=[int](([int]$Matches[1]+[int]$Matches[3])/2)
    $y=[int](([int]$Matches[2]+[int]$Matches[4])/2)
    Assert-OurWindow
    & $adb -d shell input tap $x $y
    Start-Sleep -Milliseconds 550
}

function Write-KoggSample($key,$value) {
    $inputField=Find-KoggItem $key
    if($inputField.focused -ne 'true' -or $inputField.class -ne 'android.widget.EditText' -or $value -cnotmatch '^[a-zA-Z0-9]+$') {throw 'Unexpected field or fixture'}
    Assert-OurWindow
    & $adb -d shell input text $value
    Start-Sleep -Milliseconds 1400
}
function Send-KoggSample($value) {
    Assert-OurWindow
    if ($value -cnotmatch '^KGTest[a-zA-Z0-9]+$') { throw 'Only synthetic shares' }
    & $adb -d shell am start -W -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT $value -n "$package/.MainActivity" | Out-Null
    Start-Sleep -Milliseconds 1000
}
function Restart-KoggApp {
    Assert-OurWindow
    & $adb -d shell am force-stop $package
    if ($LASTEXITCODE) { throw 'Could not stop the test process' }
    & $adb -d shell am start -W -n "$package/.MainActivity" | Out-Null
    Start-Sleep -Milliseconds 900
}

function Remove-KoggSample($sample) {
    if ($sample -cnotin @($oak, $elm)) { throw 'Unexpected marker' }
    Assert-KoggItems $sample 'Search drafts'
    Invoke-KoggTap $sample
    Assert-KoggItems $sample 'Edit draft' 'Delete draft'
    if((Find-KoggItem $sample).class -ne 'android.widget.EditText') { throw 'Unexpected selection' }
    Invoke-KoggTap 'Delete draft'
    Assert-KoggItems 'Delete this draft?' 'Delete' 'Cancel'
    Invoke-KoggTap 'Delete'
}

# Fail closed on existing drafts. Never open an unknown item.
Assert-KoggItems 'Your first draft' 'New draft'
Invoke-KoggTap 'New draft'
Assert-KoggItems 'Start writing…' 'New draft' 'Save'
Write-KoggSample 'Start writing…' $oak
Assert-KoggItems $oak 'Saved on device'
Write-KoggSample $oak 'Edit'
$oak += 'Edit'
Assert-KoggItems $oak 'Saved on device'
Restart-KoggApp

# An incoming share waits for review. Discard the first and save the second.
Assert-KoggItems $oak '1 draft' 'Search drafts'
Send-KoggSample $ash
Assert-KoggItems $ash 'Shared text' 'Review, then save.'
Invoke-KoggTap 'Return to library'
Assert-KoggItems 'Discard changes?' 'Discard'
Invoke-KoggTap 'Discard'
Assert-KoggItems $oak '1 draft'
Send-KoggSample $elm
Assert-KoggItems $elm 'Shared text' 'Review, then save.'
Invoke-KoggTap 'Save'
Assert-KoggItems $elm $oak '2 drafts'
Restart-KoggApp
Assert-KoggItems $elm $oak '2 drafts' 'Search drafts'

# Filtering, clearing and protecting an open editor against incoming text.
Invoke-KoggTap 'Search drafts'
Assert-KoggItems 'Search drafts'
Write-KoggSample 'Search drafts' 'oak'
Assert-KoggItems '1 draft' $oak 'Clear search'
Invoke-KoggTap 'Clear search'
Assert-KoggItems '2 drafts' $elm $oak
Invoke-KoggTap $oak
Assert-KoggItems $oak 'Edit draft' 'Save'
Send-KoggSample $ash
Assert-KoggItems $oak 'Edit draft'
Invoke-KoggTap 'Return to library'
Assert-KoggItems $oak $elm '2 drafts'

# Check selection and cancellation without touching a file provider or entering a key.
Assert-KoggItems $elm $oak '2 drafts' 'Transfer'
Invoke-KoggTap 'Transfer'
Assert-KoggItems 'Encrypted transfer' 'Export selected drafts'
Invoke-KoggTap 'Export selected drafts'
Assert-KoggItems 'Select drafts' '0 selected' 'Select all'
Invoke-KoggTap 'Select all'
Assert-KoggItems '2 selected' 'Export (2)'
Invoke-KoggTap 'Export (2)'
Assert-KoggItems 'Encrypt 2 drafts' 'Cancel'
Invoke-KoggTap 'Cancel'
Assert-KoggItems '2 selected' 'Cancel selection'
Invoke-KoggTap 'Cancel selection'
Assert-KoggItems $elm $oak '2 drafts' 'Transfer'

Remove-KoggSample $elm
Assert-KoggItems $oak '1 draft'
Remove-KoggSample $oak
Assert-KoggItems 'Your first draft'
Restart-KoggApp
Assert-KoggItems 'Your first draft' 'New draft'
