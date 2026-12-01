/**
 * The scanner decides which Free Bots a result may load. These tests pin the contract the "Load Bot"
 * buttons rely on: a row offers bot 5 (Over 1 and Even/Odd on recovery) when the scanned digits keep
 * 0 and 1 at or below 10.3%, bot 6 (Under 8 and Even/Odd on recovery) when they keep 8 and 9 at or
 * below, both when both rules hold, and the closest partial setup when neither does — never a silent
 * match.
 */

import { MIN_SETUP_SAMPLE, matchFreeBotSetup, matchFreeBotSetups } from '../scanner-match';

/** `counts[digit]` copies of each digit, so a sample can be built exactly. */
function sample(counts: number[]): number[] {
    const digits: number[] = [];
    counts.forEach((count, digit) => {
        for (let i = 0; i < count; i += 1) digits.push(digit);
    });
    return digits;
}

describe('matchFreeBotSetups', () => {
    it('returns nothing below the minimum sample', () => {
        const digits = sample([2, 2, 2, 2, 2, 2, 2, 2, 2, 2]);
        expect(digits.length).toBeLessThan(MIN_SETUP_SAMPLE);
        expect(matchFreeBotSetups(digits)).toEqual([]);
        expect(matchFreeBotSetup(digits)).toBeNull();
    });

    it('offers bot 5 when digits 0 and 1 are both at or below 10.3%', () => {
        // 100 ticks: 0 and 1 at two ticks each (2%), the rest spread over 2–9.
        const digits = sample([2, 2, 12, 12, 12, 12, 12, 12, 12, 12]);
        const setups = matchFreeBotSetups(digits);

        expect(setups).toHaveLength(1);
        const [setup] = setups;
        expect(setup.templateId).toBe('over1_parity_recovery');
        expect(setup.botNumber).toBe(5);
        expect(setup.strategy).toBe('over1');
        expect(setup.contractType).toBe('DIGITOVER');
        expect(setup.prediction).toBe(1);
        expect(setup.ready).toBe(true);
        expect(setup.conditions.filter(condition => condition.passed)).toHaveLength(2);
        expect(setup.evidence.map(item => item.digit)).toEqual([0, 1]);
    });

    it('offers bot 6 when digits 8 and 9 are both at or below 10.3%', () => {
        // 8 and 9 suppressed, 0–7 carry the rest; 0 and 1 are far above 10% so Over 1 does not hold.
        const digits = sample([13, 13, 12, 12, 13, 13, 12, 12, 0, 0]);
        const setups = matchFreeBotSetups(digits);

        expect(setups).toHaveLength(1);
        const [setup] = setups;
        expect(setup.templateId).toBe('under8_parity_recovery');
        expect(setup.botNumber).toBe(6);
        expect(setup.strategy).toBe('under8');
        expect(setup.contractType).toBe('DIGITUNDER');
        expect(setup.prediction).toBe(8);
        expect(setup.ready).toBe(true);
        expect(setup.evidence.map(item => item.digit)).toEqual([8, 9]);
    });

    it('offers both bots when both losing pairs are cold', () => {
        // Digits 0, 1, 8 and 9 at one tick each; 2–7 carry the rest.
        const digits = sample([1, 1, 16, 16, 16, 16, 16, 16, 1, 1]);
        const setups = matchFreeBotSetups(digits);

        expect(setups.map(setup => setup.botNumber).sort()).toEqual([5, 6]);
        expect(setups.every(setup => setup.ready)).toBe(true);
    });

    it('offers bot 5 at exactly 10.3% on both losing digits', () => {
        // 0 and 1 take 103 of 1000 ticks each (10.3%), while 8 and 9 sit at 11% each.
        const digits = sample([103, 103, 96, 96, 96, 95, 95, 96, 110, 110]);
        const setups = matchFreeBotSetups(digits);

        expect(setups).toHaveLength(1);
        expect(setups[0].templateId).toBe('over1_parity_recovery');
        expect(setups[0].ready).toBe(true);
    });

    it('reports a partial setup instead of a match when neither rule holds', () => {
        // Every digit above 10.3% on the two losing pairs: 0/1 and 8/9 at 13%.
        const digits = sample([13, 13, 12, 12, 12, 12, 12, 12, 13, 13]);
        const setups = matchFreeBotSetups(digits);

        expect(setups).toHaveLength(1);
        expect(setups[0].ready).toBe(false);
        expect(setups[0].conditions.every(condition => typeof condition.passed === 'boolean')).toBe(true);
        expect(setups[0].reason).toMatch(/conditions passed/);
    });

    it('arms a bot when the newest digit is the hottest losing digit', () => {
        const digits = sample([3, 2, 12, 12, 12, 12, 12, 12, 12, 12]);
        // 0 is the hottest of the cold 0/1 pair, and it is the newest tick.
        digits[digits.length - 1] = 0;

        const [setup] = matchFreeBotSetups(digits);
        expect(setup.strategy).toBe('over1');
        expect(setup.ready).toBe(true);
        expect(setup.armed).toBe(true);
        expect(setup.latestDigit).toBe(0);
    });

    it('does not arm a bot when a colder losing digit is the newest tick', () => {
        const digits = sample([4, 2, 12, 12, 12, 12, 12, 12, 12, 12]);
        // Digit 0 is the hottest losing digit, but the newest tick ended in 1.
        digits[digits.length - 1] = 1;

        const [setup] = matchFreeBotSetups(digits);
        expect(setup.ready).toBe(true);
        expect(setup.armed).toBe(false);
        expect(setup.latestDigit).toBe(1);
    });
});
