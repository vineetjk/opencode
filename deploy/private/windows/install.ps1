# Installs RockyCode (the private OpenCode build) for the current Windows user.
#
# Run from the unzipped release folder:
#   powershell -ExecutionPolicy Bypass -File .\install.ps1
#
# Copies the .exe files to %LOCALAPPDATA%\Programs\rockycode and adds that folder to your PATH. Nothing is downloaded.
# If rockycode-desktop.exe is in the folder, a "RockyCode" Start menu entry opens the chat app. If rockycode-setup.exe
# is in the folder, a "RockyCode Setup" Start menu entry is added and the setup window opens, where you can add your
# model endpoints (or run `rockycode setup` in a terminal instead).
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

$desktopApp = Join-Path $Destination "rockycode-desktop.exe"
if (Test-Path $desktopApp) {
  $programs = [Environment]::GetFolderPath("Programs")
  $shell = New-Object -ComObject WScript.Shell
  $shortcut = $shell.CreateShortcut((Join-Path $programs "RockyCode.lnk"))
  $shortcut.TargetPath = $desktopApp
  $shortcut.WorkingDirectory = $Destination
  $shortcut.Description = "Chat with RockyCode in a project folder"
  $shortcut.Save()
  Write-Host "Added RockyCode (the chat app) to the Start menu."
}

$setupApp = Join-Path $Destination "rockycode-setup.exe"
if (Test-Path $setupApp) {
  $programs = [Environment]::GetFolderPath("Programs")
  $shell = New-Object -ComObject WScript.Shell
  $shortcut = $shell.CreateShortcut((Join-Path $programs "RockyCode Setup.lnk"))
  $shortcut.TargetPath = $setupApp
  $shortcut.WorkingDirectory = $Destination
  $shortcut.Description = "Set up RockyCode and change its settings"
  $shortcut.Save()
  Write-Host "Added RockyCode Setup to the Start menu. Opening it now to add your model endpoints."
  Start-Process -FilePath $setupApp -ArgumentList "--wizard"
} else {
  Write-Host "Next, open a NEW terminal and run:"
  Write-Host "  rockycode setup"
}
