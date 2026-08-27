#!/usr/bin/env node
'use strict';

// Generates ../src/natives.d.neb from the two Cfx native manifests:
//   https://static.cfx.re/natives/natives.json       (GTA V game natives)
//   https://static.cfx.re/natives/natives_cfx.json    (Cfx platform natives)
//
// FiveM exposes every native as a plain global Lua function (no classes, no
// namespaces at runtime — the JSON namespaces are docs-only). The only axis
// that matters for typing is the client/server split, which maps straight onto
// Nebra's `@side(...)` system. So the output is a flat list of:
//
//     @side(client|server|shared)
//     declare function PascalName(args): returns
//
// Run with `node generate.js` (fetches fresh, caches to .cache/) or
// `node generate.js --offline` (uses the cache only). Requires Node 18+.

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const CACHE_DIR = path.join(__dirname, '.cache');
const OUT_PATH = path.join(ROOT, 'src', 'natives.d.neb');

// natives.json carries the GTA V game natives. They run inside the game client,
// so anything without an explicit apiset defaults to `client`. natives_cfx.json
// always carries an explicit apiset, so its default is left null.
const SOURCES = [
    { url: 'https://static.cfx.re/natives/natives.json', file: 'natives.json', defaultApiset: 'client' },
    { url: 'https://static.cfx.re/natives/natives_cfx.json', file: 'natives_cfx.json', defaultApiset: null },
];

const NEBRA_KEYWORDS = new Set([
    'abstract', 'and', 'async', 'await', 'break', 'case', 'class', 'constructor',
    'declare', 'do', 'else', 'elseif', 'end', 'enum', 'export', 'extends', 'false',
    'for', 'from', 'function', 'goto', 'if', 'implements', 'import', 'in',
    'interface', 'local', 'match', 'module', 'new', 'nil', 'not', 'or', 'override',
    'protected', 'repeat', 'return', 'static', 'then', 'true', 'until', 'when',
    'while',
]);

// Cfx C-ish type names → Nebra types. Every entity handle (Ped, Vehicle, Entity,
// Blip, Cam, …) is just an integer at the Lua level, so they all collapse to
// `number`. Vector3 is kept as a value type (declared in runtime.d.neb).
const TYPE_MAP = {
    int: 'number', long: 'number', float: 'number', double: 'number', number: 'number',
    hash: 'number', ped: 'number', vehicle: 'number', entity: 'number', player: 'number',
    cam: 'number', blip: 'number', object: 'number', pickup: 'number', scrhandle: 'number',
    fireid: 'number', interior: 'number', model: 'number',
    bool: 'boolean', boolean: 'boolean',
    vector2: 'Vector2', vector3: 'Vector3', vector4: 'Vector4',
    char: 'string', string: 'string',
    any: 'any', mp: 'any', func: 'any',
    void: 'nil', nil: 'nil',
};

function mapBaseType(raw) {
    const key = String(raw || 'any').trim().toLowerCase();
    if (key in TYPE_MAP) return TYPE_MAP[key];
    return 'any';
}

// `char*` is a string input; every other `T*` is an OUTPUT parameter. FiveM's
// Lua bindings don't take output pointers as arguments — they allocate them and
// append the dereferenced value to the return tuple. So we drop them from the
// parameter list and add their base type to the returns.
function mapPointerOrType(raw) {
    const t = String(raw || 'Any').trim();
    if (t === 'char*') return { kind: 'input', type: 'string' };
    if (t.endsWith('*')) return { kind: 'output', type: mapBaseType(t.slice(0, -1)) };
    return { kind: 'input', type: mapBaseType(t) };
}

function mapReturnType(raw) {
    const t = String(raw || 'void').trim();
    if (t === 'char*') return 'string';
    if (t.endsWith('*')) return mapBaseType(t.slice(0, -1));
    return mapBaseType(t);
}

// Converts a SCREAMING_SNAKE native name into the PascalCase global FiveM
// actually exposes to Lua: GET_PLAYER_PED → GetPlayerPed. A leading underscore
// (community-assigned "unofficial" names) is stripped first.
function pascalName(name) {
    let s = String(name || '');
    while (s.startsWith('_')) s = s.slice(1);
    return s.split('_').filter(Boolean)
        .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
        .join('');
}

// Param names are local to a signature, so unlike function names they can be
// freely mangled to dodge keywords / invalid identifiers.
function safeIdent(name) {
    if (!name) return null;
    let n = String(name).replace(/\.\.\.$/, '').trim().replace(/[^A-Za-z0-9_]/g, '_');
    if (n === '') return null;
    if (/^[0-9]/.test(n)) n = '_' + n;
    if (NEBRA_KEYWORDS.has(n)) return n + '_';
    return n;
}

// client + server seen for the same native ⇒ it's reachable from both ⇒ shared.
function effectiveSide(sides) {
    if (sides.has('shared') || (sides.has('client') && sides.has('server'))) return 'shared';
    if (sides.has('server')) return 'server';
    if (sides.has('client')) return 'client';
    return null;
}

function cleanDesc(raw) {
    if (!raw) return '';
    return String(raw)
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/?code>/gi, '`')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/g, ' ')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&')
        .replace(/\r/g, '')
        .trim();
}

function emitDoc(desc) {
    const cleaned = cleanDesc(desc);
    if (!cleaned) return [];
    // Cap each native's doc so the 6k+ function file stays readable; the full
    // text is always one click away on docs.fivem.net.
    const lines = cleaned.split('\n').map(l => l.trimEnd()).filter((l, i) => i < 12);
    return lines.map(l => `-- ${l}`);
}

async function loadSource(src, offline) {
    const cached = path.join(CACHE_DIR, src.file);
    if (!offline) {
        try {
            const res = await fetch(src.url);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const text = await res.text();
            fs.mkdirSync(CACHE_DIR, { recursive: true });
            fs.writeFileSync(cached, text);
            console.log(`fetched ${src.file} (${(text.length / 1024).toFixed(0)} KiB)`);
            return JSON.parse(text);
        } catch (e) {
            console.warn(`warn: fetch ${src.url} failed (${e.message}); trying cache`);
        }
    }
    if (fs.existsSync(cached)) {
        console.log(`using cached ${src.file}`);
        return JSON.parse(fs.readFileSync(cached, 'utf8'));
    }
    throw new Error(`no cached ${src.file} and fetch unavailable — run online once`);
}

// Builds the parameter signature + return type for one native, applying the
// pointer-output transform described above.
function buildSignature(nat) {
    const inputs = [];
    const outputs = [];
    const used = new Set();
    let i = 0;
    for (const p of nat.params || []) {
        const m = mapPointerOrType(p.type);
        if (m.kind === 'output') {
            outputs.push(m.type);
            continue;
        }
        let name = safeIdent(p.name) || `p${i}`;
        // Nebra requires unique parameter names within a signature.
        let unique = name;
        let n = 1;
        while (used.has(unique)) unique = `${name}_${n++}`;
        used.add(unique);
        inputs.push(`${unique}: ${m.type}`);
        i++;
    }

    const retParts = [];
    const results = (nat.results || 'void').trim();
    if (results.toLowerCase() !== 'void') retParts.push(mapReturnType(results));
    for (const o of outputs) retParts.push(o);

    let ret;
    if (retParts.length === 0) ret = 'nil';
    else if (retParts.length === 1) ret = retParts[0];
    else ret = '(' + retParts.join(', ') + ')';

    return { params: inputs.join(', '), ret };
}

function section(title) {
    const bar = '-- ' + '='.repeat(72);
    return `${bar}\n-- ${title}\n${bar}`;
}

async function main() {
    const offline = process.argv.includes('--offline');

    // pascalName → { name, ns, sides:Set, entries:[{nat, hash, apiset, ns}] }
    const byName = new Map();
    let total = 0;
    let skipped = 0;

    for (const src of SOURCES) {
        const data = await loadSource(src, offline);
        for (const ns of Object.keys(data)) {
            for (const hash of Object.keys(data[ns])) {
                const nat = data[ns][hash];
                total++;
                const rawName = nat.name || '';
                // Unnamed natives (hash only) have no usable Lua global.
                if (!rawName || rawName.startsWith('0x')) { skipped++; continue; }
                const pn = pascalName(rawName);
                if (!pn) { skipped++; continue; }
                const apiset = nat.apiset || src.defaultApiset || 'client';
                let rec = byName.get(pn);
                if (!rec) { rec = { name: pn, sides: new Set(), entries: [] }; byName.set(pn, rec); }
                rec.sides.add(apiset);
                rec.entries.push({ nat, hash, apiset, ns });
            }
        }
    }

    // For a name seen multiple times (e.g. a GTA native re-exposed on the
    // server) pick the richest entry as the canonical signature: most params,
    // tie-broken by the longest description, then a non-CFX namespace.
    function pickEntry(rec) {
        let best = rec.entries[0];
        for (const e of rec.entries) {
            const ep = (e.nat.params || []).length;
            const bp = (best.nat.params || []).length;
            if (ep > bp) { best = e; continue; }
            if (ep < bp) continue;
            const ed = (e.nat.description || '').length;
            const bd = (best.nat.description || '').length;
            if (ed > bd) { best = e; continue; }
            if (ed === bd && best.ns === 'CFX' && e.ns !== 'CFX') best = e;
        }
        return best;
    }

    // Group emitted functions by namespace for readability.
    const byNamespace = new Map();
    for (const rec of byName.values()) {
        const entry = pickEntry(rec);
        const side = effectiveSide(rec.sides);
        const { params, ret } = buildSignature(entry.nat);

        const block = [];
        for (const l of emitDoc(entry.nat.description || entry.nat.resultsDescription)) block.push(l);
        block.push(`-- Hash: ${entry.hash}`);
        if (side) block.push(`@side(${side})`);
        block.push(`declare function ${rec.name}(${params}): ${ret}`);

        // Prefer a real GTA namespace over the catch-all CFX bucket for grouping.
        let nsLabel = entry.ns;
        if (nsLabel === 'CFX') {
            const better = rec.entries.find(e => e.ns !== 'CFX');
            if (better) nsLabel = better.ns;
        }
        if (!byNamespace.has(nsLabel)) byNamespace.set(nsLabel, []);
        byNamespace.get(nsLabel).push({ name: rec.name, text: block.join('\n') });
    }

    const parts = [];
    parts.push('-- Auto-generated FiveM native declarations. DO NOT EDIT BY HAND.');
    parts.push('-- Source: https://static.cfx.re/natives/{natives,natives_cfx}.json');
    parts.push('-- Generator: generate/generate.js  ·  Regenerate with `npm run generate`.');
    parts.push('--');
    parts.push('-- Every native is a global function; client/server availability is encoded');
    parts.push('-- with @side(...). Output pointer params (T*) become extra return values.');
    parts.push('');

    let emitted = 0;
    for (const ns of [...byNamespace.keys()].sort()) {
        const fns = byNamespace.get(ns).sort((a, b) => a.name.localeCompare(b.name));
        parts.push(section(ns));
        parts.push('');
        for (const fn of fns) {
            parts.push(fn.text);
            parts.push('');
            emitted++;
        }
    }

    fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
    fs.writeFileSync(OUT_PATH, parts.join('\n'));

    const stat = fs.statSync(OUT_PATH);
    console.log(
        `Generated ${path.relative(ROOT, OUT_PATH)} — ${emitted} functions ` +
        `(${byNamespace.size} namespaces, ${skipped}/${total} unnamed natives skipped, ` +
        `${(stat.size / 1024).toFixed(0)} KiB)`);
}

main().catch(e => { console.error(e); process.exit(1); });
