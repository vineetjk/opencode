# Installs RockyCode (the private OpenCode build) for the current Windows user.
#
# Run from the unzipped release folder:
#   powershell -ExecutionPolicy Bypass -File .\install.ps1
#
# Copies the .exe files to %LOCALAPPDATA%\Programs\rockycode and adds that folder to your PATH. Nothing is downloaded.
# Afterwards, run `rockycode setup` to add your model endpoints.
param(
  [string]$Destination = (Join-Path $env:LOCALAPPDATA "Programs\rockycode")
)

$ErrorActionPreference = "Stop"
$source = $PSScriptRoot

$executables = Get-ChildItem -Path $source -Filter "*.exe"
if (-not $executables) { throw "No .exe files next to install.ps1 in $source" }

New-Item -ItemType Directory -Force -Path $Destination | Out-Null
$executables | Copy-Item -Destination $Destination -Force
# Files downloaded from the internet are marked as such; the binaries are not code-signed.
Get-ChildItem -Path $Destination -Filter "*.exe" | Unblock-File

$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
if (-not $userPath) { $userPath = "" }
if (-not (($userPath -split ";") -contains $Destination)) {
  $newPath = (($userPath.TrimEnd(";"), $Destination) | Where-Object { $_ }) -join ";"
  [Environment]::SetEnvironmentVariable("Path", $newPath, "User")
  Write-Host "Added $Destination to your PATH."
}

Write-Host ""
Write-Host "Installed to $Destination."
Write-Host "Next, open a NEW terminal and run:"
Write-Host "  rockycode setup"
