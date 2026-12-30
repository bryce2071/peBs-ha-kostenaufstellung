"""Ab 1.3.0: Gruppen für Personen – Belege „für …“ aus dem peBs Assistent und Buchungen von den eigenen Konten.

Erfundener Haushalt: Anna und Ben (gemeinsames Girokonto, Anna mit eigener Kreditkarte, Ben mit PayPal) und Mia.
"""

from __future__ import annotations

import asyncio
import copy
from datetime import date
from typing import Any

import conftest
import ha_attrappe
from conftest import quellen_beispiel

from custom_components import pebs_kostenaufstellung as paket
from custom_components.pebs_kostenaufstellung import logik
from custom_components.pebs_kostenaufstellung.const import ALLGEMEIN, DOMAIN, PERSON_KATEGORIEN, STANDARD_NICHT

HEUTE = date(2026, 12, 17)
HAUSHALT = ["Anna", "Ben", "Mia"]
KONTEN = ["Giro Anna Ben", "Karte Anna", "PayPal Ben", "Giro Mia", "Sparkonto Familie"]


def _b(bid: str, konto: str, datum: str, betrag: float, gegen: str, kat: str, zweck: str = "") -> dict[str, Any]:
    haupt, _, unter = kat.partition("/")
    return {"id": bid, "datum": datum, "konto": konto, "betrag": betrag, "gegenpartei": gegen, "zweck": zweck,
            "name_eigen": "", "kategorie": haupt, "unterkategorie": unter, "vertrag": None, "vertrag_name": None,
            "umbuchung": False, "belege": []}


PERSONEN_BUCHUNGEN = [
    _b("p1", "Karte Anna", "2026-12-03", -8.9, "Kantine Musterwerk", "Essen & Trinken/Mittagstisch"),
    _b("p2", "Karte Anna", "2026-12-04", -54.3, "Supermarkt Muster", "Essen & Trinken/Lebensmittel"),
    _b("p3", "Karte Anna", "2026-12-05", -12.5, "Stadtapotheke Musterstadt", "Gesundheit/Apotheke"),
    _b("p4", "Giro Anna Ben", "2026-12-06", -19.9, "Apotheke am Markt", "Gesundheit/Apotheke"),
    _b("p5", "PayPal Ben", "2026-12-07", -29.99, "AMAZON EU", "Sonstiges/Sonstige Ausgaben", "Bestellung 302-1"),
    _b("p6", "PayPal Ben", "2026-12-08", -3.5, "Parkhaus Zentrum", "Mobilitaet/Parken"),
    _b("p7", "Karte Anna", "2026-12-09", -240.0, "Hotel am See", "Freizeit/Urlaub"),
    _b("p8", "Karte Anna", "2026-12-10", -14.0, "Labor Muster", "Gesundheit/Eigene Unterkategorie"),
    _b("p9", "Giro Mia", "2026-12-11", -39.95, "Schuhhaus Muster", "Lifestyle/Bekleidung"),
    _b("p10", "PayPal Ben", "2026-12-12", -11.99, "Telefonanbieter Muster", "Wohnen/Mobilfunk", "Telekom Rechnung"),
]

PERSONEN_DOKUMENTE = [
    # alter Beleg: Claude sagte damals „keine Gruppe“ – jetzt gilt er der Person (Zahnarzt)
    {"id": "z1", "titel": "Zahnarztrechnung Behandlung", "art": "Rechnung",
     "absender": "Abrechnungszentrum Muster", "datum": "2026-12-11", "betrag": 89.59, "richtung": "aus",
     "buchungen": [], "kosten": {"keine": True}, "person": "Anna", "person_von": "claude",
     "zusammenfassung": "Zahnärztliche Behandlung, Kunststofffüllung."},
    # an Anna adressierte Haushaltsrechnung: keine Kategorie für Personen – bleibt draußen
    {"id": "z2", "titel": "Rechnung Gas Dezember", "art": "Rechnung", "absender": "Stadtwerke Musterstadt",
     "datum": "2026-12-12", "betrag": 120.0, "richtung": "aus", "buchungen": [], "person": "Anna",
     "person_von": "claude"},
    # von Hand gewählt: gilt immer (Kategorie notfalls Sonstiges)
    {"id": "z3", "titel": "Rechnung Muster GmbH", "art": "Rechnung", "absender": "Muster GmbH",
     "datum": "2026-12-13", "betrag": 25.0, "richtung": "aus", "buchungen": [], "person": "Ben",
     "person_von": "hand"},
    # Claude ordnet direkt der Person zu
    {"id": "z4", "titel": "Rechnung Brille", "art": "Rechnung", "absender": "Optik Muster", "datum": "2026-12-14",
     "betrag": 199.0, "richtung": "aus", "buchungen": [], "kosten": {"gruppe": "Mia", "kategorie": "arzt"},
     "person": "Mia", "person_von": "claude"},
    # Claude sagte Anna, im Assistenten auf Ben geändert
    {"id": "z5", "titel": "Rechnung Physiotherapie", "art": "Rechnung", "absender": "Praxis Muster",
     "datum": "2026-12-15", "betrag": 60.0, "richtung": "aus", "buchungen": [],
     "kosten": {"gruppe": "Anna", "kategorie": "arzt"}, "person": "Ben", "person_von": "hand"},
    # Claude sagte Anna, im Assistenten auf „niemand Bestimmtes“ geändert
    {"id": "z6", "titel": "Rechnung Hausarzt", "art": "Rechnung", "absender": "Praxis Beispiel",
     "datum": "2026-12-15", "betrag": 30.0, "richtung": "aus", "buchungen": [],
     "kosten": {"gruppe": "Anna", "kategorie": "arzt"}, "person": "", "person_von": "hand"},
    # Erstattung der Krankenkasse für Anna (Gutschrift): zählt negativ
    {"id": "z7", "titel": "Erstattung Arztrechnung", "art": "Erstattung", "absender": "Krankenkasse Muster",
     "datum": "2026-12-16", "betrag": 40.0, "richtung": "ein", "buchungen": [], "person": "Anna",
     "person_von": "claude"},
    # Werkstatt für Anna: sieht nach Fahrzeug aus – keine Person
    {"id": "z8", "titel": "Rechnung Werkstatt Inspektion", "art": "Rechnung", "absender": "Autohaus Beispiel",
     "datum": "2026-12-16", "betrag": 310.0, "richtung": "aus", "buchungen": [], "person": "Anna",
     "person_von": "claude"},
    # Hausarzt ist nicht „Haus“, und „Gebührenordnung“ im Text macht keine Abgabe daraus
    {"id": "z9", "titel": "Rechnung Hausarzt", "art": "Rechnung", "absender": "Praxis Dr. Muster",
     "datum": "2026-12-16", "betrag": 45.0, "richtung": "aus", "buchungen": [], "person": "Anna",
     "person_von": "claude", "zusammenfassung": "Abrechnung nach der Gebührenordnung für Ärzte."},
]


def _speicher(personen: bool = True) -> dict[str, Any]:
    sp = logik.speicher_leer(HEUTE)
    sp["gruppen"] = logik.gruppen_start({"e": "Stromer", "v": "Benziner"})
    sp["gestartet"] = True
    if personen:
        logik.personen_anlegen(sp, HAUSHALT)
    return sp


def _quellen() -> dict[str, Any]:
    q = quellen_beispiel()
    q["konto"] += copy.deepcopy(PERSONEN_BUCHUNGEN)
    q["dokumente"] += copy.deepcopy(PERSONEN_DOKUMENTE)
    return q


def _rechnen(sp: dict[str, Any], q: dict[str, Any] | None = None) -> dict[str, dict[str, Any]]:
    q = q or _quellen()
    posten = logik.posten_bauen(q, sp, HEUTE)
    logik.zuordnen(posten, sp, q["fahrtenbuch"]["seit"], logik.person_konten(sp, KONTEN, HAUSHALT))
    return {p["key"]: p for p in posten}


def _gid(sp: dict[str, Any], name: str) -> str:
    return next(g["id"] for g in sp["gruppen"] if g["name"] == name)


def test_kategorien_fuer_personen_getrennt():
    allgemein = {k["id"] for k in logik.kategorien_fuer(ALLGEMEIN)}
    person = [k["id"] for k in logik.kategorien_fuer("person")]
    assert not allgemein & set(PERSON_KATEGORIEN)
    assert {"versicherung", "anwalt", "sonstiges", "zahnarzt", "mittagessen"} <= set(person)
    assert "werkstatt" not in person and "handwerker" not in person
    # ohne Art (Fahrzeug, Haus) wird nichts für Personen erkannt – wie vor 1.3.0
    assert logik._kategorie_fuer({"quelle": "dok", "titel": "Zahnarztrechnung", "text": ""}, None) is None
    assert logik._kategorie_fuer({"quelle": "dok", "titel": "Zahnarztrechnung", "text": ""}, "person") == "zahnarzt"
    # Zahnarzt vor Arzt („Zahnarztpraxis“ enthält „arztpraxis“), Apotheke vor Arzt
    assert logik.kategorie_aus_text("Zahnarztpraxis Muster", "nur-person") == "zahnarzt"
    assert logik.kategorie_aus_text("Apotheke am Klinikum", "nur-person") == "apotheke"
    assert logik.kategorie_aus_text("Betriebsrestaurant Musterwerk", "nur-person") == "mittagessen"
    # für Personen gibt es keinen „Standard je Kategorie“
    assert set(PERSON_KATEGORIEN) <= set(STANDARD_NICHT)


def test_personen_anlegen_einmal():
    sp = _speicher(personen=False)
    assert logik.personen_anlegen(sp, HAUSHALT) == ["Anna", "Ben", "Mia"]
    anna = next(g for g in sp["gruppen"] if g["name"] == "Anna")
    assert anna["art"] == "person" and anna["person"] == "Anna" and anna["konten_auto"] is True
    assert anna["konto_kategorien"] is None and anna["icon"] == "mdi:account-outline" and anna["fahrtenbuch"] == ""
    assert logik.personen_anlegen(sp, HAUSHALT) == []
    # eine ausgeblendete Gruppe mit dem Namen zählt auch
    sp = _speicher(personen=False)
    logik.gruppe_aendern(sp, {"name": "Mia", "art": "person", "aus": True})
    assert logik.personen_anlegen(sp, HAUSHALT) == ["Anna", "Ben"]


def test_konten_der_person():
    sp = _speicher()
    anna, ben, mia = (next(g for g in sp["gruppen"] if g["name"] == n) for n in HAUSHALT)
    assert logik.konten_der_person(anna, KONTEN, HAUSHALT) == ["Karte Anna"]  # nicht das gemeinsame Konto
    assert logik.konten_der_person(ben, KONTEN, HAUSHALT) == ["PayPal Ben"]
    assert logik.konten_der_person(mia, KONTEN, HAUSHALT) == ["Giro Mia"]
    # von Hand gewählt
    erg = logik.gruppe_aendern(sp, {"id": anna["id"], "konten_auto": False, "konten": "Karte Anna; Giro Anna Ben"})
    assert erg["ok"], erg
    anna = next(g for g in sp["gruppen"] if g["name"] == "Anna")
    assert logik.konten_der_person(anna, KONTEN, HAUSHALT) == ["Karte Anna", "Giro Anna Ben"]
    karte = logik.person_konten(sp, KONTEN, HAUSHALT)
    assert karte == {"Karte Anna": anna["id"], "Giro Anna Ben": anna["id"], "PayPal Ben": _gid(sp, "Ben"),
                     "Giro Mia": _gid(sp, "Mia")}
    # Art gewechselt: die Felder der Person fallen weg
    erg = logik.gruppe_aendern(sp, {"id": anna["id"], "art": "sonstiges"})
    assert erg["ok"] and "konten" not in erg["gruppe"] and "person" not in erg["gruppe"]


def test_kategorie_aus_buchung_fuer_personen():
    k = logik.person_kategorie_buchung
    assert k({"kategorie": "Gesundheit", "unterkategorie": "Apotheke"}) == "apotheke"
    assert k({"kategorie": "Gesundheit", "unterkategorie": "Eigene Unterkategorie"}) == "arzt"  # Hauptkategorie
    assert k({"kategorie": "Essen & Trinken", "unterkategorie": "Mittagstisch"}) == "mittagessen"
    assert k({"kategorie": "Essen & Trinken", "unterkategorie": "Lebensmittel"}) is None
    assert k({"kategorie": "Freizeit", "unterkategorie": "Urlaub"}) is None
    # bei unklaren Hauptkategorien entscheidet der Text – bei anderen nicht
    assert k({"kategorie": "Sonstiges", "unterkategorie": "Sonstige Ausgaben", "gegenpartei": "Zahnarztpraxis Muster"}) \
        == "zahnarzt"
    assert k({"kategorie": "Wohnen", "unterkategorie": "Mobilfunk", "gegenpartei": "Telekom"}) is None


def test_zuordnung_fuer_personen():
    sp = _speicher()
    p = _rechnen(sp)
    anna, ben, mia = (_gid(sp, n) for n in HAUSHALT)
    # Belege
    assert (p["dok:z1"]["gruppe"], p["dok:z1"]["kategorie"], p["dok:z1"]["von"]) == (anna, "zahnarzt", "person")
    assert "laut peBs Assistent" in p["dok:z1"]["grund"]
    assert p["dok:z2"]["status"] == "ignoriert"  # Haushaltsrechnung an Anna
    assert (p["dok:z3"]["gruppe"], p["dok:z3"]["kategorie"]) == (ben, "sonstiges")
    assert "von dir gewählt" in p["dok:z3"]["grund"]
    assert (p["dok:z4"]["gruppe"], p["dok:z4"]["kategorie"], p["dok:z4"]["von"]) == (mia, "arzt", "claude")
    assert (p["dok:z5"]["gruppe"], p["dok:z5"]["von"]) == (ben, "person")  # von Hand geändert
    assert p["dok:z6"]["gruppe"] != anna  # „niemand Bestimmtes“: Claudes Person gilt nicht
    assert (p["dok:z7"]["gruppe"], p["dok:z7"]["kategorie"], p["dok:z7"]["betrag"]) == (anna, "arzt", -40.0)
    assert p["dok:z8"]["gruppe"] != anna  # Werkstatt
    assert (p["dok:z9"]["gruppe"], p["dok:z9"]["kategorie"]) == (anna, "arzt")
    # Buchungen von den eigenen Konten
    assert (p["konto:p1"]["gruppe"], p["konto:p1"]["kategorie"], p["konto:p1"]["von"]) == (anna, "mittagessen",
                                                                                           "konto_person")
    assert p["konto:p2"]["status"] == "ignoriert"  # Lebensmittel
    assert (p["konto:p3"]["gruppe"], p["konto:p3"]["kategorie"]) == (anna, "apotheke")
    assert p["konto:p4"]["status"] == "ignoriert"  # gemeinsames Konto
    assert (p["konto:p5"]["gruppe"], p["konto:p5"]["kategorie"]) == (ben, "shopping")
    assert p["konto:p6"]["gruppe"] != ben  # Parken: Fahrzeug, nicht die Person
    assert p["konto:p7"]["status"] == "ignoriert"  # Urlaub
    assert (p["konto:p8"]["gruppe"], p["konto:p8"]["kategorie"]) == (anna, "arzt")
    assert (p["konto:p9"]["gruppe"], p["konto:p9"]["kategorie"]) == (mia, "kleidung")
    assert p["konto:p10"]["status"] == "ignoriert"  # Wohnen/Mobilfunk: für alle


def test_fahrzeuge_und_haus_unveraendert_mit_personen():
    """Mit Personen-Gruppen ordnet sich alles andere genauso zu wie ohne."""
    ohne = _rechnen(_speicher(personen=False), quellen_beispiel())
    mit = _rechnen(_speicher(), quellen_beispiel())
    feld = ("gruppe", "kategorie", "von", "status")
    assert {k: tuple(p[f] for f in feld) for k, p in ohne.items()} == \
        {k: tuple(p[f] for f in feld) for k, p in mit.items()}
    # Knöpfe unter „Zu entscheiden“ nie für Personen
    sp = _speicher()
    e = logik.entscheidungen(list(_rechnen(sp).values()), sp)
    personen = {g["id"] for g in sp["gruppen"] if g["art"] == "person"}
    for eintrag in e["eintraege"]:
        assert not {a["key"][2:] for a in eintrag["aktionen"] if a["key"].startswith("g:")} & personen


def test_kategorien_aus_den_konten_waehlbar():
    sp = _speicher()
    anna = _gid(sp, "Anna")
    assert logik.gruppe_aendern(sp, {"id": anna, "konto_kategorien": ["apotheke", "arzt", "gibtsnicht"]})["ok"]
    assert next(g for g in sp["gruppen"] if g["id"] == anna)["konto_kategorien"] == ["apotheke", "arzt"]
    p = _rechnen(sp)
    assert p["konto:p1"]["status"] == "ignoriert"  # Mittagessen zählt bei Anna nicht mehr
    assert p["konto:p3"]["gruppe"] == anna
    assert p["dok:z1"]["gruppe"] == anna  # Belege betrifft das nicht
    # wieder alle
    assert logik.gruppe_aendern(sp, {"id": anna, "konto_kategorien": None})["ok"]
    assert _rechnen(sp)["konto:p1"]["gruppe"] == anna


def test_auswertung_und_claude_kennen_personen():
    sp = _speicher()
    posten = list(_rechnen(sp).values())
    stat = logik.auswerten(posten, sp["gruppen"], None, HEUTE, sp["einstellungen"]["ab"])
    anna = stat["gruppen"][_gid(sp, "Anna")]["jahre"]["2026"]
    assert anna["kategorien"]["zahnarzt"] == 89.59 and anna["erstattungen"] == 40.0
    claude = logik.gruppen_fuer_claude(sp)
    ben = next(g for g in claude["gruppen"] if g["name"] == "Ben")
    assert ben["art"] == "Person" and ben["person"] == "Ben"
    assert any(k["id"] == "zahnarzt" and k["fuer"] == ["Person"] for k in claude["kategorien"])
    # gespeichert und wieder gelesen
    sp2 = logik.speicher_sauber(copy.deepcopy(sp) | {"personen_v": 1}, HEUTE)
    assert sp2["personen_v"] == 1 and [g for g in sp2["gruppen"] if g["art"] == "person"] == \
        [g for g in sp["gruppen"] if g["art"] == "person"]
    assert logik.person_gruppe("Anna Muster", sp["gruppen"]) == _gid(sp, "Anna")


# ---------------------------------------------------------------- im (nachgebildeten) Home Assistant

def test_personen_im_ablauf() -> None:
    async def ablauf() -> None:
        hass = ha_attrappe.FakeHass()
        conftest.dienste_anmelden(hass)
        for eid, name in (("person.anna", "Anna"), ("person.ben", "Ben"), ("person.mia", "Mia")):
            hass.states.setzen(eid, "home", {"friendly_name": name})
        alle = copy.deepcopy(conftest.BUCHUNGEN) + copy.deepcopy(PERSONEN_BUCHUNGEN)

        def buchungen(call: Any) -> dict[str, Any]:
            d = call.data
            liste = copy.deepcopy(alle)
            if d.get("konto"):
                liste = [b for b in liste if b["konto"] == d["konto"]]
            if d.get("kategorie"):
                haupt, _, unter = d["kategorie"].partition("/")
                liste = [b for b in liste if b["kategorie"] == haupt and (not unter or b["unterkategorie"] == unter)]
            if d.get("ids") is not None:
                liste = [b for b in liste if b["id"] in d["ids"]]
            if d.get("suche"):
                liste = [b for b in liste if d["suche"].lower() in f"{b['gegenpartei']} {b['zweck']}".lower()]
            return {"anzahl": len(liste), "seiten": 1, "seite": 1, "buchungen": liste}

        def daten(call: Any) -> dict[str, Any]:
            if "konten" in (call.data.get("teile") or []):
                return {"konten": [{"name": k, "typ": "Girokonto", "anzahl": 1} for k in KONTEN + ["Girokonto"]]}
            return {"kategorien_namen": sorted({f"{b['kategorie']}/{b['unterkategorie']}" for b in alle})}

        hass.services.async_register("pebs_kontoauszuege", "buchungen", buchungen)
        hass.services.async_register("pebs_kontoauszuege", "daten", daten)
        hass.services.async_register("pebs_assistent", "kosten_belege", lambda call: {
            "ok": True, "dokumente": copy.deepcopy(conftest.DOKUMENTE + PERSONEN_DOKUMENTE)})

        assert await paket.async_setup(hass, {})
        entry = ha_attrappe.ConfigEntry(hass)
        hass.config_entries.eintraege[DOMAIN] = [entry]
        assert await paket.async_setup_entry(hass, entry)
        kern = entry.runtime_data
        erg = await hass.services.async_call(DOMAIN, "aktualisieren", {}, blocking=True, return_response=True)
        assert erg["ok"], erg
        assert [g["name"] for g in kern.sp["gruppen"]] == ["Benziner", "Stromer", "Haus", "Anna", "Ben", "Mia"]
        assert kern.sp["personen_v"] == 1
        # die Konten der Personen gelesen – das gemeinsame nicht
        gelesen = {a[2].get("konto") for a in hass.services.aufrufe if a[1] == "buchungen" and a[2].get("konto")}
        assert gelesen == {"Karte Anna", "PayPal Ben", "Giro Mia"}
        d = await hass.services.async_call(DOMAIN, "daten", {}, blocking=True, return_response=True)
        assert d["haushalt"] == HAUSHALT and {k["name"] for k in d["konten"]} >= set(KONTEN)
        anna = next(g for g in d["gruppen"] if g["name"] == "Anna")
        assert anna["konten_aktiv"] == ["Karte Anna"]
        keys = {p["key"]: p for p in d["posten"]}
        assert keys["konto:p1"]["gruppe"] == anna["id"] and keys["konto:p1"]["konto"] == "Karte Anna"
        assert "konto:p2" not in keys  # Lebensmittel: gar nicht erst gelesen bzw. nicht in der Liste
        assert keys["dok:z1"]["gruppe"] == anna["id"] and keys["dok:z1"]["person"] == "Anna"
        # Person gelöscht: wird nicht wieder angelegt
        mia = next(g for g in kern.sp["gruppen"] if g["name"] == "Mia")
        r = await hass.services.async_call(DOMAIN, "gruppe", {"id": mia["id"], "loeschen": True}, blocking=True,
                                           return_response=True)
        assert r["ok"], r
        await hass.warten()
        await hass.services.async_call(DOMAIN, "aktualisieren", {}, blocking=True, return_response=True)
        assert "Mia" not in [g["name"] for g in kern.sp["gruppen"]]
        # „+ Person“ aus der Karte: Gruppe der Art Person
        r = await hass.services.async_call(DOMAIN, "gruppe", {"name": "Mia", "art": "person", "person": "Mia"},
                                           blocking=True, return_response=True)
        assert r["ok"] and r["gruppe"]["art"] == "person" and r["gruppe"]["konten_auto"] is True
        await hass.warten()
        await paket.async_unload_entry(hass, entry)

    asyncio.run(ablauf())


def test_norm_merkt_sich_ergebnisse() -> None:
    logik._norm.cache_clear()
    assert logik.norm("Mobilität/Parken") == logik.norm("Mobilität/Parken") == "mobilitaet/parken"
    assert logik._norm.cache_info().hits == 1
    assert logik.norm(None) == logik.norm("") == "" and logik.norm(12) == "12"


def test_buchungen_der_personen_im_hintergrund(monkeypatch) -> None:
    """Ab 1.20.1: Jede Buchung zu prüfen gehört in den Hintergrund – im Hauptablauf stand Home Assistant sekundenlang."""
    from custom_components.pebs_kostenaufstellung import quellen

    liste = [{"id": "p1", "kategorie": "Gesundheit", "unterkategorie": "Arzt"},
             {"id": "p2", "kategorie": "Lebensmittel", "unterkategorie": "Supermarkt"}, {"ohne": "id"}, "kaputt"]
    hintergrund: list[int] = []

    class Hass:
        class services:  # noqa: N801
            has_service = staticmethod(lambda *_a: True)

        async def async_add_executor_job(self, f, *a):
            hintergrund.append(len(a[0]))
            return f(*a)

    async def dienst(_hass, _domain, _dienst, daten):
        return {"buchungen": liste, "seiten": 1} if daten.get("konto") else {}

    monkeypatch.setattr(quellen, "_dienst", dienst)
    r = asyncio.run(quellen.konto_holen(Hass(), [], "2026-01-01", [], [], None, ["Giro Anna"]))
    assert [b["id"] for b in r["buchungen"]] == ["p1"]
    assert hintergrund == [4]
