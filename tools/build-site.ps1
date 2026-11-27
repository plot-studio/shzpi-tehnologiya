# Сборка статической версии АРМ технолога в папку site\ (для GitHub Pages).
# Перед запуском должны работать: node tools\fake-grist.mjs <catalog-data.json> и `npx vite preview` в pilot\web.
param([string]$Project = "$env:USERPROFILE\Documents\ChatGPT\Лёхa, подшипники. Завод\Проект по шарикам")
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$site = Join-Path $root 'site'
if (Test-Path $site) { Remove-Item $site -Recurse -Force }
Copy-Item (Join-Path $Project 'pilot\web\dist') $site -Recurse
New-Item -ItemType Directory -Force (Join-Path $site 'source') | Out-Null
Copy-Item (Join-Path $PSScriptRoot 'pages.js') $site
New-Item -ItemType File (Join-Path $site '.nojekyll') | Out-Null
$html = [IO.File]::ReadAllText((Join-Path $site 'index.html'))
$html = $html.Replace('<head>', "<head>`n    <script src=`"./pages.js`"></script>").Replace('"/assets/', '"./assets/')
[IO.File]::WriteAllText((Join-Path $site 'index.html'), $html)
# Внутри сборки пути к картинкам абсолютные (/assets/...), на GitHub Pages сайт лежит в подпапке.
Get-ChildItem (Join-Path $site 'assets') -Filter *.js | ForEach-Object {
  $js = [IO.File]::ReadAllText($_.FullName)
  if ($js.Contains('`/assets/')) { [IO.File]::WriteAllText($_.FullName, $js.Replace('`/assets/', '`./assets/')) }
}
Copy-Item (Join-Path $Project 'Весь копмлект в пдф.pdf') (Join-Path $site 'source\technology.pdf')
Copy-Item (Join-Path $Project 'Таблица расчетная с одной операцией шлифования.xlsx') (Join-Path $site 'source\calculation.xlsx')
Copy-Item (Join-Path $Project 'Техническое задание.md') (Join-Path $site 'source\specification.txt')
node (Join-Path $PSScriptRoot 'export-static.mjs')
if ($LASTEXITCODE) { throw "export-static.mjs завершился с ошибкой" }
