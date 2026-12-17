"""peBs Kostenaufstellung – Ausgaben je Gruppe (Fahrzeug, Haus …) sammeln, zuordnen und auswerten.

Die Integration liest nur, was die anderen peBs-Integrationen schon haben – Belege aus peBs Assistent, Buchungen aus
peBs Kontoauszüge, Tankungen und Ladekosten aus dem Fahrtenbuch – und ordnet jede Ausgabe einer Gruppe und Kategorie
zu (von Hand, durch Claude bei der Auswertung im Assistenten, über Regeln oder von selbst). Beleg und Abbuchung
derselben Zahlung zählen einmal. Was sich nicht sicher zuordnen lässt, steht im Assistenten unter „Zu entscheiden“.
Karte ``custom:pebs-kostenaufstellung-karte`` (wird automatisch geladen), Sensor ``sensor.pebs_kostenaufstellung``.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import voluptuous as vol
from homeassistant.components import frontend, websocket_api
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant, ServiceCall, ServiceResponse, SupportsResponse, callback
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.typing import ConfigType

from .const import DIENSTE, DOMAIN, KARTE_URL, NAME, NUR_ANTWORT, SIGNAL_NEU, STATIC_URL, WS_ABO, WS_ORT
from .kern import Kern

PLATFORMS = [Platform.SENSOR]
CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)
# Geprüft wird im Kern (die Karte und der peBs Assistent schicken Texte und Zahlen gemischt)
_DIENST_SCHEMA = vol.Schema({}, extra=vol.ALLOW_EXTRA)

type KostenConfigEntry = ConfigEntry[Kern]


def _geladen(hass: HomeAssistant) -> Kern | None:
    for eintrag in hass.config_entries.async_entries(DOMAIN):
        if eintrag.state is ConfigEntryState.LOADED:
            return eintrag.runtime_data
    return None


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Dienste und Websocket-Befehle einmalig anmelden (sie greifen auf den geladenen Eintrag zu)."""

    async def _ausfuehren(call: ServiceCall) -> ServiceResponse:
        kern = _geladen(hass)
        if kern is None:
            raise ServiceValidationError(f"{NAME} ist nicht eingerichtet oder noch nicht geladen.")
        return await kern.async_dienst(call.service, dict(call.data))

    for name in DIENSTE:
        hass.services.async_register(
            DOMAIN, name, _ausfuehren, schema=_DIENST_SCHEMA,
            supports_response=SupportsResponse.ONLY if name in NUR_ANTWORT else SupportsResponse.OPTIONAL,
        )
    websocket_api.async_register_command(hass, ws_ort)
    websocket_api.async_register_command(hass, ws_abonnieren)
    return True


@websocket_api.websocket_command({vol.Required("type"): WS_ORT})
@websocket_api.async_response
async def ws_ort(hass: HomeAssistant, connection: Any, msg: dict[str, Any]) -> None:
    """Wo steht die Karte (Dashboard-Pfad und Name)? Für den Sprung aus anderen peBs-Karten."""
    kern = _geladen(hass)
    if kern is None:
        connection.send_error(msg["id"], "nicht_geladen", f"{NAME} ist nicht eingerichtet oder noch nicht geladen.")
        return
    orte = await kern.ort()
    eigen = orte.get("eigen") or {}
    connection.send_result(msg["id"], {"pfad": eigen.get("pfad") or "", "titel": eigen.get("titel") or "",
                                       "konto": orte.get("konto") or {}, "fahrtenbuch": orte.get("fahrtenbuch") or {}})


@websocket_api.websocket_command({vol.Required("type"): WS_ABO})
@callback
def ws_abonnieren(hass: HomeAssistant, connection: Any, msg: dict[str, Any]) -> None:
    """Meldet der Karte jede Änderung (die Karte holt dann die Daten neu)."""

    @callback
    def neu() -> None:
        connection.send_message(websocket_api.event_message(msg["id"], {"neu": True}))

    connection.subscriptions[msg["id"]] = async_dispatcher_connect(hass, SIGNAL_NEU, neu)
    connection.send_result(msg["id"])


async def async_setup_entry(hass: HomeAssistant, entry: KostenConfigEntry) -> bool:
    kern = Kern(hass, entry)
    await kern.async_laden()
    entry.runtime_data = kern
    entry.async_on_unload(kern.async_stop)
    await _karte_anmelden(hass)
    entry.async_on_unload(lambda: _karte_abmelden(hass))
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    await kern.async_start()
    return True


async def async_unload_entry(hass: HomeAssistant, entry: KostenConfigEntry) -> bool:
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)


async def _karte_anmelden(hass: HomeAssistant) -> None:
    """Karte ausliefern und auf allen Dashboards laden (keine Dashboard-Ressource nötig)."""
    merker = hass.data.setdefault(DOMAIN, {})
    if not merker.get("statisch"):
        await hass.http.async_register_static_paths(
            [StaticPathConfig(STATIC_URL, str(Path(__file__).parent / "frontend"), True)]
        )
        merker["statisch"] = True
    frontend.add_extra_js_url(hass, KARTE_URL)
    merker["karte"] = True


def _karte_abmelden(hass: HomeAssistant) -> None:
    merker = hass.data.setdefault(DOMAIN, {})
    if merker.pop("karte", False):
        frontend.remove_extra_js_url(hass, KARTE_URL)
