param([switch]$Rebuild)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
if ((node -p 'process.platform + process.arch') -ne 'win32x64') {
  throw 'Build on Windows x64 with the x64 Node.js runtime.'
}
$runtime = 'dist/windows-runtime'
$out = 'dist/windows'
if ($Rebuild) {
  foreach ($path in 'windows/bin','windows/obj',$out) {
    if (Test-Path $path) { Remove-Item -Recurse -Force $path }
  }
}
if (Test-Path $runtime) { Remove-Item -Recurse -Force $runtime }
node desktop/stage.cjs $runtime
if ($LASTEXITCODE) { throw 'Server staging failed.' }
Copy-Item (node -p 'process.execPath') "$runtime/node.exe"
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = Join-Path (Get-Location) 'dist/windows-runtime.zip'
if (Test-Path $zip) { Remove-Item $zip }
[IO.Compression.ZipFile]::CreateFromDirectory((Resolve-Path $runtime).Path, $zip)
$version = node -p "require('./package.json').version"
dotnet publish windows/Audiator.csproj -c Release -r win-x64 -o $out "-p:Version=$version"
if ($LASTEXITCODE) { throw 'Windows publish failed.' }
if (!(Test-Path "$out/Audiator.exe")) { throw 'Missing Windows executable.' }
Write-Output "Built $out/Audiator.exe"
