import type { ReactNode } from 'react';
import { BookOpen } from 'lucide-react';
import { InfoHelp, type InfoHelpItem } from './InfoHelp';

function Pill({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'blue' | 'emerald' | 'amber' | 'rose' | 'purple' }) {
    const cls =
        tone === 'blue'
            ? 'bg-blue-100 dark:bg-blue-500/20 border-blue-500/50 text-blue-900 dark:text-blue-300'
            : tone === 'emerald'
                ? 'bg-emerald-100 dark:bg-emerald-500/20 border-emerald-500/50 text-emerald-900 dark:text-emerald-300'
                : tone === 'amber'
                    ? 'bg-amber-100 dark:bg-amber-500/20 border-amber-500/50 text-amber-900 dark:text-amber-300'
                    : tone === 'rose'
                        ? 'bg-rose-100 dark:bg-rose-500/20 border-rose-500/50 text-rose-900 dark:text-rose-300'
                        : tone === 'purple'
                            ? 'bg-purple-100 dark:bg-purple-500/20 border-purple-500/50 text-purple-900 dark:text-purple-300'
                            : 'bg-slate-200/80 dark:bg-slate-800 border-slate-300 dark:border-slate-600 text-foreground';
    return (
        <span className={`inline-flex items-center px-1.5 py-0.5 rounded border font-mono text-xs font-semibold leading-normal whitespace-nowrap ${cls}`}>
            {children}
        </span>
    );
}

function GuideCard({
    accent = 'border-l-blue-500 dark:border-l-blue-400',
    children
}: {
    accent?: string;
    children: ReactNode;
}) {
    return (
        <div className={`rounded-xl border border-slate-300 dark:border-slate-700/80 border-l-4 ${accent} bg-white dark:bg-slate-900/70 p-3.5 space-y-2 text-[13px] leading-relaxed text-foreground`}>
            {children}
        </div>
    );
}

function BulletList({ items }: { items: ReactNode[] }) {
    return (
        <ul className="space-y-1.5">
            {items.map((entry, idx) => (
                <li key={idx} className="flex items-start gap-2">
                    <span className="mt-1.5 size-1.5 rounded-full bg-blue-500 dark:bg-blue-400 shrink-0" />
                    <span className="min-w-0 flex-1 text-foreground/95">{entry}</span>
                </li>
            ))}
        </ul>
    );
}

const JUMP_LINKS = [
    { id: 'sync', label: 'Zusammenspiel' },
    { id: 'gain', label: 'Gewinn Rechner' },
    { id: 'share', label: 'Aktien Rechner' },
    { id: 'interest', label: 'Zinssatz Rechner' },
    { id: 'fees-fx', label: 'Gebühren & FX' },
    { id: 'compound-fx', label: 'Zinseszins & Wechselkurs' },
    { id: 'examples', label: 'Praxis-Beispiele' }
] as const;

export function FinanceCalculatorGuide() {
    const items: InfoHelpItem[] = [
        {
            id: 'sync',
            term: '1. Zusammenspiel aller Rechner & Grundbedienung',
            text: (
                <GuideCard accent="border-l-blue-500 dark:border-l-blue-400">
                    <BulletList
                        items={[
                            <>
                                <Pill tone="blue">Titel gekoppelt</Pill> oben rechts sowie das blaue <Pill tone="blue">Link-Symbol</Pill> direkt im Kopf jedes Rechners zeigen jederzeit an, ob alle 4 Rechner gekoppelt oder getrennt arbeiten – ein Klick schaltet überall sofort um. Multi-Auswahl und Depot-Gruppen im Zinseszins Rechner bleiben dabei geschützt.
                            </>,
                            <>
                                <strong>Live-2-Weg-Sync:</strong> <Pill>Gewinn Rechner</Pill> und <Pill>Aktien Rechner</Pill> synchronisieren Aktion, Stückzahl, Kurs und Währung sofort in beide Richtungen. Der Dividenden-Zeitraum <Pill tone="emerald">Seit Kauf · 1J – 5J</Pill> ist zusätzlich mit dem <Pill>Zinssatz Rechner</Pill> gekoppelt.
                            </>,
                            <>
                                <Pill>↺</Pill> oben rechts in jedem Rechner <strong>aktualisiert</strong> live Marktkurs, Wechselkurs und alle berechneten Werte – der geladene Titel bleibt dabei erhalten. Nur wenn kein Titel gewählt ist, leert <Pill>↺</Pill> die freien Eingaben.
                            </>,
                            <>
                                <Pill>✕</Pill> direkt im Titel-Auswahlfeld entfernt die geladene Aktie oder den ETF <strong>und leert sofort alle Felder</strong> dieses Rechners für eine saubere freie Berechnung.
                            </>
                        ]}
                    />
                </GuideCard>
            )
        },
        {
            id: 'gain',
            term: '2. Gewinn Rechner · Kurs → %, Wert + % & Verkaufsziel',
            text: (
                <GuideCard accent="border-l-indigo-500 dark:border-l-indigo-400">
                    <BulletList
                        items={[
                            <>
                                <strong>Drei Modi oben umschaltbar:</strong> <Pill>Kurs → %</Pill> berechnet die prozentuale Veränderung zwischen Kauf- und Zielkurs. <Pill>Wert + %</Pill> berechnet den neuen Gesamtwert aus Einsatz und Prozentsteigerung. <Pill>Verkaufsziel</Pill> plant komplette Verkäufe, Teilverkäufe, Zukäufe oder Einzeltranchen inklusive Gebühren, Wechselkurs und Dividende.
                            </>,
                            <>
                                <strong>Schnellwahl bei Bestands-Titeln:</strong> <Pill tone="amber">50 %</Pill> für Teilverkauf, <Pill tone="rose">Alle</Pill> für Vollverkauf vom Bestand und <Pill tone="emerald">Zukauf</Pill> für zusätzliche Anteile zum aktuellen Marktkurs – ganz unten erscheint dann automatisch der neue Misch-Bestand <Pill tone="emerald">Neuer Bestand · Ø Kurs</Pill>.
                            </>,
                            <>
                                <Pill tone="blue">Käufe · N</Pill> neben dem Bestand öffnet alle gespeicherten Einzelkäufe der Position – der neueste Kauf steht ganz oben als <Pill tone="emerald">Letzter Kauf</Pill>. Ein Klick lädt Stückzahl, Kaufpreis und den <strong>historischen Kauf-Wechselkurs</strong> dieser Tranche. Über <Pill tone="blue">Position & Käufe bearbeiten</Pill> ganz unten im Menü kannst du Käufe direkt anpassen.
                            </>,
                            <>
                                <strong>Ziel-Verkaufskurs & Zielrendite:</strong> Wähle eine feste Netto-Zielrendite <Pill tone="emerald">15 % · 20 % · 25 % · 30 %</Pill>, tippe direkt einen eigenen Ziel-Verkaufskurs ein oder lade per Klick <Pill tone="emerald">Aktuell</Pill> bzw. dein hinterlegtes <Pill tone="amber">Limit</Pill>.
                            </>,
                            <>
                                <strong>Ehrliche Ergebnis-Anzeige:</strong> Bei negativem Ergebnis steht klar <Pill tone="rose">Verlust</Pill> statt Reingewinn. Die Zeile <Pill tone="blue">Im Gewinn ab</Pill> nennt den exakten Break-Even-Kurs, ab dem Gebühren und Wechselkurs gedeckt sind – ein Klick lädt diesen Kurs direkt. Solange du im Minus bist, zeigt <Pill tone="amber">Noch bis Plus</Pill> den fehlenden Kursanstieg in Währung und Prozent.
                            </>,
                            <>
                                <Pill tone="emerald">Dividende</Pill> rechnet die Netto-Dividende nach Quellensteuer ein – wahlweise realistisch <Pill tone="emerald">Seit Kauf</Pill> auf den Tag genau ab dem gewählten Kaufdatum oder als Projektion über <Pill>1J · 2J · 3J · 4J · 5J</Pill>. Bei aktiver Dividende heisst die Gesamtsumme klar <Pill>Netto inkl. Div.</Pill>.
                            </>
                        ]}
                    />
                </GuideCard>
            )
        },
        {
            id: 'share',
            term: '3. Aktien Rechner · Kauf, Zukauf, Verkauf & Teilverkauf',
            text: (
                <GuideCard accent="border-l-emerald-500 dark:border-l-emerald-400">
                    <BulletList
                        items={[
                            <>
                                <strong>Aktions-Leiste direkt unter dem Titel:</strong> Wähle zuerst <Pill tone="emerald">Kauf</Pill>, <Pill tone="emerald">Zukauf</Pill>, <Pill tone="rose">Verkauf</Pill> oder <Pill tone="amber">Teilverkauf</Pill>. Nicht zutreffende Optionen bleiben als gedimmter Platzhalter stehen – bei Bestands-Titeln sind Zukauf, Verkauf und Teilverkauf aktiv, bei Watchlist-Titeln der Neukauf.
                            </>,
                            <>
                                <strong>Farbcodierte Kurs-Chips:</strong> Oben neben dem Titel lädst du per Klick den aktuellen <Pill tone="emerald">Kurs</Pill> in Grün oder die gespeicherten Kauflimits <Pill tone="blue">A</Pill>, <Pill tone="purple">B</Pill>, <Pill tone="amber">C</Pill>, <Pill tone="blue">FW</Pill> und <Pill tone="rose">M</Pill>. Das Kursfeld übernimmt direkt die passende Farbe – genauso wie im Gewinn Rechner links.
                            </>,
                            <>
                                <strong>Klares 2×2-Raster:</strong> Oben stehen Stückzahl <Pill>Ganz / Krypto</Pill> und <Pill>Restbestand</Pill> bzw. <Pill>Restbetrag</Pill> nebeneinander; darunter Kurs und Brutto-Betrag mit Währungsumschalter <Pill tone="blue">USD / CHF</Pill> bzw. <Pill tone="blue">GBP / CHF</Pill>. Du kannst entweder den Betrag oder direkt die Stückzahl eintippen – das andere Feld rechnet sofort mit.
                            </>,
                            <>
                                <strong>Sofortige Gebühren- & Netto-Abrechnung:</strong> Direkt unter dem Raster siehst du <Pill>Brutto Erlös</Pill>, <Pill tone="rose">Verkaufsgebühren</Pill> und <Pill tone="emerald">Netto Erlös</Pill> bzw. bei Kauf und Zukauf <Pill>Kaufvolumen</Pill>, <Pill tone="rose">Kaufgebühren</Pill> und <Pill>Total inkl. Gebühren</Pill> – auf den Rappen identisch zum Gewinn Rechner.
                            </>,
                            <>
                                <strong>Direkte Übergabe:</strong> <Pill tone="blue">← Verkaufsziel</Pill> übernimmt die Eingaben nach links; unten öffnen <Pill tone="emerald">Kauf-Sim.</Pill> / <Pill tone="amber">Teilverkauf-Sim.</Pill> / <Pill tone="rose">Verkauf-Sim.</Pill> direkt den Simulator unter Kauf / Verkauf, und <Pill tone="blue">Ins Auftragsbuch</Pill> speichert Limit-Orders samt Tranche und Gültigkeitsdatum.
                            </>
                        ]}
                    />
                </GuideCard>
            )
        },
        {
            id: 'interest',
            term: '4. Zinssatz Rechner · Zinssatz, Kapital & Ertrag',
            text: (
                <GuideCard accent="border-l-sky-500 dark:border-l-sky-400">
                    <BulletList
                        items={[
                            <>
                                <strong>Drei Berechnungsrichtungen:</strong> <Pill>Zinssatz</Pill> ermittelt die Rendite in Prozent aus Kapital und Ertrag, <Pill>Kapital</Pill> berechnet den nötigen Einsatz für einen Wunschertrag und <Pill>Ertrag</Pill> zeigt den erwarteten Zins- oder Dividendenertrag.
                            </>,
                            <>
                                <strong>Gekoppelter Zeitraum bei Bestands-Titeln:</strong> Ist eine Aktie oder ein ETF aus deinem Bestand geladen, erscheint über dem Ergebnis die gekoppelte Leiste <Pill tone="emerald">Seit Kauf · 1J · 2J · 3J · 4J · 5J</Pill>. Sie berechnet den Ertrag über die gewählte Haltedauer und zeigt darunter immer zusätzlich den Jahreswert in <Pill>CHF / Jahr</Pill>.
                            </>,
                            <>
                                <strong>Thesaurierende ETFs wie VWRA.L:</strong> Erträge werden direkt im ETF-Kurs wiederangelegt statt ausgeschüttet. Deshalb gibt es im Gewinn Rechner keinen Dividenden-Zuschlag, und im Zinssatz Rechner erscheint das Kapital mit dem Hinweis <Pill tone="purple">Thesaurierend · 0 % Ausschüttung</Pill> – du kannst dort aber jederzeit manuell z. B. <Pill>7 %</Pill> erwartetes Jahreswachstum eintippen und über <Pill>1J – 5J</Pill> hochrechnen.
                            </>,
                            <>
                                <strong>Ohne Bestands-Titel klassisch:</strong> Bei freien Beträgen, Festgeld oder Bankkonten bleibt die Zeitraum-Leiste ausgeblendet und es wird der normale jährliche Ertrag berechnet. Über <Pill>CHF · USD · EUR · GBP</Pill> kannst du jederzeit die Anzeige-Währung umschalten.
                            </>
                        ]}
                    />
                </GuideCard>
            )
        },
        {
            id: 'fees-fx',
            term: '5. Gebühren, Stempelsteuer & Wechselkurs-Effekt',
            text: (
                <GuideCard accent="border-l-amber-500 dark:border-l-amber-400">
                    <BulletList
                        items={[
                            <>
                                <strong>Automatischer Broker-Tarif je Position:</strong> Beide Rechner lesen automatisch den hinterlegten Broker deiner Position aus – zum Beispiel <Pill>Raiffeisen</Pill> mit <Pill>0.50 %</Pill> an der SIX Schweiz bzw. <Pill>0.75 %</Pill> an Auslandsbörsen und Minimum <Pill>40 CHF</Pill>, <Pill>Cash</Pill> mit <Pill>Fix 29 CHF</Pill>, <Pill>Bank Cler</Pill> mit <Pill>Fix 30 CHF</Pill> sowie <Pill>IBKR</Pill>, <Pill>DEGIRO</Pill> oder <Pill>Swissquote</Pill>. Der aktive Broker steht direkt in der Gebühren-Zeile.
                            </>,
                            <>
                                <strong>Stempelsteuer nach ISIN statt nur Währung:</strong> Schweizer und Liechtensteiner Titel <Pill>CH / LI</Pill> rechnen mit <Pill>0.075 %</Pill>. Ausländische ISINs wie irische UCITS-ETFs <Pill>IE</Pill> rechnen mit <Pill>0.15 %</Pill> – auch wenn sie an der SIX in CHF oder in London in USD gehandelt werden. Nur echte britische Aktien mit ISIN <Pill>GB</Pill> zahlen <Pill>0.65 %</Pill> aus UK Stamp Duty plus Schweizer Stempel. Bei ausländischen Brokern wie IBKR oder DEGIRO fällt keine Schweizer Stempelsteuer an.
                            </>,
                            <>
                                <strong>Wechselkurs & Bank-FX-Marge:</strong> Bei Fremdwährungs-Titeln zeigt die Zeile <Pill>FX</Pill> direkt den Unterschied zwischen Kauf-Wechselkurs und heutigem Verkaufs-Wechselkurs nach Abzug der Broker-FX-Marge – zum Beispiel <Pill>Raiffeisen 2.0 %</Pill> oder <Pill>Cash 0.95 %</Pill>. So siehst du sofort, warum ein leicht höherer Aktienkurs nach Gebühren und Wechselkurs trotzdem noch im Minus liegen kann.
                            </>
                        ]}
                    />
                </GuideCard>
            )
        },
        {
            id: 'compound-fx',
            term: '6. Zinseszins Rechner & Wechselkurs-Chart',
            text: (
                <GuideCard accent="border-l-purple-500 dark:border-l-purple-400">
                    <BulletList
                        items={[
                            <>
                                <strong>Zinseszins Rechner ganz oben:</strong> Simuliert langfristiges Vermögens- und Dividendenwachstum für einzelne Titel, Depot-Gruppen oder eine freie Multi-Auswahl inklusive Sparrate, Reinvestition, Rücksetzer-Szenario und einklappbarem Verlauf-Chart sowie Jahrestabelle.
                            </>,
                            <>
                                <strong>Wechselkurs-Feld ganz unten · gekoppelt mit Kauf-FX:</strong> Lässt sich über die Kopfzeile oder <Pill>Einklappen / Anzeigen</Pill> zuklappen. Bei aktivem <Pill tone="blue">Gekoppelt</Pill> schaltet es beim Laden eines Fremdwährungs-Titels automatisch auf das passende Paar wie <Pill>EUR / CHF</Pill>, <Pill>USD / CHF</Pill> oder <Pill>GBP / CHF</Pill>, füllt den Einstand ein und zeigt direkt in der Kopfzeile – auch eingeklappt – den reinen Währungseffekt seit Kauf in Prozent und CHF sowie im Chart die gestrichelte Kauf-FX-Linie.
                            </>,
                            <>
                                <strong>Präzise FX-Zeiträume & Übergabe:</strong> Der Chart unterstützt jetzt <Pill>1T</Pill> mit 5-Minuten-Intraday-Daten und <Pill>1W</Pill> mit stündlicher Auflösung sowie 4 Nachkommastellen auf der Y-Achse. Über <Pill tone="emerald">Als Kaufbudget ↑</Pill> übernimmst du den umgerechneten Betrag mit einem Klick direkt nach oben in den Aktien Rechner.
                            </>
                        ]}
                    />
                </GuideCard>
            )
        },
        {
            id: 'examples',
            term: '7. Drei schnelle Praxis-Beispiele',
            text: (
                <GuideCard accent="border-l-rose-500 dark:border-l-rose-400">
                    <BulletList
                        items={[
                            <>
                                <strong>Letzten Einzelkauf auf echten Gewinn prüfen:</strong> Titel laden → im Gewinn Rechner auf <Pill tone="blue">Käufe · N</Pill> klicken → <Pill tone="emerald">Letzter Kauf</Pill> wählen → <Pill tone="emerald">Aktuell</Pill> oder deinen Wunsch-Verkaufskurs eintippen → sofort siehst du <Pill>FX</Pill>, <Pill>Gebühren Total</Pill>, <Pill tone="emerald">Div. seit Kauf</Pill>, <Pill>Reingewinn / Verlust</Pill> und <Pill tone="blue">Im Gewinn ab</Pill>.
                            </>,
                            <>
                                <strong>Zukauf mit Limit planen:</strong> Im Aktien Rechner rechts <Pill tone="emerald">Zukauf</Pill> wählen → Limit <Pill tone="blue">A</Pill> oder <Pill tone="purple">B</Pill> anklicken → Budget oder Stückzahl eingeben → links im Gewinn Rechner erscheinen sofort der nötige Ziel-Verkaufskurs für deine Wunschrendite und der neue Mischkurs <Pill tone="emerald">Neuer Bestand · Ø Kurs</Pill>.
                            </>,
                            <>
                                <strong>Teilverkauf direkt als Auftrag speichern:</strong> Rechts <Pill tone="amber">Teilverkauf</Pill> wählen → Stückzahl oder gewünschter Brutto-Erlös eintippen → <Pill>Restbestand</Pill> und <Pill tone="emerald">Netto Erlös</Pill> prüfen → mit <Pill tone="blue">Ins Auftragsbuch</Pill> oder <Pill tone="amber">Teilverkauf-Sim. →</Pill> direkt weiterführen.
                            </>
                        ]}
                    />
                </GuideCard>
            )
        }
    ];

    return (
        <InfoHelp
            title="Finanz Rechner · Anleitung"
            items={items}
            buttonClassName="h-8 px-3 py-0 inline-flex items-center justify-center leading-normal gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700/80 bg-background hover:bg-muted text-foreground text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            trigger={
                <>
                    <BookOpen className="size-3.5 shrink-0 text-blue-500 dark:text-blue-400" />
                    <span>Anleitung</span>
                </>
            }
            header={(scrollToItem) => (
                <div className="rounded-xl border border-slate-300 dark:border-slate-700/80 bg-slate-100/80 dark:bg-slate-900/70 p-3 space-y-2.5">
                    <p className="text-[13px] leading-relaxed text-foreground">
                        Alle Rechner auf dieser Seite greifen nahtlos ineinander – vom Zinseszins über Einzelkäufe, Zukäufe, Teilverkäufe und reale Broker-Gebühren bis zum Intraday-Wechselkurs. Klicke auf ein Thema für den direkten Sprung:
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5">
                        {JUMP_LINKS.map((link) => (
                            <button
                                key={link.id}
                                type="button"
                                onClick={() => scrollToItem(link.id)}
                                className="h-7 px-2.5 py-0 inline-flex items-center justify-center leading-normal rounded-lg border border-slate-300 dark:border-slate-600/80 bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 text-foreground text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                            >
                                {link.label}
                            </button>
                        ))}
                    </div>
                </div>
            )}
            footer={
                <div className="rounded-xl border border-slate-300 dark:border-slate-700/80 bg-slate-100/70 dark:bg-slate-900/60 px-3.5 py-2.5 text-xs text-foreground/90 leading-relaxed">
                    Tipp: Du kannst dieses Fenster an der oberen Leiste mit der Maus zur Seite ziehen oder auf <strong className="text-foreground">Schmal</strong> stellen, um parallel direkt in den Rechnern zu testen.
                </div>
            }
        />
    );
}
