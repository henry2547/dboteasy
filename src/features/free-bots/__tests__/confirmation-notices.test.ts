/**
 * The Free Bots library announces every bot whose entry conditions the live digits meet, so the
 * journal can ask the user for the confirmation that starts it. Every bot now enters on the hottest
 * losing digit, so these tests pin that one rule across the library: the newest tick must end in the
 * losing digit with the highest share while the losing digits stay at or below 10.3%.
 */

import { CONFIRMATION_MIN_TICKS, collectConfirmationNotices } from '../confirmation-notices';

/** `counts[digit]` copies of each digit, then `newest` appended in order. */
function sample(counts: number[], newest: number[] = []): number[] {
    const digits: number[] = [];
    counts.forEach((count, digit) => {
        for (let i = 0; i < count; i += 1) digits.push(digit);
    });
    return [...digits, ...newest];
}

const ids = (digits: number[]): string[] =>
    collectConfirmationNotices(digits, 'Volatility 100 Index').map(notice => notice.templateId);

describe('collectConfirmationNotices', () => {
    it('stays silent below the minimum sample', () => {
        const digits = sample([2, 2, 2, 2, 2, 2, 2, 2, 2, 2]);
        expect(digits.length).toBeLessThan(CONFIRMATION_MIN_TICKS);
        expect(collectConfirmationNotices(digits, 'Volatility 100 Index')).toEqual([]);
    });

    it('announces both Over 1 bots when the newest digit is the hottest of the cold 0/1 pair', () => {
        // 0 and 1 stay at 2% each, and the newest tick is 0 — the hotter of the two.
        const digits = sample([2, 2, 12, 12, 12, 12, 12, 12, 12, 12], [0]);
        const found = ids(digits);

        expect(found).toContain('over1_hottest_entry');
        expect(found).toContain('over1_parity_recovery');
        expect(found).not.toContain('under8_hottest_entry');
    });

    it('announces the Under 8 bots when the newest digit is the hottest of the cold 8/9 pair', () => {
        const digits = sample([13, 13, 12, 12, 13, 13, 12, 12, 0, 0], [9]);
        const found = ids(digits);

        expect(found).toContain('under8_hottest_entry');
        expect(found).toContain('under8_parity_recovery');
        expect(found).not.toContain('over1_hottest_entry');
    });

    it('stays silent when a losing digit is above the ceiling', () => {
        // 0 and 1 both sit above 10.3%, so no Over 1 bot may be announced.
        const digits = sample([13, 13, 12, 12, 12, 12, 12, 12, 13, 13], [0]);
        expect(ids(digits)).not.toContain('over1_hottest_entry');
    });

    it('stays silent when the newest digit is not the hottest losing digit', () => {
        // 0 is hotter than 1, but the newest tick ended in 1.
        const digits = sample([4, 2, 12, 12, 12, 12, 12, 12, 12, 12], [1]);
        expect(ids(digits)).not.toContain('over1_hottest_entry');
    });

    it('names the bot, its number and the reading in the message', () => {
        const digits = sample([2, 2, 12, 12, 12, 12, 12, 12, 12, 12], [0]);
        const notice = collectConfirmationNotices(digits, 'Volatility 100 Index').find(
            item => item.templateId === 'over1_hottest_entry'
        );

        expect(notice?.botNumber).toBe(1);
        expect(notice?.name).toBe('Over 1 — Hottest Losing Digit');
        expect(notice?.message).toContain('Bot 1');
        expect(notice?.message).toContain('Volatility 100 Index');
        expect(notice?.message).toContain('10.3%');
        expect(notice?.message).toContain('press Run to confirm');
    });
});
