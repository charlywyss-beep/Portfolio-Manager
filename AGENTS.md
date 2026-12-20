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

## 11. Feste Header-Höhe, einheitlicher Zurück-Button & Notch-Fluchtlinie auf allen Seiten
- **Exakt identische Header-Geometrie & Zurück-Button-Position auf Desktop:** Auf allen Seiten – inkl. `Marktübersicht`, `Kauf / Verkauf`, `Finanz Rechner` und `StockDetail` – gilt dieselbe Standard-Header-Höhe von rund `92 px` mit `py-4`, `xl:pl-6` und dem einheitlichen `38 × 38 px`-`LandscapeBackButton` an exakt derselben Position `x = 24 px · y = 27 px` im `<main>`-Bereich. Niemals beim Einfügen neuer Elemente die Header-Höhe verändern oder den `LandscapeBackButton` durch einen kleineren Sonder-Button ersetzen.
- **Niemals `overflow-x-hidden` auf Seiten-Containern mit `sticky`-Header:** `overflow-x-hidden` erzeugt eine innere Scroll-Box und hebelt `sticky top-0` samt `-mt-6` aus, sodass der Header um `24 px` nach unten rutscht. Stattdessen immer `overflow-x-clip` verwenden.
- **iPhone Querformat · exakte Notch-Fluchtlinie ohne doppeltes Padding:** `<main class="app-main-landscape-safe">` setzt bereits `env(safe-area-inset-left)` und `env(safe-area-inset-right)` direkt neben der Dynamic Island / Notch. Auf `.iphone-landscape-page-root`, `.iphone-landscape-portfolio-page` und Modals niemals zusätzliches Links-/Rechts-Padding draufschlagen; der Menü-Button steht links bündig mit den Karten darunter und der Header startet mit `margin-left: 2.6rem` sauber daneben.

## 12. Einheitliche Abstände bei `%`, `+ / -`, `/`, Einheiten und Text
- **Immer ein Leerzeichen vor `%` und Einheiten:** Zwischen Zahl und Prozentzeichen oder Einheit steht in der gesamten UI immer ein sauberer Abstand – z. B. `50 %`, `25 %`, `+29.58 %`, `0.15 %`, `100 Stk.`, `25'266.00 EUR`, `92 px` (niemals `50%`, `25%` oder `+29.58%`).
- **Saubere Abstände bei Zeichen, Operatoren und Trennern (`+`, `-`, `/`, `×`, `·`, `–`, `±`):** Zwischen Text, Zeichen und Zahlen immer klare Leerzeichen setzen – z. B. `Kurs +29.58 %`, `Netto +25.00 %`, `Kauf / Verkauf`, `Vor- / Nachbörse`, `100 × 327.40`, `A + B`, `+ / -`, `± 5 %`, `ab -21 %`. Vorzeichen direkt vor einer Zahl (`+25.00 %`, `-351.36 CHF`) stehen immer mit klarem Abstand zum vorangehenden Text.

## 13. Einheitliche Aktien-Logo-Grösse auf allen Ansichten
- **Verbindliche Standardgrösse für aktive Titel-Header & Detail-Karten (`size-10 sm:size-12`, also `48 × 48 px` auf Desktop):** Das Hauptlogo eines gewählten Titels nutzt auf allen Seiten – u. a. `Kauf / Verkauf`, `Fairer Wert`, `Finanz Rechner · Zinseszins`, `StockDetail` und `Bearbeiten` – exakt dieselbe Grösse `size-10 sm:size-12` mit `rounded-lg`, `p-1`, `bg-white`, `object-contain` und `border border-border` (im iPhone-Querformat greift die kompakte `.size-10`- bzw. `[@media(max-height:520px)]:size-8`-Regel).
- **Tabellen & Listen (`size-8 md:size-10 [@media(max-height:520px)]:size-8`, also einheitlich `40 × 40 px` auf Desktop & iPad):** Alle Tabellen – `Positionen` (`Aktien`, `ETFs`, `Vorsorge`, `Bankguthaben`), `Dividenden`, `Watchlist`, `Performance Details`, `Watchlist-Performance` und `Kauf-Radar` – nutzen einheitlich `<Logo size="size-8 md:size-10 [@media(max-height:520px)]:size-8" />` (`40 × 40 px` auf Desktop / iPad, `32 × 32 px` auf Mobile / iPhone-Querformat) im weissen `rounded-lg`-Rahmen – niemals abweichende `size-8`, `rounded-full` oder `lg:size-7` in Tabellen.

## 14. Mehrzeilige Karten & Listen: Immer feste Spaltenbreiten & gemeinsame Grundlinie
- **Übereinanderliegende Zeilen immer vertikal im selben Raster ausrichten:** Wenn eine Karte aus 2 oder mehr Zeilen besteht (z. B. Zeile 1: Badge + `Kurs Ziel`, Zeile 2: `Noch +8.3 %` + `✎ 🗑`), müssen korrespondierende rechte Spalten auf **jeder Zeile exakt dieselbe feste Breite** (z. B. `w-[112px] shrink-0` + gleicher `gap-3`) erhalten, damit Werte und Badges senkrecht exakt bündig untereinander stehen – niemals lose per `flex` mit ungleicher Breite der rechten Icons schweben lassen.
- **Gleiche Höhe & Grundlinie für Badges neben Werten:** Nebeneinanderliegende Status-/Ziel-Badges und Zahlen auf derselben Zeile bekommen immer dieselbe explizite Höhe (z. B. `h-6` + `items-end`), damit nichts vertikal verrutscht.
- **Keine blasse graue Schrift auf dunklem Hintergrund:** Wichtige Labels, Kurse, Symbole und Notizen in Karten und Modals immer kontrastreich (`text-foreground` / `text-foreground/85`), niemals schwer lesbares `text-muted-foreground`.

## 15. Visueller Screenshot-Abgleich & Token-Sparsamkeit (Erster Treffer zählt)
- **Tatsächliche Spalte & Position vor dem Edit gegen Screenshots prüfen:** Wenn der User Vergleichs-Screenshots schickt (z. B. Aktie vs. Krypto, 100 % vs. 110 % Zoom), vor jeder Code-Änderung exakt prüfen, in welcher **sichtbaren Spalte** (Spalte 1 / 2 / 3) ein Button oder Feld steht — niemals nur blind eine Bedingung (`!isCrypto`) umschalten, wenn sich die Spaltenreihenfolge zwischen den Modi unterscheidet.
- **Viewport-Höhen nach realen Pixeln bemessen statt raten:** Wenn zwei Bereiche exakt zusammen in den Viewport passen sollen (z. B. bei `110 %` Zoom), zuerst die real fehlende bzw. überschüssige Höhe direkt am Screenshot abmessen — nicht überkompensieren, sodass oben abgeschnittene Elemente der Vorgänger-Kacheln wieder hereinrutschen.
- **Popovers & Dropdowns niemals über den Kartenrand abschneiden:** Aufklapp-Menüs in der linken Kartenhälfte immer mit `left-0` (nach rechts öffnend) ausrichten, in der rechten Kartenhälfte mit `right-0` — niemals blind `right-0` auf schmale linke Spalten setzen.
- **Keine unnötigen Zwischen-Antworten & Token-Verschwendung:** Vor dem Edit alle betroffenen Varianten (`Aktie`, `ETF`, `Krypto`, `100 %` / `110 %` Zoom) und vollständige JSX-Syntax in einem Durchgang prüfen, und keine separaten Folge-Nachrichten nur für `tsc`-Erfolgsmeldungen abschicken.

## 16. Pflicht-Prüfung mit lokalem Playwright-Chromium vor jeder UI-Rückmeldung
- **Niemals CSS/Layout blind ändern und den User testen lassen:** Das Projekt besitzt ein lokales Playwright-Setup mit eigenem Chromium (`.playwright-browsers`) für **Desktop (`1440 × 900`)**, **iPad Air 5. Gen 11 Zoll (`820 × 1180` & `1180 × 820`)** und **iPhone 17 Pro (`402 × 874` & `874 × 402`)**.
- **Vor jeder UI-Rückmeldung gezielt prüfen:** Nach jeder Layout-/CSS-Änderung zuerst `npm run test:layout -- --route=/<betroffene-route>` ausführen (optional mit `--theme=both` für Dark & Light Mode oder `--device=...`). Das Skript startet Vite selbstständig, meldet Überläufe, abgeschnittene Elemente, Überlappungen sowie Schriften `< 12 px` als kompakte Fehlerliste und speichert Screenshots unter `test-results/layout/<geraet>/<seite>.png`.
- **Token-sparend arbeiten:** Zuerst immer die kompakte Text-Ausgabe von `npm run test:layout` prüfen und nur die betroffenen Screenshots gezielt mit `read_file` ansehen. Erst wenn Überläufe, Abschnitte und Ausrichtung auf den betroffenen Geräten sauber sind, das Ergebnis an den User melden bzw. bei Mobile-Änderungen bauen und pushen.





