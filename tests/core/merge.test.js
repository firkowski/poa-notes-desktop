import assert from 'node:assert/strict';
import {test} from 'node:test';
import {merge, planSave} from '../../core/merge.js';

test('merging', () => {
    assert.equal(merge('a\nb\nc\n', 'A\nb\nc\n', 'a\nb\nC\n'), 'A\nb\nC\n');
    assert.equal(merge('- milk\n', '- milk\n- tea\n', '- milk\n- eggs\n'), '- milk\n- eggs\n- tea\n');
    assert.equal(merge('a\n', 'a\nx\n', 'a\nx\ny\n'), 'a\nx\ny\n');
    assert.equal(merge('- [ ] a\n- [ ] b\n- [ ] c', '- [x] a\n- [ ] b\n- [ ] c', '- [ ] a\n- [ ] b\n- [x] c'),
        '- [x] a\n- [ ] b\n- [x] c');
});

test('conflicts', () => {
    assert.equal(merge('a\nb\nc', 'a\nmine\nc', 'a\ntheirs\nc'), null);
    assert.equal(merge('a\nb\nc', 'a\nc', 'a\nB!\nc'), null);
});

/** Whatever happens, every line either side added must survive a merge that claims success. */
test('random merges never lose an added line', () => {
    let seed = 7;
    const random = limit => {
        seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
        return (seed >>> 8) % limit;
    };
    let merged = 0;
    for (let round = 0; round < 5000; round++) {
        const base = Array.from({length: random(8)}, () => `line${random(5)}`);
        const edit = tag => {
            const lines = [...base];
            for (let n = random(3); n > 0; n--) {
                const kind = random(3);
                if (kind === 0)
                    lines.splice(random(lines.length + 1), 0, `${tag}${round}.${n}`);
                else if (lines.length)
                    lines.splice(random(lines.length), 1, ...kind === 1 ? [] : [`${tag}${round}.${n}`]);
            }
            return lines;
        };
        const mine = edit('mine');
        const theirs = edit('theirs');
        const result = merge(base.join('\n'), mine.join('\n'), theirs.join('\n'));
        if (result === null)
            continue;
        merged++;
        const lines = result.split('\n');
        for (const line of [...mine, ...theirs].filter(it => /^(mine|theirs)/.test(it)))
            assert.ok(lines.includes(line), JSON.stringify({line, base, mine, theirs, lines}));
        const flipped = merge(base.join('\n'), theirs.join('\n'), mine.join('\n'));
        assert.deepEqual(flipped.split('\n').sort(), lines.sort());
    }
    assert.ok(merged > 2500, `only ${merged} merged`);
});

test('save plan covers every combination', () => {
    assert.deepEqual(planSave('a', 'a', null), {kind: 'gone'});
    assert.deepEqual(planSave('a', 'b', null), {kind: 'write', text: 'b'});
    assert.deepEqual(planSave('a', 'b', 'a'), {kind: 'write', text: 'b'});
    assert.deepEqual(planSave('a', 'a', 'c'), {kind: 'nothing', text: 'c'});
    assert.deepEqual(planSave('a', 'b', 'b'), {kind: 'nothing', text: 'b'});
    assert.deepEqual(planSave('a', 'b', 'c'), {kind: 'keepBoth', text: 'b', theirs: 'c'});
    assert.deepEqual(planSave('1\n2\n3', '1!\n2\n3', '1\n2\n3!'), {kind: 'write', text: '1!\n2\n3!'});
});
