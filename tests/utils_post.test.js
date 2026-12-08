const test = require('node:test');
const assert = require('node:assert/strict');
const { loadModule } = require('./helpers/load_module.js');

const U = loadModule('scripts/utils.js', { selectors: {} });

test('utils post helpers parse e621ng BasicPost schema', () => {
  const basicPost = {
    id: 6416898,
    uploader_name: 'BlackyUmbre0n',
    files: {
      meta: { md5: '21477c6c2d71bf2e42076f20ebf245e8', ext: 'jpg', size: 904815 },
      original: { width: 3200, height: 2600, url: 'https://static1.e621.net/data/21/47/orig.jpg' },
      preview: { width: 315, height: 256, jpg: 'https://static1.e621.net/data/preview/21/47/prev.jpg', webp: 'https://static1.e621.net/data/preview/21/47/prev.webp' },
      sample: { width: 1046, height: 850, jpg: 'https://static1.e621.net/data/sample/21/47/samp.jpg', webp: 'https://static1.e621.net/data/sample/21/47/samp.webp' }
    },
    stats: {
      score: { up: 33, down: 0, total: 33 },
      fav_count: 36,
      is_favorited: true,
      vote: -1,
      comment_count: 5
    },
    flags: { pending: false, flagged: true, deleted: false },
    has: { parent: false, children: true },
    relationships: { parent_id: null, children: [6416900] },
    tags: ['feral', 'solo']
  };

  assert.equal(U.getPostExt(basicPost), 'jpg');
  assert.equal(U.getPostPreviewUrl(basicPost), 'https://static1.e621.net/data/preview/21/47/prev.jpg');
  assert.equal(U.getPostPreviewWebp(basicPost), 'https://static1.e621.net/data/preview/21/47/prev.webp');
  assert.equal(U.getPostSampleUrl(basicPost), 'https://static1.e621.net/data/sample/21/47/samp.jpg');
  assert.equal(U.getPostFileUrl(basicPost), 'https://static1.e621.net/data/21/47/orig.jpg');
  assert.deepEqual(U.getPostDimensions(basicPost), {
    width: 3200,
    height: 2600,
    size: 904815,
    md5: '21477c6c2d71bf2e42076f20ebf245e8'
  });
  assert.equal(U.getPostScore(basicPost), 33);
  assert.equal(U.getPostFavCount(basicPost), 36);
  assert.equal(U.getPostCommentCount(basicPost), 5);
  assert.equal(U.getPostVote(basicPost), -1);
  assert.equal(U.getPostIsFavorited(basicPost), true);
  assert.equal(U.getPostFlagsString(basicPost), 'flagged');
  assert.equal(U.getPostHasParent(basicPost), false);
  assert.equal(U.getPostHasChildren(basicPost), true);
  assert.equal(U.getPostUploader(basicPost), 'BlackyUmbre0n');
  assert.equal(U.getPostTagString(basicPost), 'feral solo');
});

test('utils post helpers keep backwards compatibility with legacy posts', () => {
  const legacyPost = {
    id: 100,
    uploader: 'artist',
    file: { width: 800, height: 600, ext: 'png', size: 12345, md5: 'abc', url: 'https://static1.e621.net/orig.png' },
    preview: { width: 150, height: 112, url: 'https://static1.e621.net/prev.jpg' },
    sample: { url: 'https://static1.e621.net/samp.jpg' },
    score: { total: -4 },
    fav_count: 12,
    comment_count: 2,
    own_vote: 1,
    is_favorited: false,
    flags: { deleted: true },
    relationships: { parent_id: 99, has_children: false },
    tags: { general: ['tag1'], species: ['tag2'] }
  };

  assert.equal(U.getPostExt(legacyPost), 'png');
  assert.equal(U.getPostPreviewUrl(legacyPost), 'https://static1.e621.net/prev.jpg');
  assert.equal(U.getPostScore(legacyPost), -4);
  assert.equal(U.getPostFavCount(legacyPost), 12);
  assert.equal(U.getPostCommentCount(legacyPost), 2);
  assert.equal(U.getPostVote(legacyPost), 1);
  assert.equal(U.getPostFlagsString(legacyPost), 'deleted');
  assert.equal(U.getPostHasParent(legacyPost), true);
  assert.equal(U.getPostHasChildren(legacyPost), false);
  assert.equal(U.getPostUploader(legacyPost), 'artist');
  assert.equal(U.getPostTagString(legacyPost), 'tag1 tag2');
});