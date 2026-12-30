"""Reine Logik der Kostenaufstellung – ohne Home Assistant, testbar mit ``python -m pytest tests``.

Begriffe
- **Gruppe**: wofür etwas ausgegeben wurde – ein Fahrzeug, das Haus, ein Rechtsstreit … (eigene Liste, im Speicher).
- **Kategorie**: was es war – Werkstatt, Reifen, Versicherung, Kfz-Steuer … (feste Liste in ``const.KATEGORIEN``).
- **Posten**: eine Ausgabe (oder Erstattung) bzw. ein Eintrag ohne Betrag (Chronik). Er entsteht aus einer Quelle:
  ``dok:<id>`` Dokument aus peBs Assistent (Rechnung, Beleg) – mit den Buchungen, die es bezahlt haben;
  ``konto:<uid>`` Buchung aus peBs Kontoauszüge ohne Dokument; ``tank:<id>`` Tankung und ``laden:<JJJJ-MM>``
  Ladekosten eines Monats aus dem Fahrtenbuch; ``hand:<id>`` eigener Eintrag; ab 1.7.0
  ``einkauf:<Bon>:<Person>:<Kategorie>`` die Artikel einer Person von einem Kassenzettel (peBs Einkäufe).
- **Zuordnung**: Gruppe und Kategorie eines Postens – von Hand (zuordnungen), von Claude bei der Auswertung im
  Assistenten (Feld „kosten“), über Regeln (Vertrag, Name, Text) oder von selbst (Fahrtenbuch, Stichwörter, Kategorie
  im Konto, einzige passende Gruppe). Ohne Zuordnung, aber typisch für eine Gruppe → „offen“ (Zu entscheiden).
- **Person** (ab 1.3.0): Gruppe der Art „person“ für eine Person im Haushalt. Dorthin kommen Belege „für“ diese Person
  (Person im peBs Assistent: von Claude erkannt oder von Hand gewählt) und Buchungen von ihren eigenen Konten – beides nur
  mit einer Kategorie für Personen (Arzt, Zahnarzt, Kleidung, Mittagessen …), außer die Person ist von Hand gewählt.
- **Kassenzettel** (ab 1.7.0): Artikel, die peBs Einkäufe einer Person zuschreibt, zählen bei ihr (je Kategorie ein
  Posten). Beleg und Buchung desselben Kassenzettels zählen nur einmal und ohne diese Artikel (einkauf_abgleichen).
"""

from __future__ import annotations

import calendar
import hashlib
import re
import secrets
import unicodedata
from datetime import date, timedelta
from functools import lru_cache
from typing import Any

from .const import (
    ALLGEMEIN,
    ARTEN,
    ART_PERSON,
    BEOBACHTEN,
    BEOBACHTEN_KONTO,
    EINKAUF_KATEGORIEN,
    EINKAUF_REST,
    FAHRTENBUCH_KATEGORIEN,
    FINANZIERUNG,
    KATEGORIEN,
    KATEGORIE_SONSTIGES,
    KM_LUECKE_TAGE,
    KM_MIN,
    KM_MIN_TAGE,
    KENNZEICHEN_KATEGORIEN,
    KONTO_ALLGEMEIN,
    KONTO_ART,
    MAX_EINTRAEGE,
    MAX_GRUPPEN,
    MAX_KONTEN,
    MAX_KONTO_KATEGORIEN,
    MAX_REGELN,
    MAX_STICHWOERTER,
    MAX_TEXT,
    PAAR_TAGE,
    PERSON_KATEGORIEN,
    PERSON_TEXT_HAUPT,
    STANDARD_NICHT,
    ZU_ENTSCHEIDEN_MAX,
)

KAT: dict[str, dict[str, Any]] = {k["id"]: k for k in KATEGORIEN}
QUELLEN = ("dok", "konto", "tank", "laden", "hand", "einkauf")
QUELLE_NAME = {"dok": "Beleg", "konto": "Buchung", "tank": "Tankung", "laden": "Laden", "hand": "Eigener Eintrag",
               "einkauf": "Kassenzettel"}
VON_TEXT = {
    "hand": "von dir zugeordnet",
    "claude": "von Claude bei der Auswertung zugeordnet",
    "regel": "nach deiner Regel",
    "fahrtenbuch": "aus dem Fahrtenbuch",
    "stichwort": "nach einem Stichwort der Gruppe",
    "konto": "nach der Kategorie im Konto",
    "name": "Name der Gruppe im Beleg",
    "einzig": "einzige passende Gruppe",
    "standard": "Standard für diese Kategorie",
    "person": "für diese Person laut peBs Assistent",
    "konto_person": "vom Konto dieser Person",
    "einkauf": "für diese Person laut Kassenzettel (peBs Einkäufe)",
}
NUR_PERSON = "nur-person"  # Art für kategorien_fuer: nur die Kategorien für Personen (ohne gemeinsame wie Sonstiges)
# einkauf: alle Artikel zählen einzeln bei Personen (Kassenzettel); doppelt: dieselbe Zahlung wie ein Beleg, der zählt
STATUS = ("zugeordnet", "offen", "aus", "fahrtenbuch", "ignoriert", "einkauf", "doppelt")
REGEL_ARTEN = ("vertrag", "name", "text")
REGEL_ART_NAME = {"vertrag": "Vertrag", "name": "Name", "text": "Text"}
_ID = re.compile(r"^[a-z][a-z0-9_]{1,40}$")
_KEY = re.compile(r"^(dok|konto|tank|laden|hand|einkauf):[A-Za-z0-9_:.\-]{1,80}$")
_MONAT = re.compile(r"^\d{4}-\d{2}$")
NORM_MERKEN = 20000  # so viele Texte merkt sich norm()
_UMLAUTE = (("ä", "ae"), ("ö", "oe"), ("ü", "ue"), ("ß", "ss"))


# ---------------------------------------------------------------- kleine Hilfen

def txt(wert: Any, laenge: int = MAX_TEXT) -> str:
    """Einzeiliger, gekürzter Text."""
    if wert is None:
        return ""
    return re.sub(r"\s+", " ", str(wert)).strip()[:laenge]


def norm(wert: Any) -> str:
    """Zum Vergleichen: klein, Umlaute ausgeschrieben, ohne Akzente und Satzzeichen (außer - / & .)."""
    return _norm(str(wert or ""))


@lru_cache(maxsize=NORM_MERKEN)
def _norm(s: str) -> str:
    """Gemerkt (ab 1.20.1): dieselben Kategorien, Namen und Texte kommen beim Zuordnen tausendfach vor."""
    s = s.lower()
    for a, b in _UMLAUTE:
        s = s.replace(a, b)
    s = unicodedata.normalize("NFKD", s)
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = re.sub(r"[^a-z0-9\-/&.+ ]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def kat_norm(wert: Any) -> str:
    """Kategorie aus peBs Kontoauszüge zum Vergleichen („Mobilität/Parken“ = „Mobilitaet/Parken“)."""
    haupt, _, unter = str(wert or "").partition("/")
    return f"{norm(haupt)}/{norm(unter)}" if unter else norm(haupt)


def zahl(wert: Any) -> float | None:
    """Zahl aus 48.77, „48,77“, „1.234,56 €“ – None, wenn nichts Sinnvolles."""
    if wert is None or isinstance(wert, bool):
        return None
    if isinstance(wert, (int, float)):
        x = float(wert)
    else:
        s = re.sub(r"[^\d,.\-−]", "", str(wert)).replace("−", "-")
        if not s or s in ("-", ".", ","):
            return None
        if "," in s:
            s = s.replace(".", "").replace(",", ".")
        elif s.count(".") > 1:
            s = s.replace(".", "")
        try:
            x = float(s)
        except ValueError:
            return None
    if x != x or abs(x) > 10_000_000:  # NaN oder unsinnig groß
        return None
    return round(x, 2)


def ganz(wert: Any) -> int | None:
    """Ganze Zahl (km-Stand) – „97.205“ ist 97205."""
    if wert is None or isinstance(wert, bool):
        return None
    s = re.sub(r"[^\d]", "", str(wert).split(",")[0]) if not isinstance(wert, (int, float)) else str(int(wert))
    if not s:
        return None
    x = int(s)
    return x if 0 <= x <= 5_000_000 else None


def datum_iso(wert: Any) -> str:
    """JJJJ-MM-TT oder leer. Nimmt auch „TT.MM.JJJJ“ und Zeitstempel."""
    s = str(wert or "").strip()
    m = re.match(r"^(\d{1,2})\.(\d{1,2})\.(\d{4})", s)
    if m:
        s = f"{m.group(3)}-{int(m.group(2)):02d}-{int(m.group(1)):02d}"
    try:
        return date.fromisoformat(s[:10]).isoformat()
    except ValueError:
        return ""


def monat(iso: str) -> str:
    return str(iso or "")[:7]


def monat_plus(m: str, n: int) -> str:
    j, mo = int(m[:4]), int(m[5:7]) - 1 + n
    return f"{j + mo // 12:04d}-{mo % 12 + 1:02d}"


def monate_zwischen(von: str, bis: str) -> list[str]:
    """Alle Monate von … bis (einschließlich), JJJJ-MM."""
    if not (_MONAT.match(von or "") and _MONAT.match(bis or "")) or von > bis:
        return []
    aus, m = [], von
    while m <= bis and len(aus) < 600:
        aus.append(m)
        m = monat_plus(m, 1)
    return aus


def monatsende(m: str) -> str:
    j, mo = int(m[:4]), int(m[5:7])
    return f"{m}-{calendar.monthrange(j, mo)[1]:02d}"


def neue_id(praefix: str) -> str:
    return f"{praefix}{secrets.token_hex(5)}"


def slug(name: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "_", norm(name)).strip("_")
    return s[:30] or "gruppe"


def r2(x: float) -> float:
    return round(float(x) + 0.0, 2)


# Kfz-Kennzeichen im (normalisierten) Text: Ort, Buchstaben, Ziffern – Schreibweise egal („AB-CD 123“, „AB CD 1 23“)
_KZ = re.compile(r"(?<![a-z0-9])([a-z]{1,3})[ -]{1,3}([a-z]{1,2})[ -]{0,2}(\d(?: ?\d){0,3})(?: ?[eh])?(?![a-z0-9])")
_KZ_WORT = re.compile(r"^([a-z]{1,3})[ -]*([a-z]{1,2})[ -]*(\d{1,4})[eh]?$")


def kennzeichen(text: Any) -> list[str]:
    """Kennzeichen in einem Text, als „AB-CD 123“ (ohne Doppelte, in der Reihenfolge des Textes)."""
    aus: list[str] = []
    for m in _KZ.finditer(norm(text)):
        k = f"{m.group(1).upper()}-{m.group(2).upper()} {m.group(3).replace(' ', '')}"
        if k not in aus:
            aus.append(k)
    return aus


def _kz_kompakt(wert: Any) -> str:
    """Kennzeichen ohne Trenner („AB-CD 123“ → „abcd123“) – leer, wenn es keins ist."""
    m = _KZ_WORT.match(norm(wert))
    return f"{m.group(1)}{m.group(2)}{m.group(3)}" if m else ""


def _wort_passt(wort: str, text_n: str) -> bool:
    """Stichwort im (normalisierten) Text: am Wortanfang – mit „*“ vorne auch mitten im Wort (Winterreifen). Ein
    Kennzeichen passt in jeder Schreibweise („AB-CD 123“ = „AB CD 1 23“)."""
    if not wort:
        return False
    ueberall = wort.startswith("*")
    w = norm(wort.lstrip("*"))
    if not w:
        return False
    if ueberall:
        return w in text_n
    kz = _kz_kompakt(w) if any(c.isdigit() for c in w) else ""
    if kz and kz in {_kz_kompakt(k) for k in kennzeichen(text_n)}:
        return True
    return re.search(r"(?<![a-z0-9])" + re.escape(w), text_n) is not None


def _name_passt(name: str, text_n: str) -> bool:
    """Name einer Gruppe als eigenes Wort im Text – auch kurze („XY“ in „Leasing XY“, „XY4“; nicht in „XYZ“)."""
    n = norm(name)
    return len(n) >= 2 and re.search(r"(?<![a-z0-9])" + re.escape(n) + r"(?![a-z])", text_n) is not None


def woerter_liste(roh: Any, maximal: int = MAX_STICHWOERTER) -> list[str]:
    """Stichwörter aus Liste oder Text (Komma, Semikolon, Zeilen) – ohne Doppelte."""
    teile = roh if isinstance(roh, list) else re.split(r"[,;\n]", str(roh or ""))
    aus: list[str] = []
    for t in teile:
        t = txt(t, 60)
        if t and norm(t.lstrip("*")) and norm(t) not in [norm(x) for x in aus]:
            aus.append(t)
    return aus[:maximal]


def konto_liste(roh: Any, maximal: int = MAX_KONTO_KATEGORIEN) -> list[str]:
    """Kategorien aus peBs Kontoauszüge („Haupt/Unter“) aus Liste (Karte) oder Text – ohne Doppelte
    (Mobilität = Mobilitaet). Namen können Kommas enthalten („Mobilitaet/KFZ Finanzierung, Leasing“): Im Text trennt ein
    Komma deshalb nur vor dem nächsten „Haupt/…“ – ein Stück ohne Schrägstrich gehört noch zum Namen davor."""
    if isinstance(roh, list):
        teile = [str(x or "") for x in roh]
    else:
        teile = []
        for zeile in re.split(r"[;\n]", str(roh or "")):
            stuecke: list[str] = []
            for s in zeile.split(","):
                if stuecke and "/" not in s and "/" in stuecke[-1]:
                    stuecke[-1] += "," + s
                else:
                    stuecke.append(s)
            teile += stuecke
    aus: list[str] = []
    for t in teile:
        t = txt(t, 80)
        if t and kat_norm(t) and kat_norm(t) not in [kat_norm(x) for x in aus]:
            aus.append(t)
    return aus[:maximal]


# ---------------------------------------------------------------- Kategorien

def kategorien_fuer(art: str | None) -> list[dict[str, Any]]:
    """Kategorien einer Art von Gruppe – ohne Art alle; ALLGEMEIN: alle außer denen nur für Personen (so erkennt
    man Fahrzeug und Haus wie vor 1.3.0); NUR_PERSON: nur die für Personen."""
    if art == ALLGEMEIN:
        return [k for k in KATEGORIEN if set(k["arten"]) - {ART_PERSON}]
    if art == NUR_PERSON:
        return [k for k in KATEGORIEN if k["id"] in PERSON_KATEGORIEN]
    return [k for k in KATEGORIEN if not art or art in k["arten"]]


def kategorie_finden(wert: Any, art: str | None = None) -> str | None:
    """Kategorie nach Kennung oder Namen (auch ungefähr: „Reifen“ → reifen, „Radwechsel“ → reifen). Die Kennung zählt
    zuerst und unverändert (ab 1.7.1 – „essen_gehen“ wurde über norm() zu „essen gehen“ und fand sich nicht)."""
    roh = str(wert or "").strip()
    w = norm(roh)
    if not w:
        return None
    kandidaten = kategorien_fuer(art) or KATEGORIEN
    for k in kandidaten:
        if roh == k["id"]:
            return k["id"]
    for k in kandidaten:
        if w in (norm(k["id"]), norm(k["name"])):
            return k["id"]
    for k in kandidaten:
        if any(norm(t) == w for t in k["name"].replace("&", "/").split("/")):
            return k["id"]
    return kategorie_aus_text(wert, art)


def kategorie_aus_konto(kat_konto: str, art: str | None = None) -> str | None:
    """Kategorie aus der Kategorie im Konto – genau („Gesundheit/Apotheke“), sonst über die Hauptkategorie (konto_haupt:
    „Gesundheit/…“ → Arzt & Gesundheit)."""
    kn = kat_norm(kat_konto)
    if not kn:
        return None
    kandidaten = kategorien_fuer(art)
    for k in kandidaten:
        if kn in [kat_norm(x) for x in k["konto"]]:
            return k["id"]
    haupt = kn.partition("/")[0]
    for k in kandidaten:
        if haupt and haupt in [norm(x) for x in k.get("konto_haupt") or []]:
            return k["id"]
    return None


def kategorie_aus_text(text: Any, art: str | None = None) -> str | None:
    t = norm(text)
    if not t:
        return None
    for k in kategorien_fuer(art):
        if any(_wort_passt(w, t) for w in k["woerter"]):
            return k["id"]
    return None


def kategorie_name(kid: str | None) -> str:
    return KAT.get(kid or "", {}).get("name", "") if kid else ""


def beobachtet_konto(kat_konto: str) -> bool:
    """Buchungen dieser Kontoauszüge-Kategorie ohne Gruppe kommen unter „Zu entscheiden“."""
    kn = kat_norm(kat_konto)
    if not kn:
        return False
    if kn in [kat_norm(x) for x in BEOBACHTEN_KONTO]:
        return True
    return any(kn in [kat_norm(x) for x in KAT[k]["konto"]] for k in BEOBACHTEN if k in KAT)


def konto_kategorien_gewuenscht(gruppen: list[dict[str, Any]]) -> list[str]:
    """Welche Kategorien aus peBs Kontoauszüge gelesen werden (normalisiert). Die Kategorien für Personen nicht – deren
    Buchungen kommen von den Konten der Personen (quellen.konto_holen)."""
    aus: list[str] = []
    for k in KATEGORIEN:
        if k["id"] not in PERSON_KATEGORIEN:
            aus += k["konto"]
    aus += list(BEOBACHTEN_KONTO)
    aus += ["Finanzen/Steuern", "Mobilitaet/Sonstiges Mobilitaet"]  # Kfz-Steuer steht oft hier
    for g in gruppen:
        aus += g.get("konto") or []
    return sorted({kat_norm(x) for x in aus if x})


# ---------------------------------------------------------------- Speicher

def ab_standard(heute: date) -> str:
    return date(heute.year - 1, 1, 1).isoformat()


def speicher_leer(heute: date) -> dict[str, Any]:
    return {"version": 1, "gruppen": [], "gestartet": False, "zuordnungen": {}, "regeln": [], "eintraege": [],
            "notizen": {}, "einstellungen": {"ab": ab_standard(heute), "standard": {},
                                             "vollkosten": {"energie": True, "allgemein": True}}}


def gruppen_start(namen: dict[str, str] | None) -> list[dict[str, Any]]:
    """Erste Gruppen: die beiden Fahrzeuge aus dem Fahrtenbuch (wenn es eingerichtet ist) und das Haus."""
    aus: list[dict[str, Any]] = []
    namen = namen or {}
    vorhanden: set[str] = set()
    for schluessel, icon in (("v", "mdi:car"), ("e", "mdi:car-electric")):
        name = txt(namen.get(schluessel), 40)
        if not name:
            continue
        g = gruppe_neu({"name": name, "art": "fahrzeug", "icon": icon, "fahrtenbuch": schluessel,
                        "stichwoerter": [name] if len(norm(name)) >= 4 else []}, vorhanden)
        vorhanden.add(g["id"])
        aus.append(g)
    aus.append(gruppe_neu({"name": "Haus", "art": "haus", "icon": "mdi:home-outline"}, vorhanden))
    return aus


def gruppe_neu(roh: dict[str, Any], vorhanden: set[str]) -> dict[str, Any]:
    gid = f"g_{slug(roh.get('name') or 'gruppe')}"
    basis, n = gid, 2
    while gid in vorhanden:
        gid = f"{basis}_{n}"
        n += 1
    art = roh.get("art") if roh.get("art") in ARTEN else "sonstiges"
    g = {"id": gid, "name": txt(roh.get("name"), 40) or "Gruppe", "art": art,
         "icon": _icon(roh.get("icon")) or ARTEN[art]["icon"],
         "fahrtenbuch": roh.get("fahrtenbuch") if roh.get("fahrtenbuch") in ("e", "v") and art == "fahrzeug" else "",
         "stichwoerter": woerter_liste(roh.get("stichwoerter")), "konto": konto_liste(roh.get("konto")),
         "notiz": txt(roh.get("notiz"), 300), "aus": bool(roh.get("aus"))}
    if art == "fahrzeug" and roh.get("finanzierung") in FINANZIERUNG:
        g["finanzierung"] = roh["finanzierung"]
    if art == "fahrzeug" and re.fullmatch(r"sensor\.[a-z0-9_]+", str(roh.get("km_sensor") or "").strip()):
        g["km_sensor"] = str(roh["km_sensor"]).strip()  # ab 1.16.0: km-Stand (Tacho) für die Kosten je 100 km
    if art == "fahrzeug":  # ab 1.20.0: Prognose der Gesamtsumme – Zahl bzw. Datum oder ein Sensor, der sie liefert
        for feld in ("gesamt_eur", "gesamt_km", "gesamt_von", "gesamt_bis"):
            wert = str(roh.get(feld) if roh.get(feld) is not None else "").strip()
            if feld in ("gesamt_eur", "gesamt_km") and re.fullmatch(r"\d{1,3}(\.\d{3})+", wert):
                wert = wert.replace(".", "")  # „25.000“ = 25000
            if _SENSOR.fullmatch(wert):
                g[feld] = wert
            elif feld in ("gesamt_von", "gesamt_bis"):
                if datum_iso(wert):
                    g[feld] = datum_iso(wert)
            elif (zahl(wert) or 0) > 0:
                g[feld] = zahl(wert)
        werte = _restwerte(roh)
        if werte:
            g["restwerte"] = werte
    if art in ("fahrzeug", "sonstiges") and not g["fahrtenbuch"] and wahr(roh.get("aufteilen")):
        g["aufteilen"] = True  # ab 1.15.0: gemeinsame Autokosten, zählen zu gleichen Teilen bei den Fahrzeugen mit
    if art == ART_PERSON:
        # Person im Haushalt (Name wie in Home Assistant), ihre Konten (automatisch: Konten nur mit ihrem Namen) und
        # welche Kategorien von dort zählen (None = alle für Personen)
        kats = roh.get("konto_kategorien")
        g.update(person=txt(roh.get("person"), 60) or g["name"],
                 konten_auto=wahr(roh.get("konten_auto"), True),
                 konten=_konten_liste(roh.get("konten")),
                 konto_kategorien=[k for k in dict.fromkeys(str(x) for x in kats) if k in PERSON_KATEGORIEN]
                 if isinstance(kats, (list, tuple)) else None)
    return g


_SENSOR = re.compile(r"sensor\.[a-z0-9_]+")
MAX_RESTWERTE = 30


def _restwerte(roh: dict[str, Any]) -> list[list[Any]]:
    """Geschätzter Wert des Fahrzeugs mit Verlauf (ab 1.20.0): [[Datum, €], …], der neueste zuletzt. `restwert` mit
    `restwert_am` setzt den Wert für diesen Tag, ein leerer `restwert` löscht alle."""
    nach = {datum_iso(x[0]): zahl(x[1]) for x in roh.get("restwerte") or [] if isinstance(x, (list, tuple)) and len(x) == 2}
    if "restwert" in roh:
        roh_wert = str(roh.get("restwert") if roh.get("restwert") is not None else "").strip()
        if re.fullmatch(r"\d{1,3}(\.\d{3})+", roh_wert):
            roh_wert = roh_wert.replace(".", "")
        neu, am = zahl(roh_wert), datum_iso(roh.get("restwert_am"))
        if neu is None:
            return []
        if am and (not nach or nach[max(nach)] != neu):
            nach[am] = neu
    return [[t, w] for t, w in sorted(nach.items()) if t and w is not None and w >= 0][-MAX_RESTWERTE:]


def prognose_sensoren(gruppen: list[dict[str, Any]]) -> list[str]:
    felder = ("gesamt_eur", "gesamt_km", "gesamt_von", "gesamt_bis")
    return [g[f] for g in gruppen for f in felder if _SENSOR.fullmatch(str(g.get(f) or ""))]


def prognose(gruppen: list[dict[str, Any]], statistik: dict[str, Any], sensoren: dict[str, Any],
             heute: date) -> dict[str, Any]:
    """Je Fahrzeug, was für die Prognose der Gesamtsumme feststeht (ab 1.20.0): `eur` = Summe fürs Auto selbst (alle Raten,
    Kaufpreis), `km` = damit gefahrene km (ohne Angabe der letzte bekannte Tachostand – gilt fürs neu gekaufte Auto),
    `monate` = Dauer von `von` bis `bis` (ohne Angabe heute), `restwert` (nicht bei Leasing – das Auto geht zurück)."""
    def wert(roh: Any) -> Any:
        return sensoren.get(roh) if isinstance(roh, str) and _SENSOR.fullmatch(roh) else roh

    aus: dict[str, Any] = {}
    for g in gruppen:
        eur = zahl(wert(g.get("gesamt_eur")))
        if g["art"] != "fahrzeug" or g.get("aufteilen") or g.get("aus") or not eur:
            continue
        st = (statistik.get("gruppen") or {}).get(g["id"]) or {}
        km = zahl(wert(g.get("gesamt_km")))
        e: dict[str, Any] = {"eur": eur, "km": km or st.get("km_stand"), "bis_heute": not g.get("gesamt_bis")}
        if not km and st.get("km_stand"):
            e["km_am"] = st.get("km_bis")
        von, bis = datum_iso(wert(g.get("gesamt_von"))), datum_iso(wert(g.get("gesamt_bis")))
        if not g.get("gesamt_bis"):
            bis = heute.isoformat()
        if von and bis and bis > von:
            tage = (date.fromisoformat(bis) - date.fromisoformat(von)).days
            e.update(von=von, bis=bis, monate=round(tage / 30.4375, 1))
        if g.get("restwerte") and g.get("finanzierung") != "leasing":
            e["restwert"], e["restwert_am"] = g["restwerte"][-1][1], g["restwerte"][-1][0]
            e["restwerte"] = g["restwerte"]
        aus[g["id"]] = e
    return aus


def wahr(wert: Any, standard: bool = False) -> bool:
    """Ja/Nein aus Dienst-Daten („true“, „ja“, 1 …) – fehlt der Wert, gilt der Standard."""
    if wert is None or wert == "":
        return standard
    if isinstance(wert, str):
        return wert.strip().lower() in ("1", "true", "ja", "yes", "on", "an")
    return bool(wert)


def _konten_liste(roh: Any) -> list[str]:
    """Kontonamen (wie in peBs Kontoauszüge) – Liste oder Text mit Semikolon bzw. Zeilen (Namen können Kommas haben)."""
    teile = roh if isinstance(roh, (list, tuple)) else re.split(r"[;\n]", str(roh or ""))
    aus: list[str] = []
    for t in teile:
        t = txt(t, 80)
        if t and t not in aus:
            aus.append(t)
    return aus[:MAX_KONTEN]


def _icon(wert: Any) -> str:
    s = str(wert or "").strip()
    return s if re.fullmatch(r"mdi:[a-z0-9\-]{2,60}", s) else ""


def speicher_sauber(roh: Any, heute: date) -> dict[str, Any]:
    """Gespeicherte Daten prüfen (tolerant – Unlesbares fällt weg)."""
    sp = speicher_leer(heute)
    if not isinstance(roh, dict):
        return sp
    sp["gestartet"] = bool(roh.get("gestartet"))
    if roh.get("personen_v"):
        sp["personen_v"] = int(roh.get("personen_v") or 1)
    ids: set[str] = set()
    for g in roh.get("gruppen") or []:
        if isinstance(g, dict) and _ID.match(str(g.get("id") or "")) and g["id"] not in ids:
            neu = gruppe_neu(g, set())
            neu["id"] = g["id"]
            ids.add(g["id"])
            sp["gruppen"].append(neu)
    sp["gruppen"] = sp["gruppen"][:MAX_GRUPPEN]
    for key, z in (roh.get("zuordnungen") or {}).items():
        if _KEY.match(str(key)) and isinstance(z, dict):
            sp["zuordnungen"][key] = {k: z[k] for k in ("gruppe", "kategorie", "aus", "zeit", "von", "vorher") if k in z}
    for r in roh.get("regeln") or []:
        if isinstance(r, dict) and r.get("art") in REGEL_ARTEN and txt(r.get("wert"), 120):
            sp["regeln"].append({"id": str(r.get("id") or neue_id("r")), "art": r["art"], "wert": txt(r["wert"], 120),
                                 "name": txt(r.get("name"), 120), "gruppe": str(r.get("gruppe") or ""),
                                 "kategorie": str(r.get("kategorie") or ""), "aus": bool(r.get("aus")),
                                 "zeit": str(r.get("zeit") or "")})
    sp["regeln"] = sp["regeln"][:MAX_REGELN]
    for e in roh.get("eintraege") or []:
        if isinstance(e, dict) and datum_iso(e.get("datum")):
            sp["eintraege"].append({"id": str(e.get("id") or neue_id("h")), "datum": datum_iso(e["datum"]),
                                    "gruppe": str(e.get("gruppe") or ""), "kategorie": str(e.get("kategorie") or ""),
                                    "betrag": zahl(e.get("betrag")), "was": txt(e.get("was"), 160),
                                    "km": ganz(e.get("km")), "notiz": txt(e.get("notiz"), 500),
                                    "jahr": bool(e.get("jahr"))})
    sp["eintraege"] = sp["eintraege"][-MAX_EINTRAEGE:]
    for key, t in (roh.get("notizen") or {}).items():
        if _KEY.match(str(key)) and txt(t, 500):
            sp["notizen"][key] = txt(t, 500)
    e = roh.get("einstellungen") if isinstance(roh.get("einstellungen"), dict) else {}
    sp["einstellungen"]["ab"] = datum_iso(e.get("ab")) or sp["einstellungen"]["ab"]
    sp["einstellungen"]["standard"] = {k: str(g) for k, g in (e.get("standard") or {}).items()
                                       if k in KAT and k not in STANDARD_NICHT and str(g) in ids}
    vollkosten_setzen(sp, e.get("vollkosten"))
    return sp


def vollkosten_setzen(sp: dict[str, Any], d: Any) -> None:
    """Was in den Gesamtkosten je Fahrzeug mitzählt: energie (Tanken, Laden), allgemein (Anteil gemeinsamer Kosten)."""
    ziel = sp["einstellungen"].setdefault("vollkosten", {"energie": True, "allgemein": True})
    for k in ("energie", "allgemein"):
        if isinstance(d, dict) and d.get(k) is not None:
            ziel[k] = wahr(d[k], True)


def gruppe_aendern(sp: dict[str, Any], d: dict[str, Any]) -> dict[str, Any]:
    """Gruppe anlegen (ohne id), ändern oder löschen (loeschen). Antwort {ok, gruppe} bzw. {ok: False, fehler}."""
    gruppen: list[dict[str, Any]] = sp["gruppen"]
    gid = str(d.get("id") or "").strip()
    if d.get("loeschen"):
        g = next((x for x in gruppen if x["id"] == gid), None)
        if g is None:
            return {"ok": False, "fehler": "Diese Gruppe gibt es nicht."}
        gruppen.remove(g)
        # Zuordnungen und Regeln dieser Gruppe gehen mit (die Posten kommen wieder unter „Zu entscheiden“)
        for key in [k for k, z in sp["zuordnungen"].items() if z.get("gruppe") == gid]:
            del sp["zuordnungen"][key]
        sp["regeln"] = [r for r in sp["regeln"] if r.get("gruppe") != gid or r.get("aus")]
        std = sp["einstellungen"].setdefault("standard", {})
        for kat in [k for k, g2 in std.items() if g2 == gid]:
            del std[kat]
        for e in sp["eintraege"]:
            if e.get("gruppe") == gid:
                e["gruppe"] = ""
        return {"ok": True, "text": f"Gruppe „{g['name']}“ gelöscht."}
    if "name" in d and not txt(d.get("name"), 40):
        return {"ok": False, "fehler": "Bitte einen Namen eintragen."}
    if gid:
        g = next((x for x in gruppen if x["id"] == gid), None)
        if g is None:
            return {"ok": False, "fehler": "Diese Gruppe gibt es nicht."}
        name = txt(d.get("name"), 40) if "name" in d else g["name"]
        if any(norm(x["name"]) == norm(name) and x["id"] != gid for x in gruppen):
            return {"ok": False, "fehler": f"Eine Gruppe „{name}“ gibt es schon."}
        neu = gruppe_neu({**g, **{k: v for k, v in d.items() if k != "id"}}, set())
        neu["id"] = gid
        gruppen[gruppen.index(g)] = neu
        if "nach" in d:  # Reihenfolge: an diese Stelle schieben
            gruppen.remove(neu)
            gruppen.insert(max(0, min(len(gruppen), int(d.get("nach") or 0))), neu)
        return {"ok": True, "gruppe": neu, "text": f"Gruppe „{neu['name']}“ gespeichert."}
    if len(gruppen) >= MAX_GRUPPEN:
        return {"ok": False, "fehler": f"Höchstens {MAX_GRUPPEN} Gruppen."}
    name = txt(d.get("name"), 40)
    if not name:
        return {"ok": False, "fehler": "Bitte einen Namen eintragen."}
    if any(norm(x["name"]) == norm(name) for x in gruppen):
        return {"ok": False, "fehler": f"Eine Gruppe „{name}“ gibt es schon."}
    neu = gruppe_neu(d, {x["id"] for x in gruppen})
    gruppen.append(neu)
    return {"ok": True, "gruppe": neu, "text": f"Gruppe „{neu['name']}“ angelegt."}


def eintrag_aendern(sp: dict[str, Any], d: dict[str, Any], heute: date) -> dict[str, Any]:
    """Eigener Eintrag: anlegen, ändern (id) oder löschen (loeschen). Ohne Betrag = Eintrag in der Chronik."""
    liste: list[dict[str, Any]] = sp["eintraege"]
    eid = str(d.get("id") or "").strip()
    alt = next((e for e in liste if e["id"] == eid), None) if eid else None
    if eid and alt is None:
        return {"ok": False, "fehler": "Diesen Eintrag gibt es nicht."}
    if d.get("loeschen"):
        if alt is None:
            return {"ok": False, "fehler": "Diesen Eintrag gibt es nicht."}
        liste.remove(alt)
        sp["notizen"].pop(f"hand:{eid}", None)
        return {"ok": True, "text": "Eintrag gelöscht."}
    basis = dict(alt or {})
    basis.update({k: v for k, v in d.items() if k not in ("id", "loeschen")})
    datum = datum_iso(basis.get("datum")) or (heute.isoformat() if alt is None else "")
    if not datum:
        return {"ok": False, "fehler": "Datum bitte als JJJJ-MM-TT angeben."}
    if datum > (heute + timedelta(days=366)).isoformat():
        return {"ok": False, "fehler": "Das Datum liegt zu weit in der Zukunft."}
    gruppe = gruppe_finden(basis.get("gruppe"), sp["gruppen"])
    if not gruppe:
        return {"ok": False, "fehler": "Bitte eine Gruppe wählen."}
    art = next(g["art"] for g in sp["gruppen"] if g["id"] == gruppe)
    kategorie = kategorie_finden(basis.get("kategorie"), art) or KATEGORIE_SONSTIGES
    was = txt(basis.get("was"), 160)
    betrag = zahl(basis.get("betrag")) if basis.get("betrag") not in (None, "") else None
    if not was and betrag is None:
        return {"ok": False, "fehler": "Bitte eintragen, was gemacht wurde – oder einen Betrag."}
    neu = {"id": alt["id"] if alt else neue_id("h"), "datum": datum, "gruppe": gruppe, "kategorie": kategorie,
           "betrag": betrag, "was": was or kategorie_name(kategorie), "km": ganz(basis.get("km")),
           "notiz": txt(basis.get("notiz"), 500), "jahr": bool(basis.get("jahr"))}
    if alt is not None:
        liste[liste.index(alt)] = neu
    else:
        if len(liste) >= MAX_EINTRAEGE:
            return {"ok": False, "fehler": f"Höchstens {MAX_EINTRAEGE} eigene Einträge."}
        liste.append(neu)
    return {"ok": True, "eintrag": neu, "key": f"hand:{neu['id']}",
            "text": "Eintrag gespeichert." if alt else "Eintrag angelegt."}


# ---------------------------------------------------------------- Personen (ab 1.3.0)

def ist_person(g: dict[str, Any] | None) -> bool:
    return bool(g) and g.get("art") == ART_PERSON


def person_name(g: dict[str, Any]) -> str:
    """Name der Person im Haushalt (wie in Home Assistant) – sonst der Name der Gruppe."""
    return txt(g.get("person"), 60) or g.get("name") or ""


def person_gruppe(name: Any, gruppen: list[dict[str, Any]]) -> str | None:
    """Personen-Gruppe zu einem Namen aus dem Assistenten („für Anna“): genau gleich, sonst eindeutig als eigenes Wort
    („Anna Muster“ → Anna). Ausgeblendete Gruppen zählen nicht."""
    n = norm(name)
    if not n:
        return None
    personen = [g for g in gruppen if ist_person(g) and not g.get("aus")]
    genau = [g["id"] for g in personen if n in (norm(person_name(g)), norm(g["name"]))]
    if genau:
        return genau[0]
    treffer = [g["id"] for g in personen if any(_name_passt(x, n) for x in {person_name(g), g["name"]} if x)]
    return treffer[0] if len(treffer) == 1 else None


def konten_der_person(g: dict[str, Any], konten: list[str], haushalt: list[str]) -> list[str]:
    """Konten einer Personen-Gruppe: von Hand gewählt, sonst automatisch – die Konten, in deren Namen genau diese Person
    aus dem Haushalt steht („PayPal Anna“; Gemeinschaftskonten wie „Giro Anna Ben“ nicht)."""
    if not ist_person(g):
        return []
    if not g.get("konten_auto", True):
        return list(g.get("konten") or [])[:MAX_KONTEN]
    name = person_name(g)
    andere = [h for h in haushalt if norm(h) and norm(h) != norm(name)]
    aus: list[str] = []
    for k in konten:
        kn = norm(k)
        if _name_passt(name, kn) and not any(_name_passt(h, kn) for h in andere) and k not in aus:
            aus.append(k)
    return aus[:MAX_KONTEN]


def person_konten(sp: dict[str, Any], konten: list[str], haushalt: list[str]) -> dict[str, str]:
    """Kontoname → Personen-Gruppe (nur eingeblendete Gruppen; hat ein Konto zwei Personen, gilt keine)."""
    aus: dict[str, str] = {}
    doppelt: set[str] = set()
    for g in sp["gruppen"]:
        if not ist_person(g) or g.get("aus"):
            continue
        for k in konten_der_person(g, konten, haushalt):
            if k in aus and aus[k] != g["id"]:
                doppelt.add(k)
            aus.setdefault(k, g["id"])
    return {k: v for k, v in aus.items() if k not in doppelt}


def personen_anlegen(sp: dict[str, Any], haushalt: list[str]) -> list[str]:
    """Für jede Person im Haushalt (Personen in Home Assistant) eine Gruppe der Art Person – außer, es gibt schon eine
    (auch ausgeblendet). Antwort: die Namen der angelegten."""
    angelegt: list[str] = []
    for name in haushalt:
        name = txt(name, 40)
        if not name or len(sp["gruppen"]) >= MAX_GRUPPEN:
            continue
        if any(norm(name) in (norm(person_name(g)) if ist_person(g) else "", norm(g["name"])) for g in sp["gruppen"]):
            continue
        g = gruppe_neu({"name": name, "art": ART_PERSON, "person": name}, {x["id"] for x in sp["gruppen"]})
        sp["gruppen"].append(g)
        angelegt.append(name)
    return angelegt


def person_kategorie_buchung(p: dict[str, Any]) -> str | None:
    """Kategorie für eine Person aus einer Buchung (Posten oder Buchung von peBs Kontoauszüge): die Kategorie im Konto
    (genau, sonst die Hauptkategorie wie „Gesundheit“) – der Text nur bei unklaren Hauptkategorien (Sonstiges,
    Lifestyle …). Lebensmittel, Urlaub oder Wohnen auf der eigenen Karte gelten meist allen: keine Kategorie."""
    kk = p.get("kat_konto")
    if kk is None:
        kk = f"{p.get('kategorie') or ''}/{p.get('unterkategorie') or ''}".strip("/")
    kat = kategorie_aus_konto(kk, NUR_PERSON)
    if kat:
        return kat
    if kat_norm(kk).partition("/")[0] in [norm(h) for h in PERSON_TEXT_HAUPT]:
        text = p.get("text") if p.get("kat_konto") is not None else _konto_text(p)
        return kategorie_aus_text(text or p.get("titel"), NUR_PERSON)
    return None


# ---------------------------------------------------------------- Gruppen finden

def gruppe_finden(wert: Any, gruppen: list[dict[str, Any]]) -> str | None:
    """Gruppe nach Kennung oder Namen (genau, sonst eindeutig enthalten: „Muster Kombi“ → Kombi) – bei Personen auch
    nach dem Namen der Person. Ab 1.7.1 zählt die Kennung zuerst und unverändert: norm() macht aus „_“ ein Leerzeichen,
    bis dahin fand sich eine Gruppe deshalb nur über ihren Namen – nach dem Umbenennen („g_garage“ heißt jetzt
    „Stellplatz & Garage“) gar nicht mehr, bei ähnlichen Namen („Bahn“, „Bus & Bahn“) sogar die falsche."""
    roh = str(wert or "").strip()
    for g in gruppen:
        if roh and roh == g["id"]:
            return g["id"]
    w = norm(roh)
    if not w:
        return None
    for g in gruppen:
        if w in (norm(g["id"]), norm(g["name"])) or (ist_person(g) and w == norm(person_name(g))):
            return g["id"]
    treffer = [g["id"] for g in gruppen if len(norm(g["name"])) >= 2 and (
        _wort_passt(g["name"], w) or (len(w) >= 3 and _wort_passt(w, norm(g["name"]))))]
    return treffer[0] if len(treffer) == 1 else None


def gruppen_nach_stichwort(text: str, gruppen: list[dict[str, Any]]) -> list[str]:
    t = norm(text)
    if not t:
        return []
    return [g["id"] for g in gruppen if not g.get("aus") and any(_wort_passt(w, t) for w in g.get("stichwoerter") or [])]


def gruppen_nach_konto(kat_konto: str, gruppen: list[dict[str, Any]]) -> list[str]:
    kn = kat_norm(kat_konto)
    if not kn:
        return []
    return [g["id"] for g in gruppen if not g.get("aus") and kn in [kat_norm(x) for x in g.get("konto") or []]]


def gruppen_nach_name(text: str, gruppen: list[dict[str, Any]], *, kurz: bool = False) -> list[str]:
    """Name einer Gruppe im Text eines Belegs – sonst nur Namen ab 4 Zeichen (zwei Buchstaben stünden in jeder Arznei,
    „600 mg“); kurz: auch kurze Namen als eigenes Wort (nur für Texte, die sicher um ein Fahrzeug gehen)."""
    t = norm(text)
    if kurz:
        return [g["id"] for g in gruppen if not g.get("aus") and _name_passt(g["name"], t)]
    return [g["id"] for g in gruppen if not g.get("aus") and len(norm(g["name"])) >= 4 and _wort_passt(g["name"], t)]


# ---------------------------------------------------------------- Posten bauen

def _konto_text(b: dict[str, Any]) -> str:
    return " ".join(str(b.get(k) or "") for k in ("gegenpartei", "name_eigen", "zweck", "vertrag_name"))


def _buchung_mehr(b: dict[str, Any]) -> dict[str, Any]:
    """Was in den Details einer Buchung steht: ganzer Verwendungszweck, Gegenpartei, Umsatzart, Notiz, gekaufte Artikel
    (peBs Bestellliste), Google-Kauf und angehängte Belege (Titel; ab 1.9.0 dazu `beleg_dok`, die Kennung des ersten
    Belegs aus dem peBs Assistenten – damit er ihn unter „Zu entscheiden“ anzeigt)."""
    best = b.get("bestellung") if isinstance(b.get("bestellung"), dict) else {}
    goo = b.get("google") if isinstance(b.get("google"), dict) else {}
    artikel = [txt(a, 80) for a in best.get("artikel") or [] if txt(a)]
    return {
        "zweck": txt(b.get("zweck"), 400), "gegenpartei": txt(b.get("gegenpartei"), 120),
        "umsatzart": txt(b.get("umsatzart"), 40), "konto_notiz": txt(b.get("notiz"), 160),
        "bestellung": " · ".join(artikel[:4]) + (f" (+{len(artikel) - 4})" if len(artikel) > 4 else ""),
        "google": txt(goo.get("produkt") or goo.get("artikel"), 120),
        "belege": [txt(x.get("titel"), 80) for x in b.get("belege") or [] if isinstance(x, dict) and txt(x.get("titel"))][:3],
        "beleg_dok": next((txt(x.get("id"), 40) for x in b.get("belege") or [] if isinstance(x, dict)
                           and x.get("quelle") == "pebs_assistent" and x.get("id")), ""),
    }


def _dok_text(d: dict[str, Any]) -> str:
    k = d.get("kosten") or {}
    return " ".join(str(x or "") for x in (d.get("titel"), d.get("art"), d.get("absender"), d.get("fahrzeug"),
                                           d.get("zusammenfassung"), k.get("was")))


def posten_bauen(quellen: dict[str, Any], sp: dict[str, Any], heute: date) -> list[dict[str, Any]]:
    """Alle Posten aus den Quellen (ohne Zuordnung). quellen: konto (Buchungen wie pebs_kontoauszuege.buchungen),
    dokumente (wie pebs_assistent.kosten_belege), fahrtenbuch ({namen, seit, tankungen, monate})."""
    ab = sp["einstellungen"]["ab"]
    buchungen = {str(b.get("id")): b for b in quellen.get("konto") or [] if isinstance(b, dict) and b.get("id")}
    dokumente = [d for d in quellen.get("dokumente") or [] if isinstance(d, dict) and d.get("id")]
    posten: list[dict[str, Any]] = []
    # Dokument ↔ Buchung: vom Zahlungsabgleich des Assistenten (am Dokument) bzw. Beleg an der Buchung
    zu_dok: dict[str, str] = {}
    dok_ids = {str(d["id"]) for d in dokumente}
    for d in dokumente:
        for bid in d.get("buchungen") or []:
            zu_dok.setdefault(str(bid), str(d["id"]))
    for bid, b in buchungen.items():
        for beleg in b.get("belege") or []:
            if beleg.get("quelle") == "pebs_assistent" and str(beleg.get("id")) in dok_ids:
                zu_dok.setdefault(bid, str(beleg["id"]))
    _paare_finden(dokumente, buchungen, zu_dok)
    # ab 1.7.0: Teile einer Buchung (peBs Kontoauszüge teilt Kartenzahlungen nach dem Kassenzettel auf) gehören zum
    # Beleg, den die Buchung bezahlt hat
    for bid, b in buchungen.items():
        von = _teil_von(b)
        if von and von in zu_dok:
            zu_dok.setdefault(bid, zu_dok[von])

    for d in dokumente:
        if "fahrtenbuch" in (d.get("ziel") or []) and not d.get("kosten"):
            continue  # Tankbelege zählt das Fahrtenbuch
        did = str(d["id"])
        bez = [buchungen[b] for b, x in zu_dok.items() if x == did and b in buchungen]
        # ein Teil zählt nicht neben der ganzen Buchung; Kategorie und Vertrag nur von ganzen Buchungen (die Teile
        # haben die Kategorie der Artikel, nicht der Zahlung)
        bez = [b for b in bez if _teil_von(b) not in {str(x.get("id")) for x in bez}]
        ganze = [b for b in bez if not _teil_von(b)]
        betrag = zahl(d.get("betrag"))
        if betrag is None and bez:
            betrag = r2(-sum(float(b.get("betrag") or 0) for b in bez))
        elif betrag is not None and d.get("richtung") == "ein":
            betrag = -abs(betrag)
        kosten = d.get("kosten") if isinstance(d.get("kosten"), dict) else {}
        if kosten.get("betrag") not in (None, ""):
            betrag = zahl(kosten.get("betrag"))
        info = None
        if kosten.get("nur_info") and not bez:
            # Vertragsschreiben (Beitragsrechnung, Bescheid …), dessen Zahlungen als Buchungen kommen: nur Chronik
            info, betrag = betrag, None
        datum = datum_iso(d.get("datum")) or datum_iso(d.get("bezahlt_am")) or min(
            (str(b.get("datum")) for b in bez), default="")
        if not datum or datum < ab:
            continue
        erledigt = [{"text": txt(a.get("text"), 200), "erledigt": datum_iso(a.get("erledigt"))}
                    for a in d.get("aufgaben") or [] if isinstance(a, dict) and datum_iso(a.get("erledigt"))]
        posten.append({
            "key": f"dok:{did}", "quelle": "dok", "datum": datum, "betrag": betrag,
            "titel": txt(d.get("titel"), 120) or "Beleg", "unter": " · ".join(x for x in (
                txt(d.get("absender"), 80), txt(d.get("art"), 40)) if x),
            "name": txt(d.get("absender"), 80), "text": _dok_text(d) + " " + " ".join(_konto_text(b) for b in bez),
            "kat_konto": next((f"{b.get('kategorie')}/{b.get('unterkategorie')}" for b in ganze if b.get("kategorie")),
                              ""),
            "vertrag": next((str(b.get("vertrag")) for b in ganze if b.get("vertrag")), ""),
            "vertrag_name": next((str(b.get("vertrag_name")) for b in ganze if b.get("vertrag_name")), ""),
            "dok": did, "paperless_id": d.get("paperless_id"), "buchungen": [str(b.get("id")) for b in bez],
            "bezahlt": min((str(b.get("datum")) for b in bez), default="") or datum_iso(d.get("bezahlt_am")),
            "status_zahlung": txt(d.get("status"), 30), "kosten": kosten, "fahrzeug": txt(d.get("fahrzeug"), 60),
            "km": ganz(kosten.get("km_stand")), "zeitraum": _zeitraum(kosten.get("zeitraum")),
            "aufgaben": erledigt[:8], "schluessel_alt": [f"konto:{b.get('id')}" for b in bez],
            "betrag_info": info,
            # ab 1.3.0 (peBs Assistent ab 1.47.0): für wen – von Claude erkannt oder im Assistenten von Hand gewählt
            "person": txt(d.get("person"), 60),
            "person_von": d.get("person_von") if d.get("person_von") in ("hand", "claude") else "",
        })

    for bid, b in buchungen.items():
        if bid in zu_dok and f"dok:{zu_dok[bid]}" in {p["key"] for p in posten}:
            continue
        datum = datum_iso(b.get("datum"))
        betrag = zahl(b.get("betrag"))
        if not datum or datum < ab or betrag is None or b.get("umbuchung"):
            continue
        ek = b.get("einkauf") if isinstance(b.get("einkauf"), dict) else {}
        if ek.get("teile") and not _teil_von(b):
            continue  # nach dem Kassenzettel aufgeteilt (ab 1.7.0): es zählen ihre Teile
        name = txt(b.get("name_eigen") or b.get("gegenpartei"), 80)
        kat = f"{b.get('kategorie') or ''}/{b.get('unterkategorie') or ''}".strip("/")
        posten.append({
            "key": f"konto:{bid}", "quelle": "konto", "datum": datum, "betrag": r2(-betrag),
            "titel": name or txt(b.get("zweck"), 80) or "Buchung", "unter": txt(b.get("zweck"), 140),
            "name": name, "text": _konto_text(b), "kat_konto": kat, "vertrag": str(b.get("vertrag") or ""),
            "vertrag_name": txt(b.get("vertrag_name"), 80), "konto": txt(b.get("konto"), 60), "buchungen": [bid],
            "bezahlt": datum, **_buchung_mehr(b), **_bon_felder(b),
        })

    fb = quellen.get("fahrtenbuch") if isinstance(quellen.get("fahrtenbuch"), dict) else {}
    for t in fb.get("tankungen") or []:
        datum = datum_iso(t.get("datum"))
        eur = zahl(t.get("eur"))
        if not datum or datum < ab or eur is None:
            continue
        liter = zahl(t.get("liter"))
        posten.append({
            "key": f"tank:{t.get('id')}", "quelle": "tank", "datum": datum, "betrag": eur,
            "titel": "Tankung" + (f" {str(liter).replace('.', ',')} l" if liter else ""),
            "unter": " · ".join(x for x in (f"km {t.get('km_stand')}" if t.get("km_stand") else "",
                                            txt(t.get("notiz"), 80)) if x),
            "name": "", "text": "tankung benzin", "fb": "v", "km": ganz(t.get("km_stand")),
            "paperless_id": t.get("beleg") if str(t.get("beleg") or "").isdigit() else None,
        })
    for m in fb.get("monate") or []:
        mo = str(m.get("monat") or "")
        e = m.get("e") or {}
        eur = zahl(e.get("ladekosten"))
        if not _MONAT.match(mo) or not eur or monatsende(mo) < ab:
            continue
        datum = min(monatsende(mo), heute.isoformat())
        kwh = zahl(e.get("geladen_kwh"))
        posten.append({
            "key": f"laden:{mo}", "quelle": "laden", "datum": datum, "betrag": eur,
            "titel": "Laden im " + _monat_lang(mo), "unter": " · ".join(x for x in (
                f"{e.get('ladungen')} Ladungen" if e.get("ladungen") else "",
                f"{str(kwh).replace('.', ',')} kWh" if kwh else "") if x),
            "name": "", "text": "laden ladestrom", "fb": "e", "monat_fest": mo,
        })

    posten += _einkauf_posten(quellen.get("einkaeufe") or [], ab)

    for e in sp.get("eintraege") or []:
        if e["datum"] < ab:
            continue
        posten.append({
            "key": f"hand:{e['id']}", "quelle": "hand", "datum": e["datum"], "betrag": e.get("betrag"),
            "titel": e.get("was") or "Eintrag", "unter": e.get("notiz") or "", "name": "", "text": e.get("was") or "",
            "km": e.get("km"), "hand_gruppe": e.get("gruppe"), "hand_kategorie": e.get("kategorie"),
            "jahr": bool(e.get("jahr")),
        })
    for p in posten:
        # Kennzeichen nur, wo sie zu erwarten sind (Versicherung, Kfz-Steuer …): „P6 Parkplatz“ ist keins
        if p["quelle"] in ("dok", "konto") and _kategorie_fuer(p, None) in KENNZEICHEN_KATEGORIEN:
            kz = kennzeichen(p.get("text"))
            if kz:
                p["kennzeichen"] = kz[:3]
    return posten


def _teil_von(b: dict[str, Any]) -> str:
    """Bei einem Teil einer Buchung (peBs Kontoauszüge ab 1.26.0): die Kennung der ganzen Buchung – sonst leer."""
    teil = b.get("bon_teil") if isinstance(b.get("bon_teil"), dict) else {}
    return str(teil.get("von") or "")


def _bon_felder(b: dict[str, Any]) -> dict[str, Any]:
    """Kassenzettel an einer Buchung bzw. einem Teil davon (peBs Kontoauszüge ab 1.26.0): Kennung des Bons, ob es ein
    Teil ist und wo der Bon im peBs Assistent bzw. in Paperless steht."""
    ek = b.get("einkauf") if isinstance(b.get("einkauf"), dict) else {}
    teil = b.get("bon_teil") if isinstance(b.get("bon_teil"), dict) else {}
    bon = txt(teil.get("bon") or ek.get("id"), 40)
    if not bon:
        return {}
    return {"bon": bon, "bon_teil": bool(teil), "bon_dok": txt(ek.get("dok"), 40),
            "bon_paperless": ek.get("paperless_id"), "bon_haendler": txt(teil.get("haendler") or ek.get("haendler"), 60)}


def einkauf_kategorie(teil: dict[str, Any]) -> str:
    """Kategorie für Artikel vom Kassenzettel (für Personen): nach ihrer Kategorie im Konto (Drogerie/Koerperpflege →
    Drogerie & Friseur, Lifestyle/Bekleidung → Kleidung & Schuhe …), sonst nach ihrer Kategorie in peBs Einkäufe
    (Obst & Gemüse → Lebensmittel & Getränke …), sonst Sonstiges."""
    return (kategorie_aus_konto(str(teil.get("konto") or ""), NUR_PERSON)
            or EINKAUF_KATEGORIEN.get(str(teil.get("kategorie") or "")) or KATEGORIE_SONSTIGES)


_BON_ID = re.compile(r"^[A-Za-z0-9_.\-]{1,40}$")


def _einkauf_posten(bons: list[Any], ab: str) -> list[dict[str, Any]]:
    """Ab 1.7.0: je Kassenzettel, Person und Kategorie ein Posten mit den Artikeln (peBs Einkäufe, Dienst personen)."""
    aus: list[dict[str, Any]] = []
    keys: set[str] = set()
    for bon in bons or []:
        if not isinstance(bon, dict) or not _BON_ID.match(str(bon.get("id") or "")):
            continue
        datum = datum_iso(bon.get("datum"))
        if not datum or datum < ab:
            continue
        bid = str(bon["id"])
        haendler = txt(bon.get("haendler"), 60)
        for pe in bon.get("personen") or []:
            name = txt(pe.get("name"), 60) if isinstance(pe, dict) else ""
            if not name:
                continue
            je: dict[str, dict[str, Any]] = {}
            for t in pe.get("teile") or []:
                betrag = zahl(t.get("betrag")) if isinstance(t, dict) else None
                if betrag is None or abs(betrag) < 0.005:
                    continue
                e = je.setdefault(einkauf_kategorie(t), {"betrag": 0.0, "artikel": [], "konto": [], "namen": [],
                                                         "von": []})
                e["betrag"] += betrag
                e["konto"].append({"kategorie": txt(t.get("konto"), 80), "betrag": betrag})
                if txt(t.get("name"), 40) and txt(t.get("name"), 40) not in e["namen"]:
                    e["namen"].append(txt(t.get("name"), 40))
                for a in t.get("artikel") or []:
                    if isinstance(a, dict) and txt(a.get("name")) and len(e["artikel"]) < 40:
                        e["artikel"].append({"name": txt(a.get("name"), 80), "betrag": zahl(a.get("betrag"))})
                for v in t.get("von") or []:
                    if txt(v, 20) and txt(v, 20) not in e["von"]:
                        e["von"].append(txt(v, 20))
            for kat, e in je.items():
                key = f"einkauf:{bid}:{slug(name)}:{kat}"
                if key in keys:  # zwei Namen mit demselben Kürzel – sehr selten
                    key = f"{key}:{len(keys)}"
                keys.add(key)
                namen = [a["name"] for a in e["artikel"]]
                aus.append({
                    "key": key, "quelle": "einkauf", "datum": datum, "betrag": r2(e["betrag"]),
                    "titel": haendler or "Kassenzettel",
                    "unter": " · ".join(namen[:3]) + (f" (+{len(namen) - 3})" if len(namen) > 3 else ""),
                    "name": haendler, "text": " ".join([haendler, *namen]), "person": name, "bon": bid,
                    "dok": txt(bon.get("dok"), 40), "paperless_id": bon.get("paperless_id"), "artikel": e["artikel"],
                    "ek_kategorie": kat, "ek_konto": e["konto"], "ek_namen": e["namen"], "ek_von": e["von"],
                })
    return aus


def _aehnlich(a: Any, b: Any) -> bool:
    """Gleicher Name im weiteren Sinn: ein Wort ab 4 Buchstaben steht in beiden (Reifen Muster ↔ REIFEN MUSTER GMBH)."""
    wa = {w for w in norm(a).split() if len(w) >= 4}
    wb = {w for w in norm(b).split() if len(w) >= 4}
    return bool(wa & wb)


def _paare_finden(dokumente: list[dict[str, Any]], buchungen: dict[str, dict[str, Any]], zu_dok: dict[str, str]) -> None:
    """Sicherheitsnetz gegen doppelt Gezähltes: Ein Beleg ohne Buchung und eine Buchung ohne Beleg mit genau dem Betrag,
    höchstens PAAR_TAGE auseinander, sind dieselbe Zahlung – wenn es genau eine solche Buchung gibt und der Name passt
    oder es die einzige Buchung mit diesem Betrag in der Zeit ist. Ab 1.7.0 ohne Buchungen mit Kassenzettel (und deren
    Teile): die gehören zu ihrem Bon."""
    # Buchungen mit Kassenzettel (peBs Kontoauszüge ab 1.26.0) gehören zu ihrem Bon – den verbindet einkauf_abgleichen
    frei = {bid: b for bid, b in buchungen.items() if bid not in zu_dok and zahl(b.get("betrag")) is not None
            and not _bon_felder(b)}
    for d in dokumente:
        did = str(d["id"])
        if did in zu_dok.values() or (d.get("kosten") or {}).get("nur_info"):
            continue
        betrag, datum = zahl(d.get("betrag")), datum_iso(d.get("datum"))
        if not betrag or not datum:
            continue
        soll = -abs(betrag) if d.get("richtung") != "ein" else abs(betrag)
        tag = date.fromisoformat(datum)
        kandidaten = [bid for bid, b in frei.items() if abs(zahl(b.get("betrag")) - soll) < 0.005 and datum_iso(
            b.get("datum")) and abs((date.fromisoformat(datum_iso(b.get("datum"))) - tag).days) <= PAAR_TAGE]
        mit_name = [bid for bid in kandidaten if _aehnlich(d.get("absender"), _konto_text(frei[bid]))]
        # ohne passenden Namen nur bei krummen Beträgen (glatte wie 50,00 € gibt es zu oft)
        wahl = mit_name if mit_name else (kandidaten if abs(betrag - round(betrag)) >= 0.005 else [])
        if len(wahl) == 1:
            zu_dok[wahl[0]] = did
            frei.pop(wahl[0], None)


_MONATE_LANG = ("Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober",
                "November", "Dezember")


def _monat_lang(m: str) -> str:
    return f"{_MONATE_LANG[int(m[5:7]) - 1]} {m[:4]}"


def _zeitraum(roh: Any) -> dict[str, str] | None:
    """Zeitraum, für den eine Zahlung gilt (Versicherungsjahr, Steuerjahr) – {von, bis} als JJJJ-MM."""
    if not isinstance(roh, dict):
        return None
    von, bis = monat(datum_iso(roh.get("von"))), monat(datum_iso(roh.get("bis")))
    tag_von, tag_bis = datum_iso(roh.get("von"))[8:], datum_iso(roh.get("bis"))[8:]
    if von and bis and von < bis and tag_bis <= tag_von and tag_bis != "":
        bis = monat_plus(bis, -1)  # 28.08. bis 28.08. sind 12 Monate, nicht 13
    if not von or not bis or von > bis or len(monate_zwischen(von, bis)) > 36:
        return None
    return {"von": von, "bis": bis}


# ---------------------------------------------------------------- Zuordnen

def regel_passt(r: dict[str, Any], p: dict[str, Any]) -> bool:
    if r["art"] == "vertrag":
        return bool(p.get("vertrag")) and p.get("vertrag") == r["wert"]
    if r["art"] == "name":
        return bool(p.get("name")) and norm(p.get("name")) == norm(r["wert"])
    if r["art"] == "text":
        return all(_wort_passt(w, norm(p.get("text"))) for w in r["wert"].split() if w)
    return False


def _gruppe(gruppen: list[dict[str, Any]], gid: str | None) -> dict[str, Any] | None:
    return next((g for g in gruppen if g["id"] == gid), None) if gid else None


def _art(gruppen: list[dict[str, Any]], gid: str | None) -> str | None:
    g = _gruppe(gruppen, gid)
    return g["art"] if g else None


def _art_aus_konto(kat_konto: str) -> str | None:
    kn = kat_norm(kat_konto)
    if not kn:
        return None
    unter = kn.partition("/")[2]
    for k, a in KONTO_ART.items():
        if kat_norm(k) in (kn, unter):
            return a
    return None


def konto_allgemein(kat_konto: str) -> bool:
    """Sammel-Kategorie im Konto („Mobilität/Auto“): der Text sagt mehr als die Kategorie."""
    kn = kat_norm(kat_konto)
    return bool(kn) and kn in [kat_norm(x) for x in KONTO_ALLGEMEIN]


def _kategorie_fuer(p: dict[str, Any], art: str | None) -> str | None:
    """Kategorie eines Postens für eine Art von Gruppe – ohne Art ohne die Kategorien nur für Personen (ALLGEMEIN); für
    Personen zuerst deren eigene (Zahnarzt, Kleidung …), dann die gemeinsamen (Versicherung, Anwalt)."""
    if art is None:
        art = ALLGEMEIN
    if art == ART_PERSON:
        return _kategorie_einfach(p, NUR_PERSON) or _kategorie_einfach(p, ART_PERSON)
    return _kategorie_einfach(p, art)


def _kategorie_einfach(p: dict[str, Any], art: str) -> str | None:
    kk = p.get("kat_konto") or ""
    aus_konto = kategorie_aus_konto(kk, art)
    if aus_konto and not konto_allgemein(kk):
        return aus_konto
    if p.get("quelle") == "konto":
        # Empfänger und Verwendungszweck zusammen – die Reihenfolge der Kategorien entscheidet (Prämie vor Club)
        return kategorie_aus_text(p.get("text") or p.get("titel"), art) or aus_konto
    return kategorie_aus_text(p.get("titel"), art) or kategorie_aus_text(p.get("text"), art) or aus_konto


def zuordnen(posten: list[dict[str, Any]], sp: dict[str, Any], fb_seit: str = "",
             person_konten: dict[str, str] | None = None) -> list[dict[str, Any]]:
    """Gruppe, Kategorie und Stand je Posten bestimmen (ändert und liefert die Liste). Reihenfolge: von Hand, eigener
    Eintrag, Fahrtenbuch, Claude, Regeln, Tanken/Laden seit dem Fahrtenbuch, Stichwörter (auch Kennzeichen) und Name
    der Gruppe, Kategorie im Konto, Person (Beleg „für …“, Konto der Person), Tanken/Laden davor, einzige passende
    Gruppe, Standard der Kategorie – sonst offen. person_konten: Kontoname → Personen-Gruppe (person_konten())."""
    gruppen = [g for g in sp["gruppen"] if not g.get("aus")]
    alle_gruppen = sp["gruppen"]
    fb_gruppe = {g["fahrtenbuch"]: g["id"] for g in gruppen if g.get("fahrtenbuch")}
    standard = sp["einstellungen"].get("standard") or {}
    for p in posten:
        p.update(gruppe=None, kategorie=None, von="", status="ignoriert", grund="", vorschlag=None)
        p["notiz"] = sp["notizen"].get(p["key"], "")
        _zuordnen_einer(p, sp, gruppen, alle_gruppen, fb_gruppe, standard, fb_seit, person_konten or {})
        # Tanken und Laden zählt seit seinem Start das Fahrtenbuch – auch Belege und Buchungen, die eine Regel oder
        # Claude dem Fahrzeug zuordnet (nur von Hand Zugeordnetes zählt trotzdem)
        if p["status"] == "zugeordnet" and p["quelle"] in ("dok", "konto") and p["von"] != "hand" and fb_seit and \
                p["datum"] >= fb_seit and p["kategorie"] in FAHRTENBUCH_KATEGORIEN:
            g = _gruppe(alle_gruppen, p["gruppe"])
            if g and g.get("fahrtenbuch") == ("v" if p["kategorie"] == "benzin" else "e"):
                p.update(status="fahrtenbuch", grund="zählt im Fahrtenbuch")
    return posten


def _person_zuordnen(p: dict[str, Any], gruppen: list[dict[str, Any]], person_konten: dict[str, str]) -> bool:
    """Ab 1.3.0: Posten einer Person zuordnen – ein Beleg „für“ sie (Person im peBs Assistent) oder eine Buchung von
    ihrem Konto. Nur Ausgaben mit Betrag. Von Claude erkannte Personen und Konten nur mit einer Kategorie für Personen
    (Arzt, Zahnarzt, Kleidung, Mittagessen …) – an eine Person adressierte Haushaltsrechnungen bleiben draußen; eine von
    Hand gewählte Person gilt immer (Kategorie notfalls Sonstiges)."""
    if p.get("betrag") is None:
        return False
    if p["quelle"] == "dok":
        gid = person_gruppe(p.get("person"), gruppen)
        if not gid or _titel_fahrzeug_haus(p):
            return False
        k = p.get("kosten") or {}
        kat = (kategorie_finden(k.get("kategorie"), ART_PERSON) if k.get("kategorie") else None) or \
            _kategorie_fuer(p, ART_PERSON)
        hand = p.get("person_von") == "hand"
        if not hand and kat not in PERSON_KATEGORIEN:
            return False
        name = _gruppe(gruppen, gid)["name"]
        p.update(gruppe=gid, kategorie=kat or KATEGORIE_SONSTIGES, von="person", status="zugeordnet",
                 grund=f"für {name} – {'im Assistenten von dir gewählt' if hand else 'laut peBs Assistent'}")
        return True
    if p["quelle"] == "konto" and p.get("konto") in person_konten:
        g = _gruppe(gruppen, person_konten[p["konto"]])
        kat = person_kategorie_buchung(p)
        erlaubt = g.get("konto_kategorien") if g else None
        if not g or not kat or (erlaubt is not None and kat not in erlaubt):
            return False
        p.update(gruppe=g["id"], kategorie=kat, von="konto_person", status="zugeordnet",
                 grund=f"vom Konto {p['konto']} ({g['name']})")
        return True
    return False


def _titel_fahrzeug_haus(p: dict[str, Any]) -> bool:
    """Sagt der Titel eines Belegs Fahrzeug oder Haus (Werkstatt, Handwerker …)? Dann gilt er keiner Person – auch wenn
    er an sie adressiert ist. Nur der Titel: im Text einer Arztrechnung steht oft „Gebührenordnung“."""
    kat = kategorie_aus_text(p.get("titel"), ALLGEMEIN)
    return bool(kat) and ART_PERSON not in KAT[kat]["arten"]


def _zuordnen_einer(p: dict[str, Any], sp: dict[str, Any], gruppen: list[dict[str, Any]],
                    alle_gruppen: list[dict[str, Any]], fb_gruppe: dict[str, str], standard: dict[str, str],
                    fb_seit: str, person_konten: dict[str, str] | None = None) -> None:
    person_konten = person_konten or {}
    # 1. von Hand (auch eine frühere Zuordnung der Buchung, bevor sie an einen Beleg kam)
    z = next((sp["zuordnungen"][k] for k in [p["key"], *(p.get("schluessel_alt") or [])]
              if k in sp["zuordnungen"]), None)
    if z is not None:
        if z.get("aus"):
            p.update(status="aus", von="hand", grund="von dir ausgeschlossen")
            return
        if _gruppe(alle_gruppen, z.get("gruppe")):
            art = _art(alle_gruppen, z["gruppe"])
            kat = z.get("kategorie") if z.get("kategorie") in KAT else None
            if not kat and p["quelle"] == "einkauf" and art == ART_PERSON:
                kat = p.get("ek_kategorie")  # Artikel vom Kassenzettel: ihre Kategorie, auch bei einer anderen Person
            p.update(gruppe=z["gruppe"], kategorie=kat or _kategorie_fuer(p, art) or KATEGORIE_SONSTIGES,
                     von="hand", status="zugeordnet", grund=VON_TEXT["hand"])
            return
    if p["quelle"] == "hand":
        gid = p.get("hand_gruppe") if _gruppe(alle_gruppen, p.get("hand_gruppe")) else None
        if gid:
            p.update(gruppe=gid, kategorie=p.get("hand_kategorie") if p.get("hand_kategorie") in KAT
                     else KATEGORIE_SONSTIGES, von="hand", status="zugeordnet", grund=VON_TEXT["hand"])
        else:
            p.update(status="offen", grund="Die Gruppe des Eintrags gibt es nicht mehr.")
        return
    # 1b. ab 1.7.0: Artikel einer Person vom Kassenzettel (peBs Einkäufe) – zur Gruppe dieser Person. Ohne Gruppe für
    # die Person bleiben sie im Beleg bzw. in der Buchung des Kassenzettels
    if p["quelle"] == "einkauf":
        gid = person_gruppe(p.get("person"), gruppen)
        if gid:
            p.update(gruppe=gid, kategorie=p.get("ek_kategorie") or KATEGORIE_SONSTIGES, von="einkauf",
                     status="zugeordnet", grund=f"für {_gruppe(gruppen, gid)['name']} laut Kassenzettel")
        else:
            p.update(status="ignoriert", grund=f"keine Gruppe für {p.get('person')}")
        return
    # 2. Fahrtenbuch: Tankungen zum Verbrenner, Ladekosten zum E-Auto
    if p.get("fb"):
        gid = fb_gruppe.get(p["fb"])
        if gid:
            p.update(gruppe=gid, kategorie="benzin" if p["fb"] == "v" else "laden", von="fahrtenbuch",
                     status="zugeordnet", grund=VON_TEXT["fahrtenbuch"])
        return
    # 3. Claude bei der Auswertung im Assistenten
    k = p.get("kosten") or {}
    if k:
        if k.get("keine"):
            # keine Gruppe – ab 1.3.0 kann der Beleg trotzdem einer Person gelten (Arzt, Kleidung …)
            if not _person_zuordnen(p, gruppen, person_konten):
                p.update(status="ignoriert", von="claude", grund="laut Claude keine Ausgabe einer Gruppe")
            return
        gid = gruppe_finden(k.get("gruppe"), gruppen)
        if gid and ist_person(_gruppe(gruppen, gid)) and p.get("person_von") == "hand":
            # Person im Assistenten von Hand geändert: die gilt (bei „niemand Bestimmtes“ keine Person)
            if _person_zuordnen(p, gruppen, person_konten):
                return
            gid = None
        if gid:
            art = _art(gruppen, gid)
            p.update(gruppe=gid, kategorie=kategorie_finden(k.get("kategorie"), art) or _kategorie_fuer(p, art)
                     or KATEGORIE_SONSTIGES, von="claude", status="zugeordnet", grund=VON_TEXT["claude"])
            return
        if txt(k.get("gruppe")):
            p["vorschlag"] = {"gruppe": None, "name": txt(k.get("gruppe"), 40),
                              "kategorie": kategorie_finden(k.get("kategorie")),
                              "grund": f"Claude schlägt „{txt(k.get('gruppe'), 40)}“ vor – diese Gruppe gibt es nicht."}
    # 4. Regeln (die neueste passende zuerst)
    regel = next((r for r in reversed(sp["regeln"]) if regel_passt(r, p)), None)
    if regel is not None:
        if regel.get("aus"):
            p.update(status="aus", von="regel", grund=f"nach deiner Regel „{regel.get('name') or regel['wert']}“")
            return
        if _gruppe(alle_gruppen, regel.get("gruppe")):
            art = _art(alle_gruppen, regel["gruppe"])
            p.update(gruppe=regel["gruppe"], kategorie=regel.get("kategorie") if regel.get("kategorie") in KAT
                     else _kategorie_fuer(p, art) or KATEGORIE_SONSTIGES, von="regel", status="zugeordnet",
                     grund=f"nach deiner Regel „{regel.get('name') or regel['wert']}“")
            return
    kk = p.get("kat_konto") or ""
    kat_allg = _kategorie_fuer(p, None)
    arten_kat = KAT[kat_allg]["arten"] if kat_allg else []
    # Welche Art von Gruppe passt: aus der Kategorie im Konto, sonst aus einer Kategorie, die nur zu einer Art gehört.
    # „Sonstiges“ zählt dabei nicht mit (ab 1.8.0): Parken & Maut bleibt eine Sache der Fahrzeuge, darf aber auch in
    # eine eigene Gruppe „Sonstiges“ – die kommt erst in Schritt 8 dazu (passend)
    eigen = [a for a in arten_kat if a != "sonstiges"]
    art_bedarf = _art_aus_konto(kk) or (eigen[0] if len(eigen) == 1 else None)
    # 5. Buchungen zu Tanken und Laden, seit es das Fahrtenbuch gibt: dort schon gezählt
    if p["quelle"] == "konto" and fb_seit and p["datum"] >= fb_seit and kat_allg in FAHRTENBUCH_KATEGORIEN and \
            fb_gruppe.get("v" if kat_allg == "benzin" else "e"):
        p.update(status="fahrtenbuch", grund="zählt im Fahrtenbuch")
        return
    # 5b. ab 1.3.0: Beleg „für“ eine Person – vor Stichwörtern und Namen der Gruppen („Rechnung Hausarzt“ ist nicht Haus)
    if p["quelle"] == "dok" and _person_zuordnen(p, gruppen, person_konten):
        return
    # 6. Stichwörter der Gruppen (z. B. Kennzeichen), Name der Gruppe, Kategorie im Konto
    if p["quelle"] == "dok":
        # Namen von Personen zählen hier nicht – dafür gibt es die Person des Belegs (Schritt 5b)
        namen = gruppen_nach_name(f"{p.get('fahrzeug') or ''} {p.get('titel') or ''}",
                                  [g for g in gruppen if not ist_person(g)]) or \
            gruppen_nach_name(p.get("fahrzeug") or "", [g for g in gruppen if g["art"] == "fahrzeug"], kurz=True)
    elif p["quelle"] == "konto" and art_bedarf == "fahrzeug":
        # Buchung rund ums Auto: auch kurze Namen („Leasing XY“) – nur unter den Fahrzeugen
        namen = gruppen_nach_name(f"{p.get('name') or ''} {p.get('vertrag_name') or ''} {p.get('unter') or ''}",
                                  [g for g in gruppen if g["art"] == "fahrzeug"], kurz=True)
    else:
        namen = []
    for von, kandidaten in (("stichwort", gruppen_nach_stichwort(p.get("text") or "", gruppen)),
                            ("name", namen),
                            ("konto", gruppen_nach_konto(kk, gruppen))):
        if len(kandidaten) == 1:
            art = _art(gruppen, kandidaten[0])
            p.update(gruppe=kandidaten[0], kategorie=_kategorie_fuer(p, art) or KATEGORIE_SONSTIGES, von=von,
                     status="zugeordnet", grund=VON_TEXT[von])
            return
        if len(kandidaten) > 1 and not p["vorschlag"]:
            p["vorschlag"] = {"gruppe": kandidaten[0], "kategorie": _kategorie_fuer(p, _art(gruppen, kandidaten[0])),
                              "grund": "passt zu mehreren Gruppen: " + ", ".join(
                                  _gruppe(gruppen, g)["name"] for g in kandidaten)}
    # 6b. ab 1.3.0: Buchung vom Konto einer Person (nicht, wenn sie nach Fahrzeug oder Haus aussieht)
    if p["quelle"] == "konto" and (kat_allg is None or ART_PERSON in KAT[kat_allg]["arten"]) and \
            not p["vorschlag"] and _person_zuordnen(p, gruppen, person_konten):
        return
    # 7. Tanken vor dem Fahrtenbuch → Verbrenner, Laden → E-Auto
    if kat_allg in FAHRTENBUCH_KATEGORIEN and fb_gruppe.get("v" if kat_allg == "benzin" else "e"):
        p.update(gruppe=fb_gruppe["v" if kat_allg == "benzin" else "e"], kategorie=kat_allg, von="fahrtenbuch",
                 status="zugeordnet", grund="Tanken zum Verbrenner, Laden zum E-Auto (wie im Fahrtenbuch)")
        return
    # 8. Typisch für eine Gruppe? Einzige passende Gruppe bzw. Standard der Kategorie → zuordnen, sonst entscheiden
    relevant = bool(k) or (p["quelle"] == "konto" and (beobachtet_konto(kk) or (
        kat_allg in BEOBACHTEN and not kategorie_aus_konto(kk, ALLGEMEIN)))) or (
        p["quelle"] == "dok" and (beobachtet_konto(kk) or bool(p["vorschlag"])))
    if not relevant:
        return
    # Personen nie „von selbst“ als einzige passende Gruppe (dafür gibt es Beleg und Konto der Person)
    ohne_personen = [g for g in gruppen if not ist_person(g)]
    if art_bedarf:
        # Gehört die Kategorie außer zu dieser Art nur noch zu „Sonstiges“ (Parken & Maut, Steuern & Abgaben), zählen
        # eigene Gruppen „Sonstiges“ mit – als Knopf unter „Zu entscheiden“ und als Standard der Kategorie
        arten_passend = {art_bedarf, "sonstiges"} if set(arten_kat) == {art_bedarf, "sonstiges"} else {art_bedarf}
        passend = [g for g in ohne_personen if g["art"] in arten_passend]
    else:
        passend = [g for g in ohne_personen if g["art"] in arten_kat]
    kat = kat_allg or (KATEGORIE_SONSTIGES if art_bedarf else None)
    if kat and len(passend) == 1 and (art_bedarf or kat not in ("anwalt", KATEGORIE_SONSTIGES)):
        p.update(gruppe=passend[0]["id"], kategorie=_kategorie_fuer(p, passend[0]["art"]) or kat,
                 von="einzig", status="zugeordnet", grund=VON_TEXT["einzig"])
        return
    std = standard.get(kat or "")
    if std and any(g["id"] == std for g in passend):
        p.update(gruppe=std, kategorie=_kategorie_fuer(p, _art(gruppen, std)) or kat, von="standard",
                 status="zugeordnet", grund=f"Standard für „{KAT[kat]['name']}“")
        return
    if not p["vorschlag"] and passend:
        p["vorschlag"] = {"gruppe": passend[0]["id"] if len(passend) == 1 else None,
                          "kategorie": kat, "grund": f"typisch für {KAT[kat]['name']}" if kat_allg else ""}
    if p["vorschlag"] is not None and 1 < len(passend) <= 4:
        p["vorschlag"]["gruppen"] = [g["id"] for g in passend]
    p["status"] = "offen"
    p["grund"] = "noch keiner Gruppe zugeordnet"


def zuordnung_setzen(sp: dict[str, Any], keys: list[str], *, gruppe: str | None = None, kategorie: str | None = None,
                     aus: bool = False, zurueck: bool = False, zeit: str = "") -> dict[str, Any]:
    """Zuordnung von Hand für einen oder mehrere Posten (Schlüssel quelle:id)."""
    keys = list(dict.fromkeys(k for k in keys if _KEY.match(str(k))))
    if not keys:
        return {"ok": False, "fehler": "Kein gültiger Posten."}
    n = len(keys)
    if zurueck:
        for k in keys:
            sp["zuordnungen"].pop(k, None)
        return {"ok": True, "text": "Zuordnung zurückgesetzt – es gilt wieder die automatische." if n == 1 else
                f"Zuordnung von {n} Posten zurückgesetzt – es gilt wieder die automatische."}
    if aus:
        for k in keys:
            sp["zuordnungen"][k] = {"aus": True, "zeit": zeit}
        return {"ok": True, "text": "Ausgeschlossen – zählt nicht mehr mit." if n == 1 else
                f"{n} Posten ausgeschlossen – sie zählen nicht mehr mit."}
    gid = gruppe_finden(gruppe, sp["gruppen"])
    if not gid:
        return {"ok": False, "fehler": "Bitte eine Gruppe wählen."}
    art = _art(sp["gruppen"], gid)
    kid = kategorie_finden(kategorie, art) if kategorie else None
    if kategorie and not kid:
        return {"ok": False, "fehler": f"Die Kategorie „{txt(kategorie, 40)}“ gibt es nicht."}
    for k in keys:
        sp["zuordnungen"][k] = {"gruppe": gid, **({"kategorie": kid} if kid else {}), "zeit": zeit}
    g = _gruppe(sp["gruppen"], gid)
    return {"ok": True, "gruppe": gid, "kategorie": kid,
            "text": f"{'Zu' if n == 1 else f'{n} Posten zu'} „{g['name']}“"
                    f"{' · ' + kategorie_name(kid) if kid else ''} zugeordnet."}


# Schritte, die vor den Regeln kommen: Was sie zuordnen, ändert eine neue Regel nicht
VOR_REGELN = ("claude", "fahrtenbuch")


def regel_zuordnen(sp: dict[str, Any], posten: list[dict[str, Any]], keys: list[str], art: str, *,
                   gruppe: str | None = None, kategorie: str | None = None, aus: bool = False, text: str = "",
                   zeit: str = "") -> dict[str, Any]:
    """„Auch künftig“: eine Regel aus einem oder mehreren Posten (ab 1.5.0 auch mehrere markierte) mit demselben
    Vertrag bzw. Namen (oder dem Text). Die Posten folgen danach der Regel – ihre Zuordnung von Hand fällt weg, so nimmt
    das Löschen der Regel sie wieder zurück. Ausnahme: Was Claude oder das Fahrtenbuch zuordnet, kommt vor den Regeln;
    dort gilt die Wahl deshalb von Hand, sonst bliebe der Posten, wo er war."""
    if art not in REGEL_ARTEN:
        return {"ok": False, "fehler": "Unbekannte Art der Regel."}
    gesucht = set(keys)
    liste = [p for p in posten if p.get("key") in gesucht]
    if not liste:
        return {"ok": False, "fehler": "Diesen Posten gibt es nicht."}
    if art == "text":
        wert = txt(text, 120)
    else:
        werte = [str(p.get(art) or "") for p in liste]
        wert = werte[0]
        if wert and any(norm(w) != norm(wert) for w in werte):
            return {"ok": False, "fehler": "„Auch künftig“ geht nur, wenn alle markierten Posten denselben "
                                          f"{'Vertrag' if art == 'vertrag' else 'Empfänger'} haben."}
    gid = gruppe_finden(gruppe, sp["gruppen"])
    kid = kategorie_finden(kategorie, _art(sp["gruppen"], gid)) if kategorie and gid else None
    erste = liste[0]
    erg = regel_anlegen(sp, art, wert, name=erste.get("vertrag_name") or erste.get("name") or "", gruppe=gid or "",
                        kategorie=kid or "", aus=aus, zeit=zeit)
    if not erg.get("ok"):
        return erg
    von_hand = []
    for p in liste:
        if p.get("von") in VOR_REGELN and p.get("status") == "zugeordnet":
            von_hand.append(p["key"])
        else:
            sp["zuordnungen"].pop(p["key"], None)
    if von_hand:
        zuordnung_setzen(sp, von_hand, gruppe=gid, kategorie=kid, aus=aus, zeit=zeit)
    n = len(liste)
    erg["text"] = "Regel angelegt – gilt auch für künftige Posten." if n == 1 else \
        f"Regel angelegt – gilt für die {n} markierten und für künftige Posten."
    return erg


def regel_anlegen(sp: dict[str, Any], art: str, wert: str, *, name: str = "", gruppe: str = "", kategorie: str = "",
                  aus: bool = False, zeit: str = "") -> dict[str, Any]:
    if art not in REGEL_ARTEN or not txt(wert, 120):
        return {"ok": False, "fehler": "Regel ohne Merkmal."}
    if not aus and not _gruppe(sp["gruppen"], gruppe):
        return {"ok": False, "fehler": "Regel ohne Gruppe."}
    # gleiche Regel ersetzen
    sp["regeln"] = [r for r in sp["regeln"] if not (r["art"] == art and norm(r["wert"]) == norm(wert))]
    if len(sp["regeln"]) >= MAX_REGELN:
        sp["regeln"] = sp["regeln"][1:]
    r = {"id": neue_id("r"), "art": art, "wert": txt(wert, 120), "name": txt(name, 120) or txt(wert, 120),
         "gruppe": "" if aus else gruppe, "kategorie": "" if aus else (kategorie or ""), "aus": bool(aus), "zeit": zeit}
    sp["regeln"].append(r)
    return {"ok": True, "regel": r}


# ---------------------------------------------------------------- Kassenzettel (ab 1.7.0)

def _dok_zum_bon(doks: tuple[dict[str, Any], dict[str, Any]], bon: str, dok: str = "", paperless: Any = None
                 ) -> dict[str, Any] | None:
    """Der Beleg im peBs Assistent zu einem Kassenzettel: gleiche Kennung (ein Bon heißt wie sein Dokument), sonst über
    Paperless (nachgeholte Bons heißen p<Kennung in Paperless>). doks: Belege nach Kennung und nach Paperless."""
    nach_id, nach_pl = doks
    d = nach_id.get(bon) or (nach_id.get(dok) if dok else None)
    if d is not None:
        return d
    if paperless in (None, "") and bon.startswith("p") and bon[1:].isdigit():
        paperless = bon[1:]
    return nach_pl.get(str(paperless)) if paperless not in (None, "") else None


def _namen_text(namen: list[str]) -> str:
    return namen[0] if len(namen) == 1 else f"{', '.join(namen[:-1])} und {namen[-1]}" if namen else ""


def _anteil_buchung(k: dict[str, Any], artikel: list[dict[str, Any]], bon: dict[str, Any]) -> list[float]:
    """Wie viel der Artikel für Personen in einer Buchung bzw. einem Teil davon steckt – je Posten „einkauf“. peBs
    Kontoauszüge verteilt den Betrag der Buchung nach der Aufteilung des Bons auf seine Kategorien im Konto (Artikel
    ohne eigene Kategorie bleiben in der Kategorie der Buchung): Ein Teil enthält die Artikel seiner Kategorie, anteilig
    wie die Kartenzahlung; die ganze Buchung alle."""
    aufteilung = [(str(x.get("kategorie") or ""), zahl(x.get("betrag")) or 0.0) for x in bon.get("aufteilung") or []
                  if isinstance(x, dict)]
    gesamt = sum(v for _k, v in aufteilung) or zahl(bon.get("summe")) or 0.0
    if k.get("bon_teil"):
        zahlung = abs(zahl(bon.get("buchung_betrag")) or 0.0) or abs(zahl(bon.get("karte")) or 0.0)
    else:
        zahlung = abs(k.get("betrag") or 0.0)
    faktor = min(1.0, zahlung / gesamt) if gesamt > 0 and zahlung > 0 else 1.0
    if not k.get("bon_teil"):
        return [float(p["betrag"] or 0.0) * faktor for p in artikel]
    c = kat_norm(k.get("kat_konto"))
    rest = sum(v for kat, v in aufteilung if not kat)
    leer_hier = False  # steckt hier, was ohne eigene Kategorie im Konto ist (Kategorie der Buchung)?
    if abs(rest) >= 0.005:
        if c not in {kat_norm(kat) for kat, _v in aufteilung if kat}:
            leer_hier = True
        elif zahlung and gesamt:
            eigen = sum(v for kat, v in aufteilung if kat and kat_norm(kat) == c)
            ohne, mit = zahlung * eigen / gesamt, zahlung * (eigen + rest) / gesamt
            leer_hier = abs(abs(k.get("betrag") or 0.0) - mit) < abs(abs(k.get("betrag") or 0.0) - ohne)

    def drin(e: dict[str, Any]) -> bool:
        return kat_norm(e["kategorie"]) == c if e.get("kategorie") else leer_hier

    return [faktor * sum(zahl(e.get("betrag")) or 0.0 for e in p.get("ek_konto") or [] if drin(e)) for p in artikel]


def _kuerzen(p: dict[str, Any], anteile_: list[tuple[str, float]], bon: str) -> None:
    """Beleg bzw. Buchung eines Kassenzettels um die Artikel für Personen kürzen. Bleibt (fast) nichts übrig, zählt der
    Posten nicht mehr selbst – Stand „einkauf“ (die Artikel zählen einzeln bei den Personen)."""
    betrag = p.get("betrag")
    je: dict[str, float] = {}
    for name, wert in anteile_:
        if wert >= 0.005:
            je[name] = je.get(name, 0.0) + wert
    abzug = r2(sum(je.values()))
    if betrag is None or betrag <= 0 or abzug < 0.01:
        return
    abzug = min(abzug, float(betrag))
    namen = [n for n in je if n]
    p["einkauf_abzug"] = {"betrag": abzug, "vorher": betrag, "personen": namen, "bon": bon}
    rest = r2(float(betrag) - abzug)
    if rest < EINKAUF_REST:
        p.update(status="einkauf", grund=f"die Artikel zählen einzeln bei {_namen_text(namen) or 'den Personen'} "
                                         "(Kassenzettel)")
    else:
        p["betrag"] = rest


def einkauf_abgleichen(posten: list[dict[str, Any]], bons: list[dict[str, Any]] | None = None,
                       gruppen: list[dict[str, Any]] | None = None) -> None:
    """Ab 1.7.0, nach zuordnen: Jeder Kassenzettel zählt einmal (ändert die Posten). bons: wie peBs Einkäufe, Dienst
    personen (Aufteilung, Zahlung); gruppen: für die Namen in den Hinweisen.

    1. Beleg und Buchung desselben Kassenzettels sind dieselbe Zahlung – auch wenn peBs Kontoauszüge die Buchung nach
       den Kategorien der Artikel aufgeteilt hat (dann passen die Beträge nicht mehr zum Beleg): Zählt der Beleg oder
       ist er ausgeschlossen, sind die Buchung bzw. ihre Teile „doppelt“.
    2. Artikel einer Person (Posten „einkauf“, zugeordnet oder ausgeschlossen) zählen nur dort: Der Beleg wird um sie
       gekürzt (nimmt Claude nur einen Teil des Bons, nur um die Artikel der Person, der er gilt), die Buchung anteilig
       wie die Kartenzahlung, ein Teil der Buchung um die Artikel seiner Kategorie im Konto. Ohne Gruppe für die Person
       („ignoriert“) bleiben die Artikel, wo sie sind.
    3. Gilt der Beleg von selbst einer Person (Assistent, Claude – nicht von Hand oder per Regel) und kennt peBs
       Einkäufe den Kassenzettel, zählen nur dessen Artikel für Personen: Der Rest (für alle) gehört ihr nicht."""
    info = {str(b.get("id")): b for b in bons or [] if isinstance(b, dict) and b.get("id")}
    namen_g = {g["id"]: g["name"] for g in gruppen or []}
    belege = [p for p in posten if p["quelle"] == "dok"]
    doks = ({p["dok"]: p for p in belege if p.get("dok")},
            {str(p["paperless_id"]): p for p in belege if p.get("paperless_id") not in (None, "")})
    konto_je_bon: dict[str, list[dict[str, Any]]] = {}
    for k in posten:
        if k["quelle"] == "konto" and k.get("bon"):
            konto_je_bon.setdefault(k["bon"], []).append(k)
    for k in (x for liste in konto_je_bon.values() for x in liste):
        if k["status"] not in ("zugeordnet", "offen"):
            continue
        b = info.get(k["bon"]) or {}
        d = _dok_zum_bon(doks, k["bon"], k.get("bon_dok") or str(b.get("dok") or ""),
                         k.get("bon_paperless") or b.get("paperless_id"))
        if d is not None and d["status"] in ("zugeordnet", "aus"):
            wo = "zählt dort" if d["status"] == "zugeordnet" else "der zählt nicht mit"
            k.update(status="doppelt", grund=f"dieselbe Zahlung wie der Beleg „{d['titel']}“ – {wo}")
            # der Beleg zeigt die Zahlung (Sprung in die Kontoauszüge, „bezahlt am“)
            if k["buchungen"] and k["buchungen"][0] not in d.setdefault("buchungen", []):
                d["buchungen"].append(k["buchungen"][0])
            d["bezahlt"] = d.get("bezahlt") or k["datum"]
    je_bon: dict[str, list[dict[str, Any]]] = {}
    for p in posten:
        if p["quelle"] == "einkauf" and p["status"] in ("zugeordnet", "aus") and p.get("bon"):
            je_bon.setdefault(p["bon"], []).append(p)
    for bid, artikel in je_bon.items():
        for p in artikel:  # Name im Hinweis: die Gruppe, in der die Artikel zählen
            p["_wer"] = namen_g.get(p.get("gruppe") or "") if p["status"] == "zugeordnet" else ""
        b = info.get(bid) or {}
        d = _dok_zum_bon(doks, bid, str(b.get("dok") or ""), b.get("paperless_id"))
        if d is not None and d["status"] in ("zugeordnet", "offen"):
            liste = artikel
            if (d.get("kosten") or {}).get("betrag") not in (None, ""):
                liste = [p for p in artikel if p.get("gruppe") and p["gruppe"] == d.get("gruppe")]
            _kuerzen(d, [(p["_wer"] or p.get("person") or "", float(p["betrag"] or 0.0)) for p in liste], bid)
        for k in konto_je_bon.get(bid) or []:
            if k["status"] in ("zugeordnet", "offen"):
                anteile_ = _anteil_buchung(k, artikel, b)
                _kuerzen(k, [(p["_wer"] or p.get("person") or "", v) for p, v in zip(artikel, anteile_)], bid)
        for p in artikel:
            p.pop("_wer", None)
    personen_g = {g["id"] for g in gruppen or [] if ist_person(g)}
    for bid, b in info.items():
        d = _dok_zum_bon(doks, bid, str(b.get("dok") or ""), b.get("paperless_id"))
        if d is None or d["status"] != "zugeordnet" or d.get("gruppe") not in personen_g or \
                d.get("von") in ("hand", "regel"):
            continue
        wer = _namen_text(list((d.get("einkauf_abzug") or {}).get("personen") or []))
        grund = (f"laut Kassenzettel zählen nur die Artikel für {wer} – der Rest ist für alle" if wer
                 else "laut Kassenzettel (peBs Einkäufe) ist kein Artikel nur für eine Person")
        d.update(status="einkauf", grund=grund)


# ---------------------------------------------------------------- Verteilen und Auswerten

def anteile(p: dict[str, Any]) -> list[tuple[str, float]]:
    """Wie ein Posten auf Monate fällt – „verteilt“: Jahresbeiträge (Zeitraum vom Beleg oder Jahresbeitrag ohne
    Zeitraum) auf ihre Monate, alles andere auf den Monat der Zahlung."""
    betrag = p.get("betrag")
    if betrag is None:
        return []
    mo = p.get("monat_fest") or monat(p["datum"])
    zr = p.get("zeitraum")
    if zr:
        monate = monate_zwischen(zr["von"], zr["bis"])
    elif p.get("jahr"):
        monate = monate_zwischen(mo, monat_plus(mo, 11))
    else:
        return [(mo, float(betrag))]
    teil = float(betrag) / len(monate)
    return [(m, teil) for m in monate]


_VON_BIS = re.compile(r"(\d{2})\.(\d{2})\.(\d{4}|\d{2})(?:-|–|bis(?:zum)?)(\d{2})\.(\d{2})\.(\d{4}|\d{2})(?!\d)")


def zeitraum_aus_text(text: Any) -> dict[str, str] | None:
    """„… vom 20.03.2026 bis zum 19.03.2027“ bzw. „01.05.26-30.04.27“ aus dem Verwendungszweck (die Bank bricht
    Wörter und Daten mit Leerzeichen um) – nur Zeiträume von höchstens 13 Monaten."""
    m = _VON_BIS.search(re.sub(r"\s+", "", str(text or "")))
    if not m:
        return None
    t1, m1, j1, t2, m2, j2 = m.groups()
    try:
        von = date(int(j1) + (2000 if len(j1) == 2 else 0), int(m1), int(t1))
        bis = date(int(j2) + (2000 if len(j2) == 2 else 0), int(m2), int(t2))
    except ValueError:
        return None
    if not 0 < (bis - von).days <= 397:
        return None
    return _zeitraum({"von": von.isoformat(), "bis": bis.isoformat()})


def zeitraeume_bestimmen(posten: list[dict[str, Any]]) -> None:
    """Für welche Monate ein Beitrag gilt (ab 1.17.0, Versicherung, Steuer, Club …), der Reihe nach: Zeitraum im
    Buchungstext, Abstand der Zahlungen desselben Vertrags (halbjährlich, vierteljährlich …; geht vor den Beleg, weil
    dessen Zeitraum oft das ganze Jahr nennt), Zeitraum laut Beleg. Sonst entscheidet jahresbeitrag_erkennen."""
    nach: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for p in posten:
        if (p.get("status") != "zugeordnet" or p["quelle"] not in ("dok", "konto") or not (p.get("betrag") or 0) > 0
                or not KAT.get(p.get("kategorie") or "", {}).get("jaehrlich")):
            continue
        zr = zeitraum_aus_text(p.get("text"))
        if zr:
            p["zeitraum"] = zr
        elif p.get("vertrag"):
            nach.setdefault((p["gruppe"], p["vertrag"]), []).append(p)
    for liste in nach.values():
        liste.sort(key=lambda x: x.get("bezahlt") or x["datum"])
        tage = [date.fromisoformat(x.get("bezahlt") or x["datum"]) for x in liste]
        abstand = [next((n for n in (1, 3, 6, 12) if abs((b - a).days - n * 30.44) <= 12), 0)
                   for a, b in zip(tage, tage[1:])]
        for i, p in enumerate(liste):
            n = (abstand[i] if i < len(abstand) else 0) or (abstand[i - 1] if i else 0)
            if n:
                von = monat(tage[i].isoformat())
                p["zeitraum"] = {"von": von, "bis": monat_plus(von, n - 1)}


def jahresbeitrag_erkennen(posten: list[dict[str, Any]]) -> None:
    """Markiert Jahresbeiträge (für „verteilt“): Kategorie mit typischen Jahresbeiträgen und höchstens eine Zahlung
    desselben Vertrags bzw. Empfängers innerhalb von 300 Tagen."""
    zeitraeume_bestimmen(posten)
    nach: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for p in posten:
        if p.get("status") != "zugeordnet" or p.get("zeitraum") or p["quelle"] == "hand":
            continue
        if not KAT.get(p.get("kategorie") or "", {}).get("jaehrlich"):
            continue
        schluessel = p.get("vertrag") or norm(p.get("name")) or p["key"]
        nach.setdefault((p["gruppe"], schluessel), []).append(p)
    for liste in nach.values():
        liste.sort(key=lambda x: x["datum"])
        for i, p in enumerate(liste):
            nachbarn = [x for j, x in enumerate(liste) if j != i and abs(
                (date.fromisoformat(x["datum"]) - date.fromisoformat(p["datum"])).days) < 300]
            p["jahr"] = not nachbarn
            if p["jahr"] and (p.get("betrag") or 0) > 0:  # ab dem Monat der Zahlung, nicht der Rechnung
                von = monat(p.get("bezahlt") or p["datum"])
                p["zeitraum"] = {"von": von, "bis": monat_plus(von, 11)}


def km_staende(g: dict[str, Any], posten: list[dict[str, Any]], fahrtenbuch: dict[str, Any] | None,
               sensor: list[Any] | None, heute: date) -> list[tuple[date, float]]:
    """Bekannte km-Stände eines Fahrzeugs (ab 1.16.0): Tacho-Sensor, Tankungen, eigene Einträge mit km. Ohne sie die
    Monats-km des Fahrtenbuchs, aufaddiert. km aus Belegen zählen nicht – dort steht oft eine Kundennummer."""
    roh: dict[date, float] = {}

    def dazu(tag: Any, km: Any) -> None:
        iso = datum_iso(tag)
        if iso and iso <= heute.isoformat() and isinstance(km, (int, float)) and km > 0:
            t = date.fromisoformat(iso)
            roh[t] = max(roh.get(t, 0.0), float(km))

    for paar in sensor or []:
        dazu(paar[0], paar[1])
    fb, art = fahrtenbuch or {}, g.get("fahrtenbuch")
    if art == "v":
        for t in fb.get("tankungen") or []:
            if not t.get("km_geschaetzt"):
                dazu(t.get("datum"), zahl(t.get("km_stand")))
    for p in posten:
        if p.get("quelle") == "hand" and p.get("gruppe") == g["id"]:
            dazu(p["datum"], p.get("km"))
    aus: list[tuple[date, float]] = []
    for t, km in sorted(roh.items()):
        if not aus or km >= aus[-1][1]:  # ein Tacho läuft nie rückwärts
            aus.append((t, km))
    if _km_reicht(aus) or art != "e":  # beim Verbrenner lässt das Fahrtenbuch Zeiträume mit fehlendem Tankbeleg aus
        return aus if _km_reicht(aus) else []
    monate = sorted((str(m.get("monat") or ""), float((m.get(art) or {}).get("km") or 0)) for m in fb.get("monate") or []
                    if _MONAT.match(str(m.get("monat") or "")))
    if not monate:
        return []
    seit = datum_iso(fb.get("seit"))
    summe = 0.0
    aus = [(date.fromisoformat(max(f"{monate[0][0]}-01", seit)), 0.0)]
    for mo, km in monate:
        summe += km
        ende = min(date.fromisoformat(monatsende(mo)), heute)
        if ende > aus[-1][0]:
            aus.append((ende, summe))
    return aus if _km_reicht(aus) else []


def _km_reicht(staende: list[tuple[date, float]]) -> bool:
    return (len(staende) > 1 and staende[-1][1] - staende[0][1] >= KM_MIN
            and (staende[-1][0] - staende[0][0]).days >= KM_MIN_TAGE)


def km_zwischen(staende: list[tuple[date, float]], von: date, bis: date) -> tuple[float, bool]:
    """Gefahrene km von (Anfang des Tages) bis (Ende des Tages): zwischen zwei Ständen gleichmäßig, davor und danach mit
    dem Schnitt aller Stände. Antwort (km, geschätzt)."""
    (d0, k0), (d1, k1) = staende[0], staende[-1]
    schnitt = (k1 - k0) / (d1 - d0).days

    def stand(t: date) -> float:
        if t <= d0:
            return k0 - (d0 - t).days * schnitt
        if t >= d1:
            return k1 + (t - d1).days * schnitt
        for (a, ka), (b, kb) in zip(staende, staende[1:]):
            if a <= t <= b:
                return ka + (kb - ka) * (t - a).days / (b - a).days
        return k1

    vor = von - timedelta(days=1)
    luecke = max((d0 - vor).days, 0) + max((bis - d1).days, 0)
    return stand(bis) - stand(vor), luecke > KM_LUECKE_TAGE


def _leer_stat() -> dict[str, Any]:
    return {"summe": 0.0, "anzahl": 0, "kategorien": {}, "erstattungen": 0.0}


def auswerten(posten: list[dict[str, Any]], gruppen: list[dict[str, Any]], fahrtenbuch: dict[str, Any] | None,
              heute: date, ab: str, km_sensoren: dict[str, list[Any]] | None = None) -> dict[str, Any]:
    """Summen je Gruppe und Kategorie – je Jahr und gesamt –, Monatsreihen (Zahlungen und verteilt), Durchschnitte und
    bei Fahrzeugen die km desselben Zeitraums und die Kosten je km (ab 1.16.0 aus km-Ständen, siehe km_staende)."""
    jetzt_m = monat(heute.isoformat())
    gezaehlt = [p for p in posten if p.get("status") == "zugeordnet" and p.get("betrag") is not None]
    erst = min([monat(p["datum"]) for p in gezaehlt] + [monat(ab)], default=jetzt_m)
    alle_monate = monate_zwischen(erst, max(jetzt_m, max((monat(p["datum"]) for p in gezaehlt), default=jetzt_m)))
    jahre = sorted({m[:4] for m in alle_monate}, reverse=True)

    def statistik(liste: list[dict[str, Any]], nach: str, staende: Any = None) -> dict[str, Any]:
        aus: dict[str, Any] = {"jahre": {}, "monate": {}, "monate_verteilt": {}}
        for p in liste:
            mo = p.get("monat_fest") or monat(p["datum"])
            schl = p[nach]
            aus["monate"].setdefault(mo, {})
            aus["monate"][mo][schl] = aus["monate"][mo].get(schl, 0.0) + p["betrag"]
            for m, teil in anteile(p):
                aus["monate_verteilt"].setdefault(m, {})
                aus["monate_verteilt"][m][schl] = aus["monate_verteilt"][m].get(schl, 0.0) + teil
            for j in (mo[:4], "alle"):
                s = aus["jahre"].setdefault(j, _leer_stat())
                s["summe"] += p["betrag"]
                s["anzahl"] += 1
                s["kategorien"][schl] = s["kategorien"].get(schl, 0.0) + p["betrag"]
                if p["betrag"] < 0:
                    s["erstattungen"] += -p["betrag"]
        # ab 1.17.0: was auf die Monate des Jahrs entfällt (Beiträge nach ihrem Zeitraum) – für die Gesamtkosten
        for m, x in aus["monate_verteilt"].items():
            if not monat(ab) <= m <= jetzt_m:
                continue
            for j in (m[:4], "alle"):
                kv = aus["jahre"].setdefault(j, _leer_stat()).setdefault("kategorien_v", {})
                for schl, v in x.items():
                    kv[schl] = kv.get(schl, 0.0) + v
        erster = min((p.get("monat_fest") or monat(p["datum"]) for p in liste), default=None)
        for j, s in aus["jahre"].items():
            if j == "alle":
                von, bis = max(erster or monat(ab), monat(ab)), jetzt_m
            else:
                von, bis = max(f"{j}-01", erster or f"{j}-01", monat(ab)), min(f"{j}-12", jetzt_m)
            n = len(monate_zwischen(von, bis)) or 1
            s["monate_n"] = n
            s["oe_monat"] = r2(s["summe"] / n)
            s["oe_jahr"] = r2(s["summe"] / n * 12)
            s["summe"] = r2(s["summe"])
            s["erstattungen"] = r2(s["erstattungen"])
            s["kategorien"] = {k: r2(v) for k, v in sorted(s["kategorien"].items(), key=lambda x: -x[1])}
            s["summe_v"] = r2(sum((s.get("kategorien_v") or {}).values()))
            s["kategorien_v"] = {k: r2(v) for k, v in sorted((s.get("kategorien_v") or {}).items(), key=lambda x: -x[1])}
            if staende:
                bis_tag = min(date.fromisoformat(monatsende(bis)), heute)
                km, ca = km_zwischen(staende, date.fromisoformat(f"{von}-01"), bis_tag)
                if km >= KM_MIN:
                    s["km"] = round(km)
                    s["eur_km"] = round(s["summe_v"] / km, 4)
                    if ca:
                        s["km_geschaetzt"] = True
        for art in ("monate", "monate_verteilt"):
            aus[art] = {m: {k: r2(v) for k, v in x.items()} for m, x in sorted(aus[art].items())}
        return aus

    erg: dict[str, Any] = {"jahre": jahre, "monate": alle_monate, "gruppen": {}}
    for g in gruppen:
        liste = [p for p in gezaehlt if p["gruppe"] == g["id"]]
        staende = km_staende(g, posten, fahrtenbuch, (km_sensoren or {}).get(g["id"]), heute) \
            if g["art"] == "fahrzeug" and not g.get("aufteilen") else []
        erg["gruppen"][g["id"]] = statistik(liste, "kategorie", staende)
        if staende:
            erg["gruppen"][g["id"]]["km_von"], erg["gruppen"][g["id"]]["km_bis"] = (
                staende[0][0].isoformat(), staende[-1][0].isoformat())
            if staende[0][1] > 0:  # echter Tachostand, nicht aufaddierte Monats-km (ab 1.20.0)
                erg["gruppen"][g["id"]]["km_stand"] = round(staende[-1][1])
        erg["gruppen"][g["id"]]["chronik"] = sum(1 for p in posten if p.get("status") == "zugeordnet" and
                                                  p["gruppe"] == g["id"] and p.get("betrag") is None)
    erg["gesamt"] = statistik(gezaehlt, "gruppe")
    # ab 1.15.0: gemeinsame Autokosten – der Anteil EINES Fahrzeugs (zu gleichen Teilen), Schlüssel „Gruppe|Kategorie“.
    # Die Gruppen selbst und „gesamt“ bleiben, wie sie sind; erst die Karte rechnet den Anteil je Fahrzeug dazu
    teilen = [g["id"] for g in gruppen if g.get("aufteilen")]
    ziele = [g["id"] for g in gruppen if g["art"] == "fahrzeug" and not g.get("aufteilen")]
    erg["aufteilung"] = {"gruppen": teilen, "fahrzeuge": ziele}
    if teilen and ziele:
        erg["anteil"] = statistik([{**p, "betrag": p["betrag"] / len(ziele), "teil": f"{p['gruppe']}|{p['kategorie']}"}
                                   for p in gezaehlt if p["gruppe"] in teilen], "teil")
    return erg


# ---------------------------------------------------------------- Zu entscheiden (peBs Assistent)

def _vorschlag_text(v: dict[str, Any] | None, gruppen: list[dict[str, Any]]) -> str:
    if not v:
        return ""
    g = _gruppe(gruppen, v.get("gruppe"))
    teile = [g["name"] if g else v.get("name") or ""]
    if v.get("kategorie"):
        teile.append(kategorie_name(v["kategorie"]))
    return " · ".join(t for t in teile if t)


def _name_schluessel(name: Any) -> str:
    return hashlib.sha1(norm(name).encode()).hexdigest()[:12]


def _buendel(p: dict[str, Any]) -> str:
    """Wozu ein offener Posten unter „Zu entscheiden“ gehört: Vertrag (v:), gleicher Empfänger (n:) oder er allein."""
    if p["quelle"] == "konto" and p.get("vertrag"):
        return f"v:{p['vertrag']}"
    if p["quelle"] == "konto" and norm(p.get("name")):
        return f"n:{_name_schluessel(p['name'])}"
    return p["key"]


def _bekannte_kennzeichen(sp: dict[str, Any]) -> set[str]:
    return {_kz_kompakt(w) for g in sp["gruppen"] for w in g.get("stichwoerter") or [] if _kz_kompakt(w)}


def _neues_kennzeichen(liste: list[dict[str, Any]], sp: dict[str, Any]) -> str:
    """Das eine Kennzeichen in diesen Posten, das noch keine Gruppe kennt – sonst leer."""
    alle: list[str] = []
    for p in liste:
        for k in p.get("kennzeichen") or []:
            if k not in alle:
                alle.append(k)
    if len(alle) != 1 or _kz_kompakt(alle[0]) in _bekannte_kennzeichen(sp):
        return ""
    return alle[0]


def entscheidungen(posten: list[dict[str, Any]], sp: dict[str, Any], *, mit_verworfen: bool = False,
                   konto_pfad: str = "") -> dict[str, Any]:
    """Einträge für „Zu entscheiden“ im peBs Assistent: offene Posten – Buchungen eines Vertrags und eines Empfängers
    zusammengefasst, je Fahrzeug ein Knopf; jeder Eintrag mit Details (jede Zahlung einzeln, mit eigenen Knöpfen).
    konto_pfad: Fundstelle der Karte von peBs Kontoauszüge (Sprung zur Buchung)."""
    gruppen = [g for g in sp["gruppen"] if not g.get("aus")]
    optionen_g = [{"wert": g["id"], "name": g["name"]} for g in gruppen]
    namen = ", ".join(g["name"] for g in gruppen)
    offen = sorted((p for p in posten if p.get("status") == "offen"), key=lambda p: p["datum"], reverse=True)
    buendel: dict[str, list[dict[str, Any]]] = {}
    for p in offen:
        buendel.setdefault(_buendel(p), []).append(p)
    eintraege: list[dict[str, Any]] = []
    for bid, liste in buendel.items():
        p = liste[0]  # die neueste Zahlung
        mehr = len(liste) > 1
        summe = r2(sum(x["betrag"] or 0 for x in liste))
        seit = f"{len(liste)} Zahlungen seit {_datum_de(liste[-1]['datum'])} ({_euro(summe)})"
        if bid.startswith("v:"):
            titel = p.get("vertrag_name") or p.get("titel")
            unter = " · ".join(x for x in (f"Vertrag mit {seit}" if mehr else "Vertrag", p.get("kat_konto")) if x)
            e = _entscheidung(bid, p, liste, titel, unter, optionen_g, namen, gruppen, sp, regel=None,
                              konto_pfad=konto_pfad)
            e["hinweis"] = " ".join(x for x in (e["hinweis"], "Gilt für alle Zahlungen dieses Vertrags.") if x)
        elif bid.startswith("n:") and mehr:
            unter = " · ".join(x for x in (seit, p.get("kat_konto")) if x)
            e = _entscheidung(bid, p, liste, p["titel"], unter, optionen_g, namen, gruppen, sp, regel=True,
                              konto_pfad=konto_pfad)
        else:
            if bid.startswith("n:"):
                bid = p["key"]
            unter = " · ".join(x for x in (p.get("unter"), p.get("kat_konto")) if x)
            e = _entscheidung(bid, p, liste, p["titel"], unter, optionen_g, namen, gruppen, sp,
                              regel=False if p.get("name") else None, konto_pfad=konto_pfad)
        # ab 1.11.0: Bezüge für „Dazu in anderen Integrationen“ im peBs Assistenten (ab 1.73.0)
        bez: list[str] = []
        for x in liste:
            bez += [b for b in verbund_bezuege(x) if b not in bez]
        if bez:
            e["bezuege"] = bez[:40]
        eintraege.append(e)
        if len(eintraege) >= ZU_ENTSCHEIDEN_MAX:
            break
    verworfen: list[dict[str, Any]] = []
    if mit_verworfen:
        # zuletzt ausgeschlossene zuerst (ab 1.2.1) – so findet man gleich, was man eben weggeklickt hat
        def zeit(p: dict[str, Any]) -> str:
            return str((sp["zuordnungen"].get(p["key"]) or {}).get("zeit") or "")

        aus = sorted((p for p in posten if p.get("status") == "aus" and p.get("von") == "hand"),
                     key=lambda p: (zeit(p), p["datum"]), reverse=True)[:VERWORFEN_MAX]
        for p in aus:
            wann = _datum_de(zeit(p))
            verworfen.append({"id": p["key"], "datum": p["datum"], "titel": p["titel"], "unter": p.get("unter") or "",
                              "betrag": p.get("betrag"),
                              "hinweis": f"ausgeschlossen am {wann}" if wann else "ausgeschlossen",
                              "aktionen": [{"key": "wiederherstellen", "name": "Wiederherstellen",
                                            "icon": "mdi:restore", "haupt": True}]})
        for r in reversed(sp["regeln"]):
            g = _gruppe(sp["gruppen"], r.get("gruppe"))
            ziel = "nicht mitzählen" if r.get("aus") else (g["name"] if g else "?") + (
                f" · {kategorie_name(r['kategorie'])}" if r.get("kategorie") else "")
            verworfen.append({"id": f"regel:{r['id']}", "art": "regel", "titel": r.get("name") or r["wert"],
                              "unter": f"{REGEL_ART_NAME[r['art']]} → {ziel}",
                              "aktionen": [{"key": "regel_loeschen", "name": "Regel löschen", "icon": "mdi:delete-outline",
                                            "frage": "Regel löschen? Die Posten kommen wieder unter „Zu entscheiden“."}]})
    return {"eintraege": eintraege, "verworfen": verworfen, "anzahl": len(offen)}


DETAILS_MAX = 60  # Zahlungen je Eintrag in den Details
VERWORFEN_MAX = 30  # so viele von Hand ausgeschlossene Posten zeigt „Verworfen“ (die zuletzt ausgeschlossenen)


def _suchtext(p: dict[str, Any]) -> str:
    """Suche für den Sprung in peBs Kontoauszüge: erstes Wort des Empfängers und der Betrag („Parkhaus 3,50“)."""
    wort = next((w for w in str(p.get("name") or p.get("zweck") or "").split() if len(w) >= 3), "")
    betrag = f"{abs(p['betrag']):.2f}".replace(".", ",") if isinstance(p.get("betrag"), (int, float)) else ""
    return " ".join(x for x in (wort[:40], betrag) if x)


def _dok_felder(p: dict[str, Any]) -> dict[str, Any]:
    """Ab 1.9.0: Wo der peBs Assistent die Datei eines Postens zeigt – der Beleg (`dokument` = Kennung im Assistenten,
    `paperless_id`) bzw. bei einer Buchung der Beleg, den der Assistent an sie gehängt hat."""
    aus: dict[str, Any] = {}
    dok = p.get("dok") if p["quelle"] in ("dok", "einkauf") else p.get("beleg_dok")
    if dok:
        aus["dokument"] = str(dok)
    if p.get("paperless_id") not in (None, ""):  # Beleg, Kassenzettel, Tankbeleg aus dem Fahrtenbuch
        aus["paperless_id"] = p["paperless_id"]
    return aus


def _detail(p: dict[str, Any], knoepfe: list[dict[str, Any]], konto_pfad: str, mit_dok: bool = False
            ) -> dict[str, Any]:
    """Eine Zeile der Details: was man zum Zuordnen wissen muss (mit_dok: Datei der Zahlung in der Zeile – bei
    mehreren Zahlungen; bei einer steht sie am Eintrag)."""
    if p["quelle"] == "dok":
        angaben = [["Absender", p.get("name")], ["Art", (p.get("unter") or "").split(" · ")[-1]],
                   ["Fahrzeug laut Beleg", p.get("fahrzeug")], ["Kategorie im Konto", p.get("kat_konto")],
                   ["Vertrag", p.get("vertrag_name")], ["Kennzeichen", ", ".join(p.get("kennzeichen") or [])]]
        text = txt((p.get("kosten") or {}).get("was"), 300)
    else:
        angaben = [["Konto", p.get("konto")], ["Art", p.get("umsatzart")], ["Kategorie im Konto", p.get("kat_konto")],
                   ["Vertrag", p.get("vertrag_name")], ["Kennzeichen", ", ".join(p.get("kennzeichen") or [])],
                   ["Gekauft", p.get("bestellung")], ["Google", p.get("google")],
                   ["Beleg", ", ".join(p.get("belege") or [])], ["Notiz im Konto", p.get("konto_notiz")]]
        if p.get("gegenpartei") and norm(p["gegenpartei"]) != norm(p.get("titel")):
            angaben.insert(0, ["Empfänger", p["gegenpartei"]])
        text = p.get("zweck") or p.get("unter") or ""
    ab_ = p.get("einkauf_abzug") or {}
    if ab_.get("betrag"):
        wer = _namen_text(list(ab_.get("personen") or [])) or "Personen"
        angaben.append(["Kassenzettel", f"ohne {_euro(ab_['betrag'])} Artikel für {wer} – die zählen dort"])
    zeile: dict[str, Any] = {"id": p["key"], "datum": p["datum"], "titel": txt(p.get("titel"), 120), "text": text,
                             "betrag": p.get("betrag"), "angaben": [[k, txt(v, 200)] for k, v in angaben if txt(v)]}
    if konto_pfad and p["quelle"] == "konto":
        zeile["link"] = {"pfad": konto_pfad, "suche": _suchtext(p), "text": "In den Kontoauszügen ansehen",
                         "icon": "mdi:bank-outline"}
    if knoepfe:
        zeile["aktionen"] = knoepfe
    if mit_dok:
        zeile.update(_dok_felder(p))
    return zeile


def _entscheidung(eid: str, p: dict[str, Any], liste: list[dict[str, Any]], titel: str, unter: str,
                  optionen_g: list[dict[str, Any]], namen: str, gruppen: list[dict[str, Any]], sp: dict[str, Any], *,
                  regel: bool | None, konto_pfad: str = "") -> dict[str, Any]:
    """regel: None = kein Feld „künftig“, sonst sein Startwert."""
    v = p.get("vorschlag") or {}
    vg = v.get("gruppe") if _gruppe(gruppen, v.get("gruppe")) else None
    vk = v.get("kategorie") if v.get("kategorie") in KAT else None
    knoepfe = [g for g in (v.get("gruppen") or []) if _gruppe(gruppen, g)] if not vg else []
    art = _art(gruppen, vg or (knoepfe[0] if knoepfe else None))
    optionen_k = [{"wert": k["id"], "name": k["name"]} for k in kategorien_fuer(art)]
    felder = [
        {"key": "gruppe", "name": "Gruppe", "typ": "auswahl", "optionen": optionen_g, "pflicht": True,
         "wert": vg or "", "hinweis": f"Gruppen: {namen}" if namen else ""},
        {"key": "kategorie", "name": "Kategorie", "typ": "auswahl",
         "optionen": [{"wert": "", "name": "automatisch"}] + optionen_k, "wert": vk or "",
         "hinweis": "leer = automatisch"},
    ]
    if regel is not None:
        felder.append({"key": "regel", "name": f"Künftig alles von „{txt(p.get('name'), 40)}“ so zuordnen",
                       "typ": "ja_nein", "wert": regel})
    kz = _neues_kennzeichen(liste, sp)
    if kz:
        felder.append({"key": "kennzeichen", "name": f"Kennzeichen {kz} merken – Zahlungen damit kommen künftig von "
                                                    "selbst zu dieser Gruppe", "typ": "ja_nein", "wert": True})
    if vk and vk not in STANDARD_NICHT and len(knoepfe) > 1:
        felder.append({"key": "standard", "name": f"Alles in „{KAT[vk]['name']}“, bei dem die Gruppe nicht erkennbar "
                                                  "ist, künftig hierher", "typ": "ja_nein", "wert": False})
    aktionen: list[dict[str, Any]] = []
    mehrere = len(liste) > 1
    if vg:
        aktionen.append({"key": "vorschlag", "name": ("Alle → " if mehrere else "") + _vorschlag_text(
            {"gruppe": vg, "kategorie": vk}, gruppen), "icon": "mdi:check", "haupt": True})
    for gid in knoepfe:
        g = _gruppe(gruppen, gid)
        aktionen.append({"key": f"g:{gid}", "name": ("Alle → " if mehrere else "") + g["name"],
                         "icon": g.get("icon") or "mdi:folder-outline", "haupt": True})
    aktionen.append({"key": "zuordnen", "name": "Andere Gruppe …" if vg else (
        "Kategorie, Regel …" if knoepfe else "Zuordnen …"), "icon": "mdi:folder-arrow-right-outline",
        "formular": True, "haupt": not vg and not knoepfe})
    aktionen.append({"key": "aus", "name": "Alle zählen nicht mit" if mehrere else "Zählt nicht mit",
                     "icon": "mdi:close-circle-outline",
                     **({"frage": f"Alle Zahlungen an „{txt(p.get('name'), 40)}“ nicht mitzählen – auch künftige?"}
                        if eid.startswith("n:") else {})})
    # Details: jede Zahlung einzeln – bei mehreren mit eigenen Knöpfen (nur diese Zahlung, von Hand)
    zeilen_knoepfe: list[dict[str, Any]] = []
    if mehrere:
        for gid in (knoepfe or ([vg] if vg else [])):
            g = _gruppe(gruppen, gid)
            zeilen_knoepfe.append({"key": f"g:{gid}", "name": g["name"], "icon": g.get("icon") or "mdi:folder-outline"})
        zeilen_knoepfe.append({"key": "aus", "name": "Zählt nicht mit", "icon": "mdi:close-circle-outline"})
    details = [_detail(x, zeilen_knoepfe, konto_pfad, mit_dok=mehrere) for x in liste[:DETAILS_MAX]]
    hinweis = v.get("grund") or ""
    if vg:
        hinweis = f"Vorschlag: {_vorschlag_text({'gruppe': vg, 'kategorie': vk}, gruppen)}" + (
            f" ({hinweis})" if hinweis else "")
    if kz:
        hinweis = " · ".join(x for x in (hinweis, f"Kennzeichen {kz}") if x)
    return {"id": eid, "datum": p["datum"], "titel": txt(titel, 120), "unter": txt(unter, 200),
            "betrag": r2(sum(x["betrag"] or 0 for x in liste)) if len(liste) > 1 else p.get("betrag"),
            "hinweis": hinweis, "paperless_id": None if mehrere else p.get("paperless_id"),
            **({} if mehrere else _dok_felder(p)),
            "felder": felder, "aktionen": aktionen,
            "details": details, "details_titel": (f"{len(liste)} Zahlungen" if mehrere else "Details") + (
                f" (die neuesten {DETAILS_MAX})" if len(liste) > DETAILS_MAX else "")}


def _euro(x: float | None) -> str:
    if x is None:
        return ""
    s = f"{abs(x):,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return f"{'−' if x < 0 else ''}{s} €"


def _datum_de(iso: str) -> str:
    return f"{iso[8:10]}.{iso[5:7]}.{iso[:4]}" if len(iso or "") >= 10 else ""


def kennzeichen_lernen(sp: dict[str, Any], gid: str, kz: str) -> str:
    """Kennzeichen als Stichwort der Gruppe merken (nicht, wenn eine andere Gruppe es schon hat). Antwort: Text."""
    kompakt = _kz_kompakt(kz)
    g = _gruppe(sp["gruppen"], gid)
    if not kompakt or g is None:
        return ""
    if kompakt in {_kz_kompakt(w) for x in sp["gruppen"] for w in x.get("stichwoerter") or []}:
        return ""
    g["stichwoerter"] = woerter_liste([*(g.get("stichwoerter") or []), kz])
    return f" Kennzeichen {kz} gemerkt."


def standard_setzen(sp: dict[str, Any], kategorie: str | None, gid: str | None) -> str:
    """Standard einer Kategorie (gid leer = keiner mehr). Antwort: Text."""
    std = sp["einstellungen"].setdefault("standard", {})
    if not kategorie or kategorie not in KAT or kategorie in STANDARD_NICHT:
        return ""
    g = _gruppe(sp["gruppen"], gid)
    if g is None:
        std.pop(kategorie, None)
        return f" „{KAT[kategorie]['name']}“ ohne Standard."
    std[kategorie] = g["id"]
    return f" „{KAT[kategorie]['name']}“ geht künftig zu „{g['name']}“, wenn nichts anderes passt."


def entscheiden(sp: dict[str, Any], posten: list[dict[str, Any]], eid: str, aktion: str, werte: dict[str, Any],
                zeit: str = "") -> dict[str, Any]:
    """Entscheidung aus dem peBs Assistent anwenden. eid: Posten-Schlüssel, „v:<Vertrag>“, „n:<Empfänger>“ oder
    „regel:<id>“. aktion: vorschlag, g:<Gruppe> (Knopf je Fahrzeug), zuordnen (Formular), aus, wiederherstellen."""
    werte = werte if isinstance(werte, dict) else {}
    if eid.startswith("regel:"):
        if aktion != "regel_loeschen":
            return {"ok": False, "fehler": "Unbekannte Aktion."}
        rid = eid.split(":", 1)[1]
        vorher = len(sp["regeln"])
        sp["regeln"] = [r for r in sp["regeln"] if r["id"] != rid]
        return {"ok": vorher != len(sp["regeln"]), "text": "Regel gelöscht.", "fehler": "Diese Regel gibt es nicht."}
    if aktion == "wiederherstellen":
        sp["zuordnungen"].pop(eid, None)
        p = next((x for x in posten if x["key"] == eid), None)
        return {"ok": True, "text": f"{_zahlung_text(p)} zählt wieder mit." if p else "Wiederhergestellt."}
    if eid.startswith(("v:", "n:")):
        liste = [p for p in posten if p.get("status") == "offen" and _buendel(p) == eid]
        if not liste and eid.startswith("v:"):
            liste = [p for p in posten if p["quelle"] == "konto" and p.get("vertrag") == eid[2:]]
        if not liste:
            return {"ok": False, "fehler": "Diese Zahlungen gibt es nicht mehr (schon zugeordnet?)."}
    else:
        liste = [x for x in posten if x["key"] == eid]
        if not liste:
            return {"ok": False, "fehler": "Diesen Posten gibt es nicht mehr."}
    p = liste[0]
    if eid.startswith("v:"):
        name = p.get("vertrag_name") or p.get("titel") or eid[2:]
        if aktion == "aus":
            regel_anlegen(sp, "vertrag", eid[2:], name=name, aus=True, zeit=zeit)
            return {"ok": True, "text": f"„{name}“ zählt nicht mit (gilt für alle Zahlungen dieses Vertrags)."}
    elif aktion == "aus":
        if eid.startswith("n:") and werte.get("regel", True):
            regel_anlegen(sp, "name", p["name"], name=p["name"], aus=True, zeit=zeit)
            return {"ok": True, "text": f"„{p['name']}“ zählt nicht mit (auch künftig)."}
        erg = zuordnung_setzen(sp, [x["key"] for x in liste], aus=True, zeit=zeit)
        if erg.get("ok"):
            erg["text"] = f"{_zahlung_text(p)} zählt nicht mit.{_rest_text(posten, p)}" if len(liste) == 1 else \
                f"{len(liste)} Zahlungen an „{txt(p.get('name') or p.get('titel'), 40)}“ zählen nicht mit."
        return erg
    g, k = _wahl(p, aktion, werte, sp)
    if not g:
        return {"ok": False, "fehler": "Bitte eine Gruppe wählen."}
    zusatz = ""
    if werte.get("kennzeichen", True):
        kz = _neues_kennzeichen(liste, sp)
        if kz and _art(sp["gruppen"], g) == "fahrzeug":
            zusatz += kennzeichen_lernen(sp, g, kz)
    if werte.get("standard"):
        zusatz += standard_setzen(sp, k or (p.get("vorschlag") or {}).get("kategorie"), g)
    ziel = _vorschlag_text({"gruppe": g, "kategorie": k}, sp["gruppen"])
    if eid.startswith("v:"):
        r = regel_anlegen(sp, "vertrag", eid[2:], name=name, gruppe=g, kategorie=k or "", zeit=zeit)
        if not r["ok"]:
            return r
        return {"ok": True, "text": f"„{name}“ → {ziel} (alle Zahlungen dieses Vertrags).{zusatz}"}
    if werte.get("regel", eid.startswith("n:")) and p.get("name"):
        regel_anlegen(sp, "name", p["name"], name=p["name"], gruppe=g, kategorie=k or "", zeit=zeit)
        for x in liste:
            sp["zuordnungen"].pop(x["key"], None)
        return {"ok": True, "text": f"Alles von „{p['name']}“ → {ziel}.{zusatz}"}
    erg = zuordnung_setzen(sp, [x["key"] for x in liste], gruppe=g, kategorie=k, zeit=zeit)
    if erg.get("ok"):
        # eine einzelne Zahlung (auch aus den Details eines Eintrags): genau sagen, welche – und was offen bleibt
        erg["text"] = f"{_zahlung_text(p)} → {ziel}.{_rest_text(posten, p)}{zusatz}" if len(liste) == 1 else \
            f"{len(liste)} Zahlungen an „{txt(p.get('name') or p.get('titel'), 40)}“ → {ziel}.{zusatz}"
    return erg


def _zahlung_text(p: dict[str, Any]) -> str:
    """„Check-Muster“ vom 19.11.2026 (0,01 €) – damit die Meldung sagt, welche Zahlung gemeint ist."""
    name = txt(p.get("titel") or p.get("name"), 40) or "Zahlung"
    datum = _datum_de(p.get("datum") or "")
    betrag = _euro(p.get("betrag"))
    zusatz = " ".join(x for x in (f"vom {datum}" if datum else "", f"({betrag})" if betrag else "") if x)
    return f"„{name}“ {zusatz}".strip()


def _rest_text(posten: list[dict[str, Any]], p: dict[str, Any]) -> str:
    """Stand die Zahlung in einem Eintrag mit mehreren: wie viele davon noch offen bleiben."""
    b = _buendel(p)
    n = sum(1 for x in posten if x.get("status") == "offen" and x["key"] != p["key"] and _buendel(x) == b)
    if not n:
        return ""
    return " Die andere Zahlung bleibt unter „Zu entscheiden“." if n == 1 else \
        f" Die anderen {n} Zahlungen bleiben unter „Zu entscheiden“."


def _wahl(p: dict[str, Any], aktion: str, werte: dict[str, Any], sp: dict[str, Any]) -> tuple[str | None, str | None]:
    v = p.get("vorschlag") or {}
    vk = v.get("kategorie") if v.get("kategorie") in KAT else None
    if aktion == "vorschlag":
        return (v.get("gruppe") if _gruppe(sp["gruppen"], v.get("gruppe")) else None, vk)
    if aktion.startswith("g:"):
        g = aktion[2:] if _gruppe(sp["gruppen"], aktion[2:]) else None
        return g, (vk if g and vk in [x["id"] for x in kategorien_fuer(_art(sp["gruppen"], g))] else None)
    g = gruppe_finden(werte.get("gruppe"), sp["gruppen"])
    k = kategorie_finden(werte.get("kategorie"), _art(sp["gruppen"], g)) if g and werte.get("kategorie") else None
    return g, k


# ---------------------------------------------------------------- für den peBs Assistent

def gruppen_fuer_claude(sp: dict[str, Any]) -> dict[str, Any]:
    """Gruppen und Kategorien für die Auswertung durch Claude (Feld „kosten“) – bei Personen mit dem Namen der Person im
    Haushalt (wie „fuer“ der Auswertung)."""
    gruppen = [g for g in sp["gruppen"] if not g.get("aus")]
    return {
        "gruppen": [{"id": g["id"], "name": g["name"], "art": ARTEN[g["art"]]["name"],
                     **({"person": person_name(g)} if ist_person(g) else {}),
                     **({"stichwoerter": g["stichwoerter"]} if g.get("stichwoerter") else {}),
                     **({"notiz": g["notiz"]} if g.get("notiz") else {})} for g in gruppen],
        "kategorien": [{"id": k["id"], "name": k["name"], "fuer": [ARTEN[a]["name"] for a in k["arten"]]}
                       for k in KATEGORIEN],
    }


def zuordnungen_fuer_dokumente(posten: list[dict[str, Any]], sp: dict[str, Any], ids: list[str] | None = None
                               ) -> dict[str, Any]:
    """Je Dokument des Assistenten: Gruppe, Kategorie und Stand (für den Chip in dessen Karte)."""
    aus: dict[str, Any] = {}
    for p in posten:
        if p["quelle"] != "dok" or (ids is not None and p["dok"] not in ids):
            continue
        if p["status"] == "einkauf":
            # ab 1.7.0: alle Artikel des Kassenzettels zählen bei Personen – der Chip nennt sie
            ab_ = p.get("einkauf_abzug") or {}
            aus[p["dok"]] = {"key": p["key"], "status": "einkauf", "von": "einkauf", "gruppe": "",
                             "gruppe_name": _namen_text(list(ab_.get("personen") or [])) or "für alle",
                             "icon": "mdi:cart-outline", "kategorie": "", "kategorie_name": "Artikel laut Kassenzettel",
                             "betrag": ab_.get("vorher")}
            continue
        if p["status"] not in ("zugeordnet", "offen", "aus", "fahrtenbuch"):
            continue
        g = _gruppe(sp["gruppen"], p.get("gruppe"))
        aus[p["dok"]] = {"key": p["key"], "status": p["status"], "von": p.get("von") or "",
                         "gruppe": p.get("gruppe") or "", "gruppe_name": g["name"] if g else "",
                         "icon": g["icon"] if g else "mdi:help-circle-outline",
                         "kategorie": p.get("kategorie") or "", "kategorie_name": kategorie_name(p.get("kategorie")),
                         "betrag": p.get("betrag")}
    return aus


# ---------------------------------------------------------------- peBs-Verbund (ab 1.11.0)
# Zentrale im peBs Assistenten (ab 1.69.0, Beschreibung dort in docs/verbund.md). Die Kostenaufstellung hat keine
# eigenen Einträge im Verbund – sie sagt nur, wo eine Buchung, ein Beleg oder ein Vertrag hier zählt.

VERBUND_KARTE = "custom:pebs-kostenaufstellung-karte"
VERBUND_MAX = 300  # je Aufruf (die Zentrale fragt für alle Einträge einer Karte auf einmal)
VERBUND_STAENDE = ("zugeordnet", "offen", "aus", "fahrtenbuch", "einkauf", "doppelt")  # „ignoriert“ zeigt keiner
_VB_STAND = {"offen": "noch ohne Gruppe", "aus": "zählt nicht mit", "fahrtenbuch": "zählt im Fahrtenbuch",
             "einkauf": "Artikel laut Kassenzettel", "doppelt": "doppelt – zählt schon über den Beleg"}
_VB_ARTEN = ("buchung", "dokument", "paperless", "vertrag")


def verbund_bezuege(p: dict[str, Any]) -> list[str]:
    """Bezüge eines Postens: Buchungen, Dokument im Assistenten (Beleg, angehängter Beleg, Kassenzettel),
    Paperless-Kennung, Vertrag aus peBs Kontoauszüge."""
    bez = [f"buchung:{b}" for b in (p.get("buchungen") or [])[:20] if b]
    for d in (p.get("dok") if p.get("quelle") in ("dok", "einkauf") else "", p.get("beleg_dok"), p.get("bon_dok")):
        if d and f"dokument:{d}" not in bez:
            bez.append(f"dokument:{d}")
    for n in (p.get("paperless_id"), p.get("bon_paperless")):
        if str(n or "").strip().isdigit() and f"paperless:{int(n)}" not in bez:
            bez.append(f"paperless:{int(n)}")
    if p.get("vertrag"):
        bez.append(f"vertrag:{p['vertrag']}")
    return bez


def _vb_wo(p: dict[str, Any], sp: dict[str, Any]) -> str:
    g = _gruppe(sp["gruppen"], p.get("gruppe"))
    if p.get("status") == "zugeordnet" and g:
        return " · ".join(x for x in (g["name"], kategorie_name(p.get("kategorie"))) if x)
    if p.get("status") == "einkauf":
        namen = _namen_text(list((p.get("einkauf_abzug") or {}).get("personen") or []))
        return f"Artikel laut Kassenzettel ({namen})" if namen else _VB_STAND["einkauf"]
    return _VB_STAND.get(str(p.get("status")), str(p.get("status") or ""))


def _vb_treffer(p: dict[str, Any], sp: dict[str, Any], bezug: str) -> dict[str, Any]:
    betrag = p.get("betrag")
    teile = [txt(p.get("titel"), 80), _datum_de(p["datum"]) if p.get("datum") else "",
             _euro(betrag) if isinstance(betrag, (int, float)) else "", txt(p.get("grund"), 120)]
    return {"art": "kosten", "id": p["key"], "titel": f"Kosten: {_vb_wo(p, sp)}",
            "text": " · ".join(x for x in teile if x), "datum": p.get("datum") or None,
            "betrag": -r2(betrag) if isinstance(betrag, (int, float)) else None, "bezug": bezug, "stark": True,
            "link": {"karte": VERBUND_KARTE, "parameter": {"pebs_kosten": p["key"]}}}


def verbund_suchen(posten: list[dict[str, Any]], sp: dict[str, Any], bezuege: Any) -> list[dict[str, Any]]:
    """Dienst ``verbund_suchen``: je Posten und passendem Bezug (``buchung:``, ``dokument:``, ``paperless:``,
    ``vertrag:``) ein Treffer „Kosten: Gruppe · Kategorie“. Gleiche Treffer über mehrere Bezüge zeigt die Zentrale je
    Eintrag einmal, viele mit gleichem Titel (z. B. jede Zahlung eines Vertrags) ab peBs Assistent 1.73.2 als eine
    Zeile mit Anzahl, Zeitraum und Summe."""
    wunsch: dict[tuple[str, str], str] = {}
    for t in bezuege if isinstance(bezuege, list) else []:
        art, _, wert = str(t or "").partition(":")
        art, wert = art.strip().lower(), wert.strip()
        if art in _VB_ARTEN and wert:
            wunsch[(art, wert.lower() if art == "dokument" else wert)] = str(t)
    if not wunsch:
        return []
    aus: list[dict[str, Any]] = []
    for p in sorted((p for p in posten if p.get("status") in VERBUND_STAENDE),
                    key=lambda x: str(x.get("datum") or ""), reverse=True):  # die neuesten zuerst
        for b in verbund_bezuege(p):
            art, _, wert = b.partition(":")
            bezug = wunsch.get((art, wert.lower() if art == "dokument" else wert))
            if bezug and len(aus) < VERBUND_MAX:
                aus.append(_vb_treffer(p, sp, bezug))
    return aus


def korrektur(posten: list[dict[str, Any]], sp: dict[str, Any], d: dict[str, Any], zeit: str) -> tuple[dict[str, Any], bool]:
    """Ab 1.12.0, Dienst ``verbund_korrektur`` (Vertrag in docs/verbund.md des peBs Assistenten): stand, weg (zählt nicht
    mit), zurueck, aendern (andere Gruppe), annehmen (in eine Gruppe aufnehmen) → (Antwort, geändert)."""
    dok = str(d.get("dokument") or "")
    pid = str(d.get("paperless_id") or "")
    eigene = {p["key"]: p for p in posten if p["quelle"] in ("dok", "einkauf") and (
        (dok and p.get("dok") == dok) or (pid and str(p.get("paperless_id") or "") == pid))}
    gruppen = [{"wert": g["id"], "name": g["name"]} for g in sp["gruppen"] if not g.get("aus")]
    aktion = str(d.get("aktion") or "stand")
    if aktion == "stand":
        zeilen = []
        for key, p in eigene.items():
            if p["status"] not in ("zugeordnet", "offen", "aus", "fahrtenbuch"):
                continue
            weg = p["status"] == "aus"
            zeilen.append({"id": key, "treffer": key, "titel": "Kosten", "weg": weg,
                           "text": "zählt nicht mit" if weg else "", "weg_text": "Zählt nicht zu den Kosten",
                           "wahl_titel": "Andere Gruppe", "wahl": gruppen, "aktuell": p.get("gruppe") or ""})
        frei = any(p["status"] == "ignoriert" for p in eigene.values())
        return {"ok": True, "posten": zeilen, "annehmen": "direkt" if frei and gruppen else "",
                "annehmen_wahl": gruppen if frei else []}, False
    key = str(d.get("id") or "")
    if aktion == "annehmen":
        key = next((k for k, p in eigene.items() if p["status"] == "ignoriert"), "")
    if key not in eigene:
        return {"ok": False, "fehler": "In dem Dokument steht kein Betrag, den die Kostenaufstellung zuordnen könnte."
                if aktion == "annehmen" else "Diesen Posten gibt es nicht mehr."}, False
    alt = sp["zuordnungen"].get(key) or {}
    if aktion == "weg":
        r = zuordnung_setzen(sp, [key], aus=True, zeit=zeit)
        if r.get("ok") and alt.get("gruppe"):  # „Rückgängig“ stellt die Gruppe von Hand wieder her
            sp["zuordnungen"][key]["vorher"] = {k: alt[k] for k in ("gruppe", "kategorie") if alt.get(k)}
    elif aktion == "zurueck":
        vorher = alt.get("vorher") if isinstance(alt.get("vorher"), dict) else {}
        r = zuordnung_setzen(sp, [key], gruppe=vorher.get("gruppe"), kategorie=vorher.get("kategorie"),
                             zurueck=not vorher.get("gruppe"), zeit=zeit)
    elif aktion in ("aendern", "annehmen"):
        r = zuordnung_setzen(sp, [key], gruppe=str(d.get("wert") or ""), zeit=zeit)
    else:
        r = {"ok": False, "fehler": f"Unbekannte Aktion „{aktion}“."}
    return r, bool(r.get("ok"))
