/**
 * (c) 2026, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createUSBConnection } from "./connection.js";

const mocks = vi.hoisted(() => ({
  reinit: vi.fn(),
  reset: vi.fn(),
  flashAsync: vi.fn(),
  fullFlashAsync: vi.fn(),
  getBaudrate: vi.fn(),
  startPolling: vi.fn(),
  stopPolling: vi.fn(),
}));

vi.mock("./device-wrapper.js", () => ({
  USBDeviceWrapper: class USBDeviceWrapper {
    adi = { reinit: mocks.reinit };
    cortexM = {
      reset: mocks.reset,
      halt: vi.fn().mockResolvedValue(undefined),
      isHalted: vi.fn().mockResolvedValue(true),
    };
    serial = {
      getBaudrate: mocks.getBaudrate,
      setBaudrate: vi.fn().mockResolvedValue(undefined),
      startPolling: mocks.startPolling,
      stopPolling: mocks.stopPolling,
      drain: vi.fn().mockResolvedValue(undefined),
    };
    reconnect = vi.fn().mockResolvedValue({
      boardSerialInfo: {
        id: { toBoardVersion: () => "V2", toString: () => "9900" },
        familyId: "99",
        hic: "00",
        eq: () => true,
      },
      deviceId: 1,
      pageSize: 1024,
      numPages: 256,
    });
    disconnect = vi.fn().mockResolvedValue(undefined);
  },
}));

vi.mock("./partial-flashing.js", () => ({
  PartialFlashing: class PartialFlashing {
    flashAsync = mocks.flashAsync;
    fullFlashAsync = mocks.fullFlashAsync;
  },
}));

vi.mock("./cdc-saturation.js", () => ({
  saturateCdcPipeline: vi.fn().mockResolvedValue(undefined),
}));

const dataSource = () => Promise.resolve(new Uint8Array());

describe("MicrobitUSBConnection flash cleanup", () => {
  beforeAll(() => {
    vi.stubGlobal("navigator", {
      usb: {
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        requestDevice: () => ({}),
      },
    });
  });

  beforeEach(() => {
    mocks.reinit.mockResolvedValue(undefined);
    mocks.reset.mockResolvedValue(undefined);
    // Resolves to true: the partial flash path was taken.
    mocks.flashAsync.mockResolvedValue(true);
    mocks.fullFlashAsync.mockResolvedValue(undefined);
    mocks.getBaudrate.mockResolvedValue(115200);
    // Polling runs until stopPolling is called, as on a real device.
    let stopPolling = () => {};
    mocks.startPolling.mockImplementation(
      () => new Promise<void>((resolve) => (stopPolling = resolve)),
    );
    mocks.stopPolling.mockImplementation(() => stopPolling());
  });

  const connected = async () => {
    const connection = createUSBConnection({
      logging: { log: () => {}, error: () => {}, event: () => {} },
    });
    await connection.initialize();
    await connection.connect();
    return connection;
  };

  it("resets the target after a partial flash", async () => {
    const connection = await connected();

    await connection.flash(dataSource, { partial: true });

    expect(mocks.reset).toHaveBeenCalledTimes(1);
  });

  it("still resets after a partial flash when reinit fails, and reports the error", async () => {
    mocks.reinit.mockRejectedValue(new Error("reinit failed"));
    const connection = await connected();

    await expect(
      connection.flash(dataSource, { partial: true }),
    ).rejects.toThrow("reinit failed");
    expect(mocks.reset).toHaveBeenCalledTimes(1);
  });

  it("still resets after a partial flash when reinstating serial fails", async () => {
    const connection = await connected();
    connection.addEventListener("serialdata", () => {});
    // Serial fails only once the flash is done, when it is reinstated.
    mocks.flashAsync.mockImplementation(() => {
      mocks.getBaudrate.mockRejectedValue(new Error("serial failed"));
      return Promise.resolve(true);
    });

    await expect(
      connection.flash(dataSource, { partial: true }),
    ).rejects.toThrow("serial failed");
    expect(mocks.reset).toHaveBeenCalledTimes(1);
  });

  it("reports a reset failure after a successful partial flash", async () => {
    mocks.reset.mockRejectedValue(new Error("reset failed"));
    const connection = await connected();

    await expect(
      connection.flash(dataSource, { partial: true }),
    ).rejects.toThrow("reset failed");
  });

  it("does not mask a flash error with a post-flash failure", async () => {
    mocks.flashAsync.mockRejectedValue(new Error("flash failed"));
    mocks.reinit.mockRejectedValue(new Error("reinit failed"));
    const connection = await connected();

    await expect(
      connection.flash(dataSource, { partial: true }),
    ).rejects.toThrow("flash failed");
  });
});
