// node --test worker/   (parsing and request building only; no network)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTags, searchParams, searchUrl, tagUrl, decodeEntities } from './tags.js';

// Shaped like the API's answer (made-up tags).
const XML = `<?xml version="1.0" encoding="UTF-8" ?>
<tags available="57" count="3" stamp="2026-12-03 09:50:44">
   <tag index="1">
      <id>101</id>
      <Title>&#039;Til We Ring</Title>
      <AltTitle />
      <Version>Low version</Version>
      <Arranger>Pat Example &amp; Co</Arranger>
      <Parts>4</Parts>
      <Type>Barbershop</Type>
      <Rating>3.14159</Rating>
      <RatingCount>12</RatingCount>
      <SheetMusic type="pdf">https://www.barbershoptags.com/dbaction.php?action=DownloadFile&amp;dbase=tags&amp;id=101&amp;fldname=SheetMusic</SheetMusic>
      <Notation type="mxl">https://www.barbershoptags.com/dbaction.php?action=DownloadFile&amp;dbase=tags&amp;id=101&amp;fldname=Notation</Notation>
   </tag>
   <tag index="2">
      <id>102</id>
      <Title>Only a PDF</Title>
      <Arranger />
      <Parts>4</Parts>
      <Rating />
      <SheetMusic type="pdf">https://example.org/a.pdf</SheetMusic>
      <Notation type="mscz">https://example.org/a.mscz</Notation>
   </tag>
   <tag index="3">
      <id>103</id>
      <Title>A Picture</Title>
      <Parts>5</Parts>
      <SheetMusic type="JPG">https://example.org/a.jpg</SheetMusic>
      <Notation />
   </tag>
</tags>`;

test('parses tags, entities and what the app can read', () => {
	const r = parseTags(XML);
	assert.equal(r.available, 57);
	assert.equal(r.tags.length, 3);
	const [a, b, c] = r.tags;
	assert.equal(a.title, "'Til We Ring");
	assert.equal(a.arranger, 'Pat Example & Co');
	assert.equal(a.rating, 3.14);
	assert.equal(a.notation.type, 'mxl');
	assert.match(a.sheet.url, /&id=101&/);
	assert.equal(a.readable, 'musicxml');
	assert.equal(a.url, "https://www.barbershoptags.com/tag-101-'Til-We-Ring");
	assert.equal(b.arranger, '');
	assert.equal(b.rating, null);
	assert.equal(b.readable, 'pdf');
	assert.equal(c.sheet.type, 'jpg');
	assert.equal(c.readable, null);
	assert.equal(c.parts, 5);
});

test('refuses an answer that is not tag data', () => {
	assert.throws(() => parseTags('<html>Oops</html>'), /isn’t tag data/);
});

test('search parameters are clamped and passed on', () => {
	const p = searchParams(new URL('http://x/api/tags/search?q=%20sweet%20%20adeline%20&start=0&n=500'));
	assert.deepEqual(p, { q: 'sweet adeline', start: 1, n: 40, parts: 4, sort: 'downloaded' });
	const u = new URL(searchUrl(p));
	assert.equal(u.searchParams.get('q'), 'sweet adeline');
	assert.equal(u.searchParams.get('Parts'), '4');
	assert.equal(u.searchParams.get('Sortby'), 'Downloaded');
	assert.equal(u.searchParams.get('client'), 'RingTheory');
	const any = searchParams(new URL('http://x/?parts=any&sort=rating'));
	assert.equal(any.parts, null);
	assert.equal(new URL(searchUrl(any)).searchParams.has('Parts'), false);
	assert.equal(new URL(searchUrl(any)).searchParams.get('Sortby'), 'Rating');
});

test('tag page links and entity decoding', () => {
	assert.equal(tagUrl(7, 'Lost (52Eighty Version)'), 'https://www.barbershoptags.com/tag-7-Lost-(52Eighty-Version)');
	assert.equal(tagUrl(8, ''), 'https://www.barbershoptags.com/tag-8-tag');
	assert.equal(decodeEntities('&lt;a&gt; &#x41;&#66; &bogus;'), '<a> AB &bogus;');
});
