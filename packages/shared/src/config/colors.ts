// Player colors (doc 12, Q11): players are told apart by a uniform/armband tint and a nameplate.
// The server assigns each player a palette index that no other player holds and lets them pick another
// free one (`selectColor`, protocol v7). If you change this list, update doc 12 in the same commit.

/**
 * The palette, indexed by `LobbyPlayer.color`. The first six are the original client colors.
 * Saturated mid-tones only: each reads against sand, concrete and dusk-harbour backdrops and against
 * the dark UI panels. Must hold at least MAX_PLAYERS entries (tested), more so there's a real choice.
 */
export const PLAYER_COLORS = [
  '#e6492d', // red
  '#2d8ae6', // blue
  '#3fbf5a', // green
  '#e6c22d', // yellow
  '#a64ce6', // purple
  '#e67e2d', // orange
  '#2dd4d4', // cyan
  '#e64ca6', // pink
] as const;

/** Display names, same order as PLAYER_COLORS (swatch tooltips). */
export const PLAYER_COLOR_NAMES = [
  'Red',
  'Blue',
  'Green',
  'Yellow',
  'Purple',
  'Orange',
  'Cyan',
  'Pink',
] as const;

/** True for a whole number that indexes PLAYER_COLORS. */
export const isPlayerColor = (c: unknown): c is number =>
  Number.isInteger(c) && (c as number) >= 0 && (c as number) < PLAYER_COLORS.length;
