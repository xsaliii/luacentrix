# HWID explained

## What is HWID?

HWID is a device fingerprint used to bind your key to one machine. LuaCentrix reads it from `RbxAnalyticsService:GetClientId()`. You can override it with `getgenv().HWID` if your executor blocks that service.

## Automatic binding

Your key binds to your HWID on the first successful use. From then on, the same key only works on that device.

## Resetting

HWID resets are controlled by the seller and have a cooldown (default 24 hours, configurable per project). If you got the key on the wrong device or changed hardware, ask the seller to reset it. Include your key and the reason.

## What counts as a new device

- A different computer
- A virtual machine
- Changing your Roblox account
- Wiping executor configuration

If you switch devices frequently, tell the seller before using the key so they can set an appropriate cooldown.
