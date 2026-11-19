"""Données partagées par les scripts de l'essai, lancés chacun dans son environnement.

Les prises brutes vivent hors du dépôt, dans un dossier de travail ; prises.json y liste,
pour chacune, la réplique, le système, la langue, la graine, ses morceaux et son temps de
génération. Seuls les MP3 assemblés et la page viennent dans le dépôt.
"""

import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATA = json.loads((HERE / "repliques.json").read_text(encoding="utf-8"))


def lines() -> list[dict]:
    return DATA["lines"]


def key(take: dict) -> str:
    return f"{take['line']}-{take['system']}-{take['lang']}-{take['seed']}"


def load_takes(work: Path) -> dict:
    path = work / "prises.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


def add_takes(work: Path, takes: list[dict]) -> None:
    """Ajoute ou remplace des prises dans prises.json : un script relancé écrase les siennes."""
    known = load_takes(work)
    known.update({key(take): take for take in takes})
    (work / "prises.json").write_text(json.dumps(known, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
