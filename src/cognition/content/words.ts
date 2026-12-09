/**
 * Word of the day: real dictionary words with plain, accurate definitions,
 * written for Swarm (not copied from a dictionary). A few lean toward music,
 * light and making things. Each word fits a dot sign (≤ 12 letters).
 */
export interface Word {
  word: string;
  part: 'noun' | 'verb' | 'adjective';
  meaning: string;
}

export const WORDS: readonly Word[] = [
  { word: 'petrichor', part: 'noun', meaning: 'the earthy smell when rain falls on dry ground' },
  { word: 'serendipity', part: 'noun', meaning: 'finding something good without looking for it' },
  { word: 'ephemeral', part: 'adjective', meaning: 'lasting a very short time' },
  { word: 'luminous', part: 'adjective', meaning: 'giving off light; bright or shining' },
  { word: 'mellifluous', part: 'adjective', meaning: 'sweet and smooth to listen to' },
  { word: 'quixotic', part: 'adjective', meaning: 'idealistic in a way that is unrealistic or impractical' },
  { word: 'halcyon', part: 'adjective', meaning: 'calm and peaceful, often of a happy time remembered' },
  { word: 'ebullient', part: 'adjective', meaning: 'cheerful and full of energy' },
  { word: 'gossamer', part: 'noun', meaning: 'something very light, thin and delicate, like fine cobweb' },
  { word: 'murmuration', part: 'noun', meaning: 'a huge flock of starlings swirling through the sky together' },
  { word: 'nebula', part: 'noun', meaning: 'a cloud of gas and dust in space' },
  { word: 'scintilla', part: 'noun', meaning: 'a tiny trace or spark of something' },
  { word: 'effervescent', part: 'adjective', meaning: 'bubbly; lively and enthusiastic' },
  { word: 'zephyr', part: 'noun', meaning: 'a soft, gentle breeze' },
  { word: 'whimsical', part: 'adjective', meaning: 'playfully odd or fanciful' },
  { word: 'penumbra', part: 'noun', meaning: 'the partly shaded edge around a shadow' },
  { word: 'syzygy', part: 'noun', meaning: 'three bodies in space lined up, like the Sun, Earth and Moon' },
  { word: 'defenestrate', part: 'verb', meaning: 'to throw someone or something out of a window' },
  { word: 'kerfuffle', part: 'noun', meaning: 'a commotion or fuss' },
  { word: 'flummox', part: 'verb', meaning: 'to confuse someone completely' },
  { word: 'brouhaha', part: 'noun', meaning: 'a noisy, overexcited reaction' },
  { word: 'lollygag', part: 'verb', meaning: 'to waste time doing nothing much; to dawdle' },
  { word: 'sonorous', part: 'adjective', meaning: 'having a deep, full, rich sound' },
  { word: 'cadence', part: 'noun', meaning: 'the rhythm and rise and fall of sound, in speech or music' },
  { word: 'crescendo', part: 'noun', meaning: 'a gradual increase in loudness' },
  { word: 'arpeggio', part: 'noun', meaning: 'the notes of a chord played one after another' },
  { word: 'syncopation', part: 'noun', meaning: 'rhythm that stresses beats that are normally weak' },
  { word: 'timbre', part: 'noun', meaning: 'the character of a sound, apart from its pitch and loudness' },
  { word: 'riff', part: 'noun', meaning: 'a short, repeated musical phrase' },
  { word: 'noodle', part: 'verb', meaning: 'to improvise casually on an instrument' },
  { word: 'iterate', part: 'verb', meaning: 'to repeat a process, improving it each time' },
  { word: 'heuristic', part: 'noun', meaning: 'a practical rule of thumb for solving a problem' },
  { word: 'idempotent', part: 'adjective', meaning: 'giving the same result however many times it is applied' },
  { word: 'entropy', part: 'noun', meaning: 'disorder, and the tendency of things to drift toward it' },
  { word: 'emergent', part: 'adjective', meaning: 'arising from many simple parts working together, as a flock from birds' },
  { word: 'flocculent', part: 'adjective', meaning: 'fluffy or woolly, in loose tufts' },
  { word: 'aurora', part: 'noun', meaning: 'shimmering natural lights in the sky near the poles' },
  { word: 'liminal', part: 'adjective', meaning: 'on a threshold; in between one stage and the next' },
  { word: 'ineffable', part: 'adjective', meaning: 'too great or strange to be put into words' },
  { word: 'palimpsest', part: 'noun', meaning: 'something reused or changed that still shows traces of what it was' },
  { word: 'hygge', part: 'noun', meaning: 'a Danish idea of cosy, contented comfort' },
  { word: 'apricity', part: 'noun', meaning: 'the warmth of the sun in winter (a rare, old word)' },
];

/** Same word all day, a different one tomorrow (local date). */
export function wordOfTheDay(date: Date): Word {
  const day = Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000);
  return WORDS[((day % WORDS.length) + WORDS.length) % WORDS.length]!;
}
