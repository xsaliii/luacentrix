# Using your key

## The loader contract

```lua
getgenv().LuaCentrixKey = "lc_key_YOUR_KEY_HERE"
loadstring(game:HttpGet("https://YOUR_API/l/<scriptId>"))()
```

`LuaCentrixKey` must be set **before** the loader runs. The loader reads it from `getgenv()`.

## Executors

Your executor must support `game:HttpGet` and `loadstring`. Common supported executors: Synapse X, Script-Ware, Krampus, Fluxus, Codex. If `game:HttpGet` is missing, the script cannot fetch its loader.

## Multiple scripts

A project loader (`/l/<projectId>/all`) runs every enabled script with one key. You still set the key once.

## PlaceId lock

If the seller configured PlaceIds, the script only runs in those games. Joining another game triggers `Kick("Game not supported")`. If no PlaceIds are configured, the script runs anywhere.

## Anti-dump

The loader URL returns only a small stub — never the source. Source is served from `/p/<scriptId>` and requires a signed, expiring token issued after a successful key check. Directly requesting `/p/<scriptId>` without a valid token returns `You don't have access to view source code.`

This is tamper resistance, not secrecy: a client-side executor can still observe what it executes.
