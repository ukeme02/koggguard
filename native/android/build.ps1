param(
    [string]$Jdk = $env:JAVA_HOME,
    [string]$Tools = "$env:ANDROID_HOME\build-tools\35.0.1",
    [string]$Platform = "$env:ANDROID_HOME\platforms\android-35\android.jar"
)
# A self-contained beta build. The signing key is private to this checkout.
$ErrorActionPreference = 'Stop'
function Invoke-BuildTool {
    & $args[0] @($args | Select-Object -Skip 1)
    if ($LASTEXITCODE) { throw "$($args[0]) failed ($LASTEXITCODE)" }
}

$repo = (Resolve-Path "$PSScriptRoot\..\..").Path
$cache = "$repo\dist\android-build"
$out = "$repo\dist\native"
$work = "$cache\build-$([guid]::NewGuid().ToString('N'))"
New-Item -ItemType Directory -Force -Path "$work\classes","$work\gen","$work\dex",$out | Out-Null
$Jdk = (Resolve-Path $Jdk).Path
$Tools = (Resolve-Path $Tools).Path
$Platform = (Resolve-Path $Platform).Path
$apk = "$out\koggguard-android-0.1.0.apk"
$identity = "$cache\development.p12"
$pass = "$cache\key-password.txt"
$prevJdk = $env:JAVA_HOME
try {
    $env:JAVA_HOME = $Jdk
    Invoke-BuildTool "$Tools\aapt2.exe" compile --dir "$PSScriptRoot\res" -o "$work\res.zip"
    Invoke-BuildTool "$Tools\aapt2.exe" link -o "$work\base.apk" -I $Platform --manifest "$PSScriptRoot\AndroidManifest.xml" --java "$work\gen" "$work\res.zip"
    $sources = @(Get-ChildItem -Path "$PSScriptRoot\src","$work\gen" -Filter *.java -Recurse | ForEach-Object { $_.FullName })
    Invoke-BuildTool "$Jdk\bin\javac.exe" -source 8 -target 8 -encoding UTF-8 -bootclasspath "$Platform;$Tools\core-lambda-stubs.jar" -d "$work\classes" @sources
    Invoke-BuildTool "$Jdk\bin\jar.exe" cf "$work\classes.jar" -C "$work\classes" .
    Invoke-BuildTool "$Jdk\bin\java.exe" -Xmx512m -cp "$Tools\lib\d8.jar" com.android.tools.r8.D8 --release --min-api 26 --lib $Platform --output "$work\dex" "$work\classes.jar"
    Invoke-BuildTool "$Jdk\bin\jar.exe" uf "$work\base.apk" -C "$work\dex" classes.dex
    Invoke-BuildTool "$Tools\zipalign.exe" -f 4 "$work\base.apk" "$work\aligned.apk"

    if (!(Test-Path -LiteralPath $identity)) {
        $secret = New-Object byte[] 32
        $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
        try { $rng.GetBytes($secret) } finally { $rng.Dispose() }
        [IO.File]::WriteAllText($pass, [Convert]::ToBase64String($secret))
        Invoke-BuildTool "$Jdk\bin\keytool.exe" -genkeypair -keystore $identity -storetype PKCS12 '-storepass:file' $pass '-keypass:file' $pass -alias beta -keyalg RSA -keysize 3072 -validity 10000 -dname 'CN=koggguard Android Development'
    }
    Invoke-BuildTool "$Jdk\bin\java.exe" -jar "$Tools\lib\apksigner.jar" sign --ks $identity --ks-pass "file:$pass" --v4-signing-enabled false --out "$work\signed.apk" "$work\aligned.apk"
    Invoke-BuildTool "$Jdk\bin\java.exe" -jar "$Tools\lib\apksigner.jar" verify --verbose --print-certs "$work\signed.apk"
    Invoke-BuildTool "$Tools\zipalign.exe" -c 4 "$work\signed.apk"
    Invoke-BuildTool "$Tools\aapt2.exe" dump permissions "$work\signed.apk"
    Copy-Item -LiteralPath "$work\signed.apk" -Destination $apk -Force
    Get-FileHash $apk
} finally {
    $env:JAVA_HOME = $prevJdk
}
