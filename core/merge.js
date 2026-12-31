/** Line-based three-way merge. */

const MAX_CELLS = 4_000_000;

/** The merged text, or null if both sides changed the same lines differently. */
export function merge(base, mine, theirs) {
    if (mine === theirs || theirs === base)
        return mine;
    if (mine === base)
        return theirs;
    const b = base.split('\n');
    const m = mine.split('\n');
    const t = theirs.split('\n');
    const toMine = match(b, m);
    const toTheirs = match(b, t);

    const out = [];
    let bi = 0;
    let mi = 0;
    let ti = 0;
    while (true) {
        // Next base line that survived on both sides.
        let next = bi;
        while (next < b.length && (toMine[next] < 0 || toTheirs[next] < 0))
            next++;
        const mEnd = next < b.length ? toMine[next] : m.length;
        const tEnd = next < b.length ? toTheirs[next] : t.length;
        const chunk = mergeChunk(b.slice(bi, next), m.slice(mi, mEnd), t.slice(ti, tEnd));
        if (!chunk)
            return null;
        for (const line of chunk)
            out.push(line);
        if (next === b.length)
            break;
        out.push(b[next]);
        bi = next + 1;
        mi = mEnd + 1;
        ti = tEnd + 1;
    }
    return out.join('\n');
}

const same = (a, b) => a.length === b.length && a.every((line, i) => line === b[i]);

function mergeChunk(base, mine, theirs) {
    if (same(mine, theirs))
        return mine;
    if (same(mine, base))
        return theirs;
    if (same(theirs, base))
        return mine;
    if (base.length)
        return null;
    // Both sides only added lines here (say, two new to-dos): keep both sets.
    let shared = 0;
    while (shared < mine.length && shared < theirs.length && mine[shared] === theirs[shared])
        shared++;
    return [...theirs, ...mine.slice(shared)];
}

/** For each line of [a], the index of its counterpart in [b], or -1. Longest common subsequence. */
function match(a, b) {
    const result = new Int32Array(a.length).fill(-1);
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) {
        result[start] = start;
        start++;
    }
    let endA = a.length;
    let endB = b.length;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1])
        result[--endA] = --endB;
    const n = endA - start;
    const m = endB - start;
    // Too big to align: treating it as one changed block is safe, it can only cause a conflict copy.
    if (n === 0 || m === 0 || n * m > MAX_CELLS)
        return result;
    const lcs = Array.from({length: n + 1}, () => new Int32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) {
            lcs[i][j] = a[start + i] === b[start + j]
                ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
        }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
        if (a[start + i] === b[start + j])
            result[start + i++] = start + j++;
        else if (lcs[i + 1][j] >= lcs[i][j + 1])
            i++;
        else
            j++;
    }
    return result;
}

/**
 * What to do when saving, given what the file looked like when it was opened ([base]) and what it
 * holds now ([disk], null if it doesn't exist). One of:
 *
 * - `nothing`: the file already holds the right text, which the editor should show.
 * - `write`: write `text` to the note.
 * - `keepBoth`: both sides changed the same lines. Keep `text` in the note, put `theirs` in a copy.
 * - `gone`: the note was deleted or renamed elsewhere and there is nothing unsaved to protect.
 */
export function planSave(base, mine, disk) {
    if (disk === null)
        return mine === base ? {kind: 'gone'} : {kind: 'write', text: mine};
    if (disk === mine || mine === base)
        return {kind: 'nothing', text: disk};
    if (disk === base)
        return {kind: 'write', text: mine};
    const merged = merge(base, mine, disk);
    if (merged === null)
        return {kind: 'keepBoth', text: mine, theirs: disk};
    return merged === disk ? {kind: 'nothing', text: disk} : {kind: 'write', text: merged};
}
