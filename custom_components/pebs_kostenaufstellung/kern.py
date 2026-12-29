"""Ablauf in Home Assistant: Quellen lesen, Posten zuordnen, auswerten, Dienste und Entscheidungen."""

from __future__ import annotations

import asyncio
from collections.abc import Callable
import copy
from datetime import timedelta
import logging
import time
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect, async_dispatcher_send
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from . import logik, quellen
from .const import (
    ARTEN,
    ASSISTENT_SIGNAL,
    BEREICHE,
    EINKAEUFE_SIGNAL,
    ENERGIE_KATEGORIEN,
    FAHRTENBUCH_SIGNAL,
    FINANZIERUNG,
    INTERVALL_MIN,
    KARTE_TYP,
    KATEGORIEN,
    KONTO_EREIGNIS,
    KONTO_SIGNAL,
    NACHLAUF_S,
    NAME,
    SIGNAL_NEU,
    SPEICHER_SCHLUESSEL,
    SPEICHER_VERSION,
    STANDARD_NICHT,
    START_VERZOEGERUNG_S,
    VERSION,
)
from .nach_start import async_call_later, async_track_time_interval

_LOGGER = logging.getLogger(__name__)
ORTE_S = 10 * 60


def _karten(knoten: Any, tiefe: int = 0) -> Any:
    """Alle Karten unter einer Ansicht (auch in Abschnitten, Stapeln und bedingten Karten)."""
    if tiefe > 10:
        return
    if isinstance(knoten, list):
        for x in knoten:
            yield from _karten(x, tiefe + 1)
    elif isinstance(knoten, dict):
        if tiefe and isinstance(knoten.get("type"), str):
            yield knoten
        for wert in knoten.values():
            if isinstance(wert, (dict, list)):
                yield from _karten(wert, tiefe + 1)


class Kern:
    """Hält Speicher, Quellen und Ergebnis der Kostenaufstellung."""

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry) -> None:
        self.hass = hass
        self.entry = entry
        self.store: Store = Store(hass, SPEICHER_VERSION, SPEICHER_SCHLUESSEL)
        self.sp: dict[str, Any] = {}
        self.q: dict[str, Any] = {"konto": [], "dokumente": [], "fahrtenbuch": {}, "konten": [], "haushalt": [],
                                  "einkaeufe": []}
        self.konto_namen: list[str] = []  # alle Kategorien in peBs Kontoauszüge (Vorschläge in der Karte)
        self.stand: dict[str, Any] = {"zeit": None, "laeuft": False, "fehler": [], "quellen": {}}
        self.posten: list[dict[str, Any]] = []
        self.statistik: dict[str, Any] = {}
        self._abmelden: list[Callable[[], None]] = []
        self._sperre = asyncio.Lock()
        self._nachlauf: dict[str, Callable[[], None]] = {}  # Quelle → geplantes Neulesen
        self._orte: dict[str, Any] = {}
        self._orte_zeit = 0.0

    # ------------------------------------------------------------ Start und Speicher

    async def async_laden(self) -> None:
        self.sp = logik.speicher_sauber(await self.store.async_load(), dt_util.now().date())
        await self._rechnen()

    async def async_start(self) -> None:
        self._abmelden.append(async_call_later(self.hass, START_VERZOEGERUNG_S, self._zeitplan))
        self._abmelden.append(async_track_time_interval(self.hass, self._zeitplan, timedelta(minutes=INTERVALL_MIN)))
        # Neues in einer Quelle: nur diese neu lesen – gesammelt (der Assistent meldet sich z. B. nach jedem Mailabruf)
        for signal, teil in ((KONTO_SIGNAL, "konto"), (ASSISTENT_SIGNAL, "dok"), (FAHRTENBUCH_SIGNAL, "fb"),
                             (EINKAEUFE_SIGNAL, "ek")):
            self._abmelden.append(async_dispatcher_connect(
                self.hass, signal, callback(lambda *_a, t=teil: self._anstossen(t))))
        self._abmelden.append(self.hass.bus.async_listen(KONTO_EREIGNIS, callback(lambda _e: self._anstossen("konto"))))

    @callback
    def async_stop(self) -> None:
        for weg in self._abmelden:
            weg()
        self._abmelden.clear()
        for weg in self._nachlauf.values():
            weg()
        self._nachlauf.clear()

    def _speichern(self) -> None:
        self.store.async_delay_save(lambda: self.sp, 2)

    @callback
    def _anstossen(self, teil: str) -> None:
        """Eine Quelle hat Neues – kurz sammeln, dann nur sie neu lesen (das Fahrtenbuch meldet sich oft)."""
        if teil in self._nachlauf:
            return  # schon geplant
        warten = NACHLAUF_S * (6 if teil == "fb" else 1)

        async def los(_jetzt: Any = None) -> None:
            self._nachlauf.pop(teil, None)
            await self.aktualisieren(f"neu:{teil}", teile={teil})

        self._nachlauf[teil] = async_call_later(self.hass, warten, los)

    async def _zeitplan(self, *_: Any) -> None:
        await self.aktualisieren("zeitplan")

    # ------------------------------------------------------------ Lesen und Rechnen

    async def aktualisieren(self, grund: str = "hand", teile: set[str] | None = None) -> dict[str, Any]:
        """Quellen lesen (teile: konto, dok, fb, ek – ohne: alle) und neu rechnen. Läuft schon eine, wird gewartet."""
        async with self._sperre:
            teile = teile or {"konto", "dok", "fb", "ek"}
            self.stand["laeuft"] = True
            async_dispatcher_send(self.hass, SIGNAL_NEU)
            fehler: list[str] = []
            ab = self.sp["einstellungen"]["ab"]
            stand: dict[str, Any] = dict(self.stand.get("quellen") or {})
            if "fb" in teile:
                try:
                    fb = await quellen.fahrtenbuch_holen(self.hass)
                    if fb.get("da"):
                        self.q["fahrtenbuch"] = fb
                    stand["fahrtenbuch"] = {"da": bool(fb.get("da")), "tankungen": len(fb.get("tankungen") or []),
                                            "seit": fb.get("seit") or ""}
                except quellen.QuelleFehler as err:
                    fehler.append(str(err))
                await self._km_lesen()
            if not self.sp.get("gestartet"):
                if not self.sp["gruppen"]:
                    self.sp["gruppen"] = logik.gruppen_start((self.q.get("fahrtenbuch") or {}).get("namen"))
                self.sp["gestartet"] = True
                self._speichern()
            self.q["haushalt"] = self.haushalt()
            if not self.sp.get("personen_v") and self.q["haushalt"]:
                # ab 1.3.0 einmal: je Person im Haushalt eine Gruppe (später nur noch von Hand – Zahnrad › „+ Person“)
                angelegt = logik.personen_anlegen(self.sp, self.q["haushalt"])
                self.sp["personen_v"] = 1
                self._speichern()
                if angelegt:
                    _LOGGER.info("%s: Gruppen für Personen angelegt: %s", NAME, ", ".join(angelegt))
            if "dok" in teile:
                try:
                    dok = await quellen.dokumente_holen(self.hass, ab)
                    if dok.get("da") and not dok.get("alt"):
                        self.q["dokumente"] = dok["dokumente"]
                    stand["assistent"] = {"da": bool(dok.get("da")), "alt": bool(dok.get("alt")),
                                          "dokumente": len(dok.get("dokumente") or [])}
                except quellen.QuelleFehler as err:
                    fehler.append(str(err))
            if "ek" in teile:
                # ab 1.7.0: Artikel für Personen von den Kassenzetteln (peBs Einkäufe ab 1.1.0)
                try:
                    ek = await quellen.einkaeufe_holen(self.hass, ab)
                    if ek.get("da") and not ek.get("alt"):
                        self.q["einkaeufe"] = ek["bons"]
                    stand["einkaeufe"] = {"da": bool(ek.get("da")), "alt": bool(ek.get("alt")),
                                          "bons": sum(1 for b in ek.get("bons") or [] if b.get("personen")),
                                          "gelesen": len(ek.get("bons") or [])}
                except quellen.QuelleFehler as err:
                    fehler.append(str(err))
            try:
                if "konto" in teile:
                    konten = await quellen.konten_holen(self.hass)
                    if konten is not None:
                        self.q["konten"] = konten
                ids = [str(b) for d in self.q["dokumente"] for b in d.get("buchungen") or []]
                woerter = [w for g in self.sp["gruppen"] if not g.get("aus") for w in g.get("stichwoerter") or []]
                person_konten = list(logik.person_konten(self.sp, self._kontonamen(), self.q["haushalt"]))
                # ohne neue Buchungen nur die Buchungen nachholen, die neue Belege bezahlt haben
                ko = await quellen.konto_holen(self.hass, self.sp["gruppen"], ab, ids, woerter,
                                               None if "konto" in teile else self.q["konto"], person_konten)
                if ko.get("da"):
                    self.q["konto"] = ko["buchungen"]
                if "namen" in ko or not ko.get("da"):
                    self.konto_namen = list(ko.get("namen") or [])
                stand["konto"] = {**(stand.get("konto") or {}), "da": bool(ko.get("da")),
                                  "buchungen": len(ko.get("buchungen") or [])}
                if "konto" in teile:
                    stand["konto"]["kategorien"] = len(ko.get("kategorien") or [])
                    stand["konto"]["personen_konten"] = len(person_konten)
            except quellen.QuelleFehler as err:
                fehler.append(str(err))
            await self._rechnen()
            self.stand.update(zeit=dt_util.now().isoformat(timespec="seconds"), laeuft=False, fehler=fehler,
                              quellen=stand, grund=grund)
            if fehler:
                _LOGGER.warning("%s: %s", NAME, "; ".join(fehler))
        async_dispatcher_send(self.hass, SIGNAL_NEU)
        return {"ok": not fehler, "fehler": "; ".join(fehler), **self._kurz()}

    def haushalt(self) -> list[str]:
        """Personen im Haushalt: die Personen in Home Assistant (Anzeigename), wie im peBs Assistent."""
        namen: list[str] = []
        for zustand in self.hass.states.async_all("person"):
            name = str(zustand.attributes.get("friendly_name") or zustand.entity_id.split(".", 1)[-1]).strip()
            if name and name not in namen:
                namen.append(name)
        return sorted(namen)

    def _kontonamen(self) -> list[str]:
        return [k["name"] for k in self.q.get("konten") or [] if k.get("name")]

    def _kurz(self) -> dict[str, Any]:
        zaehl: dict[str, int] = {}
        for p in self.posten:
            zaehl[p["status"]] = zaehl.get(p["status"], 0) + 1
        return {"posten": zaehl, "stand": self.stand.get("zeit")}

    @staticmethod
    def _rechnen_sync(q: dict[str, Any], sp: dict[str, Any], heute: Any) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        """Posten bauen, zuordnen, auswerten (reine Logik auf einer Kopie – läuft im Hintergrund-Thread)."""
        fb = q.get("fahrtenbuch") or {}
        posten = logik.posten_bauen(q, sp, heute)
        konten = [k["name"] for k in q.get("konten") or [] if k.get("name")]
        logik.zuordnen(posten, sp, fb.get("seit") or "", logik.person_konten(sp, konten, q.get("haushalt") or []))
        logik.einkauf_abgleichen(posten, q.get("einkaeufe") or [], sp["gruppen"])
        logik.jahresbeitrag_erkennen(posten)
        posten.sort(key=lambda p: (p["datum"], p["key"]), reverse=True)
        statistik = logik.auswerten(posten, [g for g in sp["gruppen"] if not g.get("aus")], fb, heute,
                                    sp["einstellungen"]["ab"], q.get("km"))
        return posten, statistik

    async def _km_lesen(self) -> None:
        sensoren = {g["id"]: g["km_sensor"] for g in self.sp["gruppen"] if g.get("km_sensor")}
        self.q["km"] = await quellen.km_holen(self.hass, sensoren, self.sp["einstellungen"]["ab"])

    async def _rechnen(self) -> None:
        self._rechnung = getattr(self, "_rechnung", 0) + 1
        nr = self._rechnung
        posten, statistik = await self.hass.async_add_executor_job(
            self._rechnen_sync, dict(self.q), copy.deepcopy(self.sp), dt_util.now().date())
        if nr == self._rechnung:  # inzwischen neu gerechnet (z. B. nach einer Zuordnung) – das Neuere gilt
            self.posten, self.statistik = posten, statistik

    async def _nach_aenderung(self) -> None:
        self._speichern()
        await self._rechnen()
        async_dispatcher_send(self.hass, SIGNAL_NEU)

    # ------------------------------------------------------------ Ausgaben

    def offen_anzahl(self) -> int:
        return sum(1 for p in self.posten if p["status"] == "offen")

    def daten(self) -> dict[str, Any]:
        """Alles für die Karte."""
        heute = dt_util.now().date()
        sichtbar = [p for p in self.posten if p["status"] in ("zugeordnet", "offen", "aus")]
        felder = ("key", "quelle", "datum", "betrag", "titel", "unter", "gruppe", "kategorie", "von", "status",
                  "grund", "notiz", "dok", "paperless_id", "buchungen", "bezahlt", "km", "kat_konto", "vertrag_name",
                  "zeitraum", "jahr", "aufgaben", "betrag_info", "status_zahlung", "name", "monat_fest", "vorschlag",
                  "kennzeichen", "zweck", "gegenpartei", "umsatzart", "konto_notiz", "bestellung", "google", "belege",
                  "konto", "person", "person_von", "vertrag", "bon", "bon_teil", "bon_haendler", "artikel",
                  "einkauf_abzug", "ek_namen", "ek_von")
        haushalt = self.q.get("haushalt") or self.haushalt()
        kontonamen = self._kontonamen()
        return {
            "version": VERSION, "heute": heute.isoformat(), "stand": self.stand,
            # bei Personen dazu die Konten, die gerade zählen (automatisch oder von Hand gewählt)
            "gruppen": [{**g, "konten_aktiv": logik.konten_der_person(g, kontonamen, haushalt)} if logik.ist_person(g)
                        else g for g in self.sp["gruppen"]],
            "haushalt": haushalt,
            "konten": [{"name": k["name"], "typ": k.get("typ") or ""} for k in self.q.get("konten") or []],
            "arten": [{"id": k, **v} for k, v in ARTEN.items()],
            # aus_konto (ab 1.7.0): kann aus einer Buchung kommen (Kategorie im Konto oder Stichwörter)
            "kategorien": [{k: x[k] for k in ("id", "name", "icon", "arten")} | {"jaehrlich": bool(x.get("jaehrlich")),
                           "standard": x["id"] not in STANDARD_NICHT,
                           "aus_konto": bool(x["konto"] or x.get("konto_haupt") or x["woerter"]),
                           # ab 1.15.0: Energie (abschaltbar) und Bereiche, die bei Fahrzeugen auch ohne Kosten stehen
                           **({"energie": True} if x["id"] in ENERGIE_KATEGORIEN else {}),
                           **({"bereich": BEREICHE[x["id"]]} if x["id"] in BEREICHE else {})} for x in KATEGORIEN],
            "finanzierung": FINANZIERUNG,
            "posten": [{**{k: p.get(k) for k in felder if p.get(k) not in (None, "", [], {})},
                        # ab 1.11.0: Bezüge für „Dazu in anderen Integrationen“ (peBs-Verbund)
                        **({"bezuege": b} if (b := logik.verbund_bezuege(p)) else {})} for p in sichtbar],
            "statistik": self.statistik,
            "prognose": logik.prognose(self.sp["gruppen"], self.statistik or {}, {  # ab 1.20.0
                s: z.state for s in logik.prognose_sensoren(self.sp["gruppen"])
                if (z := self.hass.states.get(s)) is not None}, heute),
            "offen": self.offen_anzahl(),
            "fahrtenbuch": {k: (self.q.get("fahrtenbuch") or {}).get(k) for k in ("da", "namen", "seit", "eur_100")},
            "regeln": self.sp["regeln"],
            "einstellungen": self.sp["einstellungen"],
            "eintraege": len(self.sp["eintraege"]),
            "kategorien_im_konto": self.konto_namen,
        }

    # ------------------------------------------------------------ Dienste

    async def async_dienst(self, name: str, d: dict[str, Any]) -> dict[str, Any]:
        jetzt = dt_util.now()
        zeit = jetzt.isoformat(timespec="seconds")
        if name == "daten":
            return self.daten()
        if name == "aktualisieren":
            return await self.aktualisieren("hand")
        if name == "gruppen":
            return {"ok": True, **logik.gruppen_fuer_claude(self.sp)}
        if name == "verbund_suchen":  # peBs-Verbund (ab 1.11.0), nur lesen
            return {"ok": True, "name": NAME, "karte": logik.VERBUND_KARTE,
                    "treffer": logik.verbund_suchen(self.posten, self.sp, d.get("bezuege"))}
        if name == "verbund_korrektur":  # ab 1.12.0: im peBs Assistenten zurücknehmen, andere Gruppe, aufnehmen
            erg, geaendert = logik.korrektur(self.posten, self.sp, d, zeit)
            if geaendert:
                await self._nach_aenderung()
            return {"name": NAME, **erg}
        if name == "zuordnungen":
            ids = [str(x) for x in d.get("dokumente") or []] if d.get("dokumente") is not None else None
            return {"ok": True, "dokumente": logik.zuordnungen_fuer_dokumente(self.posten, self.sp, ids)}
        if name == "assistent_offen":
            try:
                konto_pfad = ((await self.ort()).get("konto") or {}).get("pfad") or ""
            except Exception:  # noqa: BLE001 – ohne Sprung in die Kontoauszüge weiter
                konto_pfad = ""
            e = logik.entscheidungen(self.posten, self.sp, mit_verworfen=bool(d.get("mit_verworfen")),
                                     konto_pfad=konto_pfad)
            gruppen_text = ", ".join(g["name"] for g in self.sp["gruppen"] if not g.get("aus"))
            return {"ok": True, "name": NAME, "gruppen": [{
                "key": "zuordnen", "titel": "Kosten zuordnen", "icon": "mdi:folder-arrow-right-outline",
                "text": ("Ausgaben, die typisch für ein Fahrzeug, das Haus oder eine andere Gruppe der Kostenaufstellung "
                         "sind (Werkstatt, Leasing, Kfz-Versicherung, Handwerker …), aber noch keiner Gruppe gehören. "
                         f"Gruppen: {gruppen_text}. Zahlungen eines Vertrags oder Empfängers stehen zusammen: „Alle → …“ "
                         "gilt für alle, die Knöpfe an einer Zahlung in den Details nur für diese. „Zählt nicht mit“ nimmt "
                         "den Posten aus der Aufstellung. Wohin Parken & Co. gehen, wenn das Fahrzeug nicht erkennbar "
                         "ist, legst du in der Kostenaufstellung beim Zahnrad fest. Gehört ein Beleg dazu, zeigt "
                         "„Dokument anzeigen“ ihn; Zahlungen ohne Beleg haben „Beleg suchen“ – der peBs Assistent "
                         "sucht dann in Paperless nach dem Betrag und Nummern aus dem Buchungstext (ab Assistent 1.53)."),
                "leer": "Alles zugeordnet.", "eintraege": e["eintraege"], "verworfen": e["verworfen"]}]}
        if name == "assistent_entscheiden":
            if str(d.get("gruppe") or "zuordnen") != "zuordnen":
                return {"ok": False, "fehler": "Unbekannte Gruppe."}
            erg = logik.entscheiden(self.sp, self.posten, str(d.get("id") or ""), str(d.get("aktion") or ""),
                                    d.get("werte") or {}, zeit)
            if erg.get("ok"):
                await self._nach_aenderung()
            return {"ok": bool(erg.get("ok")), "text": erg.get("text") or "", "fehler": erg.get("fehler") or ""} \
                if erg.get("ok") else {"ok": False, "fehler": erg.get("fehler") or "Nicht gespeichert."}
        if name == "zuordnen":
            keys = [str(k) for k in (d.get("keys") or ([d["key"]] if d.get("key") else []))][:500]
            regel = str(d.get("regel") or "")
            if regel in logik.REGEL_ARTEN and keys:
                # „auch künftig“ – ab 1.5.0 auch für mehrere markierte Posten mit demselben Vertrag bzw. Empfänger
                erg = logik.regel_zuordnen(self.sp, self.posten, keys, regel, gruppe=d.get("gruppe"),
                                           kategorie=d.get("kategorie"), aus=bool(d.get("aus")),
                                           text=str(d.get("text") or ""), zeit=zeit)
            else:
                erg = logik.zuordnung_setzen(self.sp, keys, gruppe=d.get("gruppe"), kategorie=d.get("kategorie"),
                                             aus=bool(d.get("aus")), zurueck=bool(d.get("zurueck")), zeit=zeit)
            if erg.get("ok") and not d.get("aus") and not d.get("zurueck"):
                # Kennzeichen merken und Standard der Kategorie (Kästchen im Formular)
                gid = logik.gruppe_finden(d.get("gruppe"), self.sp["gruppen"])
                liste = [x for x in self.posten if x["key"] in keys]
                zusatz = ""
                if d.get("kennzeichen") and gid and logik._art(self.sp["gruppen"], gid) == "fahrzeug":
                    kz = logik._neues_kennzeichen(liste, self.sp)
                    zusatz += logik.kennzeichen_lernen(self.sp, gid, kz) if kz else ""
                if d.get("standard") and gid and liste:
                    kat = logik.kategorie_finden(d.get("kategorie"), logik._art(self.sp["gruppen"], gid)) if d.get(
                        "kategorie") else (liste[0].get("vorschlag") or {}).get("kategorie") or liste[0].get("kategorie")
                    zusatz += logik.standard_setzen(self.sp, kat, gid)
                erg["text"] = (erg.get("text") or "") + zusatz
            if erg.get("ok"):
                await self._nach_aenderung()
            return erg
        if name == "eintrag":
            erg = logik.eintrag_aendern(self.sp, d, jetzt.date())
            if erg.get("ok"):
                await self._nach_aenderung()
            return erg
        if name == "gruppe":
            try:
                if "restwert" in d:  # ab 1.20.0: Verlauf des geschätzten Werts, ohne Angabe gilt heute
                    d = {**d, "restwert_am": d.get("restwert_am") or jetzt.date().isoformat()}
                erg = logik.gruppe_aendern(self.sp, d)
            except (TypeError, ValueError) as err:
                erg = {"ok": False, "fehler": str(err)}
            if erg.get("ok"):
                if "km_sensor" in d:
                    await self._km_lesen()
                await self._nach_aenderung()
                # was gelesen wird, hängt an Stichwörtern, Kategorien und (ab 1.3.0) den Konten der Personen
                if any(d.get(x) is not None for x in ("stichwoerter", "konto", "konten", "konten_auto", "person", "art")) \
                        or d.get("loeschen") or not d.get("id"):
                    self.hass.async_create_task(self.aktualisieren("gruppe"))
            return erg
        if name == "regel":
            rid = str(d.get("id") or "")
            vorher = len(self.sp["regeln"])
            if d.get("loeschen"):
                self.sp["regeln"] = [r for r in self.sp["regeln"] if r["id"] != rid]
            if len(self.sp["regeln"]) == vorher:
                return {"ok": False, "fehler": "Diese Regel gibt es nicht."}
            await self._nach_aenderung()
            return {"ok": True, "text": "Regel gelöscht."}
        if name == "notiz":
            key = str(d.get("key") or "")
            if not logik._KEY.match(key):
                return {"ok": False, "fehler": "Kein gültiger Posten."}
            text = logik.txt(d.get("text"), 500)
            if text:
                self.sp["notizen"][key] = text
            else:
                self.sp["notizen"].pop(key, None)
            await self._nach_aenderung()
            return {"ok": True, "text": "Notiz gespeichert." if text else "Notiz entfernt."}
        if name == "einstellungen":
            if isinstance(d.get("vollkosten"), dict):  # ab 1.15.0, ändert nur die Ansicht der Karte
                logik.vollkosten_setzen(self.sp, d["vollkosten"])
                self._speichern()
                async_dispatcher_send(self.hass, SIGNAL_NEU)
                return {"ok": True, "einstellungen": self.sp["einstellungen"], "text": "Gespeichert."}
            if isinstance(d.get("standard"), dict):
                text = "".join(logik.standard_setzen(self.sp, str(k), str(g or "")) for k, g in d["standard"].items())
                await self._nach_aenderung()
                return {"ok": True, "einstellungen": self.sp["einstellungen"], "text": text.strip() or "Gespeichert."}
            if "ab" in d:
                ab = logik.datum_iso(d.get("ab"))
                if not ab or ab > jetzt.date().isoformat():
                    return {"ok": False, "fehler": "„Ab“ bitte als Datum JJJJ-MM-TT (nicht in der Zukunft)."}
                self.sp["einstellungen"]["ab"] = ab
                self._speichern()
                self.hass.async_create_task(self.aktualisieren("einstellungen"))
            return {"ok": True, "einstellungen": self.sp["einstellungen"], "text": "Gespeichert."}
        return {"ok": False, "fehler": f"Unbekannter Dienst {name}."}

    # ------------------------------------------------------------ Wo steht die Karte?

    async def ort(self) -> dict[str, Any]:
        """Wo stehen die Karten (eigene, peBs Kontoauszüge, Fahrtenbuch)? Erste Fundstelle je Karte, 10 Minuten gemerkt."""
        if self._orte and time.monotonic() - self._orte_zeit < ORTE_S:
            return self._orte
        typen = {KARTE_TYP: "eigen", "custom:pebs-kontoauszuege-karte": "konto", "custom:fahrtenbuch-karte": "fahrtenbuch"}
        gefunden: dict[str, Any] = {}
        try:
            lovelace = self.hass.data.get("lovelace")
            dashboards = getattr(lovelace, "dashboards", None)
            if dashboards is None and isinstance(lovelace, dict):
                dashboards = lovelace.get("dashboards")
            panels = self.hass.data.get("frontend_panels") or {}
            for url_path, dash in list((dashboards or {}).items()):
                try:
                    cfg = await dash.async_load(False)
                except Exception:  # noqa: BLE001 – leeres oder fehlerhaftes Dashboard
                    continue
                if not isinstance(cfg, dict):
                    continue
                basis = url_path or "lovelace"
                panel = panels.get(basis) if isinstance(panels, dict) else None
                dash_titel = str(getattr(panel, "sidebar_title", None) or "").strip() or (
                    "Übersicht" if basis == "lovelace" else basis)
                for nr, ansicht in enumerate(cfg.get("views") or []):
                    if not isinstance(ansicht, dict):
                        continue
                    for karte in _karten(ansicht):
                        schluessel = typen.get(karte["type"])
                        # die eigene Karte am liebsten ohne Einschränkung (nicht „nur Fahrzeuge“ im Auto-Dashboard)
                        eng = schluessel == "eigen" and bool(karte.get("arten") or karte.get("gruppen"))
                        if schluessel and (schluessel not in gefunden or (gefunden[schluessel]["eng"] and not eng)):
                            name = str(ansicht.get("title") or "").strip()
                            gefunden[schluessel] = {"titel": " › ".join(x for x in (dash_titel, name) if x),
                                                    "pfad": f"/{basis}/{ansicht.get('path') or nr}", "eng": eng}
        except Exception:  # noqa: BLE001 – ohne Fundstelle bleibt der Sprung aus
            _LOGGER.debug("%s: Karten in den Dashboards nicht gefunden", NAME, exc_info=True)
        for ort in gefunden.values():
            ort.pop("eng", None)
        self._orte = gefunden
        self._orte_zeit = time.monotonic()
        return gefunden
