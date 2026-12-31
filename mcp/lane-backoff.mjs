// 3.4.0: the built-in Computer Use back-off decision — pure logic with no
// host imports, so `npm test` runs without node_modules. While DSH's
// built-in Computer Use (dsh-cua, the `cuaEnabled` service) is enabled its
// `cua` tool covers desktop control; our desktop lane withdraws so the two
// never drive the desktop at the same time. The browser lane, vault and
// settings never withdraw — the built-in has no browser control.

// The desktop-lane mount decision. `null` = nothing to do: before the first
// mount pass the pass itself reads builtInCuaEnabled (replaying a startup
// transition here would double-mount or withdraw early), and a state that
// already matches is a no-op. `'mount'` / `'unmount'` = transition now.
//
// @param {{ builtInCuaEnabled: boolean, desktopMounted: boolean, mountReady: boolean }} state
// @returns {'mount' | 'unmount' | null}
export function desktopLaneMountState({ builtInCuaEnabled, desktopMounted, mountReady }) {
  if (!mountReady) return null;
  const want = !builtInCuaEnabled;
  if (want === Boolean(desktopMounted)) return null;
  return want ? 'mount' : 'unmount';
}