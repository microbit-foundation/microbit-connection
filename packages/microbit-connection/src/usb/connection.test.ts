/**
 * (c) 2021, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 *
 * @jest-environment node
 *
 * Without node environment USB code fails with a buffer type check.
 * It might be we could create a custom environment that was web but
 * with a tweak to Buffer.
 */
import { ConnectionStatus, ConnectionStatusChange } from "../device.js";
import { applyDeviceFilters, createUSBConnection } from "./connection.js";
import {
  beforeAll,
  beforeEach,
  expect,
  vi,
  describe,
  it,
  type Mock,
} from "vitest";
import { type SerialData } from "./serial-events.js";

const mockSerials = vi.hoisted(() => [] as Array<Record<string, Mock>>);

vi.mock("./device-wrapper.js", () => ({
  USBDeviceWrapper: class USBDeviceWrapper {
    serial = {
      getBaudrate: vi.fn().mockResolvedValue(115200),
      setBaudrate: vi.fn().mockResolvedValue(undefined),
      startPolling: vi.fn().mockResolvedValue(undefined),
      stopPolling: vi.fn(),
      drain: vi.fn().mockResolvedValue(undefined),
      write: vi.fn().mockResolvedValue(undefined),
    };
    constructor() {
      mockSerials.push(this.serial);
    }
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

const describeDeviceOnly = process.env.TEST_MODE_DEVICE
  ? describe
  : describe.skip;

describe("MicrobitUSBConnection (WebUSB unsupported)", () => {
  it("checkAvailability returns unsupported when WebUSB isn't available", async () => {
    vi.stubGlobal("navigator", {});
    const microbit = createUSBConnection();
    expect(await microbit.checkAvailability()).toBe("unsupported");
    vi.unstubAllGlobals();
  });
  it("still triggers afterrequestdevice if requestDevice throws", async () => {
    vi.stubGlobal("navigator", {
      usb: {
        requestDevice: () => {
          throw new Error();
        },
      },
    });
    const microbit = createUSBConnection();
    expect(microbit.status).toBe(ConnectionStatus.NoAuthorizedDevice);
    const afterRequestDevice = vi.fn();
    microbit.addEventListener("afterrequestdevice", afterRequestDevice);

    await expect(() => microbit.connect()).rejects.toThrow();

    expect(afterRequestDevice.mock.calls.length).toEqual(1);
    vi.unstubAllGlobals();
  });
});

describeDeviceOnly("MicrobitUSBConnection (WebUSB supported)", () => {
  beforeAll(() => {
    const usb = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      requestDevice() {
        const device = {};
        return device;
      },
    };
    // Maybe we can move this to a custom jest environment?
    vi.stubGlobal("navigator", {
      usb,
    });
  });

  it("shows no device as initial status", () => {
    const microbit = createUSBConnection();
    expect(microbit.status).toBe(ConnectionStatus.NoAuthorizedDevice);
  });

  it("connects and disconnects updating status and events", async () => {
    const events: ConnectionStatus[] = [];
    const connection = createUSBConnection();
    connection.addEventListener("status", (event: ConnectionStatusChange) => {
      events.push(event.status);
    });

    await connection.connect();

    expect(connection.status).toEqual(ConnectionStatus.Connected);
    expect(events).toEqual([ConnectionStatus.Connected]);

    // without this it breaks! something is up!
    await new Promise((resolve) => setTimeout(resolve, 100));
    await connection.disconnect();
    connection.dispose();

    expect(connection.status).toEqual(ConnectionStatus.Disconnected);
    expect(events).toEqual([
      ConnectionStatus.Connected,
      ConnectionStatus.Disconnected,
    ]);
  });
});

interface MockUSBDeviceConfig {
  vendorId?: number;
  productId?: number;
  serialNumber?: string;
  interfaceClass?: number;
  interfaceSubclass?: number;
  interfaceProtocol?: number;
  interfaceName?: string;
  interfaces?: MockUSBInterface[];
}
interface MockUSBInterface {
  interfaceNumber: number;
  alternates: MockUSBAlternateInterface[];
}
interface MockUSBAlternateInterface {
  interfaceClass: number;
  interfaceSubclass: number;
  interfaceProtocol: number;
  interfaceName?: string;
}

const mockDevice = (config?: MockUSBDeviceConfig) => ({
  vendorId: config?.vendorId || 0x2341,
  productId: config?.productId || 0x0043,
  serialNumber: config?.serialNumber || "MOCK123456",
  configuration: {
    interfaces: config?.interfaces || [
      {
        alternates: [
          {
            alternateSetting: 0,
            interfaceClass: config?.interfaceClass || 2,
            interfaceSubclass: config?.interfaceSubclass || 2,
            interfaceProtocol: config?.interfaceProtocol || 0,
          },
        ],
      },
    ],
  },
});

const filter: USBDeviceFilter = {
  classCode: 123,
  productId: 456,
  protocolCode: 789,
  serialNumber: "012",
  subclassCode: 345,
  vendorId: 690,
};

describe("Tab visibility and PAUSED state", () => {
  let visibilityState = "visible";
  let visibilityListeners: Array<() => void> = [];

  beforeAll(() => {
    vi.stubGlobal("navigator", {
      usb: {
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        requestDevice: () => ({}),
      },
    });
    vi.stubGlobal("document", {
      get visibilityState() {
        return visibilityState;
      },
      addEventListener: (_: string, listener: () => void) => {
        visibilityListeners.push(listener);
      },
      removeEventListener: vi.fn(),
    });
    vi.stubGlobal("window", {
      document,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
  });

  beforeEach(() => {
    visibilityState = "visible";
    visibilityListeners = [];
  });

  const waitForStatus = (
    connection: ReturnType<typeof createUSBConnection>,
    status: ConnectionStatus,
  ) =>
    new Promise<void>((resolve) => {
      if (connection.status === status) {
        resolve();
        return;
      }
      const listener = (event: ConnectionStatusChange) => {
        if (event.status === status) {
          connection.removeEventListener("status", listener);
          resolve();
        }
      };
      connection.addEventListener("status", listener);
    });

  it("pauses when tab becomes hidden while connected", async () => {
    const connection = createUSBConnection();
    await connection.initialize();
    await connection.connect();
    expect(connection.status).toBe(ConnectionStatus.Connected);

    visibilityState = "hidden";
    visibilityListeners.forEach((l) => l());

    await waitForStatus(connection, ConnectionStatus.Paused);
    expect(connection.status).toBe(ConnectionStatus.Paused);
  });

  it("reconnects when tab becomes visible while paused", async () => {
    const connection = createUSBConnection();
    await connection.initialize();
    await connection.connect();

    visibilityState = "hidden";
    visibilityListeners.forEach((l) => l());
    await waitForStatus(connection, ConnectionStatus.Paused);

    visibilityState = "visible";
    visibilityListeners.forEach((l) => l());

    await waitForStatus(connection, ConnectionStatus.Connected);
    expect(connection.status).toBe(ConnectionStatus.Connected);
  });
});

describe("Serial", () => {
  beforeAll(() => {
    vi.stubGlobal("navigator", {
      usb: {
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        requestDevice: () => ({}),
      },
    });
    vi.stubGlobal("document", {
      visibilityState: "visible",
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    vi.stubGlobal("window", {
      document,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
  });

  const connect = async () => {
    const connection = createUSBConnection();
    await connection.initialize();
    await connection.connect();
    return { connection, serial: mockSerials[mockSerials.length - 1] };
  };

  const written = (serial: Record<string, Mock>) =>
    serial.write.mock.calls.map(([chunk]) => Array.from(chunk as Uint8Array));

  it("writes a string UTF-8 encoded", async () => {
    const { serial, connection } = await connect();

    await connection.serialWrite("aé");

    expect(written(serial)).toEqual([[0x61, 0xc3, 0xa9]]);
  });

  it("writes a Uint8Array as raw bytes", async () => {
    const { serial, connection } = await connect();

    await connection.serialWrite(new Uint8Array([0xff, 0x00, 0x80]));

    expect(written(serial)).toEqual([[0xff, 0x00, 0x80]]);
  });

  it("chunks writes to 62 bytes, counting encoded bytes", async () => {
    const { serial, connection } = await connect();

    // 40 characters, but 80 bytes once UTF-8 encoded.
    await connection.serialWrite("é".repeat(40));

    expect(written(serial).map((chunk) => chunk.length)).toEqual([62, 18]);
  });

  it("dispatches serial data with text and bytes", async () => {
    const { serial, connection } = await connect();
    const received: SerialData[] = [];
    connection.addEventListener("serialdata", (data) => received.push(data));
    await vi.waitFor(() => expect(serial.startPolling).toHaveBeenCalled());

    const onData = serial.startPolling.mock.calls[0][0] as (
      data: SerialData,
    ) => void;
    const data = { data: "�", bytes: new Uint8Array([0xff]) };
    onData(data);

    expect(received).toEqual([data]);
  });
});

describe("applyDevicesFilter", () => {
  it("has no filter", () => {
    const device = mockDevice() as USBDevice;
    expect(applyDeviceFilters(device, [], [])).toEqual(true);
  });
  it("satisfies filter", () => {
    const device = mockDevice({
      interfaceClass: filter.classCode,
      productId: filter.productId,
      interfaceProtocol: filter.protocolCode,
      serialNumber: filter.serialNumber,
      interfaceSubclass: filter.subclassCode,
      vendorId: filter.vendorId,
    }) as USBDevice;
    expect(applyDeviceFilters(device, [filter], [])).toEqual(true);
  });
  it("does not satisfies filter", () => {
    const device = mockDevice({
      interfaceClass: filter.classCode,
      productId: filter.productId,
      interfaceProtocol: filter.protocolCode,
      serialNumber: "something else",
      interfaceSubclass: filter.subclassCode,
      vendorId: filter.vendorId,
    }) as USBDevice;
    expect(applyDeviceFilters(device, [filter], [])).toEqual(false);
  });
  it("satisfies exclusion filter", () => {
    const device = mockDevice({
      interfaceClass: filter.classCode,
      productId: filter.productId,
      interfaceProtocol: filter.protocolCode,
      serialNumber: filter.serialNumber,
      interfaceSubclass: filter.subclassCode,
      vendorId: filter.vendorId,
    }) as USBDevice;
    expect(applyDeviceFilters(device, [], [filter])).toEqual(false);
  });
  it("satifies filter and does not satisfy exclusion filter", () => {
    const device = mockDevice({
      interfaceClass: filter.classCode,
      productId: filter.productId,
      interfaceProtocol: filter.protocolCode,
      serialNumber: filter.serialNumber,
      interfaceSubclass: filter.subclassCode,
      vendorId: filter.vendorId,
    }) as USBDevice;
    expect(
      applyDeviceFilters(
        device,
        [filter],
        [{ ...filter, serialNumber: "not satisfied" }],
      ),
    ).toEqual(true);
  });
});
