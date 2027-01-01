# peBs Kostenaufstellung

Home-Assistant-Integration: alle Ausgaben je **Gruppe** (Fahrzeug, Haus, Rechtsstreit, ab 1.3.0 auch **Personen** …)
und **Kategorie** (Benzin, Laden, Leasing, Versicherung, Kfz-Steuer, Werkstatt, Reifen, TÜV, Handwerker; bei Personen
Arzt & Gesundheit, Zahnarzt, Apotheke, Mittagessen, Restaurant, Kleidung, Shopping …) – gesammelt aus den anderen
peBs-Integrationen, mit Summen, Ø pro Monat und Jahr, Diagrammen je Monat und bei Fahrzeugen den Kosten je km.

> **Start von Home Assistant (ab 1.11.3):** Neu eingelesen wird erst, wenn Home Assistant fertig gestartet ist – so hält das
> Einlesen den Start nicht auf. Ein paar Minuten danach ist alles aktuell.

Alle Einstellungen der Karte lassen sich ab 1.24.0 im Karten-Editor von Home Assistant in Feldern ändern.

## Woher die Posten kommen

| Quelle | Was | Wie |
|---|---|---|
| **peBs Assistent** (ab 1.45.0) | Rechnungen und Belege mit Betrag | Dienst `pebs_assistent.kosten_belege`; Claude ordnet bei der Auswertung zu (Feld `kosten`) |
| **peBs Kontoauszüge** | Buchungen der passenden Kategorien (Mobilität, Kfz- und Gebäudeversicherung, Steuern, Wohnen/Renovieren …) | Dienst `pebs_kontoauszuege.buchungen`, ab dem Startdatum, ohne Umbuchungen |
| **Fahrtenbuch** | Tankungen (Verbrenner), Ladekosten je Monat (E-Auto), km je Monat | Dienst `fahrtenbuch.liste` |
| **peBs Einkäufe** (ab 1.1.0, hier ab 1.7.0) | Artikel vom Kassenzettel, die einer bestimmten Person gelten | Dienst `pebs_einkaeufe.personen` (siehe „Kassenzettel“) |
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
- ab 1.7.0: Ein **Kassenzettel** und seine Kartenzahlung sind ein Posten – auch wenn peBs Kontoauszüge (ab 1.26.0) die
  Zahlung nach den Kategorien der Artikel in Teile aufgeteilt hat (die Teile passen im Betrag nicht mehr zum Beleg).
  Zählt der Beleg, sind Buchung bzw. Teile „doppelt“; zählt er nicht, zählen die Teile selbst. Die ganze, aufgeteilte
  Buchung zählt nie neben ihren Teilen.

## Personen (ab 1.3.0)

Eine Gruppe der Art **Person** sammelt, was für eine Person im Haushalt ausgegeben wurde. Beim ersten Lesen mit 1.3.0
legt die Integration je Person in Home Assistant eine Gruppe an (danach nur noch von Hand: Zahnrad › Knopf mit dem
Namen). Dorthin kommen:

- **Belege „für“ die Person** aus dem peBs Assistent (ab 1.47.0: Feld `person`, von Claude erkannt oder im Dokument von
  Hand gewählt) – von Claude erkannt nur mit einer **Kategorie für Personen** (Zahnarzt, Arzt & Gesundheit, Apotheke &
  Medikamente, Mittagessen & Kantine, Restaurant & Lieferdienst, Kleidung & Schuhe, Drogerie & Friseur, Handy & Abos,
  Shopping & Online, Freizeit & Sport, Bildung & Schule), damit an sie adressierte Haushaltsrechnungen draußen bleiben;
  sagt der Titel Fahrzeug oder Haus (Werkstatt, Handwerker …), nie. Von Hand gewählt gilt immer (sonst „Sonstiges“).
  Claude kann Belege auch direkt einer Personen-Gruppe zuordnen (Feld `kosten`); eine im Assistenten von Hand geänderte
  Person geht vor.
- **Buchungen ihrer eigenen Konten**: automatisch die Konten, in deren Namen nur diese Person aus dem Haushalt steht
  („PayPal Anna“ ja, „Giro Anna Ben“ nein), oder von Hand gewählte (`konten_auto`, `konten`). Es zählen nur
  Buchungen mit einer Kategorie für Personen – aus der Kategorie im Konto (genau oder über die Hauptkategorie, z. B.
  „Gesundheit/…“), bei unklaren Hauptkategorien (Sonstiges, Lifestyle, Shopping) aus dem Text. Lebensmittel, Urlaub,
  Wohnen oder Tanken auf der eigenen Karte gelten allen und zählen nicht. Welche Kategorien von den Konten zählen,
  ist je Person wählbar (`konto_kategorien`, ohne = alle).

Personen-Gruppen werden nie „von selbst“ als einzige passende Gruppe, als Knopf unter „Zu entscheiden“ oder als
Standard einer Kategorie genommen; Fahrzeug und Haus ordnen sich mit Personen-Gruppen genauso zu wie ohne.

## Kassenzettel (ab 1.7.0)

peBs Einkäufe liest jeden Kassenzettel bis zum einzelnen Artikel und weiß, für wen ein Artikel ist (von Claude erkannt,
von Hand gewählt, wie beim Produkt bisher oder für wen der ganze Bon ist). Artikel, die einer bestimmten Person gelten,
kommen hierher – je Kassenzettel, Person und Kategorie **ein Posten** mit allen Artikeln und ihren Preisen (Quelle
`einkauf`, Schlüssel `einkauf:<Bon>:<Person>:<Kategorie>`), in die Gruppe dieser Person. Was für die Familie ist, bleibt
draußen; ohne Gruppe für die Person auch.

- **Kategorie**: zuerst nach der Kategorie im Konto des Artikels (Drogerie/Koerperpflege → Drogerie & Friseur,
  Lifestyle/Bekleidung → Kleidung & Schuhe, Gesundheit/Apotheke → Apotheke …), sonst nach der Kategorie in peBs
  Einkäufe (`const.EINKAUF_KATEGORIEN`: Lebensmittel → **Lebensmittel & Getränke** – neue Kategorie für Personen,
  ohne Kategorie im Konto, damit Lebensmittel-Buchungen nicht von selbst bei einer Person landen –, Schreibwaren und
  Bücher → Bildung & Schule, Elektro und Geschenke → Shopping & Online …), sonst Sonstiges.
- **Nicht doppelt**: Steht derselbe Kassenzettel hier schon als Beleg (peBs Assistent; gefunden über die Kennung des
  Bons bzw. über Paperless) oder als Buchung, zählt er nur noch **ohne** diese Artikel: der Beleg um alle Artikel für
  Personen (nimmt Claude nur einen Teil des Bons, um die Artikel der Person, der er gilt), die ganze Buchung anteilig wie
  die Kartenzahlung, ein Teil der Buchung um die Artikel seiner Kategorie im Konto (Artikel ohne eigene Kategorie stecken
  im Teil mit der Kategorie der Buchung). Bleibt nichts übrig (unter 5 Cent), verschwindet der Posten (Stand
  `einkauf`); sonst steht in den Details „ohne … Artikel für …“.
- **Beleg „für“ eine Person**: Ordnet der Assistent (Claude oder die Person im Dokument) einen Kassenzettel einer Person
  zu und kennt peBs Einkäufe ihn, zählen bei ihr nur die Artikel, die dort für sie sind – der Rest ist für alle und
  zählt nicht (Stand `einkauf`). Deshalb liefert peBs Einkäufe auch gelesene Bons ohne Artikel für eine Person. Von Hand
  oder per Regel zugeordnet bleibt der Beleg, wo er ist (ohne die Artikel, die einzeln zählen).
- Ein Posten „einkauf“ lässt sich wie jeder andere einer anderen Gruppe zuordnen oder ausschließen – die Artikel zählen
  dann dort bzw. gar nicht; Beleg und Buchung bleiben ohne sie. Für wen ein Artikel ist, änderst du in peBs Einkäufe.
- Der Chip am Beleg im peBs Assistent zeigt dann die Personen („Mia · Artikel laut Kassenzettel“); der Sprung von dort
  öffnet die Artikel hier.

## Zuordnung

Reihenfolge – das Erste, was passt, gilt:

1. **von Hand** (Karte: „Zuordnung ändern“, „Zählt nicht mit“)
2. **Fahrtenbuch** (Tankungen → Verbrenner, Ladekosten → E-Auto); ab 1.7.0 davor die **Artikel vom Kassenzettel**
   (zur Gruppe der Person)
3. **Claude** bei der Auswertung im Assistenten (`kosten: {gruppe, kategorie, was, km_stand, zeitraum, betrag, nur_info}`
   bzw. `{keine: true}`)
4. **Regeln** (Vertrag aus peBs Kontoauszüge, Name des Empfängers, Text)
5. ab 1.3.0: **Beleg für eine Person** (siehe oben) – vor den Namen der Gruppen („Rechnung Hausarzt“ ist nicht „Haus“)
6. **Stichwörter** der Gruppe – ein **Kennzeichen** passt in jeder Schreibweise („AB-CD 123“ = „AB CD 1 23“) –, der
   **Name** der Gruppe (im Beleg; bei Buchungen rund ums Auto auch kurze Namen als eigenes Wort, z. B. „Leasing XY“ in
   Empfänger, Vertrag oder Verwendungszweck), **Kategorien aus dem Konto**, die eine Gruppe für sich beansprucht
7. ab 1.3.0: **Buchung vom Konto einer Person** (siehe oben)
8. die **einzige passende Gruppe** (z. B. Handwerker → Haus, wenn es nur ein Haus gibt)
9. der **Standard der Kategorie** (ab 1.1.0, Zahnrad › „Wenn die Gruppe nicht erkennbar ist“): z. B. Parken & Maut →
   ein Auto. Nicht für Verträge (Leasing, Versicherung, Kfz-Steuer), Tanken/Laden und Anwaltskosten. Ab 1.8.0 stehen
   dort alle Kategorien, für die mehrere Gruppen in Frage kommen – auch über verschiedene Arten (Steuern & Abgaben: Haus
   oder eine Gruppe „Sonstiges“).

**Parken in einer eigenen Gruppe** (ab 1.8.0): Parken & Maut gehört zu den Fahrzeugen und darf auch in eine Gruppe der
Art „Sonstiges“, die alles Parken sammelt. Welche Art eine Buchung verlangt, bestimmen Konto und Kategorie wie bisher
(„Sonstiges“ zählt dabei nicht mit); gehört die Kategorie außer zu dieser Art nur noch zu „Sonstiges“, kommen Gruppen
„Sonstiges“ dazu – als Knopf unter „Zu entscheiden“ und als Standard. Was dort landet, hat die Kategorie Parken & Maut.
Gibt es nur ein Auto und eine Gruppe „Sonstiges“, ist Parken nicht mehr „einzige passende Gruppe“, sondern wird
gefragt, bis ein Standard gesetzt ist.

„Auch künftig“ legt eine **Regel** an; die Posten, aus denen sie entsteht, folgen dann der Regel (Regel löschen nimmt sie
zurück). Ab 1.5.0 gilt die Wahl bei Posten, die Claude oder das Fahrtenbuch zugeordnet hat, für diese Posten von Hand –
diese Schritte kommen vor den Regeln, sonst blieben sie in der alten Gruppe.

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
arten: [fahrzeug]          # optional: nur Fahrzeuge (z. B. im Dashboard der Autos) – fahrzeug, haus, sonstiges, person
gruppen: [Kombi]           # optional: nur diese Gruppen
ansicht: gruppen           # optional: gruppen oder kategorien
```

- Zeitraum (Jahr oder „Alle“), Umschalter **Gruppen / Kategorien**, Suche (mit ✕), „+ Eintrag“
- Überblick: Summe, Ø pro Monat und Jahr, Säulen je Monat (umschaltbar: **Jahresbeiträge verteilen**), Fahrzeuge im
  Vergleich (€/km)
- je Gruppe aufklappbar: Kennzahlen, Säulen je Monat nach Kategorie, Kategorien mit Summe → Posten (Quelle, Zuordnung,
  Notiz, Links zum Beleg im Assistenten und in die Kontoauszüge), **Was gemacht wurde** (Chronik)
- Zahnrad: Startdatum, Gruppen (anlegen, ändern, Reihenfolge, ausblenden, löschen; je Person im Haushalt ohne Gruppe ein
  Knopf mit ihrem Namen), **Wenn die Gruppe nicht erkennbar ist** (Standard je Kategorie – nur bei mehreren Gruppen
  einer Art, nicht für Personen), Regeln, Stand der Quellen
- Gruppe einer Person: Person im Haushalt, Konten (automatisch oder gewählt), welche Kategorien von dort zählen
- Posten vom Kassenzettel (ab 1.7.0, Symbol Einkaufswagen): in den Details für wen (und woher das kommt), die Artikel mit
  Preis, die Kategorie in peBs Einkäufe und „Kassenzettel ansehen“ (öffnet ihn in peBs Einkäufe); bei gekürzten Belegen
  und Buchungen „ohne … Artikel für …“, bei Teilen einer aufgeteilten Kartenzahlung ein Hinweis darauf
- **Kategorien aus dem Konto** einer Gruppe (ab 1.4.0): einen Teil des Namens tippen (z. B. „Park“) – darunter stehen
  die passenden Kategorien aus peBs Kontoauszüge (alle getippten Wörter, Umlaute egal); Antippen oder ↵ übernimmt eine
  als Chip, ✕ nimmt sie heraus. „schon bei …“ zeigt Kategorien, die eine andere Gruppe schon hat. Namen mit Komma
  („KFZ Finanzierung, Leasing“) bleiben ganz; noch Getipptes wird beim Speichern nur übernommen, wenn es genau eine
  Kategorie nennt – sonst sagt der Knopf, dass erst ein Vorschlag gewählt werden muss.
- Formular „Zuordnen“: auf Wunsch Regel (Vertrag, Empfänger), **Kennzeichen merken**, **Standard der Kategorie**
- **Mehrere auf einmal** (ab 1.5.0): Haken vor jedem Posten (außer eigenen Einträgen), **Alle markieren** über jeder
  Liste (alle, die gerade zu sehen sind), in **Ohne Gruppe** und **Zählt nicht mit** eine eigene Suche (Empfänger,
  Verwendungszweck, Kategorie auch aus dem Vorschlag, Betrag, Datum). Solange etwas markiert ist, läuft unten eine Leiste
  mit: Anzahl, Summe, Gruppe und Kategorie („je Posten automatisch“), **Posten zuordnen**, **Zählt nicht mit**,
  **Wieder mitzählen**, **Automatisch** – und wenn es für alle passt „auch künftig“ (gleicher Empfänger bzw. Vertrag),
  Kennzeichen merken und Standard der Kategorie
- Sprung aus anderen Karten: `window.pebsKosten.oeffnen(hass, { dokument | key | gruppe })` bzw.
  `?pebs_kosten=<Posten>` / `?pebs_kosten_gruppe=<Gruppe>`

## Gesamtkosten je Fahrzeug (ab 1.15.0)

- Jedes Fahrzeug zeigt seine Gesamtkosten: eigene Posten, Tanken bzw. Laden und den Anteil an den gemeinsamen Autokosten.
  Die Knöpfe „Tanken & Laden“ und „Anteil Allgemeinkosten“ rechnen beides mit oder nicht (gespeichert, für alle Geräte).
- Gemeinsame Autokosten: Gruppe der Art „Fahrzeug“ (ohne Fahrtenbuch) oder „Sonstiges“ mit dem Haken „Gemeinsame
  Autokosten“, z. B. Maut, Parken, Automobilclub. Sie zählen zu gleichen Teilen bei allen eingeblendeten Fahrzeugen mit;
  die Posten bleiben in ihrer Gruppe, und in der Summe aller Gruppen zählt jeder Posten einmal.
- „Bezahlung“ in „Gruppe bearbeiten“: Leasingfahrzeug, wird finanziert, komplett bezahlt (wurde finanziert), komplett bezahlt.
- „Ohne eigene Kosten“ nennt die Bereiche, in denen im gewählten Zeitraum nichts angefallen ist (TÜV, Werkstatt, …).
- Wertverlust ist keine Ausgabe und nicht enthalten.
- Bei gleicher Kilometerzahl (ab 1.18.0): Beim weniger gefahrenen Fahrzeug steht dazu, was es bei den km des anderen kosten
  würde (Tanken bzw. Laden wächst mit, alles andere bleibt).
- Auf gleichem Nenner (ab 1.19.0): beide bei derselben Kilometerzahl – alles zusammen, ohne Leasing/Finanzierung/Kauf und
  nur Laden bzw. Tanken, dazu ein Satz, welche Kostenarten den Unterschied machen.
- Prognose der Gesamtsumme (ab 1.20.0): was jedes Fahrzeug über die ganze Zeit kostet – alle Raten bzw. der Kaufpreis
  abzüglich des heutigen Werts plus die hochgerechneten laufenden Kosten, dazu je 100 km. Angaben in „Gruppe bearbeiten“
  (Zahl oder Sensor); frühere Schätzungen des Werts bleiben mit Datum stehen.
- Beiträge (Versicherung, Kfz-Steuer, Automobilclub) zählen hier ab 1.17.0 für die Monate, für die sie gelten, nicht am Tag
  der Zahlung. Der Zeitraum kommt aus dem Buchungstext, dem Abstand der Zahlungen oder dem Beleg.
- Kosten je 100 km (ab 1.16.0): Gesamtkosten geteilt durch die km desselben Zeitraums, für alle Fahrzeuge gleich gerechnet;
  „€ je 100 km“ schaltet die ganze Tabelle um. Die km kommen aus km-Ständen: Tacho-Sensor der Gruppe („km-Stand-Sensor“,
  Langzeitstatistik), Tankungen im Fahrtenbuch, eigene Einträge mit km-Stand. Außerhalb der bekannten Stände wird mit dem
  Schnitt hochgerechnet („ca.“). km aus Belegen zählen nicht.

## Dienste

| Dienst | Zweck |
|---|---|
| `daten` | alles für die Karte (nur Antwort; ab 1.3.0 mit `haushalt`, `konten` und je Person `konten_aktiv`; ab 1.4.0 mit `kategorien_im_konto` – alle Kategorien aus peBs Kontoauszüge für die Vorschläge; ab 1.7.0 je Posten `bon`, `artikel`, `einkauf_abzug`, `ek_namen`, `ek_von`, `bon_teil`, `bon_haendler` und in `stand.quellen` der Teil `einkaeufe`) |
| `verbund_korrektur` | ab 1.12.0: Dokument aus dem peBs Assistenten heraus zurücknehmen, ändern oder wieder zählen |
| `aktualisieren` | Quellen jetzt neu lesen |
| `zuordnen` | `key`/`keys` (bis 500), `gruppe`, `kategorie` – oder `aus`, `zurueck`; mit `regel` (vertrag, name, text) für alle passenden – ab 1.5.0 auch für mehrere `keys`, wenn sie denselben Vertrag bzw. Empfänger haben; `kennzeichen` (merken), `standard` (Standard der Kategorie) |
| `eintrag` | eigener Eintrag: `datum`, `gruppe`, `kategorie`, `was`, `betrag` (leer = Chronik), `km`, `notiz`, `jahr`; `id` + `loeschen` |
| `gruppe` | Gruppe anlegen/ändern (`name`, `art`, `icon`, `fahrtenbuch` e/v, `stichwoerter`, `konto` – Liste der Kategorien aus peBs Kontoauszüge, als Text trennt ein Komma nur vor dem nächsten „Haupt/…“, `notiz`, `aus`, `nach`; bei `art: person` auch `person`, `konten_auto`, `konten`, `konto_kategorien`) oder `loeschen` |
| `regel` | Regel löschen (`id`, `loeschen`) |
| `notiz` | Notiz an einem Posten (`key`, `text`) |
| `einstellungen` | `ab` (Startdatum) oder `standard` ({Kategorie: Gruppe}, leer = selbst entscheiden) |
| `gruppen` | Gruppen und Kategorien für Claude (nur Antwort; holt der Assistent) |
| `zuordnungen` | Zuordnung je Dokument des Assistenten (nur Antwort; Chip in dessen Karte; ab 1.7.0 auch Stand `einkauf` mit den Personen als `gruppe_name`) |
| `assistent_offen`, `assistent_entscheiden` | „Zu entscheiden“ im peBs Assistent |

Sensor `sensor.pebs_kostenaufstellung`: Ausgaben im laufenden Jahr, je Gruppe Summe, Ø pro Monat und €/km in den
Attributen.

## Installation

Marketplace (HACS) → Benutzerdefiniertes Repository `https://github.com/bryce2071/peBs-ha-kostenaufstellung`
(Integration) → herunterladen → Home Assistant neu starten → Einstellungen › Geräte & Dienste › Integration hinzufügen ›
„peBs Kostenaufstellung“. Beim ersten Lesen legt sie die Fahrzeuge aus dem Fahrtenbuch und „Haus“ als Gruppen an,
ab 1.3.0 dazu je Person in Home Assistant eine Gruppe.

Lizenz: MIT

## Haftungsausschluss

Privates Hobbyprojekt – kostenlos und ohne Gewähr. Die Nutzung erfolgt auf eigene Gefahr; prüfe Ergebnisse und
Einstellungen selbst, bevor du dich darauf verlässt.

*Private hobby project, provided free of charge and without any warranty – use at your own risk.*
