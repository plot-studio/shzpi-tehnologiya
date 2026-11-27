"""Export the local Grist pilot document and verify the independent backup."""

import argparse
import json
import shutil
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import quote
from urllib.request import Request, urlopen


PILOT = Path(__file__).resolve().parent
PROJECT = PILOT.parent
BACKUPS = PILOT / "backups"
DOCUMENT = "shzp-pilot.grist"
FILES = (
    PILOT / "compose.yaml",
    PILOT / "catalog-data.json",
    PILOT / "pdf-index.json",
    PROJECT / "Весь копмлект в пдф.pdf",
    PROJECT / "Таблица расчетная с одной операцией шлифования.xlsx",
)
NAMES = (DOCUMENT, *(path.name for path in FILES))
ARCHIVES = ("document-archive", "catalog-revisions")


def archived_files(root):
    return sorted(path.relative_to(root).as_posix() for folder in ARCHIVES
                  for path in (root / folder).rglob("*")
                  if path.is_file() and not path.name.startswith("."))


def fingerprint(path):
    with path.open("rb") as handle:
        return sha256(handle.read()).hexdigest()


def inspect_database(directory):
    uri = (directory / DOCUMENT).as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True)) as database:
        if database.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
            raise ValueError("Проверка целостности копии Grist не прошла.")
        counts = {
            "variants": database.execute("SELECT COUNT(*) FROM Variants").fetchone()[0],
            "operations": database.execute("SELECT COUNT(*) FROM Operations").fetchone()[0],
        }
        example = database.execute(
            """SELECT v.DiameterUm, v.Grade, o.Stage, o.DiameterMm, o.SourceCell
               FROM Variants v JOIN Operations o ON o.Variant = v.id
               WHERE v.Key = ? AND o.Step = 1""",
            ("3500-G5",),
        ).fetchone()
    if not all(counts.values()) or example is None:
        raise ValueError("В копии отсутствуют каталог, операции или контрольный типоразмер Ø3,500 G5.")
    return {**counts, "example": list(example)}


def verify_backup(directory):
    manifest = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
    names = list(NAMES)
    if manifest.get("version", 1) == 2:
        names.extend(["allowance-index.json", *archived_files(directory)])
    elif manifest.get("version", 1) != 1:
        raise ValueError("Неизвестная редакция манифеста.")
    if set(manifest["sha256"]) != set(names):
        raise ValueError("В манифесте отсутствуют обязательные файлы проекта.")
    for name in names:
        if fingerprint(directory / name) != manifest["sha256"][name]:
            raise ValueError(f"Контрольная сумма файла не совпала: {name}")
    database = inspect_database(directory)
    if database != manifest["grist"]:
        raise ValueError("Данные каталога не совпали с манифестом.")
    return database


def create_backup():
    config = {}
    for line in (PILOT / ".env").read_text(encoding="utf-8-sig").splitlines():
        key, separator, value = line.partition("=")
        if separator and key.strip() in {"BALL_PILOT_GRIST_DOC", "BALL_PILOT_GRIST_API_KEY"}:
            config[key.strip()] = value.strip().strip("'\"")
    if not all(config.get(key) for key in ("BALL_PILOT_GRIST_DOC", "BALL_PILOT_GRIST_API_KEY")):
        raise ValueError("Не настроен доступ к локальному документу Grist.")

    doc_id = quote(config["BALL_PILOT_GRIST_DOC"], safe="")
    request = Request(
        f"http://127.0.0.1:8484/o/shariki/api/docs/{doc_id}/download",
        headers={"Authorization": f"Bearer {config['BALL_PILOT_GRIST_API_KEY']}"},
    )
    BACKUPS.mkdir(exist_ok=True)
    now = datetime.now(timezone.utc)
    destination = BACKUPS / now.strftime("%Y%m%d-%H%M%S-%fZ")
    with TemporaryDirectory(prefix=".backup-", dir=BACKUPS) as temporary:
        staging_parent = Path(temporary)
        staging = staging_parent / "snapshot"
        staging.mkdir()
        with urlopen(request, timeout=30) as response, (staging / DOCUMENT).open("wb") as copy:
            shutil.copyfileobj(response, copy)
        for path in FILES:
            shutil.copy2(path, staging / path.name)
        shutil.copy2(PILOT / "allowance-index.json", staging / "allowance-index.json")
        files = archived_files(PILOT)
        for name in files:
            target = staging / name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(PILOT / name, target)
        if files != archived_files(PILOT):
            raise ValueError("Во время копирования появился новый архивный документ. Повторите резервное копирование.")
        manifest = {
            "version": 2,
            "createdAt": now.isoformat(),
            "grist": inspect_database(staging),
            "sha256": {name: fingerprint(staging / name) for name in (*NAMES, "allowance-index.json", *files)},
        }
        (staging / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
        verify_backup(staging)
        staging.rename(destination)
    return destination


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify", type=Path, help="проверить существующую копию без подключения к Grist")
    arguments = parser.parse_args()
    try:
        directory = arguments.verify or create_backup()
        print(directory)
        print(json.dumps(verify_backup(directory.resolve()), ensure_ascii=False))
    except (OSError, ValueError, sqlite3.Error) as error:
        parser.exit(1, f"Копия не проверена: {error}\n")
