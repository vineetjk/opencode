# Installs this private OpenCode build for the current Windows user.
#
# Run from the unzipped release folder:
#   powershell -ExecutionPolicy Bypass -File .\install.ps1
#
# Copies the .exe files to %LOCALAPPDATA%\Programs\opencode, adds that folder to your PATH, and creates
# %USERPROFILE%\.config\opencode\opencode.jsonc from the template if you don't have one yet. Nothing is downloaded.
param(
  [string]$Destination = (Join-Path $env:LOCALAPPDATA "Programs\opencode")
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

$config = Join-Path $env:USERPROFILE ".config\opencode\opencode.jsonc"
if (Test-Path $config) {
  Write-Host "Kept your existing $config"
} else {
  New-Item -ItemType Directory -Force -Path (Split-Path $config) | Out-Null
  Copy-Item -Path (Join-Path $source "opencode.jsonc") -Destination $config
  Write-Host "Created $config. Edit the CHANGE ME values (endpoints and model names)."
}

Write-Host ""
Write-Host "Installed to $Destination."
Write-Host "Next, in a NEW terminal:"
Write-Host '  setx COMPANY_LLM_API_KEY "<your key>"'
Write-Host '  setx COMPANY_VLM_API_KEY "<your key>"'
Write-Host "  opencode models"
