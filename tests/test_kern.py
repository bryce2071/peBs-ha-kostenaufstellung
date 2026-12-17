"""Ablauf in (nachgebildetem) Home Assistant: Einrichten, Quellen lesen, Dienste, Entscheidungen."""

from __future__ import annotations

import asyncio
from typing import Any

import ha_attrappe

from custom_components import pebs_kostenaufstellung as paket
from custom_components.pebs_kostenaufstellung import config_flow, sensor
from custom_components.pebs_kostenaufstellung.const import DOMAIN, KARTE_URL


def _lauf(koroutine: Any) -> Any:
    return asyncio.run(koroutine)


async def _einrichten(hass: Any) -> Any:
    assert await paket.async_setup(hass, {})
    entry = ha_attrappe.ConfigEntry(hass)
    hass.config_entries.eintraege[DOMAIN] = [entry]
    assert await paket.async_setup_entry(hass, entry)
    return entry


async def _dienst(hass: Any, name: str, daten: dict[str, Any] | None = None) -> Any:
    return await hass.services.async_call(DOMAIN, name, daten or {}, blocking=True, return_response=True)


def test_einrichten_lesen_und_dienste(hass: Any) -> None:
    async def ablauf() -> None:
        entry = await _einrichten(hass)
        kern = entry.runtime_data
        assert KARTE_URL in hass.extra_js
        # vor dem ersten Lesen: noch keine Gruppen
        assert kern.sp["gruppen"] == []
        erg = await _dienst(hass, "aktualisieren")
        assert erg["ok"], erg
        assert [g["name"] for g in kern.sp["gruppen"]] == ["Benziner", "Stromer", "Haus"]
        d = await _dienst(hass, "daten")
        assert d["offen"] >= 5 and d["statistik"]["jahre"][0] == "2026"
        keys = {p["key"] for p in d["posten"]}
        assert "dok:d1" in keys and "konto:b5" not in keys  # im Fahrtenbuch gezählt: nicht in der Liste
        # Kontoauszüge: nur passende Kategorien gelesen, nicht der Supermarkt
        gelesen = {a[2].get("kategorie") for a in hass.services.aufrufe if a[1] == "buchungen"}
        assert "Lebensmittel/Supermarkt" not in gelesen and "Mobilitaet/Tanken" in gelesen
        # … aber alle Namen für die Vorschläge in der Karte (auch Kategorien, die nicht gelesen werden)
        assert "Lebensmittel/Supermarkt" in d["kategorien_im_konto"]
        assert "Mobilitaet/KFZ Finanzierung, Leasing" in d["kategorien_im_konto"]
        # Zu entscheiden für den Assistenten
        offen = await _dienst(hass, "assistent_offen", {"mit_verworfen": True})
        assert offen["ok"] and offen["gruppen"][0]["key"] == "zuordnen"
        ids = [e["id"] for e in offen["gruppen"][0]["eintraege"]]
        assert "v:v_leasing" in ids
        r = await _dienst(hass, "assistent_entscheiden", {"gruppe": "zuordnen", "id": "v:v_leasing",
                                                          "aktion": "zuordnen",
                                                          "werte": {"gruppe": "Stromer", "kategorie": ""}})
        assert r["ok"], r
        d = await _dienst(hass, "daten")
        b1 = next(p for p in d["posten"] if p["key"] == "konto:b1")
        assert b1["gruppe"] == "g_stromer" and b1["kategorie"] == "leasing" and b1["von"] == "regel"
        # Zuordnung von Hand, Notiz, eigener Eintrag, Gruppe
        assert (await _dienst(hass, "zuordnen", {"key": "konto:b7", "gruppe": "Benziner"}))["ok"]
        assert (await _dienst(hass, "notiz", {"key": "konto:b7", "text": "Bremsen vorne"}))["ok"]
        e = await _dienst(hass, "eintrag", {"gruppe": "Benziner", "was": "Radmuttern nachgezogen", "km": 81650})
        assert e["ok"], e
        g = await _dienst(hass, "gruppe", {"name": "Fahrrad", "art": "fahrzeug"})
        assert g["ok"] and g["gruppe"]["id"] == "g_fahrrad"
        await hass.warten()
        d = await _dienst(hass, "daten")
        b7 = next(p for p in d["posten"] if p["key"] == "konto:b7")
        assert b7["notiz"] == "Bremsen vorne" and b7["von"] == "hand"
        assert any(p["key"] == e["key"] for p in d["posten"])
        # für den Assistenten: Gruppen (Claude) und Zuordnungen (Chip in der Karte)
        gr = await _dienst(hass, "gruppen")
        assert "Fahrrad" in [x["name"] for x in gr["gruppen"]]
        z = await _dienst(hass, "zuordnungen", {"dokumente": ["d1"]})
        assert z["dokumente"]["d1"]["gruppe_name"] == "Benziner"
        # Regel als Dienst: alles mit Vertrag ausschließen
        r = await _dienst(hass, "zuordnen", {"key": "konto:b3", "regel": "vertrag", "aus": True})
        assert r["ok"], r
        d = await _dienst(hass, "daten")
        assert next(p for p in d["posten"] if p["key"] == "konto:b3")["status"] == "aus"
        # Einstellungen: ab in der Zukunft geht nicht
        assert not (await _dienst(hass, "einstellungen", {"ab": "2099-01-01"}))["ok"]
        assert (await _dienst(hass, "einstellungen", {"ab": "2026-06-01"}))["ok"]
        await hass.warten()
        # gespeichert
        assert hass.speicher[DOMAIN]["einstellungen"]["ab"] == "2026-06-01"
        # Sensor
        s = sensor.KostenSensor(entry)
        assert s.native_value and s.extra_state_attributes["gruppen"][0]["name"] == "Benziner"
        kern.async_stop()

    _lauf(ablauf())


def test_ohne_quellen(hass: Any) -> None:
    async def ablauf() -> None:
        leer = ha_attrappe.FakeHass()
        entry = await _einrichten(leer)
        erg = await _dienst(leer, "aktualisieren")
        assert erg["ok"]
        assert [g["name"] for g in entry.runtime_data.sp["gruppen"]] == ["Haus"]
        d = await _dienst(leer, "daten")
        assert d["posten"] == [] and d["offen"] == 0 and d["kategorien_im_konto"] == []
        entry.runtime_data.async_stop()

    _lauf(ablauf())


def test_quelle_meldet_sich(hass: Any) -> None:
    async def ablauf() -> None:
        entry = await _einrichten(hass)
        kern = entry.runtime_data
        await _dienst(hass, "aktualisieren")
        hass.services.aufrufe.clear()
        ha_attrappe.async_dispatcher_send(hass, "pebs_assistent_neu")
        assert "dok" in kern._nachlauf
        ha_attrappe.async_dispatcher_send(hass, "pebs_assistent_neu")  # gesammelt: nur einmal geplant
        verzoegerung, aktion = hass.geplant[-1]
        await aktion()
        dienste = {a[1] for a in hass.services.aufrufe}
        assert "kosten_belege" in dienste and "liste" not in dienste  # nur der Assistent neu gelesen
        assert "Lebensmittel/Supermarkt" in kern.konto_namen  # Namen der Kategorien bleiben
        kern.async_stop()

    _lauf(ablauf())


def test_einrichtung_einmal() -> None:
    async def ablauf() -> None:
        f = config_flow.KostenaufstellungFlow()
        assert (await f.async_step_user())["type"] == "form"
        assert (await f.async_step_user({}))["type"] == "create_entry"
        f.vorhanden = [object()]
        assert (await f.async_step_user())["reason"] == "single_instance_allowed"

    _lauf(ablauf())


def test_kennzeichen_und_standard_ueber_die_dienste(hass: Any) -> None:
    """Ab 1.1.0: Kästchen im Formular der Karte (Kennzeichen merken, Standard) und Standard in den Einstellungen."""
    async def ablauf() -> None:
        entry = await _einrichten(hass)
        kern = entry.runtime_data
        await _dienst(hass, "aktualisieren")
        d = await _dienst(hass, "daten")
        b9 = next(p for p in d["posten"] if p["key"] == "konto:b9")
        assert b9["kennzeichen"] == ["MS-AB 12"] and b9["status"] == "offen"
        r = await _dienst(hass, "zuordnen", {"key": "konto:b9", "gruppe": "g_benziner", "kennzeichen": True})
        assert r["ok"] and "MS-AB 12" in r["text"], r
        assert "MS-AB 12" in kern.sp["gruppen"][0]["stichwoerter"]
        # Standard je Kategorie über die Einstellungen – und wieder weg
        r = await _dienst(hass, "einstellungen", {"standard": {"parken": "g_stromer"}})
        assert r["ok"] and r["einstellungen"]["standard"] == {"parken": "g_stromer"}
        d = await _dienst(hass, "daten")
        b10 = next(p for p in d["posten"] if p["key"] == "konto:b10")
        assert (b10["gruppe"], b10["von"]) == ("g_stromer", "standard")
        assert next(k for k in d["kategorien"] if k["id"] == "versicherung")["standard"] is False
        r = await _dienst(hass, "einstellungen", {"standard": {"parken": ""}})
        assert r["einstellungen"]["standard"] == {}

    _lauf(ablauf())


def test_mehrere_auf_einmal(hass: Any) -> None:
    """Ab 1.5.0: mehrere markierte Posten auf einmal (Karte: Haken, „Alle markieren“) – Meldungen mit Anzahl,
    „auch künftig“ nur bei gleichem Empfänger, von Claude Zugeordnetes wechselt trotz Regel dorthin, wo gewählt."""
    async def ablauf() -> None:
        entry = await _einrichten(hass)
        kern = entry.runtime_data
        await _dienst(hass, "aktualisieren")

        def posten(d: dict[str, Any], key: str) -> dict[str, Any]:
            return next(p for p in d["posten"] if p["key"] == key)

        # verschiedene Empfänger: zuordnen ja, „auch künftig“ nein (und dann ändert sich nichts)
        r = await _dienst(hass, "zuordnen", {"keys": ["konto:b7", "konto:b10"], "gruppe": "Benziner", "regel": "name"})
        assert not r["ok"] and "denselben Empfänger" in r["fehler"], r
        assert kern.sp["regeln"] == [] and "konto:b7" not in kern.sp["zuordnungen"]
        r = await _dienst(hass, "zuordnen", {"keys": ["konto:b7", "konto:b10", "konto:b7"], "gruppe": "Benziner"})
        assert r["ok"] and r["text"] == "2 Posten zu „Benziner“ zugeordnet.", r
        d = await _dienst(hass, "daten")
        assert all(posten(d, k)["gruppe"] == "g_benziner" and posten(d, k)["von"] == "hand"
                   for k in ("konto:b7", "konto:b10"))
        assert posten(d, "konto:b1")["vertrag"] == "v_leasing"  # für „auch künftig“ in der Karte
        # gleicher Empfänger: eine Regel für beide – die Posten folgen der Regel
        r = await _dienst(hass, "zuordnen", {"keys": ["konto:b1", "konto:b2"], "gruppe": "Stromer",
                                             "kategorie": "leasing", "regel": "name"})
        assert r["ok"] and "2 markierten" in r["text"], r
        assert [x["wert"] for x in kern.sp["regeln"]] == ["Muster Leasing GmbH"]
        d = await _dienst(hass, "daten")
        for k in ("konto:b1", "konto:b2"):
            assert (posten(d, k)["gruppe"], posten(d, k)["kategorie"], posten(d, k)["von"]) == \
                ("g_stromer", "leasing", "regel")
        # von Claude zugeordnet (Beleg d1 → Benziner): Claude kommt vor den Regeln, die Wahl gilt deshalb von Hand
        assert (posten(d, "dok:d1")["gruppe"], posten(d, "dok:d1")["von"]) == ("g_benziner", "claude")
        r = await _dienst(hass, "zuordnen", {"key": "dok:d1", "gruppe": "Stromer", "regel": "name"})
        assert r["ok"] and r["text"] == "Regel angelegt – gilt auch für künftige Posten.", r
        d = await _dienst(hass, "daten")
        assert (posten(d, "dok:d1")["gruppe"], posten(d, "dok:d1")["von"]) == ("g_stromer", "hand")
        # ausschließen und zurück – mit Anzahl
        r = await _dienst(hass, "zuordnen", {"keys": ["konto:b7", "konto:b10"], "aus": True})
        assert r["ok"] and r["text"].startswith("2 Posten ausgeschlossen"), r
        d = await _dienst(hass, "daten")
        assert posten(d, "konto:b7")["status"] == "aus" and posten(d, "konto:b10")["status"] == "aus"
        r = await _dienst(hass, "zuordnen", {"keys": ["konto:b7", "konto:b10"], "zurueck": True})
        assert r["ok"] and "von 2 Posten" in r["text"], r
        assert "konto:b7" not in kern.sp["zuordnungen"]
        kern.async_stop()

    _lauf(ablauf())


def test_ort_der_karte_lieber_ohne_einschraenkung(hass: Any) -> None:
    """Sprünge aus anderen Karten gehen zur vollen Karte – nicht zur Karte „nur Fahrzeuge“ im Auto-Dashboard."""
    class Dash:
        def __init__(self, cfg: dict[str, Any]) -> None:
            self.cfg = cfg

        async def async_load(self, _force: bool) -> dict[str, Any]:
            return self.cfg

    class Lovelace:
        dashboards = {
            "dashboard-auto": Dash({"views": [{"title": "Kosten", "path": "kosten", "cards": [
                {"type": "custom:pebs-kostenaufstellung-karte", "arten": ["fahrzeug"]}]}]}),
            "dashboard-geld": Dash({"views": [{"title": "Konten", "path": "konten", "cards": [
                {"type": "custom:pebs-kontoauszuege-karte"}]}, {"title": "Kosten", "path": "kosten", "type": "panel",
                "cards": [{"type": "custom:pebs-kostenaufstellung-karte"}]}]}),
        }

    async def ablauf() -> None:
        entry = await _einrichten(hass)
        hass.data["lovelace"] = Lovelace()
        ort = await entry.runtime_data.ort()
        assert ort["eigen"]["pfad"] == "/dashboard-geld/kosten" and "eng" not in ort["eigen"]
        assert ort["konto"]["pfad"] == "/dashboard-geld/konten"

    _lauf(ablauf())
