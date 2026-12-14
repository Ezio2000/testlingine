import { fetchBuffer } from './assets';
import type { Platform } from '@ningine/player';

export function createBrowserPlatform(reportFailure: (error: unknown) => void): Platform {
  return {
    async instantiateWasm(file, imports) {
      const url = new URL(file, document.baseURI);
      const data = await fetchBuffer(url.href);
      const { instance } = await WebAssembly.instantiate(data, imports as WebAssembly.Imports);
      return instance.exports;
    },
    now: () => performance.now(),
    requestFrame(callback) {
      const id = requestAnimationFrame(() => {
        try {
          callback();
        } catch (error) {
          reportFailure(error);
        }
      });
      return () => cancelAnimationFrame(id);
    },
    showDebugText(text) {
      document.querySelector('#debug')!.textContent = text;
    },
  };
}
