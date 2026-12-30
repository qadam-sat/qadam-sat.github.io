/* Records the words of the word test (content/vocab-size/items.json) with ElevenLabs: one short mp3 per word, in english/audio/.
   Run source/build.py afterwards. Listen to every new recording: a single short word sometimes comes out wrong.

     node source/english/record-words.mjs                      what is missing and how many characters it costs (makes nothing)
     node source/english/record-words.mjs --make               record every missing word, once
     node source/english/record-words.mjs --make --only=a,b    record these words again

   Needs ffmpeg and Node 22+. The key is read from ELEVENLABS_API_KEY; where a proxy adds the key, any dummy value works.
   Behind a proxy, also set NODE_USE_ENV_PROXY=1. */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), out = path.resolve(here, '../../english/audio');
const VOICE = 'Xb7hH8MSUJpSbSDYk0k2', MODEL = 'eleven_multilingual_v2';   // Alice, British
const OTHER = { deter: 'onwK4e9ZLuTAKqWW03F9', yawn: 'onwK4e9ZLuTAKqWW03F9' };   // Daniel, British: Alice says these two unclearly
const args = process.argv.slice(2), only = (args.find(a => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
const words = JSON.parse(fs.readFileSync(path.join(here, 'content/vocab-size/items.json'), 'utf8')).items.map(x => x.id);
for (const w of only) if (!words.includes(w)) throw new Error('Not a word in the test: ' + w);
const file = w => path.join(out, w + '.mp3'), say = w => w[0].toUpperCase() + w.slice(1) + '.';
const todo = only.length ? only : words.filter(w => !fs.existsSync(file(w)));
console.log(`${words.length} words, ${todo.length} to record, ${todo.reduce((n, w) => n + say(w).length, 0)} characters`);
if (args.includes('--make')) {
  fs.mkdirSync(out, { recursive: true });
  for (const w of todo) {
    const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${OTHER[w] || VOICE}?output_format=mp3_44100_128`, { method: 'POST',
      headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY || '', 'content-type': 'application/json' },
      body: JSON.stringify({ model_id: MODEL, text: say(w), voice_settings: { stability: 0.75, similarity_boost: 0.75, speed: 0.9 } }) });
    if (!r.ok) throw new Error(`ElevenLabs ${r.status}: ${(await r.text()).slice(0, 400)}`);
    // Cut the silence at both ends, make every word equally loud, and save as a small mono mp3.
    const trim = 'silenceremove=start_periods=1:start_threshold=-55dB:start_silence=0.08';
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', 'pipe:0', '-af', `${trim},areverse,${trim},areverse,loudnorm=I=-18:TP=-2:LRA=11,apad=pad_dur=0.15`,
      '-ar', '44100', '-ac', '1', '-b:a', '64k', '-map_metadata', '-1', file(w)], { input: Buffer.from(await r.arrayBuffer()) });
    console.log(w);
  }
}
