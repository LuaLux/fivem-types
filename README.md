# fivem-types

Auto-generated [Lux](https://github.com/LuaLux/lux) type declarations for the
**FiveM** / Cfx native API, plus the CitizenFX Lua runtime.

Every FiveM native is exposed to Lua as a plain global function — there are no
classes and no runtime namespaces. The only distinction that matters for typing
is **client vs server**, which maps directly onto Lux's
[`@side(...)`](https://github.com/LuaLux/lux) system. So a server-only native
called from a client file (or vice-versa) is a compile-time error.

```lua
-- src/client/main.lux        (a client+shared file)
local ped = PlayerPedId()
local pos: Vector3 = GetEntityCoords(ped, true)   -- shared → ok
TriggerServerEvent("hello", pos.x)                -- @side(client) → ok

-- src/server/main.lux        (a server+shared file)
SetNuiFocus(true, true)   -- ERROR: SetNuiFocus is client-side only
```

## Install

In a Lux FiveM resource:

```bash
lux add github:LuaLux/fivem-types
```

The `.d.lux` files are auto-discovered from `lux_modules/` — no imports needed.

## Scaffold a new resource

```bash
lux create https://raw.githubusercontent.com/LuaLux/fivem-types/main/setup.lua my-resource
```

This writes a standard FiveM layout: `src/{client,server,shared}/`, an
`fxmanifest.lua` wired to the compiled `out/` Lua, and a `lux.toml` with the
client/server `[sides]` split. Then:

```bash
lux build      # → out/{client,server,shared}/*.lua
lux watch      # rebuild on every change while you develop
```

Drop the resource folder into your server's `resources/` directory and
`ensure my-resource`.

## What's included

| File                | Contents                                                            |
|---------------------|---------------------------------------------------------------------|
| `src/natives.d.lux` | All ~6,100 named natives as `@side`-annotated global functions.     |
| `src/runtime.d.lux` | Hand-written runtime API: `Citizen`, the event system, `exports`, and the `Vector2/3/4` value types. |

## Type-mapping rules

The generator (`generate/generate.js`) reads the two Cfx manifests and applies:

- **Names** — `SCREAMING_SNAKE` → `PascalCase` (the global FiveM exposes). A
  leading `_` (community "unofficial" names) is stripped. Unnamed (hash-only)
  natives are skipped.
- **Sides** — `natives.json` natives default to `@side(client)` (they run in the
  game client). `natives_cfx.json` uses its `apiset`. A native seen on both
  client and server collapses to `@side(shared)`.
- **Types** — every entity handle (`Ped`, `Vehicle`, `Entity`, `Hash`, `Cam`,
  `Blip`, …) → `number`; `char*` → `string`; `BOOL` → `boolean`; `Vector3` → the
  `Vector3` value type; everything unknown → `any`.
- **Output params** — a pointer param (`int*`, `Vector3*`, …) is an *output* in
  FiveM Lua, so it is removed from the argument list and appended to the return
  tuple. `GET_GROUND_Z_FOR_3D_COORD(float* groundZ)` becomes
  `GetGroundZFor3dCoord(...): (boolean, number)`.

## Regenerate

```bash
cd generate
npm run generate            # fetch fresh from static.cfx.re, then emit
npm run generate:offline    # reuse the cached JSON in generate/.cache/
```

Requires Node 18+ (uses the global `fetch`). The generated `src/natives.d.lux`
is committed, so consumers never need to run this.
