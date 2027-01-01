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
- Ab 1.3.0 Personen: Art `person` (`const.ART_PERSON`), Felder `person`, `konten_auto`, `konten`, `konto_kategorien`
  (`gruppe_neu`); Kategorien nur für Personen (`const.PERSON_KATEGORIEN`, auch in `STANDARD_NICHT`; `konto_haupt` =
  Hauptkategorie im Konto als Rückfall). `kategorien_fuer(None)` heißt jetzt alle, `ALLGEMEIN` alle außer denen nur für
  Personen (so rechnet `_kategorie_fuer(p, None)` – Fahrzeug und Haus wie vor 1.3.0), `NUR_PERSON` nur die für
  Personen. Zuordnen: Beleg mit `person`/`person_von` aus dem Assistenten (`_person_zuordnen`, Schritt 5b vor
  Stichwort/Name; Claude-Person nur mit Kategorie für Personen, nie bei Fahrzeug-/Haus-Titel – `_titel_fahrzeug_haus`),
  Buchung vom Konto einer Person (Schritt 6b, `person_konten`, `person_kategorie_buchung`); Personen nie in `passend`
  (einzig/Standard/Knöpfe). `personen_anlegen` einmal (`sp["personen_v"]`), Haushalt = Personen in Home Assistant
  (`Kern.haushalt`), Konten aus `pebs_kontoauszuege.daten` (Teil `konten`, `quellen.konten_holen`); von den Konten
  der Personen liest `quellen.konto_holen` nur Buchungen mit Kategorie für Personen. Test: `tests/test_personen.py`
  (erfundener Haushalt Anna, Ben, Mia).
- Ab 1.4.0: Kategorien aus dem Konto je Gruppe als Liste (`logik.konto_liste` – Namen können Kommas enthalten, im Text
  trennt ein Komma nur vor dem nächsten „Haupt/…“, höchstens `MAX_KONTO_KATEGORIEN`); `daten.kategorien_im_konto` (nicht `konto_kategorien` – das ist bei Personen etwas anderes) = alle
  Namen aus `pebs_kontoauszuege.daten` (`Kern.konto_namen`, gelesen mit den Buchungen). Karte: Chips + Suchfeld mit
  Vorschlägen (`_kontoFeldHtml`, `_kontoTreffer`, `_kontoNeuZeigen` zeichnet nur Chips und Vorschläge neu, damit Fokus
  und Tastatur bleiben; `mousedown` auf Vorschlag/✕ verhindert das Verlassen des Felds).
- Ab 1.5.0 mehrere auf einmal: Karte – Haken je Posten (`_wahl`, nicht für `quelle: hand`), „Alle markieren“ je Liste
  (`_listeHtml`/`_listen`, alle gerade gezeigten), Suche in „Ohne Gruppe“/„Zählt nicht mit“ (`_listenSuche`,
  `_passtListe`; Suchtext `_suchText` auch für die Suche oben), Leiste unten (`_wahlLeisteHtml`, sticky – deshalb
  `ha-card { overflow:clip }`, nicht hidden), Kästchen nur, wenn sie für alle passen (`_wahlOptionen`). Integration:
  `zuordnen` mit `regel` auch für mehrere `keys` (`logik.regel_zuordnen`: alle mit demselben Vertrag bzw. Namen, sonst
  Fehler; von Claude/Fahrtenbuch Zugeordnetes – `VOR_REGELN` – bekommt die Wahl von Hand), Meldungen mit Anzahl;
  `daten` liefert `vertrag` mit. Test: `test_kern.test_mehrere_auf_einmal`.
- Ab 1.7.0 Kassenzettel (peBs Einkäufe): Quelle `einkauf` (`logik._einkauf_posten`, Schlüssel
  `einkauf:<Bon>:<slug Person>:<Kategorie>`, Kategorie über `einkauf_kategorie` – Kategorie im Konto, sonst
  `const.EINKAUF_KATEGORIEN`, sonst Sonstiges; neue Kategorie für Personen `lebensmittel` ohne Konto und Stichwörter),
  zugeordnet in `_zuordnen_einer` direkt nach „von Hand“ (Schritt 1b, `person_gruppe`, sonst „ignoriert“). Danach
  `einkauf_abgleichen` (in `Kern._rechnen_sync` nach `zuordnen`): Buchungen und Teile mit Bon (`_bon_felder`: `bon`,
  `bon_teil`, `bon_dok`, `bon_paperless`) werden „doppelt“, wenn der Beleg des Bons zählt oder ausgeschlossen ist
  (`_dok_zum_bon`: Kennung des Bons = Dokument, sonst Paperless); Posten „einkauf“ (zugeordnet oder aus) kürzen den
  Beleg bzw. die Buchungen (`_anteil_buchung` – bildet die Aufteilung von peBs Kontoauszüge `einkaeufe.teile_berechnen`
  nach: Teil = Artikel seiner Kategorie im Konto, „“ = Kategorie der Buchung; ändert sich die Aufteilung dort, hier
  mitziehen), `einkauf_abzug` am Posten, ganz gedeckt (Rest < `EINKAUF_REST`) → Stand „einkauf“. Teile einer Buchung
  gehören zum Beleg ihrer ganzen Buchung (`_teil_von`), die aufgeteilte ganze Buchung zählt nie neben ihren Teilen;
  ein Beleg, der von selbst einer Person gilt (nicht `hand`/`regel`), wird bei bekanntem Bon „einkauf“ (Schritt 3),
  `_paare_finden` lässt Buchungen mit Bon aus. Stände „einkauf“ und „doppelt“ zeigt die Karte nicht (nur in Details
  und im Chip des Assistenten). Tests: `tests/test_einkaeufe.py` (erfundene Daten).
- Ab 1.7.1: `gruppe_finden` und `kategorie_finden` vergleichen die Kennung zuerst unverändert – `norm()` macht aus „_“
  ein Leerzeichen, sonst finden sich Kennungen wie `g_…` nur über den Namen (nach dem Umbenennen gar nicht, bei
  ähnlichen Namen die falsche Gruppe). Kennungen nie über `norm()` allein vergleichen. Test:
  `test_logik.test_kennung_genau_auch_nach_umbenennen`.
- Ab 1.8.0 Parken & Maut auch für Gruppen „Sonstiges“ (`parken.arten` = fahrzeug, sonstiges): In
  `_zuordnen_einer` zählt „sonstiges“ für `art_bedarf` nicht mit (`eigen`), damit Parken eine Auto-Buchung bleibt
  (kurze Fahrzeugnamen, Schritt 6); in Schritt 8 kommen Gruppen „Sonstiges“ zu `passend`, wenn die Kategorie außer zu
  `art_bedarf` nur noch zu „sonstiges“ gehört (Parken, Steuern & Abgaben – dort wie vorher). Folge: ein Auto plus eine
  Gruppe „Sonstiges“ → Parken nicht mehr „einzig“. Karte: `_kandidaten(kat)` bildet `passend` nach (Art in
  `kat.arten`, ohne Personen/Ausgeblendete); Standard-Zeilen beim Zahnrad und der Standard-Haken (`_standardMoeglich`)
  nur bei mehreren Kandidaten. Tests: `test_erkennen.test_parken_auch_in_eigener_gruppe_sonstiges`,
  `test_parken_ein_auto_und_gruppe_sonstiges`.
- Ab 1.9.0 Datei unter „Zu entscheiden“: `logik._dok_felder` (`dokument` = Kennung im peBs Assistenten bei Beleg und
  Kassenzettel bzw. `beleg_dok` aus den Belegen einer Buchung mit `quelle: pebs_assistent`; `paperless_id` bei Beleg,
  Kassenzettel, Tankbeleg) – am Eintrag bei einer Zahlung, sonst je Zeile der Details (`_detail(…, mit_dok=True)`);
  Einträge mit mehreren Zahlungen haben `paperless_id: None`. Angezeigt im Assistenten (ab 1.52.0), ohne Datei dort
  „Beleg suchen“ (ab 1.53.0).
- Ab 1.15.0 Gesamtkosten je Fahrzeug: Gruppen-Felder `aufteilen` (Art fahrzeug ohne Fahrtenbuch oder sonstiges) und
  `finanzierung` (`const.FINANZIERUNG`). `auswerten` liefert `aufteilung` (`gruppen`, `fahrzeuge`) und `anteil` = der
  Anteil EINES Fahrzeugs (gleiche Form wie eine Gruppe, Schlüssel „Gruppe|Kategorie“); Gruppen und `gesamt` bleiben
  unverändert, damit nichts doppelt zählt. Zusammengerechnet wird in der Karte: `_voll(g)` (Summen, €/km), `_vollReihe`
  (Diagramm, Schlüssel `_anteil`), `_vergleichHtml`, `_anteilHtml`, `_bereicheHtml` (`const.BEREICHE`, Feld `bereich` der
  Kategorie; `nur` = e/v/leasing). Knöpfe: `einstellungen.vollkosten` (`energie`, `allgemein`), Dienst `einstellungen`.
  Eine Karte mit `arten: [fahrzeug]` zeigt auch aufgeteilte Gruppen „Sonstiges“. Sensor: `gesamt` je Fahrzeug
  (immer mit beidem). Neue Kategorien zulassung, anschaffung, rueckgabe, wallbox, autodienste.
- Ab 1.16.0 Kosten je 100 km: `logik.km_staende` (Reihenfolge und Quellen im Docstring; km aus Belegen nie – dort stand
  schon eine Kundennummer) und `km_zwischen` (dazwischen gleichmäßig, außerhalb mit dem Schnitt → `km_geschaetzt`, wenn mehr
  als `KM_LUECKE_TAGE` fehlen). Gruppen-Feld `km_sensor`, gelesen in `quellen.km_holen` (Langzeitstatistik, Monatsenden und
  Wert jetzt; `q["km"]`). `auswerten` liefert je Jahr `km`, `eur_km` = Summe/km (ohne Anteil), `km_geschaetzt`, je Gruppe
  `km_von`/`km_bis`; `km_monate`/`km_kosten` gibt es nicht mehr. Karte: `v.eur_100`, `_ergebnisHtml`, `_tab100`. Sensor:
  `km`, `eur_100km`, `eur_km` jetzt mit Anteil.
- Ab 1.17.0 Beiträge nach Zeitraum: `zeitraeume_bestimmen` (läuft in `jahresbeitrag_erkennen`; Reihenfolge im Docstring:
  Buchungstext, Abstand der Zahlungen je Vertrag, Beleg, sonst Jahresbeitrag ab dem Monat der Zahlung `bezahlt`). Je Jahr
  `kategorien_v`/`summe_v` = was auf die Monate des Jahrs entfällt; damit rechnen Gesamtkosten, Anteil, `eur_km` und
  Sensor. `summe`/`kategorien` bleiben nach Datum („Ausgaben“, „Je Monat“). Karte: `_imZeitraum` zeigt Beiträge der
  Fahrzeuge in jedem Jahr, für das sie gelten, `_davon` den Betrag dafür; das Diagramm im Fahrzeug ist immer verteilt.
  Test: `test_beitraege_nach_zeitraum`.
- Ab 1.18.0 „bei gleicher Kilometerzahl“: Karte `_gleicheKm` (Energie wächst mit den km, der Rest bleibt; bei geschätzten km
  mit den gemessenen Kosten aus `fahrtenbuch.liste` → `summe_gesamt.astra.eur100`, hier `fahrtenbuch.eur_100.v`), angezeigt
  in `_ergebnisHtml` in der Kachel und als Satz darunter, bezogen auf das meistgefahrene Fahrzeug.
- Ab 1.19.0 „auf gleichem Nenner“: `_nennerHtml` unter dem Satz zur gleichen Kilometerzahl – alles, ohne Raten
  (`leasing`, `anschaffung`), nur Energie; der Text entsteht aus den Zahlen (bis zu drei Kostenarten ab 0,50 € je 100 km),
  nichts fest behaupten. Nur mit eingeschaltetem „Tanken & Laden“.
- Ab 1.20.0 Prognose der Gesamtsumme: Gruppen-Felder `gesamt_eur`, `gesamt_km`, `gesamt_von`, `gesamt_bis` (Zahl/Datum oder
  Sensor, z. B. aus peBs Leasingrechner) und `restwerte` ([[Datum, €]], gesetzt über `restwert`/`restwert_am`; der Wert von
  heute wird jährlich neu geschätzt). `logik.prognose` löst sie auf (`daten()["prognose"]`), gerechnet wird in der Karte
  (`_prognoseHtml`): Raten/Kaufpreis − Wert + feste Kosten je Monat × Dauer + Energie je km. Die Jahressummen oben bleiben
  davon unberührt (Wunsch des Nutzers). Test: `test_prognose_gesamtsumme`.
- Ab 1.20.1 Hänger beseitigt (Wunsch des Nutzers vom 30.12.2026; Messung in peBs Logs-Auswertung, Reiter „Tempo“: je 1–3,5
  Sekunden Stillstand in `norm`/`kat_norm`): `quellen.konto_holen` prüfte jede Buchung der Personen-Konten im Hauptablauf
  mit `person_kategorie_buchung`. Seitdem läuft das Prüfen (`nur`) im Hintergrund-Thread, und `norm` merkt sich
  Ergebnisse (`_norm`, `NORM_MERKEN`). Regel: nichts, was über alle Buchungen oder Posten vergleicht, im Hauptablauf rechnen.
  Tests: `test_norm_merkt_sich_ergebnisse`, `test_buchungen_der_personen_im_hintergrund`.
- Kategorien stehen fest in `const.KATEGORIEN` (Reihenfolge zählt, die Karte bekommt sie über `daten`). Neue Kategorien hinten vor „sonstiges“ anfügen; Kennungen nie ändern (stehen in Zuordnungen und Regeln).
- Home-Assistant-Teil: `quellen.py` (Dienste der anderen Integrationen), `kern.py` (Speicher `.storage/pebs_kostenaufstellung`, Zeitplan, Signale, Dienste, Fundstellen der Karten), `__init__.py` (Dienste, Websocket `pebs_kostenaufstellung/ort` und `/abonnieren`, Karte), `sensor.py`, `config_flow.py`, Karte in `frontend/`.
- Rechnen läuft im Hintergrund-Thread auf einer Kopie (`Kern._rechnen`) – die Logik darf nichts aus Home Assistant anfassen.

## Zusammenspiel mit anderen peBs-Integrationen (dort mitziehen, wenn sich etwas ändert)

- **peBs Assistent** (ab 1.45.0): liest `pebs_assistent.kosten_belege` (Felder siehe `logik.kosten_beleg` dort; ab
  Assistent 1.47.0 `person` und `person_von` hand|claude – „“ mit hand = „niemand Bestimmtes“); der Assistent holt `gruppen` für Claude (`kosten_gruppen`, Regeln `KOSTEN_ANLEITUNG` im Assistenten) und `zuordnungen` für den Chip in seiner Karte; „Zu entscheiden“ über `assistent_offen`/`assistent_entscheiden` (Felder `typ: "auswahl"` mit `optionen`). Signal `pebs_assistent_neu` → nur die Dokumente neu lesen.
- **peBs Kontoauszüge**: `pebs_kontoauszuege.daten` (`kategorien_namen`) und `buchungen` (`kategorie`, `von`, `auswertung`, `ids`, `suche`, Seiten); Felder der Buchung wie `buchungen.kurz` dort (`belege` mit `quelle: pebs_assistent`). Signal `pebs_kontoauszuege_neu`, Ereignis `pebs_kontoauszuege_import`.
- **peBs Einkäufe** (ab 1.7.0, Einkäufe ab 1.1.0): `pebs_einkaeufe.personen` (`ab`; je Bon `id`, `dok`,
  `paperless_id`, `datum`, `haendler`, `summe`, `karte`, `buchung`, `buchung_betrag`, `aufteilung`, `personen` mit
  `teile` je Kategorie und Kategorie im Konto – siehe `logik.personen_fuer_kosten` dort). Signal `pebs_einkaeufe_neu`;
  der Sprung in deren Karte über `window.pebsEinkaeufe.oeffnen(hass, { bon })`. Ändern sich Felder oder Antwort, hier
  (`quellen.einkaeufe_holen`, `logik._einkauf_posten`, `logik.einkauf_abgleichen`) mitziehen.
- **Fahrtenbuch**: `fahrtenbuch.liste` (`namen` e/v, `seit`, `tankungen`, `uebersicht` mit `mg`/`astra` → hier `e`/`v`). Signal `fahrtenbuch_aktualisiert` (kommt oft – 4,5 Minuten gesammelt).
- Karte: die Bausteine „Rückmeldung beim Speichern“, „Animierter Aktualisieren-Knopf“, „✕ zum Leeren“, „Markieren und kopieren“ und „Weitergeben“ sind dieselben wie in allen peBs-Karten (zuletzt aus peBs Kontoauszüge 1.24.0 übernommen) – Änderungen dort hierher mitziehen.

## Position halten (gemeinsamer Baustein)

- `PebsPosition` steht vor den übrigen gemeinsamen Bausteinen und ist in allen peBs-Karten gleich (zuletzt aus peBs
  Kostenaufstellung 1.6.0) – Änderungen in allen Karten mitziehen. Eingebunden mit `PebsPosition.anbinden(this.shadowRoot)`
  direkt nach `attachShadow`: Was angetippt wurde, bleibt beim Neuzeichnen an seiner Stelle (verschwindet es, rückt das
  Nächste nach); ohne Tippen bleibt stehen, was oben im Bild ist. Eigenes Rollen, Mausrad, Tasten und eine Größenänderung
  des Bildes (Handy-Tastatur) beenden den Halt.
- Von selbst rollt die Karte nur über `PebsPosition.zeigen(el)`: nur so weit, dass der Anfang zu sehen ist
  (`{ ganz: true }`: das ganze Element, wenn es passt) – kein `scrollIntoView` mit `block: "start"`/`"center"`, nie von
  selbst ganz nach oben. `{ oben: true }` nur für Sprünge aus einer anderen Karte (Link mit Parameter).
- `PebsPosition` ab 1.11.2: fängt `wurzel.innerHTML = …` ab und hält die Höhe der Karte, bis die neue `ha-card` ihren
  Inhalt zeigt (Lit zeichnet erst im nächsten Microtask – vorher rollte die Seite beim Tippen ganz nach oben); beim
  Tippen gelten zuerst Elemente mit `data-…`/`id`, dann erst Klassen. Gleich in allen peBs-Karten (seit 24.12.2026).

## ✕ zum Leeren (gemeinsamer Baustein)

- Regel für alle peBs-Karten (Wunsch des Nutzers vom 8.12.2026): in jedem Eingabe- und Suchfeld ein ✕ zum Löschen des
  Eingetippten. `PebsLeeren` in `custom_components/pebs_kostenaufstellung/frontend/pebs-kostenaufstellung-karte.js`
  steht vor „Markieren und kopieren“ und ist in allen peBs-Karten mit Eingabefeldern gleich – Änderungen in allen
  Karten mitziehen; für neue Karten unverändert aus einer bestehenden nehmen. Eingebunden mit
  `PebsLeeren.anbinden(this.shadowRoot)` in `KostenKarte`. Neue Felder brauchen nichts: Der Baustein kennzeichnet sie
  selbst (MutationObserver, Attribut `data-pebs-x`).
- Verhalten: Steht etwas im Feld, zeigt es rechts ein ✕ – in Suchfeldern immer (`type="search"` oder „such“, „search“,
  „filter“ in Name, Klasse, Platzhalter bzw. `data-*` → `data-pebs-x="suche"`), in anderen Feldern nur mit Fokus, am
  Rechner auch beim Darüberfahren. Schmale Felder (unter 110 px, `data-pebs-x-eng`) bekommen ein kleineres ✕,
  mehrzeilige eins oben rechts (links vom Rollbalken). Tipp aufs ✕: Feld leer, `input` sofort, `change` beim Verlassen
  des Felds wie beim Tippen – oder sofort, wenn es nicht ausgewählt war; ein nicht ausgewähltes Suchfeld bekommt dabei
  keinen Fokus (am Handy geht keine Tastatur auf). Strg+Z gleich danach holt den Text zurück.
- Technik: Das ✕ ist ein Hintergrundbild im Feld (kein zusätzliches Element, das Layout bleibt); der Tipp in seinen
  Bereich wird in der Capture-Phase der Wurzel abgefangen (`pointerdown`, `mousedown`, `click`). Felder ohne
  Platzhalter bekommen `placeholder=" "`, damit `:placeholder-shown` „leer“ erkennt. Seit 28.12.2026 (Version 1.14.1)
  prüft auch `mousedown` den Tipp, wenn kein `pointerdown` ankam – am Handy schluckt der Griff zum Vergrößern
  niedriger Textfelder (unten rechts, für Finger rund 30 px groß) sonst die Berührung, nur `mousedown` und `click`
  kommen an.
- Ohne ✕ bleiben Datum und Uhrzeit, Haken, Schieber und Dateiauswahl, schreibgeschützte Felder und Felder mit
  `data-pebs-x="aus"` – für Felder mit eigenem Knopf zum Leeren (hier keins).
- Erklärt zugeklappt unter „Wichtig zu wissen“ (Punkt „✕ zum Leeren“, seit 1.14.2).

## peBs-Verbund (ab 1.11.0)

- Zentrale im peBs Assistenten (ab 1.69.0, Beschreibung dort in `docs/verbund.md`). Keine eigenen Einträge im Verbund
  (kein `verbund_eintraege`) – die Kostenaufstellung sagt nur, wo etwas zählt. `logik.verbund_bezuege(p)`: `buchung:`
  (je Buchung des Postens, höchstens 20), `dokument:` (Beleg bzw. Kassenzettel `dok`, `beleg_dok`, `bon_dok`),
  `paperless:` (`paperless_id`, `bon_paperless`), `vertrag:` (Vertrag aus peBs Kontoauszüge). Dienst `verbund_suchen`
  (nur Antwort, `logik.verbund_suchen`): je Posten und passendem Bezug ein Treffer „Kosten: Gruppe · Kategorie“ (bzw.
  `_VB_STAND`: noch ohne Gruppe, zählt nicht mit, Fahrtenbuch, Kassenzettel, doppelt; „ignoriert“ nie – wie in der
  Karte), die neuesten zuerst, auch für `vertrag:` je Zahlung (ab 1.11.1; die Zentrale zeigt gleiche Treffer je Eintrag
  einmal und fasst gleiche Titel ab Assistent 1.73.2 zu einer Zeile mit Anzahl, Zeitraum und Summe zusammen – vorher
  stand hier eine eigene Zeile je Vertrag, die neben den Zahlungen doppelt zählte).
  „Zu entscheiden“: Einträge tragen `bezuege` (alle Posten des Bündels, höchstens 40) – der peBs Assistent (ab 1.73.0)
  zeigt darunter „Dazu in anderen Integrationen“. Karte: `daten` liefert je Posten `bezuege`; gemeinsamer Baustein
  `PebsVerbund` (gleich in allen peBs-Karten, nach „Weitergeben“), Zeile `_verbundHtml(p)` unter den Details eines
  aufgeklappten Postens (Schlüssel aus „Weitergeben“ `kosten:<key>`). Hilfe „Wichtig zu wissen“. Test:
  `tests/test_verbund.py`.

## Zeitgeber erst nach dem Start (ab 1.11.3, gemeinsamer Baustein)

- `nach_start.py` ist in allen Integrationen mit diesem Baustein gleich (Änderungen überall mitziehen): `async_call_later`
  und `async_track_time_interval` von dort statt aus `homeassistant.helpers.event` nehmen – `tests/test_nach_start.py`
  prüft das. Die Zeit läuft erst ab dem fertigen Start. Grund: Home Assistant wartet am Ende des Starts auf alle
  angemeldeten Aufgaben, höchstens 5 Minuten; das Einlesen hielt den Start so lange auf. Auch der erste Lauf beim Start
  gehört dahin – kein `hass.async_create_task` in `async_start`.
  Eingebaut in (Stand 27.12.2026): Assistent, Kostenaufstellung, Versicherungen, Strom & Wasser, Gehaltsabrechnungen,
  Kontoauszüge, Krankenkassenleistungen, Diabetes-Live, Hausanalyse, Garantieablaufliste, Google Play, Laborwerte,
  Einkäufe, Update-Überwachung, Grundlast, YouTube-Serien, FRITZ!Box-Infos, BVB-Infos, Geräteverwaltung. Bewusst nicht:
  YourLoops und Medikamente (Alarme und Erinnerungen sollen nach einem Neustart nicht später kommen), Warmwasser und
  Aquarium (Steuerung), Logs-Auswertung (misst den Start selbst); Fahrtenbuch und Dawarich warten schon selbst mit
  `async_at_started`; die übrigen haben beim Start keine solche Aufgabe.

## Weitere zeigen: Ansicht bleibt stehen (ab 1.11.5)

- Jeder Knopf, der Zeilen nachlädt („Weitere zeigen“, „Alle … zeigen“), bekommt das Attribut `data-pebs-weiter` (bei
  Umschaltern nur zugeklappt). `PebsPosition` hält dann fest, was über dem Knopf steht; die neuen Zeilen wachsen nach unten.

## Korrigieren aus dem peBs Assistenten (ab 1.12.0)

- Dienst `verbund_korrektur` (Vertrag: `docs/verbund.md` im Repo peBs-ha-assistent, Punkt 9; `aktion` stand | weg | zurueck |
  aendern | annehmen, `paperless_id`/`dokument`, `id`, `wert`). „Zählt nicht zu den Kosten“ nimmt einen Beleg heraus, „Andere Gruppe“ ordnet ihn um; Belege ohne Gruppe lassen sich dort aufnehmen. Code: `logik.korrektur` über `zuordnung_setzen`; die frühere Gruppe von Hand in `zuordnungen[…].vorher`.
  Die Karte des Assistenten zeigt die Knöpfe unter „Verarbeitet und weitergeleitet an“ – ändern sich Felder, dort mitziehen.

## Dubletten (Regel für alle peBs-Integrationen, festgelegt am 27.12.2026)

- Wunsch des Nutzers: Vor jedem automatischen Anlegen oder Übernehmen prüfen, ob es das schon gibt.
  - Sicher doppelt: das neue Exemplar von selbst weg, das ältere bleibt mit allem, was daran hängt. Nur eine Meldung
    „… war eine Dublette“ – keine Aufgabe, zählt nirgends mit –, mit „Zurückholen“, wo es geht.
  - Unsicher: eine Frage „Ist das doppelt?“ mit Ja und Nein und beiden Dokumenten bzw. Einträgen direkt darunter
    (nebeneinander, am Handy untereinander). Nur dann eine Aufgabe.
  - Anderes Datum, anderer Betrag, andere Nummer oder eine andere Person im Haushalt: kein Doppel, keine Frage.
- Dokumente (Paperless, Synology Drive) prüft und löscht nur peBs Assistent; hier geht es um die eigenen Einträge.
  Vorbild: Repo peBs-ha-assistent, `dubletten_logik.py`, `dubletten.py`, in der Karte `_dublettenHtml` und
  `_dubletteFrageHtml` (dort in der CLAUDE.md: „Dubletten ab“).
- Diese Regel ist hier nur festgehalten. Was es in dieser Integration schon gegen Doppeltes gibt, steht oben; bei der
  nächsten passenden Änderung angleichen. Verlangt eine Regel oben ausdrücklich ein OK vor dem Löschen, vorher fragen.

## Aktualisieren-Knopf und „Zuletzt aktualisiert“ (feste Regel für alle peBs-Karten, 27.12.2026)

- Jeder Knopf, der Daten neu holt, nutzt den gemeinsamen Baustein `PebsAktualisieren` (Attribut `data-pebs-ak`, unverändert
  aus den anderen Karten): Solange es läuft, dreht sich das ⟳; danach kurz ✓ (grün) oder rot mit dem Grund. Holt die
  Integration von selbst Daten, setzt die Karte `data-pebs-ak="laeuft"`.
- Beim Knopf steht immer `pebsStand(zeit)`: „Zuletzt aktualisiert: TT.MM.JJJJ, HH:MM Uhr“ – mit Datum, nicht „Stand“,
  „heute“ oder „vor 5 Min.“. `zeit` ist der letzte gelungene Abruf der Integration; lädt der Knopf nur die Ansicht neu,
  der Zeitpunkt dieses Ladens. Nach dem Aktualisieren muss dort die neue Zeit stehen.
- `pebsStand` steht direkt hinter `PebsAktualisieren` und ist in allen peBs-Karten gleich.

## „Antworten“ im Baustein „Weitergeben“ (gemeinsamer Baustein, ab 1.10.0)

- Wunsch des Nutzers (20.12.2026): direkt unter Claudes Antwort antworten können, ohne woandershin zu springen.
- Unter der letzten beantworteten Rückfrage aus „Claude fragen“ steht „Antworten“ – das Feld öffnet sich genau dort
  (`fragenFormular(karte, k, auf)`), gesendet über `pebs_assistent.frage` mit `antwort_auf`; Claude sieht dabei Frage
  und Antwort davor. Erklärung zugeklappt in der Hilfe („Claude antworten (neu in 1.10)“). Abhaken durch Claude
  (`erledigen` → `<domain>.eintrag_erledigt`, peBs Assistent ab 1.68.0) gibt diese Karte nicht mit – ohne ändert sich
  nichts. Den Baustein in allen peBs-Karten gleich halten (Vorlage: eine aktuelle Karte, z. B. peBs Kontoauszüge).

## Fragen an Claude als orange Zahl (ab 1.14.0, Regel für alle peBs-Karten mit „Claude fragen“)

- Wunsch des Nutzers (27.12.2026): Alles, was er in Home Assistant in ein Claude-Feld eingibt, bekommt eine orange Zahl
  und zählt in jedem Bereich mit, wo das geht – vom Absenden, bis die Antwort gesehen ist.
- Der Baustein „Weitergeben“ (gleich in allen peBs-Karten, Stand peBs Assistent 1.97.0) schickt beim Fragen den Reiter
  mit (`pebsReiter()` der Karte) und hat die Helfer `claudeAnzahl` (je Eintrag, Schlüssel wie bei
  `PebsWeitergeben.knoepfe`), `claudeJeReiter` (Fragen ohne oder mit unbekanntem Reiter zählen beim angegebenen Reiter,
  so ergeben die Reiter zusammen alle Fragen der Karte), `claudeZahl` (orange mit Sprechblase, `.pebs-claude-zahl`) und
  `claudeNeu` (in `set hass`: neu zeichnen, wenn sich die Zahlen ändern). Daten: `sensor.pebs_assistent_in_arbeit`,
  Attribute `claude_schluessel` und `claude_reiter`. peBs Menü-Zahlen färbt die Zahl grau, wenn „Fragen an Claude“ der
  Karte nicht mitzählt.
- Hier: Ansicht „Gruppen“/„Kategorien“ gilt als Reiter (`pebsReiter()` = `_ansicht`, Zahl an den beiden Knöpfen über `_czReiter()`, ältere Fragen ohne Reiter bei „Gruppen“), `_cz(...ids)` je Posten (`kosten:<key>`) und je Gruppe (`kosten:gruppe:<id>:<Jahr>` plus ihre Posten). Hilfe: Punkt in „Wichtig zu wissen“.
- Neue Einträge mit „Claude fragen“ bekommen die Zahl ebenso, neue Bereiche die Summe ihrer Einträge.

## Veröffentlichung: Lizenz, Haftungsausschluss, keine echten Daten

Das Repo ist öffentlich. Seit 6.12.2026 gilt (so für alle peBs-Repos festgelegt):

- Lizenz MIT (Datei `LICENSE`). Die README endet mit dem Abschnitt „Haftungsausschluss“ (privates Hobbyprojekt,
  kostenlos und ohne Gewähr, Nutzung auf eigene Gefahr, darunter eine englische Zeile) – beim Überarbeiten der
  README stehen lassen.
- Tests, Beispiele und Kommentare nur mit erfundenen Namen und Orten (z. B. „Musterstadt“): keine echten Namen,
  Adressen, Koordinaten, Kennzeichen, Vertrags- oder Versichertennummern, Zugangsdaten oder Messwerte.

## Auswahllisten von A bis Z (gemeinsamer Baustein, ab 1.21.0)

- Regel für alle peBs-Karten (Wunsch des Nutzers vom 30.12.2026): alle Pull-Down-Felder alphabetisch von A bis Z – deutsch
  sortiert, Groß/klein egal, Umlaute beim Grundbuchstaben, Zahlen nach ihrem Wert.
- Baustein `PebsAz` (steht vor „✕ zum Leeren“, in allen peBs-Karten gleich – Änderungen überall mitziehen), eingebunden mit
  `PebsAz.anbinden(…)` direkt nach `PebsLeeren.anbinden(…)`. Er sortiert nach jedem Zeichnen jede `<datalist>` und jedes
  `<select>` mit dem Attribut `data-pebs-az`; die Auswahl bleibt erhalten. Oben bleiben Einträge mit leerem Wert („alle“,
  „automatisch“, „bitte wählen“), unten Einträge zum Neuanlegen (Wert beginnt mit „+“ oder „__“, oder ist „-“).
- Kein `data-pebs-az` bekommen Listen mit eigener Reihenfolge: Zeiträume, Jahre, Sortierung, Zustand, Einheiten, Stufen,
  Ja/Nein. Eine `<datalist>` mit eigener Reihenfolge bekommt `data-pebs-az="aus"`.
- Hier gekennzeichnet – `pebs-kostenaufstellung-karte.js`: `data-w="gruppe"`, `data-w="kategorie"`, `data-f="gruppe"`, `data-f="kategorie"`, `data-f="art"`, `data-f="finanzierung"`, `data-f="person"`, `data-std=`.
- Neue Auswahllisten mit Namen (Personen, Kategorien, Konten, Gruppen …) immer mit `data-pebs-az` anlegen. Vorbild für
  Sortieren schon beim Erzeugen: peBs Geräteverwaltung (`az`, `azPaare`). Erklärt zugeklappt in der Hilfe der Karte
  („Auswahllisten von A bis Z“).

## Fragezeichen und Zahnrad (ab 1.22.0, gemeinsamer Baustein `PebsLeiste`)

- Regel des Nutzers für alle peBs-Karten (30.12.2026, Muster: peBs FRITZ!Box-Infos 1.14.0): Erklärungen stehen nur hinter
  einem Fragezeichen, Einstellungen nur hinter einem Zahnrad – beide rechts außen in einer schmalen Zeile über der Karte.
  Nur die Zeichen öffnen (nicht die Zeile, kein Pfeil nach unten). Der Bereich geht direkt darunter auf: Erklärungen grün
  umrandet, Einstellungen blau (`#1976d2`), Kopf- und Fußzeile in der Rahmenfarbe mit Pfeil nach oben, beide schließen auf
  ganzer Breite. Abschnitte der Erklärungen als kräftige Balken: „Zu den Einstellungen“ (nur solange sie offen sind),
  „Zum Reiter …“ (nur der gerade offene Reiter – nicht überall dieselbe Hilfe), „Allgemein“.
- Baustein `PebsLeiste` (Block „Fragezeichen und Zahnrad (gleich in allen peBs-Karten)“, Vorlage: peBs-ha-update-ueberwachung (ab 1.3.0)) –
  unverändert übernehmen. Er hält Zeile und Bereiche in einem eigenen Knoten (`#pl`) und setzt ihn nach jedem Zeichnen an
  den Anfang des Schattenbaums: `PebsLeiste.zeichnen(this, { hilfe, einst, einstHilfe, geaendert, neu })` direkt nach
  dem Zeichnen, vor dem Anbinden der Klicks. Offen/zu: `PebsLeiste.offen(karte, name)`, `PebsLeiste.oeffnen(…)`.
- peBs Menü-Zahlen (ab 2.14.0): `pebsEinstellungenPlatz()` gibt `PebsLeiste.platz(this)` zurück – bei offenen
  Einstellungen `#pl-mz`, sonst `null`. Dort stehen die Schalter „Im Menü mitzählen“; Menü-Zahlen zeigt für die Karte kein
  eigenes Zahnrad mehr. Hat die Karte keine eigenen Einstellungen, zeigt sie das Zahnrad nur, wenn Menü-Zahlen nachfragt.
- In dieser Karte:
  - `this._einst` ist jetzt ein Zugriff auf `PebsLeiste` (offen/zu); `_einstHtml()` steht im blauen Bereich, das Zahnrad in der Kopfzeile der Karte gibt es nicht mehr. Erklärungen aus `_einstHtml()` stehen bei offenen Einstellungen als „Zu den Einstellungen“ hinter dem Fragezeichen.
  - `_darstellen` sammelt alle `_hilfe`-Blöcke in `this._plTeile` (Paare aus Schlüssel und HTML): `allgemein` steht unter „Allgemein“, der Rest unter dem Abschnitt zur offenen Ansicht bzw. zum offenen Reiter.
- Auf- und Zuklappen: gemeinsamer Baustein `PebsKlappen` (unverändert aus peBs News 1.10.0), eingebunden mit
  `PebsKlappen.anbinden(shadowRoot)` – Doppelpfeil rechts an jeder aufklappbaren Zeile, ganze Zeile antippbar, Zeile
  „Zuklappen“ am Ende; ausnehmen mit `data-pebs-klapp="aus"`. Keine eigene `summary::after`-Gestaltung in der Karte.
- Neue Erklärungen weiter mit `_hilfe(…)` im betroffenen Reiter schreiben – sie landen von selbst hinter dem Fragezeichen.
  Nicht wieder unten in den Reiter oder als eigenen Reiter „Hilfe“/„Einstellungen“ bauen.
- Geprüft am 30.12.2026 im Test-Browser (echtes Chrome mit nachgebautem Home Assistant: Fragezeichen, Reiterwechsel,
  Zuklappen, Platz für Menü-Zahlen übersteht das Neuzeichnen); im echten Home Assistant vom Nutzer noch nicht angesehen.

### Zeilenfarben, Version in der Kopfzeile (ab 1.22.1, Baustein `PebsLeiste` wie in peBs-ha-youtube 1.26.5)

- Aufklappbare Zeilen im grünen und blauen Bereich hinterlegt (`--pl-zeile` grau, `--pl-zeile-offen` hellgrün/hellblau, oben und „Zuklappen“ unten) und schmaler.
- Im blauen Bereich keine Trennlinien (`section`, `hr`) und kein Leerraum vor den Überschriften-Balken.
- Versionsnummer rechts in der Kopfzeile: Getter `pebsVersion` der Karte (oder `version` an `PebsLeiste.zeichnen`); eigene Versionszeilen in Erklärungen/Einstellungen entfernt.

## Kleines Fragezeichen am Abschnitt (ab 1.23.0)

- Wunsch des Nutzers (31.12.2026, Regel für alle peBs-Karten, Vorbild peBs Assistent 1.113.0): Die Erklärung zu einem
  einzelnen Abschnitt oder Kasten steht nicht oben hinter dem großen Fragezeichen, sondern hinter einem kleinen grünen
  Fragezeichen rechts in der Überschrift des Abschnitts. Hinter dem großen Fragezeichen bleibt, was die ganze Karte, einen
  ganzen Reiter oder die Einstellungen erklärt.
- Baustein in der Karte: `_hilfeK(key, titel, punkte, nachsatz)` → `{ knopf, text }` (gleich in allen Karten mit diesem
  Umbau; Stil `.hk-knopf`, `.hk-text`, `.hk-zu`, `.hk-kopf`). `knopf` gehört in die Überschrift, `text` direkt darunter.
  Auf und zu geht ohne Neuzeichnen (ein Klick-Hörer an der Wurzel, Attribut `data-hk`); offen bleibt über `_hkOffen`
  auch nach dem Neuzeichnen. Kein Knopf in einen `<button>` setzen.
- Hier: unter „Ohne Gruppe“ die kleine Zeile „Mehrere auf einmal zuordnen“ (`wahl`, `_hilfeWahl`).
- Neue Abschnitte mit eigener Erklärung genauso bauen, nicht mit `_hilfe(…)`.
- Geprüft am 31.12.2026: Baustein für sich im Test-Browser (öffnen, schließen, Neuzeichnen, 40 px Tippfläche), die Karte
  selbst nur mit `node --check` und den Tests – nicht im Bild und nicht im echten Home Assistant.

## Felder im Karten-Editor (ab 1.24.0)

- Wunsch des Nutzers (1.1.2027): alles im gewohnten Editor von Home Assistant in Feldern ändern, nie nur im Code.
- Gemeinsamer Baustein `PebsFelder` (gleich in allen peBs-Karten): Karten geben `PebsFelder.form([...])` in `getConfigForm()`
  zurück, Zeilen einer Entitäten-Karte `PebsFelder.element([...])` in `getConfigElement()`. Jede neue Einstellung dort eintragen.
- Regeln: lange Listen ans Ende, Überschriften nach oben; keine Listen in Listen (flache Felder nehmen und in `setConfig`
  umrechnen); Schalter nur so, dass „aus“ der Standard ist (`ohne_…`), weil ein fehlender Wert als „aus“ erscheint; Auswahlwerte
  als Text. `PebsFelder.sauber(config)` vor dem Mischen mit Standardwerten, geleerte Felder kommen als `undefined`.
