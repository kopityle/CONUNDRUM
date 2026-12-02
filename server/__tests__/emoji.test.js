const {
    firstGrapheme,
    emojiToCodePoints,
    emojiToNotoUrl
} = require('../utils/emoji');

describe('emoji utils', () => {
    test('превращает простой эмодзи в code point', () => {
        expect(emojiToCodePoints('🐱')).toBe('1f431');
        expect(emojiToNotoUrl('🐱'))
            .toBe('https://fonts.gstatic.com/s/e/notoemoji/latest/1f431/512.png');
    });

    test('убирает variation selector', () => {
        expect(emojiToCodePoints('☀️')).toBe('2600');
        expect(emojiToCodePoints('❤️')).toBe('2764');
    });

    test('склеивает ZWJ-последовательности через подчёркивание', () => {
        expect(emojiToCodePoints('👨‍👩‍👧')).toBe('1f468_200d_1f469_200d_1f467');
    });

    test('дополняет короткие code points до четырёх знаков', () => {
        expect(emojiToCodePoints('1️⃣')).toBe('0031_20e3');
        expect(emojiToCodePoints('©️')).toBe('00a9');
    });

    test('поддерживает флаги и skin tone', () => {
        expect(emojiToCodePoints('🇷🇺')).toBe('1f1f7_1f1fa');
        expect(emojiToCodePoints('👍🏽')).toBe('1f44d_1f3fd');
    });

    test('берёт только первую графему', () => {
        expect(firstGrapheme('🐱 кот')).toBe('🐱');
        expect(emojiToNotoUrl('🐱🏠')).toBe('https://fonts.gstatic.com/s/e/notoemoji/latest/1f431/512.png');
    });

    test('возвращает пустую строку для не-эмодзи', () => {
        expect(firstGrapheme('   ')).toBe('');
        expect(emojiToCodePoints('волна')).toBe('');
        expect(emojiToCodePoints('1')).toBe('');
        expect(emojiToCodePoints('#')).toBe('');
        expect(emojiToNotoUrl('')).toBe('');
    });
});
