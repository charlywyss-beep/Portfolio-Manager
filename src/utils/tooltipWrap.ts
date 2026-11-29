/**
 * Balanced German-friendly word wrapping for native browser `title` tooltips.
 * Keeps short or already-wrapped multi-line tooltips untouched, and wraps
 * long single lines cleanly without awkward orphan words.
 */
export function wrapTooltipText(text: string, maxLineLen = 48): string {
    if (!text) return text;
    const paragraphs = text.split('\n');
    const tolerance = maxLineLen + 4;

    if (paragraphs.every(p => p.trimEnd().length <= tolerance)) {
        return text;
    }

    return paragraphs
        .map(paragraph => wrapParagraphBalanced(paragraph.trim(), maxLineLen))
        .join('\n');
}

function wrapParagraphBalanced(paragraph: string, maxLineLen: number): string {
    if (paragraph.length <= maxLineLen + 4) return paragraph;

    const words = paragraph.split(/\s+/).filter(Boolean);
    const n = words.length;
    if (n <= 1) return paragraph;

    const targetLines = Math.max(2, Math.ceil(paragraph.length / maxLineLen));
    const idealLen = Math.min(maxLineLen, paragraph.length / targetLines);

    // Precompute cumulative character lengths (including single spaces between words)
    const dp = new Array<number>(n + 1).fill(Infinity);
    const nextBreak = new Array<number>(n + 1).fill(n);
    dp[n] = 0;

    for (let i = n - 1; i >= 0; i--) {
        let lineLen = 0;
        for (let j = i + 1; j <= n; j++) {
            lineLen += (j === i + 1 ? 0 : 1) + words[j - 1].length;
            if (j > i + 1 && lineLen > maxLineLen) break;

            const isLastLine = j === n;
            const diff = lineLen - idealLen;
            let cost = diff * diff + 90;

            // Strongly discourage tiny 1-2 word orphan lines (especially on the final line)
            if (lineLen < 14 && n > 2) {
                cost += isLastLine ? 220 : 140;
            }

            // Prefer natural German reading breaks at punctuation or separators
            if (!isLastLine) {
                const lastWord = words[j - 1];
                const nextWord = words[j];
                if (/[:.!?;)]$/.test(lastWord)) {
                    cost -= 45;
                } else if (/,$/.test(lastWord)) {
                    cost -= 20;
                }
                if (/^[–—•·|(]/.test(nextWord)) {
                    cost -= 50;
                }
            }

            const totalCost = cost + dp[j];
            if (totalCost < dp[i]) {
                dp[i] = totalCost;
                nextBreak[i] = j;
            }
        }
    }

    const lines: string[] = [];
    let idx = 0;
    while (idx < n) {
        const end = nextBreak[idx] > idx ? nextBreak[idx] : idx + 1;
        lines.push(words.slice(idx, end).join(' '));
        idx = end;
    }

    return lines.join('\n');
}
