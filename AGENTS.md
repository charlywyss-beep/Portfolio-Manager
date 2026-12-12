# UI & Design Rules (Portfolio Manager)

## 1. Einheitliche Button-Höhen in Leisten und Gruppen
- **Nebeneinanderliegende Buttons / Badges immer gleich hoch halten:** Alle Buttons, Tabs und kompakten Status-Etiketten in einer gemeinsamen Leiste oder Toolbar müssen exakt die gleiche gerenderte Höhe haben (Standard für Chart-/Toolbar-Leisten: explizite Höhe wie `h-7`, `inline-flex items-center justify-center leading-none py-0`).
- **Auch bei neu eingefügten Buttons:** Wird ein neuer Button in eine bestehende Button-Leiste eingefügt (z. B. `Vor-/Nachbörse` neben `CHF` und `Messen`), übernimmt er exakt die gemeinsame Höhe, `border`-Behandlung, `leading-none` und Innenabstände der bestehenden Buttons (am besten über eine gemeinsame Helper-Klasse), damit keine Höhenunterschiede durch Icons, Borders oder geerbte `line-height` entstehen.

## 2. Deutsche Bezeichnungen komplett ohne runde Klammern & klare Alltagssprache
- **Niemals runde Klammern `(...)` in der UI verwenden** – weder in Labels, Badges und Überschriften noch in Info-Fenstern, Erklärtexten oder um grau hinterlegte Code-Pills (`DXY`, `GD 50`, `GDX`). Statt Klammern immer sauber mit Gedankenstrich `–`, Mittelpunkt `·`, Pfeil `→` oder natürlicher Formulierung schreiben.
- **Natürliche, erwachsene Formulierungen & einheitlicher Zeilenaufbau:** Keine gestelzten Kunstbegriffe (`Kurz-Matrix`), keine kindischen „Merksätze“ und keine kryptischen Bereiche (`Phase 3–5`) – stattdessen klares Deutsch (`Entscheidungshilfe`, `ab Phase 3`). Niemals verschiedene Schreibweisen mischen, und alle Zeilen einer Übersicht oder Entscheidungshilfe immer nach exakt demselben Muster starten (z. B. `0 Ampeln Grün · ...` bis `2 oder 3 Ampeln Rot · ...`) mit fester linker Spaltenbreite (`whitespace-nowrap`) ohne unschöne Zeilenumbrüche.

## 3. Build- & Push-Workflow (Lokal vs. „Run Build“)
- **Standard bei normalen Änderungen am PC:** Nur Quelldateien (`src/...`) ändern und die Version in `package.json` trotzdem jedes Mal hochzählen. **Kein** `npm run build` (`docs/`) und **kein** `git push`, solange der User am PC lokal testet (`localhost:5173` lädt Änderungen per Vite direkt nach; maximal optional ein schnelles `npx tsc --noEmit` falls nötig).
- **Erst auf explizite Anweisung (z. B. „Run Build“, „Hochladen“ oder „Push“):** Dann `npm run build` ausführen (`docs/` neu erzeugen), committen und nach `origin main` pushen.
- **Wichtige Ausnahme für iPad & iPhone:** Sobald Änderungen die mobile Ansicht betreffen oder für iPad/iPhone getestet werden, **immer automatisch** `npm run build`, committen und direkt nach `origin main` pushen, damit der User es sofort auf den echten Mobilgeräten prüfen kann.

## 4. Minimum-Schriftgrösse (`12px` / `text-xs`)
- **Untergrenze `12px`:** Keine Schriften unter `12px` verwenden (kein `text-[9px]`, `text-[10px]` oder `text-[11px]`, keine Chart-Achsen unter `fontSize={12}`).
- **Richtwerte:** Kompakte Labels, Badges, Buttons und Hinweise mindestens `text-xs` (`12px`); wichtige Aufschlüsselungen und Kennzahlen mindestens `text-[13px]` bzw. `text-sm` (`14px`).

## 5. Währung immer hinten & Beträge rechtsbündig ausrichten
- **Währungscode immer hinter dem Betrag:** Beträge immer als `825.99 CHF` / `1'122.07 USD` formatieren (nicht `CHF 825.99` oder `$ 1'122.07`), mit `tabular-nums`, damit alle Beträge in Spalten und Kacheln sauber rechtsbündig untereinander stehen.
- **Hauptwerte gleich gross am rechten Rand:** Zugehörige Ergebniswerte (z. B. `Brutto` und `Netto` in derselben Kachel) stehen in gleicher Schriftgrösse bündig ganz rechts; Zusatzinfos (z. B. `206.50 CHF / Quartal`) stehen links oder davor, niemals hinter dem Hauptbetrag.

## 6. Stabile Toolbars, Platzhalter & einheitlicher Rahmen-Stil
- **Bedingte Buttons immer ans Ende:** Buttons, die nur in bestimmten Modi erscheinen (z. B. `Vor- / Nachbörse` nur bei `1D`), gehören immer **ans Ende** der Toolbar (nie vor feste Buttons), damit sich beim Umschalten nichts horizontal verschiebt.
- **Fester Platzhalter statt Ausblenden:** Buttons, die bei einzelnen Titeln nicht gelten (z. B. `Seit Kauf` bei Nicht-Bestands-Aktien), bleiben als gedimmter, nicht anklickbarer Platzhalter (`disabled`) an derselben Stelle stehen, damit alle nachfolgenden Buttons stabil bleiben.
- **Einheitlicher Rahmen-Stil:** Alle Buttons einer Toolbar nutzen denselben dezenten Rahmen-Stil mit leichter Hintergrundtönung — keinen einzelnen vollflächig ausgefüllten Button zwischen Rahmen-Buttons. Bei Schrägstrichen immer saubere Leerzeichen setzen (`Kauf / Verkauf`, `Vor- / Nachbörse`).

## 7. Exakte Ausrichtung, Fluchtlinien & 100 %-Zoom-Viewport
- **Gemeinsame Mittelachse & Grundlinie:** Übereinanderliegende zentrierte Zeilen (z. B. Kurs + Datum über Performance) immer gemeinsam im normalen Fluss zentrieren (`inline-flex items-baseline justify-center`), niemals Begleitdaten per `absolute` aus der Zentrierung hängen. Dreispaltige Header per `grid-cols-[1fr_auto_1fr]` bauen, damit die Mitte exakt zentriert bleibt.
- **Zugehöriges auf derselben Zeile & rechte Fluchtlinie:** Zusammengehörige Kacheln/Buttons auf derselben Höhe und Zeile ausrichten (z. B. `US Nachbörse`-Kachel rechtsbündig auf Höhe des `Vor- / Nachbörse`-Buttons; `Performance Details` & `Position` oben rechts auf Höhe `Vollbild`) und rechte Ränder über alle Zeilen exakt bündig abschliessen.
- **Keine Dopplungen & volle Sichtbarkeit bei 100 % Zoom:** Keine Werte doppelt im Header und direkt darunter wiederholen. Alles über Haupt-Charts vertikal und seitlich so straffen, dass der komplette Chart inkl. X-Achse und unterem Kartenrand bei **100 % Desktop-Zoom** vollständig sichtbar ist.
- **Vollbild-Fläche von Anfang an voll ausnutzen:** Keine doppelten Seiten-Paddings über `<main>` (`12 px` reichen; Header, Tabs und Karten bündig auf derselben Fluchtlinie), keine doppelten vertikalen Lücken unter Sticky-Headern, und Analyse-/Chart-Ansichten auf Desktop direkt als **2-Spalten-Cockpit (`items-stretch`)** planen, damit Breite und Höhe bei 100 % Zoom bündig ausgefüllt sind – weder abgeschnitten noch mit ungenutztem Leerraum unten. Auch Info- und Erklär-Modals (`InfoHelp`) nutzen die volle Fläche sauber aus (`max-w-4xl`, `max-h-[94dvh]`, fixer Kopf mit `Schliessen` und scrollbarem Inhalt).

## 8. Nur echte Kennzahlen, korrekte Währung & kompakte Zeitstempel
- **Kein theoretischer Zeitraum-Gewinn auf Bestand:** Bei Bestands-Badges ausschliesslich reale Zahlen anzeigen (Stückzahl, aktueller Wert und echter Gewinn/Verlust **`Seit Kauf`**) — niemals einen `1J`- oder `3J`-Kursverlauf theoretisch mit dem heutigen Bestand multiplizieren.
- **Währung immer explizit durchreichen:** Bei Analyse-Hilfsfunktionen (wie `analyzeBottomingPhase`) immer explizit die echte Asset-Währung (`USD`, `EUR`, `CHF`) übergeben, damit in Texten und Triggern niemals fälschlich der `CHF`-Fallback erscheint.
- **Kompakte Zeitstempel:** Kein redundantes `Heute` vor Datum + Uhrzeit (`11.12. 22:08` statt `Heute 11.12. 22:08`).

## 9. Durchgängige Rahmen, Kontraste & saubere Info-Anleitungen (Dark & Light Mode)
- **Einheitliche sichtbare Rahmen überall:** Da `--card` und `--border` im Dark Mode fast gleich hell sind, bei allen Karten, Feldern und Buttons konsequent `border-slate-300 dark:border-slate-700/80` nutzen (bei `border-l-4`-Akzenten immer auch `dark:border-l-...` mitsetzen).
- **Ruhiger, kontrastreicher Light Mode sofort mitprüfen:** Kein grelles Weiss-auf-Weiss – äusserer Container ruhig abgesetzt (`bg-slate-200/75`), innere Karten `bg-white`/`bg-slate-50`, satte Badges (`-100`/`-900`), dunklere Sekundärtexte (`slate-600`), kräftige Chart-Linien und bei dunklen Ampel-Gehäusen klar erkennbare hellgraue inaktive Lichter.
- **Keine abgeschnittenen Unterlängen & keine zerrissenen Pills:** Niemals `leading-none` mit `truncate` (`overflow-hidden`) kombinieren – bei fester Höhe (`h-7`) immer `leading-normal` ohne unnötiges `truncate` verwenden. Kurze Code-Pills (`GDX / GDXJ`, `4.5 % bis 5 %`) immer mit `whitespace-nowrap`, damit sie nie mitten in der Pille umbrechen.
- **Moderne, 100 % einheitliche Anleitungen & Karten-Symmetrie:** In Info-Fenstern niemals lose ungerahmte Absätze mit gerahmten Karten mischen – alle Schritte einheitlich in derselben Karten-Komponente (`GuideCard`), Aufzählungen immer mit echtem Hänge-Einzug (`flex items-start` statt rohem `•`-Text), und 1-zu-1-Symmetrie bei Farbstreifen, Badges und Zeilen der Entscheidungshilfe über alle Stufen hinweg.
- **TypeScript-Prüfung korrekt ausführen:** Da die Root-`tsconfig.json` nur Projekt-Referenzen enthält, Typprüfungen immer mit `npx tsc -p tsconfig.app.json --noEmit` (oder `npm run build`) ausführen.

## 10. Erst prüfen, dann schreiben – keine vermeidbaren Korrektur-Runden bei UI & Infokarten
- **Vor jedem UI-Edit Breite, Zeilenumbrüche und Spalten durchrechnen:** Feste Grid-Spalten (`grid-cols-[...]`) und Popover- / Tooltip-Breiten (`w-[...]`) immer auf den längsten realen Wert auslegen – etwa `= 100 Pkt.`, `max. 100` oder `75 bis 100 Pkt.` – und jede Spalte mit `whitespace-nowrap` schützen, damit Zahlen niemals in zwei Zeilen zerbrechen.
- **Linke Fluchtlinie & Einheiten konsequent ganz rechts:** In Hover-Karten, Tabellen und Infoboxen stehen alle Beschriftungen exakt auf derselben linken Linie – bei markierten Zeilen `-mx-1.5 px-1.5` nutzen, damit nichts eingerückt wirkt. Alle Hauptwerte und Einheiten wie `Pkt.`, `%`, `CHF`, `GBP` oder `USD` stehen auf jeder Zeile bündig ganz rechts untereinander; Zusatzinfos wie `max. 30` oder `max. 100` stehen dezent davor.
- **Menschliche, aufsteigende Skalen & aktive Statusfarbe:** Stufen und Skalen immer logisch bei `0` aufsteigend beginnen – etwa `0 bis 24 Pkt.` bis `75 bis 100 Pkt.` sowie `0 % bis 20 %`, `21 % bis 45 %`, `ab 46 %`, `ab -21 %` – und niemals Schreibweisen mischen. Massgebende Kopfzeilen- und Ergebniswerte tragen direkt die aktive Statusfarbe Grün, Gelb, Rot oder Blau.



