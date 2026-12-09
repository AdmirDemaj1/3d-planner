import json
from pathlib import Path

from homecraft_ai.designer.fit import Floor, Item, Opening, Wall, check_fit

FIXTURE = Path(__file__).resolve().parents[4] / "packages" / "geometry" / "fixtures" / "fit.json"


def test_fit_checks_match_the_typescript_reference() -> None:
    data = json.loads(FIXTURE.read_text())
    f = data["floor"]
    floor = Floor(
        ceiling_height=f["ceilingHeight"],
        walls=[Wall(w["id"], tuple(w["a"]), tuple(w["b"]), w["thickness"]) for w in f["walls"]],
        openings=[
            Opening(
                o["id"],
                o["wallId"],
                o["type"],
                o["offset"],
                o["width"],
                o["height"],
                o.get("sillHeight"),
                o.get("swing"),
            )
            for o in f["openings"]
        ],
        rooms=[[tuple(p) for p in r["polygon"]] for r in f["rooms"]],
    )
    items = [
        Item(
            i["id"],
            tuple(i["pos"]),
            i["rotY"],
            i["widthMm"],
            i["depthMm"],
            i["heightMm"],
            i["placement"],
            i.get("wallId"),
        )
        for i in data["items"]
    ]
    actual = [
        {"itemId": w.item_id, "code": w.code, "otherId": w.other_id}
        for w in check_fit(floor, items)
    ]
    assert actual == data["expected"]
