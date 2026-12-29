"""Konstanten von peBs Kostenaufstellung."""

from __future__ import annotations

from typing import Any

DOMAIN = "pebs_kostenaufstellung"
NAME = "peBs Kostenaufstellung"
VERSION = "1.16.0"
REPO = "https://github.com/bryce2071/peBs-ha-kostenaufstellung"

SPEICHER_VERSION = 1
SPEICHER_SCHLUESSEL = DOMAIN

STATIC_URL = f"/{DOMAIN}_dateien"
KARTE_DATEI = "pebs-kostenaufstellung-karte.js"
KARTE_URL = f"{STATIC_URL}/{KARTE_DATEI}?v={VERSION}"
KARTE_TYP = "custom:pebs-kostenaufstellung-karte"
SIGNAL_NEU = f"{DOMAIN}_neu"
WS_ORT = f"{DOMAIN}/ort"
WS_ABO = f"{DOMAIN}/abonnieren"

# Quellen – andere peBs-Integrationen (nur lesend, über ihre Dienste mit return_response)
KONTO_DOMAIN = "pebs_kontoauszuege"
KONTO_DIENST = "buchungen"
KONTO_SIGNAL = "pebs_kontoauszuege_neu"  # Dispatcher-Signal nach jeder neuen Auswertung
KONTO_EREIGNIS = "pebs_kontoauszuege_import"
FAHRTENBUCH_DOMAIN = "fahrtenbuch"
FAHRTENBUCH_DIENST = "liste"
FAHRTENBUCH_SIGNAL = "fahrtenbuch_aktualisiert"
ASSISTENT_DOMAIN = "pebs_assistent"
ASSISTENT_DIENST = "kosten_belege"  # ab peBs Assistent 1.45.0
ASSISTENT_SIGNAL = "pebs_assistent_neu"
EINKAEUFE_DOMAIN = "pebs_einkaeufe"
EINKAEUFE_DIENST = "personen"  # ab peBs Einkäufe 1.1.0: Artikel je Person vom Kassenzettel
EINKAEUFE_SIGNAL = "pebs_einkaeufe_neu"

KONTO_SEITE = 1000  # Buchungen je Abruf (der Dienst erlaubt bis 1000)
KONTO_SEITEN_MAX = 8  # höchstens so viele Seiten je Kategorie
ZEITLIMIT_S = 60

# Takt
START_VERZOEGERUNG_S = 150  # nach dem Start (die anderen Integrationen brauchen etwas, bis ihre Daten da sind)
INTERVALL_MIN = 60  # so oft werden die Quellen ohne Anlass neu gelesen
NACHLAUF_S = 45  # nach einem Signal einer Quelle so lange sammeln, dann neu lesen

# Ab wann gezählt wird (Standard: 1. Januar des Vorjahrs)
AB_STANDARD_JAHRE = 1

# Arten von Gruppen (ab 1.3.0 auch Personen: was für eine Person ausgegeben wurde – Arzt, Kleidung, Mittagessen …)
ARTEN: dict[str, dict[str, str]] = {
    "fahrzeug": {"name": "Fahrzeug", "icon": "mdi:car"},
    "haus": {"name": "Haus & Wohnen", "icon": "mdi:home-outline"},
    "sonstiges": {"name": "Sonstiges", "icon": "mdi:folder-outline"},
    "person": {"name": "Person", "icon": "mdi:account-outline"},
}
ART_PERSON = "person"
# Für die Kategorie eines Postens ohne Gruppe: alle Kategorien außer denen nur für Personen (so bleibt die Erkennung für
# Fahrzeuge und Haus wie vor 1.3.0)
ALLGEMEIN = "-person"

# Kategorien (fest, die Reihenfolge zählt: die erste passende gewinnt). arten: für welche Gruppen; konto: Kategorien aus
# peBs Kontoauszüge (Finanzguru), die dazu gehören (Schreibweise egal: „ä“ = „ae“); woerter: Stichwörter in Titel,
# Empfänger oder Verwendungszweck; jaehrlich: typischerweise Jahresbeiträge (für „auf 12 Monate verteilen“).
# beobachten: Buchungen dieser Kategorien ohne Gruppe kommen unter „Zu entscheiden“.
KATEGORIEN: list[dict[str, Any]] = [
    {"id": "benzin", "name": "Benzin & Diesel", "icon": "mdi:gas-station", "arten": ["fahrzeug"],
     "konto": ["Mobilitaet/Tanken"], "woerter": ["tankstelle", "benzin", "diesel", "kraftstoff", "super e10"]},
    {"id": "laden", "name": "Laden", "icon": "mdi:ev-station", "arten": ["fahrzeug"],
     "konto": ["Mobilitaet/Laden", "Mobilitaet/eAuto laden"],
     "woerter": ["ladestrom", "ladesäule", "ladevorgang", "laderechnung", "ionity", "enbw mobility", "ladepark"]},
    {"id": "leasing", "name": "Leasing & Finanzierung", "icon": "mdi:file-sign", "arten": ["fahrzeug"],
     "konto": ["Mobilitaet/KFZ Finanzierung, Leasing"],
     "woerter": ["leasing", "kfz-finanzierung", "autofinanzierung", "auto finanzierung", "autokredit"]},
    {"id": "kfz_steuer", "name": "Kfz-Steuer", "icon": "mdi:bank-outline", "arten": ["fahrzeug"], "konto": [],
     "woerter": ["kfz-steuer", "kfz steuer", "kraftfahrzeugsteuer", "hauptzollamt"], "jaehrlich": True},
    {"id": "versicherung", "name": "Versicherung", "icon": "mdi:shield-check-outline",
     "arten": ["fahrzeug", "haus", "sonstiges", "person"],
     "konto": ["Versicherungen/KFZ-Versicherung", "Versicherungen/Wohngebaeudeversicherung"],
     "woerter": ["versicherung", "haftpflicht", "teilkasko", "vollkasko", "kasko", "police"], "jaehrlich": True},
    {"id": "reifen", "name": "Reifen & Radwechsel", "icon": "mdi:tire", "arten": ["fahrzeug"], "konto": [],
     "woerter": ["reifen", "radwechsel", "räderwechsel", "rädereinlagerung", "wuchten", "felge", "winterräder",
                 "sommerräder", "euromaster", "vergölst"]},
    {"id": "tuev", "name": "TÜV & Prüfung", "icon": "mdi:clipboard-check-outline", "arten": ["fahrzeug"], "konto": [],
     "woerter": ["tüv", "hauptuntersuchung", "dekra", "gtü", "abgasuntersuchung", "hu/au", "kues"]},
    {"id": "werkstatt", "name": "Werkstatt & Service", "icon": "mdi:car-wrench", "arten": ["fahrzeug"], "konto": [],
     "woerter": ["werkstatt", "*werkstatt", "inspektion", "ölwechsel", "autohaus", "kfz-service", "autoservice",
                 "auto service", "bremsen", "zahnriemen", "wartung", "reparatur", "kundendienst", "karosserie",
                 "a.t.u", "pitstop", "bosch car service"]},
    {"id": "pflege", "name": "Pflege & Waschen", "icon": "mdi:car-wash", "arten": ["fahrzeug"], "konto": [],
     "woerter": ["waschanlage", "*waschanlage", "autowäsche", "autowasch", "waschstraße", "waschpark", "waschbox",
                 "aufbereitung", "car wash", "carwash", "car-wash"]},
    # ab 1.8.0 auch für eine eigene Gruppe „Sonstiges“ (z. B. alles Parken gesammelt) – logik._zuordnen_einer, Schritt 8
    {"id": "parken", "name": "Parken & Maut", "icon": "mdi:parking", "arten": ["fahrzeug", "sonstiges"],
     "konto": ["Mobilitaet/Parken"],
     "woerter": ["parken", "parkhaus", "*parkhaus", "parkplatz", "*parkplatz", "parkgebühr", "parkschein",
                 "parkticket", "parkdepot", "parkraum", "parkgarage", "*parkgarage", "tiefgarage", "*tiefgarage",
                 "park & ride", "park and ride", "p+r", "park service", "contipark", "easypark", "apcoa", "q-park",
                 "parkster", "paybyphone", "airpark", "*airpark", "maut", "vignette", "sanef", "autoroutes", "vinci",
                 "asfinag", "péage", "telepass"]},
    {"id": "zubehoer", "name": "Zubehör & Teile", "icon": "mdi:car-cog", "arten": ["fahrzeug"], "konto": [],
     "woerter": ["ersatzteil", "zubehör", "scheibenwischer", "autobatterie", "frostschutz", "autodoc", "kfzteile"]},
    {"id": "schaden", "name": "Schaden & Unfall", "icon": "mdi:car-emergency", "arten": ["fahrzeug"], "konto": [],
     "woerter": ["unfall", "schadensfall", "gutachten", "abschlepp", "steinschlag"]},
    {"id": "handwerker", "name": "Handwerker", "icon": "mdi:account-hard-hat-outline", "arten": ["haus"],
     "konto": [], "woerter": ["handwerker", "sanitär", "elektriker", "elektrotechnik", "dachdecker", "maler",
                              "schornsteinfeger", "kaminfeger", "heizungsbau", "installateur", "fliesen",
                              "schreiner", "tischler", "zimmerei", "klempner", "glaserei"]},
    {"id": "instandhaltung", "name": "Instandhaltung & Reparatur", "icon": "mdi:hammer-wrench", "arten": ["haus"],
     "konto": ["Wohnen/Bauen / Renovieren"], "woerter": ["reparatur", "instandhaltung", "wartung", "renovierung",
                                                        "sanierung", "ersatzteil"]},
    {"id": "garten", "name": "Haus & Garten", "icon": "mdi:flower-outline", "arten": ["haus"],
     "konto": ["Wohnen/Haus & Garten"], "woerter": ["garten", "baumarkt", "gartenbau"]},
    {"id": "abgaben", "name": "Steuern & Abgaben", "icon": "mdi:bank-outline", "arten": ["haus", "sonstiges"],
     "konto": ["Wohnen/Grundsteuer", "Steuern & Abgaben/Gemeinde & Ämter"],
     "woerter": ["grundsteuer", "finanzamt", "steuerbescheid", "gemeindekasse", "stadtkasse", "abgabe", "gebühr"],
     "jaehrlich": True},
    {"id": "anwalt", "name": "Anwalt & Recht", "icon": "mdi:scale-balance",
     "arten": ["fahrzeug", "haus", "sonstiges", "person"],
     "konto": [], "woerter": ["rechtsanwalt", "anwalt", "kanzlei", "gericht", "notar", "mahnbescheid"]},
    # ab 1.1.0 – Prämien vor dem Automobilclub („Club THG-Bonus“ ist eine Prämie)
    {"id": "praemie", "name": "Prämien & Förderung", "icon": "mdi:cash-plus", "arten": ["fahrzeug", "haus"],
     "konto": [], "woerter": ["thg", "treibhausgasquote", "umweltbonus", "förderprogramm", "kfw-zuschuss", "bafa"]},
    {"id": "bussgeld", "name": "Bußgeld & Strafzettel", "icon": "mdi:alert-octagon-outline", "arten": ["fahrzeug"],
     "konto": [], "woerter": ["bußgeld", "bussgeldstelle", "*bussgeldstelle", "verwarnungsgeld", "verwarngeld",
                              "strafzettel", "ordnungswidrigkeit"]},
    {"id": "club", "name": "Automobilclub & Schutzbrief", "icon": "mdi:card-account-details-outline",
     "arten": ["fahrzeug"], "konto": [], "jaehrlich": True,
     "woerter": ["adac", "automobilclub", "auto club", "autoclub", "acv", "avd", "schutzbrief", "pannenhilfe",
                 "pannenschutz"]},
    # ab 1.3.0 – Kategorien für Personen (Reihenfolge zählt: Zahnarzt vor Apotheke vor Arzt, Mittagessen vor Restaurant,
    # Kleidung und Abos vor Shopping). konto_haupt: alle übrigen Unterkategorien dieser Hauptkategorie im Konto.
    {"id": "zahnarzt", "name": "Zahnarzt", "icon": "mdi:tooth-outline", "arten": ["person"], "konto": [],
     "woerter": ["zahnarzt", "*zahnarzt", "zahnärzt", "*zahnärzt", "zahnmedizin", "zahnklinik", "zahnreinigung",
                 "zahnersatz", "zahnspange", "kieferorthopäd", "kieferchirurg", "dentallabor", "dental", "med. dent",
                 "prophylaxe"]},
    {"id": "apotheke", "name": "Apotheke & Medikamente", "icon": "mdi:pill", "arten": ["person"],
     "konto": ["Gesundheit/Apotheke"],
     "woerter": ["apotheke", "*apotheke", "medikament", "arznei", "zuzahlung", "rezeptgebühr", "docmorris", "medpex",
                 "sanicare"]},
    {"id": "arzt", "name": "Arzt & Gesundheit", "icon": "mdi:stethoscope", "arten": ["person"],
     "konto": ["Gesundheit/Aerztliche Behandlung", "Gesundheit/Sonstige Gesundheitsausgaben"],
     "konto_haupt": ["Gesundheit"],
     "woerter": ["arzt", "ärzt", "*arztpraxis", "hausarzt", "facharzt", "kinderarzt", "augenarzt", "frauenarzt",
                 "hautarzt", "hno", "praxis dr", "klinik", "klinikum", "krankenhaus", "labor", "radiolog", "orthopäd",
                 "physiotherap", "krankengymnast", "ergotherap", "logopäd", "psychotherap", "heilprakt", "osteopath",
                 "optiker", "fielmann", "brille", "kontaktlinse", "hörgerät", "hörakustik", "sanitätshaus", "goä",
                 "privatärztlich"]},
    {"id": "mittagessen", "name": "Mittagessen & Kantine", "icon": "mdi:silverware-fork-knife", "arten": ["person"],
     "konto": ["Essen & Trinken/Mittagstisch"],
     "woerter": ["kantine", "*kantine", "mensa", "betriebsrestaurant", "mittagstisch", "mittagessen", "mittagsmenü",
                 "essensmarke", "essensgeld", "schulessen", "schulverpflegung", "cafeteria"]},
    {"id": "essen_gehen", "name": "Restaurant & Lieferdienst", "icon": "mdi:food", "arten": ["person"],
     "konto": ["Essen & Trinken/Restaurants", "Essen & Trinken/Lieferservice", "Freizeit/Essen gehen"],
     "woerter": ["restaurant", "*restaurant", "ristorante", "trattoria", "pizzeria", "gaststätte", "gasthaus", "gasthof",
                 "wirtshaus", "brauhaus", "biergarten", "imbiss", "*imbiss", "döner", "kebap", "kebab", "mcdonald",
                 "burger king", "lieferando", "wolt", "uber eats", "steakhouse", "sushi", "bistro", "café", "cafe",
                 "eiscafé"]},
    {"id": "kleidung", "name": "Kleidung & Schuhe", "icon": "mdi:tshirt-crew-outline", "arten": ["person"],
     "konto": ["Lifestyle/Bekleidung"],
     "woerter": ["kleidung", "bekleidung", "*bekleidung", "schuhe", "*schuhe", "schuhhaus", "zalando", "about you",
                 "h&m", "c&a", "primark", "zara", "deichmann", "peek & cloppenburg", "s.oliver", "esprit", "tk maxx",
                 "snipes", "ernsting"]},
    {"id": "koerperpflege", "name": "Drogerie & Friseur", "icon": "mdi:content-cut", "arten": ["person"],
     "konto": ["Lifestyle/Friseur", "Drogerie/Koerperpflege", "Drogerie/Kosmetik"],
     "woerter": ["friseur", "*friseur", "frisör", "coiffeur", "barbier", "barber", "kosmetik", "*kosmetik",
                 "parfümerie", "douglas", "nagelstudio"]},
    {"id": "abos", "name": "Handy & Abos", "icon": "mdi:cellphone", "arten": ["person"],
     "konto": ["Lifestyle/Mobilfunk", "Lifestyle/Prime-Mitgliedschaft", "Lifestyle/Cloud-Dienste",
               "Freizeit/Streaming & Medien", "Freizeit/Serien & Filme", "Freizeit/Musik & Podcasts",
               "Freizeit/In-App-Kaeufe"],
     "woerter": ["mobilfunk", "handyvertrag", "handyrechnung", "congstar", "telekom", "vodafone", "o2", "1&1",
                 "aldi talk", "spotify", "netflix", "disney+", "disney plus", "dazn", "sky deutschland", "youtube premium",
                 "audible", "icloud", "itunes", "apple.com", "google play", "amazon prime", "prime video",
                 "kindle unlimited"]},
    {"id": "shopping", "name": "Shopping & Online", "icon": "mdi:shopping-outline", "arten": ["person"],
     "konto": ["Lifestyle/Shopping", "Shopping/Online & Handel", "Lifestyle/Elektrohandel", "Lifestyle/Geschenke"],
     "woerter": ["amazon", "*amazon", "amzn", "ebay", "galaxus", "mediamarkt", "media markt", "saturn", "cyberport",
                 "notebooksbilliger", "aliexpress", "temu", "shein", "onlineshop", "online-shop", "bestellung",
                 "kaufbeleg", "kassenbon"]},
    {"id": "freizeit", "name": "Freizeit & Sport", "icon": "mdi:run", "arten": ["person"],
     "konto": ["Freizeit/Sport", "Freizeit/Mitgliedschaft", "Freizeit/Kino", "Freizeit/Veranstaltungen",
               "Freizeit/Feste, Festivals, Konzerte", "Freizeit/Gaming", "Freizeit/Sonstige Freizeitausgaben"],
     "konto_haupt": ["Hobbies", "Hobby"],
     "woerter": ["fitness", "*fitness", "mcfit", "fitx", "sportverein", "turnverein", "tanzschule", "tanzkurs",
                 "musikschule", "kino", "*kino", "cinema", "konzert", "eventim", "eintrittskarte", "ticketmaster",
                 "kletterhalle", "golfclub", "tennis", "playstation", "nintendo", "steampowered", "xbox"]},
    {"id": "bildung", "name": "Bildung & Schule", "icon": "mdi:school-outline", "arten": ["person"],
     "konto": ["Lifestyle/Bildung", "Freizeit/Buecher & Zeitungen", "Kinder/Schule & Foerderung", "Kinder/Klassenkasse"],
     "woerter": ["schule", "schulbuch", "schulgeld", "schulranzen", "klassenfahrt", "klassenkasse", "nachhilfe",
                 "schulbedarf", "schulmaterial", "volkshochschule", "vhs", "fortbildung", "weiterbildung", "seminar", "studium", "hochschule",
                 "universität", "buchhandlung", "bücher", "thalia", "hugendubel"]},
    # ab 1.7.0 – Lebensmittel einer Person vom Kassenzettel (peBs Einkäufe). Ohne Kategorie im Konto und ohne
    # Stichwörter: Lebensmittel-Buchungen gelten meist allen, für eine Person zählt nur, was der Kassenzettel sagt
    {"id": "lebensmittel", "name": "Lebensmittel & Getränke", "icon": "mdi:basket-outline", "arten": ["person"],
     "konto": [], "woerter": []},
    # ab 1.15.0 – was bei einem Auto sonst noch anfallen kann. Fast ohne Stichwörter: von Hand oder durch Claude, damit
    # die Erkennung für Haus und Personen bleibt, wie sie war
    {"id": "zulassung", "name": "Zulassung & Kennzeichen", "icon": "mdi:card-text-outline", "arten": ["fahrzeug"],
     "konto": [], "woerter": ["kfz-zulassung", "zulassungsstelle", "wunschkennzeichen"]},
    {"id": "anschaffung", "name": "Kauf & Anzahlung", "icon": "mdi:car-key", "arten": ["fahrzeug"], "konto": [],
     "woerter": []},
    {"id": "rueckgabe", "name": "Leasing-Rückgabe & Mehr-km", "icon": "mdi:car-arrow-left", "arten": ["fahrzeug"],
     "konto": [], "woerter": []},
    {"id": "wallbox", "name": "Wallbox & Ladezubehör", "icon": "mdi:ev-plug-type2", "arten": ["fahrzeug"],
     "konto": [], "woerter": []},
    {"id": "autodienste", "name": "Apps & Online-Dienste", "icon": "mdi:cellphone-link", "arten": ["fahrzeug"],
     "konto": [], "woerter": []},
    {"id": "sonstiges", "name": "Sonstiges", "icon": "mdi:dots-horizontal-circle-outline",
     "arten": ["fahrzeug", "haus", "sonstiges", "person"], "konto": [], "woerter": []},
]
# Kategorien nur für Personen (ab 1.3.0) – sie zählen nie für Fahrzeug, Haus oder Sonstiges
PERSON_KATEGORIEN = tuple(k["id"] for k in KATEGORIEN if k["arten"] == ["person"])
# Buchungen von Konten einer Person: bei diesen Hauptkategorien im Konto entscheidet der Text (Amazon, Zahnarzt …) –
# bei allen anderen nur die Kategorie im Konto (Lebensmittel, Urlaub oder Wohnen auf der eigenen Karte sind meist für alle)
PERSON_TEXT_HAUPT = ("Sonstiges", "*** zuordnen", "Lifestyle", "Shopping", "Gesundheit")
MAX_KONTEN = 10  # Konten je Person
KATEGORIE_SONSTIGES = "sonstiges"
# Kategorien, deren Buchungen ohne Gruppe unter „Zu entscheiden“ kommen (Tanken und Laden nur vor dem Fahrtenbuch)
BEOBACHTEN = ("benzin", "laden", "leasing", "kfz_steuer", "reifen", "tuev", "werkstatt", "pflege", "parken", "schaden",
              "bussgeld", "club", "garten", "instandhaltung", "abgaben")
# Kategorien aus dem Konto, deren Buchungen alle zur Entscheidung kommen (Versicherungen sind viele – nur Kfz und
# Gebäude; „Auto“ ist bei Finanzguru alles rund ums Auto: Parken, Club, Werkstatt …)
BEOBACHTEN_KONTO = ("Versicherungen/KFZ-Versicherung", "Versicherungen/Wohngebaeudeversicherung", "Mobilitaet/Auto")
# Für welche Art von Gruppe eine Kategorie aus dem Konto steht (wenn die Kategorie selbst mehrere Arten hat)
KONTO_ART = {"Versicherungen/KFZ-Versicherung": "fahrzeug", "Versicherungen/Wohngebaeudeversicherung": "haus",
             "Wohngebaeudeversicherung": "haus", "Mobilitaet/Auto": "fahrzeug"}
# Sammel-Kategorien aus dem Konto: hier entscheidet zuerst der Text (Parkhaus, ADAC, Reifen …), dann die Kategorie
KONTO_ALLGEMEIN = ("Mobilitaet/Auto", "Mobilitaet/Sonstiges Mobilitaet", "Finanzen/Steuern")
# Kategorien, in deren Texten ein Kennzeichen steht (Versicherung, Steuer …) – anderswo sind es meist Parkplatznamen
KENNZEICHEN_KATEGORIEN = ("versicherung", "kfz_steuer", "leasing", "tuev", "werkstatt", "reifen", "schaden",
                          "bussgeld")
# Kategorien ohne „Standard“ (Verträge gehören zu genau einem Fahrzeug; Tanken und Laden regelt das Fahrtenbuch;
# Anwaltskosten sind zu selten und zu verschieden; bei Personen entscheiden Beleg und Konto)
STANDARD_NICHT = ("leasing", "kfz_steuer", "versicherung", "benzin", "laden", "anwalt", "zulassung", "anschaffung",
                  "rueckgabe", "wallbox", "autodienste") + PERSON_KATEGORIEN
# Beleg und Buchung derselben Zahlung, die der Assistent nicht verbunden hat: gleicher Betrag, so viele Tage Abstand
PAAR_TAGE = 14
# Artikel vom Kassenzettel (peBs Einkäufe, ab 1.7.0): Kategorie dort → Kategorie hier (für Personen). Zuerst zählt die
# Kategorie im Konto des Artikels (Drogerie/Koerperpflege → Drogerie & Friseur), dann diese Liste, sonst Sonstiges
EINKAUF_KATEGORIEN = {
    "obst_gemuese": "lebensmittel", "brot": "lebensmittel", "milch": "lebensmittel", "fleisch": "lebensmittel",
    "tiefkuehl": "lebensmittel", "vorrat": "lebensmittel", "suesses": "lebensmittel", "getraenke": "lebensmittel",
    "kaffee": "lebensmittel", "alkohol": "lebensmittel", "drogerie": "koerperpflege", "gesundheit": "apotheke",
    "kleidung": "kleidung", "elektro": "shopping", "geschenke": "shopping", "buero": "bildung", "medien": "bildung",
    "freizeit": "freizeit",
}
# Was vom Beleg bzw. von der Buchung eines Kassenzettels nach Abzug der Artikel für Personen übrig bleibt: darunter
# (Rundung der einzelnen Artikel) zählt der Posten ganz bei den Personen
EINKAUF_REST = 0.05

# Kategorien, die das Fahrtenbuch selbst zählt (seit es Daten hat): Buchungen dazu zählen dann nicht noch einmal
FAHRTENBUCH_KATEGORIEN = ("benzin", "laden")

# Gesamtkosten je Fahrzeug (ab 1.15.0): Kategorien für Energie (abschaltbar), wie das Fahrzeug bezahlt wird und welche
# Bereiche die Karte auch ohne Kosten nennt. nur: e/v = nur dieses Fahrzeug im Fahrtenbuch, leasing = nur bei Leasing
ENERGIE_KATEGORIEN = ("benzin", "laden")
# Gefahrene km (ab 1.16.0): so viel Abstand brauchen die km-Stände mindestens; liegt der Zeitraum mehr als so viele Tage
# außerhalb der bekannten Stände, heißt der Wert „geschätzt“
KM_MIN = 100
KM_MIN_TAGE = 14
KM_LUECKE_TAGE = 14
FINANZIERUNG = {
    "leasing": "Leasingfahrzeug",
    "laeuft": "wird finanziert",
    "abbezahlt": "komplett bezahlt (wurde finanziert)",
    "bezahlt": "komplett bezahlt",
}
BEREICHE: dict[str, dict[str, str]] = {
    "benzin": {"text": "Tankungen aus dem Fahrtenbuch", "nur": "v"},
    "laden": {"text": "Ladekosten aus dem Fahrtenbuch", "nur": "e"},
    "leasing": {"text": "Monatsraten"},
    "kfz_steuer": {"text": "einmal im Jahr vom Hauptzollamt"},
    "versicherung": {"text": "Haftpflicht, Kasko"},
    "reifen": {"text": "neue Reifen, Radwechsel, Einlagerung"},
    "tuev": {"text": "Haupt- und Abgasuntersuchung, meist alle 2 Jahre"},
    "werkstatt": {"text": "Inspektion, Reparaturen, Verschleißteile"},
    "pflege": {"text": "Waschanlage, Aufbereitung"},
    "parken": {"text": "Parkhaus, Maut, Vignette"},
    "zubehoer": {"text": "Ersatzteile, Wischer, Batterie, Matten"},
    "schaden": {"text": "Unfall, Steinschlag, Selbstbeteiligung"},
    "bussgeld": {"text": "Verwarnungen, Strafzettel"},
    "club": {"text": "Automobilclub, Pannenhilfe"},
    "zulassung": {"text": "An- und Ummelden, Schilder"},
    "anschaffung": {"text": "Kaufpreis, Anzahlung, Überführung"},
    "rueckgabe": {"text": "Mehrkilometer und Schäden am Vertragsende", "nur": "leasing"},
    "wallbox": {"text": "Kauf und Einbau, Kabel, Ladekarten-Grundgebühr", "nur": "e"},
    "autodienste": {"text": "kostenpflichtige Hersteller-Apps, Navi-Karten"},
}

# Farben (Reihenfolge fest – validierte Kategorienfarben, hell und dunkel; Gruppen und Kategorien bekommen ihren Platz
# nach ihrer Reihenfolge, nie zyklisch: ab dem 8. Eintrag „Übrige“ in Grau)
FARBEN_HELL = ("#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647")
FARBEN_DUNKEL = ("#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263")

# Grenzen
MAX_GRUPPEN = 30
MAX_REGELN = 300
MAX_EINTRAEGE = 3000
MAX_STICHWOERTER = 20
MAX_KONTO_KATEGORIEN = 20  # Kategorien aus peBs Kontoauszüge je Gruppe
MAX_TEXT = 200
ZU_ENTSCHEIDEN_MAX = 150  # so viele Einträge zeigt „Zu entscheiden“ höchstens (die neuesten zuerst)

DIENSTE = (
    "daten",
    "aktualisieren",
    "zuordnen",
    "eintrag",
    "gruppe",
    "regel",
    "notiz",
    "einstellungen",
    "gruppen",
    "zuordnungen",
    "assistent_offen",
    "assistent_entscheiden",
    "verbund_suchen",
    "verbund_korrektur",
)
NUR_ANTWORT = ("daten", "gruppen", "zuordnungen", "assistent_offen", "verbund_suchen")
