// argon2id untuk Cloudflare Workers — adaptasi sinkron dari hash-wasm
// v4.13.0 (MIT, Daninet/hash-wasm — lihat node_modules/hash-wasm/LICENSE).
//
// MENGAPA BUKAN `import { argon2id } from "hash-wasm"` LANGSUNG:
// hash-wasm memuat modul WASM-nya secara lazy dengan
// `WebAssembly.compile(bytes)` di dalam fungsi async. workerd MELARANG
// kompilasi WASM di dalam request handler
// ("CompileError: WebAssembly.compile(): Wasm code generation disallowed
// by embedder"), dan kompilasi async itu juga tidak settle selama evaluasi
// modul (top-level await ditolak workerd; floating promise berjalan di
// luar jendela allow-eval startup) — dibuktikan spike tahap 0.
// JALAN YANG DIDUKUNG workerd: kompilasi SINKRON `new WebAssembly.Module`
// di lingkup modul (startup isolate), lalu `new WebAssembly.Instance`
// per pemanggilan. File ini memakai biner WASM YANG SAMA dengan hash-wasm
// (wasm/wasm-b64.ts, diekstrak dari dist hash-wasm) dan mem-port logika
// penggeraknya (argon2Internal, hashFunc, encodeResult, verifikasi) agar
// format hash yang dihasilkan IDENTIK dengan hash-wasm — string
// `$argon2id$v=19$m=...,t=...,p=...$...` yang sama, sehingga hash yang
// dibuat di sini dapat diverifikasi hash-wasm (dan sebaliknya).
//
// Keamanan eksekusi: semua komputasi sinkron di dalam satu pemanggilan
// (tanpa await di tengah), jadi tidak ada interleaving antar request
// dalam satu isolate; tiap pemanggilan memakai instance WASM baru.

import { ARGON2_WASM_B64, BLAKE2B_WASM_B64 } from "./wasm/wasm-b64";

// ---------------------------------------------------------------------------
// Kompilasi sinkron di lingkup modul (startup isolate — diizinkan workerd).
// ---------------------------------------------------------------------------

const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_LOOKUP = new Uint8Array(256);
for (let i = 0; i < B64_CHARS.length; i++) B64_LOOKUP[B64_CHARS.charCodeAt(i)] = i;

function decodeBase64(data: string): Uint8Array {
  const bufferLength = getDecodeBase64Length(data);
  const len = data.length;
  const bytes = new Uint8Array(bufferLength);
  let p = 0;
  for (let i = 0; i < len; i += 4) {
    const e1 = B64_LOOKUP[data.charCodeAt(i)];
    const e2 = B64_LOOKUP[data.charCodeAt(i + 1)];
    const e3 = B64_LOOKUP[data.charCodeAt(i + 2)];
    const e4 = B64_LOOKUP[data.charCodeAt(i + 3)];
    bytes[p] = (e1 << 2) | (e2 >> 4);
    p += 1;
    bytes[p] = ((e2 & 15) << 4) | (e3 >> 2);
    p += 1;
    bytes[p] = ((e3 & 3) << 6) | (e4 & 63);
    p += 1;
  }
  return bytes;
}

function getDecodeBase64Length(data: string): number {
  let bufferLength = Math.floor(data.length * 0.75);
  const len = data.length;
  if (data[len - 1] === "=") {
    bufferLength -= 1;
    if (data[len - 2] === "=") bufferLength -= 1;
  }
  return bufferLength;
}

// workers-types mendeklarasikan konstruktor WASM ini abstrak — cast ke
// tipe konstruktor konkret; di runtime keduanya konstruktor biasa.
const ModuleCtor = WebAssembly.Module as unknown as new (
  bytes: BufferSource,
) => WebAssembly.Module;
const InstanceCtor = WebAssembly.Instance as unknown as new (
  module: WebAssembly.Module,
  imports: Record<string, unknown>,
) => WebAssembly.Instance;

const ARGON2_MODULE = new ModuleCtor(decodeBase64(ARGON2_WASM_B64));
const BLAKE2B_MODULE = new ModuleCtor(decodeBase64(BLAKE2B_WASM_B64));

// ---------------------------------------------------------------------------
// Util (di-port dari hash-wasm lib/util.ts)
// ---------------------------------------------------------------------------

const textEncoder = new TextEncoder();

type DataType = string | Uint8Array;

function getUInt8Buffer(data: DataType): Uint8Array {
  if (typeof data === "string") return textEncoder.encode(data);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  throw new Error("Invalid data type!");
}

function encodeBase64(data: Uint8Array, pad = true): string {
  const len = data.length;
  const extraBytes = len % 3;
  const parts: string[] = [];
  const len2 = len - extraBytes;
  for (let i = 0; i < len2; i += 3) {
    const tmp =
      ((data[i] << 16) & 0xff0000) + ((data[i + 1] << 8) & 0xff00) + (data[i + 2] & 0xff);
    parts.push(
      B64_CHARS.charAt((tmp >> 18) & 0x3f) +
        B64_CHARS.charAt((tmp >> 12) & 0x3f) +
        B64_CHARS.charAt((tmp >> 6) & 0x3f) +
        B64_CHARS.charAt(tmp & 0x3f),
    );
  }
  if (extraBytes === 1) {
    const tmp = data[len - 1];
    parts.push(
      `${B64_CHARS.charAt(tmp >> 2)}${B64_CHARS.charAt((tmp << 4) & 0x3f)}`,
    );
    if (pad) parts.push("==");
  } else if (extraBytes === 2) {
    const tmp = (data[len - 2] << 8) + data[len - 1];
    parts.push(
      `${B64_CHARS.charAt(tmp >> 10)}${B64_CHARS.charAt((tmp >> 4) & 0x3f)}${B64_CHARS.charAt((tmp << 2) & 0x3f)}`,
    );
    if (pad) parts.push("=");
  }
  return parts.join("");
}

function hexCharCodesToInt(a: number, b: number): number {
  return (
    (((a & 0xf) + ((a >> 6) | ((a >> 3) & 0x8))) << 4) |
    ((b & 0xf) + ((b >> 6) | ((b >> 3) & 0x8)))
  );
}

function writeHexToUInt8(buf: Uint8Array, str: string): void {
  const size = str.length >> 1;
  for (let i = 0; i < size; i++) {
    const index = i << 1;
    buf[i] = hexCharCodesToInt(str.charCodeAt(index), str.charCodeAt(index + 1));
  }
}

const alpha = "a".charCodeAt(0) - 10;
const digit = "0".charCodeAt(0);
function getDigestHex(tmpBuffer: Uint8Array, input: Uint8Array, hashLength: number): string {
  let p = 0;
  for (let i = 0; i < hashLength; i++) {
    let nibble = input[i] >>> 4;
    tmpBuffer[p++] = nibble > 9 ? nibble + alpha : nibble + digit;
    nibble = input[i] & 0xf;
    tmpBuffer[p++] = nibble > 9 ? nibble + alpha : nibble + digit;
  }
  return String.fromCharCode.apply(null, tmpBuffer as unknown as number[]);
}

// ---------------------------------------------------------------------------
// Pembungkus WASM minimal (subset WASMInterface hash-wasm yang dipakai argon2)
// ---------------------------------------------------------------------------

const MAX_HEAP = 16 * 1024;

interface WasmExports {
  memory: WebAssembly.Memory;
  Hash_SetMemorySize?: (size: number) => void;
  Hash_GetBuffer: () => number;
  Hash_Calculate: (len: number, initParam: number | null, digestParam: number | null) => void;
  Hash_Init?: (bits: number | null) => void;
  Hash_Update?: (len: number) => void;
  Hash_Final?: (padding: number | null) => void;
  Hash_GetState?: () => number;
  STATE_SIZE?: number;
}

function getExports(instance: WebAssembly.Instance): WasmExports {
  return instance.exports as unknown as WasmExports;
}

/** BLAKE2b — dipakai argon2 sebagai fungsi hash H' (variable-length). */
class Blake2b {
  private exports: WasmExports;
  private memoryView: Uint8Array;
  private hashLength: number;
  private bits: number;

  constructor(bits = 512) {
    if (!Number.isInteger(bits) || bits < 8 || bits > 512 || bits % 8 !== 0) {
      throw new Error("Invalid variant! Valid values: 8, 16, ..., 512");
    }
    this.bits = bits;
    this.hashLength = bits / 8;
    const instance = new InstanceCtor(BLAKE2B_MODULE, {});
    this.exports = getExports(instance);
    const offset = this.exports.Hash_GetBuffer();
    this.memoryView = new Uint8Array(this.exports.memory.buffer, offset, MAX_HEAP);
  }

  init(): this {
    this.exports.Hash_Init!(this.bits);
    return this;
  }

  update(data: DataType): this {
    const buf = getUInt8Buffer(data);
    let read = 0;
    while (read < buf.length) {
      const chunk = buf.subarray(read, read + MAX_HEAP);
      read += chunk.length;
      this.memoryView.set(chunk);
      this.exports.Hash_Update!(chunk.length);
    }
    return this;
  }

  digestBinary(): Uint8Array {
    this.exports.Hash_Final!(0);
    return this.memoryView.slice(0, this.hashLength);
  }
}

/** Inti argon2 — mengoperasikan memori WASM-nya sendiri. */
class Argon2Core {
  private exports: WasmExports;
  private memoryView!: Uint8Array;

  constructor() {
    const instance = new InstanceCtor(ARGON2_MODULE, {});
    this.exports = getExports(instance);
    // PENTING: Hash_GetBuffer() HARUS dipanggil dulu (seperti
    // setupInterface di WASMInterface hash-wasm): panggilan pertama ini
    // menetapkan pointer B ke ujung memori saat itu + prealokasi 512 KB.
    // Bila setMemorySize dipanggil dulu, B menunjuk ke ujung memori yang
    // sudah digedein sehingga buffer hasil melewati batas memori
    // ("memory access out of bounds" di Hash_Calculate).
    this.exports.Hash_GetBuffer();
  }

  setMemorySize(totalSize: number): void {
    this.exports.Hash_SetMemorySize!(totalSize);
    const offset = this.exports.Hash_GetBuffer();
    this.memoryView = new Uint8Array(this.exports.memory.buffer, offset, totalSize);
  }

  writeMemory(data: Uint8Array, offset = 0): void {
    this.memoryView.set(data, offset);
  }

  /** Menjalankan inti argon2; mengembalikan 1024 byte hasil sebagai hex. */
  calculate(memorySize: number): string {
    this.exports.Hash_Calculate(0, memorySize, 0);
    const digestChars = new Uint8Array(1024 * 2);
    return getDigestHex(digestChars, this.memoryView, 1024);
  }
}

// ---------------------------------------------------------------------------
// argon2id (di-port dari hash-wasm lib/argon2.ts, dibuat sinkron)
// ---------------------------------------------------------------------------

export interface Argon2Options {
  password: DataType;
  salt: DataType;
  secret?: DataType;
  iterations: number;
  parallelism: number;
  memorySize: number;
  hashLength: number;
  outputType?: "hex" | "binary" | "encoded";
}

interface Argon2OptionsExtended extends Argon2Options {
  hashType: "i" | "d" | "id";
}

function encodeResult(
  salt: Uint8Array,
  options: Argon2OptionsExtended,
  res: Uint8Array,
): string {
  const parameters = [
    `m=${options.memorySize}`,
    `t=${options.iterations}`,
    `p=${options.parallelism}`,
  ].join(",");
  return `$argon2${options.hashType}$v=19$${parameters}$${encodeBase64(salt, false)}$${encodeBase64(res, false)}`;
}

const uint32View = new DataView(new ArrayBuffer(4));
function int32LE(x: number): Uint8Array {
  uint32View.setInt32(0, x, true);
  return new Uint8Array(uint32View.buffer);
}

function hashFunc(blake512: Blake2b, buf: Uint8Array, len: number): Uint8Array {
  if (len <= 64) {
    const blake = new Blake2b(len * 8);
    blake.init();
    blake.update(int32LE(len));
    blake.update(buf);
    return blake.digestBinary();
  }

  const r = Math.ceil(len / 32) - 2;
  const ret = new Uint8Array(len);
  blake512.init();
  blake512.update(int32LE(len));
  blake512.update(buf);
  let vp = blake512.digestBinary();
  ret.set(vp.subarray(0, 32), 0);
  for (let i = 1; i < r; i++) {
    blake512.init();
    blake512.update(vp);
    vp = blake512.digestBinary();
    ret.set(vp.subarray(0, 32), i * 32);
  }
  const partialBytesNeeded = len - 32 * r;
  let blakeSmall: Blake2b;
  if (partialBytesNeeded === 64) {
    blakeSmall = blake512;
    blakeSmall.init();
  } else {
    blakeSmall = new Blake2b(partialBytesNeeded * 8);
  }
  blakeSmall.update(vp);
  vp = blakeSmall.digestBinary();
  ret.set(vp.subarray(0, partialBytesNeeded), r * 32);
  return ret;
}

function getHashType(type: Argon2OptionsExtended["hashType"]): number {
  switch (type) {
    case "d":
      return 0;
    case "i":
      return 1;
    default:
      return 2;
  }
}

function argon2Internal(options: Argon2OptionsExtended): string | Uint8Array {
  const { parallelism, iterations, hashLength } = options;
  const password = getUInt8Buffer(options.password);
  const salt = getUInt8Buffer(options.salt);
  const version = 0x13;
  const hashType = getHashType(options.hashType);
  const { memorySize } = options;
  const secret = getUInt8Buffer(options.secret ?? "");

  const argon2 = new Argon2Core();
  const blake512 = new Blake2b(512);

  // Blok terakhir dipakai untuk menyimpan init vector.
  argon2.setMemorySize(memorySize * 1024 + 1024);

  const initVector = new Uint8Array(24);
  const initVectorView = new DataView(initVector.buffer);
  initVectorView.setInt32(0, parallelism, true);
  initVectorView.setInt32(4, hashLength, true);
  initVectorView.setInt32(8, memorySize, true);
  initVectorView.setInt32(12, iterations, true);
  initVectorView.setInt32(16, version, true);
  initVectorView.setInt32(20, hashType, true);
  argon2.writeMemory(initVector, memorySize * 1024);

  blake512.init();
  blake512.update(initVector);
  blake512.update(int32LE(password.length));
  blake512.update(password);
  blake512.update(int32LE(salt.length));
  blake512.update(salt);
  blake512.update(int32LE(secret.length));
  blake512.update(secret);
  blake512.update(int32LE(0)); // panjang associatedData + associatedData

  const segments = Math.floor(memorySize / (parallelism * 4));
  const lanes = segments * 4;

  const param = new Uint8Array(72);
  const H0 = blake512.digestBinary();
  param.set(H0);

  for (let lane = 0; lane < parallelism; lane++) {
    param.set(int32LE(0), 64);
    param.set(int32LE(lane), 68);
    let position = lane * lanes;
    let chunk = hashFunc(blake512, param, 1024);
    argon2.writeMemory(chunk, position * 1024);
    position += 1;
    param.set(int32LE(1), 64);
    chunk = hashFunc(blake512, param, 1024);
    argon2.writeMemory(chunk, position * 1024);
  }

  const C = new Uint8Array(1024);
  writeHexToUInt8(C, argon2.calculate(memorySize));

  const res = hashFunc(blake512, C, hashLength);

  if (options.outputType === "hex") {
    const digestChars = new Uint8Array(hashLength * 2);
    return getDigestHex(digestChars, res, hashLength);
  }
  if (options.outputType === "encoded") {
    return encodeResult(salt, options, res);
  }
  return res;
}

function validateOptions(options: Argon2Options): void {
  if (!options || typeof options !== "object") {
    throw new Error("Invalid options parameter. It requires an object.");
  }
  if (!options.password) throw new Error("Password must be specified");
  const pw = getUInt8Buffer(options.password);
  if (pw.length < 1) throw new Error("Password must be specified");
  if (!options.salt) throw new Error("Salt must be specified");
  const salt = getUInt8Buffer(options.salt);
  if (salt.length < 8) throw new Error("Salt should be at least 8 bytes long");
  if (!Number.isInteger(options.iterations) || options.iterations < 1) {
    throw new Error("Iterations should be a positive number");
  }
  if (!Number.isInteger(options.parallelism) || options.parallelism < 1) {
    throw new Error("Parallelism should be a positive number");
  }
  if (!Number.isInteger(options.hashLength) || options.hashLength < 4) {
    throw new Error("Hash length should be at least 4 bytes.");
  }
  if (!Number.isInteger(options.memorySize)) {
    throw new Error("Memory size should be specified.");
  }
  if (options.memorySize < 8 * options.parallelism) {
    throw new Error("Memory size should be at least 8 * parallelism.");
  }
  if (options.outputType === undefined) options.outputType = "hex";
  if (!["hex", "binary", "encoded"].includes(options.outputType)) {
    throw new Error(
      `Insupported output type ${options.outputType}. Valid values: ['hex', 'binary', 'encoded']`,
    );
  }
}

/** Hitung hash argon2id. Sinkron — panggil dari handler request. */
export function argon2id<T extends Argon2Options>(options: T): string | Uint8Array {
  validateOptions(options);
  return argon2Internal({ ...options, hashType: "id" });
}

// ---------------------------------------------------------------------------
// Verifikasi (di-port dari hash-wasm; perbandingan dibuat waktu-konstan)
// ---------------------------------------------------------------------------

export interface Argon2VerifyOptions {
  password: DataType;
  secret?: DataType;
  hash: string;
}

function getHashParameters(
  password: DataType,
  encoded: string,
  secret?: DataType,
): Argon2OptionsExtended {
  const regex =
    /^\$argon2(id|i|d)\$v=([0-9]+)\$((?:[mtp]=[0-9]+,){2}[mtp]=[0-9]+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;
  const match = encoded.match(regex);
  if (!match) throw new Error("Invalid hash");
  const [, hashType, version, parameters, salt, hash] = match;
  if (version !== "19") throw new Error(`Unsupported version: ${version}`);
  const parsedParameters: Partial<Argon2Options> = {};
  const paramMap: Record<string, string> = { m: "memorySize", p: "parallelism", t: "iterations" };
  for (const x of parameters.split(",")) {
    const [n, v] = x.split("=");
    (parsedParameters as Record<string, unknown>)[paramMap[n]] = Number(v);
  }
  return {
    ...parsedParameters,
    password,
    secret,
    hashType: hashType as Argon2OptionsExtended["hashType"],
    salt: decodeBase64(salt),
    hashLength: getDecodeBase64Length(hash),
    outputType: "encoded",
  } as Argon2OptionsExtended;
}

/** Verifikasi password terhadap hash encoded; false bila format tidak valid. */
export function argon2Verify(options: Argon2VerifyOptions): boolean {
  try {
    if (!options || typeof options !== "object") return false;
    if (options.hash === undefined || typeof options.hash !== "string") return false;
    const params = getHashParameters(options.password, options.hash, options.secret);
    validateOptions(params);
    const result = argon2Internal(params) as string;
    // Perbandingan waktu-konstan atas string encoded lengkap.
    if (result.length !== options.hash.length) return false;
    let diff = 0;
    for (let i = 0; i < result.length; i++) {
      diff |= result.charCodeAt(i) ^ options.hash.charCodeAt(i);
    }
    return diff === 0;
  } catch {
    return false;
  }
}
