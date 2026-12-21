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
$apk = "$out\koggguard-android-0.2.1.apk"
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
    $apkInfo = & "$Tools\aapt2.exe" dump badging "$work\signed.apk"
    if ($LASTEXITCODE -or ($apkInfo -match '^uses-permission') -or
        !($apkInfo -match "name='com.koggguard.android' versionCode='3' versionName='0.2.1'") -or
        !($apkInfo -match "minSdkVersion:'26'") -or !($apkInfo -match "targetSdkVersion:'35'")) {
        throw 'Unexpected version, SDK or permissions in APK'
    }
    $manifest = & "$Tools\aapt2.exe" dump xmltree "$work\signed.apk" --file AndroidManifest.xml
    if ($LASTEXITCODE -or !($manifest -match 'android.intent.action.SEND') -or
        !($manifest -match 'text/plain') -or !($manifest -match 'android.intent.category.LAUNCHER') -or
        !($manifest -match 'allowBackup.*false')) {
        throw 'Missing share target, launcher or backup setting'
    }
    $previous = "$out\koggguard-android-0.2.0.apk"
    if (Test-Path -LiteralPath $previous) {
        $previousId = & "$Jdk\bin\java.exe" -jar "$Tools\lib\apksigner.jar" verify --print-certs $previous
        if ($LASTEXITCODE) { throw 'Invalid previous APK' }
        $nextId = & "$Jdk\bin\java.exe" -jar "$Tools\lib\apksigner.jar" verify --print-certs "$work\signed.apk"
        $signer = '^Signer #1 certificate SHA-256 digest: '
        if ($LASTEXITCODE -or !($previousId -match $signer) -or
                (($previousId -match $signer)[0] -ne ($nextId -match $signer)[0])) {
            throw 'Signing certificate changed between 0.2.0 and 0.2.1'
        }
        Write-Output 'PASS 0.2.0 signing identity preserved'
    }
    Write-Output 'PASS 0.2.1 version, SDK, permissions, share target, backup and launcher checks'
    Copy-Item -LiteralPath "$work\signed.apk" -Destination $apk -Force
    Get-FileHash $apk
} finally {
    $env:JAVA_HOME = $prevJdk
}
