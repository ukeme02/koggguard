param([switch]$Test, [switch]$Package)
$ErrorActionPreference = 'Stop'
$fx = Join-Path $env:windir "Microsoft.NET\Framework64\v4.0.30319"
$compiler = Join-Path $fx "csc.exe"
if (!(Test-Path -LiteralPath $compiler)) { throw 'Use a 64-bit Windows machine with .NET Framework 4.8.' }
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$native = Join-Path $root 'dist\native'
$build = Join-Path $native 'windows-build'
$bundle = Join-Path $build 'koggguard'
$null = New-Item -ItemType Directory -Path $bundle -Force
$program = Join-Path $bundle 'koggguard.exe'

# Pack the same PNG marks used by the browser extension as a multi-size ICO.
$icon = Join-Path $build 'app.ico'
$sizes = @(16, 32, 48, 128)
$ico = [System.IO.BinaryWriter]::new([System.IO.File]::Create($icon))
try {
    $ico.Write([uint16]0)
    $ico.Write([uint16]1)
    $ico.Write([uint16]$sizes.Count)
    $pos = 6 + 16 * $sizes.Count
    foreach ($size in $sizes) {
        $file = Get-Item -LiteralPath (Join-Path $root "icons\$size.png")
        $ico.Write([byte]$size)
        $ico.Write([byte]$size)
        $ico.Write([uint16]0)
        $ico.Write([uint16]1)
        $ico.Write([uint16]32)
        $ico.Write([uint32]$file.Length)
        $ico.Write([uint32]$pos)
        $pos += $file.Length
    }
    foreach ($size in $sizes) { $ico.Write([System.IO.File]::ReadAllBytes((Join-Path $root "icons\$size.png"))) }
}
finally { $ico.Dispose() }

$flags = @('/nologo','/optimize+','/warnaserror+','/platform:x64','/codepage:65001',
    '/r:System.Xaml.dll','/r:System.Security.dll','/r:System.Web.Extensions.dll',
    "/r:$fx\WPF\PresentationCore.dll","/r:$fx\WPF\WindowsBase.dll","/r:$fx\WPF\PresentationFramework.dll",
    "/win32icon:$icon","/resource:$root\icons\128.png,mark.png",
    "/resource:$PSScriptRoot\Theme.xaml,Theme.xaml","/resource:$PSScriptRoot\Main.xaml,Main.xaml",
    "/resource:$PSScriptRoot\Sync.xaml,Sync.xaml")
$code = @("$PSScriptRoot\App.cs","$PSScriptRoot\Glass.cs","$PSScriptRoot\Library.cs","$PSScriptRoot\Transfer.cs","$PSScriptRoot\SyncDialog.cs")
& $compiler @flags /target:winexe "/out:$program" @code
if ($LASTEXITCODE -ne 0) { throw 'Windows compilation failed.' }
Write-Output "Built $program"
if ($Test -or $Package) {
    & $compiler @flags /target:exe /define:UI /main:Koggguard.Tests "/out:$build\Tests.exe" @code "$PSScriptRoot\Tests.cs" "$PSScriptRoot\UiChecks.cs"
    if ($LASTEXITCODE -ne 0) { throw 'Test compilation failed.' }
    & "$build\Tests.exe"
    if ($LASTEXITCODE -ne 0) { throw 'Windows tests failed.' }
}
if ($Package) {
    Copy-Item -LiteralPath "$PSScriptRoot\README.md" -Destination "$bundle\README.md" -Force
    $zip = Join-Path $native 'koggguard-windows-0.2.0.zip'
    Compress-Archive -LiteralPath @($program, "$bundle\README.md") -DestinationPath $zip -Force
    Get-FileHash -LiteralPath $zip -Algorithm SHA256
}
