"""Gemeinsame Hilfen: Attrappen laden, ein erfundener Haushalt mit zwei Autos und einem Haus.

Alle Namen, Beträge und Buchungen sind frei erfunden (Musterstadt, Musterdorf) – das Repo ist öffentlich.
"""

from __future__ import annotations

import copy
from pathlib import Path
import sys
from typing import Any

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import ha_attrappe  # noqa: E402

ha_attrappe.installieren()

PAKET = Path(__file__).resolve().parents[1] / "custom_components" / "pebs_kostenaufstellung"


def _b(bid: str, datum: str, betrag: float, gegen: str, kat: str, zweck: str = "", vertrag: str = "",
       vertrag_name: str = "", belege: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    haupt, _, unter = kat.partition("/")
    return {"id": bid, "datum": datum, "konto": "Girokonto", "betrag": betrag, "gegenpartei": gegen, "zweck": zweck,
            "name_eigen": "", "kategorie": haupt, "unterkategorie": unter, "vertrag": vertrag or None,
            "vertrag_name": vertrag_name or None, "umbuchung": False, "belege": belege or []}


BUCHUNGEN = [
    _b("b1", "2026-11-01", -299.0, "Muster Leasing GmbH", "Mobilitaet/KFZ Finanzierung, Leasing", "Rate 11/2026",
       "v_leasing", "Muster Leasing"),
    _b("b2", "2026-12-01", -299.0, "Muster Leasing GmbH", "Mobilitaet/KFZ Finanzierung, Leasing", "Rate 12/2026",
       "v_leasing", "Muster Leasing"),
    _b("b3", "2026-01-02", -480.0, "Musterversicherung AG", "Versicherungen/KFZ-Versicherung", "Beitrag 2026",
       "v_kfz1", "Musterversicherung Kfz"),
    _b("b4", "2026-10-10", -60.0, "Tankstelle Musterdorf", "Mobilitaet/Tanken"),
    _b("b5", "2026-11-23", -52.1, "Tankstelle Musterdorf", "Mobilitaet/Tanken"),
    _b("b6", "2026-12-16", -48.9, "REIFEN MUSTER GMBH", "Mobilitaet/Auto", "Kartenzahlung"),
    _b("b7", "2026-06-10", -230.0, "Autohaus Beispiel", "Mobilitaet/Auto", "Rechnung 4711"),
    _b("b8", "2026-05-05", -350.0, "Sanitaer Muster", "Wohnen/Bauen / Renovieren", "Rechnung 12"),
    _b("b9", "2026-03-01", -120.0, "Hauptzollamt Musterstadt", "Finanzen/Steuern", "Kraftfahrzeugsteuer MS-AB 12"),
    _b("b10", "2026-12-05", -35.0, "Waschpark Musterstadt", "Mobilität/Parken", "Parkhaus Zentrum"),
]

DOKUMENTE = [
    {"id": "d1", "titel": "Rechnung Radwechsel Benziner", "art": "Rechnung", "absender": "Reifen Muster",
     "datum": "2026-12-16", "betrag": 48.9, "richtung": "aus", "buchungen": ["b6"], "paperless_id": 101,
     "kosten": {"gruppe": "Benziner", "kategorie": "Reifen & Radwechsel"},
     "aufgaben": [{"text": "Radmuttern nachziehen", "erledigt": "2026-12-17"}]},
    {"id": "d2", "titel": "Beitragsrechnung Kfz-Versicherung 2027", "art": "Rechnung", "absender": "Musterversicherung AG",
     "datum": "2026-12-01", "betrag": 480.0, "richtung": "aus", "buchungen": [],
     "kosten": {"gruppe": "Benziner", "kategorie": "versicherung", "nur_info": True,
                "zeitraum": {"von": "2027-01-01", "bis": "2027-12-31"}}},
    {"id": "d3", "titel": "Inspektion Stromer", "art": "Rechnung", "absender": "Autohaus Beispiel",
     "datum": "2026-09-15", "betrag": 199.0, "richtung": "aus", "buchungen": []},
    {"id": "d4", "titel": "Bestellung Kopfhörer", "art": "Rechnung", "absender": "Elektro Muster",
     "datum": "2026-11-11", "betrag": 59.99, "richtung": "aus", "kosten": {"keine": True}},
]

FAHRTENBUCH = {
    "ok": True, "namen": {"e": "Stromer", "v": "Benziner", "firma": ""}, "seit": "2026-11-20T10:00:00+01:00",
    "tankungen": [{"id": "t2", "datum": "2026-12-02", "km_stand": 81420, "liter": 20.0, "eur": 33.3, "beleg": ""},
                  {"id": "t1", "datum": "2026-11-23", "km_stand": 81000, "liter": 30.5, "eur": 52.1, "beleg": "77"}],
    "uebersicht": [
        {"monat": "2026-12", "mg": {"km": 1500, "ladekosten": 80.0, "ladungen": 9, "geladen_kwh": 300.0},
         "astra": {"km": 420, "eur": 33.3, "tankungen": 1}},
        {"monat": "2026-11", "mg": {"km": 2400, "ladekosten": 120.5, "ladungen": 12, "geladen_kwh": 460.0},
         "astra": {"km": 0, "eur": 52.1, "tankungen": 1}},
    ],
}


def quellen_beispiel() -> dict[str, Any]:
    fb = FAHRTENBUCH
    return {
        "konto": copy.deepcopy(BUCHUNGEN),
        "dokumente": copy.deepcopy(DOKUMENTE),
        "fahrtenbuch": {"da": True, "namen": {"e": "Stromer", "v": "Benziner"}, "seit": "2026-11-20",
                        "tankungen": copy.deepcopy(fb["tankungen"]),
                        "monate": [{"monat": u["monat"], "e": u["mg"], "v": u["astra"]} for u in fb["uebersicht"]]},
    }


def dienste_anmelden(hass: Any) -> None:
    """Die anderen peBs-Integrationen als Attrappe: Kontoauszüge, Assistent, Fahrtenbuch."""

    def kategorie_passt(b: dict[str, Any], k: str) -> bool:
        haupt, _, unter = k.partition("/")
        return b["kategorie"] == haupt and (not unter or b["unterkategorie"] == unter)

    def buchungen(call: Any) -> dict[str, Any]:
        d = call.data
        liste = copy.deepcopy(BUCHUNGEN)
        if d.get("kategorie"):
            liste = [b for b in liste if kategorie_passt(b, d["kategorie"])]
        if d.get("ids") is not None:
            liste = [b for b in liste if b["id"] in d["ids"]]
        if d.get("suche"):
            w = d["suche"].lower()
            liste = [b for b in liste if w in f"{b['gegenpartei']} {b['zweck']}".lower()]
        if d.get("von"):
            liste = [b for b in liste if b["datum"] >= d["von"]]
        return {"anzahl": len(liste), "seiten": 1, "seite": 1, "buchungen": liste}

    def daten(call: Any) -> dict[str, Any]:
        namen = sorted({f"{b['kategorie']}/{b['unterkategorie']}" for b in BUCHUNGEN} | {"Lebensmittel/Supermarkt"})
        return {"kategorien_namen": namen}

    hass.services.async_register("pebs_kontoauszuege", "buchungen", buchungen)
    hass.services.async_register("pebs_kontoauszuege", "daten", daten)
    hass.services.async_register("pebs_assistent", "kosten_belege",
                                 lambda call: {"ok": True, "dokumente": copy.deepcopy(DOKUMENTE)})
    hass.services.async_register("fahrtenbuch", "liste", lambda call: copy.deepcopy(FAHRTENBUCH))


@pytest.fixture
def hass() -> Any:
    h = ha_attrappe.FakeHass()
    dienste_anmelden(h)
    return h
