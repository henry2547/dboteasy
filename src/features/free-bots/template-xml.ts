/**
 * Builds the Blockly XML for the digit Free Bots from one config.
 *
 * Every Over/Under bot shares the same skeleton — run-once seeding, a frequency-limit stop guard,
 * the hottest-losing-digit entry, the session guards, the purchase and the martingale restart — so
 * the six templates are generated from a config instead of six hand-maintained copies. The rules
 * themselves are the engine's own: `digits_frequency` for the stop guard and `digits_hottest_cold`
 * (Over 1 / Over 2 / Under 7 / Under 8) or `digits_parity_recovery` (the Even/Odd recovery bots) for
 * the entry.
 *
 * A `tick_analysis` block is placed outside every root block: the engine calls its stack on every
 * genuine tick, which is what makes the bot keep evaluating the market between trades. The trading
 * mode itself is CONTINUOUS, so one confirmed entry keeps trading until the take profit, the stop
 * loss or the frequency-limit stop ends the run.
 *
 * The entry stays live from the first confirmed entry on: the run-once `freebot:entered` flag is
 * ORed with the hottest-losing-digit rule, so after one entry the bot trades on every tick instead
 * of waiting for the hottest losing digit to be the newest digit again. `armOnEveryTick` fills the
 * `tick_analysis` stack, so that variant re-reads the entry rule on every tick instead of leaving
 * the block empty.
 */

export interface DigitBotConfig {
    /** Block-id prefix, unique per template. */
    id: string;
    /** Label written into the strategy-learning block and the journal lines. */
    label: string;
    contract: 'DIGITOVER' | 'DIGITUNDER';
    barrier: number;
    /** The digits the contract loses to — 0/1 for Over 1, 0/1/2 for Over 2, 7/8/9 for Under 7, 8/9 for Under 8. */
    losing: number[];
    stake: number;
    takeProfit: number;
    /** Positive magnitude; written into the XML as a negative number. */
    stopLoss: number;
    multiplier: number;
    defaultMarket: string;
    /** Share ceiling, in percent. */
    percent: number;
    /** Frequency window, in ticks. */
    sample: number;
    /** Fill the "Run on every tick" stack so the entry rule is re-read on every tick. */
    armOnEveryTick?: boolean;
}

const money = (value: number) => String(value);
const shadowNumber = (value: number | string) =>
    `<shadow type="math_number"><field name="NUM">${value}</field></shadow>`;
/** The trade-options block creates `math_number_positive` shadows, so its inputs must use them. */
const shadowPositive = (value: number | string) =>
    `<shadow type="math_number_positive"><field name="NUM">${value}</field></shadow>`;
const shadowText = (value: string) =>
    `<shadow type="text"><field name="TEXT">${value}</field></shadow>`;

/**
 * Joins statement blocks into one `<next>` chain, without a trailing empty connection.
 *
 * `<next>` is a connection *inside* a block, so it has to be spliced in before the previous
 * block's closing tag. Written as a sibling after `</block>` it sits at the statement level,
 * where Blockly ignores it: every block after the first in the chain was silently dropped and the
 * canvas came up far short of the template (33 of 90 blocks).
 */
const BLOCK_CLOSE = '</block>';
function sequence(blocks: string[]): string {
    return blocks.reduceRight(
        (next, block) => (next ? `${block.slice(0, -BLOCK_CLOSE.length)}<next>${next}</next>${BLOCK_CLOSE}` : block),
        ''
    );
}

/** Joins blocks with one operator into a left-nested chain (`A OR B OR C`). */
function chain(op: 'AND' | 'OR', blocks: string[], idPrefix: string): string {
    if (blocks.length === 1) return blocks[0];
    const [first, ...rest] = blocks;
    return `<block type="logic_operation" id="${idPrefix}"><field name="OP">${op}</field><value name="A">${first}</value><value name="B">${chain(op, rest, `${idPrefix}-b`)}</value></block>`;
}

function buildXml(config: DigitBotConfig): string {
    const p = config.id;
    const {
        barrier,
        losing,
        percent,
        sample,
        stake,
        takeProfit,
        stopLoss,
        multiplier,
        defaultMarket,
        contract,
    } = config;
    const contractName = `${contract === 'DIGITOVER' ? 'Over' : 'Under'} ${barrier}`;
    const losingText = losing.join(' or ');
    const digits = losing.join(', ');
    const third = losing[2] === undefined ? 'none' : String(losing[2]);

    const variable = (name: string) =>
        `<field name="VAR" id="freebot-${name}" variabletype="">freebot:${name}</field>`;
    const read = (id: string, name: string) =>
        `<block type="variables_get" id="${p}-get-${id}">${variable(name)}</block>`;
    const write = (id: string, name: string, value: string) =>
        `<block type="variables_set" id="${p}-set-${id}">${variable(name)}<value name="VALUE">${value}</value></block>`;
    const number = (id: string, value: number | string) =>
        `<block type="math_number" id="${p}-num-${id}"><field name="NUM">${value}</field></block>`;
    const frequency = (id: string, digit: number) =>
        `<block type="digits_frequency" id="${p}-freq-${id}"><field name="DIGIT">${digit}</field><value name="SAMPLE">${shadowNumber(sample)}</value></block>`;
    const compare = (id: string, op: string, a: string, b: string) =>
        `<block type="logic_compare" id="${p}-cmp-${id}"><field name="OP">${op}</field><value name="A">${a}</value><value name="B">${b}</value></block>`;
    const stopGuardReason = `${contractName} stopped: a losing digit is above ${percent}% of the last ${sample} ticks`;

    // ── Run once at start ────────────────────────────────────────────────────────────────────────
    // `freebot:entered` is the run-once flag that keeps the entry live after the first confirmed
    // trade; the parity bots hold their own two legs and never read it.
    const initialisation = [
        write('initialised', 'initialised', `<block type="logic_boolean" id="${p}-initialised-true"><field name="BOOL">TRUE</field></block>`),
        ...(isParityRecoveryConfig(config)
            ? []
            : [write('entered', 'entered', `<block type="logic_boolean" id="${p}-entered-off"><field name="BOOL">FALSE</field></block>`)]),
        write('stake', 'stake', number('base-stake', stake)),
        write('profit', 'profit', number('zero-profit', 0)),
        write('stop', 'stop', `<block type="logic_boolean" id="${p}-stop-off"><field name="BOOL">FALSE</field></block>`),
        write('take-profit', 'take-profit', number('num-take-profit', takeProfit)),
        write('stop-loss', 'stop-loss', number('num-stop-loss', -Math.abs(stopLoss))),
        write('seed-reset-stake', 'reset-stake', number('num-reset-stake', stake)),
        write('multiplier', 'multiplier', number('num-multiplier', multiplier)),
        `<block type="risk_set_limits" id="${p}-risk-limits"><field name="MAX_LOSSES">6</field><field name="MAX_GIVE_BACK">0</field><field name="MAX_EXPOSURE">0</field><field name="RISK_PERCENT">0</field></block>`,
        `<block type="risk_reset_session" id="${p}-risk-reset"></block>`,
        `<block type="learn_set_strategy" id="${p}-learn-strategy"><field name="NAME">${config.label}</field></block>`,
        `<block type="market_discover_eligible" id="${p}-market-discover"><field name="CATEGORY">1-Second Volatility Indices</field><field name="VERIFY">no</field><value name="MIN_HISTORY">${shadowNumber(20)}</value></block>`,
    ];

    // ── Stop guard: the losing digits must stay at or below the ceiling ─────────────────────────
    const stopGuard = `<block type="controls_if" id="${p}-frequency-limit"><mutation else="1"></mutation><value name="IF0">${chain(
        'OR',
        losing.map((digit, index) => compare(`limit-${index}`, 'GT', frequency(`limit-${digit}`, digit), shadowNumber(percent))),
        `${p}-limit-any`
    )}</value><statement name="DO0"><block type="bot_stop" id="${p}-frequency-stop"><value name="REASON">${shadowText(
        stopGuardReason
    )}</value></block></statement><statement name="ELSE">`;

    const sessionGuards = `<block type="logic_operation" id="${p}-session-guards"><field name="OP">AND</field><value name="A"><block type="risk_can_trade" id="${p}-risk-guard"></block></value><value name="B"><block type="logic_operation" id="${p}-session-guards-execution"><field name="OP">AND</field><value name="A"><block type="logic_negate" id="${p}-no-open-contract"><value name="BOOL"><block type="exec_has_open_contract" id="${p}-open-contract"></block></value></block></value><value name="B"><block type="logic_negate" id="${p}-trade-limit-ok"><value name="BOOL"><block type="bot_trade_limit_reached" id="${p}-trade-limit"><value name="LIMIT">${shadowNumber(
        250
    )}</value></block></value></block></value></block></value></block>`;

    const coldGuards = chain(
        'AND',
        losing.map((digit, index) => compare(`cold-${index}`, 'LTE', frequency(`cold-${digit}`, digit), shadowNumber(percent))),
        `${p}-cold-guards`
    );

    const confirmedNotify = `<block type="notify" id="${p}-confirm-notify"><field name="NOTIFICATION_TYPE">success</field><field name="NOTIFICATION_SOUND">silent</field><value name="MESSAGE">${shadowText(
        `Confirmed · digits ${losingText} at or below ${percent}% — buying ${contractName}`
    )}</value><next><block type="purchase" id="${p}-purchase"><field name="PURCHASE_LIST">${contract}</field></block></next></block>`;
    const strategyWaitNotify = `<block type="notify" id="${p}-strategy-wait-notify"><field name="NOTIFICATION_TYPE">info</field><field name="NOTIFICATION_SOUND">silent</field><value name="MESSAGE">${shadowText(
        'Waiting · session guard'
    )}</value></block>`;

    // The wait line joins the newest digit onto its label, so it is written explicitly rather than
    // through the generic helpers above.
    const waitJoin = `<block type="text_join" id="${p}-entry-wait-notice"><field name="VARIABLE" id="freebot-notice" variabletype="">freebot:notice</field><statement name="STACK"><block type="text_statement" id="${p}-entry-wait-label"><value name="TEXT">${shadowText(
        'Waiting · last digit '
    )}</value><next><block type="text_statement" id="${p}-entry-wait-digit"><value name="TEXT"><block type="last_digit" id="${p}-entry-wait-last-digit"></block></value></block></next></block></statement><next><block type="notify" id="${p}-entry-wait-notify"><field name="NOTIFICATION_TYPE">info</field><field name="NOTIFICATION_SOUND">silent</field><value name="MESSAGE">${read(
        'entry-wait-notify-read',
        'notice'
    )}</value></block></next></block>`;

    // The flag that keeps the entry live is set on the first confirmed purchase — after the session
    // guards, right before the journal line and the buy — so a tick that cannot trade never arms it.
    const markEntered = write(
        'entered-on',
        'entered',
        `<block type="logic_boolean" id="${p}-entered-on"><field name="BOOL">TRUE</field></block>`
    );

    const strategyEntry = `<block type="controls_if" id="${p}-strategy-entry"><mutation else="1"></mutation><value name="IF0"><block type="logic_operation" id="${p}-strategy-guards"><field name="OP">AND</field><value name="A">${coldGuards}</value><value name="B">${sessionGuards}</value></block></value><statement name="DO0">${sequence(
        [markEntered, confirmedNotify]
    )}</statement><statement name="ELSE">${strategyWaitNotify}</statement></block>`;

    // The entry stays live once it has fired: `freebot:entered` is ORed with the digit rule, so the
    // bot keeps trading on every tick instead of waiting for the hottest losing digit to be the
    // newest digit again. The flag is set by the first purchase (and, on the every-tick bot, by the
    // "Run on every tick" stack as soon as the rule holds).
    const entryRule = `<block type="digits_hottest_cold" id="${p}-entry-hottest"><field name="FIRST">${losing[0]}</field><field name="SECOND">${losing[1]}</field><field name="THIRD">${third}</field><value name="PERCENT">${shadowNumber(
        percent
    )}</value><value name="SAMPLE">${shadowNumber(sample)}</value></block>`;
    const entryCondition = `<block type="logic_operation" id="${p}-entry-live"><field name="OP">OR</field><value name="A">${read(
        'entry-entered',
        'entered'
    )}</value><value name="B">${entryRule}</value></block>`;
    const entryGate = `<block type="controls_if" id="${p}-entry"><mutation else="1"></mutation><value name="IF0">${entryCondition}</value><statement name="DO0">${strategyEntry}</statement><statement name="ELSE">${waitJoin}</statement></block>`;

    const parityRecovery = `<block type="digits_parity_recovery" id="${p}-parity-recovery"><field name="PRIMARY">${
        barrier === 1 ? 'over_1' : barrier === 2 ? 'over_2' : barrier === 7 ? 'under_7' : 'under_8'
    }</field><field name="PARITY">both</field><field name="RUN">2</field><field name="PERCENT">${percent}</field><field name="SAMPLE">${sample}</field></block>`;

    const beforePurchaseStack = `${stopGuard}${
        isParityRecoveryConfig(config) ? parityRecovery : entryGate
    }</statement></block>`;

    // The parity bots hold both legs in the block, so their purchase condition is the block itself.
    const beforePurchase = `<block type="before_purchase" id="${p}-before-purchase"><statement name="BEFOREPURCHASE_STACK">${beforePurchaseStack}</statement></block>`;

    // ── After purchase: report, limits, martingale, trade again ────────────────────────────────
    const afterStack = [
        write('won', 'won', `<block type="contract_check_result" id="${p}-check-win"><field name="CHECK_RESULT">win</field></block>`),
        write(
            'add-profit',
            'profit',
            `<block type="math_arithmetic" id="${p}-profit-sum"><field name="OP">ADD</field><value name="A">${read(
                'read-profit',
                'profit'
            )}</value><value name="B"><block type="read_details" id="${p}-contract-profit"><field name="DETAIL_INDEX">4</field></block></value></block>`
        ),
        `<block type="report_journal" id="${p}-result-report"><field name="LEVEL">info</field><value name="MESSAGE">${shadowText(
            'Result'
        )}<block type="exec_last_result" id="${p}-result-report-value"></block></value></block>`,
        `<block type="report_journal" id="${p}-session-report"><field name="LEVEL">info</field><value name="MESSAGE">${shadowText(
            'Session report'
        )}<block type="report_session" id="${p}-session-report-value"></block></value></block>`,
        `<block type="controls_if" id="${p}-take-profit"><mutation else="1"></mutation><value name="IF0">${compare(
            'take-profit-compare',
            'GTE',
            read('read-profit-for-tp', 'profit'),
            `${shadowNumber(takeProfit)}${read('read-take-profit', 'take-profit')}`
        )}</value><statement name="DO0"><block type="sweet_alert" id="${p}-sweet-take-profit"><field name="ALERT_ICON">success</field><value name="TITLE">${shadowText(
            'Take profit reached'
        )}</value><value name="MESSAGE">${shadowText(
            'The bot stopped trading at its take profit target.'
        )}</value><next>${write(
            'stop-on-profit',
            'stop',
            `<block type="logic_boolean" id="${p}-stop-on-profit-value"><field name="BOOL">TRUE</field></block>`
        )}</next></block></statement><statement name="ELSE">${''}</statement></block>`,
        `<block type="controls_if" id="${p}-stop-loss"><mutation else="1"></mutation><value name="IF0">${compare(
            'stop-loss-compare',
            'LTE',
            read('read-profit-for-sl', 'profit'),
            `${shadowNumber(-Math.abs(stopLoss))}${read('read-stop-loss', 'stop-loss')}`
        )}</value><statement name="DO0"><block type="sweet_alert" id="${p}-sweet-stop-loss"><field name="ALERT_ICON">error</field><value name="TITLE">${shadowText(
            'Stop loss reached'
        )}</value><value name="MESSAGE">${shadowText(
            'The bot stopped trading at its stop loss limit.'
        )}</value><next>${write(
            'stop-on-loss',
            'stop',
            `<block type="logic_boolean" id="${p}-stop-on-loss-value"><field name="BOOL">TRUE</field></block>`
        )}</next></block></statement></block>`,
        `<block type="controls_if" id="${p}-stake-step"><mutation else="1"></mutation><value name="IF0">${read(
            'read-won',
            'won'
        )}</value><statement name="DO0">${write('reset-stake', 'stake', read('read-reset-stake', 'reset-stake'))}</statement><statement name="ELSE">${write(
            'multiply-stake',
            'stake',
            `<block type="math_arithmetic" id="${p}-stake-multiplier"><field name="OP">MULTIPLY</field><value name="A">${read(
                'read-stake',
                'stake'
            )}</value><value name="B">${shadowNumber(multiplier)}${read('read-multiplier', 'multiplier')}</value></block>`
        )}</statement></block>`,
        `<block type="controls_if" id="${p}-trade-again"><value name="IF0"><block type="logic_negate" id="${p}-not-stopped"><value name="BOOL">${read(
            'read-stop',
            'stop'
        )}</value></block></value><statement name="DO0"><block type="trade_again" id="${p}-trade-again-block"></block></statement></block>`,
    ];

    const afterPurchase = `<block type="after_purchase" id="${p}-after-purchase"><statement name="AFTERPURCHASE_STACK">${sequence(
        afterStack
    )}</statement></block>`;

    // The every-tick hook: the engine calls this stack on every genuine tick, outside any root block.
    // The every-tick bot reads the digit rule here: the first tick that satisfies it arms the run and
    // journals it, and `before_purchase` then trades continuously off that flag.
    const tickStack = config.armOnEveryTick
        ? `<block type="controls_if" id="${p}-tick-arm"><value name="IF0"><block type="logic_operation" id="${p}-tick-arm-check"><field name="OP">AND</field><value name="A"><block type="logic_negate" id="${p}-tick-not-entered"><value name="BOOL">${read(
              'tick-entered',
              'entered'
          )}</value></block></value><value name="B"><block type="digits_hottest_cold" id="${p}-tick-hottest"><field name="FIRST">${losing[0]}</field><field name="SECOND">${losing[1]}</field><field name="THIRD">${third}</field><value name="PERCENT">${shadowNumber(
              percent
          )}</value><value name="SAMPLE">${shadowNumber(sample)}</value></block></value></block></value><statement name="DO0">${sequence(
              [
                  write(
                      'tick-entered-on',
                      'entered',
                      `<block type="logic_boolean" id="${p}-tick-entered-on"><field name="BOOL">TRUE</field></block>`
                  ),
                  `<block type="notify" id="${p}-tick-armed-notify"><field name="NOTIFICATION_TYPE">success</field><field name="NOTIFICATION_SOUND">silent</field><value name="MESSAGE">${shadowText(
                      `Armed on every tick · digits ${losingText} at or below ${percent}% — trading ${contractName} continuously`
                  )}</value></block>`,
              ]
          )}</statement></block>`
        : '';
    const tickAnalysis = `<block type="tick_analysis" id="${p}-tick-analysis" x="0" y="900"><statement name="TICKANALYSIS_STACK">${tickStack}</statement></block>`;

    // The trade-options mutation is what creates the prediction input; without `has_prediction="true"`
    // Blockly drops the `<value name="PREDICTION">` on load and the workspace reports no barrier.
    const tradeOptions = `<block type="trade_definition_tradeoptions" id="${p}-tradeoptions"><mutation has_first_barrier="false" has_second_barrier="false" has_prediction="${
        isParityRecoveryConfig(config) ? 'false' : 'true'
    }"></mutation><field name="DURATIONTYPE_LIST">t</field><field name="CURRENCY_LIST">USD</field><field name="AMOUNT_LIMITS"></field><value name="DURATION">${shadowPositive(
        1
    )}</value><value name="AMOUNT">${shadowPositive(stake)}${read('stake', 'stake')}</value>${
        isParityRecoveryConfig(config) ? '' : `<value name="PREDICTION">${shadowPositive(barrier)}</value>`
    }</block>`;

    return `<xml xmlns="http://www.w3.org/1999/xhtml" collection="false" is_dbot="true">
  <variables>
    <variable type="" id="freebot-notice" islocal="false" iscloud="false">freebot:notice</variable>
    <variable type="" id="freebot-stake" islocal="false" iscloud="false">freebot:stake</variable>
    <variable type="" id="freebot-profit" islocal="false" iscloud="false">freebot:profit</variable>
    <variable type="" id="freebot-won" islocal="false" iscloud="false">freebot:won</variable>
    <variable type="" id="freebot-stop" islocal="false" iscloud="false">freebot:stop</variable>
    <variable type="" id="freebot-initialised" islocal="false" iscloud="false">freebot:initialised</variable>
    ${
        isParityRecoveryConfig(config)
            ? ''
            : '<variable type="" id="freebot-entered" islocal="false" iscloud="false">freebot:entered</variable>'
    }
    <variable type="" id="freebot-take-profit" islocal="false" iscloud="false">freebot:take-profit</variable>
    <variable type="" id="freebot-stop-loss" islocal="false" iscloud="false">freebot:stop-loss</variable>
    <variable type="" id="freebot-reset-stake" islocal="false" iscloud="false">freebot:reset-stake</variable>
    <variable type="" id="freebot-multiplier" islocal="false" iscloud="false">freebot:multiplier</variable>
  </variables>
  <block type="trade_definition" id="${p}-definition" x="0" y="0">
    <field name="MODE_LIST">CONTINUOUS</field>
    <statement name="TRADE_OPTIONS">
      <block type="trade_definition_market" id="${p}-market" deletable="false" movable="false">
        <field name="MARKET_LIST">synthetic_index</field>
        <field name="SUBMARKET_LIST">random_index</field>
        <field name="SYMBOL_LIST">${defaultMarket}</field>
        <next>
          <block type="trade_definition_tradetype" id="${p}-tradetype" deletable="false" movable="false">
            <field name="TRADETYPECAT_LIST">digits</field>
            <field name="TRADETYPE_LIST">${config.id.includes('parity') ? 'evenodd' : 'overunder'}</field>
            <next>
              <block type="trade_definition_contracttype" id="${p}-contracttype" deletable="false" movable="false">
                <field name="TYPE_LIST">${config.id.includes('parity') ? 'both' : contract}</field>
                <next>
                  <block type="trade_definition_candleinterval" id="${p}-candleinterval" deletable="false" movable="false">
                    <field name="CANDLEINTERVAL_LIST">60</field>
                    <next>
                      <block type="trade_definition_restartbuysell" id="${p}-restartbuysell" deletable="false" movable="false">
                        <field name="TIME_MACHINE_ENABLED">FALSE</field>
                        <next>
                          <block type="trade_definition_restartonerror" id="${p}-restartonerror" deletable="false" movable="false">
                            <field name="RESTARTONERROR">TRUE</field>
                          </block>
                        </next>
                      </block>
                    </next>
                  </block>
                </next>
              </block>
            </next>
          </block>
        </next>
      </block>
    </statement>
    <statement name="INITIALIZATION">
      <block type="controls_if" id="${p}-init">
        <value name="IF0">
          <block type="logic_negate" id="${p}-not-initialised">
            <value name="BOOL">${read('read-initialised', 'initialised')}</value>
          </block>
        </value>
        <statement name="DO0">${sequence(initialisation)}</statement>
      </block>
    </statement>
    <statement name="SUBMARKET">${tradeOptions}</statement>
  </block>
  ${beforePurchase}
  ${afterPurchase}
  ${tickAnalysis}
</xml>`;
}

export const buildDigitBotXml = buildXml;

/** True when the config describes the Even/Odd recovery variant (both legs in one block). */
export const isParityRecoveryConfig = (config: DigitBotConfig) => config.id.includes('parity');
