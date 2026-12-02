// Netcode tuning (doc 03, D4, D5). The runtime source of truth.

export const TICK_RATE = 60;
export const TICK_DT = 1 / TICK_RATE;
export const TICK_MS = 1000 / TICK_RATE;

export const SNAPSHOT_RATE = 30;
/** A snapshot goes out every Nth tick. */
export const SNAPSHOT_EVERY_N_TICKS = TICK_RATE / SNAPSHOT_RATE;

/** Clients send inputs at 60 Hz. */
export const INPUT_SEND_RATE = 60;
/** Each Input packet holds the newest input plus the previous 2 (covers packet loss). */
export const INPUTS_PER_PACKET = 3;
/** The server consumes at most this many inputs per player per tick (anti speed-hack). */
export const MAX_INPUTS_PER_TICK = 2;

/** Remote players are rendered this far in the past. */
export const INTERP_DELAY_MS = 100;

/** Lag compensation: hitbox history kept per player. */
export const LAG_COMP_HISTORY_MS = 1000;
/** Shots are never rewound further than this. */
export const MAX_REWIND_MS = 200;

/** No packets for this long -> disconnect. */
export const DISCONNECT_TIMEOUT_MS = 10_000;
/** Client sends a Ping this often. */
export const PING_INTERVAL_MS = 1000;

/** Reconciliation: smooth corrections over this long... */
export const RECONCILE_SMOOTH_MS = 100;
/** ...unless the error is larger than this, then snap. */
export const RECONCILE_SNAP_DISTANCE_M = 1;

/** WebSocket path on the single HTTP port. */
export const WS_PATH = '/ws';

/** Converts seconds to whole ticks (rounded). Use for every timer in the sim. */
export const secToTicks = (sec: number): number => Math.round(sec * TICK_RATE);
export const msToTicks = (ms: number): number => Math.round((ms * TICK_RATE) / 1000);
