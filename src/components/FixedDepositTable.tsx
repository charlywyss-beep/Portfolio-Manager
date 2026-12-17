import { Landmark, Plus, Edit, Trash2 } from 'lucide-react';
import { usePortfolio } from '../context/PortfolioContext';
import { useCurrencyFormatter } from '../utils/currency';
import { cn } from '../utils';
import { Logo } from './Logo';
import { ConfirmModal } from './ConfirmModal';
import { useState } from 'react';

interface FixedDepositTableProps {
    searchTerm: string;
    setIsAddFixedDepositModalOpen: (open: boolean) => void;
    setEditingFixedDeposit: (deposit: any) => void;
}

export function FixedDepositTable({ searchTerm, setIsAddFixedDepositModalOpen, setEditingFixedDeposit }: FixedDepositTableProps) {
    const { fixedDeposits, deleteFixedDeposit } = usePortfolio();
    const { formatCurrency } = useCurrencyFormatter();
    const [confirmDelete, setConfirmDelete] = useState<{ isOpen: boolean, fdId: string | null, name: string }>({ isOpen: false, fdId: null, name: '' });

    const filteredFixedDeposits = fixedDeposits?.filter(fd =>
        fd.accountType !== 'vorsorge' && (
            fd.bankName.toLowerCase().includes(searchTerm.toLowerCase()) ||
            (fd.notes && fd.notes.toLowerCase().includes(searchTerm.toLowerCase()))
        )) || [];

    return (
        <div className="flex-1 min-h-0 flex flex-col space-y-3 overflow-hidden">
            <div className="flex items-center gap-2 shrink-0">
                <Landmark className="size-6 text-primary" />
                <h2 className="text-xl font-bold tracking-tight">Bankguthaben</h2>
                <span className="text-sm font-mono bg-muted px-2 py-0.5 rounded-full text-muted-foreground">{filteredFixedDeposits.length} Konten</span>
                <button
                    onClick={() => setIsAddFixedDepositModalOpen(true)}
                    className="ml-auto flex items-center gap-1 text-xs bg-primary/10 hover:bg-primary/20 text-primary px-2 py-1 rounded transition-colors"
                >
                    <Plus className="size-3" />
                    <span>Konto hinzufügen</span>
                </button>
            </div>
            <div className="flex-1 min-h-0 flex flex-col rounded-xl border border-border bg-card shadow-sm overflow-hidden">
                <div className="overflow-y-auto overflow-x-hidden xl:overflow-x-auto overscroll-x-none touch-pan-y flex-1 min-h-0 p-0 w-full snap-y snap-mandatory scroll-pt-[48px] md:snap-none md:scroll-pt-0">
                    <table className="w-full max-w-full text-sm text-left border-collapse table-fixed xl:table-auto">
                        <thead className="text-muted-foreground text-xs uppercase tracking-wider font-semibold">
                            <tr className="border-b border-border bg-muted/20">
                                <th className="px-3 xl:px-4 py-3 sticky top-0 left-0 z-40 bg-card shadow-[5px_0_5px_-5px_rgba(0,0,0,0.1)] lg:w-[220px] xl:w-[250px] align-middle">Bank / Institut</th>
                                <th className="hidden lg:table-cell px-4 py-3 sticky top-0 z-30 bg-card lg:w-[130px] xl:w-[150px] align-middle">Konto-Typ</th>
                                <th className="px-3 xl:px-4 py-3 sticky top-0 z-30 bg-card text-right whitespace-nowrap w-[120px] xl:w-auto align-middle">Betrag</th>
                                <th className="px-3 xl:px-4 py-3 sticky top-0 z-30 bg-card text-right w-[92px] xl:w-auto align-middle">Zins p.a.</th>
                                <th className="px-3 xl:px-4 py-3 sticky top-0 z-30 bg-card text-right whitespace-nowrap w-[130px] xl:w-auto align-middle">Jährlicher Ertrag</th>
                                <th className="px-1 py-3 sticky top-0 md:sticky md:-right-px text-center bg-card z-30 md:z-40 w-[64px] min-w-[64px] max-w-[64px] md:shadow-[-5px_0_5px_-5px_rgba(0,0,0,0.1)] align-middle">Aktion</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                            {filteredFixedDeposits.map((fd) => {
                                const interestAmount = fd.amount * (fd.interestRate / 100);

                                // Calculate Annual Fee
                                let annualFee = 0;
                                if (fd.monthlyFee && fd.monthlyFee > 0) {
                                    if (fd.feeFrequency === 'annually') annualFee = fd.monthlyFee;
                                    else if (fd.feeFrequency === 'quarterly') annualFee = fd.monthlyFee * 4;
                                    else annualFee = fd.monthlyFee * 12; // Default to monthly
                                }

                                const netAnnualReturn = interestAmount - annualFee;
                                const isNegative = netAnnualReturn < 0;

                                return (
                                    <tr key={fd.id} className="border-b border-border/50 hover:bg-muted/30 transition-colors group snap-start snap-always h-[60px] md:h-auto">
                                        <td className="px-4 py-3 font-medium sticky left-0 z-10 group-hover:bg-muted/30 transition-colors shadow-[5px_0_5px_-5px_rgba(0,0,0,0.1)] h-[60px] md:h-auto align-middle">
                                            <div className="absolute inset-0 bg-card -z-10" />
                                            <div className="relative flex items-center gap-3">
                                                <Logo
                                                    url={fd.logoUrl}
                                                    alt={fd.bankName}
                                                    fallback={fd.bankName.slice(0, 2).toUpperCase()}
                                                    size="size-8 md:size-10 [@media(max-height:520px)]:size-8"
                                                />
                                                <div className="flex flex-col">
                                                    <span className="text-sm font-semibold whitespace-pre-line">{fd.bankName}</span>
                                                    {fd.iban && <span className="text-xs font-mono text-muted-foreground hidden lg:block">{fd.iban}</span>}
                                                    {fd.notes && <span className="text-xs text-muted-foreground italic mt-0.5">{fd.notes}</span>}
                                                </div>
                                            </div>
                                        </td>
                                        <td className="hidden lg:table-cell px-4 py-3">
                                            <span className={cn(
                                                "px-2 py-0.5 rounded-md text-xs font-medium border",
                                                fd.accountType === 'sparkonto'
                                                    ? "bg-blue-100 text-blue-900 border-blue-300 dark:bg-blue-900/20 dark:text-blue-400 dark:border-blue-900/50"
                                                    : "bg-gray-50 text-gray-700 border-gray-200 dark:bg-gray-800 dark:text-gray-400 dark:border-gray-700"
                                            )}>
                                                {fd.accountType === 'sparkonto' ? 'Sparkonto' : 'Privatkonto'}
                                            </span>
                                        </td>
                                        <td className="px-4 py-3 text-right font-medium text-foreground whitespace-nowrap">
                                            {formatCurrency(fd.amount, fd.currency)}
                                        </td>
                                        <td className="px-4 py-3 text-right">
                                            <span className={cn(
                                                "px-2 py-0.5 rounded-full text-xs font-medium border",
                                                fd.interestRate > 0
                                                    ? "bg-green-100 text-green-700 border-green-200 dark:bg-green-900/30 dark:text-green-400 dark:border-green-900/50"
                                                    : "bg-gray-100 text-gray-500 border-gray-200 dark:bg-gray-800 dark:text-gray-500 dark:border-gray-700"
                                            )}>
                                                {fd.interestRate.toFixed(2)}%
                                            </span>
                                        </td>
                                        <td className={cn(
                                            "px-4 py-3 text-right font-medium whitespace-nowrap",
                                            isNegative ? "text-red-600 dark:text-red-400" : "text-green-600 dark:text-green-400"
                                        )}>    {isNegative ? '-' : '+'}CHF {Math.abs(netAnnualReturn).toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                        </td>
                                        <td className="px-1 py-3 w-[60px] min-w-[60px] max-w-[60px] md:sticky md:-right-px z-10 md:z-20 group-hover:bg-muted/30 transition-colors md:shadow-[-5px_0_5px_-5px_rgba(0,0,0,0.1)]">
                                            <div className="absolute inset-0 bg-card -z-10" />
                                            <div className="relative flex items-center justify-center gap-1">
                                                <button
                                                    onClick={() => {
                                                        setEditingFixedDeposit(fd);
                                                        setIsAddFixedDepositModalOpen(true);
                                                    }}
                                                    className="p-1 hover:bg-muted rounded text-primary transition-colors"
                                                    title="Bearbeiten"
                                                >
                                                    <Edit className="size-3.5" />
                                                </button>
                                                <button
                                                    onClick={() => {
                                                        setConfirmDelete({ isOpen: true, fdId: fd.id, name: fd.bankName });
                                                    }}
                                                    className="text-muted-foreground hover:text-red-600 p-2 rounded-md hover:bg-red-50 dark:hover:bg-red-950/20 transition-colors"
                                                    title="Löschen"
                                                >
                                                    <Trash2 className="size-4" />
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                )
                            })}
                            {filteredFixedDeposits.length === 0 && (
                                <tr>
                                    <td colSpan={6} className="px-4 py-12 text-center text-muted-foreground">
                                        {searchTerm ? 'Keine Konten gefunden.' : 'Noch keine Bankguthaben erfasst.'}
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
            <ConfirmModal
                isOpen={confirmDelete.isOpen}
                onClose={() => setConfirmDelete({ isOpen: false, fdId: null, name: '' })}
                onConfirm={() => {
                    if (confirmDelete.fdId) {
                        deleteFixedDeposit(confirmDelete.fdId);
                    }
                }}
                title="Konto löschen"
                message={`Möchten Sie das Konto bei "${confirmDelete.name}" wirklich löschen?`}
            />
        </div>
    );
}
