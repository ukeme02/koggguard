param(
    [string]$Jdk = $env:JAVA_HOME,
    [string]$Fixture = "",
    [string]$FixtureOutput = ""
)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path "$PSScriptRoot\..\..").Path
$cache = "$repo\dist\android-build"
$test = "$cache\tests"
$json = "$cache\json.jar"
$out = "$repo\dist\native"
New-Item -ItemType Directory -Force -Path $test,$out | Out-Null

# Android provides org.json itself. Only this standalone JVM test needs the JAR.
if (!(Test-Path -LiteralPath $json)) {
    Invoke-WebRequest 'https://repo.maven.apache.org/maven2/org/json/json/20250517/json-20250517.jar' -OutFile $json
}
if ((Get-FileHash -LiteralPath $json).Hash -ne '3EA61B2A06E31EDF1C91134FE9106B0EBB16628BE169F3DB75BC7A2B06B45796') {
    throw "Unexpected test dependency checksum."
}
$sources = foreach ($class in 'Transfer', 'LayoutPolicy', 'EditorSession') {
    "$PSScriptRoot\src\com\koggguard\android\$class.java"
    "$PSScriptRoot\test\${class}Test.java"
}
& "$Jdk\bin\javac.exe" -encoding UTF-8 -classpath $json -d $test @sources
if ($LASTEXITCODE) { throw "Android host tests failed to compile." }
& "$Jdk\bin\java.exe" -classpath "$json;$test" com.koggguard.android.EditorSessionTest
if ($LASTEXITCODE) { throw "Editor tests failed." }
& "$Jdk\bin\java.exe" -classpath $test com.koggguard.android.LayoutPolicyTest
if ($LASTEXITCODE) { throw "Layout policy tests failed." }
if (!$FixtureOutput) { $FixtureOutput = "$out\android-test.koggguard" }
$cases = @($FixtureOutput)
if ($Fixture) { $cases += (Resolve-Path -LiteralPath $Fixture).Path }
& "$Jdk\bin\java.exe" -classpath "$json;$test" com.koggguard.android.TransferTest @cases
if ($LASTEXITCODE) { throw "Transfer tests failed." }
