"""Logik ohne Home Assistant: Posten bauen, zuordnen, entscheiden, auswerten."""

from __future__ import annotations

from datetime import date

import pytest
from conftest import quellen_beispiel

from custom_components.pebs_kostenaufstellung import logik

HEUTE = date(2026, 12, 17)


def _speicher() -> dict:
    sp = logik.speicher_leer(HEUTE)
    sp["gruppen"] = logik.gruppen_start({"e": "Stromer", "v": "Benziner"})
    sp["gestartet"] = True
    return sp


def _rechnen(sp: dict, q: dict | None = None) -> dict[str, dict]:
    q = q or quellen_beispiel()
    posten = logik.posten_bauen(q, sp, HEUTE)
    logik.zuordnen(posten, sp, q["fahrtenbuch"]["seit"])
    logik.jahresbeitrag_erkennen(posten)
    return {p["key"]: p for p in posten}


def _gid(sp: dict, name: str) -> str:
    return next(g["id"] for g in sp["gruppen"] if g["name"] == name)


def test_normalisieren_und_zahlen():
    assert logik.norm("Kfz-Versicherung Müller") == "kfz-versicherung mueller"
    assert logik.kat_norm("Mobilität/Parken") == logik.kat_norm("Mobilitaet/Parken")
    assert logik.zahl("1.234,56 €") == 1234.56
    assert logik.zahl("48,77") == 48.77
    assert logik.zahl(None) is None
    assert logik.ganz("97.205") == 97205
    assert logik.datum_iso("17.12.2026") == "2026-12-17"
    assert logik.monate_zwischen("2026-11", "2027-02") == ["2026-11", "2026-12", "2027-01", "2027-02"]


def test_stichwoerter_am_wortanfang():
    assert logik._wort_passt("reifen", logik.norm("Reifen Muster GmbH"))
    assert not logik._wort_passt("garten", logik.norm("Kindergarten Musterdorf"))
    assert logik._wort_passt("*reifen", logik.norm("Winterreifen montiert"))
    assert logik.kategorie_aus_text("Rechnung Radwechsel", "fahrzeug") == "reifen"
    assert logik.kategorie_aus_text("Kraftfahrzeugsteuer MS-AB 12", "fahrzeug") == "kfz_steuer"
    assert logik.kategorie_finden("Reifen & Radwechsel") == "reifen"
    assert logik.kategorie_finden("Radwechsel", "fahrzeug") == "reifen"


def test_kennung_genau_auch_nach_umbenennen():
    """1.7.1: Gruppe und Kategorie über ihre Kennung finden – mit „_“, nach dem Umbenennen, bei „&“ und ähnlichen
    Namen. Vorher machte norm() aus „g_garage“ „g garage“ und es blieb nur der Name: nach dem Umbenennen kam
    „Bitte eine Gruppe wählen.“, bei „Bahn“ neben „Bus & Bahn“ sogar die falsche Gruppe."""
    sp = _speicher()
    for name in ("Bahn", "Bus & Bahn", "Garage"):
        assert logik.gruppe_aendern(sp, {"name": name, "art": "sonstiges"})["ok"]
    bus_bahn, garage = _gid(sp, "Bus & Bahn"), _gid(sp, "Garage")
    assert logik.gruppe_aendern(sp, {"id": garage, "name": "Stellplatz & Garage"})["ok"]  # Kennung bleibt
    for g in sp["gruppen"]:
        assert logik.gruppe_finden(g["id"], sp["gruppen"]) == g["id"], g["name"]
    assert logik.gruppe_finden("Bus & Bahn", sp["gruppen"]) == bus_bahn
    assert logik.gruppe_finden(f" {garage.upper()} ", sp["gruppen"]) == garage
    assert logik.gruppe_finden("", sp["gruppen"]) is None
    # mehrere markierte auf einmal in die umbenannte Gruppe, Kategorie je Posten automatisch
    erg = logik.zuordnung_setzen(sp, ["konto:b10", "konto:b4"], gruppe=garage, kategorie="")
    assert erg["ok"] and erg["gruppe"] == garage and erg["text"].startswith("2 Posten zu „Stellplatz & Garage“")
    assert sp["zuordnungen"]["konto:b10"]["gruppe"] == garage
    erg = logik.eintrag_aendern(sp, {"gruppe": bus_bahn, "was": "Monatskarte", "betrag": 49}, HEUTE)
    assert erg["ok"] and sp["eintraege"][-1]["gruppe"] == bus_bahn
    # jede Kategorie über ihre Kennung – für jede Art, zu der sie gehört, und ohne Art
    for k in logik.KATEGORIEN:
        for art in [*k["arten"], None]:
            assert logik.kategorie_finden(k["id"], art) == k["id"], (k["id"], art)


def test_startgruppen_aus_dem_fahrtenbuch():
    sp = _speicher()
    namen = [(g["name"], g["art"], g["fahrtenbuch"]) for g in sp["gruppen"]]
    assert namen == [("Benziner", "fahrzeug", "v"), ("Stromer", "fahrzeug", "e"), ("Haus", "haus", "")]
    assert logik.gruppen_start(None)[0]["name"] == "Haus"


def test_zuordnung_aus_allen_quellen():
    sp = _speicher()
    p = _rechnen(sp)
    benziner, stromer, haus = _gid(sp, "Benziner"), _gid(sp, "Stromer"), _gid(sp, "Haus")
    # Beleg mit Zahlung: einmal gezählt, von Claude zugeordnet, erledigte Aufgabe in der Chronik
    d1 = p["dok:d1"]
    assert (d1["gruppe"], d1["kategorie"], d1["von"], d1["betrag"]) == (benziner, "reifen", "claude", 48.9)
    assert d1["buchungen"] == ["b6"] and "konto:b6" not in p
    assert d1["aufgaben"][0]["text"] == "Radmuttern nachziehen"
    # Vertragsschreiben: nur Chronik (die Zahlungen kommen als Buchungen)
    assert p["dok:d2"]["betrag"] is None and p["dok:d2"]["betrag_info"] == 480.0
    assert p["dok:d2"]["status"] == "zugeordnet"
    # alter Beleg ohne Zuordnung durch Claude: Name der Gruppe im Titel (der Name ist auch Stichwort der Gruppe)
    assert (p["dok:d3"]["gruppe"], p["dok:d3"]["kategorie"], p["dok:d3"]["von"]) == (stromer, "werkstatt", "stichwort")
    # laut Claude keine Ausgabe einer Gruppe
    assert p["dok:d4"]["status"] == "ignoriert"
    # Fahrtenbuch: Tankungen und Ladekosten
    assert (p["tank:t1"]["gruppe"], p["tank:t1"]["kategorie"]) == (benziner, "benzin")
    assert p["tank:t1"]["paperless_id"] == "77"
    assert (p["laden:2026-12"]["gruppe"], p["laden:2026-12"]["betrag"]) == (stromer, 80.0)
    # Tanken laut Konto: vor dem Fahrtenbuch zum Verbrenner, danach zählt das Fahrtenbuch
    assert (p["konto:b4"]["gruppe"], p["konto:b4"]["kategorie"]) == (benziner, "benzin")
    assert p["konto:b5"]["status"] == "fahrtenbuch"
    # nur ein Haus: Handwerker-Buchung von selbst
    assert (p["konto:b8"]["gruppe"], p["konto:b8"]["kategorie"], p["konto:b8"]["von"]) == (haus, "instandhaltung", "einzig")
    # zwei Autos: Leasing, Kfz-Versicherung, Werkstatt, Kfz-Steuer, Parken → zur Entscheidung
    for k in ("konto:b1", "konto:b2", "konto:b3", "konto:b7", "konto:b9", "konto:b10"):
        assert p[k]["status"] == "offen", k
    assert p["konto:b9"]["vorschlag"]["kategorie"] == "kfz_steuer"


def test_stichwort_der_gruppe():
    sp = _speicher()
    benziner = _gid(sp, "Benziner")
    logik.gruppe_aendern(sp, {"id": benziner, "stichwoerter": "MS-AB 12"})
    p = _rechnen(sp)
    assert (p["konto:b9"]["gruppe"], p["konto:b9"]["kategorie"], p["konto:b9"]["von"]) == (benziner, "kfz_steuer",
                                                                                            "stichwort")


def test_entscheidungen_und_regeln():
    sp = _speicher()
    p = _rechnen(sp)
    stromer = _gid(sp, "Stromer")
    e = logik.entscheidungen(list(p.values()), sp, mit_verworfen=True)
    ids = [x["id"] for x in e["eintraege"]]
    assert "v:v_leasing" in ids and "konto:b1" not in ids and "konto:b2" not in ids  # Vertrag einmal
    leasing = next(x for x in e["eintraege"] if x["id"] == "v:v_leasing")
    assert "2 Zahlungen" in leasing["unter"]
    assert {f["key"] for f in leasing["felder"]} == {"gruppe", "kategorie"}
    assert next(f for f in leasing["felder"] if f["key"] == "gruppe")["typ"] == "auswahl"
    # Vertrag zuordnen → Regel für alle Zahlungen
    erg = logik.entscheiden(sp, list(p.values()), "v:v_leasing", "zuordnen", {"gruppe": "Stromer", "kategorie": "leasing"})
    assert erg["ok"], erg
    p = _rechnen(sp)
    assert all((p[k]["gruppe"], p[k]["kategorie"], p[k]["von"]) == (stromer, "leasing", "regel")
               for k in ("konto:b1", "konto:b2"))
    # Einzelposten ausschließen und wiederherstellen
    assert logik.entscheiden(sp, list(p.values()), "konto:b10", "aus", {})["ok"]
    p = _rechnen(sp)
    assert p["konto:b10"]["status"] == "aus"
    weg = logik.entscheidungen(list(p.values()), sp, mit_verworfen=True)["verworfen"]
    assert any(x["id"] == "konto:b10" for x in weg) and any(x.get("art") == "regel" for x in weg)
    assert logik.entscheiden(sp, list(p.values()), "konto:b10", "wiederherstellen", {})["ok"]
    assert _rechnen(sp)["konto:b10"]["status"] == "offen"
    # Name als Regel („künftig alles von …“)
    erg = logik.entscheiden(sp, list(p.values()), "konto:b7", "zuordnen", {"gruppe": "Benziner", "regel": True})
    assert erg["ok"] and "Autohaus Beispiel" in erg["text"]
    p = _rechnen(sp)
    assert p["konto:b7"]["von"] == "regel" and p["konto:b7"]["kategorie"] == "werkstatt"
    # Regel löschen über „Verworfen“
    rid = next(r["id"] for r in sp["regeln"] if r["art"] == "name")
    assert logik.entscheiden(sp, list(p.values()), f"regel:{rid}", "regel_loeschen", {})["ok"]
    assert _rechnen(sp)["konto:b7"]["status"] == "offen"


def test_hand_geht_vor_und_zuruecksetzen():
    sp = _speicher()
    haus = _gid(sp, "Haus")
    assert logik.zuordnung_setzen(sp, ["dok:d1"], gruppe="Haus", kategorie="Handwerker")["ok"]
    p = _rechnen(sp)
    assert (p["dok:d1"]["gruppe"], p["dok:d1"]["kategorie"], p["dok:d1"]["von"]) == (haus, "handwerker", "hand")
    assert logik.zuordnung_setzen(sp, ["dok:d1"], zurueck=True)["ok"]
    assert _rechnen(sp)["dok:d1"]["von"] == "claude"
    assert not logik.zuordnung_setzen(sp, ["dok:d1"], gruppe="Gibtsnicht")["ok"]
    assert not logik.zuordnung_setzen(sp, ["dok:d1"], gruppe="Haus", kategorie="Quatsch")["ok"]


def test_beleg_und_buchung_ohne_abgleich_zaehlen_einmal():
    sp = _speicher()
    q = quellen_beispiel()
    q["dokumente"][0]["buchungen"] = []  # der Assistent hat die Zahlung (noch) nicht verbunden
    p = _rechnen(sp, q)
    assert p["dok:d1"]["buchungen"] == ["b6"] and "konto:b6" not in p
    # glatter Betrag ohne passenden Namen: nicht verbinden
    q = quellen_beispiel()
    q["dokumente"][2]["betrag"] = 230.0  # wie die Werkstatt-Buchung b7 – aber im September, und Absender passt
    q["dokumente"][2]["datum"] = "2026-06-12"
    p = _rechnen(sp, q)
    assert p["dok:d3"]["buchungen"] == ["b7"]
    q["dokumente"][2]["absender"] = "Ganz Anderer"
    p = _rechnen(sp, q)
    assert p["dok:d3"]["buchungen"] == [] and "konto:b7" in p


def test_jahresbeitrag_verteilen_und_auswerten():
    sp = _speicher()
    benziner, stromer = _gid(sp, "Benziner"), _gid(sp, "Stromer")
    p = _rechnen(sp)
    logik.entscheiden(sp, list(p.values()), "v:v_kfz1", "zuordnen", {"gruppe": "Benziner"})
    logik.entscheiden(sp, list(p.values()), "v:v_leasing", "zuordnen", {"gruppe": "Stromer"})
    p = _rechnen(sp)
    assert (p["konto:b3"]["kategorie"], p["konto:b3"]["jahr"]) == ("versicherung", True)
    assert len(logik.anteile(p["konto:b3"])) == 12 and logik.anteile(p["konto:b3"])[0] == ("2026-01", 40.0)
    s = logik.auswerten(list(p.values()), sp["gruppen"], quellen_beispiel()["fahrtenbuch"], HEUTE, "2025-01-01")
    b26 = s["gruppen"][benziner]["jahre"]["2026"]
    # Reifen 48,90 + Tanken 60 (Konto, vor dem Fahrtenbuch) + Tankungen 52,10 + 33,30 + Versicherung 480
    assert b26["summe"] == round(48.9 + 60 + 52.1 + 33.3 + 480, 2)
    assert b26["kategorien"]["versicherung"] == 480.0
    assert b26["monate_n"] == 12 and b26["oe_monat"] == round(b26["summe"] / 12, 2)
    assert s["gruppen"][benziner]["monate"]["2026-01"]["versicherung"] == 480.0
    assert s["gruppen"][benziner]["monate_verteilt"]["2026-06"]["versicherung"] == 40.0
    # Stromer: Leasing 2 × 299 + Laden 120,50 + 80 + Inspektion 199 – km aus dem Fahrtenbuch (Nov + Dez)
    s26 = s["gruppen"][stromer]["jahre"]["2026"]
    assert s26["summe"] == round(598 + 120.5 + 80 + 199, 2)
    # ab 1.16.0: km des ganzen Zeitraums – vor dem Fahrtenbuch mit dessen Schnitt hochgerechnet, also „geschätzt“
    assert s26["km_geschaetzt"] and s26["km"] > 3900
    assert s26["eur_km"] == pytest.approx(s26["summe"] / s26["km"], rel=0.001)
    assert s["gesamt"]["jahre"]["2026"]["kategorien"][stromer] == s26["summe"]
    assert "2026" in s["jahre"] and "2025" in s["jahre"]
    # Chronik zählt nicht mit, steht aber in der Zahl
    assert s["gruppen"][benziner]["chronik"] == 1


def test_kategorien_aus_dem_konto_mit_komma():
    """Namen aus peBs Kontoauszüge können Kommas enthalten – als Liste (Karte) und als Text bleiben sie ganz."""
    leasing = "Mobilitaet/KFZ Finanzierung, Leasing"
    assert logik.konto_liste([leasing, "Mobilität/Parken", "Mobilitaet/Parken", ""]) == [leasing, "Mobilität/Parken"]
    assert logik.konto_liste(f"{leasing}, Versicherungen/KFZ-Versicherung; Wohnen/Bauen / Renovieren") == [
        leasing, "Versicherungen/KFZ-Versicherung", "Wohnen/Bauen / Renovieren"]
    assert logik.konto_liste("Freizeit/Freizeit, Unterhaltung, Ausflug, Parks") == [
        "Freizeit/Freizeit, Unterhaltung, Ausflug, Parks"]
    assert len(logik.konto_liste([f"Haupt/Unter {i}" for i in range(40)])) == 20
    sp = _speicher()
    neu = logik.gruppe_aendern(sp, {"name": "Parkgebühren", "art": "sonstiges", "konto": ["Mobilität/Parken"]})
    assert neu["ok"] and neu["gruppe"]["konto"] == ["Mobilität/Parken"]
    stromer = _gid(sp, "Stromer")
    logik.gruppe_aendern(sp, {"id": stromer, "konto": [leasing]})
    assert next(g for g in sp["gruppen"] if g["id"] == stromer)["konto"] == [leasing]
    assert logik.kat_norm(leasing) in logik.konto_kategorien_gewuenscht(sp["gruppen"])
    p = _rechnen(sp)
    assert (p["konto:b10"]["gruppe"], p["konto:b10"]["von"]) == (neu["gruppe"]["id"], "konto")
    assert p["konto:b1"]["gruppe"] == stromer
    # gespeicherte Gruppen überstehen das Prüfen beim Laden
    assert logik.speicher_sauber(sp, HEUTE)["gruppen"][1]["konto"] == [leasing]


def test_eintraege_und_gruppen():
    sp = _speicher()
    erg = logik.eintrag_aendern(sp, {"gruppe": "Benziner", "kategorie": "Reifen", "was": "Radmuttern nachgezogen",
                                     "km": "81.650", "datum": "2026-12-18"}, HEUTE)
    assert erg["ok"] and erg["eintrag"]["betrag"] is None and erg["eintrag"]["km"] == 81650
    assert not logik.eintrag_aendern(sp, {"gruppe": "", "was": "x"}, HEUTE)["ok"]
    assert not logik.eintrag_aendern(sp, {"gruppe": "Haus"}, HEUTE)["ok"]  # weder was noch Betrag
    p = _rechnen(sp)
    hand = p[erg["key"]]
    assert hand["status"] == "zugeordnet" and hand["kategorie"] == "reifen"
    # Gruppe anlegen, doppelt, umbenennen, löschen (Zuordnungen gehen mit)
    neu = logik.gruppe_aendern(sp, {"name": "Rechtsstreit Nachbar", "art": "sonstiges"})
    assert neu["ok"] and neu["gruppe"]["id"] == "g_rechtsstreit_nachbar"
    assert not logik.gruppe_aendern(sp, {"name": "haus"})["ok"]
    logik.zuordnung_setzen(sp, ["konto:b7"], gruppe="Rechtsstreit Nachbar", kategorie="anwalt")
    assert logik.gruppe_aendern(sp, {"id": "g_rechtsstreit_nachbar", "loeschen": True})["ok"]
    assert "konto:b7" not in sp["zuordnungen"]
    # Speicher übersteht das Prüfen
    sauber = logik.speicher_sauber(sp, HEUTE)
    assert [g["id"] for g in sauber["gruppen"]] == [g["id"] for g in sp["gruppen"]]
    assert sauber["eintraege"][0]["was"] == "Radmuttern nachgezogen"


def test_fuer_den_assistenten():
    sp = _speicher()
    p = _rechnen(sp)
    g = logik.gruppen_fuer_claude(sp)
    assert [x["name"] for x in g["gruppen"]] == ["Benziner", "Stromer", "Haus"]
    assert any(k["id"] == "reifen" for k in g["kategorien"])
    z = logik.zuordnungen_fuer_dokumente(list(p.values()), sp)
    assert z["d1"]["gruppe_name"] == "Benziner" and z["d1"]["kategorie_name"] == "Reifen & Radwechsel"
    assert "d4" not in z  # ignoriert
    assert set(logik.zuordnungen_fuer_dokumente(list(p.values()), sp, ["d3"])) == {"d3"}


def test_ab_datum_und_kaputte_daten():
    sp = _speicher()
    sp["einstellungen"]["ab"] = "2026-07-01"
    p = _rechnen(sp)
    assert "konto:b3" not in p and "konto:b8" not in p and "konto:b4" in p
    q = quellen_beispiel()
    q["konto"].append({"id": "kaputt", "datum": "gestern", "betrag": "x"})
    q["dokumente"].append({"id": "dx", "titel": None})
    assert "konto:kaputt" not in _rechnen(sp, q)
    assert logik.speicher_sauber({"gruppen": [{"id": "!!"}], "regeln": "x"}, HEUTE)["gruppen"] == []


def test_gesamtkosten_je_fahrzeug_mit_gemeinsamen_autokosten():
    """Ab 1.15.0: gemeinsame Gruppen zählen zu gleichen Teilen bei jedem Fahrzeug mit, in der Summe nur einmal."""
    sp = _speicher()
    vorher = logik.auswerten([], sp["gruppen"], None, HEUTE, "2026-01-01")
    assert "anteil" not in vorher and len(vorher["aufteilung"]["fahrzeuge"]) == 2
    r = logik.gruppe_aendern(sp, {"name": "Autos gemeinsam", "art": "fahrzeug", "aufteilen": True})
    gid = r["gruppe"]["id"]
    assert logik.eintrag_aendern(sp, {"datum": "2026-12-01", "gruppe": gid, "kategorie": "parken", "betrag": 30.0,
                                      "was": "Maut"}, HEUTE)["ok"]
    posten = logik.posten_bauen(quellen_beispiel(), sp, HEUTE)
    logik.zuordnen(posten, sp, "2026-11-20")
    s = logik.auswerten(posten, sp["gruppen"], None, HEUTE, "2026-01-01")
    assert s["aufteilung"]["gruppen"] == [gid] and gid not in s["aufteilung"]["fahrzeuge"]
    j = s["anteil"]["jahre"]["2026"]
    assert j["summe"] == 15.0 and j["kategorien"] == {f"{gid}|parken": 15.0}
    assert s["anteil"]["monate"]["2026-12"] == {f"{gid}|parken": 15.0}
    assert s["gruppen"][gid]["jahre"]["2026"]["summe"] == 30.0
    assert s["gesamt"]["jahre"]["2026"]["summe"] == round(sum(
        x["jahre"]["2026"]["summe"] for x in s["gruppen"].values() if x["jahre"].get("2026")), 2)


def test_bezahlung_und_schalter_bleiben_gespeichert():
    sp = _speicher()
    auto = _gid(sp, "Benziner")
    assert logik.gruppe_aendern(sp, {"id": auto, "finanzierung": "abbezahlt", "aufteilen": True})["ok"]
    g = next(x for x in sp["gruppen"] if x["id"] == auto)
    assert g["finanzierung"] == "abbezahlt" and "aufteilen" not in g  # ein Auto im Fahrtenbuch wird nie aufgeteilt
    logik.vollkosten_setzen(sp, {"energie": False})
    neu = logik.speicher_sauber(sp, HEUTE)
    assert neu["einstellungen"]["vollkosten"] == {"energie": False, "allgemein": True}
    assert next(x for x in neu["gruppen"] if x["id"] == auto)["finanzierung"] == "abbezahlt"
    logik.gruppe_aendern(sp, {"id": auto, "finanzierung": ""})
    assert "finanzierung" not in next(x for x in sp["gruppen"] if x["id"] == auto)


def test_km_aus_staenden_genau_und_hochgerechnet():
    """Ab 1.16.0: km eines Zeitraums aus km-Ständen, dazwischen gleichmäßig, außerhalb mit dem Schnitt."""
    st = [(date(2025, 12, 31), 10000.0), (date(2026, 7, 1), 19100.0), (date(2026, 12, 17), 25000.0)]
    assert logik.km_zwischen(st, date(2026, 1, 1), HEUTE) == (15000.0, False)
    km, ca = logik.km_zwischen(st, date(2026, 1, 1), date(2026, 7, 1))
    assert (km, ca) == (9100.0, False)
    kurz = [(date(2026, 11, 17), 1000.0), (date(2026, 12, 17), 2200.0)]  # 40 km am Tag
    assert logik.km_zwischen(kurz, date(2026, 1, 1), HEUTE) == (351 * 40.0, True)


def test_km_staende_quellen():
    sp = _speicher()
    v = next(g for g in sp["gruppen"] if g["name"] == "Benziner")
    e = next(g for g in sp["gruppen"] if g["name"] == "Stromer")
    fb = quellen_beispiel()["fahrtenbuch"]
    beleg = {"quelle": "dok", "gruppe": v["id"], "datum": "2026-02-01", "km": 123}  # oft eine Kundennummer – zählt nicht
    hand = {"quelle": "hand", "gruppe": v["id"], "datum": "2026-01-01", "km": 70000}
    st = logik.km_staende(v, [beleg, hand], fb, None, HEUTE)
    assert st == [(date(2026, 1, 1), 70000.0), (date(2026, 11, 23), 81000.0), (date(2026, 12, 2), 81420.0)]
    assert logik.km_staende(v, [], fb, None, HEUTE) == []  # nur 9 Tage auseinander – zu wenig
    # Tacho-Sensor geht vor den Monats-km; ein Ausreißer nach unten fällt weg
    sensor = [["2026-01-31", 5000], ["2026-06-30", 3], ["2026-12-17", 9000]]
    assert logik.km_staende(e, [], fb, sensor, HEUTE) == [(date(2026, 1, 31), 5000.0), (date(2026, 12, 17), 9000.0)]
    assert logik.km_staende(e, [], fb, None, HEUTE)[-1] == (HEUTE, 3900.0)
    r = logik.gruppe_aendern(sp, {"id": e["id"], "km_sensor": "sensor.tacho"})
    assert r["gruppe"]["km_sensor"] == "sensor.tacho"
    assert "km_sensor" not in logik.gruppe_aendern(sp, {"id": e["id"], "km_sensor": "kein Sensor"})["gruppe"]


def test_beitraege_nach_zeitraum():
    """Ab 1.17.0: Zeitraum aus dem Buchungstext, dem Abstand der Zahlungen oder dem Beleg."""
    assert logik.zeitraum_aus_text("fuer die Z eit vom 20.03.2025 bis zum 19.03.20 26 Kassenzeichen K1") == {
        "von": "2025-03", "bis": "2026-02"}
    assert logik.zeitraum_aus_text("BEITRAG: 01.05.26-30.04.27") == {"von": "2026-05", "bis": "2027-04"}
    assert logik.zeitraum_aus_text("BTR. 07/26") is None
    assert logik._zeitraum({"von": "2026-08-28", "bis": "2027-08-28"}) == {"von": "2026-08", "bis": "2027-07"}
    assert logik._zeitraum({"von": "2026-01-01", "bis": "2026-12-31"}) == {"von": "2026-01", "bis": "2026-12"}

    def b(key, tag, betrag, **mehr):
        return {"key": key, "quelle": "konto", "status": "zugeordnet", "gruppe": "g", "kategorie": "versicherung",
                "datum": tag, "bezahlt": tag, "betrag": betrag, "text": "Beitrag", "vertrag": "v1", **mehr}

    # halbjährlich: der Beleg nennt das ganze Jahr und trägt das Datum der Rechnung im Vorjahr
    dok = b("d", "2025-10-01", 300.0, quelle="dok", bezahlt="2026-01-02", zeitraum={"von": "2026-01", "bis": "2026-12"})
    posten = [dok, b("k", "2026-07-01", 300.0), b("alt", "2025-07-01", 280.0)]
    logik.jahresbeitrag_erkennen(posten)
    assert dok["zeitraum"] == {"von": "2026-01", "bis": "2026-06"}
    assert posten[1]["zeitraum"] == {"von": "2026-07", "bis": "2026-12"}
    s = logik.auswerten(posten, [{"id": "g", "art": "fahrzeug"}], None, date(2026, 12, 29), "2025-01-01")
    j = s["gruppen"]["g"]["jahre"]["2026"]
    assert (j["summe"], j["summe_v"], j["kategorien_v"]) == (300.0, 600.0, {"versicherung": 600.0})


def test_prognose_gesamtsumme():
    """Ab 1.20.0: Summe fürs Auto selbst, km und Dauer – fest eingetragen oder aus Sensoren, Wert mit Verlauf."""
    sp = _speicher()
    v = next(g for g in sp["gruppen"] if g["name"] == "Benziner")
    e = next(g for g in sp["gruppen"] if g["name"] == "Stromer")
    r = logik.gruppe_aendern(sp, {"id": v["id"], "gesamt_eur": "20.000", "gesamt_von": "01.01.2020", "restwert": "9.000",
                                  "restwert_am": "2025-12-20"})["gruppe"]
    assert (r["gesamt_eur"], r["gesamt_von"], r["restwerte"]) == (20000.0, "2020-01-01", [["2025-12-20", 9000.0]])
    # gleicher Wert: kein neuer Eintrag; anderer Wert: Verlauf; andere Änderungen lassen alles stehen
    logik.gruppe_aendern(sp, {"id": v["id"], "restwert": "9000", "restwert_am": "2026-01-01"})
    logik.gruppe_aendern(sp, {"id": v["id"], "restwert": "8000", "restwert_am": "2026-12-01"})
    r = logik.gruppe_aendern(sp, {"id": v["id"], "notiz": "x"})["gruppe"]
    assert r["restwerte"] == [["2025-12-20", 9000.0], ["2026-12-01", 8000.0]] and r["gesamt_eur"] == 20000.0
    logik.gruppe_aendern(sp, {"id": e["id"], "finanzierung": "leasing", "gesamt_eur": "sensor.summe",
                              "gesamt_km": "sensor.km", "gesamt_von": "2024-09-01", "gesamt_bis": "sensor.ende",
                              "restwert": "5000", "restwert_am": "2026-12-01"})
    assert logik.prognose_sensoren(sp["gruppen"]) == ["sensor.summe", "sensor.km", "sensor.ende"]
    stat = {"gruppen": {v["id"]: {"km_stand": 81420, "km_bis": "2026-12-02"}}}
    p = logik.prognose(sp["gruppen"], stat, {"sensor.summe": "24000.5", "sensor.km": "150000", "sensor.ende": "2028-09-01"},
                       HEUTE)
    assert (p[v["id"]]["eur"], p[v["id"]]["km"], p[v["id"]]["restwert"]) == (20000.0, 81420, 8000.0)
    assert p[v["id"]]["bis_heute"] and p[v["id"]]["bis"] == HEUTE.isoformat()
    assert (p[e["id"]]["eur"], p[e["id"]]["km"], p[e["id"]]["monate"]) == (24000.5, 150000.0, 48.0)
    assert "restwert" not in p[e["id"]]  # Leasing: das Auto geht zurück
    # Sensor nicht da: keine Prognose statt falscher Zahlen; leerer Wert löscht den Verlauf
    assert e["id"] not in logik.prognose(sp["gruppen"], stat, {}, HEUTE)
    assert "restwerte" not in logik.gruppe_aendern(sp, {"id": v["id"], "restwert": ""})["gruppe"]
