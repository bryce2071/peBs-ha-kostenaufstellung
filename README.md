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
- Tank- und Ladebuchungen zählen, seit es das Fahrtenbuch gibt, nur dort – ab 1.1.0 auch Tank- und Ladebelege
  (Laderechnungen), selbst wenn eine Regel oder Claude sie dem Fahrzeug zuordnet (nur von Hand Zugeordnetes zählt trotzdem).
  Davor kommen sie aus dem Konto: Tanken zum Fahrzeug, das im Fahrtenbuch der Verbrenner ist, Laden zum E-Auto.
- Schreiben zu Verträgen, deren Zahlungen als Abbuchungen kommen (Beitragsrechnung mit Lastschrift, Kfz-Steuerbescheid,
  Leasingvertrag), markiert Claude mit `nur_info` – sie stehen ohne Betrag unter „Was gemacht wurde“.

## Zuordnung

Reihenfolge – das Erste, was passt, gilt:

1. **von Hand** (Karte: „Zuordnung ändern“, „Zählt nicht mit“)
2. **Fahrtenbuch** (Tankungen → Verbrenner, Ladekosten → E-Auto)
3. **Claude** bei der Auswertung im Assistenten (`kosten: {gruppe, kategorie, was, km_stand, zeitraum, betrag, nur_info}`
   bzw. `{keine: true}`)
4. **Regeln** (Vertrag aus peBs Kontoauszüge, Name des Empfängers, Text)
5. **Stichwörter** der Gruppe – ein **Kennzeichen** passt in jeder Schreibweise („AB-CD 123“ = „AB CD 1 23“) –, der
   **Name** der Gruppe (im Beleg; bei Buchungen rund ums Auto auch kurze Namen als eigenes Wort, z. B. „Leasing XY“ in
   Empfänger, Vertrag oder Verwendungszweck), **Kategorien aus dem Konto**, die eine Gruppe für sich beansprucht
6. die **einzige passende Gruppe** (z. B. Handwerker → Haus, wenn es nur ein Haus gibt)
7. der **Standard der Kategorie** (ab 1.1.0, Zahnrad › „Wenn die Gruppe nicht erkennbar ist“): z. B. Parken & Maut →
   ein Auto. Nicht für Verträge (Leasing, Versicherung, Kfz-Steuer), Tanken/Laden und Anwaltskosten.

Die **Kategorie** kommt aus der Kategorie im Konto; bei Sammel-Kategorien („Mobilität/Auto“, „Sonstige Mobilität“,
„Steuern“) zuerst aus dem Text (Parkhaus, Maut, Automobilclub, Bußgeld, Waschanlage, Reifen …), sonst „Sonstiges“.

Was typisch für eine Gruppe ist, aber offen bleibt (Leasing, Kfz-Versicherung, Parken bei zwei Autos …), steht im
peBs Assistent unter **„Zu entscheiden“ › „Kosten zuordnen“** (Dienste `assistent_offen`/`assistent_entscheiden`):
Zahlungen eines Vertrags (`v:…`) bzw. eines Empfängers (`n:…`) als **ein** Eintrag, mit **einem Knopf je Fahrzeug**
(Aktion `g:<Gruppe>`). Bei einem Vertrag wird die Wahl eine Regel für alle seine Zahlungen, bei einem Empfänger auf
Wunsch (vorausgewählt) auch für künftige. Steht in den Zahlungen genau ein neues **Kennzeichen**, merkt sich die Gruppe
es (Feld `kennzeichen`, vorausgewählt); das Kästchen `standard` setzt den Standard der Kategorie.
Ab 1.2.0 bringt jeder Eintrag `details` mit (Darstellung ab peBs Assistent 1.46.0): jede Zahlung einzeln mit Datum,
Betrag, ganzem Verwendungszweck, Konto, Umsatzart, Kategorie im Konto, Vertrag, Kennzeichen, gekauften Artikeln
(peBs Bestellliste), Google-Kauf und Belegen, dazu `link` in die Karte von peBs Kontoauszüge (Suche nach Empfänger und
Betrag). Bei mehreren Zahlungen hat jede Zeile eigene Knöpfe (`g:<Gruppe>`, `aus` – nur diese Zahlung, von Hand);
die Knöpfe des Eintrags heißen dann „Alle → …“.
Ab 1.2.1 sagt die Meldung nach einem Knopf an einer Zahlung, welche es war (Name, Datum, Betrag) und wie viele
Zahlungen des Eintrags offen bleiben; unter „Verworfen“ stehen die zuletzt ausgeschlossenen oben, mit dem Tag des
Ausschließens.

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
- Zahnrad: Startdatum, Gruppen (anlegen, ändern, Reihenfolge, ausblenden, löschen), **Wenn die Gruppe nicht erkennbar
  ist** (Standard je Kategorie – nur bei mehreren Gruppen einer Art), Regeln, Stand der Quellen
- Formular „Zuordnen“: auf Wunsch Regel (Vertrag, Empfänger), **Kennzeichen merken**, **Standard der Kategorie**
- Sprung aus anderen Karten: `window.pebsKosten.oeffnen(hass, { dokument | key | gruppe })` bzw.
  `?pebs_kosten=<Posten>` / `?pebs_kosten_gruppe=<Gruppe>`

## Dienste

| Dienst | Zweck |
|---|---|
| `daten` | alles für die Karte (nur Antwort) |
| `aktualisieren` | Quellen jetzt neu lesen |
| `zuordnen` | `key`/`keys`, `gruppe`, `kategorie` – oder `aus`, `zurueck`; mit `regel` (vertrag, name, text) für alle passenden; `kennzeichen` (merken), `standard` (Standard der Kategorie) |
| `eintrag` | eigener Eintrag: `datum`, `gruppe`, `kategorie`, `was`, `betrag` (leer = Chronik), `km`, `notiz`, `jahr`; `id` + `loeschen` |
| `gruppe` | Gruppe anlegen/ändern (`name`, `art`, `icon`, `fahrtenbuch` e/v, `stichwoerter`, `konto`, `notiz`, `aus`, `nach`) oder `loeschen` |
| `regel` | Regel löschen (`id`, `loeschen`) |
| `notiz` | Notiz an einem Posten (`key`, `text`) |
| `einstellungen` | `ab` (Startdatum) oder `standard` ({Kategorie: Gruppe}, leer = selbst entscheiden) |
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
