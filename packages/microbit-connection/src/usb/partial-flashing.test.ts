import { describe, it, expect, vi } from "vitest";
import { ProgressStage } from "../device.js";
import { Logging } from "../logging.js";
import { CoreRegister } from "./cortex-m.js";
import { USBDeviceWrapper } from "./device-wrapper.js";
import { PartialFlashing } from "./partial-flashing.js";
import { murmur3_core } from "./partial-flashing-utils.js";

const pageSize = 4096;
const numPages = 128; // 512 KiB, a V2 board
const loadAddr = 0x20000000;

/** A mock of an async method whose result comes from a synchronous body. */
const resolving = <A extends unknown[], R>(body: (...args: A) => R) =>
  vi.fn((...args: A) => Promise.resolve(body(...args)));

const silentLogging: Logging = {
  event: () => {},
  error: () => {},
  log: () => {},
};

/**
 * A stand-in for the micro:bit that keeps its flash in memory.
 *
 * Writes to RAM are remembered; resuming the core after the flash routine's
 * registers are set copies the RAM slot in r1 to the flash page in r0, just
 * as the flash routine on the device would. Running the checksum routine
 * computes the checksums of the flash held here.
 *
 * shouldDrop decides whether a page write is silently lost, to model a write
 * that reports success but does not take.
 */
function createFakeDevice(shouldDrop: (targetAddr: number) => boolean) {
  const flash = new Uint8Array(pageSize * numPages).fill(0xff);
  const ram = new Map<number, Uint8Array>();
  const registers = new Map<number, number>();
  let checksums = new Uint32Array(numPages * 2);
  const written: number[] = [];

  const device = {
    adi: {
      writeBlock: resolving((addr: number, data: Uint32Array) => {
        if (addr !== loadAddr) {
          ram.set(addr, new Uint8Array(data.buffer.slice(0)));
        }
      }),
      readBlock: resolving(() => checksums),
      reinit: resolving(() => {}),
    },
    cortexM: {
      execute: resolving(() => {
        checksums = new Uint32Array(numPages * 2);
        for (let i = 0; i < numPages; i++) {
          const [h0, h1] = murmur3_core(
            flash.subarray(i * pageSize, (i + 1) * pageSize),
          );
          checksums[i * 2] = h0;
          checksums[i * 2 + 1] = h1;
        }
      }),
      halt: resolving(() => {}),
      reset: resolving(() => {}),
      writeCoreRegister: resolving((reg: number, value: number) => {
        registers.set(reg, value);
      }),
      resume: resolving(() => {
        const targetAddr = registers.get(0)!;
        const ramAddr = registers.get(1)!;
        // Only the flash routine sets PC this way; anything else is not a
        // page write.
        if (registers.get(CoreRegister.PC) !== loadAddr + 4 + 1) return;
        written.push(targetAddr);
        if (shouldDrop(targetAddr)) return;
        flash.set(ram.get(ramAddr)!, targetAddr);
      }),
      waitForHalt: resolving(() => {}),
    },
  };
  return {
    device: device as unknown as USBDeviceWrapper,
    flash,
    written,
  };
}

/** An image that differs from erased flash in its first two pages. */
function createImage(): Uint8Array {
  const image = new Uint8Array(pageSize * 2);
  for (let i = 0; i < image.length; i++) {
    image[i] = i & 0xff;
  }
  return image;
}

function createFlashing(device: USBDeviceWrapper) {
  return new PartialFlashing(device, silentLogging, "V2", pageSize, numPages);
}

describe("PartialFlashing", () => {
  it("writes the changed pages and reports 1 once they are verified", async () => {
    const { device, flash, written } = createFakeDevice(() => false);
    const flashing = createFlashing(device);
    const fullFlash = vi.spyOn(flashing, "fullFlashAsync");
    const progress = vi.fn();
    const image = createImage();

    const partial = await flashing.flashAsync(image, progress);

    expect(partial).toBe(true);
    expect(fullFlash).not.toHaveBeenCalled();
    expect(written).toEqual([0, pageSize]);
    expect(flash.subarray(0, image.length)).toEqual(image);
    // Checksums before writing and once more to verify.
    expect(device.cortexM.execute).toHaveBeenCalledTimes(2);
    expect(progress.mock.calls.at(-1)).toEqual([
      ProgressStage.PartialFlashing,
      1,
    ]);
  });

  it("rewrites a page that did not take", async () => {
    let dropped = false;
    const { device, flash, written } = createFakeDevice((targetAddr) => {
      if (targetAddr === pageSize && !dropped) {
        dropped = true;
        return true;
      }
      return false;
    });
    const flashing = createFlashing(device);
    const fullFlash = vi.spyOn(flashing, "fullFlashAsync");
    const progress = vi.fn();
    const image = createImage();

    const partial = await flashing.flashAsync(image, progress);

    expect(partial).toBe(true);
    expect(fullFlash).not.toHaveBeenCalled();
    // Both pages, then the second page again.
    expect(written).toEqual([0, pageSize, pageSize]);
    expect(flash.subarray(0, image.length)).toEqual(image);
    // The retry does not move the progress backwards.
    const values = progress.mock.calls.map(([, value]) => value as number);
    expect(values).toEqual([...values].sort((a, b) => a - b));
    expect(values.filter((v) => v === 1)).toHaveLength(1);
    expect(values.at(-1)).toBe(1);
  });

  it("falls back to a full flash when pages still differ after retries", async () => {
    const { device, written } = createFakeDevice(
      (targetAddr) => targetAddr === pageSize,
    );
    const flashing = createFlashing(device);
    const fullFlash = vi
      .spyOn(flashing, "fullFlashAsync")
      .mockResolvedValue(undefined);
    const progress = vi.fn();

    const partial = await flashing.flashAsync(createImage(), progress);

    expect(partial).toBe(false);
    expect(fullFlash).toHaveBeenCalledOnce();
    // The first write, then two retries of the page that never takes.
    expect(written).toEqual([0, pageSize, pageSize, pageSize]);
    // Partial flashing never claimed to be complete.
    expect(progress).not.toHaveBeenCalledWith(ProgressStage.PartialFlashing, 1);
  });
});
