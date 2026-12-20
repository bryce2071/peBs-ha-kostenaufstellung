"""peBs-Verbund (ab 1.11.0): wo Buchungen, Belege und Verträge in der Kostenaufstellung zählen – erfundene Daten."""

from __future__ import annotations

from test_logik import HEUTE, _gid, _rechnen, _speicher

from custom_components.pebs_kostenaufstellung import logik


def test_bezuege_eines_postens() -> None:
    sp = _speicher()
    p = _rechnen(sp)
    assert logik.verbund_bezuege(p["dok:d1"]) == ["buchung:b6", "dokument:d1", "paperless:101"]
    assert logik.verbund_bezuege(p["konto:b1"]) == ["buchung:b1", "vertrag:v_leasing"]
    assert logik.verbund_bezuege(p["laden:2026-12"]) == []


def test_suchen_buchung_dokument_paperless() -> None:
    sp = _speicher()
    p = _rechnen(sp)
    treffer = logik.verbund_suchen(list(p.values()), sp, ["buchung:b6", "paperless:101", "buchung:b10", "x:1",
                                                          "buchung:unbekannt"])
    # dok:d1 zweimal (über die Buchung und über Paperless) – die Zentrale nimmt je Eintrag nur passende Bezüge
    assert [(t["id"], t["bezug"]) for t in treffer] == [("dok:d1", "buchung:b6"), ("dok:d1", "paperless:101"),
                                                        ("konto:b10", "buchung:b10")]
    d1 = treffer[0]
    assert d1["titel"] == "Kosten: Benziner · Reifen & Radwechsel" and d1["betrag"] == -48.9 and d1["stark"]
    assert d1["link"] == {"karte": logik.VERBUND_KARTE, "parameter": {"pebs_kosten": "dok:d1"}}
    assert treffer[2]["titel"] == "Kosten: noch ohne Gruppe"
    assert logik.verbund_suchen(list(p.values()), sp, []) == [] and logik.verbund_suchen([], sp, None) == []


def test_suchen_vertrag_je_gruppe_und_kategorie() -> None:
    sp = _speicher()
    stromer = _gid(sp, "Stromer")
    p = _rechnen(sp)
    erg = logik.entscheiden(sp, list(p.values()), "v:v_leasing", "zuordnen", {"gruppe": "Stromer",
                                                                              "kategorie": "leasing"})
    assert erg["ok"], erg
    p = _rechnen(sp)
    treffer = logik.verbund_suchen(list(p.values()), sp, ["vertrag:v_leasing"])
    assert len(treffer) == 1
    t = treffer[0]
    assert t["titel"].startswith("Kosten: Stromer") and "2 Zahlungen seit 01.11.2026" in t["text"]
    assert t["betrag"] == -598.0 and t["link"]["parameter"] == {"pebs_kosten_gruppe": stromer}


def test_zu_entscheiden_mit_bezuegen() -> None:
    sp = _speicher()
    p = _rechnen(sp)
    e = logik.entscheidungen(list(p.values()), sp)
    leasing = next(x for x in e["eintraege"] if x["id"] == "v:v_leasing")
    assert set(leasing["bezuege"]) == {"buchung:b1", "buchung:b2", "vertrag:v_leasing"}
    assert HEUTE.year == 2026
