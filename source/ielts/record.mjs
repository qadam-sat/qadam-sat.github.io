/* Makes the listening recordings with ElevenLabs: one mp3 per script, in ielts/audio/. Run source/build.py afterwards.

     node source/ielts/record.mjs                 what is missing and how many characters it costs (makes nothing)
     node source/ielts/record.mjs --voices        the voices this account can use
     node source/ielts/record.mjs --make          record everything that is missing
     node source/ielts/record.mjs --make --only=<key>[,<key>]    only these scripts (add --again to replace a recording)

   A file is named after the words of its script, so an edited script counts as missing until it is recorded again.
   Needs ffmpeg and Node 22+. The key is read from ELEVENLABS_API_KEY; where a proxy adds the key, any dummy value works.
   Behind a proxy, also set NODE_USE_ENV_PROXY=1. Voices are chosen in voices.json. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), out = path.resolve(here, '../../ielts/audio');
const args = process.argv.slice(2), has = a => args.includes('--' + a), opt = a => (args.find(x => x.startsWith(`--${a}=`)) || '').split('=')[1];
const CFG = JSON.parse(fs.readFileSync(path.join(here, 'voices.json'), 'utf8'));
const LIMIT = 2000;   // characters ElevenLabs takes in one dialogue request

// The same function is in source/app.html: change both together.
function auKey(lines){ const s=JSON.stringify(lines); let a=0xdeadbeef, b=0x41c6ce57; for(let i=0;i<s.length;i++){ const c=s.charCodeAt(i); a=Math.imul(a^c,2654435761); b=Math.imul(b^c,1597334677); }
  a=Math.imul(a^(a>>>16),2246822507)^Math.imul(b^(b>>>13),3266489909); b=Math.imul(b^(b>>>16),2246822507)^Math.imul(a^(a>>>13),3266489909);
  return (b>>>0).toString(16).padStart(8,'0')+(a>>>0).toString(16).padStart(8,'0'); }

function scripts(){
  const files = ['content.js', 'plus.js', 'extra.js', 'mock.js'].map(f => path.join(here, f)).filter(f => fs.existsSync(f));
  const code = files.map(f => fs.readFileSync(f, 'utf8')).join('\n');
  const names = [...code.matchAll(/^const ([A-Z]\w*) = [[{]/gm)].map(m => m[1]);
  const found = new Map(), seen = new Set();
  const walk = o => { if (!o || typeof o !== 'object' || seen.has(o)) return; seen.add(o);
    if (Array.isArray(o.au) && o.au.length) found.set(auKey(o.au), o.au);
    Object.values(o).forEach(walk); };
  walk(vm.runInNewContext(code + `\n;[${names.join(',')}]`, {}));
  return found;
}

const size = au => au.reduce((n, l) => n + l[1].length, 0);
// The same script always gets the same voices; different scripts get different ones.
function cast(key, au){ const n = parseInt(key.slice(0, 8), 16), who = {}, used = new Set();
  for (const s of ['W', 'M', 'N']) if (au.some(l => l[0] === s)) { const list = CFG.voices[s].filter(v => !used.has(v.id)); who[s] = list[n % list.length].id; used.add(who[s]); }
  return who; }

async function api(url, body){
  const r = await fetch('https://api.elevenlabs.io' + url, { method: body ? 'POST' : 'GET', headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY || '', 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  if (!r.ok) throw new Error(`ElevenLabs ${r.status}: ${(await r.text()).slice(0, 400)}`);
  return r;
}

async function record(key, au){
  const who = cast(key, au), parts = [[]];
  for (const l of au) { if (l[1].length > LIMIT) throw new Error('One line is longer than ' + LIMIT + ' characters'); if (size(parts.at(-1)) + l[1].length > LIMIT) parts.push([]); parts.at(-1).push(l); }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rec-'));
  try {
    const files = [];
    for (const [i, p] of parts.entries()) {
      const r = await api('/v1/text-to-dialogue?output_format=mp3_44100_128', { model_id: CFG.model, seed: parseInt(key.slice(0, 7), 16), inputs: p.map(([s, text]) => ({ text, voice_id: who[s] })) });
      const f = path.join(tmp, i + '.mp3'); fs.writeFileSync(f, Buffer.from(await r.arrayBuffer())); files.push(f);
    }
    // Join the pieces with a short pause, make every recording equally loud, and save as small mono mp3.
    const pads = files.map((_, i) => `[${i}:a]aresample=44100,aformat=channel_layouts=mono${i < files.length - 1 ? ',apad=pad_dur=0.4' : ''}[a${i}]`).join(';');
    fs.mkdirSync(out, { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-y', ...files.flatMap(f => ['-i', f]), '-filter_complex', `${pads};${files.map((_, i) => `[a${i}]`).join('')}concat=n=${files.length}:v=0:a=1,loudnorm=I=-18:TP=-2:LRA=11[o]`,
      '-map', '[o]', '-ar', '44100', '-ac', '1', '-b:a', '64k', '-map_metadata', '-1', path.join(out, key + '.mp3')]);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

if (has('voices')) {
  for (const v of (await (await api('/v1/voices')).json()).voices) console.log(v.voice_id, v.name, JSON.stringify(v.labels || {}));
} else {
  const all = scripts(), only = opt('only') && opt('only').split(',');
  if (!only && args.some(x => x.startsWith('--only'))) throw new Error('--only needs at least one key');
  if (only) for (const k of only) if (!all.has(k)) throw new Error('No script with key ' + k);
  const todo = [...all].filter(([k]) => (!only || only.includes(k)) && (has('again') && only || !fs.existsSync(path.join(out, k + '.mp3'))));
  console.log(`${all.size} scripts, ${todo.length} to record, ${todo.reduce((n, [, au]) => n + size(au), 0)} characters`);
  for (const [k, au] of todo) {
    console.log(k, size(au), au[0][1].slice(0, 60));
    if (has('make')) await record(k, au);
  }
  const old = fs.existsSync(out) ? fs.readdirSync(out).filter(f => f.endsWith('.mp3') && !all.has(f.slice(0, -4))) : [];
  if (old.length) console.log('No longer used, can be deleted:', old.join(' '));
}
