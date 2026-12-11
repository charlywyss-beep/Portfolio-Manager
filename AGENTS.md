# UI & Design Rules (Portfolio Manager)

## 1. Einheitliche Button-Höhen in Leisten und Gruppen
- **Nebeneinanderliegende Buttons / Badges immer gleich hoch halten:** Alle Buttons, Tabs und kompakten Status-Etiketten in einer gemeinsamen Leiste oder Toolbar müssen exakt die gleiche gerenderte Höhe haben (Standard für Chart-/Toolbar-Leisten: explizite Höhe wie `h-7`, `inline-flex items-center justify-center leading-none py-0`).
- **Auch bei neu eingefügten Buttons:** Wird ein neuer Button in eine bestehende Button-Leiste eingefügt (z. B. `Vor-/Nachbörse` neben `CHF` und `Messen`), übernimmt er exakt die gemeinsame Höhe, `border`-Behandlung, `leading-none` und Innenabstände der bestehenden Buttons (am besten über eine gemeinsame Helper-Klasse), damit keine Höhenunterschiede durch Icons, Borders oder geerbte `line-height` entstehen.

## 2. Deutsche Bezeichnungen ohne unnötige Klammern
- Keine runden Klammern `(...)` um Abkürzungen oder Kennwerte bei kompakten Labels und Badges (z. B. `Kaufpreis Manuell`, `1 M`, `Rendite 1 M`, `Risiko-Abschlag C`).
- **Einheitliche, menschliche Formulierungen in benachbarten Kacheln und Leisten:** Niemals verschiedene Schreibweisen oder Abkürzungen für dasselbe mischen (z. B. kein Mix aus `J5`, `5 J`, `in Jahr 5`, `im Jahr 5`, `Entspricht ...`). Stattdessen durchgängig natürlich und identisch formulieren (z. B. `nach 5 Jahren`, `in 5 Jahren`, `im 5. Jahr · CHF 93 / Mt.`).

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

## 8. Nur echte Kennzahlen & kompakte Zeitstempel
- **Kein theoretischer Zeitraum-Gewinn auf Bestand:** Bei Bestands-Badges ausschliesslich reale Zahlen anzeigen (Stückzahl, aktueller Wert und echter Gewinn/Verlust **`Seit Kauf`**) — niemals einen `1J`- oder `3J`-Kursverlauf theoretisch mit dem heutigen Bestand multiplizieren.
- **Kompakte Zeitstempel:** Kein redundantes `Heute` vor Datum + Uhrzeit (`11.12. 22:08` statt `Heute 11.12. 22:08`).



