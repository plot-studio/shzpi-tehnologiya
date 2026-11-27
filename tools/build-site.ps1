﻿# Сборка версии без сервера в папку site\ (её содержимое публикуется на GitHub Pages).
#   .\tools\build-site.ps1          — пересобрать интерфейс, данные в site\data не трогать
#   .\tools\build-site.ps1 -Data    — ещё и перевыгрузить данные (нужны fake-grist и vite preview, см. README)
param([switch]$Data)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$site = Join-Path $root 'site'
$web = Join-Path $root 'pilot\web'

$env:VITE_STATIC = '1'
Push-Location $web
try { npx vite build; if ($LASTEXITCODE) { throw 'vite build завершился с ошибкой' } } finally { Pop-Location; $env:VITE_STATIC = $null }

foreach ($old in 'assets', 'index.html', 'pages.js') {
  $path = Join-Path $site $old
  if (Test-Path $path) { Remove-Item $path -Recurse -Force }
}
Copy-Item (Join-Path $web 'dist\*') $site -Recurse -Force
if (-not (Test-Path (Join-Path $site '.nojekyll'))) { New-Item -ItemType File (Join-Path $site '.nojekyll') | Out-Null }

if ($Data) {
  node (Join-Path $PSScriptRoot 'export-static.mjs')
  if ($LASTEXITCODE) { throw 'export-static.mjs завершился с ошибкой' }
}
