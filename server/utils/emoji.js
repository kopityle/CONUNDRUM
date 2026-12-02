// Цветные PNG-эмодзи Noto без API-ключа и поиска:
// https://fonts.gstatic.com/s/e/notoemoji/latest/<codepoints>/512.png
// Составные эмодзи (ZWJ, skin tone, флаги, keycap) называют файл через "_".
const NOTO_EMOJI_BASE_URL = 'https://fonts.gstatic.com/s/e/notoemoji/latest';
const EMOJI_PATTERN = /\p{Emoji}/u;
// Цифры, # и * формально имеют свойство Emoji, но картинкой не являются.
const NOT_A_PICTURE = /^[0-9#*]$/u;

/** Первая графема строки: "🐱 кот" -> "🐱", "👨‍👩‍👧" остаётся целиком. */
function firstGrapheme(value) {
    const text = String(value || '').trim();
    if (!text) return '';

    try {
        if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
            const segments = new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(text);
            const first = segments[Symbol.iterator]().next();
            return first.done ? '' : first.value.segment;
        }
    } catch (error) {
        // Intl.Segmenter недоступен — ниже обычный fallback по code points.
    }

    return Array.from(text)[0] || '';
}

/** Первая графема является эмодзи-картинкой, а не цифрой/буквой. */
function isEmoji(value) {
    const grapheme = firstGrapheme(value);
    if (!grapheme || NOT_A_PICTURE.test(grapheme)) return false;
    return EMOJI_PATTERN.test(grapheme);
}

/** "🐱" -> "1f431", "1️⃣" -> "0031_20e3", "👨‍👩‍👧" -> "1f468_200d_1f469_200d_1f467". */
function emojiToCodePoints(emoji) {
    const grapheme = firstGrapheme(emoji);
    if (!isEmoji(grapheme)) return '';

    return Array.from(grapheme)
        // Variation selectors не входят в имя файла Noto.
        .filter((char) => char !== '\uFE0E' && char !== '\uFE0F')
        .map((char) => char.codePointAt(0).toString(16).padStart(4, '0'))
        .join('_');
}

/** Возвращает прямой PNG 512×512 или пустую строку, если это не эмодзи. */
function emojiToNotoUrl(emoji) {
    const codePoints = emojiToCodePoints(emoji);
    return codePoints ? `${NOTO_EMOJI_BASE_URL}/${codePoints}/512.png` : '';
}

module.exports = {
    NOTO_EMOJI_BASE_URL,
    firstGrapheme,
    isEmoji,
    emojiToCodePoints,
    emojiToNotoUrl
};
