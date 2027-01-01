import assert from 'node:assert/strict';
import {test} from 'node:test';
import {inline, isRule, parse, webLinks} from '../../core/markdown.js';

const LETTERS = {bold: 'B', italic: 'I', strike: 'S', code: 'C', highlight: 'H', tag: 'T', link: 'L', wikilink: 'W'};

/** Renders styles as tags so expectations are readable. */
function show(source) {
    const {text, spans} = inline(source);
    let out = '';
    for (let i = 0; i <= text.length; i++) {
        for (const span of spans.filter(it => it.end === i).sort((a, b) => b.start - a.start))
            out += `</${LETTERS[span.style]}>`;
        for (const span of spans.filter(it => it.start === i).sort((a, b) => b.end - a.end))
            out += `<${LETTERS[span.style]}>`;
        out += text[i] ?? '';
    }
    return out;
}

const tasksOf = text => parse(text).filter(block => block.type === 'task');

test('inline styles', () => {
    assert.equal(show('a **b** *c* _d_ ~~e~~ ==f== `g*h*`'), 'a <B>b</B> <I>c</I> <I>d</I> <S>e</S> <H>f</H> <C>g*h*</C>');
    assert.equal(show('*a **b** c*'), '<I>a <B>b</B> c</I>');
    assert.equal(show('**a *b***'), '<B>a <I>b</I></B>');
    assert.deepEqual(inline('***x***').spans.map(it => it.style).sort(), ['bold', 'italic']);
    assert.equal(show('snake_case_name 2 * 3 * 4 ** x'), 'snake_case_name 2 * 3 * 4 ** x');
    assert.equal(show('\\*not\\* `'), '*not* `');
    assert.equal(show('a %%hidden%% b'), 'a  b');
});

test('links and tags', () => {
    assert.deepEqual(inline('see [site](https://x.org/a_(b)) [[Note#H|alias]]').spans, [
        {start: 4, end: 8, style: 'link', target: 'https://x.org/a_(b)'},
        {start: 9, end: 14, style: 'wikilink', target: 'Note#H'},
    ]);
    assert.equal(show('https://a.b/c_d.'), '<L>https://a.b/c_d</L>.');
    assert.equal(show('#work/now a#b #1'), '<T>#work/now</T> a#b #1');
    assert.equal(show('[ not a link ] (x)'), '[ not a link ] (x)');
    assert.equal(show('![[pic.png|200]]'), '<W>pic.png</W>');
    assert.equal(show('wow![ really'), 'wow![ really');
});

test('blocks', () => {
    const blocks = parse([
        '---', 'tags: [x]', '---', '# Title', 'para one', 'para two', '',
        '- [ ] open', '  - [x] done', '- dot', '3. three', '> [!tip] Hint', '> body', '***',
        '```kotlin', '- [ ] not a task', '```', '| a | b |', '|---|:-:|', '| 1 | **22** |',
    ].join('\n'));
    assert.deepEqual(blocks.map(it => it.type),
        ['heading', 'paragraph', 'task', 'task', 'bullet', 'ordered', 'quote', 'rule', 'code', 'table']);
    assert.equal(blocks[1].text, 'para one\npara two');
    const tasks = blocks.filter(it => it.type === 'task');
    assert.deepEqual(tasks.map(it => [it.line, it.level, it.checked]), [[7, 0, false], [8, 1, true]]);
    assert.equal(blocks[3].source, '  - [x] done');
    assert.equal(blocks[6].text, 'Hint\nbody');
    assert.equal(blocks[8].text, '- [ ] not a task');
    assert.equal(blocks[9].text, 'a  b\n1  22');
});

test('headings', () => {
    const texts = ['# a', '## a ##', '# a#', '#', '# #', '#\ta  '].map(it => parse(it)[0]);
    assert.deepEqual(texts.map(it => it.type), Array(6).fill('heading'));
    assert.deepEqual(texts.map(it => it.text), ['a', 'a', 'a#', '', '#', 'a']);
    assert.equal(parse('#tag')[0].type, 'paragraph');
});

test('task lines always map back to the file', () => {
    const text = '---\nx: 1\n---\r\n\n- [ ] a\n\n1. [x] b\n\t- [ ] c';
    const lines = text.split('\n');
    assert.equal(tasksOf(text).length, 3);
    for (const task of tasksOf(text))
        assert.equal(task.source, lines[task.line]);
});

test('unterminated constructs do not swallow the note', () => {
    assert.equal(parse('---\nno end').filter(it => it.type === 'rule').length, 1);
    assert.deepEqual(parse('```\na\nb').map(it => it.text), ['a\nb']);
    assert.deepEqual(parse('- [ ]').map(it => it.text), ['']);
    assert.deepEqual(parse(''), []);
});

test('a stray bracket does not break later links', () => {
    for (const text of ['[ see [docs](https://x)', '[a](b [docs](https://x)', '( [docs](https://x)'])
        assert.deepEqual(inline(text).spans.filter(it => it.style === 'link').map(it => it.target), ['https://x'], text);
    assert.equal(inline('[a (b) c](x(y)z)').text, 'a (b) c');
});

test('dividers', () => {
    for (const line of ['---', '***', '___', '- - -', '   * * *  ', '-----'])
        assert.ok(isRule(line), line);
    for (const line of ['', ' ', '--', '- -', '-*-', '    ---', '\t---', '--- a', '+++'])
        assert.ok(!isRule(line), line);
});

test('random and hostile input neither crashes nor hangs', () => {
    const alphabet = 'ab *_~=`[]()!#|\\%<>-\n\thttps://x';
    let seed = 3;
    const random = limit => {
        seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
        return (seed >>> 8) % limit;
    };
    for (let n = 0; n < 20000; n++) {
        const text = Array.from({length: random(60)}, () => alphabet[random(alphabet.length)]).join('');
        for (const block of parse(text)) {
            for (const span of block.spans)
                assert.ok(span.start < span.end && span.end <= block.text.length, JSON.stringify(text));
        }
    }
    const pieces = ['*a ', '[', '`a``b', '**a', '_a *b ', '[a](', '==a ', '![[', '~~a', '%%', '***a ', '[a](b', '[[a[',
        '<http', '- ', '* ', '_ ', '> ', '=', 'a~~', '|-', '|-|\n', '# ', '#', ' ', '\t', '1. ', '- [ ] '];
    const inputs = pieces.map(it => it.repeat(20000));
    inputs.push(`|a|\n${'|-'.repeat(20000)}`, '['.repeat(20000) + '](x)'.repeat(20000), `- a${' '.repeat(20000)}b`,
        `# a${' '.repeat(20000)}b`, `${' '.repeat(20000)}x`);
    for (const input of inputs) {
        const start = performance.now();
        parse(input);
        const ms = performance.now() - start;
        assert.ok(ms < 1000, `${JSON.stringify(input.slice(0, 12))} took ${ms} ms`);
    }
});

test('web links say where they are in the source', () => {
    const find = line => webLinks(line).map(({start, end, url}) => [line.slice(start, end), url]);
    assert.deepEqual(find('- [ ] 🥚 see https://a.org/x_(y)_z.'), [['https://a.org/x_(y)_z', 'https://a.org/x_(y)_z']]);
    assert.deepEqual(find('**[a *b*](https://a.org "title")** <http://b.org>'),
        [['[a *b*](https://a.org "title")', 'https://a.org'], ['<http://b.org>', 'http://b.org']]);
    assert.deepEqual(find('[https://a.org](https://b.org)')[0], ['[https://a.org](https://b.org)', 'https://b.org']);
    assert.deepEqual(find('[mail](mailto:a@b.org)'), [['[mail](mailto:a@b.org)', 'mailto:a@b.org']]);
    assert.deepEqual(find('`https://a.org` [[https://a.org]] [a](file:///etc/passwd) [b](Note.md) c: d'), []);
});

test('nesting follows the items above, however they are indented', () => {
    const levels = text => parse(text).map(it => it.level);
    for (const unit of ['  ', '   ', '    ', '\t']) {
        const text = `- a\n${unit}- b\n${unit}${unit}- [ ] c\n${unit}${unit}${unit}- d\n${unit}1. e\n- f`;
        assert.deepEqual(levels(text), [0, 1, 2, 3, 1, 0]);
    }
    assert.deepEqual(levels('- a\n   - b\n  - c\n- d'), [0, 1, 1, 0]);
});
