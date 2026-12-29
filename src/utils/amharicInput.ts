// Lightweight Ethiopic / Amharic phonetic transliteration & key pad definitions.
// Passes any existing Ethiopic Unicode characters (U+1200..U+137F) through untouched
// so native OS / mobile Amharic keyboards work alongside phonetic typing.

const CONSONANT_ROWS: Record<string, [string, string, string, string, string, string, string]> = {
  h: ['ሀ', 'ሁ', 'ሂ', 'ሃ', 'ሄ', 'ህ', 'ሆ'],
  l: ['ለ', 'ሉ', 'ሊ', 'ላ', 'ሌ', 'ል', 'ሎ'],
  H: ['ሐ', 'ሑ', 'ሒ', 'ሓ', 'ሔ', 'ሕ', 'ሖ'],
  m: ['መ', 'ሙ', 'ሚ', 'ማ', 'ሜ', 'ም', 'ሞ'],
  s: ['ሰ', 'ሱ', 'ሲ', 'ሳ', 'ሴ', 'ስ', 'ሶ'],
  r: ['ረ', 'ሩ', 'ሪ', 'ራ', 'ሬ', 'ር', 'ሮ'],
  S: ['ሠ', 'ሡ', 'ሢ', 'ሣ', 'ሤ', 'ሥ', 'ሦ'],
  sh: ['ሸ', 'ሹ', 'שי' as string, 'ሻ', 'ሼ', 'ሽ', 'ሾ'],
  q: ['ቀ', 'ቁ', 'ቂ', 'ቃ', 'ቄ', 'ቅ', 'ቆ'],
  b: ['በ', 'ቡ', 'ቢ', 'ባ', 'ቤ', 'ብ', 'ቦ'],
  v: ['ቨ', 'ቩ', 'ቪ', 'ቫ', 'ቬ', 'ቭ', 'ቮ'],
  t: ['ተ', 'ቱ', 'ቲ', 'ታ', 'ቴ', 'ት', 'ቶ'],
  ch: ['ቸ', 'ቹ', 'ቺ', 'ቻ', 'ቼ', 'ች', 'ቾ'],
  c: ['ቸ', 'ቹ', 'ቺ', 'ቻ', 'ቼ', 'ች', 'ቾ'],
  kh: ['ኀ', 'ኁ', 'ኂ', 'ኃ', 'ኄ', 'ኅ', 'ኆ'],
  n: ['ነ', 'ኑ', 'ኒ', 'ና', 'ኔ', 'ን', 'ኖ'],
  ny: ['ኘ', 'ኙ', 'ኚ', 'ኛ', 'ኜ', 'ኝ', 'ኞ'],
  N: ['ኘ', 'ኙ', 'ኚ', 'ኛ', 'ኜ', 'ኝ', 'ኞ'],
  k: ['ከ', 'ኩ', 'ኪ', 'ካ', 'ኬ', 'ክ', 'ኮ'],
  K: ['ኸ', 'ኹ', 'ኺ', 'ኻ', 'ኼ', 'ኽ', 'ኾ'],
  w: ['ወ', 'ዉ', 'ዊ', 'ዋ', 'ዌ', 'ው', 'ዎ'],
  z: ['ዘ', 'ዙ', 'ዚ', 'ዛ', 'ዜ', 'ዝ', 'ዞ'],
  zh: ['ዠ', 'ዡ', 'ዢ', 'ዣ', 'ዤ', 'ዥ', 'ዦ'],
  Z: ['ዠ', 'ዡ', 'ዢ', 'ዣ', 'ዤ', 'ዥ', 'ዦ'],
  y: ['የ', 'ዩ', 'ዪ', 'ያ', 'ዬ', 'ይ', 'ዮ'],
  d: ['ደ', 'ዱ', 'ዲ', 'ዳ', 'ዴ', 'ድ', 'ዶ'],
  j: ['ጀ', 'ጁ', 'ጂ', 'ጃ', 'ጄ', 'ጅ', 'ጆ'],
  g: ['ገ', 'ጉ', 'ጊ', 'ጋ', 'ጌ', 'ግ', 'ጎ'],
  T: ['ጠ', 'ጡ', 'ጢ', 'ጣ', 'ጤ', 'ጥ', 'ጦ'],
  C: ['ጨ', 'ጩ', 'ጪ', 'ጫ', 'ጬ', 'ጭ', 'ጮ'],
  P: ['ጰ', 'ጱ', 'ጲ', 'ጳ', 'ጴ', 'ጵ', 'ጶ'],
  ts: ['ጸ', 'ጹ', 'ጺ', 'ጻ', 'ጼ', 'ጽ', 'ጾ'],
  Tz: ['ፀ', 'ፁ', 'ፂ', 'ፃ', 'ፄ', 'ፅ', 'ፆ'],
  f: ['ፈ', 'ፉ', 'ፊ', 'ፋ', 'ፌ', 'ፍ', 'ፎ'],
  p: ['ፐ', 'ፑ', 'ፒ', 'ፓ', 'ፔ', 'ፕ', 'ፖ'],
};

// Ensure 'sh' index 2 is proper Ethiopic 'ሺ'
CONSONANT_ROWS.sh[2] = 'ሺ';

const VOWEL_ALONE: Record<string, string> = {
  e: 'አ',
  u: 'ኡ',
  i: 'ኢ',
  a: 'አ',
  E: 'ኤ',
  I: 'እ',
  o: 'ኦ',
  A: 'ኣ',
};

function vowelOrderIndex(vowel: string): number {
  if (vowel === 'e') return 0; // 1st order (ግዕዝ)
  if (vowel === 'u') return 1; // 2nd order (ካዕብ)
  if (vowel === 'i') return 2; // 3rd order (ሣልስ)
  if (vowel === 'a') return 3; // 4th order (ራብዕ)
  if (vowel === 'E') return 4; // 5th order (ኃምስ)
  if (vowel === 'I') return 5; // 6th order (ሳድስ)
  if (vowel === 'o') return 6; // 7th order (ሳብዕ)
  return 5;
}

const MULTI_KEYS = ['sh', 'ch', 'kh', 'ny', 'zh', 'ts', 'Tz'];

/**
 * Converts a Latin phonetic string (e.g., "abebe", "selam", "wondimu", "fikir")
 * into Ethiopic/Amharic Unicode characters while leaving already-typed Amharic
 * text, numbers, punctuation, and whitespace completely unchanged.
 */
export function transliterateToAmharic(input: string): string {
  let out = '';
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    // Preserve Ethiopic, digits, spaces, punctuation
    if (!/[A-Za-z]/.test(ch)) {
      out += ch;
      i += 1;
      continue;
    }

    // Check 2-letter consonant digraphs first
    const two = input.slice(i, i + 2);
    const twoLower = two.toLowerCase();
    let consKey: string | null = null;
    if (MULTI_KEYS.includes(two)) {
      consKey = two;
      i += 2;
    } else if (MULTI_KEYS.includes(twoLower)) {
      consKey = twoLower;
      i += 2;
    } else if (twoLower === 'ie') {
      out += 'ኤ';
      i += 2;
      continue;
    } else if (twoLower === 'ea') {
      out += 'ኣ';
      i += 2;
      continue;
    } else if (CONSONANT_ROWS[ch]) {
      consKey = ch;
      i += 1;
    } else if (CONSONANT_ROWS[ch.toLowerCase()]) {
      consKey = ch.toLowerCase();
      i += 1;
    }

    if (consKey) {
      const row = CONSONANT_ROWS[consKey];
      const next2 = input.slice(i, i + 2).toLowerCase();
      const next1 = input[i];

      if (next2 === 'ie' || next2 === 'ee') {
        out += row[4]; // 5th order (e.g., ቤ, ቴ)
        i += 2;
      } else if (next2 === 'ue' || next2 === 'wa' || next2 === 'ua') {
        // Common labialized forms
        const labMap: Record<string, string> = {
          q: 'ቋ',
          k: 'ኳ',
          g: 'ጓ',
          h: 'ኋ',
          b: 'ቧ',
          m: 'ሟ',
          s: 'ሷ',
          r: 'ሯ',
          t: 'ቷ',
          ch: 'ቿ',
          n: 'ኗ',
          z: 'ዟ',
          d: 'ዷ',
          f: 'ፏ',
        };
        if (labMap[consKey]) {
          out += labMap[consKey];
          i += 2;
        } else {
          out += row[5];
        }
      } else if (next1 && ['e', 'u', 'i', 'a', 'o', 'E', 'I'].includes(next1)) {
        out += row[vowelOrderIndex(next1)];
        i += 1;
      } else if (next1 && ['U', 'O', 'A'].includes(next1)) {
        out += row[vowelOrderIndex(next1.toLowerCase())];
        i += 1;
      } else {
        out += row[5]; // 6th order (sads)
      }
      continue;
    }

    // Standalone vowels
    if (VOWEL_ALONE[ch]) {
      const next1 = input[i + 1]?.toLowerCase();
      if (ch.toLowerCase() === 'e' && next1 === 'e') {
        out += 'ኤ';
        i += 2;
      } else {
        out += VOWEL_ALONE[ch];
        i += 1;
      }
      continue;
    }
    if (VOWEL_ALONE[ch.toLowerCase()]) {
      out += VOWEL_ALONE[ch.toLowerCase()];
      i += 1;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

// Ordered consonant base families for the compact touch-friendly Amharic key pad
export const AMHARIC_KEY_FAMILIES: Array<[string, string, string, string, string, string, string]> = [
  ['ሀ', 'ሁ', 'ሂ', 'ሃ', 'ሄ', 'ህ', 'ሆ'],
  ['ለ', 'ሉ', 'ሊ', 'ላ', 'ሌ', 'ል', 'ሎ'],
  ['ሐ', 'ሑ', 'ሒ', 'ሓ', 'ሔ', 'ሕ', 'ሖ'],
  ['መ', 'ሙ', 'ሚ', 'ማ', 'ሜ', 'ም', 'ሞ'],
  ['ሰ', 'ሱ', 'ሲ', 'ሳ', 'ሴ', 'ስ', 'ሶ'],
  ['ረ', 'ሩ', 'ሪ', 'ራ', 'ሬ', 'ር', 'ሮ'],
  ['ሸ', 'ሹ', 'ሺ', 'ሻ', 'ሼ', 'ሽ', 'ሾ'],
  ['ቀ', 'ቁ', 'ቂ', 'ቃ', 'ቄ', 'ቅ', 'ቆ'],
  ['በ', 'ቡ', 'ቢ', 'ባ', 'ቤ', 'ብ', 'ቦ'],
  ['ተ', 'ቱ', 'ቲ', 'ታ', 'ቴ', 'ት', 'ቶ'],
  ['ቸ', 'ቹ', 'ቺ', 'ቻ', 'ቼ', 'ች', 'ቾ'],
  ['ነ', 'ኑ', 'ኒ', 'ና', 'ኔ', 'ን', 'ኖ'],
  ['ኘ', 'ኙ', 'ኚ', 'ኛ', 'ኜ', 'ኝ', 'ኞ'],
  ['አ', 'ኡ', 'ኢ', 'ኣ', 'ኤ', 'እ', 'ኦ'],
  ['ከ', 'ኩ', 'ኪ', 'ካ', 'ኬ', 'ክ', 'ኮ'],
  ['ወ', 'ዉ', 'ዊ', 'ዋ', 'ዌ', 'ው', 'ዎ'],
  ['ዘ', 'ዙ', 'ዚ', 'ዛ', 'ዜ', 'ዝ', 'ዞ'],
  ['ዠ', 'ዡ', 'ዢ', 'ዣ', 'ዤ', 'ዥ', 'ዦ'],
  ['የ', 'ዩ', 'ዪ', 'ያ', 'ዬ', 'ይ', 'ዮ'],
  ['ደ', 'ዱ', 'ዲ', 'ዳ', 'ዴ', 'ድ', 'ዶ'],
  ['ጀ', 'ጁ', 'ጂ', 'ጃ', 'ጄ', 'ጅ', 'ጆ'],
  ['ገ', 'ጉ', 'ጊ', 'ጋ', 'ጌ', 'ግ', 'ጎ'],
  ['ጠ', 'ጡ', 'ጢ', 'ጣ', 'ጤ', 'ጥ', 'ጦ'],
  ['ጨ', 'ጩ', 'ጪ', 'ጫ', 'ጬ', 'ጭ', 'ጮ'],
  ['ጸ', 'ጹ', 'ጺ', 'ጻ', 'ጼ', 'ጽ', 'ጾ'],
  ['ፈ', 'ፉ', 'ፊ', 'ፋ', 'ፌ', 'ፍ', 'ፎ'],
  ['ፐ', 'ፑ', 'ፒ', 'ፓ', 'ፔ', 'ፕ', 'ፖ'],
];
