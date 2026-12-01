/**
 * Every Free Bots template is only loadable if it survives the app's own
 * pre-flight inspection, so these tests run `inspectFreeBotXml` — the exact
 * function `use-free-bot-loader` calls before anything reaches the workspace —
 * against the generated assets.
 *
 * The known block types are read from the block sources under
 * `src/external/bot-skeleton/scratch/blocks/`, not listed here, so a template
 * that starts using a block the Builder does not register fails the test.
 */

import fs from 'fs';
import path from 'path';

import { applyMarketToXml, inspectFreeBotXml } from '../bot-xml';
import { FREE_BOT_TEMPLATES, freeBotXml, type FreeBotTemplate } from '../templates';

const repo_root = path.resolve(__dirname, '../../../..');
const blocks_root = path.join(repo_root, 'src/external/bot-skeleton/scratch/blocks');

function registeredBlockTypes(): Set<string> {
    const types = new Set<string>();

    const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.name.endsWith('.js')) {
                const source = fs.readFileSync(full, 'utf8');
                for (const match of source.matchAll(/window\.Blockly\.Blocks\.([A-Za-z0-9_]+)\s*=/g)) {
                    types.add(match[1]);
                }
            }
        }
    };

    walk(blocks_root);

    // The observer blocks are registered from a runtime catalogue (`obs_…` types are derived from
    // ids), so they cannot be read off `window.Blockly.Blocks = …` assignments — take them from the
    // catalogue the Builder itself registers from.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const catalog = require('@/external/bot-skeleton/scratch/blocks/Observer/observer-catalog');
    (catalog.BLOCKS as { type: string }[]).forEach(spec => types.add(spec.type));

    return types;
}

const xmlOf = (template: FreeBotTemplate) => freeBotXml(template);
const docOf = (template: FreeBotTemplate) =>
    new DOMParser().parseFromString(xmlOf(template), 'application/xml');

const entryBots = FREE_BOT_TEMPLATES.filter(template => !template.parityRecovery);
const parityBots = FREE_BOT_TEMPLATES.filter(template => !!template.parityRecovery);

describe('Free Bots templates', () => {
    const known = registeredBlockTypes();
    const isKnown = (type: string) => known.has(type);

    it('reads the block registry from the Builder sources', () => {
        expect(known.has('last_digit')).toBe(true);
        expect(known.has('digits_hottest_cold')).toBe(true);
        expect(known.has('digits_parity_recovery')).toBe(true);
        expect(known.size).toBeGreaterThan(50);
    });

    it('ships the four hottest-digit bots, the two recovery bots and the every-tick bot', () => {
        expect(FREE_BOT_TEMPLATES.map(template => template.id)).toEqual([
            'over1_hottest_entry',
            'over2_hottest_entry',
            'under7_hottest_entry',
            'under8_hottest_entry',
            'over1_parity_recovery',
            'under8_parity_recovery',
            'over1_every_tick',
        ]);
        expect(entryBots.map(template => template.strategy)).toEqual(['over1', 'over2', 'under7', 'under8', 'over1']);
    });

    it.each(FREE_BOT_TEMPLATES)('$name passes the loader inspection', template => {
        const report = inspectFreeBotXml(xmlOf(template), template, isKnown);

        expect(report.errors).toEqual([]);
        expect(report.ok).toBe(true);
        expect(report.settings.symbol).toBe(template.defaultMarket);
        expect(report.settings.tradeTypeCategory).toBe('digits');
        expect(report.settings.tradeType).toBe(template.tradeType ?? 'overunder');
        expect(report.settings.contractType).toBe(template.contractType);
        expect(report.settings.mode).toBe(template.mode.toUpperCase());
        expect(report.variables.some(name => name.startsWith('freebot:'))).toBe(true);

        if (template.parityRecovery) {
            // Both legs read their barrier from the block, so the trade options carry no prediction.
            expect(report.settings.prediction).toBeNull();
            expect(report.checks.find(check => check.id === 'entry-condition')?.passed).toBe(true);
        } else {
            expect(report.settings.prediction).toBe(String(template.prediction));
        }
    });

    it('analyses every entry over the last 1000 ticks', () => {
        FREE_BOT_TEMPLATES.forEach(template => {
            const doc = docOf(template);
            const samples = Array.from(
                doc.querySelectorAll(
                    'block[type="digits_frequency"] value[name="SAMPLE"] > shadow > field[name="NUM"], block[type="digits_hottest_cold"] value[name="SAMPLE"] > shadow > field[name="NUM"]'
                ),
                node => node.textContent ?? ''
            );

            expect(samples.length).toBeGreaterThan(0);
            samples.forEach(sample =>
                expect({ template: template.id, sample }).toEqual({ template: template.id, sample: '1000' })
            );
        });
    });

    it.each(FREE_BOT_TEMPLATES)('$name states its purchase and restart conditions', template => {
        expect(template.buyCondition.length).toBeGreaterThan(20);
        expect(template.restartCondition.length).toBeGreaterThan(20);
    });

    it.each(entryBots)('$name enters on its own hottest losing digit', template => {
        const doc = docOf(template);
        const gate = doc.querySelector('block[type="before_purchase"] block[type="digits_hottest_cold"]');

        expect(gate).not.toBeNull();
        const fields = ['FIRST', 'SECOND', 'THIRD']
            .map(name => gate!.querySelector(`field[name="${name}"]`)?.textContent ?? 'none')
            .filter(value => value !== 'none')
            .map(Number);
        expect(fields).toEqual(template.entryHottestCold.digits);
        expect(gate!.querySelector('value[name="PERCENT"] > shadow > field[name="NUM"]')?.textContent).toBe('10.3');
        expect(gate!.querySelector('value[name="SAMPLE"] > shadow > field[name="NUM"]')?.textContent).toBe('1000');
    });

    it('stops every bot when one of its losing digits rises above 10.3%', () => {
        FREE_BOT_TEMPLATES.forEach(template => {
            const doc = docOf(template);
            const stack = doc.querySelector('block[type="before_purchase"] > statement[name="BEFOREPURCHASE_STACK"]')!;
            const guard = stack.firstElementChild!;

            expect(guard.getAttribute('type')).toBe('controls_if');
            const compares = [...guard.querySelectorAll(':scope > value[name="IF0"] block[type="logic_compare"]')];
            expect(compares.map(compare => compare.querySelector('field[name="OP"]')?.textContent)).toEqual(
                template.entryHottestCold.digits.map(() => 'GT')
            );
            expect(
                compares.map(
                    compare =>
                        compare.querySelector('block[type="digits_frequency"] > field[name="DIGIT"]')?.textContent
                )
            ).toEqual(template.entryHottestCold.digits.map(String));
            compares.forEach(compare =>
                expect(compare.querySelector('value[name="B"] > shadow > field[name="NUM"]')?.textContent).toBe('10.3')
            );

            const stop = guard.querySelector('statement[name="DO0"] block[type="bot_stop"]');
            const reason = stop?.querySelector('value[name="REASON"] shadow field[name="TEXT"]')?.textContent ?? '';
            expect(reason).toContain('above 10.3%');
            // The entry gate only runs while every losing digit stays at or below the ceiling.
            expect(guard.querySelector('statement[name="ELSE"] > block')).not.toBeNull();
        });
    });

    it.each(parityBots)('$name holds both legs in the recovery block', template => {
        const doc = docOf(template);
        const block = doc.querySelector('block[type="before_purchase"] block[type="digits_parity_recovery"]');

        expect(block).not.toBeNull();
        expect(block!.querySelector('field[name="PRIMARY"]')?.textContent).toBe(template.parityRecovery!.primary);
        expect(block!.querySelector('field[name="PARITY"]')?.textContent).toBe('both');
        expect(block!.querySelector('field[name="RUN"]')?.textContent).toBe('2');
        expect(block!.querySelector('field[name="PERCENT"]')?.textContent).toBe('10.3');
        expect(block!.querySelector('field[name="SAMPLE"]')?.textContent).toBe('1000');
        expect(template.contractType).toBe('both');
        expect(template.tradeType).toBe('evenodd');
    });

    it('journals the digit confirmation before each entry purchase', () => {
        entryBots.forEach(template => {
            const doc = docOf(template);
            const notify = [...doc.querySelectorAll('block[type="notify"]')].find(block =>
                block.querySelector('value[name="MESSAGE"] field[name="TEXT"]')?.textContent?.includes('Confirmed ·')
            );

            expect(notify).toBeDefined();
            expect(notify?.querySelector('next block[type="purchase"]')).not.toBeNull();
        });
    });

    it('runs a block on every tick, outside every root block', () => {
        FREE_BOT_TEMPLATES.forEach(template => {
            const doc = docOf(template);
            const top_blocks = Array.from(doc.documentElement.children).filter(child => child.tagName === 'block');
            const tick = top_blocks.find(block => block.getAttribute('type') === 'tick_analysis');

            expect({ template: template.id, tick: !!tick }).toEqual({ template: template.id, tick: true });
            expect(tick!.getAttribute('id')).toBeTruthy();
        });
    });

    it.each(entryBots)('$name keeps its entry live after the first trade', template => {
        // The run-once `freebot:entered` flag is ORed with the digit rule, so once the bot has
        // entered it trades on every tick instead of waiting for the hottest losing digit again.
        const doc = docOf(template);
        const gate = doc.querySelector('block[type="before_purchase"] block[type="controls_if"][id$="-entry"]');
        const condition = gate?.querySelector(':scope > value[name="IF0"] > block[type="logic_operation"]');

        expect(condition?.querySelector('field[name="OP"]')?.textContent).toBe('OR');
        expect(condition?.querySelector('value[name="A"] field[name="VAR"]')?.textContent).toBe('freebot:entered');
        expect(condition?.querySelector('value[name="B"] block[type="digits_hottest_cold"]')).not.toBeNull();

        // The flag is set on the confirmed purchase, before the journal line and the buy.
        const setter = gate?.querySelector('statement[name="DO0"] block[type="variables_set"]');
        expect(setter?.querySelector('field[name="VAR"]')?.textContent).toBe('freebot:entered');
        expect(setter?.querySelector('next block[type="notify"] next block[type="purchase"]')).not.toBeNull();
    });

    it('fills the Run-on-every-tick block only on the every-tick bot', () => {
        FREE_BOT_TEMPLATES.forEach(template => {
            const doc = docOf(template);
            const tick = Array.from(doc.documentElement.children).find(
                child => child.tagName === 'block' && child.getAttribute('type') === 'tick_analysis'
            )!;
            const stack = tick.querySelector('statement[name="TICKANALYSIS_STACK"] > block');

            // The block sits outside every root block, which is what makes the engine call it per tick.
            expect(tick.parentElement?.tagName).toBe('xml');
            if (template.armOnEveryTick) {
                expect({ template: template.id, stack: stack?.getAttribute('type') }).toEqual({
                    template: template.id,
                    stack: 'controls_if',
                });
                expect(stack!.querySelector('block[type="digits_hottest_cold"]')).not.toBeNull();
            } else {
                expect({ template: template.id, stack }).toEqual({ template: template.id, stack: null });
            }
        });
    });

    it('never stops a Free Bot just because its entry digit is not present', () => {
        FREE_BOT_TEMPLATES.forEach(template => {
            const doc = docOf(template);
            expect(doc.querySelectorAll('block[type="entry_check"]').length).toBe(0);
        });
    });

    it.each(FREE_BOT_TEMPLATES)('$name keeps "Trade again" as the last block of its stack', template => {
        const doc = docOf(template);
        const trade_again = Array.from(doc.querySelectorAll('block[type="trade_again"]'));

        expect(trade_again).toHaveLength(1);
        // `trade_again` has no next connection at all (`setNextStatement(false)`), so a block chain
        // hung off its `<next>` aborts the whole import after the first part of after_purchase loaded.
        trade_again.forEach(block => expect(block.querySelector('next')).toBeNull());
    });

    it.each(FREE_BOT_TEMPLATES)('$name declares every branch its IF blocks use', template => {
        const doc = docOf(template);

        // Blockly only creates the inputs a `controls_if` mutation declares, and it skips an input
        // it cannot find without failing the load: an `ELSE` (or `ELSEIF`) statement on a block whose
        // mutation does not declare it is dropped silently.
        Array.from(doc.querySelectorAll('block[type="controls_if"]')).forEach(block => {
            const mutation = block.querySelector('mutation');
            const elseif_count = Number(mutation?.getAttribute('elseif') ?? 0);
            const declared = new Set(['IF0', 'DO0']);
            for (let index = 1; index <= elseif_count; index++) {
                declared.add(`IF${index}`);
                declared.add(`DO${index}`);
            }
            if (mutation?.getAttribute('else') === '1') declared.add('ELSE');

            const used = Array.from(block.children)
                .filter(child => child.tagName === 'value' || child.tagName === 'statement')
                .map(child => child.getAttribute('name'));

            expect(used.filter(name => !declared.has(name as string))).toEqual([]);
        });
    });

    it.each(FREE_BOT_TEMPLATES)('$name uses every block id once', template => {
        // Blockly silently drops a block whose id already exists on the canvas — and with it the
        // `<next>` chain behind it — so a duplicate id is a half-loaded bot, not a warning.
        const doc = docOf(template);
        const ids = Array.from(doc.querySelectorAll('block[id]'), node => node.getAttribute('id') as string);
        const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);

        expect(duplicates).toEqual([]);
    });

    it.each(FREE_BOT_TEMPLATES)('$name nests every connection inside its block', template => {
        // `<next>`, `<statement>` and `<value>` are connections ON a block, so they must sit inside
        // it. A `<next>` written after `</block>` is ignored by Blockly and every block behind it is
        // dropped — that is how a 90-block template loaded as 33 blocks.
        const doc = docOf(template);
        const stranded = Array.from(doc.querySelectorAll('next, statement, value'))
            .filter(node => node.parentElement?.tagName !== 'block')
            .map(node => `<${node.tagName}> under <${node.parentElement?.tagName ?? 'nothing'}>`);

        expect(stranded).toEqual([]);
    });

    it.each(FREE_BOT_TEMPLATES)('$name keeps every seeded session value in the run-once chain', template => {
        // The chain is only complete when each block hangs off the previous one's `<next>`: a
        // truncated chain leaves the stake, take profit and stop loss unset for the first trade.
        const doc = docOf(template);
        const runOnce = doc.querySelector('block[type="trade_definition"] statement[name="INITIALIZATION"]');
        const setters = Array.from(runOnce?.querySelectorAll('block[type="variables_set"]') ?? []).map(
            block => block.querySelector('field[name="VAR"]')?.textContent
        );

        expect(setters).toEqual(
            expect.arrayContaining([
                'freebot:initialised',
                'freebot:stake',
                'freebot:profit',
                'freebot:stop',
                'freebot:take-profit',
                'freebot:stop-loss',
                'freebot:reset-stake',
                'freebot:multiplier',
            ])
        );
    });

    it.each(FREE_BOT_TEMPLATES)('$name keeps its logic when the market is swapped', template => {
        const patched = applyMarketToXml(xmlOf(template), {
            symbol: 'R_100',
            market: 'synthetic_index',
            submarket: 'random_index',
        });

        expect(patched.error).toBeNull();
        expect(patched.changed).toContain('SYMBOL_LIST');

        const report = inspectFreeBotXml(patched.xml, template, isKnown);
        expect(report.errors).toEqual([]);
        expect(report.settings.symbol).toBe('R_100');
        expect(report.settings.contractType).toBe(template.contractType);
    });

    it('counts only the blocks Blockly will hold on the canvas', () => {
        // The count is what the loader compares the live workspace against, so it has to be a real
        // number for every template — and identical between two inspections of the same XML.
        FREE_BOT_TEMPLATES.forEach(template => {
            const first = inspectFreeBotXml(xmlOf(template), template, isKnown);
            const second = inspectFreeBotXml(xmlOf(template), template, isKnown);

            expect(first.blockCount).toBeGreaterThan(80);
            expect(first.blockCount).toBe(second.blockCount);
        });
    });
});
