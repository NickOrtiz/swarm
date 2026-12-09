/**
 * A small catalogue of original experiment patterns (written for Swarm).
 * Each needs certain domains and is filled in from the owner's notes.
 * Placeholders: {project} = most relevant project note title,
 * {note} = most relevant knowledge note title.
 */
export const DOMAINS = ['music', 'ai', 'video', 'visual', 'code', 'writing'] as const;
export type Domain = (typeof DOMAINS)[number];

export const DOMAIN_WORDS: Record<Domain, readonly string[]> = {
  music: ['guitar', 'riff', 'music', 'song', 'chord', 'pedal', 'loop', 'audio', 'sound', 'bass', 'drum', 'tuning', 'melody', 'band', 'synth', 'theremin'],
  ai: ['ai', 'model', 'ml', 'llm', 'machine', 'learning', 'generative', 'neural', 'agent', 'prompt', 'classifier'],
  video: ['video', 'film', 'youtube', 'camera', 'shot', 'obs', 'edit', 'clip', 'shorts', 'reel', 'record', 'stream'],
  visual: ['particle', 'particles', 'visual', 'animation', 'mote', 'canvas', 'shape', 'colour', 'color', 'light', 'design'],
  code: ['code', 'web', 'javascript', 'typescript', 'app', 'browser', 'api', 'script', 'program'],
  writing: ['story', 'script', 'narrative', 'write', 'writing', 'poem', 'character', 'blog'],
};

export interface Pattern {
  id: string;
  needs: readonly Domain[];
  title: string;
  pitch: string;
  effort: 'an evening' | 'a weekend' | 'a week';
  beats: readonly string[];
  shots: ReadonlyArray<readonly [shot: string, framing: string, seconds: number]>;
  firstStep: string;
}

export const PATTERNS: readonly Pattern[] = [
  {
    id: 'riff-to-particles',
    needs: ['music', 'visual', 'video'],
    title: 'Riff → particles split-screen',
    pitch: 'Play one riff and let Mote dance to it live; film guitar and particles side by side so the visuals come for free in every {project} video.',
    effort: 'an evening',
    beats: ['Cold open: the particles at rest', 'First note: the swarm jolts awake', 'Riff loop: guitar left, Mote right', 'Big ending chord: the swarm bursts and settles', 'End card: the riff name in dots'],
    shots: [
      ['Mote idle, screen capture', 'full frame', 3],
      ['Hands on the fretboard', 'overhead close-up', 8],
      ['Split-screen guitar | Mote', 'side by side', 20],
      ['Final chord + burst', 'split-screen', 6],
      ['Riff title as a dot sign', 'full frame', 3],
    ],
    firstStep: 'Set OBS to two sources (camera + browser window) side by side and record one take of any riff.',
  },
  {
    id: 'call-and-response',
    needs: ['music', 'ai'],
    title: 'Call and response with a machine',
    pitch: 'Record four bars, let a model (or Mote’s onset detector, offline) pick the accents, then answer them on guitar. A duet where you never know the next phrase.',
    effort: 'a weekend',
    beats: ['Play the call (4 bars)', 'Machine marks accents / suggests a response', 'Play your answer', 'Repeat with the roles swapped', 'Keep the best exchange'],
    shots: [
      ['You playing the call', 'medium', 10],
      ['Screen: accents appearing', 'screen capture', 6],
      ['Your answer', 'close-up', 10],
      ['Both phrases back to back', 'split-screen', 15],
    ],
    firstStep: 'Record a 4-bar call and note where the onsets land in the Lab audio readout.',
  },
  {
    id: 'teach-the-dots-a-chord',
    needs: ['music', 'ai', 'visual'],
    title: 'Teach the dots a chord',
    pitch: 'Give each chord quality its own formation (major = open ring, minor = drooping cloud) and see if a classifier can make Mote “read” your progression.',
    effort: 'a week',
    beats: ['Pick three chord qualities', 'Design one formation per quality', 'Label a few recordings by hand', 'Try a simple classifier', 'Play a progression and watch'],
    shots: [
      ['Each chord + its formation', 'split-screen', 5],
      ['Labelled clips on screen', 'screen capture', 6],
      ['Full progression performance', 'split-screen', 25],
    ],
    firstStep: 'Sketch the three formations on paper and note which Mote sign or symbol is closest.',
  },
  {
    id: 'prompt-to-practical',
    needs: ['ai', 'video'],
    title: 'Prompt storyboard, practical shoot',
    pitch: 'Ask a model for a 6-panel storyboard, then shoot every panel practically at your desk — no generated footage. Compare the plan with what reality allowed.',
    effort: 'a weekend',
    beats: ['Write a one-line premise', 'Get a 6-panel storyboard', 'Shoot each panel with what you have', 'Cut plan vs. result side by side'],
    shots: [
      ['Storyboard panel on screen', 'screen capture', 3],
      ['Matching practical shot', 'as storyboarded', 4],
      ['Plan vs result', 'split-screen', 12],
    ],
    firstStep: 'Write the one-line premise; keep it to one location and one prop.',
  },
  {
    id: 'one-note-explainer',
    needs: ['video', 'writing'],
    title: '60-second note explainer',
    pitch: 'Turn one of your notes ({note}) into a 60-second explainer where Mote shows each key idea as a sign or shape and you narrate.',
    effort: 'an evening',
    beats: ['Hook: the problem in one sentence', 'Three key points from the note', 'One concrete example', 'The takeaway as a dot sign'],
    shots: [
      ['Hook, to camera', 'medium', 6],
      ['Key point + Mote sign', 'screen capture', 12],
      ['Example', 'screen or desk', 15],
      ['Takeaway sign', 'full frame', 4],
    ],
    firstStep: 'Pick the note and cut it to three bullet points you can say out loud.',
  },
  {
    id: 'dev-log-episode',
    needs: ['code', 'video'],
    title: 'Behind the swarm: dev-log episode',
    pitch: 'A short dev log for {project}: show one bug, one fix, one delight — recorded in a single OBS scene.',
    effort: 'an evening',
    beats: ['What I wanted', 'What broke (show it)', 'The fix in one line', 'The result, in motion'],
    shots: [
      ['Intro to camera', 'medium', 5],
      ['Bug on screen', 'screen capture', 10],
      ['Code diff', 'screen capture', 8],
      ['Final result', 'full frame', 10],
    ],
    firstStep: 'Pick the most recent visible change and record before/after captures.',
  },
  {
    id: 'pedal-a-day',
    needs: ['music', 'video'],
    title: 'One sound, seven days',
    pitch: 'Same riff every day for a week, one change each day (tuning, pedal, amp, room). A visual diary of how small changes reshape a sound — ready-made {project} episodes.',
    effort: 'a week',
    beats: ['Day 1: dry', 'Days 2–6: one change each', 'Day 7: everything you liked', 'Compilation'],
    shots: [
      ['Daily take', 'same framing every day', 30],
      ['Change being made', 'close-up', 4],
      ['Compilation montage', 'mixed', 40],
    ],
    firstStep: 'Fix the camera position and mark it with tape so every day matches.',
  },
  {
    id: 'character-sketch',
    needs: ['writing', 'visual'],
    title: 'A nonverbal character sketch',
    pitch: 'Write a 5-beat scene for a character who never speaks and perform it with particle shapes only — a test of how much a silhouette can say.',
    effort: 'an evening',
    beats: ['Want', 'Obstacle', 'Attempt', 'Surprise', 'Resolution'],
    shots: [['Each beat as a formation', 'full frame', 6]],
    firstStep: 'Write the five beats as one line each, with no dialogue.',
  },
];
