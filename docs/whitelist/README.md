# LuaCentrix Whitelist User Guide

This guide is for buyers who hold a LuaCentrix key (`lc_key_...`) and want to run a protected script. You do not need a dashboard account.

## Quickstart

Set your key, then run the loader, in this order:

```lua
getgenv().LuaCentrixKey = "lc_key_YOUR_KEY_HERE"
loadstring(game:HttpGet("https://YOUR_API/l/<scriptId>"))()
```

If your seller gave you a project loader, it runs every enabled script in that project with the same key.

## The four steps

1. Complete the seller's checkpoints to receive your key.
2. Copy the loader URL from the seller.
3. Paste both lines into your executor — key first, loader second.
4. Join an allowed game. Other games are blocked.

## Full documentation

- [Getting a key](getting-a-key.md)
- [Using your key](using-your-key.md)
- [HWID explained](hwid.md)
- [Error messages](errors.md)
- [FAQ](faq.md)
- [Rules](rules.md)
- [Privacy](privacy.md)
- [Support](support.md)
- [Glossary](glossary.md)

## What to remember

- Your key is private. Do not share it.
- Your key binds to your device (HWID) on first use.
- Obfuscation is not encryption; scripts are protected, not secret.
