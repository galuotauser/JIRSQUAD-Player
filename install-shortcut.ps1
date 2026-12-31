# Создаёт ярлык "MACLOURIER | МАКЛЮРЬЕР" на рабочем столе с иконкой приложения
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$desktop = [Environment]::GetFolderPath("Desktop")
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut((Join-Path $desktop "MACLOURIER — МАКЛЮРЬЕР.lnk"))
$shortcut.TargetPath = Join-Path $root "start.bat"
$shortcut.WorkingDirectory = $root
$shortcut.Description = "MACLOURIER | МАКЛЮРЬЕР - музыка из всех сервисов в одном окне"
$iconPath = Join-Path $root "app-icon.ico"
if (Test-Path $iconPath) { $shortcut.IconLocation = $iconPath + ",0" }
$shortcut.Save()
Write-Host "Ярлык создан на рабочем столе: MACLOURIER — МАКЛЮРЬЕР"
