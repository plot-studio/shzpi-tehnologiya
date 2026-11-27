param(
    [switch]$Preview,
    [string]$CatalogPath = (Join-Path $PSScriptRoot 'catalog-data.json'),
    [string]$PreviewWorkbookPath,
    [switch]$BrowserReport,
    [switch]$PrepareSchema,
    [ValidatePattern('^[a-f0-9]{64}$')][string]$ExpectedBaseline
)

$ErrorActionPreference = 'Stop'
if (($Preview -or $ExpectedBaseline) -and $PrepareSchema) { throw 'Подготовка схемы выполняется отдельно.' }
if (($PreviewWorkbookPath -or $BrowserReport) -and !$Preview) { throw 'Эти аргументы доступны только для сверки.' }
if ($BrowserReport) { [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false) }
trap {
    if (!$BrowserReport) { throw $_ }
    @{
        error = $_.Exception.Message
        unavailable = ($_.Exception.Message -eq 'Не удалось прочитать каталог из Grist.')
    } | ConvertTo-Json -Compress
    exit 0
}

$settings = @{}
foreach ($line in Get-Content -LiteralPath (Join-Path $PSScriptRoot '.env')) {
    if ($line -match '^(BALL_PILOT_GRIST_API_KEY|BALL_PILOT_GRIST_DOC|BALL_PILOT_GRIST_PORT)=(.+)$') { $settings[$Matches[1]] = $Matches[2] }
}
if (-not $settings.BALL_PILOT_GRIST_API_KEY -or -not $settings.BALL_PILOT_GRIST_DOC) { throw 'Сначала настройте документ Grist через seed.ps1.' }

try {
    $catalog = Get-Content -LiteralPath $CatalogPath -Encoding UTF8 -Raw | ConvertFrom-Json
} catch {
    throw 'Не удалось прочитать JSON. Проверьте формат подготовленной выгрузки.'
}
if (!$catalog.source.file -or $catalog.source.file -notmatch '^[^\\/:*?"<>|]+\.xlsx$' -or !$catalog.source.sheet) {
    throw 'В выгрузке отсутствуют корректные реквизиты исходной книги.'
}
$workbook = if ($PreviewWorkbookPath) { $PreviewWorkbookPath } else { Join-Path (Split-Path -Parent $PSScriptRoot) $catalog.source.file }
if (!(Test-Path -LiteralPath $workbook -PathType Leaf)) { throw 'Исходная книга для выгрузки отсутствует в папке проекта. Выберите сам файл XLSX.' }
if ((Get-FileHash -LiteralPath $workbook).Hash -ne $catalog.source.sha256) { throw 'Выгрузка и исходная книга относятся к разным версиям.' }
$port = if ($settings.BALL_PILOT_GRIST_PORT) { [int]$settings.BALL_PILOT_GRIST_PORT } else { 8484 }
if ($port -lt 1 -or $port -gt 65535) { throw 'Неверный порт Grist.' }
$base = "http://127.0.0.1:$port/o/shariki/api/docs/" + [uri]::EscapeDataString($settings.BALL_PILOT_GRIST_DOC)
$headers = @{ Authorization = 'Bearer ' + $settings.BALL_PILOT_GRIST_API_KEY }

function Get-VariantFields($Row) {
    @{
        DiameterUm = $Row.diameterUm
        Grade = $Row.grade
        Status = $Row.status
        Source = "$($catalog.source.file) · $($catalog.source.sheet) · $($Row.sourceCells -join ', ')"
        Groups = (ConvertTo-Json -InputObject @($Row.groups | Where-Object { $_ }) -Compress)
    }
}

function Get-OperationFields($Row) {
    @{
        Stage = $Row.stage
        DiameterMm = if ($null -ne $Row.diameterMm) { [double]$Row.diameterMm }
        SourceCell = [string]$Row.sourceCell
        Settings = (ConvertTo-Json -InputObject @($Row.settings) -Depth 6 -Compress)
        Checks = (ConvertTo-Json -InputObject @($Row.checks) -Depth 6 -Compress)
    }
}

function Compare-Rows($Incoming, $Existing) {
    $added = [Collections.Generic.List[string]]::new()
    $changed = [ordered]@{}
    $omitted = [Collections.Generic.List[string]]::new()
    foreach ($key in ($Incoming.Keys | Sort-Object)) {
        if (!$Existing.ContainsKey($key)) {
            $added.Add($key)
            continue
        }
        $fields = @($Incoming[$key].Keys | Sort-Object | Where-Object {
            $Incoming[$key][$_] -cne $Existing[$key].$_
        })
        if ($fields.Count) { $changed[$key] = $fields }
    }
    foreach ($key in ($Existing.Keys | Sort-Object)) {
        if (!$Incoming.ContainsKey($key)) { $omitted.Add($key) }
    }
    [ordered]@{
        added = @($added.ToArray())
        changed = $changed
        absentFromCandidate = @($omitted.ToArray())
        unchanged = $Incoming.Count - $added.Count - $changed.Count
    }
}

$variantFieldsByKey = @{}
$operationFieldsByKey = @{}
$stagesByVariant = @{}
$overlaps = [Collections.Generic.List[string]]::new()
$noGroup = [Collections.Generic.List[string]]::new()
$knownConflicts = [Collections.Generic.List[string]]::new()
$missingDimensions = [Collections.Generic.List[string]]::new()

foreach ($row in $catalog.variants) {
    if ([string]$row.diameterUm -notmatch '^[1-9][0-9]*$' -or $row.grade -cnotmatch '^G[1-9][0-9]*$' -or
        $row.key -cne "$($row.diameterUm)-$($row.grade)") {
        throw "Неверный ключ, номинал или степень точности: $($row.key)."
    }
    if ($variantFieldsByKey.ContainsKey($row.key)) { throw "Повтор типоразмера $($row.key)." }
    if (!$row.status -or !$row.sourceCells.Count) { throw "Нет статуса или ссылки на Excel для $($row.key)." }
    $variantFieldsByKey[$row.key] = Get-VariantFields $row
    $groups = @($row.groups | Where-Object { $_ })
    if ($groups.Count -gt 1) { $overlaps.Add($row.key) }
    if (!$groups.Count) { $noGroup.Add($row.key) }
    if ($row.status -match 'расхождение') { $knownConflicts.Add($row.key) }
}

foreach ($row in $catalog.operations) {
    if ($row.variantKey -cnotmatch '^[1-9][0-9]*-G[1-9][0-9]*$' -or !$variantFieldsByKey.ContainsKey($row.variantKey)) { throw "Этап ссылается на неизвестный типоразмер: $($row.variantKey)." }
    if ([string]$row.step -notmatch '^[1-9][0-9]*$' -or !$row.stage) { throw "Нет номера или названия этапа: $($row.variantKey)." }
    $key = "$($row.variantKey)/$($row.step)"
    if ($operationFieldsByKey.ContainsKey($key)) { throw "Повтор этапа $key." }
    $operationFieldsByKey[$key] = Get-OperationFields $row
    $stagesByVariant[$row.variantKey] = $true
    if ($null -eq $row.diameterMm) { $missingDimensions.Add($key) }
}
if (!$variantFieldsByKey.Count -or !$operationFieldsByKey.Count) { throw 'Выгрузка не содержит типоразмеров или этапов.' }

function Invoke-Grist($Method, $Path, $Payload) {
    $options = @{ Method = $Method; Uri = "$base$Path"; Headers = $headers; TimeoutSec = 45 }
    if ($null -ne $Payload) {
        $options.ContentType = 'application/json; charset=utf-8'
        $options.Body = ConvertTo-Json -InputObject $Payload -Depth 12 -Compress
    }
    try {
        Invoke-RestMethod @options
    } catch {
        if ($BrowserReport) { throw 'Не удалось прочитать каталог из Grist.' }
        throw
    }
}

function Get-DocumentHead {
    $headHash = (Invoke-Grist Get '/states').states[0].h
    if (!$headHash) { throw 'Не удалось прочитать редакцию Grist.' }
    return $headHash
}

$before = Get-DocumentHead
$existingVariants = @{}
$existingKeys = @{}
foreach ($record in (Invoke-Grist Get '/tables/Variants/records').records) {
    if ($existingVariants.ContainsKey($record.fields.Key)) { throw "Повтор типоразмера в Grist: $($record.fields.Key)." }
    $existingVariants[$record.fields.Key] = $record.fields
    $existingKeys[$record.id] = $record.fields.Key
}
$existingOperations = @{}
foreach ($record in (Invoke-Grist Get '/tables/Operations/records').records) {
    if (!$existingKeys.ContainsKey($record.fields.Variant)) { throw "Этап $($record.id) в Grist ссылается на отсутствующий типоразмер." }
    $key = "$($existingKeys[$record.fields.Variant])/$($record.fields.Step)"
    if ($existingOperations.ContainsKey($key)) { throw "Повтор этапа в Grist: $key." }
    $existingOperations[$key] = $record.fields
}
$after = Get-DocumentHead
if ($before -cne $after) { throw 'Данные Grist изменились во время чтения. Повторите сверку.' }

$variantDiff = Compare-Rows $variantFieldsByKey $existingVariants
$operationDiff = Compare-Rows $operationFieldsByKey $existingOperations

if ($Preview -or $ExpectedBaseline) {
    $catalogState = [ordered]@{
        variants = @(foreach ($key in ($existingVariants.Keys | Sort-Object)) {
            $row = $existingVariants[$key]
            ,@($key, $row.DiameterUm, $row.Grade, $row.Status, $row.Source, $row.Groups)
        })
        operations = @(foreach ($key in ($existingOperations.Keys | Sort-Object)) {
            $row = $existingOperations[$key]
            ,@($key, $row.Stage, $row.DiameterMm, $row.SourceCell, $row.Settings, $row.Checks)
        })
    }
    $stateBytes = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $catalogState -Depth 6 -Compress))
    $stateDigest = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stateBytes)).ToLowerInvariant()
    if ($ExpectedBaseline) {
        if ($variantDiff.absentFromCandidate.Count -or $operationDiff.absentFromCandidate.Count) {
            throw 'В редакции отсутствуют существующие строки. Их снятие требует отдельного решения.'
        }
        $hasChanges = $variantDiff.added.Count -or $variantDiff.changed.Count -or $operationDiff.added.Count -or $operationDiff.changed.Count
        if ($stateDigest -cne $ExpectedBaseline -and $hasChanges) { throw 'Базовая редакция Grist изменилась. Повторите сверку и сохраните новый черновик.' }
    }
}
if ($Preview) {
    $groupSources = [ordered]@{}
    foreach ($row in $catalog.variants) {
        if ($row.key -in $overlaps -or $row.key -in $knownConflicts) {
            $groupSources[$row.key] = @{ groups = @($row.groups); cells = @($row.sourceCells) }
        }
    }
    [ordered]@{
        workbook = $catalog.source.file
        workbookSha256 = $catalog.source.sha256
        baselineRevision = $stateDigest
        variants = $variantDiff
        operations = $operationDiff
        groupOverlaps = @($overlaps.ToArray())
        noGroup = @($noGroup.ToArray())
        knownApplicabilityConflicts = @($knownConflicts.ToArray())
        groupSources = $groupSources
        variantsWithoutOperations = @($variantFieldsByKey.Keys | Sort-Object | Where-Object { !$stagesByVariant.ContainsKey($_) })
        operationsWithoutDiameter = @($missingDimensions.ToArray())
    } | ConvertTo-Json -Depth 8
    return
}

if ($variantFieldsByKey.Count -ne 847) { throw 'Число применимых пар отличается от проверенного каталога.' }

function Add-MissingTextColumns($Actions, $Table, $Labels) {
    $existing = (Invoke-Grist Get "/tables/$Table/columns").columns.id
    foreach ($key in $Labels.Keys) {
        if ($existing -cnotcontains $key) {
            $Actions.Add(@('AddVisibleColumn', $Table, $key, @{ label = $Labels[$key]; type = 'Text'; isFormula = $false }))
        }
    }
}

function Get-BulkFields($Keys, $FieldsByKey) {
    $columns = @{}
    foreach ($name in $FieldsByKey[$Keys[0]].Keys) {
        $values = [Collections.Generic.List[object]]::new()
        foreach ($key in $Keys) { $values.Add($FieldsByKey[$key][$name]) }
        $columns[$name] = $values
    }
    return $columns
}

function Get-BodySize($Actions) {
    return [Text.Encoding]::UTF8.GetByteCount((ConvertTo-Json -InputObject $Actions -Depth 12 -Compress))
}

# Serialize schema migrations by local importers. Row matching and reference resolution
# happen inside Grist's action bundle, including references to newly added variants.
$lock = [Threading.Mutex]::new($false, "balls-grist-import-$port-$($settings.BALL_PILOT_GRIST_DOC)")
$locked = $false
try {
    try { $locked = $lock.WaitOne(0) } catch [Threading.AbandonedMutexException] { $locked = $true }
    if (!$locked) { throw 'Другой импорт уже выполняется. Повторите сверку после его завершения.' }
    $actions = [Collections.Generic.List[object]]::new()
    Add-MissingTextColumns $actions 'Variants' @{ Groups = 'Возможные группы по Excel' }
    Add-MissingTextColumns $actions 'Operations' @{ Settings = 'Наладка из Excel'; Checks = 'Контроль из Excel'; Draft = 'Черновик технолога' }

    if ($PrepareSchema) {
        if ($actions.Count) {
            $null = Invoke-Grist Post '/apply?noparse=true' $actions
        }
        Write-Output "Схема Grist подготовлена. Добавлено столбцов: $($actions.Count)."
        return
    }
    if ($actions.Count) { throw 'В документе отсутствуют поля каталога. Сначала подготовьте схему командой import-catalog.ps1 -PrepareSchema.' }
    $variantKeys = @($variantDiff.added) + @($variantDiff.changed.Keys)
    if ($variantKeys.Count) {
        $actions.Add(@('BulkAddOrUpdateRecord', 'Variants', @{ Key = $variantKeys }, (Get-BulkFields $variantKeys $variantFieldsByKey), @{}))
    }
    $operationKeys = @($operationDiff.added) + @($operationDiff.changed.Keys)
    if ($operationKeys.Count) {
        $references = [Collections.Generic.List[object]]::new()
        $steps = [Collections.Generic.List[int]]::new()
        foreach ($key in $operationKeys) {
            $variantKey, $step = $key.Split('/')
            $references.Add(@('l', $variantKey, @{ column = 'Key' }))
            $steps.Add([int]$step)
        }
        $require = @{ Variant = $references; Step = $steps }
        $fields = Get-BulkFields $operationKeys $operationFieldsByKey
        $actions.Add(@('BulkAddOrUpdateRecord', 'Operations', $require, $fields, @{}))
        if ((Get-BodySize $actions) -gt 1MB) {
            # The REST limit is 1 MiB. Set identical stage/settings pairs once for
            # all matching rows, using temporary Settings values within this bundle.
            $actions.RemoveAt($actions.Count - 1)
            $prefix = '@' + [guid]::NewGuid().ToString('N').Substring(0, 8) + '/'
            if (@($existingOperations.Values | Where-Object { ([string]$_.Settings).StartsWith($prefix) }).Count) {
                throw 'Служебный ключ совпал с существующим значением. Повторите импорт.'
            }
            $groupIds = [Collections.Generic.Dictionary[string,int]]::new([StringComparer]::Ordinal)
            $groupsByRow = [Collections.Generic.List[string]]::new()
            $groupKeys = [Collections.Generic.List[string]]::new()
            $stages = [Collections.Generic.List[string]]::new()
            $settingsByGroup = [Collections.Generic.List[string]]::new()
            for ($index = 0; $index -lt $operationKeys.Count; $index++) {
                $stage = $fields.Stage[$index]
                $setting = $fields.Settings[$index]
                $pair = "$($stage.Length)/$stage$setting"
                if (!$groupIds.ContainsKey($pair)) {
                    $groupIds.Add($pair, $groupIds.Count + 1)
                    $groupKeys.Add($prefix + $groupIds.Count)
                    $stages.Add($stage)
                    $settingsByGroup.Add($setting)
                }
                $groupsByRow.Add($prefix + $groupIds[$pair])
            }
            $fields.Remove('Stage')
            $fields.Settings = $groupsByRow
            $actions.Add(@('BulkAddOrUpdateRecord', 'Operations', $require, $fields, @{}))
            $byGroup = @{ Settings = $groupKeys }
            $groupFields = @{ Stage = $stages; Settings = $settingsByGroup }
            $actions.Add(@('BulkAddOrUpdateRecord', 'Operations', $byGroup, $groupFields, @{ on_many = 'all'; add = $false }))
        }
    }
    if ((Get-BodySize $actions) -gt 1MB) { throw 'Объём изменений превышает предел одного запроса Grist (1 МиБ). Каталог не изменён.' }
    if ($after -cne (Get-DocumentHead)) { throw 'Данные Grist изменились после сверки. Повторите импорт.' }
    if ($actions.Count) {
        $null = Invoke-Grist Post '/apply?noparse=true' $actions
    }
    Write-Output "Изменено или добавлено: типоразмеров — $($variantKeys.Count), этапов — $($operationKeys.Count). Черновики сохранены."
} finally {
    if ($locked) { $lock.ReleaseMutex() }
    $lock.Dispose()
}
