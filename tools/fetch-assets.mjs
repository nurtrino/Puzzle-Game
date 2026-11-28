#!/usr/bin/env node
/**
 * fetch-assets.mjs: download the CC0 art assets from Poly Haven (https://polyhaven.com).
 *
 *   node tools/fetch-assets.mjs            download whatever is missing, then rewrite
 *                                          client/assets/manifest.json and CREDITS.md
 *   node tools/fetch-assets.mjs --force    download everything again
 *   node tools/fetch-assets.mjs --out DIR  write into DIR instead of client/assets
 *
 * Node 22+, no npm dependencies. To change the art, edit CONFIG below and run it again:
 * a file that is already on disk is skipped when it came from the same Poly Haven file
 * (recorded in <out>/.fetch-state.json) and replaced when its id or resolution changed.
 * A file you re-encoded by hand is therefore left alone until its CONFIG entry changes.
 *
 * Downloads use fetch(). Where fetch() cannot reach the network (for example behind an
 * HTTPS proxy that Node ignores) the script falls back to `curl -fsSL`; set
 * FETCH_ASSETS_TRANSPORT=curl to use curl from the start. TLS verification stays on.
 *
 * Note: the copies committed to the repository were re-encoded (JPEG quality ~88) to keep
 * the checkout small. Run with --force to pull the original full-quality files.
 */

import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

// ───────────────────────────── CONFIG: edit here ─────────────────────────────
// Every id is a Poly Haven asset id, the last part of https://polyhaven.com/a/<id>.
const CONFIG = {
  environment: {
    // The panorama the game loads by default. Must be one of the keys of `options`.
    active: 'golden_gate_hills',
    // Resolution of the .hdr used for image-based lighting: 1k | 2k | 4k | 8k.
    hdrResolution: '2k',
    // Poly Haven publishes ONE tonemapped JPG per HDRI. It is 8192x4096 for the
    // ids below, hence the "_8k" file name; the script warns if a new id differs.
    backgroundLabel: '8k',
    // `label` defaults to Poly Haven's name. `notes` is one line: light, biome, ground.
    // In both the sun sits 36 degrees right of the image centre (u = 0.60); the
    // elevations in the notes were measured from the brightest pixels of the .hdr files.
    options: {
      golden_gate_hills: {
        notes:
          'Mid-afternoon summer sun (elevation ~43°, azimuth +36° right of image centre), scattered cumulus; ' +
          'green montane grassland and sandstone peaks (Golden Gate Highlands, South Africa); ' +
          'near ground is a flat pale sandstone slab with islands of tussock grass',
      },
      drakensberg_solitary_mountain: {
        notes:
          'Clear dry-season sun (elevation ~34°, azimuth +36° right of image centre), cloudless sky; ' +
          'golden highland grass on a Drakensberg hilltop facing the escarpment (South Africa); ' +
          'near ground is short dry grass with small loose stones on a gently domed hilltop',
      },
    },
  },

  // PBR sets: colour (diff), OpenGL normal map (nor_gl) and packed AO/Rough/Metal (arm), as JPG.
  // Saved as textures/<slot>/<slot>_{diff,nor,arm}.jpg. Resolution: 1k | 2k | 4k | 8k.
  textures: {
    floor: { id: 'sandstone_blocks_08', resolution: '2k' }, // large honed beige sandstone slabs
    wall: { id: 'concrete_layers_02', resolution: '2k' }, // board-formed mid-grey concrete
    plinth: { id: 'sandstone_blocks_05', resolution: '1k' }, // rough-faced cream sandstone courses
    ground: { id: 'rock_boulder_dry', resolution: '2k' }, // pale weathered rock slab
    ground2: { id: 'grass_path_2', resolution: '1k' }, // stony soil with sparse grass tufts
  },

  // Photoscanned props as glTF (separate .bin and textures), saved under models/<id>/.
  // `category` is copied into the manifest: rock | plant | shrub | log.
  models: {
    resolution: '1k', // texture resolution of the glTF package
    props: [
      { id: 'namaqualand_boulder_03', category: 'rock' }, // large tan boulder, about 1.5 m tall
      { id: 'namaqualand_boulder_05', category: 'rock' }, // flat pale slab, about 1.4 m long
      { id: 'namaqualand_boulders_01', category: 'rock' }, // two small rocks
      { id: 'grass_medium_01', category: 'plant' }, // green grass clumps, 17 variants
      { id: 'grass_medium_02', category: 'plant' }, // dry olive tussocks, 5 variants
      { id: 'shrub_03', category: 'plant' }, // meadow herb, 4 variants
      { id: 'flower_empodium', category: 'plant' }, // yellow star flowers, 5 variants
      { id: 'wild_rooibos_bush', category: 'shrub' }, // low scrubby bush, 5 variants
    ],
  },
};
// ─────────────────────────────── end of CONFIG ───────────────────────────────

const API = 'https://api.polyhaven.com';
const USER_AGENT = 'polyhaven-asset-fetch/1.0 (node)';
const PARALLEL = 4;
const ASSET_TYPES = { hdri: 0, texture: 1, model: 2 };

const args = process.argv.slice(2);
const FORCE = args.includes('--force');
const outArg = args.indexOf('--out');
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = outArg >= 0 && args[outArg + 1] ? path.resolve(args[outArg + 1]) : path.join(REPO, 'client', 'assets');
const STATE_FILE = path.join(OUT, '.fetch-state.json');

// ───────────────────────────────── transport ─────────────────────────────────

class HttpError extends Error {}
let transport = process.env.FETCH_ASSETS_TRANSPORT === 'curl' ? 'curl' : 'fetch';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** GET with fetch(). Returns a Buffer, or streams the body to `dest` when one is given. */
async function viaFetch(url, dest) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(dest ? 30 * 60_000 : 60_000),
    });
    if (res.ok) {
      if (!dest) return Buffer.from(await res.arrayBuffer());
      await pipeline(Readable.fromWeb(res.body), createWriteStream(dest));
      return null;
    }
    await res.body?.cancel();
    const busy = res.status === 429 || res.status >= 500;
    if (!busy || attempt === 3) throw new HttpError(`HTTP ${res.status} for ${url}`);
    await sleep(2000 * attempt);
  }
}

/** GET with `curl -fsSL`, which honours HTTPS_PROXY and the system CA settings. */
function viaCurl(url, dest) {
  return new Promise((resolve, reject) => {
    const curlArgs = ['-fsSL', '--retry', '3', '-A', USER_AGENT, ...(dest ? ['-o', dest] : []), url];
    const child = spawn('curl', curlArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
    const out = [];
    const err = [];
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stderr.on('data', (chunk) => err.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(dest ? null : Buffer.concat(out));
      else reject(new Error(`curl exited with ${code} for ${url}: ${Buffer.concat(err).toString().trim()}`));
    });
  });
}

async function httpGet(url, dest) {
  if (transport === 'fetch') {
    try {
      return await viaFetch(url, dest);
    } catch (err) {
      // The server answered: curl would get the same answer, so do not fall back.
      if (err instanceof HttpError) throw err;
      if (spawnSync('curl', ['--version'], { stdio: 'ignore' }).status !== 0) throw err;
      if (transport === 'fetch') {
        const why = err.cause?.code ?? err.cause?.message ?? err.message;
        console.warn(`fetch() could not reach the network (${why}); using curl for the rest of this run`);
        transport = 'curl';
      }
    }
  }
  return viaCurl(url, dest);
}

const getJson = async (url) => JSON.parse((await httpGet(url)).toString('utf8'));

// ───────────────────────────────── utilities ─────────────────────────────────

const fileSize = (file) => stat(file).then((s) => s.size, () => null);
const megabytes = (bytes) => `${(bytes / 1e6).toFixed(2)} MB`;

async function md5Of(file) {
  const hash = createHash('md5');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
}

/** Run `worker` over `items`, at most `limit` at a time. Stops handing out work after a failure. */
async function pool(items, limit, worker) {
  const queue = [...items];
  const runners = Array.from({ length: Math.min(limit, queue.length) }, async () => {
    while (queue.length) {
      try {
        await worker(queue.shift());
      } catch (err) {
        queue.length = 0;
        throw err;
      }
    }
  });
  const failed = (await Promise.allSettled(runners)).find((result) => result.status === 'rejected');
  if (failed) throw failed.reason;
}

function checkId(id) {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`"${id}" is not a valid Poly Haven asset id`);
  return id;
}

/** Paths inside a glTF package come from the API: refuse anything that leaves the folder. */
function safeRelative(rel) {
  const clean = path.posix.normalize(String(rel).replaceAll('\\', '/'));
  if (!clean || clean.startsWith('../') || clean === '..' || path.posix.isAbsolute(clean) || clean.includes('\0')) {
    throw new Error(`Refusing unsafe path from the API: ${rel}`);
  }
  return clean;
}

/** Pixel size of a JPEG, read from its start-of-frame marker. Null if it cannot be parsed. */
async function jpegDimensions(file) {
  const handle = await open(file, 'r');
  try {
    const head = Buffer.alloc(9);
    for (let pos = 2; ; ) {
      const { bytesRead } = await handle.read(head, 0, 9, pos);
      if (bytesRead < 9 || head[0] !== 0xff) return null;
      const marker = head[1];
      const isStartOfFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
      if (isStartOfFrame) return { height: head.readUInt16BE(5), width: head.readUInt16BE(7) };
      pos += 2 + head.readUInt16BE(2);
    }
  } finally {
    await handle.close();
  }
}

/** Triangle count and height (Y extent, metres) of a glTF, from its accessors and node transforms. */
async function gltfStats(file) {
  const gltf = JSON.parse(await readFile(file, 'utf8'));
  const multiply = (a, b) => {
    const m = new Array(16).fill(0);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) m[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    return m;
  };
  const localMatrix = (node) => {
    if (node.matrix) return node.matrix;
    const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1];
    const [sx, sy, sz] = node.scale ?? [1, 1, 1];
    const [tx, ty, tz] = node.translation ?? [0, 0, 0];
    return [
      (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
      2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
      2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
      tx, ty, tz, 1,
    ];
  };
  let triangles = 0;
  let minY = Infinity;
  let maxY = -Infinity;
  const visit = (index, parent) => {
    const node = gltf.nodes[index];
    const world = multiply(parent, localMatrix(node));
    for (const primitive of gltf.meshes?.[node.mesh]?.primitives ?? []) {
      const position = gltf.accessors[primitive.attributes.POSITION];
      const count = primitive.indices === undefined ? position.count : gltf.accessors[primitive.indices].count;
      if ((primitive.mode ?? 4) === 4) triangles += count / 3;
      for (let corner = 0; corner < 8; corner++) {
        const px = corner & 1 ? position.max[0] : position.min[0];
        const py = corner & 2 ? position.max[1] : position.min[1];
        const pz = corner & 4 ? position.max[2] : position.min[2];
        const y = world[1] * px + world[5] * py + world[9] * pz + world[13];
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
    }
    for (const child of node.children ?? []) visit(child, world);
  };
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  for (const root of gltf.scenes?.[gltf.scene ?? 0]?.nodes ?? []) visit(root, identity);
  return { triangles: Math.round(triangles), height: Number.isFinite(maxY - minY) ? maxY - minY : 0 };
}

// ───────────────────────────────── downloads ─────────────────────────────────

let state = { files: {} };
const tally = { downloaded: 0, skipped: 0, bytes: 0 };

/** Make sure `rel` (relative to OUT) holds the Poly Haven file `source` = { url, size, md5 }. */
async function ensureFile(rel, source) {
  const dest = path.join(OUT, rel);
  const wanted = { url: source.url, size: source.size, md5: source.md5 };
  const have = FORCE ? null : await fileSize(dest);
  if (have !== null) {
    const known = state.files[rel];
    const sameSource = known?.url === wanted.url && known?.md5 === wanted.md5;
    // A file with no record is adopted if it is byte-identical to the one on Poly Haven.
    const identical = !sameSource && have === wanted.size && wanted.md5 && (await md5Of(dest)) === wanted.md5;
    if (sameSource || identical) {
      state.files[rel] = wanted;
      tally.skipped++;
      return;
    }
  }
  await mkdir(path.dirname(dest), { recursive: true });
  const partial = `${dest}.part`;
  try {
    await httpGet(wanted.url, partial);
    const got = await fileSize(partial);
    if (wanted.size && got !== wanted.size) throw new Error(`${rel}: got ${got} bytes, expected ${wanted.size}`);
    if (wanted.md5 && (await md5Of(partial)) !== wanted.md5) throw new Error(`${rel}: MD5 does not match Poly Haven's`);
    await rename(partial, dest);
  } catch (err) {
    await rm(partial, { force: true });
    throw err;
  }
  state.files[rel] = wanted;
  tally.downloaded++;
  tally.bytes += wanted.size ?? 0;
  console.log(`  fetched ${rel} (${megabytes(wanted.size ?? 0)})`);
}

/** Look up a nested key in the /files response, with an error that says what is missing. */
function pick(files, id, keys) {
  let node = files;
  for (const key of keys) {
    node = node?.[key];
    if (!node) throw new Error(`Poly Haven asset "${id}" has no ${keys.join(' / ')}`);
  }
  return node;
}

async function main() {
  const { environment, textures, models } = CONFIG;
  if (!environment.options[environment.active]) {
    throw new Error(`CONFIG.environment.active "${environment.active}" is not one of environment.options`);
  }
  await mkdir(OUT, { recursive: true });
  state = await readFile(STATE_FILE, 'utf8').then(JSON.parse, () => ({ files: {} }));
  state.files ??= {};

  // 1. Metadata for every asset: /info (name, authors, real-world size) and /files (URLs).
  const wantedAssets = [
    ...Object.keys(environment.options).map((id) => ({ id, type: 'hdri' })),
    ...Object.values(textures).map(({ id }) => ({ id, type: 'texture' })),
    ...models.props.map(({ id }) => ({ id, type: 'model' })),
  ];
  const meta = new Map();
  console.log(`Reading metadata for ${wantedAssets.length} assets from ${API} ...`);
  await pool(wantedAssets, PARALLEL, async ({ id, type }) => {
    checkId(id);
    const info = await getJson(`${API}/info/${id}`);
    if (info.type !== ASSET_TYPES[type]) throw new Error(`Poly Haven asset "${id}" is not a ${type}`);
    meta.set(id, { info, files: await getJson(`${API}/files/${id}`) });
  });

  // 2. The list of files to have on disk.
  const jobs = [];
  const manifest = { environment: { active: environment.active, options: {} }, textures: {}, models: { props: [] } };

  for (const [id, option] of Object.entries(environment.options)) {
    const { info, files } = meta.get(id);
    const hdr = `env/${id}_${environment.hdrResolution}.hdr`;
    const background = `env/${id}_${environment.backgroundLabel}.jpg`;
    jobs.push({ rel: hdr, source: pick(files, id, ['hdri', environment.hdrResolution, 'hdr']) });
    jobs.push({ rel: background, source: pick(files, id, ['tonemapped']) });
    manifest.environment.options[id] = { hdr, background, label: option.label ?? info.name, notes: option.notes ?? '' };
  }

  for (const [slot, { id, resolution }] of Object.entries(textures)) {
    const { info, files } = meta.get(id);
    const maps = { map: ['Diffuse', 'diff'], normalMap: ['nor_gl', 'nor'], armMap: ['arm', 'arm'] };
    const entry = {};
    for (const [field, [apiKey, suffix]] of Object.entries(maps)) {
      entry[field] = `textures/${slot}/${slot}_${suffix}.jpg`;
      jobs.push({ rel: entry[field], source: pick(files, id, [apiKey, resolution, 'jpg']) });
    }
    // Poly Haven lists the real-world size of one tile in millimetres.
    entry.metersPerRepeat = Math.round((info.dimensions?.[0] ?? 2000) / 10) / 100;
    entry.source = `polyhaven:${id}`;
    manifest.textures[slot] = entry;
  }

  const modelFiles = [];
  for (const { id, category } of models.props) {
    const { files } = meta.get(id);
    const gltf = pick(files, id, ['gltf', models.resolution, 'gltf']);
    const name = safeRelative(decodeURIComponent(new URL(gltf.url).pathname.split('/').pop()));
    const file = `models/${id}/${name}`;
    jobs.push({ rel: file, source: gltf });
    // The .gltf refers to its .bin and textures by these relative paths: keep them as they are.
    for (const [rel, source] of Object.entries(gltf.include ?? {})) {
      jobs.push({ rel: `models/${id}/${safeRelative(rel)}`, source });
    }
    // Foliage needs a cut-out mask: the glTF's JPG colour texture has no alpha channel,
    // so fetch Poly Haven's separate Alpha map when the asset has one.
    let alphaMap;
    const alpha = files.Alpha?.[models.resolution]?.jpg;
    if (alpha && category !== 'rock') {
      alphaMap = `models/${id}/textures/${id}_alpha_${models.resolution}.jpg`;
      jobs.push({ rel: alphaMap, source: alpha });
    }
    modelFiles.push({ id, category, file, alphaMap });
  }

  // 3. Download what is missing.
  console.log(`Checking ${jobs.length} files in ${OUT} ...`);
  try {
    await pool(jobs, PARALLEL, ({ rel, source }) => ensureFile(rel, source));
  } finally {
    await writeFile(STATE_FILE, `${JSON.stringify(state, null, 1)}\n`);
  }

  for (const option of Object.values(manifest.environment.options)) {
    const size = await jpegDimensions(path.join(OUT, option.background));
    const expected = { '4k': 4096, '8k': 8192, '16k': 16384 }[environment.backgroundLabel];
    if (size && expected && size.width !== expected) {
      console.warn(`  note: ${option.background} is ${size.width}x${size.height}, not ${environment.backgroundLabel}`);
    }
  }

  // 4. manifest.json and CREDITS.md, rebuilt from CONFIG and the downloaded files.
  for (const { id, category, file, alphaMap } of modelFiles) {
    const { triangles, height } = await gltfStats(path.join(OUT, file));
    manifest.models.props.push({ id, file, category, approxHeightMeters: Math.round(height * 100) / 100, triangles, ...(alphaMap ? { alphaMap } : {}) });
  }
  await writeFile(path.join(OUT, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  const creditRow = (use, id) => {
    const { info } = meta.get(id);
    const authors = Object.entries(info.authors ?? {})
      .map(([who, role]) => (/^all$/i.test(role) ? who : `${who} (${String(role).toLowerCase()})`))
      .join(', ');
    return `| ${use} | ${info.name} | \`${id}\` | https://polyhaven.com/a/${id} | ${authors} | CC0 1.0 |`;
  };
  const tableHead = ['| Used for | Name | Poly Haven id | URL | Author(s) | Licence |', '| --- | --- | --- | --- | --- | --- |'];
  const credits = [
    '# Asset credits',
    '',
    'Every asset in this folder comes from [Poly Haven](https://polyhaven.com) and is released under',
    '[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) (public domain, no attribution required).',
    'The authors are credited here with thanks. This file is written by `tools/fetch-assets.mjs`.',
    '',
    '## Environment panoramas (HDRI)',
    '',
    ...tableHead,
    ...Object.keys(environment.options).map((id) => creditRow(id === environment.active ? 'environment (active)' : 'environment (alternative)', id)),
    '',
    '## PBR textures',
    '',
    ...tableHead,
    ...Object.entries(textures).map(([slot, { id }]) => creditRow(`\`${slot}\``, id)),
    '',
    '## Models',
    '',
    ...tableHead,
    ...models.props.map(({ id, category }) => creditRow(category, id)),
    '',
  ];
  await writeFile(path.join(OUT, 'CREDITS.md'), credits.join('\n'));

  console.log(
    `Done: ${tally.downloaded} downloaded (${megabytes(tally.bytes)}), ${tally.skipped} already present. ` +
      'Wrote manifest.json and CREDITS.md.',
  );
}

main().catch((err) => {
  console.error(`fetch-assets failed: ${err.message}`);
  process.exitCode = 1;
});
