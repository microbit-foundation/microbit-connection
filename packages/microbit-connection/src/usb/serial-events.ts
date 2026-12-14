export interface SerialData {
  /**
   * The received data decoded as UTF-8 text.
   *
   * Decoding is streaming: a multi-byte character split across two USB
   * reads is emitted whole with the later chunk, so `data` can be empty
   * when a chunk holds only the start of a character.
   */
  data: string;
  /**
   * The received bytes exactly as they came from the micro:bit's UART.
   *
   * Use these for binary protocols, where bytes that are not valid UTF-8
   * would otherwise be replaced by U+FFFD in `data`.
   */
  bytes: Uint8Array;
}

export interface SerialConnectionEventMap {
  /** Fired when serial data is received from the micro:bit. */
  serialdata: SerialData;
  /**
   * Fired when the serial session ends, indicating that subsequent serial
   * output may be from a different program (e.g. after flashing or a full
   * disconnect). Consumers typically use this to clear the terminal.
   *
   * Not fired when the connection is paused (tab hidden) because the same
   * program continues running and serial resumes when the tab becomes visible.
   */
  serialreset: void;
}
