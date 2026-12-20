import test from 'node:test';
import assert from 'node:assert/strict';
import { stripJs, stripCss, stripHtml, remaining } from './strip-comments.mjs';

test('js: line and block comments go, strings and regexes stay', () => {
  const src = [
    'var a = "http://x.test/*not*/"; // note',
    '// a whole line',
    "var b = 'it''s'.length / 2; /* tail */",
    'var c = /\\/\\/[/*]/g.test(a) ? 1 : 0;',
    'var d = `a // b ${ { x: "/*" }.x } c`;',
    'if (x) { /* only */ }',
    'return /re\\/x/i;',
  ].join('\n');
  const out = stripJs(src);
  assert.equal(out, [
    'var a = "http://x.test/*not*/";',
    "var b = 'it''s'.length / 2;",
    'var c = /\\/\\/[/*]/g.test(a) ? 1 : 0;',
    'var d = `a // b ${ { x: "/*" }.x } c`;',
    'if (x) { }',
    'return /re\\/x/i;',
  ].join('\n'));
  assert.equal(remaining('a.js', out), 0);
});

test('js: a block comment between tokens keeps them apart, a multi-line one keeps the line break', () => {
  assert.equal(stripJs('a/**/b'), 'a b');
  assert.equal(stripJs('return /*\n*/ x'), 'return \nx');
});

test('js: a leading licence block stays', () => {
  const src = '// Copyright (c) 2009 Someone\n// Licensed under the MIT license\nvar q = 1; // gone\n';
  assert.equal(stripJs(src), '// Copyright (c) 2009 Someone\n// Licensed under the MIT license\nvar q = 1;\n');
  assert.equal(stripJs('/*! keep me */\nx(); /* not me */'), '/*! keep me */\nx();');
});

test('css: comments go, strings with comment-like text stay', () => {
  const src = '/* head */\na { content: "/* no */"; color: red; } /* tail */\n  /* line */\nb{x:1}';
  assert.equal(stripCss(src), 'a { content: "/* no */"; color: red; }\nb{x:1}');
});

test('html: comments go everywhere but inside attributes, scripts and styles are stripped in their own language', () => {
  const src = [
    '<!-- top -->',
    '<p title="<!-- keep -->">Hi</p> <!-- trailing -->',
    '<script>var u = "<!-- s -->"; // js note',
    '</script>',
    '<script type="application/ld+json">{"u":"https://x.test/"}</script>',
    '<style>/* c */ a{b:c}</style>',
    '<textarea><!-- typed --></textarea>',
    '<div><!-- inside --></div>',
  ].join('\n');
  const out = stripHtml(src);
  assert.equal(out, [
    '<p title="<!-- keep -->">Hi</p>',
    '<script>var u = "<!-- s -->";',
    '</script>',
    '<script type="application/ld+json">{"u":"https://x.test/"}</script>',
    '<style>a{b:c}</style>',
    '<textarea><!-- typed --></textarea>',
    '<div></div>',
  ].join('\n'));
  assert.equal(remaining('a.html', out), 0);
});

test('html: a multi-line comment on its own lines leaves no blank lines', () => {
  assert.equal(stripHtml('<a>\n  <!-- one\n  two -->\n</a>'), '<a>\n</a>');
});

test('svg: XML comments go', () => {
  assert.equal(stripHtml('<svg><!-- Generator --><path d="M0 0"/></svg>'), '<svg><path d="M0 0"/></svg>');
});
