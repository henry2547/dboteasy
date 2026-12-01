import { localize } from '@deriv-com/translations';
import { digitBlock, digitGenerator, sampleCode } from './digit-block';
import { digitOptions } from './digit-options';

/**
 * The Over 1 / Over 2 / Under 7 / Under 8 entry rule: the newest digit is the hottest of the digits
 * the contract loses to, and every one of those digits sits at or below the share ceiling.
 *
 * "Hottest losing digit" is the losing-side digit with the largest share of the window — 0 or 1 for
 * Over 1, 0/1/2 for Over 2, 7/8/9 for Under 7, 8/9 for Under 8. A tie keeps the higher digit. The
 * entry fires only when the newest tick ended in that digit; any other digit is a wait, never a stop.
 */
window.Blockly.Blocks.digits_hottest_cold = digitBlock({
    message: localize(
        'Newest digit is the hottest of {{ first }} / {{ second }} / {{ third }} at or below {{ percent }} %, last {{ sample }} ticks',
        {
            first: '%1',
            second: '%2',
            third: '%3',
            percent: '%4',
            sample: '%5',
        }
    ),
    args: [
        {
            type: 'field_dropdown',
            name: 'FIRST',
            options: digitOptions(),
        },
        {
            type: 'field_dropdown',
            name: 'SECOND',
            options: digitOptions(),
        },
        {
            type: 'field_dropdown',
            name: 'THIRD',
            options: [[localize('none'), 'none'], ...digitOptions()],
        },
        {
            type: 'input_value',
            name: 'PERCENT',
            check: 'Number',
        },
        {
            type: 'input_value',
            name: 'SAMPLE',
            check: 'Number',
        },
    ],
    output: 'Boolean',
    tooltip: localize(
        'True when the newest tick ended in the losing digit with the highest share of the window — 0 or 1 for Over 1, 0, 1 or 2 for Over 2, 7/8/9 for Under 7, 8 or 9 for Under 8 — and every listed digit stays at or below the share ceiling. A digit above the ceiling is never an entry, and a tie keeps the higher digit.'
    ),
    displayName: localize('Newest digit is the hottest losing digit'),
    description: localize(
        'The Over 1 / Over 2 / Under 7 / Under 8 entry: waits for the newest tick to end in the losing-side digit with the highest share of the window, while every losing digit stays at or below the percentage you set. Over 1 reads 0 and 1, Over 2 adds 2, Under 7 reads 7, 8 and 9, Under 8 reads 8 and 9.'
    ),
    keyWords: localize('over 1 over 2 under 7 under 8 hottest losing digit frequency share entry'),
});

window.Blockly.JavaScript.javascriptGenerator.forBlock.digits_hottest_cold = digitGenerator(block => {
    const digits = ['FIRST', 'SECOND', 'THIRD']
        .map(name => block.getFieldValue(name))
        .filter(value => value !== null && value !== undefined && value !== 'none');
    const percent = sampleCode(block, 'PERCENT', '10.3');
    const sample = sampleCode(block, 'SAMPLE', '1000');
    return `Bot.isHottestColdEntry([${digits.join(', ')}], ${percent}, ${sample})`;
});
