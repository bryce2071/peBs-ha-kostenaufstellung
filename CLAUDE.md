# Hinweise für Claude

## Versionsnummern und Releases

- Jede Änderung an `custom_components/` bekommt eine neue Versionsnummer `x.y.z`: Fehlerbehebung → z, neue Funktion → y, große Umstellung → x.
- Die Nummer steht an diesen Stellen und muss überall gleich sein (der Test `tests/test_paket.py` prüft das):
  - `custom_components/pebs_kostenaufstellung/manifest.json` („version“)
  - `custom_components/pebs_kostenaufstellung/const.py` (`VERSION`)
  - `custom_components/pebs_kostenaufstellung/frontend/pebs-kostenaufstellung-karte.js` (`VERSION`)
- Nach dem Push auf `main` legt die Action „Release“ (`.github/workflows/release.yml`) Tag und GitHub-Release mit dieser Nummer an (ohne „v“). Die Commit-Texte seit dem letzten Release werden zu den Release-Notes – deshalb als Betreff „x.y.z: Was ist neu“ und darunter kurz auf Deutsch, was sich ändert.
- Ohne neue Nummer gibt es kein Release, und der Marketplace in Home Assistant bietet kein Update an. Tags und Releases nicht von Hand anlegen oder verschieben.
- In Home Assistant installieren: warten, bis GitHub das Release zeigt (`git ls-remote --tags origin`), dann im Marketplace `update_information` und `download` für dieses Repo, danach Home Assistant neu starten.

## Datenschutz

- Das Repo ist öffentlich: keine echten Namen, Beträge, Kennzeichen, Buchungstexte oder Dokumenttexte in Code, Tests oder Commits. Tests nutzen den erfundenen Haushalt in `tests/conftest.py` (Musterstadt, Benziner, Stromer).
- Die Integration liest nur – Belege, Buchungen und Fahrtenbuch bleiben in ihren Integrationen.

## Aufbau

- Reine Logik ohne Home Assistant (`python -m pytest tests`): `logik.py` – Posten bauen (`posten_bauen`: Dokumente mit ihren Buchungen, Buchungen ohne Dokument, Tankungen, Ladekosten je Monat, eigene Einträge; `_paare_finden` als Sicherheitsnetz gegen doppelt Gezähltes), zuordnen (`zuordnen`, Reihenfolge im Docstring und im README), Jahresbeiträge (`jahresbeitrag_erkennen`, `anteile`), auswerten (`auswerten`: je Gruppe und Jahr Summe, Kategorien, Ø, Monatsreihen bezahlt/verteilt, €/km), Entscheidungen für den Assistenten (`entscheidungen`, `entscheiden`), Speicher prüfen (`speicher_sauber`), Gruppen und Einträge ändern.
- Ab 1.1.0: Kennzeichen (`logik.kennzeichen`, `_kz_kompakt`; Posten-Feld `kennzeichen` nur in
  `KENNZEICHEN_KATEGORIEN`, sonst sind es Parkplatznamen), Stichwort-Kennzeichen passen in jeder Schreibweise
  (`_wort_passt`); kurze Gruppennamen nur bei Auto-Buchungen (`_name_passt`); Sammel-Kategorien im Konto
  (`KONTO_ALLGEMEIN`): Kategorie zuerst aus dem Text; Standard je Kategorie in `einstellungen.standard`
  (`standard_setzen`, nicht für `STANDARD_NICHT`); „Zu entscheiden“ bündelt je Vertrag (`v:`) und Empfänger (`n:`,
  `_buendel`), Knöpfe je Fahrzeug (`g:<Gruppe>` aus `vorschlag.gruppen`), Felder `kennzeichen`/`standard`.
- Ab 1.2.0: Details je Eintrag (`_detail`, `_buchung_mehr` – Felder der Buchung, die nur angezeigt werden), Sprung in
  peBs Kontoauszüge über `Kern.ort()` (`_suchtext`: erstes Wort und Betrag). Das Feld `details` zeigt der peBs
  Assistent ab 1.46.0 – ändert sich dort der Aufbau, hier mitziehen.
- Ab 1.2.1: Meldungen nennen die Zahlung (`_zahlung_text`) und was im Eintrag offen bleibt (`_rest_text`); „Verworfen“
  nach dem Zeitpunkt des Ausschließens (`zuordnungen[key].zeit`, höchstens `VERWORFEN_MAX`).
- Kategorien stehen fest in `const.KATEGORIEN` (Reihenfolge zählt, die Karte bekommt sie über `daten`). Neue Kategorien hinten vor „sonstiges“ anfügen; Kennungen nie ändern (stehen in Zuordnungen und Regeln).
- Home-Assistant-Teil: `quellen.py` (Dienste der anderen Integrationen), `kern.py` (Speicher `.storage/pebs_kostenaufstellung`, Zeitplan, Signale, Dienste, Fundstellen der Karten), `__init__.py` (Dienste, Websocket `pebs_kostenaufstellung/ort` und `/abonnieren`, Karte), `sensor.py`, `config_flow.py`, Karte in `frontend/`.
- Rechnen läuft im Hintergrund-Thread auf einer Kopie (`Kern._rechnen`) – die Logik darf nichts aus Home Assistant anfassen.

## Zusammenspiel mit anderen peBs-Integrationen (dort mitziehen, wenn sich etwas ändert)

- **peBs Assistent** (ab 1.45.0): liest `pebs_assistent.kosten_belege` (Felder siehe `logik.kosten_beleg` dort); der Assistent holt `gruppen` für Claude (`kosten_gruppen`, Regeln `KOSTEN_ANLEITUNG` im Assistenten) und `zuordnungen` für den Chip in seiner Karte; „Zu entscheiden“ über `assistent_offen`/`assistent_entscheiden` (Felder `typ: "auswahl"` mit `optionen`). Signal `pebs_assistent_neu` → nur die Dokumente neu lesen.
- **peBs Kontoauszüge**: `pebs_kontoauszuege.daten` (`kategorien_namen`) und `buchungen` (`kategorie`, `von`, `auswertung`, `ids`, `suche`, Seiten); Felder der Buchung wie `buchungen.kurz` dort (`belege` mit `quelle: pebs_assistent`). Signal `pebs_kontoauszuege_neu`, Ereignis `pebs_kontoauszuege_import`.
- **Fahrtenbuch**: `fahrtenbuch.liste` (`namen` e/v, `seit`, `tankungen`, `uebersicht` mit `mg`/`astra` → hier `e`/`v`). Signal `fahrtenbuch_aktualisiert` (kommt oft – 4,5 Minuten gesammelt).
- Karte: die Bausteine „Rückmeldung beim Speichern“, „Animierter Aktualisieren-Knopf“, „✕ zum Leeren“, „Markieren und kopieren“ und „Weitergeben“ sind dieselben wie in allen peBs-Karten (zuletzt aus peBs Kontoauszüge 1.24.0 übernommen) – Änderungen dort hierher mitziehen.
