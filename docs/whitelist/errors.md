# Error messages

These are the exact messages you may see.

| Message | Meaning | Fix |
|---|---|---|
| `LuaCentrix: set getgenv().LuaCentrixKey to your key` | Key variable unset | Set it before the loader |
| `KEY_NOT_FOUND` | Key does not exist | Check for typos; ask the seller |
| `EXPIRED` | Key expiry passed | Renew or complete a new checkpoint |
| `PAUSED` | Seller paused the key | Contact the seller |
| `BANNED` | Key was banned | Contact the seller |
| `RATE_LIMITED` | Too many key checks | Wait a minute and retry |
| `HWID_MISMATCH` | Different device inside cooldown | Wait or request an HWID reset |
| `SCRIPT_NOT_FOUND` | Wrong script ID or script disabled | Check the loader URL |
| `Game not supported` | PlaceId not allowed | Join an allowed game |
| `You don't have access to view source code.` | No valid token on `/p/<scriptId>` | Use the loader instead of a direct URL |
| `LuaCentrix: invalid session` | Token malformed or expired | Re-run the loader |
| `LuaCentrix: access denied` | Loader received the denial string | Check key status and retry |
