param([switch]$Install,[string]$Serial)
$ErrorActionPreference = 'Stop'
$base = Join-Path $HOME '.tizen-extension-platform\server\sdktools'
$tz = Join-Path $base 'data\tools\tizen-core\tz.exe'
$sdb = Join-Path $base 'data\tools\sdb.exe'
$profiles = Join-Path $base 'sdk-data\profile\profiles.xml'
if (!(Test-Path $tz) -or !(Test-Path $profiles)) { throw 'Tizen VS Code SDK or profiles.xml not found.' }
$profile = ([xml](Get-Content -Raw -Encoding UTF8 $profiles)).DocumentElement.GetAttribute('active')
if (!$profile) { throw 'Select an active Samsung TV signing profile in Certificate Manager.' }
$build = Join-Path $PSScriptRoot 'build'
[void](New-Item -Type Directory -Force $build)
$raw = Join-Path $build 'base.wgt'
$package = Join-Path $build 'Cinevo.wgt'
Add-Type -AssemblyName System.IO.Compression.FileSystem
foreach ($path in @($raw,$package)) {if(Test-Path $path){Remove-Item -LiteralPath $path}}
$zip = [System.IO.Compression.ZipFile]::Open($raw, 'Create')
try {
  foreach($file in @('config.xml','index.html','start.js','icon.png')){
    [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,(Join-Path $PSScriptRoot "widget\$file"),$file)
  }
} finally { $zip.Dispose() }
& $tz pack -t wgt -p $profiles -s $profile -b $raw -o $package
if ($LASTEXITCODE -ne 0 -or !(Test-Path $package)) { throw 'Signing failed. Check your Samsung TV profile.' }
$zip = [System.IO.Compression.ZipFile]::OpenRead($package)
try {
  foreach ($entry in @('author-signature.xml','signature1.xml','config.xml','index.html','start.js','icon.png')) {
    if (!$zip.GetEntry($entry)) { throw "Missing WGT entry: $entry" }
  }
} finally { $zip.Dispose() }
Remove-Item -LiteralPath $raw
Write-Host "Signed: $package"
if ($Install) {
  $devices = @(& $sdb devices | ForEach-Object {if ($_ -match '^(\S+)\s+device\s+'){ $Matches[1] }})
  if (!$Serial -and $devices.Count -eq 1) { $Serial = $devices[0] }
  if (!$Serial -or $devices -notcontains $Serial) { throw 'Connect one TV in Device Manager or specify -Serial.' }
  & $tz install -e $Serial -p $package
  if ($LASTEXITCODE -ne 0) { throw 'Check Permit to install applications and the TV DUID in your distributor certificate.' }
}
