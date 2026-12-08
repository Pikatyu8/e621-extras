const test = require('node:test');
const assert = require('node:assert/strict');
const { loadModule } = require('./helpers/load_module.js');

const AI = loadModule('scripts/ai_heuristics.js', {
  utils: {},
  selectors: {},
  net: {},
  dom: {}
});

function buildPngWithTextChunk(key, value) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const data = Buffer.from(`${key}\0${value}`, 'latin1');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const type = Buffer.from('tEXt', 'ascii');
  const crc = Buffer.alloc(4);
  const iendLen = Buffer.alloc(4);
  const iendType = Buffer.from('IEND', 'ascii');
  return new Uint8Array(Buffer.concat([sig, len, type, data, crc, iendLen, iendType]));
}

test('aiHeuristics.parseMetadata extracts PNG tEXt chunks', async () => {
  const png = buildPngWithTextChunk('parameters', '1girl, solo\nNegative prompt: bad\nSteps: 20, CFG scale: 7');
  const meta = await AI.parseMetadata(png, 'png');
  assert.match(meta.pngTextBlob, /parameters: 1girl, solo/);
  assert.match(meta.pngTextBlob, /Steps: 20/);
});

test('aiHeuristics.calculateScore detects Stable Diffusion / NovelAI signals', () => {
  const res = AI.calculateScore({
    pngTextBlob: 'Software: NovelAI\nparameters: masterpiece\nNegative prompt: lowres\nSteps: 28',
    exifData: '',
    xmpData: '',
    jpegComment: '',
    c2paBlob: ''
  }, 'png');

  assert.equal(res.score, 100);
  assert.match(res.reason, /ai generator: novelai/i);
  assert.match(res.reason, /ai parameter tokens found/i);
});

test('aiHeuristics.calculateScore reduces score for camera EXIF without AI signals', () => {
  const res = AI.calculateScore({
    pngTextBlob: '',
    exifData: 'Make: Canon Model: EOS R5 ExposureTime: 1/200',
    xmpData: '',
    jpegComment: '',
    c2paBlob: ''
  }, 'jpg');

  assert.equal(res.score, 0);
  assert.equal(res.reason, 'no ai signals');
});

test('aiHeuristics.calculateScore detects C2PA trainedAlgorithmicMedia', () => {
  const res = AI.calculateScore({
    pngTextBlob: '',
    exifData: '',
    xmpData: '',
    jpegComment: '',
    c2paBlob: 'c2pa.org trainedAlgorithmicMedia'
  }, 'png');

  assert.equal(res.score, 100);
  assert.match(res.reason, /c2pa manifest present/);
  assert.match(res.reason, /c2pa declares ai source/);
});

test('aiHeuristics.calculateScore does not flag Photoshop/camera C2PA without AI source as AI Detected', () => {
  const res = AI.calculateScore({
    pngTextBlob: '',
    exifData: 'Make: Sony Model: ILCE-7M4',
    xmpData: 'c2pa.org digitalCapture',
    jpegComment: '',
    c2paBlob: 'jumbf c2pa.org'
  }, 'jpg');

  assert.ok(res.score < 50, `Expected score < 50, got ${res.score}`);
});

test('aiHeuristics.calculateScore avoids false positives from artist names or generic words', () => {
  const res = AI.calculateScore({
    pngTextBlob: 'Author: Leonardo\nComment: cozy playground sketch, super comfy',
    exifData: 'Artist: Nai',
    xmpData: '',
    jpegComment: 'comfy drawing by Leonardo',
    c2paBlob: ''
  }, 'jpg');

  assert.ok(res.score < 50, `Expected score < 50, got ${res.score}`);
});

test('aiHeuristics.calculateScore still catches generator names inside Software/CreatorTool fields', () => {
  const res = AI.calculateScore({
    pngTextBlob: 'Software: Leonardo',
    exifData: '',
    xmpData: '',
    jpegComment: '',
    c2paBlob: ''
  }, 'png');

  assert.ok(res.score >= 50, `Expected score >= 50, got ${res.score}`);
  assert.match(res.reason, /ai generator: leonardo/i);
});