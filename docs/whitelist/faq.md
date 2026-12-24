# Frequently asked questions

**Why did my key stop working?**
Check expiry, status (paused/banned), and whether you changed device (HWID mismatch).

**Can I share my key?**
No. Keys are bound to one device and sharing is a ban reason.

**Does it work on mobile?**
If your executor supports `game:HttpGet` and `loadstring`, yes.

**Why does it kick me from the game?**
The project has a PlaceId allowlist. Join one of the allowed games.

**What is HWID?**
A device fingerprint that binds your key to one machine. See [HWID explained](hwid.md).

**How long is my key?**
Set by the seller when the key is issued or rewarded.

**Can I use two executors?**
Only if they report the same HWID on the same device.

**Why does it say access denied?**
The source endpoint requires a valid signed token. Re-run the loader.

**Do I need Discord?**
Only if the seller's hub requires it for role assignment or key delivery.

**Is this obfuscation uncrackable?**
No. Obfuscation raises the effort to reverse engineer; it is not encryption and not a guarantee.
