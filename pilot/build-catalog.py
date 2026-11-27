"""Extract the saved Excel values into the pilot's catalog, with source addresses.

Run with Python and openpyxl 3.1.5: python build-catalog.py
The extractor reads the workbook without recalculating or writing it.
"""

import argparse
import ast
import math
import operator
from decimal import Decimal, InvalidOperation
from hashlib import sha256
from io import BytesIO
import json
import re
from pathlib import Path
from zipfile import BadZipFile, ZipFile

from openpyxl import load_workbook
from openpyxl.utils import get_column_letter
from openpyxl.utils.cell import coordinate_to_tuple
from openpyxl.utils.exceptions import InvalidFileException


PILOT_DIR = Path(__file__).resolve().parent
WORKBOOK = PILOT_DIR.parent / "Таблица расчетная с одной операцией шлифования.xlsx"
OUTPUT = PILOT_DIR / "catalog-data.json"
SHEET = "Лист1"

PRECISE_STAGES = ("AI", "AJ", "AK", "AL", "AM")
COARSE_STAGES = ("BZ", "CA", "CB", "CC")
PRECISE_STOCK = ("AC", "AD")
COARSE_STOCK = ("BT", "BU")

# The coarse route uses the single finishing column CC. The workbook only
# labels spindle speed and pressure for two-pass finishing (EL:EM, EP:EQ).
MACHINE_SETTINGS = {
    "AI": ("EC",), "BZ": ("EC",),
    "AJ": ("EE", "EF"), "CA": ("EE", "EF"),
    "AK": ("EH", "EI"), "CB": ("EH", "EI"),
    "AL": ("EL", "EM"), "AM": ("EP", "EQ"),
}

# Per-grade columns for Ra and sphericity, in stage order starting at grinding.
CONTROL_COLUMNS = {
    "G3": (("AO", "BA"), ("AP", "BB"), ("AQ", "BC")),
    "G5": (("AO", "BE"), ("AP", "BF"), ("AQ", "BG")),
    "G10": (("AS", "BI"), ("AT", "BJ"), ("AU", "BK")),
    "G16": (("AW", "BM"), ("AX", "BN"), ("AY", "BO")),
    "G20": (("CG", "CY"), ("CH", "CZ")),
    "G24": (("CG", "DB"), ("CH", "DC")),
    "G28": (("CJ", "DE"), ("CK", "DF")),
    "G40": (("CM", "DH"), ("CN", "DI")),
    "G60": (("CP", "DK"), ("CQ", "DL")),
    "G100": (("CS", "DN"), ("CT", "DO")),
    "G200": (("CV", "DQ"), ("CW", "DR")),
}

# Row of each Excel group's lower and upper nominal bounds (C and E).
GROUP_BOUND_ROWS = (32, 37, 41, 45, 49, 53)


def group_grade_rule(cells, row, column):
    reference = f"{column}{row}"
    label = str(cells.get(reference, "")).strip()
    if re.fullmatch(r"\d+\s+комплект", label, re.I):
        reference = f"{column}{row + 1}"
        label = str(cells.get(reference, "")).strip()
    if label.upper() == "НЕТ":
        return reference, range(0)
    match = re.fullmatch(r"G(\d+)\s*[-–—]\s*G(\d+)", label, re.I)
    if not match or int(match[1]) > int(match[2]):
        raise ValueError(f"Проверьте диапазон степеней точности в {reference}: {label!r}")
    return reference, range(int(match[1]), int(match[2]) + 1)


def read_cells(workbook_bytes):
    with ZipFile(BytesIO(workbook_bytes)) as archive:
        entries = archive.infolist()
        if len(entries) > 500 or sum(entry.file_size for entry in entries) > 32 * 1024 * 1024:
            raise ValueError("Книга слишком велика для сверки по шаблону пилота.")
    workbook = load_workbook(BytesIO(workbook_bytes), read_only=True, data_only=True, keep_links=False)
    try:
        if SHEET not in workbook.sheetnames:
            raise ValueError(f"В книге отсутствует лист «{SHEET}».")
        sheet = workbook[SHEET]
        if not sheet.max_row or not sheet.max_column or sheet.max_row > 5000 or sheet.max_column > 500:
            raise ValueError(f"Размер листа «{SHEET}» выходит за пределы шаблона пилота.")
        cells = {}
        for row in sheet.iter_rows():
            for cell in row:
                if cell.value is None:
                    continue
                if cell.data_type == "e":
                    raise ValueError(f"Ошибка Excel в {SHEET}!{cell.coordinate}: {cell.value}")
                cells[cell.coordinate] = cell.value
        return cells, sheet.max_row
    finally:
        workbook.close()


def micrometres(mm):
    um = mm * 1_000
    if um != um.to_integral_value():
        raise ValueError(f"Диаметр {mm} мм не выражается целым числом мкм")
    return int(um)


def nominal_um(cells, row):
    raw = Decimal(str(cells[f"O{row}"]))
    crosscheck = Decimal(str(cells[f"CC{row}"]))
    if raw == crosscheck:
        return micrometres(raw), False
    if raw / 1_000 == crosscheck:
        return micrometres(crosscheck), True
    raise ValueError(f"Номинал O{row} ({raw}) расходится с CC{row} ({crosscheck})")


def group_bound_um(raw):
    # Group bounds C/E also mix millimetres and whole micrometres.
    diameter = Decimal(str(raw))
    if diameter >= 1_000:
        diameter /= 1_000
    return micrometres(diameter)


def item(cells, column, row, header_row, precision=None):
    reference = f"{column}{row}"
    raw = cells.get(reference)
    label, _, unit = cells[f"{column}{header_row}"].partition(",")
    if raw is None:
        value = None
    elif precision is None:
        value = str(raw).strip() or None
    else:
        value = f"{raw:.{precision}f}"
    result = {"label": label.strip(), "value": value, "cell": reference}
    if unit:
        result["unit"] = unit.strip()
    return result


def build_catalog(workbook_bytes, source_name=WORKBOOK.name):
    cells, last_row = read_cells(workbook_bytes)
    grades = {get_column_letter(i): cells[f"{get_column_letter(i)}10"].strip()
              for i in range(16, 27)}
    groups = [
        (f"{number}-я группа", row, group_bound_um(cells[f"C{row}"]),
         group_bound_um(cells[f"E{row}"]))
        for number, row in enumerate(GROUP_BOUND_ROWS, 1)
    ]
    catalog = {
        "source": {"file": source_name, "sha256": sha256(workbook_bytes).hexdigest(),
                   "sheet": SHEET},
        "variants": [],
        "operations": [],
    }
    nominal_sizes = set()
    scaled_cells = []
    grade_rules = {(row, col): group_grade_rule(cells, row, col)
                   for row in GROUP_BOUND_ROWS for col in ("F", "G")}
    for row in range(11, last_row + 1):
        if f"O{row}" not in cells:
            continue
        diameter, scaled = nominal_um(cells, row)
        if diameter in nominal_sizes:
            raise ValueError(f"Повтор номинального диаметра в O{row}: {diameter} мкм")
        nominal_sizes.add(diameter)
        if scaled:
            scaled_cells.append(f"O{row} → CC{row}")
        candidates = [(name, bounds_row) for name, bounds_row, lower, upper in groups
                      if lower <= diameter <= upper]
        group_cells = [f"{col}{bounds_row}" for _, bounds_row in candidates
                       for col in ("C", "E")]

        for column, grade in grades.items():
            availability_cell = f"{column}{row}"
            availability = cells.get(availability_cell, "").strip()
            if availability == "Нет":
                continue
            if availability != "Есть":
                raise ValueError(f"Неизвестная отметка в {availability_cell}: {availability!r}")

            key = f"{diameter}-{grade}"
            status = "Черновик по расчётной книге"
            source_cells = [f"O{row}", availability_cell, f"CC{row}", *group_cells]
            family = "F" if len(CONTROL_COLUMNS[grade]) == 3 else "G"
            for _, bounds_row in candidates:
                rule_cell, allowed = grade_rules[bounds_row, family]
                if int(grade[1:]) not in allowed:
                    status = f"Черновик · расхождение применяемости {grade}"
                    source_cells.append(rule_cell)
            variant = {"key": key, "diameterUm": diameter, "grade": grade,
                       "status": status, "sourceCells": source_cells}
            if candidates:
                variant["groups"] = [name for name, _ in candidates]
            catalog["variants"].append(variant)

            controls = CONTROL_COLUMNS[grade]
            stages = PRECISE_STAGES if len(controls) == 3 else COARSE_STAGES
            stock = PRECISE_STOCK if stages == PRECISE_STAGES else COARSE_STOCK
            for step, (stage_column, check_columns) in enumerate(
                zip(stages, ((), (), *controls), strict=True), 1
            ):
                stage_cell = f"{stage_column}{row}"
                stage_size = cells.get(stage_cell)
                settings = [item(cells, col, row, 10)
                            for col in MACHINE_SETTINGS.get(stage_column, ())]
                if step == 1:
                    settings.extend(item(cells, col, row, 10, precision=2) for col in stock)
                catalog["operations"].append({
                    "variantKey": key,
                    "step": step,
                    "stage": cells[f"{stage_column}9"].strip(),
                    "diameterMm": None if stage_size is None else f"{stage_size:.3f}",
                    "sourceCell": stage_cell,
                    "settings": settings,
                    # The control headers in row 9 do not state units.
                    "checks": [item(cells, col, row, 9) for col in check_columns],
                })

    return catalog, nominal_sizes, scaled_cells


def write_catalog(catalog, output=OUTPUT):
    # Keep each record on its own line so a new source is easy to compare.
    source = json.dumps(catalog["source"], ensure_ascii=False)
    lines = ["{", f'  "source": {source},']
    for name in ("variants", "operations"):
        lines.append(f'  "{name}": [')
        entries = [json.dumps(value, ensure_ascii=False) for value in catalog[name]]
        lines.append(",\n".join(f"    {entry}" for entry in entries))
        lines.append("  ]," if name == "variants" else "  ]")
    lines.append("}")
    output.write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")


def allowance_index(workbook_bytes):
    """Extract only an explicit addition to the next stage diameter in this template."""
    cached, last = read_cells(workbook_bytes)
    book = load_workbook(BytesIO(workbook_bytes), read_only=True, data_only=False, keep_links=False)
    result = {}
    try:
        for row, cells in enumerate(book[SHEET].iter_rows(min_row=11, max_row=last, max_col=81, values_only=True), 11):
            if f"O{row}" not in cached:
                continue
            formulas = {f"{get_column_letter(i)}{row}": value for i, value in enumerate(cells, 1)}
            for stages in (PRECISE_STAGES, COARSE_STAGES):
                for earlier, later in zip(stages, stages[1:]):
                    before, after = f"{earlier}{row}", f"{later}{row}"
                    formula = str(formulas.get(before, "")).replace(" ", "").replace("$", "")
                    match = re.fullmatch(rf"={after}\+([A-Z]+[1-9]\d*|\d+(?:\.\d+)?)", formula)
                    if not match or any(not isinstance(cached.get(c), (int, float)) for c in (before, after)):
                        continue
                    operand = match[1]
                    ref = operand if operand[0].isalpha() else before
                    amount = cached.get(operand) if operand[0].isalpha() else float(operand)
                    if not isinstance(amount, (int, float)) or amount < 0 or abs(cached[before] - cached[after] - amount) > 1e-9:
                        continue
                    result[after] = dict(stage=cached[later + "9"].strip(), previousCell=before, previousMm=round(cached[before], 3),
                                         currentMm=round(cached[after], 3), value=format(amount, ".12g"), cell=ref)
    finally:
        book.close()
    groups = []
    for number, row in enumerate(GROUP_BOUND_ROWS, 1):
        cell = f"B{row}"
        if not str(cached.get(cell, "")).strip():
            continue
        grades = {grade for column in ("F", "G")
                  for grade in CONTROL_COLUMNS if int(grade[1:]) in group_grade_rule(cached, row, column)[1]}
        groups.append({"group": f"{number}-я группа", "lower": group_bound_um(cached[f"C{row}"]),
                       "upper": group_bound_um(cached[f"E{row}"]), "grades": sorted(grades),
                       "name": str(cached[cell]).strip(), "cell": cell})
    return {"sourceSha256": sha256(workbook_bytes).hexdigest(), "stages": result, "formingMachines": groups}


def inspect_cell(workbook_path, reference):
    row, column = coordinate_to_tuple(reference)
    details = {"sheet": SHEET, "cell": reference, "value": None, "formula": None, "headings": []}
    for calculated in (False, True):
        workbook = load_workbook(workbook_path, read_only=True, data_only=calculated, keep_links=False)
        try:
            sheet = workbook[SHEET]
            if row > sheet.max_row or column > sheet.max_column:
                return {"error": "Ячейка находится за пределами листа."}
            item = sheet[reference]
            if calculated:
                details["value"] = item.value
            else:
                if item.data_type != "f":
                    details["value"] = item.value
                else:
                    details["formula"] = item.value
                if row > 10:
                    details["headings"] = list(dict.fromkeys(
                        cell.value for cells in sheet.iter_rows(min_row=8, max_row=10, min_col=column, max_col=column)
                        for cell in cells if isinstance(cell.value, str) and cell.value.strip()
                    ))
                if details["formula"] is None:
                    break
        finally:
            workbook.close()
    return details


def recalculate_variant(workbook_bytes, operations, changes):
    """Apply variant-local overrides to this workbook's arithmetic expressions only."""
    cells, _ = read_cells(workbook_bytes)
    refs = {op["sourceCell"] for op in operations}
    for op in operations:
        refs.update(item["cell"] for item in op["settings"] + op["checks"])
    if not operations or not changes.keys() <= refs:
        raise ValueError("Ячейка не относится к выбранному исполнению.")
    row_number, _ = coordinate_to_tuple(operations[0]["sourceCell"])
    book = load_workbook(BytesIO(workbook_bytes), read_only=True, data_only=False, keep_links=False)
    try:
        formulas = {c.coordinate: c.value for c in next(book[SHEET].iter_rows(min_row=row_number, max_row=row_number))
                    if c.data_type == "f"}
    finally:
        book.close()
    operators = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul,
                 ast.Div: operator.truediv, ast.Pow: operator.pow}
    result = {}
    visiting = set()
    def compute(ref):
        if ref in result:
            return result[ref]
        if ref in changes:
            raw = changes[ref]
            if isinstance(cells.get(ref), str):
                value = raw
            else:
                value = float(raw.replace(",", "."))
                if not math.isfinite(value) or value < 0:
                    raise ValueError(f"Проверьте числовое значение {ref}.")
            result[ref] = value
            return value
        if ref not in formulas:
            return cells.get(ref)
        if ref in visiting:
            raise ValueError(f"Циклическая зависимость в {ref}.")
        visiting.add(ref)
        tree = ast.parse(formulas[ref][1:].strip().replace("$", "").replace("^", "**"), mode="eval").body
        def evaluate(node, lookup):
            if isinstance(node, ast.Constant) and type(node.value) in (int, float):
                return node.value
            if isinstance(node, ast.Name) and re.fullmatch(r"[A-Z]+[1-9]\d*", node.id):
                return lookup(node.id)
            if isinstance(node, ast.BinOp) and type(node.op) in operators:
                left, right = evaluate(node.left, lookup), evaluate(node.right, lookup)
                if isinstance(node.op, ast.Pow) and abs(right) > 10:
                    raise ValueError(f"Проверьте степень в формуле {ref}.")
                return operators[type(node.op)](left, right)
            raise ValueError(f"Формула {ref} требует отдельной сверки.")
        baseline = evaluate(tree, cells.get)
        if not math.isclose(baseline, cells[ref], rel_tol=1e-10, abs_tol=1e-12):
            raise ValueError(f"Сохранённый результат формулы {ref} расходится с книгой.")
        value = evaluate(tree, compute)
        visiting.remove(ref)
        if not math.isfinite(value) or value < 0:
            raise ValueError(f"Недопустимый результат {ref}.")
        result[ref] = value
        return value
    output = {}
    for ref in sorted(refs):
        value = compute(ref)
        if ref in changes or (isinstance(value, (float, int)) and value != cells.get(ref)
                              and not math.isclose(value, cells.get(ref) or 0, rel_tol=1e-12, abs_tol=1e-14)):
            output[ref] = {"value": str(value) if isinstance(value, str) else format(value, ".12g"),
                           "origin": "manual" if ref in changes else "formula"}
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workbook", type=Path, default=WORKBOOK)
    parser.add_argument("--output", type=Path, default=OUTPUT)
    parser.add_argument("--source-name")
    parser.add_argument("--report", action="store_true")
    parser.add_argument("--cell")
    parser.add_argument("--replay-variant", help="Прочитать расчётные этапы архивной пары без записи каталога")
    parser.add_argument("--changes", help="Правки ячеек выбранной пары для сверки черновика")
    arguments = parser.parse_args()
    if arguments.cell:
        print(json.dumps(inspect_cell(arguments.workbook, arguments.cell), ensure_ascii=False, default=str))
        return
    try:
        workbook_bytes = arguments.workbook.read_bytes()
        catalog, nominal_sizes, scaled_cells = build_catalog(workbook_bytes, arguments.source_name or arguments.workbook.name)
    except KeyError as error:
        if not arguments.report:
            raise
        print(json.dumps({"error": f"В шаблоне отсутствует ожидаемая ячейка или степень точности: {error.args[0]}."}, ensure_ascii=False))
        return
    except (BadZipFile, InvalidFileException, InvalidOperation, ValueError, TypeError, AttributeError) as error:
        if not arguments.report:
            raise
        message = str(error) if type(error) is ValueError else "Проверьте формат XLSX и структуру листа по исходной книге."
        print(json.dumps({"error": message}, ensure_ascii=False))
        return
    if arguments.replay_variant:
        operations = [op for op in catalog["operations"] if op["variantKey"] == arguments.replay_variant]
        if arguments.changes is not None:
            try:
                values = recalculate_variant(workbook_bytes, operations, json.loads(arguments.changes))
                print(json.dumps({"sha256": catalog["source"]["sha256"], "values": values}, ensure_ascii=False))
            except (KeyError, TypeError, ValueError, ArithmeticError, SyntaxError) as error:
                print(json.dumps({"error": f"Проверьте значения и зависимости расчётной книги. {error}"}, ensure_ascii=False))
            return
        allowances = allowance_index(workbook_bytes)["stages"]
        for op in operations:
            allowance = allowances.get(op["sourceCell"])
            if allowance:
                op["allowance"] = allowance
        print(json.dumps({"sha256": catalog["source"]["sha256"], "operations": operations}, ensure_ascii=False))
        return
    write_catalog(catalog, arguments.output)
    if arguments.output.resolve() == OUTPUT:
        (PILOT_DIR / "allowance-index.json").write_text(json.dumps(allowance_index(workbook_bytes),
            ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    if arguments.report:
        print(json.dumps({"normalizedNominals": scaled_cells}, ensure_ascii=False))
        return
    print(f"{arguments.output.name}: {len(nominal_sizes)} номиналов, "
          f"{len(catalog['variants'])} сочетаний, {len(catalog['operations'])} операций")
    print(f"Исправлен масштаб O по сверке с CC ({len(scaled_cells)}): "
          + ", ".join(scaled_cells))
    print("G3: сверить F32 с матрицей P11:P33 и титульным листом PDF, "
          "F37 — с матрицей второй группы.")
    print("Режимы EL:EM и EP:EQ относятся к двум отдельным доводкам. "
          "В однократной доводке CC режим не указан.")


if __name__ == "__main__":
    main()
