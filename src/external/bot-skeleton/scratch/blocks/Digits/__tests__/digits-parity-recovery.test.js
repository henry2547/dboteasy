/**
 * The two-leg recovery block drives the engine's contract-family switch and its parity-reversal
 * entry.
 *
 * Its first leg buys an Over/Under contract from a bot whose trade definition is Even/Odd, so the
 * barrier has to travel with the purchase — otherwise the engine has a contract type but no barrier
 * and Deriv rejects the buy. Its entry is the hottest losing digit of the contract, all of the
 * losing digits at or below the share ceiling. Its second leg reads the reversal of the newest
 * digits on every pass of the trade loop and buys through the same purchase path. These tests pin
 * the generated call, not the trade itself (Run is login-gated).
 */
const loadGenerator = () => {
    window.Blockly = {
        Blocks: {},
        JavaScript: { javascriptGenerator: { forBlock: {} } },
    };
    jest.isolateModules(() => {
        require('../digits_parity_recovery');
    });
    return window.Blockly.JavaScript.javascriptGenerator.forBlock.digits_parity_recovery;
};

const blockWith = fields => ({
    getFieldValue: name => fields[name],
});

const fields = { PRIMARY: 'over_1', PARITY: 'both', RUN: 2, PERCENT: 10.3, SAMPLE: 1000 };

describe('parity recovery block generation', () => {
    const generate = loadGenerator();

    it.each([
        ['over_1', 'DIGITOVER', 1, [0, 1]],
        ['over_2', 'DIGITOVER', 2, [0, 1, 2]],
        ['under_7', 'DIGITUNDER', 7, [7, 8, 9]],
        ['under_8', 'DIGITUNDER', 8, [8, 9]],
    ])('buys the %s leg with its own barrier on the hottest losing digit', (primary, contract, barrier, digits) => {
        const code = generate(blockWith({ ...fields, PRIMARY: primary }));
        expect(code).toContain(`Bot.purchase('${contract}', { barrier: ${barrier} })`);
        expect(code).toContain(`Bot.isHottestColdEntry([${digits.join(', ')}], 10.3, 1000)`);
    });

    it('never doubles an open contract and recovers only after a loss', () => {
        const code = generate(blockWith(fields));
        expect(code).toContain('Bot.sessionHasOpenContract()');
        // The engine reports `win` / `loss`; a comparison against anything else never fires.
        expect(code).toContain("Bot.sessionLastResult() === 'loss'");
    });

    it('reads the reversal of the newest digits and buys that parity', () => {
        const code = generate(blockWith({ ...fields, RUN: 3, PARITY: 'odd' }));
        expect(code).toContain("Bot.eoParityReversal(3, 'odd') === 'ODD'");
        expect(code).toContain("Bot.eoParityReversal(3, 'odd') === 'EVEN'");
        // The recovery buys are marked as their own entry, so a single-mode entry never holds them.
        expect(code).toContain("Bot.purchase('DIGITODD', { recovery: true })");
        expect(code).toContain("Bot.purchase('DIGITEVEN', { recovery: true })");
        // The recovery trades the market it is already on: no scan, no async preparation.
        expect(code).not.toContain('marketScanBestParity');
        expect(code).not.toContain('eoRecoveryPrepare');
    });

    it('refuses an unusable run length or window', () => {
        expect(() => generate(blockWith({ ...fields, RUN: 1 }))).toThrow();
        expect(() => generate(blockWith({ ...fields, RUN: 101 }))).toThrow();
        expect(() => generate(blockWith({ ...fields, RUN: 'abc' }))).toThrow();
        expect(() => generate(blockWith({ ...fields, SAMPLE: 0 }))).toThrow();
    });
});

describe('parity recovery program after a settled loss', () => {
    const generate = loadGenerator();
    const run = (fields_override, bot) => new Function('Bot', generate(blockWith(fields_override)))(bot);

    const createBot = ({ open = false, result = 'loss', reversal = 'ODD', entry = true } = {}) => ({
        sessionHasOpenContract: jest.fn(() => open),
        sessionLastResult: jest.fn(() => result),
        eoParityReversal: jest.fn(() => reversal),
        isHottestColdEntry: jest.fn(() => entry),
        getLastDigit: jest.fn(() => 5),
        riskCanTrade: jest.fn(() => true),
        entryCheckFailed: jest.fn(),
        sessionJournal: jest.fn(),
        purchase: jest.fn(),
    });

    it('buys ODD when the last two digits were both even', () => {
        const bot = createBot({ reversal: 'ODD' });
        run(fields, bot);
        expect(bot.eoParityReversal).toHaveBeenCalledWith(2, 'both');
        expect(bot.purchase).toHaveBeenCalledTimes(1);
        expect(bot.purchase).toHaveBeenCalledWith('DIGITODD', { recovery: true });
    });

    it('buys EVEN when the last two digits were both odd', () => {
        const bot = createBot({ reversal: 'EVEN' });
        run(fields, bot);
        expect(bot.purchase).toHaveBeenCalledTimes(1);
        expect(bot.purchase).toHaveBeenCalledWith('DIGITEVEN', { recovery: true });
    });

    it('waits without trading while the run is mixed', () => {
        const bot = createBot({ reversal: 'NO SIGNAL' });
        run(fields, bot);
        expect(bot.purchase).not.toHaveBeenCalled();
        // A mixed run is a wait, not a failed entry check: only the template's frequency-limit guard stops the run.
        expect(bot.entryCheckFailed).not.toHaveBeenCalled();
    });

    it('never trades the recovery leg while a contract is open', () => {
        const bot = createBot({ open: true });
        run(fields, bot);
        expect(bot.eoParityReversal).not.toHaveBeenCalled();
        expect(bot.purchase).not.toHaveBeenCalled();
    });

    it('buys the primary Over 1 leg while the hottest losing digit is on the newest tick', () => {
        const bot = createBot({ result: '', entry: true });
        run(fields, bot);
        expect(bot.isHottestColdEntry).toHaveBeenCalledWith([0, 1], 10.3, 1000);
        expect(bot.purchase).toHaveBeenCalledWith('DIGITOVER', { barrier: 1 });
        expect(bot.eoParityReversal).not.toHaveBeenCalled();
    });

    it('does not buy the primary leg while the newest digit is not the hottest losing digit', () => {
        const bot = createBot({ result: 'win', entry: false });
        run(fields, bot);
        expect(bot.purchase).not.toHaveBeenCalled();
        expect(bot.sessionJournal).toHaveBeenCalled();
    });
});
