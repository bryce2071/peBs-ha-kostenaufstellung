# peBs Kostenaufstellung

Home-Assistant-Integration: alle Ausgaben je **Gruppe** (Fahrzeug, Haus, Rechtsstreit …) und **Kategorie** (Benzin,
Laden, Leasing, Versicherung, Kfz-Steuer, Werkstatt, Reifen, TÜV, Handwerker …) – gesammelt aus den anderen
peBs-Integrationen, mit Summen, Ø pro Monat und Jahr, Diagrammen je Monat und bei Fahrzeugen den Kosten je km.

## Woher die Posten kommen

| Quelle | Was | Wie |
|---|---|---|
| **peBs Assistent** (ab 1.45.0) | Rechnungen und Belege mit Betrag | Dienst `pebs_assistent.kosten_belege`; Claude ordnet bei der Auswertung zu (Feld `kosten`) |
| **peBs Kontoauszüge** | Buchungen der passenden Kategorien (Mobilität, Kfz- und Gebäudeversicherung, Steuern, Wohnen/Renovieren …) | Dienst `pebs_kontoauszuege.buchungen`, ab dem Startdatum, ohne Umbuchungen |
| **Fahrtenbuch** | Tankungen (Verbrenner), Ladekosten je Monat (E-Auto), km je Monat | Dienst `fahrtenbuch.liste` |
| **Eigene Einträge** | bar Bezahltes, „Was gemacht wurde“ ohne Betrag (z. B. Radmuttern nachgezogen, mit km-Stand) | Karte bzw. Dienst `eintrag` |

Die Integration **liest nur** – in den anderen Integrationen ändert sie nichts.

### Einmal gezählt

- Rechnung und Abbuchung derselben Zahlung sind **ein** Posten: über den Zahlungsabgleich des Assistenten (bzw. den
  Beleg an der Buchung), sonst gleicher Betrag, höchstens 14 Tage auseinander und ähnlicher Name (glatte Beträge nur mit
  passendem Namen).
- Tank- und Ladebuchungen zählen, seit es das Fahrtenbuch gibt, nur dort. Davor kommen sie aus dem Konto: Tanken zum
  Fahrzeug, das im Fahrtenbuch der Verbrenner ist, Laden zum E-Auto.
- Schreiben zu Verträgen, deren Zahlungen als Abbuchungen kommen (Beitragsrechnung mit Lastschrift, Kfz-Steuerbescheid,
  Leasingvertrag), markiert Claude mit `nur_info` – sie stehen ohne Betrag unter „Was gemacht wurde“.

## Zuordnung

Reihenfolge – das Erste, was passt, gilt:

1. **von Hand** (Karte: „Zuordnung ändern“, „Zählt nicht mit“)
2. **Fahrtenbuch** (Tankungen → Verbrenner, Ladekosten → E-Auto)
3. **Claude** bei der Auswertung im Assistenten (`kosten: {gruppe, kategorie, was, km_stand, zeitraum, betrag, nur_info}`
   bzw. `{keine: true}`)
4. **Regeln** (Vertrag aus peBs Kontoauszüge, Name des Empfängers, Text)
5. **Stichwörter** der Gruppe (z. B. Kennzeichen), **Kategorien aus dem Konto**, die eine Gruppe für sich beansprucht,
   der **Name** der Gruppe im Beleg
6. die **einzige passende Gruppe** (z. B. Handwerker → Haus, wenn es nur ein Haus gibt)

Was typisch für eine Gruppe ist, aber offen bleibt (Leasing, Kfz-Versicherung, Werkstatt bei zwei Autos …), steht im
peBs Assistent unter **„Zu entscheiden“ › „Kosten zuordnen“** (Dienste `assistent_offen`/`assistent_entscheiden`):
Zahlungen eines Vertrags als **ein** Eintrag – die Wahl wird eine Regel für alle Zahlungen dieses Vertrags.

## Karte

`custom:pebs-kostenaufstellung-karte` – wird automatisch auf allen Dashboards geladen.

```yaml
type: custom:pebs-kostenaufstellung-karte
titel: Kostenaufstellung   # optional
arten: [fahrzeug]          # optional: nur Fahrzeuge (z. B. im Dashboard der Autos) – fahrzeug, haus, sonstiges
gruppen: [Kombi]           # optional: nur diese Gruppen
ansicht: gruppen           # optional: gruppen oder kategorien
```

- Zeitraum (Jahr oder „Alle“), Umschalter **Gruppen / Kategorien**, Suche (mit ✕), „+ Eintrag“
- Überblick: Summe, Ø pro Monat und Jahr, Säulen je Monat (umschaltbar: **Jahresbeiträge verteilen**), Fahrzeuge im
  Vergleich (€/km)
- je Gruppe aufklappbar: Kennzahlen, Säulen je Monat nach Kategorie, Kategorien mit Summe → Posten (Quelle, Zuordnung,
  Notiz, Links zum Beleg im Assistenten und in die Kontoauszüge), **Was gemacht wurde** (Chronik)
- Zahnrad: Startdatum, Gruppen (anlegen, ändern, Reihenfolge, ausblenden, löschen), Regeln, Stand der Quellen
- Sprung aus anderen Karten: `window.pebsKosten.oeffnen(hass, { dokument | key | gruppe })` bzw.
  `?pebs_kosten=<Posten>` / `?pebs_kosten_gruppe=<Gruppe>`

## Dienste

| Dienst | Zweck |
|---|---|
| `daten` | alles für die Karte (nur Antwort) |
| `aktualisieren` | Quellen jetzt neu lesen |
| `zuordnen` | `key`/`keys`, `gruppe`, `kategorie` – oder `aus`, `zurueck`; mit `regel` (vertrag, name, text) für alle passenden |
| `eintrag` | eigener Eintrag: `datum`, `gruppe`, `kategorie`, `was`, `betrag` (leer = Chronik), `km`, `notiz`, `jahr`; `id` + `loeschen` |
| `gruppe` | Gruppe anlegen/ändern (`name`, `art`, `icon`, `fahrtenbuch` e/v, `stichwoerter`, `konto`, `notiz`, `aus`, `nach`) oder `loeschen` |
| `regel` | Regel löschen (`id`, `loeschen`) |
| `notiz` | Notiz an einem Posten (`key`, `text`) |
| `einstellungen` | `ab` (Startdatum) |
| `gruppen` | Gruppen und Kategorien für Claude (nur Antwort; holt der Assistent) |
| `zuordnungen` | Zuordnung je Dokument des Assistenten (nur Antwort; Chip in dessen Karte) |
| `assistent_offen`, `assistent_entscheiden` | „Zu entscheiden“ im peBs Assistent |

Sensor `sensor.pebs_kostenaufstellung`: Ausgaben im laufenden Jahr, je Gruppe Summe, Ø pro Monat und €/km in den
Attributen.

## Installation

Marketplace (HACS) → Benutzerdefiniertes Repository `https://github.com/bryce2071/peBs-ha-kostenaufstellung`
(Integration) → herunterladen → Home Assistant neu starten → Einstellungen › Geräte & Dienste › Integration hinzufügen ›
„peBs Kostenaufstellung“. Beim ersten Lesen legt sie die Fahrzeuge aus dem Fahrtenbuch und „Haus“ als Gruppen an.

Lizenz: MIT
