$ErrorActionPreference = 'Stop'
$base = 'http://127.0.0.1:8484'
$orgBase = "$base/o/shariki"
$name = 'Подшипниковые шарики — пилот'
$sample = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'sample-data.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$envPath = Join-Path $PSScriptRoot '.env'

$null = Invoke-WebRequest -Uri "$base/login" -SessionVariable pilotSession -TimeoutSec 15
function Invoke-Grist($Method, $Path, $Body) {
    $args = @{ Uri = "$orgBase$Path"; Method = $Method; WebSession = $pilotSession; TimeoutSec = 20; Headers = @{ 'X-Requested-With' = 'XMLHttpRequest' } }
    if ($null -ne $Body) {
        $args.ContentType = 'application/json; charset=utf-8'
        $args.Body = ConvertTo-Json -InputObject $Body -Depth 10 -Compress
    }
    Invoke-RestMethod @args
}
function Column($Id, $Type, $Label) {
    @{ id = $Id; fields = @{ type = $Type; label = $Label } }
}

$workspace = Invoke-Grist Get '/api/orgs/current/workspaces' | Where-Object { $_.name -eq 'Home' }
if ($null -eq $workspace) { throw 'Workspace Home is unavailable.' }
$doc = $workspace.docs | Where-Object { $_.name -eq $name } | Select-Object -First 1
$docId = if ($doc) { $doc.id } else { Invoke-Grist Post "/api/workspaces/$($workspace.id)/docs" @{ name = $name } }
$docPath = "/api/docs/$docId"
$tableIds = (Invoke-Grist Get "$docPath/tables").tables.id
if ($tableIds -notcontains 'Variants') {
    $columns = @((Column 'Key' 'Text' 'Ключ'), (Column 'DiameterUm' 'Int' 'Номинал, мкм'), (Column 'Grade' 'Text' 'Степень точности'), (Column 'Status' 'Text' 'Статус'), (Column 'Source' 'Text' 'Источник'), (Column 'Groups' 'Text' 'Возможные группы по Excel'))
    $null = Invoke-Grist Post "$docPath/tables" @{ tables = @(@{ id = 'Variants'; columns = $columns }) }
}
if ($tableIds -notcontains 'Operations') {
    $columns = @((Column 'Variant' 'Ref:Variants' 'Типоразмер'), (Column 'Step' 'Int' 'Этап'), (Column 'Stage' 'Text' 'Операция'), (Column 'DiameterMm' 'Numeric' 'Операционный размер, мм'), (Column 'SourceCell' 'Text' 'Ячейка Excel'), (Column 'Settings' 'Text' 'Наладка из Excel'), (Column 'Checks' 'Text' 'Контроль из Excel'), (Column 'Draft' 'Text' 'Черновик технолога'))
    $null = Invoke-Grist Post "$docPath/tables" @{ tables = @(@{ id = 'Operations'; columns = $columns }) }
}

$variants = foreach ($row in $sample.variants) {
    @{ require = @{ Key = $row.key }; fields = @{ DiameterUm = $row.diameterUm; Grade = $row.grade; Status = $sample.status; Source = "$($sample.source.file) · $($sample.source.sheet) · $($row.sourceCells -join ', ')" } }
}
$null = Invoke-Grist Put "$docPath/tables/Variants/records?noparse=true" @{ records = @($variants) }
$variantRecords = (Invoke-Grist Get "$docPath/tables/Variants/records").records
$variantIds = @{}
foreach ($record in $variantRecords) { $variantIds[$record.fields.Key] = $record.id }

$operations = foreach ($row in $sample.operations) {
    $id = $variantIds[$row.variantKey]
    if (-not $id) { throw "Unknown pilot variant: $($row.variantKey)" }
    @{ require = @{ Variant = $id; Step = $row.step }; fields = @{ Stage = $row.stage; DiameterMm = [double]$row.diameterMm; SourceCell = $row.sourceCell } }
}
$null = Invoke-Grist Put "$docPath/tables/Operations/records?noparse=true" @{ records = @($operations) }
$operationRecords = (Invoke-Grist Get "$docPath/tables/Operations/records").records
if (@($variantRecords).Count -ne 2 -or @($operationRecords).Count -ne 9) { throw 'Unexpected sample data counts.' }

if (-not (Select-String -LiteralPath $envPath -Pattern '^BALL_PILOT_GRIST_API_KEY=' -Quiet)) {
    $apiKey = Invoke-Grist Post '/api/profile/apikey' @{ force = $false }
    if ($apiKey -isnot [string] -or -not $apiKey) { throw 'The local Grist API did not return a key.' }
    Add-Content -LiteralPath $envPath -Value "BALL_PILOT_GRIST_API_KEY=$apiKey" -Encoding UTF8
}
if (-not (Select-String -LiteralPath $envPath -Pattern '^BALL_PILOT_GRIST_DOC=' -Quiet)) {
    Add-Content -LiteralPath $envPath -Value "BALL_PILOT_GRIST_DOC=$docId" -Encoding UTF8
}
Write-Output "${name}: 2 типоразмера, 9 строк этапов."
