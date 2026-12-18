"""Ab 1.1.0: Kennzeichen, Kategorie aus dem Text bei Sammel-Kategorien, kurze Namen, Standard je Kategorie,
„Zu entscheiden“ je Empfänger mit einem Knopf je Fahrzeug. Alles mit erfundenen Daten (Musterstadt)."""

from __future__ import annotations

import copy
from datetime import date

from conftest import BUCHUNGEN, _b, quellen_beispiel

from custom_components.pebs_kostenaufstellung import logik

HEUTE = date(2026, 12, 17)


def _sp(gruppen: list[dict] | None = None) -> dict:
    sp = logik.speicher_leer(HEUTE)
    sp["gruppen"] = gruppen or logik.gruppen_start({"v": "Benziner", "e": "Stromer"})
    return sp


def _rechnen(sp: dict, konto: list[dict], dokumente: list[dict] | None = None, fb_seit: str = "2026-11-20") -> dict:
    q = quellen_beispiel()
    q["konto"] = konto
    q["dokumente"] = dokumente or []
    q["fahrtenbuch"]["tankungen"] = []
    q["fahrtenbuch"]["monate"] = []
    posten = logik.posten_bauen(q, sp, HEUTE)
    logik.zuordnen(posten, sp, fb_seit)
    return {p["key"]: p for p in posten}


def test_kennzeichen_in_jeder_schreibweise():
    assert logik.kennzeichen("Kfz-Versicherung 4711 MS-AB 1 23 Beitrag 01/27") == ["MS-AB 123"]
    assert logik.kennzeichen("Kfz-Steuer fuer MS AB 123 fuer die Zeit") == ["MS-AB 123"]
    assert logik.kennzeichen("Rechnung 12 vom 01.02.2026 um 16:54 Uhr") == []
    t = logik.norm("Kfz-Steuer fuer MS AB 123 fuer die Zeit")
    assert logik._wort_passt("MS-AB 123", t)
    assert logik._wort_passt("msab123", t)
    assert not logik._wort_passt("MS-AB 1234", t)
    assert not logik._wort_passt("MS-AB 12", t)  # nicht der Anfang eines längeren Kennzeichens


def test_kategorie_aus_dem_text_bei_auto_sammelkategorie():
    konto = [
        _b("p1", "2026-10-01", -3.5, "Parkhaus Musterstadt", "Mobilitaet/Auto"),
        _b("p2", "2026-10-02", -8.0, "Stadtwerke Musterstadt", "Mobilitaet/Auto", "Parkgaragengesellschaft Muster"),
        _b("p3", "2026-10-03", -99.0, "Automobilclub Muster e.V.", "Mobilitaet/Auto", "Beitrag 2027"),
        _b("p4", "2026-10-04", 80.0, "Automobilclub Muster e.V.", "Mobilitaet/Auto", "THG Bonus 2026"),
        _b("p5", "2026-10-05", -25.0, "Zentrale Bussgeldstelle", "Mobilitaet/Auto", "Az 4711"),
        _b("p6", "2026-10-06", -12.0, "Muster Galerie", "Mobilitaet/Auto", "Kartenzahlung"),
        _b("p7", "2026-10-07", -7.0, "Muster Autoroutes", "Mobilitaet/Auto", "Peage A4"),
    ]
    sp = _sp()
    p = _rechnen(sp, konto)
    kat = {k[6:]: (x.get("vorschlag") or {}).get("kategorie") for k, x in p.items()}
    assert kat == {"p1": "parken", "p2": "parken", "p3": "club", "p4": "praemie", "p5": "bussgeld",
                   "p6": "sonstiges", "p7": "parken"}
    # alle sind Auto-Kosten mit zwei Autos zur Wahl – noch offen, mit beiden Autos als Knöpfen
    assert {x["status"] for x in p.values()} == {"offen"}
    assert all(x["vorschlag"]["gruppen"] == ["g_benziner", "g_stromer"] for x in p.values())


def test_kurzer_name_der_gruppe_im_vertrag():
    gruppen = logik.gruppen_start({"v": "Benziner"})
    gruppen.insert(0, logik.gruppe_neu({"name": "ZK", "art": "fahrzeug", "fahrtenbuch": "e"}, set()))
    sp = _sp(gruppen)
    konto = [_b("l1", "2026-11-01", -299.0, "Muster Bank", "Mobilitaet/KFZ Finanzierung, Leasing", "Rate 11",
                "v_l", "Leasing ZK Muster"),
             # „zk“ in einem Wort zählt nicht, und Haus-Buchungen schauen nicht nach Fahrzeugnamen
             _b("l2", "2026-11-02", -299.0, "Muster Bank", "Mobilitaet/KFZ Finanzierung, Leasing", "Rate 11 ZKM",
                "v_l2", "Muster Finanzierung")]
    p = _rechnen(sp, konto)
    assert (p["konto:l1"]["gruppe"], p["konto:l1"]["von"], p["konto:l1"]["kategorie"]) == ("g_zk", "name", "leasing")
    assert p["konto:l2"]["status"] == "offen"


def test_zu_entscheiden_je_empfaenger_mit_knopf_je_fahrzeug():
    konto = [_b(f"p{i}", f"2026-10-0{i}", -4.0, "Parkhaus Musterstadt", "Mobilitaet/Auto") for i in range(1, 4)]
    konto.append(_b("x1", "2026-10-05", -12.0, "Muster Galerie", "Mobilitaet/Auto"))
    sp = _sp()
    posten = list(_rechnen(sp, konto).values())
    e = logik.entscheidungen(posten, sp)
    assert len(e["eintraege"]) == 2 and e["anzahl"] == 4
    buendel = next(x for x in e["eintraege"] if x["id"].startswith("n:"))
    assert buendel["betrag"] == 12.0 and "3 Zahlungen" in buendel["unter"]
    assert [a["key"] for a in buendel["aktionen"]][:2] == ["g:g_benziner", "g:g_stromer"]
    regel = next(f for f in buendel["felder"] if f["key"] == "regel")
    assert regel["wert"] is True
    assert any(f["key"] == "standard" for f in buendel["felder"])
    # ein Knopf: alles von diesem Parkhaus (auch künftig) zum Stromer
    erg = logik.entscheiden(sp, posten, buendel["id"], "g:g_stromer", {})
    assert erg["ok"], erg
    p = _rechnen(sp, konto)
    assert {p[f"konto:p{i}"]["gruppe"] for i in range(1, 4)} == {"g_stromer"}
    assert {p[f"konto:p{i}"]["kategorie"] for i in range(1, 4)} == {"parken"}
    assert p["konto:x1"]["status"] == "offen"
    # „Zählt nicht mit“ für einen Empfänger fragt nach (gilt auch künftig)
    einzel = next(x for x in logik.entscheidungen(list(p.values()), sp)["eintraege"])
    assert einzel["id"] == "konto:x1" and not any(a.get("frage") for a in einzel["aktionen"])
    assert next(a for a in buendel["aktionen"] if a["key"] == "aus")["frage"]


def test_kennzeichen_lernen_ueber_zu_entscheiden():
    konto = [
        _b("v1", "2026-01-02", -480.0, "Musterversicherung AG", "Versicherungen/KFZ-Versicherung",
           "Kfz-Versicherung 4711 MS-AB 1 23 Beitrag 2026", "v_kfz", "Musterversicherung Kfz 4711"),
        _b("s1", "2026-03-01", -120.0, "Hauptzollamt Musterstadt", "Finanzen/Steuern",
           "Kraftfahrzeugsteuer fuer MS AB 123"),
    ]
    sp = _sp()
    posten = list(_rechnen(sp, konto).values())
    assert {p["status"] for p in posten} == {"offen"}
    assert posten[0]["kennzeichen"] == ["MS-AB 123"]
    e = logik.entscheidungen(posten, sp)
    vertrag = next(x for x in e["eintraege"] if x["id"] == "v:v_kfz")
    feld = next(f for f in vertrag["felder"] if f["key"] == "kennzeichen")
    assert feld["wert"] is True and "MS-AB 123" in feld["name"]
    assert not any(f["key"] == "standard" for f in vertrag["felder"])  # Verträge haben keinen Standard
    erg = logik.entscheiden(sp, posten, "v:v_kfz", "g:g_benziner", {})
    assert erg["ok"] and "MS-AB 123" in erg["text"]
    assert "MS-AB 123" in sp["gruppen"][0]["stichwoerter"]
    p = _rechnen(sp, konto)
    assert (p["konto:v1"]["gruppe"], p["konto:v1"]["von"]) == ("g_benziner", "regel")
    # die Kfz-Steuer mit demselben Kennzeichen kommt jetzt von selbst
    assert (p["konto:s1"]["gruppe"], p["konto:s1"]["von"], p["konto:s1"]["kategorie"]) == \
        ("g_benziner", "stichwort", "kfz_steuer")
    # ein Kennzeichen, das schon eine Gruppe hat, wird nicht noch einmal angeboten
    assert logik._neues_kennzeichen(list(p.values()), sp) == ""


def test_kein_kennzeichen_aus_parkplatznamen():
    p = _rechnen(_sp(), [_b("k1", "2026-10-01", -2.0, "ZZB P6 Parkplatz Musterstadt", "Mobilitaet/Auto")])
    assert "kennzeichen" not in p["konto:k1"]


def test_standard_je_kategorie():
    konto = [_b("p1", "2026-10-01", -3.5, "Parkhaus Musterstadt", "Mobilitaet/Auto"),
             _b("w1", "2026-10-02", -9.0, "Waschanlage Muster", "Mobilitaet/Auto"),
             _b("v1", "2026-01-02", -480.0, "Musterversicherung AG", "Versicherungen/KFZ-Versicherung", "Beitrag")]
    sp = _sp()
    assert "Parken" in logik.standard_setzen(sp, "parken", "g_stromer")
    assert logik.standard_setzen(sp, "versicherung", "g_stromer") == ""  # Verträge: kein Standard
    p = _rechnen(sp, konto)
    assert (p["konto:p1"]["gruppe"], p["konto:p1"]["von"]) == ("g_stromer", "standard")
    assert p["konto:w1"]["status"] == "offen" and p["konto:v1"]["status"] == "offen"
    # über „Zu entscheiden“ mit dem Kästchen „Standard“
    w = next(x for x in logik.entscheidungen(list(p.values()), sp)["eintraege"] if x["id"] == "konto:w1")
    assert logik.entscheiden(sp, list(p.values()), w["id"], "zuordnen",
                             {"gruppe": "g_benziner", "standard": True})["ok"]
    assert sp["einstellungen"]["standard"] == {"parken": "g_stromer", "pflege": "g_benziner"}
    # gespeichert und geladen bleibt er; eine gelöschte Gruppe nimmt ihre Standards mit
    sp2 = logik.speicher_sauber(copy.deepcopy(sp), HEUTE)
    assert sp2["einstellungen"]["standard"] == sp["einstellungen"]["standard"]
    logik.gruppe_aendern(sp2, {"id": "g_stromer", "loeschen": True})
    assert sp2["einstellungen"]["standard"] == {"pflege": "g_benziner"}
    roh = copy.deepcopy(sp)
    roh["einstellungen"]["standard"] = {"parken": "g_gibtsnicht", "leasing": "g_benziner", "quatsch": "g_benziner"}
    assert logik.speicher_sauber(roh, HEUTE)["einstellungen"]["standard"] == {}


def test_parken_auch_in_eigener_gruppe_sonstiges():
    """1.8.0: Parken & Maut gibt es auch für eine Gruppe „Sonstiges“ (alles Parken gesammelt). Sie steht bei Parkzahlungen
    mit zur Wahl, kann Standard sein, und was dort landet, hat die Kategorie Parken & Maut statt Sonstiges. Sonst bleibt
    alles: Steuern wie bisher Haus oder Gruppe „Sonstiges“, Verträge nur die Fahrzeuge."""
    konto = [
        _b("p1", "2026-10-01", -3.5, "Parkhaus Musterstadt", "Mobilitaet/Auto"),
        _b("p2", "2026-10-02", -8.0, "Stadtwerke Musterstadt", "Mobilitaet/Auto", "Parkgaragengesellschaft Muster"),
        _b("p3", "2026-10-03", -4.0, "Parkhaus Musterdorf", "Mobilitaet/Parken"),
        _b("s1", "2026-11-16", -64.1, "Gemeinde Musterdorf", "Wohnen/Grundsteuer", "Grundsteuer 4/2026"),
        _b("v1", "2026-01-02", -480.0, "Musterversicherung AG", "Versicherungen/KFZ-Versicherung", "Beitrag"),
    ]
    sp = _sp()
    assert logik.gruppe_aendern(sp, {"name": "Parkkosten", "art": "sonstiges"})["ok"]
    gid = next(g["id"] for g in sp["gruppen"] if g["name"] == "Parkkosten")
    assert "parken" in [k["id"] for k in logik.kategorien_fuer("sonstiges")]
    p = _rechnen(sp, konto)
    for k in ("p1", "p2", "p3"):
        assert p[f"konto:{k}"]["status"] == "offen", k
        assert p[f"konto:{k}"]["vorschlag"]["gruppen"] == ["g_benziner", "g_stromer", gid], k
    assert p["konto:s1"]["vorschlag"]["gruppen"] == ["g_haus", gid]
    assert p["konto:v1"]["vorschlag"]["gruppen"] == ["g_benziner", "g_stromer"]
    # von Hand mit „je Posten automatisch“: Kategorie Parken & Maut
    assert logik.zuordnung_setzen(sp, ["konto:p1"], gruppe=gid, kategorie="")["ok"]
    p = _rechnen(sp, konto)
    assert (p["konto:p1"]["gruppe"], p["konto:p1"]["kategorie"]) == (gid, "parken")
    # als Standard: Parken ohne erkennbares Fahrzeug kommt von selbst dorthin – Steuern bleiben offen
    assert "Parkkosten" in logik.standard_setzen(sp, "parken", gid)
    p = _rechnen(sp, konto)
    for k in ("p2", "p3"):
        assert (p[f"konto:{k}"]["gruppe"], p[f"konto:{k}"]["kategorie"], p[f"konto:{k}"]["von"]) == \
            (gid, "parken", "standard"), k
    assert p["konto:s1"]["status"] == "offen" and p["konto:v1"]["status"] == "offen"


def test_parken_ein_auto_und_gruppe_sonstiges():
    """Nur ein Auto, dazu eine Gruppe „Sonstiges“: Parken geht nicht mehr von selbst zum Auto, beide stehen zur Wahl –
    oder der Standard entscheidet."""
    sp = _sp(logik.gruppen_start({"v": "Benziner"}))
    assert logik.gruppe_aendern(sp, {"name": "Parkkosten", "art": "sonstiges"})["ok"]
    gid = next(g["id"] for g in sp["gruppen"] if g["name"] == "Parkkosten")
    konto = [_b("p1", "2026-10-01", -3.5, "Parkhaus Musterstadt", "Mobilitaet/Auto")]
    p = _rechnen(sp, konto)
    assert p["konto:p1"]["status"] == "offen" and p["konto:p1"]["vorschlag"]["gruppen"] == ["g_benziner", gid]
    logik.standard_setzen(sp, "parken", "g_benziner")
    p = _rechnen(sp, konto)
    assert (p["konto:p1"]["gruppe"], p["konto:p1"]["von"]) == ("g_benziner", "standard")


def test_laden_beleg_seit_dem_fahrtenbuch_zaehlt_dort():
    dok = {"id": "d9", "titel": "Laderechnung November", "art": "Rechnung", "absender": "Muster Mobility",
           "datum": "2026-12-08", "betrag": 31.5, "richtung": "aus", "buchungen": []}
    alt = dict(dok, id="d8", datum="2026-10-08", titel="Laderechnung September")
    p = _rechnen(_sp(), [], [dok, alt])
    assert p["dok:d9"]["status"] == "fahrtenbuch"
    assert (p["dok:d8"]["status"], p["dok:d8"]["gruppe"], p["dok:d8"]["kategorie"]) == \
        ("zugeordnet", "g_stromer", "laden")


def test_bisherige_beispiele_bleiben():
    """Die Buchungen aus conftest: Werkstatt und Reifen aus dem Text, obwohl „Auto“ im Konto nichts mehr festlegt."""
    p = _rechnen(_sp(), copy.deepcopy(BUCHUNGEN))
    assert p["konto:b7"]["vorschlag"]["kategorie"] == "werkstatt"
    assert p["konto:b6"]["vorschlag"]["kategorie"] == "reifen"
    assert p["konto:b9"]["kennzeichen"] == ["MS-AB 12"]


def test_details_je_zahlung_mit_eigenen_knoepfen():
    """Ab 1.2.0: jeder Eintrag unter „Zu entscheiden“ bringt die einzelnen Zahlungen mit (Datum, Betrag, ganzer
    Verwendungszweck, Konto, Kategorie …), bei mehreren mit Knöpfen je Zahlung und Sprung in die Kontoauszüge."""
    konto = [_b(f"p{i}", f"2026-10-0{i}", -(3.0 + i), "Parkhaus Musterstadt", "Mobilitaet/Auto",
                f"PARKHAUS MUSTERSTADT/DE 0{i}.10.2026 Kartenzahlung " + "x" * 200) for i in range(1, 4)]
    konto[0]["bestellung"] = {"artikel": ["Eiskratzer Muster", "Scheibenreiniger"]}
    konto.append(_b("x1", "2026-10-05", -12.0, "Muster Galerie", "Mobilitaet/Auto", "Kartenzahlung"))
    sp = _sp()
    posten = list(_rechnen(sp, konto).values())
    e = logik.entscheidungen(posten, sp, konto_pfad="/dashboard-geld/konten")["eintraege"]
    buendel = next(x for x in e if x["id"].startswith("n:"))
    assert buendel["details_titel"] == "3 Zahlungen" and len(buendel["details"]) == 3
    assert [a["name"] for a in buendel["aktionen"]][:2] == ["Alle → Benziner", "Alle → Stromer"]
    z = buendel["details"][-1]  # die älteste Zahlung steht unten
    assert z["id"] == "konto:p1" and z["betrag"] == 4.0 and len(z["text"]) > 140
    assert ["Konto", "Girokonto"] in z["angaben"] and ["Gekauft", "Eiskratzer Muster · Scheibenreiniger"] in z["angaben"]
    assert z["link"] == {"pfad": "/dashboard-geld/konten", "suche": "Parkhaus 4,00", "text": "In den Kontoauszügen ansehen",
                         "icon": "mdi:bank-outline"}
    assert [a["key"] for a in z["aktionen"]] == ["g:g_benziner", "g:g_stromer", "aus"]
    einzel = next(x for x in e if x["id"] == "konto:x1")
    assert einzel["details_titel"] == "Details" and "aktionen" not in einzel["details"][0]
    # ohne Fundstelle der Kontoauszüge kein Sprung
    assert "link" not in logik.entscheidungen(posten, sp)["eintraege"][0]["details"][0]
    # Knopf an einer Zahlung: nur diese, von Hand
    assert logik.entscheiden(sp, posten, "konto:p2", "g:g_stromer", {})["ok"]
    p = _rechnen(sp, konto)
    assert (p["konto:p2"]["gruppe"], p["konto:p2"]["von"]) == ("g_stromer", "hand")
    assert p["konto:p1"]["status"] == "offen" and p["konto:p3"]["status"] == "offen"


def test_meldung_nennt_die_zahlung_und_was_offen_bleibt():
    """Ab 1.2.1: Ein Knopf an einer Zahlung sagt, welche es war und wie viele im Eintrag offen bleiben; unter
    „Verworfen“ stehen die zuletzt ausgeschlossenen oben."""
    konto = [_b(f"p{i}", f"2026-10-0{i}", -(3.0 + i), "Parkhaus Musterstadt", "Mobilitaet/Auto", "Kartenzahlung")
             for i in range(1, 5)]
    konto.append(_b("x1", "2026-11-05", -12.0, "Muster Galerie", "Mobilitaet/Auto", "Kartenzahlung"))
    sp = _sp()
    posten = list(_rechnen(sp, konto).values())
    erg = logik.entscheiden(sp, posten, "konto:p4", "aus", {}, zeit="2026-12-17T18:25:00+01:00")
    assert erg["ok"]
    assert erg["text"] == "„Parkhaus Musterstadt“ vom 04.10.2026 (7,00 €) zählt nicht mit. Die anderen 3 Zahlungen " \
                          "bleiben unter „Zu entscheiden“."
    p = _rechnen(sp, konto)
    assert [p[f"konto:p{i}"]["status"] for i in range(1, 5)] == ["offen", "offen", "offen", "aus"]
    posten = list(p.values())
    erg = logik.entscheiden(sp, posten, "konto:p3", "g:g_benziner", {}, zeit="2026-12-17T18:26:00+01:00")
    assert erg["text"].startswith("„Parkhaus Musterstadt“ vom 03.10.2026 (6,00 €) → Benziner") and \
        erg["text"].endswith("Die anderen 2 Zahlungen bleiben unter „Zu entscheiden“.")
    # Verworfen: das zuletzt ausgeschlossene zuerst, mit dem Tag des Ausschließens – auch wenn die Zahlung älter ist
    erg = logik.entscheiden(sp, list(_rechnen(sp, konto).values()), "konto:x1", "aus", {},
                            zeit="2026-12-16T09:00:00+01:00")
    assert erg["text"] == "„Muster Galerie“ vom 05.11.2026 (12,00 €) zählt nicht mit."
    weg = logik.entscheidungen(list(_rechnen(sp, konto).values()), sp, mit_verworfen=True)["verworfen"]
    assert [(w["id"], w["hinweis"]) for w in weg if not w.get("art")] == [
        ("konto:p4", "ausgeschlossen am 17.12.2026"), ("konto:x1", "ausgeschlossen am 16.12.2026")]
    # Wiederherstellen sagt ebenfalls, welche
    assert logik.entscheiden(sp, list(_rechnen(sp, konto).values()), "konto:p4", "wiederherstellen", {})["text"] == \
        "„Parkhaus Musterstadt“ vom 04.10.2026 (7,00 €) zählt wieder mit."


def test_datei_im_eintrag_und_je_zahlung():
    """Ab 1.9.0: Der peBs Assistent zeigt unter „Zu entscheiden“ die Datei – am Eintrag (eine Zahlung) bzw. je Zahlung
    in den Details (mehrere); bei Buchungen den Beleg, den der Assistent an sie gehängt hat."""
    konto = [_b(f"p{i}", f"2026-10-0{i}", -(3.0 + i), "Parkhaus Musterstadt", "Mobilitaet/Auto", "Kartenzahlung")
             for i in range(1, 3)]
    konto[0]["belege"] = [{"quelle": "pebs_assistent", "id": "d123", "titel": "Quittung Parkhaus Musterstadt"}]
    konto.append(_b("x1", "2026-10-05", -12.0, "Muster Galerie", "Mobilitaet/Auto", "Kartenzahlung"))
    konto[-1]["belege"] = [{"quelle": "anders", "id": "z9", "titel": "Fremd"},
                           {"quelle": "pebs_assistent", "id": "d456", "titel": "Rechnung Muster Galerie"}]
    sp = _sp()
    e = logik.entscheidungen(list(_rechnen(sp, konto).values()), sp)["eintraege"]
    buendel = next(x for x in e if x["id"].startswith("n:"))
    assert buendel["paperless_id"] is None and "dokument" not in buendel
    zeilen = {z["id"]: z for z in buendel["details"]}
    assert zeilen["konto:p1"]["dokument"] == "d123" and "dokument" not in zeilen["konto:p2"]
    einzel = next(x for x in e if x["id"] == "konto:x1")
    assert einzel["dokument"] == "d456" and "dokument" not in einzel["details"][0]
    assert logik._dok_felder({"quelle": "tank", "paperless_id": "77"}) == {"paperless_id": "77"}
    assert logik._dok_felder({"quelle": "dok", "dok": "d1", "paperless_id": 5}) == {"dokument": "d1", "paperless_id": 5}
