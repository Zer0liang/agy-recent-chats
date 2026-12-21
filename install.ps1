$ErrorActionPreference = "Stop"

$PluginId = "agy-recent-chats"
$SrcDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$TargetRoot = Join-Path $HOME ".gemini\config\plugins"
$TargetDir = Join-Path $TargetRoot $PluginId

New-Item -ItemType Directory -Force -Path $TargetRoot | Out-Null
if (Test-Path $TargetDir) { Remove-Item -Recurse -Force $TargetDir }
New-Item -ItemType Directory -Force -Path (Join-Path $TargetDir "assets") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $TargetDir "docs") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $TargetDir "sidecars\recent_chats\lib") | Out-Null

Copy-Item (Join-Path $SrcDir "plugin.json") (Join-Path $TargetDir "plugin.json")
Copy-Item (Join-Path $SrcDir "package.json") (Join-Path $TargetDir "package.json")
Copy-Item (Join-Path $SrcDir "LICENSE") (Join-Path $TargetDir "LICENSE")
Copy-Item (Join-Path $SrcDir "README.md") (Join-Path $TargetDir "README.md")
Copy-Item (Join-Path $SrcDir "docs\preview.png") (Join-Path $TargetDir "docs\preview.png")
Copy-Item (Join-Path $SrcDir "assets\logo.svg") (Join-Path $TargetDir "assets\logo.svg")
Copy-Item (Join-Path $SrcDir "sidecars\recent_chats\sidecar.json") (Join-Path $TargetDir "sidecars\recent_chats\sidecar.json")
Copy-Item (Join-Path $SrcDir "sidecars\recent_chats\main.mjs") (Join-Path $TargetDir "sidecars\recent_chats\main.mjs")
Copy-Item (Join-Path $SrcDir "sidecars\recent_chats\lib\*.mjs") (Join-Path $TargetDir "sidecars\recent_chats\lib\")

Write-Host "Installed $PluginId to $TargetDir"
Write-Host "Enable 'Recent Chats Sidebar' in Antigravity -> Customizations -> Plugins."
