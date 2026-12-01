/**
 * "Confirmation needed" notices for the Free Bots library.
 *
 * While the library is open it reads the selected market's live digits and, the moment a bot's own
 * entry conditions are met, writes one line into the run panel's Journal — in its own colour — saying
 * the bot is ready and that starting it is the user's confirmation.
 *
 * Every bot now enters on the same rule: the newest digit is the losing-side digit with the highest
 * share, while all of that contract's losing digits stay at or below the share ceiling. The rule is
 * read from each template's own `entryHottestCold`, so a notice can never drift from the XML.
 *
 * This only reports readings of ticks already seen: nothing is loaded, bought or started here.
 */

import { isHottestColdEntry } from '@/external/bot-skeleton/services/tradeEngine/utils/digit-analysis';
import { FREE_BOT_TEMPLATES, type FreeBotId } from './templates';

/** The bots read the last 1000 ticks; the library watches the same window. */
export const CONFIRMATION_SAMPLE = 1000;
/** The bots' share ceiling, in percent — the ceiling their XML gates carry. */
export const CONFIRMATION_SHARE_CEILING = 10.3;
/** Below this many ticks a reading is not a setup yet. */
export const CONFIRMATION_MIN_TICKS = 30;

export interface ConfirmationNotice {
    templateId: FreeBotId;
    botNumber: number;
    name: string;
    message: string;
}

/**
 * One notice per bot whose entry conditions the newest ticks satisfy, in library order.
 *
 * Every Free Bots template now enters on the hottest losing digit, so one rule covers the library:
 * the newest tick ended in the losing digit with the highest share while every losing digit stays at
 * or below the ceiling. Returns an empty list below `CONFIRMATION_MIN_TICKS`.
 */
export function collectConfirmationNotices(digits: number[], marketName: string): ConfirmationNotice[] {
    if (digits.length < CONFIRMATION_MIN_TICKS) return [];

    return FREE_BOT_TEMPLATES.filter(template =>
        isHottestColdEntry(
            digits,
            template.entryHottestCold.digits,
            CONFIRMATION_SHARE_CEILING,
            CONFIRMATION_SAMPLE
        )
    ).map(template => {
        const botNumber = FREE_BOT_TEMPLATES.findIndex(item => item.id === template.id) + 1;
        const losingText = template.entryHottestCold.digits.join(' or ');
        return {
            templateId: template.id,
            botNumber,
            name: template.name,
            message: `Confirmation needed — Bot ${botNumber} (${template.name}) on ${marketName}: the newest digit is the hottest of ${losingText} — digits ${losingText} at or below ${CONFIRMATION_SHARE_CEILING}%. Load the bot and press Run to confirm.`,
        };
    });
}
