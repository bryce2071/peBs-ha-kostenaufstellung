"""Ab 1.7.0: Artikel je Person vom Kassenzettel (peBs Einkäufe) – und jeder Kassenzettel zählt nur einmal.

Erfundener Haushalt Anna, Ben und Mia; Läden, Artikel und Beträge sind frei erfunden (Musterstadt).
"""

from __future__ import annotations

import asyncio
import copy
from datetime import date
from typing import Any

import conftest
import ha_attrappe

from custom_components import pebs_kostenaufstellung as paket
from custom_components.pebs_kostenaufstellung import logik
from custom_components.pebs_kostenaufstellung.const import DOMAIN

HEUTE = date(2026, 12, 17)
HAUSHALT = ["Anna", "Ben", "Mia"]
KONTEN = ["Giro Anna Ben", "Karte Anna", "Giro Mia"]


def _sp() -> dict[str, Any]:
    sp = logik.speicher_leer(HEUTE)
    sp["gruppen"] = logik.gruppen_start({"e": "Stromer", "v": "Benziner"})
    sp["gestartet"] = True
    logik.personen_anlegen(sp, HAUSHALT)
    return sp


def _buchung(bid: str, konto: str, datum: str, betrag: float, gegen: str, kat: str, *,
             bon: dict[str, Any] | None = None, teil: tuple[str, int, int, str] | None = None) -> dict[str, Any]:
    haupt, _, unter = kat.partition("/")
    return {"id": bid, "datum": datum, "konto": konto, "betrag": betrag, "gegenpartei": gegen,
            "zweck": "Kartenzahlung", "name_eigen": "", "kategorie": haupt, "unterkategorie": unter, "vertrag": None,
            "vertrag_name": None, "umbuchung": False, "belege": [], "einkauf": bon,
            "bon_teil": {"von": teil[0], "nr": teil[1], "anzahl": teil[2], "bon": teil[3], "haendler": gegen}
            if teil else None}


def _t(kategorie: str, konto: str, *artikel: tuple[str, float], von: str = "claude") -> dict[str, Any]:
    return {"kategorie": kategorie, "name": kategorie.title(), "konto": konto,
            "betrag": round(sum(a[1] for a in artikel), 2), "artikel": [{"name": n, "betrag": b} for n, b in artikel],
            "von": [von]}


def _bon(bid: str, datum: str, summe: float, karte: float, buchung: str, aufteilung: list[tuple[str, float]],
         personen: list[tuple[str, list[dict[str, Any]]]], *, dok: str = "", paperless: int | None = None,
         haendler: str = "Laden Muster") -> dict[str, Any]:
    return {"id": bid, "dok": dok, "paperless_id": paperless, "datum": datum, "haendler": haendler, "summe": summe,
            "karte": karte, "buchung": buchung, "buchung_betrag": -karte if buchung else None,
            "aufteilung": [{"kategorie": k, "betrag": v} for k, v in aufteilung],
            "personen": [{"name": n, "betrag": round(sum(t["betrag"] for t in teile), 2), "teile": teile}
                         for n, teile in personen]}


def _dok(did: str, titel: str, datum: str, betrag: float, **mehr: Any) -> dict[str, Any]:
    return {"id": did, "titel": titel, "art": "Kassenbon", "absender": titel.replace("Kassenbon ", ""), "datum": datum,
            "betrag": betrag, "richtung": "aus", "buchungen": [], **mehr}


BONS = [
    # A: Baumarkt, gemeinsames Konto, Buchung nach dem Bon aufgeteilt; den Beleg ordnet Claude dem Haus zu – eine
    # Spielfigur darauf ist für Mia
    _bon("d701", "2026-12-01", 50.0, 50.0, "u701",
         [("Wohnen/Haus & Garten", 35.0), ("Lifestyle/Geschenke", 10.0), ("", 5.0)],
         [("Mia", [_t("geschenke", "Lifestyle/Geschenke", ("Spielfigur Muster", 10.0))])],
         dok="d701", haendler="Baumarkt Muster"),
    # B: Supermarkt mit Annas Karte, aufgeteilt; Beleg ohne Gruppe. Was ohne eigene Kategorie im Konto ist (die
    # Grußkarte), steckt im Teil mit der Kategorie der Buchung (hier Drogerie/Koerperpflege)
    _bon("d702", "2026-12-02", 30.0, 30.0, "u702",
         [("Lebensmittel/Obst & Gemüse", 20.0), ("Drogerie/Koerperpflege", 6.0), ("", 4.0)],
         [("Anna", [_t("drogerie", "Drogerie/Koerperpflege", ("Handcreme Muster", 6.0)),
                    _t("sonstiges", "", ("Grußkarte Muster", 2.0))])],
         dok="d702", haendler="Supermarkt Muster"),
    # C: Drogerie mit Mias Konto, 5 € per Gutschein; Claude ordnet den Beleg Mia zu, alle Artikel sind für sie
    _bon("d703", "2026-12-03", 20.0, 15.0, "u703", [("Drogerie/Koerperpflege", 20.0)],
         [("Mia", [_t("drogerie", "Drogerie/Koerperpflege", ("Duschgel Muster", 5.0), ("Shampoo Muster", 15.0),
                      von="bon")])],
         dok="d703", haendler="Drogerie Muster"),
    # D: bar bezahlt, aus Paperless nachgeholt – Socken für Ben, Schokolade für jemanden ohne Gruppe
    _bon("p704", "2026-12-04", 40.0, 0.0, "", [("Lifestyle/Bekleidung", 25.0), ("", 15.0)],
         [("Ben", [_t("kleidung", "Lifestyle/Bekleidung", ("Socken Muster", 25.0))]),
          ("Opa Muster", [_t("suesses", "Lebensmittel/Süßes & Snacks", ("Schokolade Muster", 3.0))])],
         paperless=704, haendler="Kaufhaus Muster"),
    # E: nachgeholt, aber im Assistenten gibt es den Beleg (gleiche Kennung in Paperless) – Claude: für Ben
    _bon("p705", "2026-12-05", 30.0, 30.0, "", [("Lifestyle/Bekleidung", 30.0)],
         [("Ben", [_t("kleidung", "Lifestyle/Bekleidung", ("Mütze Muster", 30.0), von="bon")])],
         paperless=705, haendler="Modehaus Muster"),
]

DOKUMENTE = [
    _dok("d701", "Kassenbon Baumarkt Muster", "2026-12-01", 50.0, kosten={"gruppe": "Haus", "kategorie": "garten"}),
    _dok("d702", "Kassenbon Supermarkt Muster", "2026-12-02", 30.0, kosten={"keine": True}),
    _dok("d703", "Kassenbon Drogerie Muster", "2026-12-03", 20.0,
         kosten={"gruppe": "Mia", "kategorie": "koerperpflege"}, person="Mia", person_von="claude"),
    _dok("d705", "Kassenbon Modehaus Muster", "2026-12-05", 30.0, paperless_id=705,
         kosten={"gruppe": "Ben", "kategorie": "kleidung"}, person="Ben", person_von="claude"),
]

BUCHUNGEN = [
    # A: die Teile der Baumarkt-Zahlung (die ganze Buchung kommt mit „auswertung“ nicht mehr)
    _buchung("u701:t1", "Giro Anna Ben", "2026-12-01", -35.0, "BAUMARKT MUSTER", "Wohnen/Haus & Garten",
             teil=("u701", 1, 3, "d701")),
    _buchung("u701:t2", "Giro Anna Ben", "2026-12-01", -10.0, "BAUMARKT MUSTER", "Lifestyle/Geschenke",
             teil=("u701", 2, 3, "d701")),
    _buchung("u701:t3", "Giro Anna Ben", "2026-12-01", -5.0, "BAUMARKT MUSTER", "Wohnen/Baumarkt",
             teil=("u701", 3, 3, "d701")),
    # B: zwei Teile – die Grußkarte ist im Drogerie-Teil (Kategorie der Buchung)
    _buchung("u702:t1", "Karte Anna", "2026-12-02", -20.0, "SUPERMARKT MUSTER", "Lebensmittel/Obst & Gemüse",
             teil=("u702", 1, 2, "d702")),
    _buchung("u702:t2", "Karte Anna", "2026-12-02", -10.0, "SUPERMARKT MUSTER", "Drogerie/Koerperpflege",
             teil=("u702", 2, 2, "d702")),
    # C: nicht aufgeteilt (eine Kategorie), 15 € per Karte
    _buchung("u703", "Giro Mia", "2026-12-03", -15.0, "DROGERIE MUSTER", "Drogerie/Koerperpflege",
             bon={"id": "d703", "dok": "d703", "haendler": "Drogerie Muster", "teile": []}),
]


def _quellen() -> dict[str, Any]:
    return {"konto": copy.deepcopy(BUCHUNGEN), "dokumente": copy.deepcopy(DOKUMENTE), "fahrtenbuch": {},
            "einkaeufe": copy.deepcopy(BONS)}


def _rechnen(sp: dict[str, Any], q: dict[str, Any] | None = None) -> dict[str, dict[str, Any]]:
    q = q or _quellen()
    posten = logik.posten_bauen(q, sp, HEUTE)
    logik.zuordnen(posten, sp, "", logik.person_konten(sp, KONTEN, HAUSHALT))
    logik.einkauf_abgleichen(posten, q["einkaeufe"], sp["gruppen"])
    return {p["key"]: p for p in posten}


def _gid(sp: dict[str, Any], name: str) -> str:
    return next(g["id"] for g in sp["gruppen"] if g["name"] == name)


def _summen(sp: dict[str, Any], posten: dict[str, dict[str, Any]]) -> dict[str, float]:
    stat = logik.auswerten(list(posten.values()), sp["gruppen"], {}, HEUTE, sp["einstellungen"]["ab"])
    namen = {g["id"]: g["name"] for g in sp["gruppen"]}
    return {namen[g]: s["jahre"]["2026"]["summe"] for g, s in stat["gruppen"].items() if s["jahre"].get("2026")}


def test_kategorie_fuer_artikel():
    k = logik.einkauf_kategorie
    assert k({"kategorie": "drogerie", "konto": "Drogerie/Koerperpflege"}) == "koerperpflege"
    assert k({"kategorie": "obst_gemuese", "konto": "Lebensmittel/Obst & Gemüse"}) == "lebensmittel"
    assert k({"kategorie": "kleidung", "konto": "Lifestyle/Bekleidung"}) == "kleidung"
    assert k({"kategorie": "medien", "konto": "Freizeit/Buecher & Zeitungen"}) == "bildung"
    assert k({"kategorie": "gesundheit", "konto": "Gesundheit/Apotheke"}) == "apotheke"
    # die Kategorie im Konto geht vor (ein Artikel, den du als Bekleidung führst)
    assert k({"kategorie": "sonstiges", "konto": "Lifestyle/Bekleidung"}) == "kleidung"
    # ohne passende Kategorie für Personen: nach der Kategorie in peBs Einkäufe, sonst Sonstiges
    assert k({"kategorie": "buero", "konto": "Wohnen/Bueroartikel"}) == "bildung"
    assert k({"kategorie": "putzen", "konto": "Drogerie/Putzmittel"}) == "sonstiges"
    assert k({"kategorie": "sonstiges", "konto": ""}) == "sonstiges"
    # Lebensmittel für eine Person: eigene Kategorie, aber keine Buchung kommt von selbst dorthin
    assert logik.KAT["lebensmittel"]["arten"] == ["person"] and not logik.KAT["lebensmittel"]["konto"]
    assert logik.person_kategorie_buchung({"kat_konto": "Lebensmittel/Supermarkt", "text": "Supermarkt"}) is None


def test_artikel_zaehlen_bei_der_person():
    sp = _sp()
    p = _rechnen(sp)
    mia, ben, anna = _gid(sp, "Mia"), _gid(sp, "Ben"), _gid(sp, "Anna")
    a = p["einkauf:d701:mia:shopping"]
    assert a["gruppe"] == mia and a["kategorie"] == "shopping" and a["von"] == "einkauf" and a["betrag"] == 10.0
    assert a["status"] == "zugeordnet" and a["titel"] == "Baumarkt Muster" and a["unter"] == "Spielfigur Muster"
    assert a["artikel"] == [{"name": "Spielfigur Muster", "betrag": 10.0}] and a["dok"] == "d701"
    socken = p["einkauf:p704:ben:kleidung"]
    assert socken["gruppe"] == ben and socken["betrag"] == 25.0 and socken["paperless_id"] == 704
    # ohne Gruppe für die Person: nicht gezählt – die Artikel bleiben im Bon
    assert p["einkauf:p704:opa_muster:lebensmittel"]["status"] == "ignoriert"
    # je Kategorie ein Posten (Annas Handcreme und Grußkarte)
    assert p["einkauf:d702:anna:koerperpflege"]["betrag"] == 6.0
    assert p["einkauf:d702:anna:sonstiges"]["gruppe"] == anna


def test_jeder_kassenzettel_zaehlt_einmal():
    sp = _sp()
    p = _rechnen(sp)
    # A: der Beleg zählt beim Haus ohne Mias Spielfigur; die Teile der Buchung sind dieselbe Zahlung
    beleg = p["dok:d701"]
    assert beleg["gruppe"] == _gid(sp, "Haus") and beleg["status"] == "zugeordnet" and beleg["betrag"] == 40.0
    assert beleg["einkauf_abzug"] == {"betrag": 10.0, "vorher": 50.0, "personen": ["Mia"], "bon": "d701"}
    assert p["konto:u701:t1"]["status"] == "doppelt" and p["konto:u701:t3"]["status"] == "doppelt"
    assert "Kassenbon Baumarkt Muster" in p["konto:u701:t1"]["grund"]
    # B: Beleg ohne Gruppe – der Drogerie-Teil von Annas Karte zählt bei ihr, ohne Handcreme und Grußkarte
    assert p["dok:d702"]["status"] == "ignoriert"
    teil = p["konto:u702:t2"]
    assert teil["gruppe"] == _gid(sp, "Anna") and teil["von"] == "konto_person"
    assert teil["betrag"] == 2.0 and teil["einkauf_abzug"]["betrag"] == 8.0
    assert p["konto:u702:t1"]["status"] == "ignoriert"  # Lebensmittel von der eigenen Karte: wie bisher draußen
    # C: alles für Mia – der Beleg geht ganz in ihren Artikeln auf, die Buchung ist dieselbe Zahlung
    assert p["dok:d703"]["status"] == "einkauf" and "Mia" in p["dok:d703"]["grund"]
    assert p["konto:u703"]["status"] == "doppelt"
    # E: Beleg über Paperless gefunden
    assert p["dok:d705"]["status"] == "einkauf"
    summen = _summen(sp, p)
    assert summen["Haus"] == 40.0
    assert summen["Mia"] == 30.0  # Spielfigur 10 + Drogerie 20 (nicht 20 + 15 + 20)
    assert summen["Anna"] == 10.0  # 2 + 6 + 2 = der Drogerie-Teil ihrer Karte
    assert summen["Ben"] == 55.0  # Socken 25 + Mütze 30


def test_kein_falsches_paar_mit_buchungen_eines_bons():
    """Ein Teil einer Buchung mit zufällig gleichem Betrag gehört nicht zu einem anderen Beleg."""
    sp = _sp()
    p = _rechnen(sp)
    assert "u702:t1" not in (p["dok:d703"].get("buchungen") or [])
    assert p["konto:u702:t1"]["status"] == "ignoriert"


def test_buchung_ohne_beleg_anteilig():
    """Ohne Beleg im Assistenten: die ganze Buchung anteilig wie die Kartenzahlung (5 € per Gutschein)."""
    sp = _sp()
    q = _quellen()
    q["dokumente"] = [d for d in q["dokumente"] if d["id"] != "d703"]
    p = _rechnen(sp, q)
    k = p["konto:u703"]
    # 15 € Karte von 20 € Einkauf: drei Viertel der Artikel stecken in der Buchung – das sind alle Artikel
    assert k["status"] == "einkauf" and k["einkauf_abzug"]["betrag"] == 15.0
    assert _summen(sp, p)["Mia"] == 30.0


def test_von_hand_und_ausgeschlossen():
    sp = _sp()
    key = "einkauf:d701:mia:shopping"
    # einer anderen Gruppe zugeordnet: zählt dort – der Beleg bleibt ohne die Artikel
    assert logik.zuordnung_setzen(sp, [key], gruppe="Ben")["ok"]
    p = _rechnen(sp)
    assert p[key]["gruppe"] == _gid(sp, "Ben") and p[key]["kategorie"] == "shopping" and p[key]["von"] == "hand"
    assert p["dok:d701"]["betrag"] == 40.0 and p["dok:d701"]["einkauf_abzug"]["personen"] == ["Ben"]
    # „Zählt nicht mit“: die Artikel zählen nirgends
    assert logik.zuordnung_setzen(sp, [key], aus=True)["ok"]
    p = _rechnen(sp)
    assert p[key]["status"] == "aus" and p["dok:d701"]["betrag"] == 40.0
    assert _summen(sp, p)["Mia"] == 20.0  # nur noch die Drogerie
    # Zuordnungen mit dem neuen Schlüssel überstehen das Speichern
    assert key in logik.speicher_sauber(copy.deepcopy(sp), HEUTE)["zuordnungen"]


def test_teilweise_von_claude_und_offen():
    sp = _sp()
    q = _quellen()
    # Claude nimmt nur 12 € des Baumarkt-Bons fürs Haus: die Spielfigur steckt nicht darin
    q["dokumente"][0]["kosten"] = {"gruppe": "Haus", "kategorie": "garten", "betrag": 12.0}
    p = _rechnen(sp, q)
    assert p["dok:d701"]["betrag"] == 12.0 and "einkauf_abzug" not in p["dok:d701"]
    # Beleg noch offen (Claude schlägt eine Gruppe vor, die es nicht gibt): gekürzt, Buchungsteile zählen selbst –
    # die Spielfigur steckt im Teil „Geschenke“, nicht im Teil fürs Haus
    q = _quellen()
    q["dokumente"][0].update(titel="Kassenbon Muster Markt", absender="Muster Markt",
                             kosten={"gruppe": "Werkstatt Muster", "kategorie": "garten"})
    p = _rechnen(sp, q)
    assert p["dok:d701"]["status"] == "offen" and p["dok:d701"]["betrag"] == 40.0
    assert p["konto:u701:t1"]["status"] == "zugeordnet" and p["konto:u701:t1"]["betrag"] == 35.0
    assert "einkauf_abzug" not in p["konto:u701:t1"] and "einkauf_abzug" not in p["konto:u701:t3"]
    det = logik.entscheidungen(list(p.values()), sp)["eintraege"]
    zeile = next(e for e in det if e["id"] == "dok:d701")["details"][0]
    assert ["Kassenzettel", "ohne 10,00 € Artikel für Mia – die zählen dort"] in zeile["angaben"]


def test_beleg_fuer_eine_person_zaehlt_nur_ihre_artikel():
    """Sagt der Assistent „für Mia“, kennt peBs Einkäufe aber die Artikel, zählen bei Mia nur die Artikel für sie."""
    sp = _sp()
    q = {"konto": [], "fahrtenbuch": {},
         "dokumente": [_dok("d706", "Kassenbon Drogerie Muster", "2026-12-06", 20.0,
                            kosten={"gruppe": "Mia", "kategorie": "koerperpflege"}, person="Mia", person_von="claude"),
                       _dok("d707", "Kassenbon Spielwaren Muster", "2026-12-07", 15.0, person="Ben",
                            person_von="claude")],
         "einkaeufe": [
             # Duschgel für Mia, der Rest für alle
             _bon("d706", "2026-12-06", 20.0, 20.0, "", [("Drogerie/Koerperpflege", 20.0)],
                  [("Mia", [_t("drogerie", "Drogerie/Koerperpflege", ("Duschgel Muster", 8.0))])], dok="d706"),
             # gelesen, aber kein Artikel nur für eine Person
             _bon("d707", "2026-12-07", 15.0, 15.0, "", [("Freizeit/Sonstige Freizeitausgaben", 15.0)], [],
                  dok="d707")]}
    p = _rechnen(sp, q)
    assert p["dok:d706"]["status"] == "einkauf" and "der Rest ist für alle" in p["dok:d706"]["grund"]
    assert p["dok:d707"]["status"] == "einkauf" and "kein Artikel" in p["dok:d707"]["grund"]
    summen = _summen(sp, p)
    assert summen["Mia"] == 8.0 and "Ben" not in summen
    z = logik.zuordnungen_fuer_dokumente(list(p.values()), sp, ["d707"])
    assert z["d707"]["gruppe_name"] == "für alle"
    # von Hand der Person zugeordnet: der Beleg zählt dort weiter – ohne die Artikel, die einzeln zählen
    assert logik.zuordnung_setzen(sp, ["dok:d706"], gruppe="Mia")["ok"]
    p = _rechnen(sp, q)
    assert p["dok:d706"]["status"] == "zugeordnet" and p["dok:d706"]["betrag"] == 12.0
    assert _summen(sp, p)["Mia"] == 20.0
    # ohne Kassenzettel in peBs Einkäufe bleibt alles wie bisher
    q["einkaeufe"] = []
    p = _rechnen(_sp(), q)
    assert p["dok:d707"]["status"] == "zugeordnet" and p["dok:d707"]["betrag"] == 15.0


def test_chip_im_assistenten():
    sp = _sp()
    p = _rechnen(sp)
    z = logik.zuordnungen_fuer_dokumente(list(p.values()), sp, ["d701", "d703"])
    assert z["d703"]["status"] == "einkauf" and z["d703"]["gruppe_name"] == "Mia" and z["d703"]["betrag"] == 20.0
    assert z["d701"]["status"] == "zugeordnet" and z["d701"]["betrag"] == 40.0


def test_teile_gehoeren_zum_beleg_ihrer_buchung():
    """Der Assistent hat einen Beleg mit der ganzen Buchung verbunden – ihre Teile zählen nicht daneben."""
    sp = _sp()
    q = {"konto": [_buchung("u801", "Giro Anna Ben", "2026-12-08", -80.0, "MUSTER MARKT", "Wohnen/Haus & Garten",
                            bon={"id": "d801", "dok": "d801", "teile": [{"kategorie": "Wohnen/Haus & Garten",
                                                                         "betrag": -60.0}]}),
                   _buchung("u801:t1", "Giro Anna Ben", "2026-12-08", -60.0, "MUSTER MARKT", "Wohnen/Haus & Garten",
                            teil=("u801", 1, 2, "d801"))],
         "dokumente": [_dok("d900", "Rechnung Gartenmöbel Muster", "2026-12-08", 80.0, buchungen=["u801"],
                            kosten={"gruppe": "Haus", "kategorie": "garten"})],
         "fahrtenbuch": {}, "einkaeufe": []}
    p = _rechnen(sp, q)
    assert p["dok:d900"]["betrag"] == 80.0 and set(p["dok:d900"]["buchungen"]) == {"u801"}
    assert "konto:u801" not in p and "konto:u801:t1" not in p
    # die aufgeteilte ganze Buchung allein (ohne Beleg) zählt nicht neben ihren Teilen
    q["dokumente"] = []
    p = _rechnen(sp, q)
    assert "konto:u801" not in p and p["konto:u801:t1"]["betrag"] == 60.0


def test_einkaeufe_im_ablauf() -> None:
    async def ablauf() -> None:
        hass = ha_attrappe.FakeHass()
        conftest.dienste_anmelden(hass)
        for eid, name in (("person.anna", "Anna"), ("person.ben", "Ben"), ("person.mia", "Mia")):
            hass.states.setzen(eid, "home", {"friendly_name": name})
        hass.services.async_register("pebs_einkaeufe", "personen", lambda call: {
            "ok": True, "bons": [b for b in copy.deepcopy(BONS) if b["datum"] >= (call.data.get("ab") or "")]})
        assert await paket.async_setup(hass, {})
        entry = ha_attrappe.ConfigEntry(hass)
        hass.config_entries.eintraege[DOMAIN] = [entry]
        assert await paket.async_setup_entry(hass, entry)
        kern = entry.runtime_data
        erg = await hass.services.async_call(DOMAIN, "aktualisieren", {}, blocking=True, return_response=True)
        assert erg["ok"], erg
        assert kern.stand["quellen"]["einkaeufe"] == {"da": True, "alt": False, "bons": len(BONS), "gelesen": len(BONS)}
        d = await hass.services.async_call(DOMAIN, "daten", {}, blocking=True, return_response=True)
        keys = {p["key"]: p for p in d["posten"]}
        socken = keys["einkauf:p704:ben:kleidung"]
        assert socken["quelle"] == "einkauf" and socken["bon"] == "p704" and socken["artikel"][0]["betrag"] == 25.0
        assert "einkauf:p704:opa_muster:lebensmittel" not in keys  # ohne Gruppe: nicht in der Liste
        # Lebensmittel für Personen kommen nie aus einer Buchung – nicht unter „Was von diesen Konten zählt“
        kat = {k["id"]: k for k in d["kategorien"]}
        assert kat["lebensmittel"]["aus_konto"] is False and kat["zahnarzt"]["aus_konto"] is True
        # Neues in peBs Einkäufe: nur diese Quelle neu lesen
        hass.services.aufrufe.clear()
        ha_attrappe.async_dispatcher_send(hass, "pebs_einkaeufe_neu")
        assert "ek" in kern._nachlauf
        _verzoegerung, aktion = hass.geplant[-1]
        await aktion()
        dienste = {a[1] for a in hass.services.aufrufe}
        assert "personen" in dienste and "kosten_belege" not in dienste
        await paket.async_unload_entry(hass, entry)

    asyncio.run(ablauf())


def test_einkaeufe_zu_alt() -> None:
    async def ablauf() -> None:
        hass = ha_attrappe.FakeHass()
        conftest.dienste_anmelden(hass)
        hass.services.async_register("pebs_einkaeufe", "daten", lambda call: {"ok": True})
        assert await paket.async_setup(hass, {})
        entry = ha_attrappe.ConfigEntry(hass)
        hass.config_entries.eintraege[DOMAIN] = [entry]
        assert await paket.async_setup_entry(hass, entry)
        await hass.services.async_call(DOMAIN, "aktualisieren", {}, blocking=True, return_response=True)
        assert entry.runtime_data.stand["quellen"]["einkaeufe"] == {"da": True, "alt": True, "bons": 0, "gelesen": 0}
        await paket.async_unload_entry(hass, entry)

    asyncio.run(ablauf())
