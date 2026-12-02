/** The part of a worker's global scope the detection runtime needs. */
export interface RuntimeScope {
  readonly WebAssembly?: { validate(bytes: BufferSource): boolean };
}

/** A module with one SIMD instruction (`i32x4.dot_i16x8_s`), the check ONNX Runtime Web itself makes before it loads. */
const SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 10, 30, 1, 28, 0,
  65, 0, 253, 15, 253, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 253,
  186, 1, 26, 11,
]);

/** Whether `scope` can run the detection: WebAssembly with SIMD, which its Wasm build needs even where WebGPU does the work. */
export function canRunDetection(scope: RuntimeScope): boolean {
  return scope.WebAssembly?.validate(SIMD_PROBE) === true;
}
