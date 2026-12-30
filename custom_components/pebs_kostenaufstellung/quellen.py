"""Daten aus den anderen peBs-Integrationen holen – nur lesend, über ihre Dienste (mit return_response).

- peBs Kontoauszüge: ``pebs_kontoauszuege.buchungen`` je Kategorie (seit „ab“, nur was in die Auswertung zählt –
  ohne Umbuchungen), dazu die Buchungen, die der Assistent Belegen zugeordnet hat, Treffer für die Stichwörter
  der Gruppen (z. B. Kennzeichen) und ab 1.3.0 die Buchungen der Konten von Personen (nur mit einer Kategorie für
  Personen); die Namen der Konten aus ``pebs_kontoauszuege.daten`` (Teil „konten“), ab 1.4.0 auch die Namen aller
  Kategorien (Teil „kategorien_namen“) für die Vorschläge in der Karte.
- peBs Assistent (ab 1.45.0): ``pebs_assistent.kosten_belege`` – ausgewertete Dokumente mit Betrag bzw. Feld „kosten“.
- Fahrtenbuch: ``fahrtenbuch.liste`` – Namen der Fahrzeuge, Tankungen, je Monat km und Ladekosten.
- peBs Einkäufe (ab 1.1.0, hier ab 1.7.0): ``pebs_einkaeufe.personen`` – je Kassenzettel die Artikel, die einer Person
  gelten, mit Aufteilung und Zahlung (für das Kürzen von Beleg und Buchung desselben Bons).
Fehlt eine Integration, bleibt ihr Teil leer; die anderen laufen weiter.
"""

from __future__ import annotations

import asyncio
from datetime import date, timedelta
import logging
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from . import logik
from .const import (
    ASSISTENT_DIENST,
    ASSISTENT_DOMAIN,
    EINKAEUFE_DIENST,
    EINKAEUFE_DOMAIN,
    FAHRTENBUCH_DIENST,
    FAHRTENBUCH_DOMAIN,
    KONTO_DIENST,
    KONTO_DOMAIN,
    KONTO_SEITE,
    KONTO_SEITEN_MAX,
    ZEITLIMIT_S,
)

_LOGGER = logging.getLogger(__name__)


class QuelleFehler(Exception):
    """Eine Quelle hat nicht geantwortet."""


async def _dienst(hass: HomeAssistant, domain: str, dienst: str, daten: dict[str, Any]) -> dict[str, Any] | None:
    """Dienst einer anderen Integration mit Antwort aufrufen – None, wenn es ihn nicht gibt."""
    if not hass.services.has_service(domain, dienst):
        return None
    try:
        async with asyncio.timeout(ZEITLIMIT_S):
            antwort = await hass.services.async_call(domain, dienst, daten, blocking=True, return_response=True)
    except TimeoutError as err:
        raise QuelleFehler(f"{domain}.{dienst} hat nicht rechtzeitig geantwortet.") from err
    except Exception as err:  # noqa: BLE001 – jede Störung der Quelle nur melden
        raise QuelleFehler(f"{domain}.{dienst}: {err}") from err
    return antwort if isinstance(antwort, dict) else {}


async def konten_holen(hass: HomeAssistant) -> list[dict[str, Any]] | None:
    """Namen und Art der Konten in peBs Kontoauszüge – None, wenn es die Integration (noch) nicht gibt."""
    if not hass.services.has_service(KONTO_DOMAIN, "daten"):
        return None
    r = await _dienst(hass, KONTO_DOMAIN, "daten", {"teile": ["konten"]}) or {}
    return [{"name": str(k.get("name")), "typ": str(k.get("typ") or ""), "anzahl": int(k.get("anzahl") or 0)}
            for k in r.get("konten") or [] if isinstance(k, dict) and k.get("name")]


async def konto_holen(hass: HomeAssistant, gruppen: list[dict[str, Any]], ab: str, ids: list[str],
                      stichwoerter: list[str], vorhanden: list[dict[str, Any]] | None = None,
                      person_konten: list[str] | None = None) -> dict[str, Any]:
    """Buchungen der Kategorien, die zu Gruppen passen können, dazu bestimmte Buchungen (ids), Stichwort-Treffer und die
    Buchungen der Konten von Personen (nur die mit einer Kategorie für Personen – Lebensmittel & Co. bleiben draußen).
    Mit vorhanden (schon gelesene Buchungen) werden nur die fehlenden ids nachgeholt."""
    if not hass.services.has_service(KONTO_DOMAIN, KONTO_DIENST):
        return {"da": False, "buchungen": []}
    buchungen: dict[str, dict[str, Any]] = {str(b["id"]): b for b in vorhanden or [] if b.get("id")}
    kategorien: list[str] = []
    namen: list[str] | None = None  # alle Kategorien dort – die Karte schlägt sie beim Tippen vor
    if vorhanden is None:
        namen_antwort = await _dienst(hass, KONTO_DOMAIN, "daten", {"teile": ["kategorien_namen"]}) or {}
        namen = [str(n) for n in namen_antwort.get("kategorien_namen") or [] if n]
        gewuenscht = set(logik.konto_kategorien_gewuenscht(gruppen))
        kategorien = [n for n in namen if logik.kat_norm(n) in gewuenscht]

    async def seiten(filter_: dict[str, Any], maximal: int = KONTO_SEITEN_MAX, nur: Any = None) -> None:
        def passende(liste: list[Any]) -> list[dict[str, Any]]:
            return [b for b in liste if isinstance(b, dict) and b.get("id") and (nur is None or nur(b))]

        for seite in range(1, maximal + 1):
            r = await _dienst(hass, KONTO_DOMAIN, KONTO_DIENST,
                              {**filter_, "pro_seite": KONTO_SEITE, "seite": seite}) or {}
            liste = r.get("buchungen") or []
            # ab 1.20.1: das Prüfen jeder Buchung (nur) im Hintergrund – im Hauptablauf stand Home Assistant 1–3 Sekunden
            gut = await hass.async_add_executor_job(passende, liste) if nur else passende(liste)
            buchungen.update((str(b["id"]), b) for b in gut)
            if seite >= int(r.get("seiten") or 1):
                break

    for kategorie in kategorien:
        await seiten({"kategorie": kategorie, "von": ab, "auswertung": True})
    fehlend = [i for i in dict.fromkeys(ids) if i and i not in buchungen]
    for i in range(0, len(fehlend), 200):
        await seiten({"ids": fehlend[i:i + 200], "auswertung": False}, 1)
    if vorhanden is None:
        for wort in stichwoerter[:20]:
            if len(logik.norm(wort.lstrip("*"))) >= 3:
                await seiten({"suche": wort.lstrip("*"), "von": ab, "auswertung": True}, 2)
        for konto in list(dict.fromkeys(person_konten or []))[:20]:
            await seiten({"konto": konto, "von": ab, "auswertung": True},
                         nur=lambda b: bool(logik.person_kategorie_buchung(b)))
    return {"da": True, "buchungen": list(buchungen.values()), "kategorien": kategorien,
            **({"namen": namen} if namen is not None else {})}


async def dokumente_holen(hass: HomeAssistant, ab: str) -> dict[str, Any]:
    if not hass.services.has_service(ASSISTENT_DOMAIN, ASSISTENT_DIENST):
        return {"da": hass.services.has_service(ASSISTENT_DOMAIN, "offene_dokumente"), "alt": True, "dokumente": []}
    r = await _dienst(hass, ASSISTENT_DOMAIN, ASSISTENT_DIENST, {"ab": ab}) or {}
    return {"da": True, "dokumente": [d for d in r.get("dokumente") or [] if isinstance(d, dict)]}


async def einkaeufe_holen(hass: HomeAssistant, ab: str) -> dict[str, Any]:
    """Kassenzettel mit Artikeln für Personen – alt: peBs Einkäufe ist da, aber vor 1.1.0 (ohne Dienst personen)."""
    if not hass.services.has_service(EINKAEUFE_DOMAIN, EINKAEUFE_DIENST):
        return {"da": hass.services.has_service(EINKAEUFE_DOMAIN, "daten"), "alt": True, "bons": []}
    r = await _dienst(hass, EINKAEUFE_DOMAIN, EINKAEUFE_DIENST, {"ab": ab}) or {}
    return {"da": True, "bons": [b for b in r.get("bons") or [] if isinstance(b, dict)]}


async def km_holen(hass: HomeAssistant, sensoren: dict[str, str], ab: str) -> dict[str, list[list[Any]]]:
    """km-Stände je Gruppe aus einem Tacho-Sensor (ab 1.16.0): Monatsenden aus der Langzeitstatistik und der Wert jetzt.
    Ein Ausfall der Statistik ist kein Fehler – dann zählen die übrigen km-Stände."""
    aus: dict[str, list[list[Any]]] = {}
    if not sensoren:
        return aus
    reihen: dict[str, Any] = {}
    try:
        from homeassistant.components.recorder import get_instance
        from homeassistant.components.recorder.statistics import statistics_during_period

        start = dt_util.start_of_local_day(date.fromisoformat(ab) - timedelta(days=31))
        reihen = await get_instance(hass).async_add_executor_job(
            statistics_during_period, hass, start, None, set(sensoren.values()), "day", None, {"state"})
    except Exception:  # noqa: BLE001
        _LOGGER.debug("km-Stände aus der Langzeitstatistik nicht gelesen", exc_info=True)
    for gid, sensor in sensoren.items():
        monate: dict[str, list[Any]] = {}  # je Monat der letzte Tag mit einem Wert
        erster: list[Any] | None = None
        for zeile in reihen.get(sensor) or []:
            wert, beginn = zeile.get("state"), zeile.get("start")
            if not isinstance(wert, (int, float)) or wert <= 0 or not isinstance(beginn, (int, float)):
                continue
            tag = dt_util.as_local(dt_util.utc_from_timestamp(beginn)).date().isoformat()
            erster = erster or [tag, float(wert)]
            monate[tag[:7]] = [tag, float(wert)]
        liste = ([erster] if erster else []) + list(monate.values())
        zustand = hass.states.get(sensor)
        jetzt = logik.zahl(zustand.state) if zustand is not None else None
        if jetzt:
            liste.append([dt_util.now().date().isoformat(), jetzt])
        aus[gid] = liste
    return aus


async def fahrtenbuch_holen(hass: HomeAssistant) -> dict[str, Any]:
    r = await _dienst(hass, FAHRTENBUCH_DOMAIN, FAHRTENBUCH_DIENST, {})
    if r is None:
        return {"da": False}
    namen = r.get("namen") if isinstance(r.get("namen"), dict) else {}
    monate = []
    for u in r.get("uebersicht") or []:
        if isinstance(u, dict) and u.get("monat"):
            monate.append({"monat": str(u["monat"]), "e": u.get("mg") or {}, "v": u.get("astra") or {}})
    tankungen = [{k: t.get(k) for k in ("id", "datum", "km_stand", "liter", "eur", "notiz", "beleg", "km_geschaetzt")}
                 for t in r.get("tankungen") or [] if isinstance(t, dict) and t.get("id")]
    # ab 1.18.0: gemessene Energiekosten je 100 km (Tankungen mit km-Stand) – für „bei gleichen km“
    gesamt = r.get("summe_gesamt") if isinstance(r.get("summe_gesamt"), dict) else {}
    eur_100 = logik.zahl((gesamt.get("astra") or {}).get("eur100"))
    return {"da": True, "eur_100": {"v": eur_100} if eur_100 else {}, "namen": {"e": str(namen.get("e") or ""), "v": str(namen.get("v") or "")},
            "seit": logik.datum_iso(r.get("seit")), "tankungen": tankungen, "monate": monate}
