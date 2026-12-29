"""Sensor: Ausgaben im laufenden Jahr (alle Gruppen), je Gruppe in den Attributen."""

from __future__ import annotations

from typing import Any

from homeassistant.components.sensor import SensorEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.util import dt as dt_util

from .const import DOMAIN, NAME, SIGNAL_NEU, VERSION


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry, async_add_entities: AddEntitiesCallback) -> None:
    async_add_entities([KostenSensor(entry)])


class KostenSensor(SensorEntity):
    _attr_has_entity_name = True
    _attr_name = None
    _attr_icon = "mdi:cash-multiple"
    _attr_native_unit_of_measurement = "EUR"  # ohne state_class: die Summe beginnt jedes Jahr neu
    _attr_suggested_display_precision = 2
    _unrecorded_attributes = frozenset({"gruppen", "stand", "offen", "version"})

    def __init__(self, entry: ConfigEntry) -> None:
        self._entry = entry
        self._attr_unique_id = f"{DOMAIN}_summe_jahr"
        self.entity_id = f"sensor.{DOMAIN}"
        self._attr_device_info = DeviceInfo(identifiers={(DOMAIN, entry.entry_id)}, name=NAME,
                                            entry_type=DeviceEntryType.SERVICE, sw_version=VERSION,
                                            manufacturer="peBs")

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(async_dispatcher_connect(self.hass, SIGNAL_NEU, self._neu))

    @callback
    def _neu(self) -> None:
        self.async_write_ha_state()

    @property
    def native_value(self) -> float | None:
        kern = getattr(self._entry, "runtime_data", None)
        if kern is None or not kern.statistik:
            return None
        jahr = str(dt_util.now().year)
        return (kern.statistik.get("gesamt", {}).get("jahre", {}).get(jahr) or {}).get("summe", 0.0)

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        kern = getattr(self._entry, "runtime_data", None)
        if kern is None:
            return {}
        jahr = str(dt_util.now().year)
        gruppen = []
        aufteilung = kern.statistik.get("aufteilung") or {}
        anteil = ((kern.statistik.get("anteil") or {}).get("jahre", {}).get(jahr) or {}).get("summe_v", 0.0)
        for g in kern.sp.get("gruppen") or []:
            if g.get("aus"):
                continue
            s = ((kern.statistik.get("gruppen") or {}).get(g["id"]) or {}).get("jahre", {}).get(jahr) or {}
            gruppen.append({"name": g["name"], "summe": s.get("summe", 0.0), "oe_monat": s.get("oe_monat", 0.0),
                            # ab 1.15.0: mit dem Anteil an den gemeinsamen Autokosten
                            **({"gesamt": round(s.get("summe_v", 0.0) + anteil, 2)}
                               if g["id"] in (aufteilung.get("fahrzeuge") or []) else {}),
                            # ab 1.16.0: Gesamtkosten geteilt durch die km desselben Zeitraums
                            **({"km": s["km"], "eur_100km": round((s["summe_v"] + anteil) / s["km"] * 100, 2),
                                "eur_km": round((s["summe_v"] + anteil) / s["km"], 3),
                                "km_geschaetzt": bool(s.get("km_geschaetzt"))} if s.get("km") else {})})
        return {"jahr": jahr, "gruppen": gruppen, "offen": kern.offen_anzahl(), "stand": kern.stand.get("zeit"),
                "version": VERSION}
