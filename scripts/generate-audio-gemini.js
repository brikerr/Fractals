#!/usr/bin/env node
// Generate the story tour narration with Gemini text-to-speech.
//
// Usage:
//   export GEMINI_API_KEY=...            # never commit this; .env is gitignored
//   node scripts/generate-audio-gemini.js                 # all chapters
//   node scripts/generate-audio-gemini.js story-03   # one or more chapter ids
//   node scripts/generate-audio-gemini.js --force         # re-synthesize even if a .wav exists
//
// Each chapter's raw Gemini output is cached as audio/tts-cache/<id>.wav
// (gitignored; kept apart from the ambient-sound .wav files in audio/).
// Chapters that already have a .wav are not sent to the API again, so after a
// failure you can simply re-run the same command: only the missing chapters
// are generated, and every cached .wav is (re)converted to .mp3.
//
// The free tier allows only a few TTS requests per minute, so requests are
// spaced out (GEMINI_TTS_DELAY_MS, default 21000) and a 429 is retried after
// the delay the API asks for, up to 5 times.
//
// Optional env vars:
//   GEMINI_TTS_MODEL  default gemini-3.8-flash-tts (or gemini-3.8-flash-lite-tts)
//   GEMINI_TTS_VOICE  default Charon (any prebuilt voice: Kore, Puck, Aoede, ...)
//   GEMINI_TTS_STYLE  delivery direction passed as speech_metadata.style
//
// Gemini returns 24 kHz mono 16-bit WAV. If ffmpeg is on PATH the WAV is
// converted to audio/<id>.mp3 (what index.html loads); otherwise the WAV is
// left in audio/tts-cache/; install ffmpeg (macOS: brew install ffmpeg) and re-run.
//
// Docs: https://ai.google.dev/gemini-api/docs/generate-content/speech-generation
// Requires Node 18+ (global fetch).

var fs = require('fs');
var path = require('path');
var childProcess = require('child_process');
var chapters = require('./narration');

var API_KEY = process.env.GEMINI_API_KEY;
var MODEL = process.env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-tts';
var VOICE = process.env.GEMINI_TTS_VOICE || 'Charon';
var STYLE = process.env.GEMINI_TTS_STYLE ||
  'calm, unhurried documentary narrator; quietly amazed, like a mathematician showing a friend something beautiful';

if (!API_KEY) {
  console.error('Error: set GEMINI_API_KEY (get one at https://aistudio.google.com/apikey).');
  process.exit(1);
}
if (typeof fetch !== 'function') {
  console.error('Error: Node 18 or newer is required.');
  process.exit(1);
}

var OUTPUT_DIR = path.join(__dirname, '..', 'audio');
var CACHE_DIR = path.join(OUTPUT_DIR, 'tts-cache');
if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });

var DELAY_MS = Number(process.env.GEMINI_TTS_DELAY_MS || 21000);
var MAX_RETRIES = 5;
var args = process.argv.slice(2);
var FORCE = args.indexOf('--force') !== -1;
var only = args.filter(function(a) { return a.slice(0, 2) !== '--'; });
var todo = only.length ? chapters.filter(function(c) { return only.indexOf(c.id) !== -1; }) : chapters;
if (!todo.length) {
  console.error('No matching chapters. Ids: ' + chapters.map(function(c) { return c.id; }).join(', '));
  process.exit(1);
}

function hasFfmpeg() {
  try { childProcess.execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; }
  catch (e) { return false; }
}

// Wrap raw 16-bit PCM in a WAV header, in case the API returns headerless L16.
function pcmToWav(pcm, sampleRate) {
  var h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(sampleRate, 24); h.writeUInt32LE(sampleRate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

function sleep(ms) { return new Promise(function(r) { setTimeout(r, ms); }); }

// Seconds the API asks us to wait, from RetryInfo ("37s") or the message text.
function retryAfterMs(res, text) {
  var m = text.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/) || text.match(/retry in (\d+(?:\.\d+)?)\s*s/i);
  if (m) return Math.ceil(Number(m[1]) * 1000) + 1000;
  var h = Number(res.headers.get('retry-after'));
  return h > 0 ? h * 1000 : 0;
}

async function synth(chapter) {
  for (var attempt = 0; ; attempt++) {
    try { return await synthOnce(chapter); }
    catch (e) {
      if (e.status !== 429 || attempt >= MAX_RETRIES) throw e;
      var wait = e.retryMs || Math.min(60000, DELAY_MS * Math.pow(2, attempt));
      process.stdout.write('rate limited, waiting ' + Math.round(wait / 1000) + 's... ');
      await sleep(wait);
    }
  }
}

async function synthOnce(chapter) {
  var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + MODEL + ':generateContent';
  var body = {
    contents: [{ role: 'user', parts: [{ text: chapter.text, speech_metadata: { style: STYLE } }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: { voiceConfig: { voice: VOICE } }
    }
  };
  var res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': API_KEY },
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    var text = await res.text();
    var err = new Error('HTTP ' + res.status + ': ' + text.slice(0, 500));
    err.status = res.status;
    err.retryMs = res.status === 429 ? retryAfterMs(res, text) : 0;
    throw err;
  }
  var json = await res.json();
  var part = json.candidates && json.candidates[0] && json.candidates[0].content &&
    (json.candidates[0].content.parts || []).find(function(p) { return p.inlineData && p.inlineData.data; });
  if (!part) throw new Error('No audio in response: ' + JSON.stringify(json).slice(0, 500));
  var buf = Buffer.from(part.inlineData.data, 'base64');
  var mime = part.inlineData.mimeType || '';
  if (buf.slice(0, 4).toString() !== 'RIFF') {
    var rate = Number((mime.match(/rate=(\d+)/) || [])[1]) || 24000;
    buf = pcmToWav(buf, rate);
  }
  return buf;
}

(async function main() {
  var ffmpeg = hasFfmpeg();
  console.log('Gemini TTS — model ' + MODEL + ', voice ' + VOICE);
  console.log('Output: ' + OUTPUT_DIR + (ffmpeg ? ' (mp3 via ffmpeg)' : ' (wav; install ffmpeg for mp3)'));
  console.log('---');
  var failed = 0;
  var lastRequest = 0;
  for (var i = 0; i < todo.length; i++) {
    var ch = todo[i];
    var wavPath = path.join(CACHE_DIR, ch.id + '.wav');
    var mp3Path = path.join(OUTPUT_DIR, ch.id + '.mp3');
    process.stdout.write(ch.id + ': ');
    try {
      if (!FORCE && fs.existsSync(wavPath)) {
        process.stdout.write('using cached wav... ');
      } else {
        var since = Date.now() - lastRequest;
        if (lastRequest && since < DELAY_MS) {
          process.stdout.write('pacing ' + Math.round((DELAY_MS - since) / 1000) + 's... ');
          await sleep(DELAY_MS - since);
        }
        process.stdout.write('generating... ');
        lastRequest = Date.now();
        fs.writeFileSync(wavPath, await synth(ch));
        lastRequest = Date.now();
      }
      if (ffmpeg) {
        childProcess.execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', wavPath,
          '-codec:a', 'libmp3lame', '-b:a', '128k', '-ac', '1', mp3Path]);
        console.log('saved ' + path.basename(mp3Path) + ' (' + Math.round(fs.statSync(mp3Path).size / 1024) + ' KB)');
      } else {
        console.log('saved tts-cache/' + path.basename(wavPath));
      }
    } catch (e) {
      failed++;
      console.log('FAILED\n  ' + e.message);
    }
  }
  if (failed) console.log('\n' + failed + ' chapter(s) failed. Re-run the same command to retry just those.');
  else console.log(ffmpeg ? '\nAll chapters ready as mp3.' : '\nAll chapters saved as wav. Install ffmpeg and re-run to convert them to mp3 (no new API calls).');
  process.exit(failed ? 1 : 0);
})();
