declare module '@diffusionstudio/piper-wasm/build/piper_phonemize.js' {
  export default function createPhonemizer(options: {
    wasmBinary: ArrayBuffer;
    getPreloadedPackage: () => ArrayBuffer;
    print: (line: string) => void;
  }): Promise<{ callMain: (args: string[]) => void }>;
}
