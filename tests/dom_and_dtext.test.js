const test = require('node:test');
const assert = require('node:assert/strict');
const { loadModule } = require('./helpers/load_module.js');

const D = loadModule('scripts/ui/dom.js');
const DText = loadModule('scripts/ui/dtext.js', { dom: D });

test('dom.escapeHtml escapes HTML and attribute special chars', () => {
  assert.equal(D.escapeHtml('<script>"\'&</script>'), '&lt;script&gt;&quot;&#39;&amp;&lt;/script&gt;');
  assert.equal(D.escapeHtml(null), '');
  assert.equal(D.escapeHtml(undefined), '');
});

test('dom.formatCount formats integers, thousands, millions and invalid values', () => {
  assert.equal(D.formatCount(null), '0');
  assert.equal(D.formatCount('abc'), '0');
  assert.equal(D.formatCount(42), '42');
  assert.equal(D.formatCount(1500), '1.5k');
  assert.equal(D.formatCount(2000), '2k');
  assert.equal(D.formatCount(1250000), '1.3m');
});

test('dtext.parseDText escapes raw HTML to prevent XSS', () => {
  const out = DText.parseDText('<img src=x onerror=alert(1)> [b]safe[/b]');
  assert.match(out, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(out, /<strong>safe<\/strong>/);
});

test('dtext.parseDText preserves [code] and inline `code` without parsing inner tags', () => {
  const out = DText.parseDText('[code][b]not bold[/b][/code]\n\ninline `[i]x[/i]`');
  assert.match(out, /<pre class="dtext-code"><code>\[b\]not bold\[\/b\]<\/code><\/pre>/);
  assert.match(out, /<code class="inline-code">\[i\]x\[\/i\]<\/code>/);
});

test('dtext.parseDText parses links, wiki links, quotes, lists and post/user/topic refs', () => {
  const out = DText.parseDText([
    'h2#sec. Title',
    '"site":https://e621.net/posts',
    '[[wiki_page|Wiki]]',
    'post #123 user #45 topic #6',
    '* item 1',
    '** nested',
    '[quote]hello[/quote]'
  ].join('\n'));

  assert.match(out, /<h2 id="sec">Title<\/h2>/);
  assert.match(out, /<a href="https:\/\/e621\.net\/posts" rel="nofollow noreferrer" target="_blank">site<\/a>/);
  assert.match(out, /<a href="\/wiki_pages\/show_or_new\?title=wiki_page">Wiki<\/a>/);
  assert.match(out, /<a href="\/posts\/123">post #123<\/a>/);
  assert.match(out, /<a href="\/users\/45">user #45<\/a>/);
  assert.match(out, /<a href="\/forum_topics\/6">topic #6<\/a>/);
  assert.match(out, /<ul>\n<li>item 1<\/li>\n<ul>\n<li>nested<\/li>\n<\/ul>\n<\/ul>/);
  assert.match(out, /<blockquote class="dtext-quote">\n<p>hello<\/p>\n<\/blockquote>/);
});